import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { schema } from "../../db/schema";
import { senderIdentities } from "../../db/sender-identities.schema";
import { GmailApiError } from "../gmail/api";
import { GoogleAuthError } from "../gmail/oauth";
import { getAccessToken, invalidateAccessToken } from "../gmail/token";
import { createEmailSender } from "./index";
import {
  OutlookSender,
  OUTLOOK_MAX_ATTACHMENT_BYTES,
} from "./providers/outlook";
import {
  getOutlookAccessToken,
  invalidateOutlookAccessToken,
  outlookAuthConfig,
} from "../outlook/token";
import { MicrosoftAuthError } from "../outlook/oauth";
import { GraphApiError } from "../outlook/api";
import { gmailAuthConfig } from "../gmail/sync";
import { GmailSender, GMAIL_MAX_ATTACHMENT_BYTES } from "./providers/gmail";
import type { EmailSender } from "./types";

type ForInboxEnv = CloudflareBindings & {
  RESEND_API_KEY?: string;
  EMAIL?: SendEmail;
  BAVIMAIL_API_KEY?: string;
  BAVIMAIL_ALIAS_ID?: string;
  POSTMARK_API_KEY?: string;
};

/**
 * This inbox is mapped to a Google mailbox and no token for it could be
 * resolved — so there is no honest way to send this reply.
 *
 * `code` is a classification, never free text: it reaches a log, and the
 * frame it comes from ends in a D1 UPDATE binding the plaintext access token
 * and the sealed refresh token.
 */
export class GmailSenderUnavailableError extends Error {
  constructor(
    readonly code: string,
    readonly inbox: string,
    /** The same refusal applies to an Outlook-mapped inbox. */
    readonly provider: "gmail" | "outlook" = "gmail",
  ) {
    super(`${provider} sender unavailable for ${inbox}: ${code}`);
    this.name = "GmailSenderUnavailableError";
  }
}

/**
 * Picks the sender for a reply from `fromAddress`: a GmailSender or
 * OutlookSender when that address is a mapped inbox, otherwise the provider
 * `createEmailSender` would already pick.
 *
 * Two outcomes that used to be one. "This inbox is not mapped" — no identity
 * row, `source: "cloudflare"`, or a null account id — falls back quietly,
 * because the configured provider IS the right transport for it. That holds
 * whether or not Google or Microsoft sign-in is set up on this install.
 *
 * "This inbox IS mapped and we cannot get a token" throws. That covers a
 * failed refresh and also an install where the provider's sign-in is not set
 * up (no OAuth client, no `TOKEN_ENCRYPTION_KEY`, or a stored secret that no
 * longer decrypts): `code` is then "not_configured". The mapping is looked up
 * first and the config second, so a missing config can never turn a mapped
 * inbox into an unmapped one.
 *
 * Catching it and falling back meant a mapped reply was silently rerouted: on
 * a mailbox-only install `createEmailSender` is `NoopSender`, so the outbox
 * marked the row "failed" while `replyToEmail` returned ok, the route answered
 * 201, and the composer cleared the draft — nothing sent and the user told it
 * was. On an install that does have Resend or Postmark it is worse: the reply
 * goes out from a Workspace or Microsoft address through a provider that
 * domain's SPF/DKIM does not authorise, failing DMARC, and the outbox retries
 * it every hour. That is exactly what `send-email.ts` forbids in the comment
 * above its Gmail branch, and the guard there could not see it because the
 * substitution happened up here.
 *
 * The caller turns this into the same 502-and-preserve-the-draft outcome a
 * failed Gmail reply already gets.
 */
export async function createSenderForInbox(
  db: DrizzleD1Database<typeof schema>,
  env: ForInboxEnv,
  fromAddress: string,
): Promise<EmailSender> {
  const mapping = await inboxMapping(db, fromAddress);
  if (mapping.gmailAccountId) {
    try {
      return await gmailSender(db, env, mapping.gmailAccountId, fromAddress);
    } catch (e) {
      // A code, not the message: `getAccessToken`'s last statement binds the
      // access token and the sealed refresh token, and a D1 error carries its
      // bound parameters.
      const code =
        e instanceof GmailSenderUnavailableError ||
        e instanceof GoogleAuthError ||
        e instanceof GmailApiError
          ? e.code
          : "token_unavailable";
      console.error(
        `[createSenderForInbox] ${fromAddress} is Gmail-mapped but no token could be resolved: ${code}. Refusing to send it through another transport.`,
      );
      throw new GmailSenderUnavailableError(code, fromAddress);
    }
  }
  // The same rule for an Outlook-mapped inbox: send through the mailbox, or
  // refuse — never reroute it through another provider.
  if (mapping.outlookAccountId) {
    try {
      return await outlookSender(
        db,
        env,
        mapping.outlookAccountId,
        fromAddress,
      );
    } catch (e) {
      const code =
        e instanceof GmailSenderUnavailableError ||
        e instanceof MicrosoftAuthError ||
        e instanceof GraphApiError
          ? e.code
          : "token_unavailable";
      console.error(
        `[createSenderForInbox] ${fromAddress} is Outlook-mapped but no token could be resolved: ${code}. Refusing to send it through another transport.`,
      );
      throw new GmailSenderUnavailableError(code, fromAddress, "outlook");
    }
  }
  return createEmailSender(env);
}

/**
 * Which mailbox `fromAddress` is mapped to, read from its identity row alone
 * (no OAuth config, no token). At most one of the two ids is set; both null
 * means the inbox is not mapped and sends through the configured provider.
 *
 * Shared by the sender and the attachment-budget lookup so the two can never
 * disagree about which transport a reply is headed for.
 */
async function inboxMapping(
  db: DrizzleD1Database<typeof schema>,
  fromAddress: string,
): Promise<{ gmailAccountId: string | null; outlookAccountId: string | null }> {
  // sender_identities.email is stored lowercased; every other lookup site
  // normalises before querying (see admin-inboxes-router.ts, email-handler.ts,
  // send-email.ts, send-template.ts, route-inbox.ts) and this must too, or a
  // from-address that merely differs in case/whitespace silently misses its
  // mapping and falls back with no error anywhere.
  const normalizedFrom = fromAddress.trim().toLowerCase();

  const [identity] = await db
    .select({
      source: senderIdentities.source,
      gmailAccountId: senderIdentities.gmailAccountId,
      outlookAccountId: senderIdentities.outlookAccountId,
    })
    .from(senderIdentities)
    .where(eq(senderIdentities.email, normalizedFrom));
  return {
    gmailAccountId:
      identity?.source === "gmail" ? identity.gmailAccountId || null : null,
    outlookAccountId:
      identity?.source === "outlook" ? identity.outlookAccountId || null : null,
  };
}

/**
 * The attachment budget for a reply from `fromAddress`: the limit of the
 * sender that will actually carry it.
 *
 * Sizing a reply with `createEmailSender(env)` instead — the *configured*
 * provider — never asks Gmail. On a Gmail-only install, which is the natural
 * deployment for this feature, that is `NoopSender` and its budget is 0, so
 * every attachment on a Gmail reply 413s while Gmail would have taken it.
 *
 * Decided on the mapping alone, with no token resolved: this runs during
 * multipart parsing, before the inbox permission check and before any send,
 * and must not touch Google to answer a question about byte counts. A mapped
 * inbox whose provider is not set up keeps the configured provider's limit;
 * `createSenderForInbox` refuses that send anyway.
 */
export async function maxAttachmentBytesForInbox(
  db: DrizzleD1Database<typeof schema>,
  env: ForInboxEnv,
  fromAddress: string,
): Promise<number> {
  try {
    const mapping = await inboxMapping(db, fromAddress);
    if (mapping.gmailAccountId && (await gmailAuthConfig(db, env))) {
      return GMAIL_MAX_ATTACHMENT_BYTES;
    }
    if (mapping.outlookAccountId && (await outlookAuthConfig(db, env))) {
      return OUTLOOK_MAX_ATTACHMENT_BYTES;
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(
      `[maxAttachmentBytesForInbox] falling back to the configured provider's limit for ${fromAddress}:`,
      message,
    );
  }
  return createEmailSender(env).maxAttachmentBytes();
}

/**
 * A GmailSender for a Gmail-mapped inbox, or a throw: "not_configured" when
 * Google sign-in is not set up here, else whatever resolving the token threw.
 * The caller turns every throw into a refusal.
 */
async function gmailSender(
  db: DrizzleD1Database<typeof schema>,
  env: ForInboxEnv,
  accountId: string,
  fromAddress: string,
): Promise<GmailSender> {
  const cfg = await gmailAuthConfig(db, env);
  if (!cfg)
    throw new GmailSenderUnavailableError("not_configured", fromAddress);

  // Resolve a token now — this is what surfaces a dangling gmailAccountId
  // (getAccessToken throws "unknown gmail account") or a grant revoked
  // BEFORE the cached token expired (getAccessToken throws GoogleAuthError on
  // invalid_grant) here, where the caller refuses the send.
  //
  // It cannot see a grant revoked while the cached token is still inside its
  // TTL: no refresh happens, so there is nothing to fail. That case is caught
  // at the other end, by the 401 handling inside GmailSender — which is what
  // `reauthorize` below exists for.
  //
  // The resolved token is handed to the sender rather than re-resolved by it:
  // one reply, one token lookup.
  const accessToken = await getAccessToken(db, accountId, cfg);

  return new GmailSender(accessToken, undefined, {
    accountId,
    reauthorize: async () => {
      await invalidateAccessToken(db, accountId);
      return getAccessToken(db, accountId, cfg);
    },
  });
}

/** The Outlook counterpart of `gmailSender`, with the same throws. */
async function outlookSender(
  db: DrizzleD1Database<typeof schema>,
  env: ForInboxEnv,
  accountId: string,
  fromAddress: string,
): Promise<OutlookSender> {
  const cfg = await outlookAuthConfig(db, env);
  if (!cfg) {
    throw new GmailSenderUnavailableError(
      "not_configured",
      fromAddress,
      "outlook",
    );
  }
  // Resolving the token now is what surfaces a revoked grant here, where the
  // caller refuses the send, instead of mid-request.
  const accessToken = await getOutlookAccessToken(db, accountId, cfg);
  return new OutlookSender(accessToken, undefined, {
    accountId,
    reauthorize: async () => {
      await invalidateOutlookAccessToken(db, accountId);
      return getOutlookAccessToken(db, accountId, cfg);
    },
  });
}
