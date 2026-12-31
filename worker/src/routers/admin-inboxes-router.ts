import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { and, eq, sql } from "drizzle-orm";
import { senderIdentities } from "../db/sender-identities.schema";
import { inboxAliases } from "../db/inbox-aliases.schema";
import { inboxPermissions } from "../db/inbox-permissions.schema";
import { emails } from "../db/emails.schema";
import { json200Response, json201Response } from "../lib/helpers";
import {
  MAX_SIGNATURE_HTML_LENGTH,
  sanitizeSignatureHtml,
} from "../lib/sanitize-signature";
import { GmailApiError, listSendAs } from "../lib/gmail/api";
import { GoogleAuthError } from "../lib/gmail/oauth";
import { getAccessToken } from "../lib/gmail/token";
import { clearGmailThreadIds } from "../lib/gmail/thread-ids";
import { ensureBackfillJobs } from "../lib/gmail/backfill-job";
import { gmailAuthConfig } from "../lib/gmail/sync";
import { getOutlookAccessToken, outlookAuthConfig } from "../lib/outlook/token";
import {
  getProfile as getOutlookProfile,
  MicrosoftAuthError,
} from "../lib/outlook/oauth";
import { domainProblem, listMailDomains } from "../lib/mail-domains";
import type { Variables } from "../variables";
import { buildReplyAddress } from "../lib/forward-relay";

type InboxesEnv = CloudflareBindings & {
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  /** Comma-separated domains, for instances deployed without the CLI. */
  MAIL_DOMAINS?: string;
};

const ForwardReplyModeSchema = z.enum(["direct", "relay"]);

export const adminInboxesRouter = new OpenAPIHono<{
  Bindings: InboxesEnv;
  Variables: Variables;
}>();

const InboxRowSchema = z.object({
  email: z.string(),
  displayName: z.string().nullable(),
  displayMode: z.enum(["thread", "chat"]),
  signatureHtml: z.string().nullable(),
  forwardTo: z.string().nullable(),
  forwardReplyMode: ForwardReplyModeSchema,
  assignedUserIds: z.array(z.string()),
  source: z.enum(["cloudflare", "gmail", "outlook"]),
  gmailAccountId: z.string().nullable(),
  outlookAccountId: z.string().nullable(),
  aliases: z.array(z.string()).openapi({
    description: "Extra addresses whose mail is delivered to this inbox.",
  }),
  aliasOf: z.string().nullable().openapi({
    description:
      "Set when this address used to receive mail itself and is now an alias: new mail goes to the inbox named here, older mail stays listed under this address.",
  }),
});

const listInboxesRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["Admin Inboxes"],
  description:
    "List all known inboxes (from received emails + sender_identities), with display name and assigned members.",
  responses: {
    ...json200Response(z.array(InboxRowSchema), "List of inboxes"),
  },
});

adminInboxesRouter.openapi(listInboxesRoute, async (c) => {
  const db = c.get("db");
  type Row = {
    email: string;
    displayName: string | null;
    displayMode: "thread" | "chat" | null;
    signatureHtml: string | null;
    forwardTo: string | null;
    forwardReplyMode: "direct" | "relay" | null;
    assignedUserIds: string | null;
    source: "cloudflare" | "gmail" | "outlook" | null;
    gmailAccountId: string | null;
    outlookAccountId: string | null;
  };
  const rows = await db.all<Row>(sql`
    WITH universe AS (
      SELECT DISTINCT recipient AS email FROM ${emails}
      UNION
      SELECT email FROM ${senderIdentities}
    )
    SELECT
      u.email AS email,
      s.display_name AS displayName,
      s.display_mode AS displayMode,
      s.signature_html AS signatureHtml,
      s.forward_to AS forwardTo,
      s.forward_reply_mode AS forwardReplyMode,
      s.source AS source,
      s.gmail_account_id AS gmailAccountId,
      s.outlook_account_id AS outlookAccountId,
      (
        SELECT COALESCE(
          '[' || GROUP_CONCAT('"' || ip.user_id || '"') || ']',
          '[]'
        )
        FROM ${inboxPermissions} ip
        WHERE ip.email = u.email
      ) AS assignedUserIds
    FROM universe u
    LEFT JOIN ${senderIdentities} s ON s.email = u.email
    ORDER BY u.email
  `);
  const aliasRows = await db
    .select()
    .from(inboxAliases)
    .orderBy(inboxAliases.alias);
  const aliasesByInbox = new Map<string, string[]>();
  for (const { alias, inbox } of aliasRows) {
    aliasesByInbox.set(inbox, [...(aliasesByInbox.get(inbox) ?? []), alias]);
  }
  const inboxByAlias = new Map(aliasRows.map((a) => [a.alias, a.inbox]));

  return c.json(
    rows.map((r) => ({
      email: r.email,
      displayName: r.displayName,
      displayMode: r.displayMode ?? "chat",
      signatureHtml: r.signatureHtml,
      forwardTo: r.forwardTo,
      forwardReplyMode: r.forwardReplyMode ?? "direct",
      assignedUserIds: r.assignedUserIds ? JSON.parse(r.assignedUserIds) : [],
      source: r.source ?? "cloudflare",
      gmailAccountId: r.gmailAccountId,
      outlookAccountId: r.outlookAccountId,
      aliases: aliasesByInbox.get(r.email.toLowerCase()) ?? [],
      aliasOf: inboxByAlias.get(r.email.toLowerCase()) ?? null,
    })),
    200,
  );
});

const listDomainsRoute = createRoute({
  method: "get",
  path: "/domains",
  tags: ["Admin Inboxes"],
  description:
    "List the mail domains this instance knows about and how each is set up. When managedBy is not null, new inboxes and aliases must use a listed domain.",
  responses: {
    ...json200Response(
      z.object({
        managedBy: z.enum(["cli", "config"]).nullable().openapi({
          description:
            "Where the list is kept: the saasmail CLI, or the MAIL_DOMAINS var. Null when neither lists any, and any domain is accepted.",
        }),
        domains: z.array(
          z.object({
            domain: z.string(),
            receives: z.boolean(),
            sends: z.boolean().nullable().openapi({
              description: "Null when only the outbound provider knows.",
            }),
            source: z.enum(["cli", "config", "mailbox", "inbox"]),
          }),
        ),
      }),
      "Mail domains",
    ),
  },
});

adminInboxesRouter.openapi(listDomainsRoute, async (c) =>
  c.json(await listMailDomains(c.get("db"), c.env.MAIL_DOMAINS), 200),
);

const createInboxRoute = createRoute({
  method: "post",
  path: "/",
  tags: ["Admin Inboxes"],
  description:
    "Create a new inbox by inserting a sender_identities row. Returns 409 if an identity already exists for that email, or the address is an alias of another inbox.",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            email: z.string().email(),
            displayName: z.string().min(1).nullable().optional(),
            displayMode: z.enum(["thread", "chat"]).optional(),
          }),
        },
      },
    },
  },
  responses: {
    ...json201Response(
      z.object({
        email: z.string(),
        displayName: z.string().nullable(),
        displayMode: z.enum(["thread", "chat"]),
        signatureHtml: z.string().nullable(),
        forwardTo: z.string().nullable(),
        forwardReplyMode: ForwardReplyModeSchema,
        assignedUserIds: z.array(z.string()),
      }),
      "Created inbox",
    ),
    400: {
      description: "The domain is not set up on this instance",
      content: {
        "application/json": {
          schema: z.object({ error: z.string() }),
        },
      },
    },
    409: {
      description: "Inbox already exists, or the address is an alias",
      content: {
        "application/json": {
          schema: z.object({ error: z.string() }),
        },
      },
    },
  },
});

adminInboxesRouter.openapi(createInboxRoute, async (c) => {
  const db = c.get("db");
  const body = c.req.valid("json");
  const email = body.email.trim().toLowerCase();
  const displayName = body.displayName ?? null;
  const displayMode = body.displayMode ?? "chat";
  const now = Math.floor(Date.now() / 1000);

  const existing = await db
    .select({ email: senderIdentities.email })
    .from(senderIdentities)
    .where(eq(senderIdentities.email, email))
    .limit(1);
  if (existing.length > 0) {
    return c.json({ error: "Inbox already exists" }, 409);
  }
  const [alias] = await db
    .select()
    .from(inboxAliases)
    .where(eq(inboxAliases.alias, email))
    .limit(1);
  if (alias) {
    return c.json(
      {
        error: `${email} is an alias of ${alias.inbox}. Remove the alias first to make it an inbox of its own.`,
      },
      409,
    );
  }
  const problem = domainProblem(
    await listMailDomains(db, c.env.MAIL_DOMAINS),
    email,
    "inbox",
  );
  if (problem) return c.json({ error: problem }, 400);

  await db.insert(senderIdentities).values({
    email,
    displayName,
    displayMode,
    createdAt: now,
    updatedAt: now,
  });

  return c.json(
    {
      email,
      displayName,
      displayMode,
      signatureHtml: null,
      forwardTo: null,
      forwardReplyMode: "direct",
      assignedUserIds: [],
    },
    201,
  );
});

const PatchInboxBodySchema = z
  .object({
    displayName: z.string().nullable().optional(),
    displayMode: z.enum(["thread", "chat"]).optional(),
    // Length cap prevents a single admin from blowing up storage and
    // the outbound-email payload. Real content is sanitized further
    // by `sanitizeSignatureHtml` in the handler.
    signatureHtml: z
      .string()
      .max(MAX_SIGNATURE_HTML_LENGTH)
      .nullable()
      .optional(),
    // Destination for per-inbox forwarding. "" clears it (the UI sends an empty
    // input as ""), so the union accepts a valid address, "", or null.
    forwardTo: z
      .union([z.string().email(), z.literal(""), z.null()])
      .optional(),
    // What a reply to a forwarded copy does: "direct" answers the customer
    // from the destination's own mailbox, "relay" sends it through this
    // instance as the inbox. Absent = unchanged.
    forwardReplyMode: ForwardReplyModeSchema.optional(),
    // Where this inbox's mail comes from. Absent = unchanged.
    source: z.enum(["cloudflare", "gmail", "outlook"]).optional(),
    // FK to gmail_accounts.id. Absent = unchanged; null clears it.
    gmailAccountId: z.string().nullable().optional(),
    // FK to outlook_accounts.id. Absent = unchanged; null clears it.
    outlookAccountId: z.string().nullable().optional(),
    // Google Group routing was attempted in this slice and withdrawn after
    // adversarial review found List-ID and Delivered-To are both
    // sender-forgeable — an attacker could pick which customer's timeline
    // their message lands on. The column still exists for a later slice;
    // nothing may configure it yet, so a non-null value here is rejected
    // outright (see the handler) rather than silently accepted or ignored.
    gmailGroupAddress: z.string().nullable().optional(),
  })
  .refine(
    (b) =>
      b.displayName !== undefined ||
      b.displayMode !== undefined ||
      b.signatureHtml !== undefined ||
      b.forwardTo !== undefined ||
      b.forwardReplyMode !== undefined ||
      b.source !== undefined ||
      b.gmailAccountId !== undefined ||
      b.outlookAccountId !== undefined ||
      b.gmailGroupAddress !== undefined,
    "must update at least one field",
  );

const patchInboxRoute = createRoute({
  method: "patch",
  path: "/{email}",
  tags: ["Admin Inboxes"],
  description:
    "Update display name, display mode, signature HTML, forward destination, forward reply mode, and/or Gmail source mapping for an inbox. forwardReplyMode 'relay' makes replies to a forwarded copy come back to this instance and go out as the inbox; it needs a forward destination and a Cloudflare-sourced inbox, and is reset to 'direct' when either goes away. Row is deleted only when all four display/forward fields are at defaults (null + 'chat' + null + null) and the inbox has no aliases. Google Group routing (gmailGroupAddress) is not accepted in this release.",
  request: {
    params: z.object({ email: z.string() }),
    body: {
      content: {
        "application/json": {
          schema: PatchInboxBodySchema,
        },
      },
    },
  },
  responses: {
    ...json200Response(
      z.object({
        email: z.string(),
        displayName: z.string().nullable(),
        displayMode: z.enum(["thread", "chat"]),
        signatureHtml: z.string().nullable(),
        forwardTo: z.string().nullable(),
        forwardReplyMode: ForwardReplyModeSchema,
        source: z.enum(["cloudflare", "gmail", "outlook"]),
        gmailAccountId: z.string().nullable(),
        outlookAccountId: z.string().nullable(),
      }),
      "Updated",
    ),
    400: {
      description:
        "Invalid forward destination, a forward reply mode this inbox cannot use, invalid source, a group address was supplied, or the connected Google account cannot send as this inbox",
      content: {
        "application/json": {
          schema: z.object({ error: z.string() }),
        },
      },
    },
    502: {
      description:
        "Gmail could not be reached to verify the mapping; nothing was saved",
      content: {
        "application/json": {
          schema: z.object({ error: z.string() }),
        },
      },
    },
    503: {
      description: "Gmail integration is not configured on this instance",
      content: {
        "application/json": {
          schema: z.object({ error: z.string() }),
        },
      },
    },
  },
});

adminInboxesRouter.openapi(patchInboxRoute, async (c) => {
  const db = c.get("db");
  const { email: emailParam } = c.req.valid("param");
  const body = c.req.valid("json");
  const now = Math.floor(Date.now() / 1000);

  // Normalise the address the way every other site does (`POST /` above, the
  // send path's inbox lookup, forwardTo below). Without this a PATCH to
  // `Support@Acme.dev` writes a row the send path — which lowercases before
  // looking up — can never find, so a mapping could pass the sendAs check
  // below and still be dead on arrival.
  const email = emailParam.trim().toLowerCase();

  // Google Group routing was attempted in this slice and withdrawn after
  // adversarial review found List-ID and Delivered-To are both
  // sender-forgeable — an attacker could choose which customer's timeline
  // their message landed on. Reject outright, before touching the row at
  // all: a rejected request must not half-apply the rest of the body.
  if (body.gmailGroupAddress != null) {
    return c.json(
      {
        error:
          "Google Group routing is not supported yet. Only personal mailboxes can be mapped to an inbox in this release.",
      },
      400,
    );
  }

  // Load current row (if any) so we can apply a partial update without losing
  // the field the caller didn't touch.
  const current = await db
    .select()
    .from(senderIdentities)
    .where(eq(senderIdentities.email, email))
    .limit(1);
  const currentRow = current[0];
  const aliases = await db
    .select({ alias: inboxAliases.alias })
    .from(inboxAliases)
    .where(eq(inboxAliases.inbox, email));

  const nextDisplayName =
    body.displayName !== undefined
      ? body.displayName === ""
        ? null
        : body.displayName
      : (currentRow?.displayName ?? null);
  const nextDisplayMode =
    body.displayMode !== undefined
      ? body.displayMode
      : (currentRow?.displayMode ?? "chat");
  // Sanitize at write time. Strips scripts / event handlers /
  // javascript: URLs before storage so a compromised admin token
  // can't turn this field into a stored-XSS vector for the rest of
  // the org. See sanitize-signature.ts for the threat model.
  const nextSignatureHtml =
    body.signatureHtml !== undefined
      ? body.signatureHtml === "" || body.signatureHtml === null
        ? null
        : await sanitizeSignatureHtml(body.signatureHtml)
      : (currentRow?.signatureHtml ?? null);
  const nextForwardTo =
    body.forwardTo !== undefined
      ? body.forwardTo === "" || body.forwardTo === null
        ? null
        : body.forwardTo.trim().toLowerCase()
      : (currentRow?.forwardTo ?? null);
  // `source` and `gmail_account_id` are one fact, not two.
  //
  // Merging them independently let either field be written without the other,
  // and the two halves of the feature read the pair differently: the sync
  // routes on `gmail_account_id` and the send path on `source`. So
  // `{"gmailAccountId": "..."}` alone wrote a mapping the send-as check never
  // saw, and `{"source": "cloudflare"}` alone left the id in place — the
  // operator had unmapped the inbox, the cron had not, and the UI rendered
  // "Cloudflare" for a row that was plainly Gmail-fed. Both are reachable
  // from the documented HTTP API and the MCP surface; only the admin UI
  // happens to always send the pair.
  //
  // What is written is therefore derived from the resulting STATE, and the
  // send-as verification below keys off that same state rather than off which
  // fields the request happened to carry.
  const sourceGiven = body.source !== undefined;
  const accountGiven = body.gmailAccountId !== undefined;
  const outlookGiven = body.outlookAccountId !== undefined;

  // Naming both providers' mailboxes, or an Outlook mailbox with a source
  // other than "outlook", has no single meaning — refuse rather than guess.
  // (Gmail's own contradiction with source "cloudflare" is checked below.)
  const gmailNamed = accountGiven && body.gmailAccountId !== null;
  const outlookNamed = outlookGiven && body.outlookAccountId !== null;
  if (
    (gmailNamed && outlookNamed) ||
    (gmailNamed && body.source === "outlook") ||
    (outlookNamed && sourceGiven && body.source !== "outlook")
  ) {
    return c.json(
      {
        error:
          'The source and the mailbox in this request contradict each other. Send source: "gmail" with a gmailAccountId, source: "outlook" with an outlookAccountId, or source: "cloudflare" on its own to unmap.',
      },
      400,
    );
  }

  // One body that says both things at once is a mistake worth naming rather
  // than silently resolving in a direction the caller may not have meant.
  if (
    sourceGiven &&
    accountGiven &&
    body.source === "cloudflare" &&
    body.gmailAccountId !== null
  ) {
    return c.json(
      {
        error:
          'source: "cloudflare" and a gmailAccountId contradict each other. Send source: "gmail" with the mailbox to map it, or source: "cloudflare" on its own to unmap it.',
      },
      400,
    );
  }

  let nextSource = sourceGiven
    ? body.source!
    : (currentRow?.source ?? "cloudflare");
  let nextGmailAccountId = accountGiven
    ? body.gmailAccountId!
    : (currentRow?.gmailAccountId ?? null);

  let nextOutlookAccountId = outlookGiven
    ? body.outlookAccountId!
    : (currentRow?.outlookAccountId ?? null);

  // Naming a mailbox is choosing its provider...
  if (gmailNamed && !sourceGiven) nextSource = "gmail";
  if (outlookNamed && !sourceGiven) nextSource = "outlook";
  // ...and an inbox reads from one place, so the provider it is not mapped
  // to (both, for Cloudflare) gives its mailbox up.
  if (nextSource !== "gmail") nextGmailAccountId = null;
  if (nextSource !== "outlook") nextOutlookAccountId = null;

  // Reject the tight self-forward loop at config time so the admin gets an
  // error instead of a silently-skipped forward. `buildForwardMessage` guards
  // this again at send time (and also catches forwards aimed at *other* inboxes
  // on this instance, which may not exist yet when the rule is saved).
  if (nextForwardTo !== null && nextForwardTo === email) {
    return c.json(
      { error: "Forward destination cannot be the inbox itself" },
      400,
    );
  }
  if (
    body.forwardTo !== undefined &&
    aliases.some((a) => a.alias === nextForwardTo)
  ) {
    return c.json(
      { error: "Forward destination cannot be one of this inbox's aliases" },
      400,
    );
  }

  // Reply relay ("relay") only means something for a forward that exists, on
  // an inbox whose mail Cloudflare delivers to this Worker — the reply has to
  // come back here, and a synced Google or Microsoft mailbox would receive it
  // itself. Asking for it where it cannot work is an error; an inbox that
  // stops qualifying (the destination is cleared, the source changes) falls
  // back to "direct" rather than keeping a mode that silently does nothing.
  const relayPossible = nextForwardTo !== null && nextSource === "cloudflare";
  if (body.forwardReplyMode === "relay") {
    if (nextForwardTo === null) {
      return c.json(
        {
          error:
            "Set a forward destination before turning on replying by email.",
        },
        400,
      );
    }
    if (nextSource !== "cloudflare") {
      return c.json(
        {
          error:
            "Replying by email is only available for inboxes that receive their mail through Cloudflare.",
        },
        400,
      );
    }
    if (buildReplyAddress(email, "0".repeat(20)) === null) {
      return c.json(
        {
          error:
            "This inbox's address is too long to carry a reply address, so replying by email cannot be turned on for it.",
        },
        400,
      );
    }
  }
  const requestedReplyMode =
    body.forwardReplyMode ?? currentRow?.forwardReplyMode ?? "direct";
  const nextForwardReplyMode = relayPossible ? requestedReplyMode : "direct";

  // A Gmail source with no mailbox names nothing to sync from, and the
  // sendAs check below is skipped for it because there is no account to ask —
  // so without this it is the one way to write an unverified "gmail" row.
  // Not reachable from the UI, which always sends both fields together.
  if (nextSource === "gmail" && nextGmailAccountId === null) {
    return c.json(
      {
        error:
          'A Gmail inbox must name the connected mailbox it reads from. Send gmailAccountId alongside source: "gmail", or use source: "cloudflare" to unmap it.',
      },
      400,
    );
  }

  // A Gmail mapping is only usable if the connected account may actually put
  // this address in a From: header. Until this check existed, a wrong mapping
  // was saved happily and only surfaced when a real reply bounced.
  //
  // Keyed on the RESULTING mapping, not on `body.source`. Entering this block
  // only when the request carried `source` is what let
  // `{"gmailAccountId": "..."}` write a mapping with no `sendAs` call at all
  // — the gate skipped entirely by the one field that creates the thing it
  // gates. A non-null `nextGmailAccountId` now implies `nextSource ===
  // "gmail"` by construction above, so this is the whole condition.
  //
  // Still only when the mapping is new or changed: re-checking on every
  // unrelated edit would make renaming an inbox fail whenever Gmail is
  // unreachable, and an unchanged mapping was already checked when it was
  // saved.
  if (
    nextGmailAccountId !== null &&
    (currentRow?.source !== "gmail" ||
      currentRow?.gmailAccountId !== nextGmailAccountId)
  ) {
    const cfg = await gmailAuthConfig(db, c.env);
    if (!cfg) {
      return c.json(
        {
          error:
            "Google is not set up yet. Add its OAuth client ID and secret under Inboxes → Connected mailboxes → Google settings.",
        },
        503,
      );
    }

    let sendAs: string[];
    try {
      const accessToken = await getAccessToken(db, nextGmailAccountId, cfg);
      sendAs = await listSendAs(accessToken);
    } catch (e) {
      // Log a code, never the error's free text and never the token: this
      // path holds an access token, and an admin-facing message plus a log
      // line are both places it must never reach.
      const reason =
        e instanceof GmailApiError || e instanceof GoogleAuthError
          ? e.code
          : "sendas_check_failed";
      console.error(
        `[admin-inboxes] could not verify the Gmail mapping for ${email} (account ${nextGmailAccountId}): ${reason}`,
      );
      // Refuse rather than save something unverified — an unchecked mapping
      // that looks checked is exactly the failure this guard exists to stop.
      return c.json(
        {
          error: `Could not verify that ${email} can be sent from the connected Google account, so the mapping was not saved. Please try again.`,
        },
        502,
      );
    }

    // Both sides are normalised: `listSendAs` lowercases Gmail's, and `email`
    // was normalised at the top of this handler.
    if (!sendAs.includes(email)) {
      return c.json(
        {
          error: `The connected Google account cannot send as ${email}, so the mapping was not saved. Add ${email} under "Send mail as" in that account's Gmail settings, verify it, then map this inbox again.`,
        },
        400,
      );
    }
  }

  if (nextSource === "outlook" && nextOutlookAccountId === null) {
    return c.json(
      {
        error:
          'An Outlook inbox must name the connected mailbox it reads from. Send outlookAccountId alongside source: "outlook", or use source: "cloudflare" to unmap it.',
      },
      400,
    );
  }

  // The Outlook counterpart of the send-as check above: the mailbox must
  // receive (and so can send) as this address — its own address or one of
  // its aliases. Microsoft lists aliases for work and school accounts; a
  // personal account offers only its own address.
  if (
    nextOutlookAccountId !== null &&
    (currentRow?.source !== "outlook" ||
      currentRow?.outlookAccountId !== nextOutlookAccountId)
  ) {
    const cfg = await outlookAuthConfig(db, c.env);
    if (!cfg) {
      return c.json(
        {
          error:
            "Microsoft is not set up yet. Add its app registration's client ID and secret under Inboxes → Connected mailboxes → Microsoft settings.",
        },
        503,
      );
    }
    let addresses: string[];
    try {
      const token = await getOutlookAccessToken(db, nextOutlookAccountId, cfg);
      const profile = await getOutlookProfile(token);
      addresses = [profile.emailAddress, ...profile.aliases];
    } catch (e) {
      const reason =
        e instanceof MicrosoftAuthError ? e.code : "address_check_failed";
      console.error(
        `[admin-inboxes] could not verify the Outlook mapping for ${email} (account ${nextOutlookAccountId}): ${reason}`,
      );
      return c.json(
        {
          error: `Could not verify that ${email} belongs to the connected Microsoft mailbox, so the mapping was not saved. Please try again.`,
        },
        502,
      );
    }
    if (!addresses.includes(email)) {
      return c.json(
        {
          error: `The connected Microsoft mailbox does not receive mail as ${email}, so the mapping was not saved. Map its own address (${addresses[0]}), or add ${email} as an alias of that mailbox in Microsoft 365 first.`,
        },
        400,
      );
    }
  }

  const outlookMappingChanged =
    nextOutlookAccountId !== (currentRow?.outlookAccountId ?? null);

  // The mailbox this inbox's stored Gmail thread ids came from is about to
  // stop being the mailbox it reads from. Those ids are per-MAILBOX and
  // nothing records which account issued them, so from here on they are
  // claims no one can check — and handing one to a different account's
  // `messages.send` is a 4xx, which is terminal, which is never queued. See
  // `clearGmailThreadIds`.
  const mappingChanged =
    nextGmailAccountId !== (currentRow?.gmailAccountId ?? null);

  // All fields at defaults → delete the row to keep the table sparse, unless
  // aliases still deliver here: without the row the inbox could drop off the
  // list while mail keeps arriving in it.
  if (
    aliases.length === 0 &&
    nextDisplayName === null &&
    nextDisplayMode === "chat" &&
    nextSignatureHtml === null &&
    nextForwardTo === null &&
    nextSource === "cloudflare" &&
    nextGmailAccountId === null &&
    nextOutlookAccountId === null
  ) {
    await db.delete(senderIdentities).where(eq(senderIdentities.email, email));
    if (mappingChanged) await clearGmailThreadIds(db, [email]);
    return c.json(
      {
        email,
        displayName: null,
        displayMode: "chat",
        signatureHtml: null,
        forwardTo: null,
        forwardReplyMode: "direct",
        source: "cloudflare",
        gmailAccountId: null,
        outlookAccountId: null,
      },
      200,
    );
  }

  await db
    .insert(senderIdentities)
    .values({
      email,
      displayName: nextDisplayName,
      displayMode: nextDisplayMode,
      signatureHtml: nextSignatureHtml,
      forwardTo: nextForwardTo,
      forwardReplyMode: nextForwardReplyMode,
      source: nextSource,
      gmailAccountId: nextGmailAccountId,
      outlookAccountId: nextOutlookAccountId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: senderIdentities.email,
      set: {
        displayName: nextDisplayName,
        displayMode: nextDisplayMode,
        signatureHtml: nextSignatureHtml,
        forwardTo: nextForwardTo,
        forwardReplyMode: nextForwardReplyMode,
        source: nextSource,
        gmailAccountId: nextGmailAccountId,
        outlookAccountId: nextOutlookAccountId,
        updatedAt: now,
      },
    });

  if (mappingChanged) await clearGmailThreadIds(db, [email]);

  // A mailbox is usually connected before any inbox is mapped to it, so this
  // is the moment its import can actually run. Start it now rather than at
  // the next cron tick; the cron starts it anyway if this does not.
  // Best effort: the mapping is already saved, and must not be reported as
  // failed because a job did not start.
  if (mappingChanged && nextGmailAccountId) {
    await ensureBackfillJobs(db, c.env, nextGmailAccountId).catch(() => {});
  }
  if (outlookMappingChanged && nextOutlookAccountId) {
    await ensureBackfillJobs(db, c.env, nextOutlookAccountId).catch(() => {});
  }

  return c.json(
    {
      email,
      displayName: nextDisplayName,
      displayMode: nextDisplayMode,
      signatureHtml: nextSignatureHtml,
      forwardTo: nextForwardTo,
      forwardReplyMode: nextForwardReplyMode,
      source: nextSource,
      gmailAccountId: nextGmailAccountId,
      outlookAccountId: nextOutlookAccountId,
    },
    200,
  );
});

const putAssignmentsRoute = createRoute({
  method: "put",
  path: "/{email}/assignments",
  tags: ["Admin Inboxes"],
  description:
    "Replace the full set of member user IDs assigned to this inbox.",
  request: {
    params: z.object({ email: z.string() }),
    body: {
      content: {
        "application/json": {
          schema: z.object({ userIds: z.array(z.string()) }),
        },
      },
    },
  },
  responses: {
    ...json200Response(
      z.object({ email: z.string(), assignedUserIds: z.array(z.string()) }),
      "Assignments replaced",
    ),
  },
});

adminInboxesRouter.openapi(putAssignmentsRoute, async (c) => {
  const db = c.get("db");
  const currentUser = c.get("user");
  const { email } = c.req.valid("param");
  const { userIds } = c.req.valid("json");
  const now = Math.floor(Date.now() / 1000);

  await db.delete(inboxPermissions).where(eq(inboxPermissions.email, email));
  if (userIds.length > 0) {
    await db.insert(inboxPermissions).values(
      userIds.map((userId) => ({
        userId,
        email,
        createdAt: now,
        createdBy: currentUser.id,
      })),
    );
  }
  return c.json({ email, assignedUserIds: userIds }, 200);
});

const deleteInboxRoute = createRoute({
  method: "delete",
  path: "/{email}",
  tags: ["Admin Inboxes"],
  description:
    "Delete an inbox (sender_identity row + its inbox_permissions and aliases). Inbound emails are not removed.",
  request: {
    params: z.object({ email: z.string() }),
  },
  responses: {
    ...json200Response(z.object({ success: z.literal(true) }), "Inbox deleted"),
    404: {
      description: "Inbox not found",
      content: {
        "application/json": {
          schema: z.object({ error: z.string() }),
        },
      },
    },
  },
});

adminInboxesRouter.openapi(deleteInboxRoute, async (c) => {
  const db = c.get("db");
  const { email } = c.req.valid("param");

  const existing = await db
    .select({ email: senderIdentities.email })
    .from(senderIdentities)
    .where(eq(senderIdentities.email, email))
    .limit(1);
  if (existing.length === 0) {
    return c.json({ error: "Inbox not found" }, 404);
  }

  await db.delete(inboxPermissions).where(eq(inboxPermissions.email, email));
  await db
    .delete(inboxAliases)
    .where(eq(inboxAliases.inbox, email.trim().toLowerCase()));
  await db.delete(senderIdentities).where(eq(senderIdentities.email, email));

  return c.json({ success: true as const }, 200);
});

const AliasListSchema = z.object({
  email: z.string(),
  aliases: z.array(z.string()),
});
const aliasError = (description: string) => ({
  description,
  content: {
    "application/json": { schema: z.object({ error: z.string() }) },
  },
});

const addAliasRoute = createRoute({
  method: "post",
  path: "/{email}/aliases",
  tags: ["Admin Inboxes"],
  description:
    "Add an alias: an extra address, on any domain routed to this instance, whose new mail is delivered to this inbox. Mail the address already received stays where it is.",
  request: {
    params: z.object({ email: z.string() }),
    body: {
      content: {
        "application/json": {
          schema: z.object({ alias: z.string().trim().email() }),
        },
      },
    },
  },
  responses: {
    ...json201Response(AliasListSchema, "The inbox's aliases"),
    400: aliasError(
      "The alias is the inbox's own address or its forward destination, or its domain is not set up to receive mail here",
    ),
    404: aliasError("Inbox not found"),
    409: aliasError("The address is already an inbox or an alias"),
  },
});

adminInboxesRouter.openapi(addAliasRoute, async (c) => {
  const db = c.get("db");
  const email = c.req.valid("param").email.trim().toLowerCase();
  const alias = c.req.valid("json").alias.toLowerCase();
  const now = Math.floor(Date.now() / 1000);

  if (alias === email) {
    return c.json({ error: "That is already this inbox's address." }, 400);
  }

  const identities = await db
    .select({
      email: senderIdentities.email,
      forwardTo: senderIdentities.forwardTo,
    })
    .from(senderIdentities);
  const own = identities.find((i) => i.email.toLowerCase() === email);
  if (!own) {
    // An inbox can exist only through the mail it received.
    const [received] = await db
      .select({ id: emails.id })
      .from(emails)
      .where(eq(emails.recipient, email))
      .limit(1);
    if (!received) return c.json({ error: "Inbox not found" }, 404);
  }
  if (own?.forwardTo?.toLowerCase() === alias) {
    return c.json(
      {
        error: `This inbox forwards to ${alias}, so it can't also be an alias. Clear Forward to first.`,
      },
      400,
    );
  }
  if (identities.some((i) => i.email.toLowerCase() === alias)) {
    return c.json(
      {
        error: `${alias} is already an inbox. Delete that inbox first to use its address as an alias.`,
      },
      409,
    );
  }

  const taken = await db
    .select()
    .from(inboxAliases)
    .where(sql`${inboxAliases.alias} IN (${alias}, ${email})`);
  const parent = taken.find((t) => t.alias === email);
  if (parent) {
    return c.json(
      {
        error: `${email} is itself an alias of ${parent.inbox}. Add the alias there instead.`,
      },
      409,
    );
  }
  const holder = taken.find((t) => t.alias === alias);
  if (holder && holder.inbox !== email) {
    return c.json(
      { error: `${alias} is already an alias of ${holder.inbox}.` },
      409,
    );
  }
  // The alias has aliases of its own: chaining would strand their mail.
  const [child] = await db
    .select()
    .from(inboxAliases)
    .where(eq(inboxAliases.inbox, alias))
    .limit(1);
  if (child) {
    return c.json(
      { error: `${alias} has aliases of its own. Remove them first.` },
      409,
    );
  }

  if (!holder) {
    const problem = domainProblem(
      await listMailDomains(db, c.env.MAIL_DOMAINS),
      alias,
      "alias",
    );
    if (problem) return c.json({ error: problem }, 400);
  }

  await db
    .insert(senderIdentities)
    .values({
      email,
      displayMode: "chat",
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
  await db
    .insert(inboxAliases)
    .values({ alias, inbox: email, createdAt: now })
    .onConflictDoNothing();

  return c.json({ email, aliases: await aliasesOf(db, email) }, 201);
});

const removeAliasRoute = createRoute({
  method: "delete",
  path: "/{email}/aliases/{alias}",
  tags: ["Admin Inboxes"],
  description:
    "Remove an alias. Mail it already delivered stays in the inbox; new mail to the address starts an inbox of its own.",
  request: {
    params: z.object({ email: z.string(), alias: z.string() }),
  },
  responses: {
    ...json200Response(AliasListSchema, "The inbox's remaining aliases"),
    404: aliasError("Alias not found on this inbox"),
  },
});

adminInboxesRouter.openapi(removeAliasRoute, async (c) => {
  const db = c.get("db");
  const params = c.req.valid("param");
  const email = params.email.trim().toLowerCase();
  const removed = await db
    .delete(inboxAliases)
    .where(
      and(
        eq(inboxAliases.inbox, email),
        eq(inboxAliases.alias, params.alias.trim().toLowerCase()),
      ),
    )
    .returning({ alias: inboxAliases.alias });
  if (removed.length === 0) return c.json({ error: "Alias not found" }, 404);
  return c.json({ email, aliases: await aliasesOf(db, email) }, 200);
});

async function aliasesOf(
  db: Variables["db"],
  inbox: string,
): Promise<string[]> {
  const rows = await db
    .select({ alias: inboxAliases.alias })
    .from(inboxAliases)
    .where(eq(inboxAliases.inbox, inbox))
    .orderBy(inboxAliases.alias);
  return rows.map((r) => r.alias);
}

const listUserInboxesRoute = createRoute({
  method: "get",
  path: "/users/{id}/inboxes",
  tags: ["Admin Inboxes"],
  description: "List inboxes assigned to a specific user.",
  request: {
    params: z.object({ id: z.string() }),
  },
  responses: {
    ...json200Response(z.array(z.string()), "List of inbox addresses"),
  },
});

adminInboxesRouter.openapi(listUserInboxesRoute, async (c) => {
  const db = c.get("db");
  const { id } = c.req.valid("param");
  const rows = await db
    .select({ email: inboxPermissions.email })
    .from(inboxPermissions)
    .where(eq(inboxPermissions.userId, id));
  return c.json(
    rows.map((r) => r.email),
    200,
  );
});
