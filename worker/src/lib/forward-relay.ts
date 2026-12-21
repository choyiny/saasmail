import { and, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { customAlphabet, nanoid } from "nanoid";
import { emails } from "../db/emails.schema";
import {
  forwardRelayReplies,
  forwardRelays,
} from "../db/forward-relays.schema";
import { people } from "../db/people.schema";
import { senderIdentities } from "../db/sender-identities.schema";
import { externalsOnly } from "./conversation-id";
import { SYSTEM_INBOX_ACCESS } from "./delete-email";
import type { AuthResults, ParsedEmail } from "./email-parser";
import { maxAttachmentBytesForInbox } from "./email-sender/for-inbox";
import { internalDomainsFrom } from "./internal-domains";
import { MAX_ATTACHMENTS, type ParsedFile } from "./multipart-send";
import { REPLY_MARKER, extractReply } from "./reply-extract";
import { sanitizeFilename } from "./sanitize-filename";
import { replyToEmail, type SendCcEntry } from "./send-email";

/**
 * Reply relay for forwarded mail ("reply by email").
 *
 * An inbox in `forward_reply_mode = "relay"` forwards each message with a
 * per-message reply address in `Reply-To` instead of the customer's own:
 *
 *   support+r<token>@acme.com
 *
 * The forward destination answers from their ordinary mail client. That reply
 * arrives back at the Worker (the zone's catch-all delivers every address on
 * the domain to it), is recognised by its recipient address BEFORE the normal
 * ingest, and is turned into a reply sent to the customer AS the inbox — the
 * same `replyToEmail` the web composer uses, so it threads on the customer's
 * message, retries through the outbox and lands on the timeline as a sent
 * reply. The destination's own address never reaches the customer.
 *
 * The token is the capability. It is unguessable, issued once per forwarded
 * copy, and sent only to the forward destination. The checks around it —
 * the reply must come from that destination, must authenticate, and must not
 * be an automatic reply — are there for the cases where the token alone is
 * not enough: a copy that was forwarded on, and a vacation responder that
 * answers `Reply-To` on its own.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = DrizzleD1Database<any>;

const TOKEN_LENGTH = 20;
/**
 * Lowercase letters and digits only: recipient addresses are lowercased on the
 * way in, so a token must survive that. 36^20 is about 103 bits.
 */
const newToken = customAlphabet(
  "0123456789abcdefghijklmnopqrstuvwxyz",
  TOKEN_LENGTH,
);

const REPLY_ADDRESS_RE = new RegExp(
  `^(.+)\\+r([a-z0-9]{${TOKEN_LENGTH}})@([^@]+)$`,
);

/** RFC 5321 limit on the part of an address before the `@`. */
const MAX_LOCAL_PART = 64;

/** Replies one reply address will relay before it stops, as a runaway brake. */
const MAX_REPLIES_PER_TOKEN = 50;

export interface ReplyAddressRef {
  /** The inbox the reply address belongs to, lowercased. */
  inbox: string;
  token: string;
}

/**
 * The reply address for `token` on `inbox`, or null when the inbox's local
 * part is too long to carry one — the caller then forwards without a relay.
 */
export function buildReplyAddress(inbox: string, token: string): string | null {
  const address = inbox.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at <= 0) return null;
  const local = `${address.slice(0, at)}+r${token}`;
  if (local.length > MAX_LOCAL_PART) return null;
  return `${local}${address.slice(at)}`;
}

/** Recognise a reply address. Null for every ordinary recipient. */
export function parseReplyAddress(address: string): ReplyAddressRef | null {
  const m = REPLY_ADDRESS_RE.exec(address.trim().toLowerCase());
  if (!m) return null;
  return { inbox: `${m[1]}@${m[3]}`, token: m[2] };
}

/**
 * Issue a reply address for one forwarded copy and record what it answers.
 * Returns null when the inbox cannot carry one (see `buildReplyAddress`).
 */
export async function mintReplyAddress(
  db: Db,
  params: { emailId: string; inbox: string; destination: string },
): Promise<string | null> {
  const token = newToken();
  const inbox = params.inbox.trim().toLowerCase();
  const replyAddress = buildReplyAddress(inbox, token);
  if (!replyAddress) return null;
  await db.insert(forwardRelays).values({
    token,
    emailId: params.emailId,
    inbox,
    destination: params.destination.trim().toLowerCase(),
    createdAt: Math.floor(Date.now() / 1000),
  });
  return replyAddress;
}

/**
 * Why this message looks machine-written, or null when a person sent it.
 *
 * A vacation responder answers `Reply-To`, which on a relayed copy is the
 * reply address — so without this check an out-of-office note would be sent
 * to the customer under the company's name. Bounces are refused for the same
 * reason. Headers are lowercase-keyed, as `parseEmail` produces them.
 */
export function automatedReason(
  headers: Record<string, string>,
  fromAddress: string,
): string | null {
  const get = (key: string) => (headers[key] ?? "").trim().toLowerCase();

  const autoSubmitted = get("auto-submitted");
  if (autoSubmitted && !autoSubmitted.startsWith("no")) {
    return "auto-submitted";
  }
  if (headers["x-autoreply"] !== undefined) return "x-autoreply";
  if (headers["x-autorespond"] !== undefined) return "x-autorespond";
  if (headers["x-failed-recipients"] !== undefined) return "bounce";
  if (/^(bulk|junk|list|auto_reply)\b/.test(get("precedence"))) {
    return "precedence";
  }
  if (get("content-type").startsWith("multipart/report")) return "bounce";
  if (get("return-path") === "<>") return "bounce";
  // A copy we forwarded, come back to a reply address.
  if (headers["x-saasmail-forwarded-for"] !== undefined) return "loop";

  const local = fromAddress.trim().toLowerCase().split("@")[0] ?? "";
  if (local === "mailer-daemon" || local === "postmaster") return "bounce";
  return null;
}

/**
 * Whether the receiving server vouched for the sender.
 *
 * DMARC pass proves the visible From. Where the sender's domain publishes no
 * DMARC policy there is nothing to pass, so SPF or DKIM passing is accepted
 * instead — weaker, and sufficient only because the reply address is itself a
 * secret. A DMARC fail is always refused.
 */
export function senderAuthenticates(auth: AuthResults): boolean {
  if (auth.dmarc === "pass") return true;
  if (auth.dmarc === "fail") return false;
  return auth.spf === "pass" || auth.dkim === "pass";
}

export type RelayOutcome =
  /** Sent, or queued for retry by the outbox. */
  | { status: "sent"; sentEmailId: string }
  /**
   * Refused. `message` is written for the person who replied: it becomes the
   * SMTP rejection, which their own mail provider shows them as a bounce.
   */
  | { status: "rejected"; code: string; message: string }
  /** Ignored without telling anyone: an automatic reply or a duplicate. */
  | { status: "dropped"; code: string };

function rejected(code: string, message: string): RelayOutcome {
  return { status: "rejected", code, message };
}

/** A stable key for a reply with no Message-ID, so it can still be claimed. */
async function contentKey(token: string, parsed: ParsedEmail): Promise<string> {
  const data = new TextEncoder().encode(
    [
      token,
      parsed.headers["date"] ?? "",
      parsed.subject,
      parsed.fullBodyText ?? parsed.fullBodyHtml ?? "",
    ].join("\n"),
  );
  const digest = await crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `sha256:${hex}`;
}

function parseCc(raw: string | null): SendCcEntry[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const { email, name } = entry as { email?: unknown; name?: unknown };
      if (typeof email !== "string" || !email.includes("@")) return [];
      return [
        {
          email: email.trim().toLowerCase(),
          name: typeof name === "string" && name ? name : null,
        },
      ];
    });
  } catch {
    return [];
  }
}

/**
 * Handle one message delivered to a reply address.
 *
 * Never ingests it: whatever happens, the destination's reply does not become
 * a person, a timeline entry or a new inbox. It is either relayed, refused
 * with a reason, or dropped.
 */
export async function relayForwardReply(
  db: Db,
  env: CloudflareBindings,
  parsed: ParsedEmail,
  ref: ReplyAddressRef,
): Promise<RelayOutcome> {
  const [relay] = await db
    .select()
    .from(forwardRelays)
    .where(eq(forwardRelays.token, ref.token))
    .limit(1);
  if (!relay || relay.inbox !== ref.inbox) {
    return rejected(
      "unknown-address",
      "This reply address is not valid. Reply to a more recent forwarded message instead.",
    );
  }

  const identityRows = await db
    .select({
      email: senderIdentities.email,
      forwardTo: senderIdentities.forwardTo,
      forwardReplyMode: senderIdentities.forwardReplyMode,
    })
    .from(senderIdentities);
  const identity = identityRows.find(
    (r) => r.email.trim().toLowerCase() === relay.inbox,
  );
  // The reply address is good only while the inbox still forwards, in relay
  // mode, to the address this copy went to. Changing any of those is how an
  // admin revokes the addresses already issued.
  if (
    !identity ||
    identity.forwardReplyMode !== "relay" ||
    (identity.forwardTo ?? "").trim().toLowerCase() !== relay.destination
  ) {
    return rejected(
      "relay-off",
      `Replying by email is no longer turned on for ${relay.inbox}. Your reply was not sent.`,
    );
  }

  const fromAddress = parsed.from.address.trim().toLowerCase();

  const automated = automatedReason(parsed.headers, fromAddress);
  if (automated) return { status: "dropped", code: `automated:${automated}` };

  if (fromAddress !== relay.destination) {
    return rejected(
      "wrong-sender",
      "This reply address only accepts replies from the mailbox the message was forwarded to. Your reply was not sent.",
    );
  }
  if (!senderAuthenticates(parsed.auth)) {
    return rejected(
      "unauthenticated",
      "Your reply could not be verified as coming from your mailbox (SPF, DKIM and DMARC did not pass), so it was not sent.",
    );
  }

  // Claim before sending. A second delivery of the same message finds the
  // claim and stops here, so the customer cannot receive the reply twice.
  const sourceMessageId =
    parsed.messageId ?? (await contentKey(ref.token, parsed));
  const replyId = nanoid();
  const claimed = await db
    .insert(forwardRelayReplies)
    .values({
      id: replyId,
      token: ref.token,
      sourceMessageId,
      fromAddress,
      outcome: "pending",
      createdAt: Math.floor(Date.now() / 1000),
    })
    .onConflictDoNothing({ target: forwardRelayReplies.sourceMessageId })
    .returning({ id: forwardRelayReplies.id });
  if (claimed.length === 0) return { status: "dropped", code: "duplicate" };

  const settle = async (outcome: RelayOutcome): Promise<RelayOutcome> => {
    await db
      .update(forwardRelayReplies)
      .set(
        outcome.status === "sent"
          ? { outcome: "sent", sentEmailId: outcome.sentEmailId }
          : { outcome: outcome.status, reason: outcome.code },
      )
      .where(eq(forwardRelayReplies.id, replyId));
    return outcome;
  };

  try {
    const [{ sentCount }] = await db
      .select({ sentCount: sql<number>`count(*)` })
      .from(forwardRelayReplies)
      .where(
        and(
          eq(forwardRelayReplies.token, ref.token),
          eq(forwardRelayReplies.outcome, "sent"),
        ),
      );
    if (sentCount >= MAX_REPLIES_PER_TOKEN) {
      return await settle(
        rejected(
          "too-many-replies",
          "Too many replies have been sent through this reply address. Reply to a more recent forwarded message, or answer in saasmail.",
        ),
      );
    }

    const [original] = await db
      .select({
        id: emails.id,
        personId: emails.personId,
        cc: emails.cc,
      })
      .from(emails)
      .where(eq(emails.id, relay.emailId))
      .limit(1);
    if (!original) {
      return await settle(
        rejected(
          "original-gone",
          "The message you replied to has been deleted, so your reply was not sent.",
        ),
      );
    }

    const replyAddress = buildReplyAddress(relay.inbox, ref.token) ?? "";
    const extracted = await extractReply({
      html: parsed.fullBodyHtml,
      text: parsed.fullBodyText,
      secrets: [ref.token, replyAddress],
    });
    if (!extracted.ok) {
      return await settle(
        extracted.reason === "empty"
          ? rejected(
              "empty-reply",
              `No reply text was found above the quoted message, so nothing was sent. Type your reply above the "${REPLY_MARKER}" line.`,
            )
          : rejected(
              "quote-not-removed",
              "The quoted message could not be separated from your reply, so nothing was sent. Delete the quoted text below your reply and send it again, or answer in saasmail.",
            ),
      );
    }

    // Attachments. A part the reply's HTML embeds by `cid:` belongs to the
    // message only if the kept part still shows it; the rest are images of
    // the quoted history. A kept one goes out as an ordinary attachment.
    const fullHtml = parsed.fullBodyHtml ?? "";
    const files: ParsedFile[] = [];
    for (const att of parsed.attachments) {
      const cid = att.contentId?.replace(/^<|>$/g, "") ?? null;
      const embedded = cid !== null && fullHtml.includes(`cid:${cid}`);
      if (embedded && !extracted.inlineCids.includes(cid)) continue;
      const bytes = new Uint8Array(att.content);
      files.push({
        filename: sanitizeFilename(att.filename),
        contentType: att.contentType,
        bytes,
        size: bytes.byteLength,
      });
    }
    if (files.length > MAX_ATTACHMENTS) {
      return await settle(
        rejected(
          "too-many-attachments",
          `Your reply has more than ${MAX_ATTACHMENTS} attachments, so it was not sent.`,
        ),
      );
    }
    const totalBytes = files.reduce((n, f) => n + f.size, 0);
    const maxBytes = await maxAttachmentBytesForInbox(db, env, relay.inbox);
    if (totalBytes > maxBytes) {
      return await settle(
        rejected(
          "attachments-too-large",
          `The attachments on your reply are larger than the ${Math.floor(maxBytes / (1024 * 1024))} MB this inbox can send, so it was not sent.`,
        ),
      );
    }

    // Reply to the sender and to whoever else the customer copied, so the
    // reply stays in the same conversation as the message it answers.
    const [person] = await db
      .select({ email: people.email })
      .from(people)
      .where(eq(people.id, original.personId))
      .limit(1);
    const customer = person?.email.trim().toLowerCase() ?? "";
    const ourDomains = internalDomainsFrom(identityRows);
    const seen = new Set<string>([customer, relay.destination, relay.inbox]);
    const cc: SendCcEntry[] = [];
    for (const entry of parseCc(original.cc)) {
      if (seen.has(entry.email)) continue;
      if (externalsOnly([entry.email], ourDomains).length === 0) continue;
      seen.add(entry.email);
      cc.push(entry);
    }

    const result = await replyToEmail({
      db,
      env,
      emailId: original.id,
      payload: {
        fromAddress: relay.inbox,
        bodyHtml: extracted.html,
        bodyText: extracted.text,
        ...(cc.length > 0 ? { cc } : {}),
      },
      files,
      allowed: SYSTEM_INBOX_ACCESS,
    });

    if (!result.ok) {
      return await settle(
        rejected("send-failed", `Your reply was not sent: ${result.message}`),
      );
    }
    if (result.status === "failed") {
      // The provider refused it for good. The row is in the Outbox for
      // whoever looks there, but the person who replied is not in saasmail.
      await db
        .update(forwardRelayReplies)
        .set({ sentEmailId: result.id })
        .where(eq(forwardRelayReplies.id, replyId));
      return await settle(
        rejected(
          "send-failed",
          "Your reply could not be delivered. It is listed in the Outbox in saasmail, where it can be retried.",
        ),
      );
    }
    return await settle({ status: "sent", sentEmailId: result.id });
  } catch (err) {
    // Tell the person rather than failing the delivery: a thrown handler makes
    // the sending server retry, and the retry would meet this reply's own
    // claim and be dropped in silence.
    console.error(
      "Forward relay error:",
      err instanceof Error ? err.message : "unknown error",
    );
    return await settle(
      rejected(
        "error",
        "Your reply could not be sent because of an error. Send it again, or answer in saasmail.",
      ),
    ).catch(() =>
      rejected(
        "error",
        "Your reply could not be sent because of an error. Send it again, or answer in saasmail.",
      ),
    );
  }
}
