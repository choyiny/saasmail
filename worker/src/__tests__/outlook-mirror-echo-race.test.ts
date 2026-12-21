// docs/outlook.md: the Sent Items copy of a reply Postyard sent through
// Outlook comes back through the sync and is recognised by its Message-ID.
// Graph's sendMail returns no id, so Postyard's own row has no Outlook id and
// the unique (outlook_message_id, from_address) index cannot see that pair:
// the mirror's Message-ID check has to hold even when the send writes its row
// between the mirror's read and its insert.
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { applyMigrations, cleanDb, getDb } from "./helpers";
import { sentEmails } from "../db/sent-emails.schema";
import { attachments } from "../db/attachments.schema";
import { insertSentRowReplacingEcho } from "../lib/direct-send";
import { mirrorSentMessage } from "../lib/gmail/sync";
import { parseRaw } from "../lib/email-parser";
import type { EmailSender } from "../lib/email-sender/types";

const INBOX = "jane@contoso.com";
const MESSAGE_ID = "<reply-1@contoso.com>";
const NOW = 1_800_000_000;
const OUTLOOK = { provider: "outlook" } as unknown as EmailSender;

type Db = ReturnType<typeof getDb>;

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await cleanDb();
  const listed = await env.R2.list({ prefix: "attachments/sent/" });
  if (listed.objects.length > 0) {
    await env.R2.delete(listed.objects.map((o) => o.key));
  }
});

function sentCopy(withAttachment: boolean): string {
  const head = [
    `From: ${INBOX}`,
    `To: customer@example.com`,
    `Message-ID: ${MESSAGE_ID}`,
    `Date: Tue, 14 Oct 2025 10:00:00 +0000`,
    `Subject: Re: Question`,
  ];
  if (!withAttachment) {
    return [
      ...head,
      `Content-Type: text/plain; charset=utf-8`,
      ``,
      `body text`,
    ].join("\r\n");
  }
  return [
    ...head,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/mixed; boundary="b1"`,
    ``,
    `--b1`,
    `Content-Type: text/plain; charset=utf-8`,
    ``,
    `body text`,
    `--b1`,
    `Content-Type: text/plain; name="notes.txt"`,
    `Content-Disposition: attachment; filename="notes.txt"`,
    ``,
    `the attached notes`,
    `--b1--`,
    ``,
  ].join("\r\n");
}

/** Postyard's own row for the reply: no Outlook id, as sendMail gives none. */
async function sendWritesItsRow(db: Db, id: string) {
  await insertSentRowReplacingEcho(
    db,
    env as unknown as CloudflareBindings,
    OUTLOOK,
    {
      id,
      fromAddress: INBOX,
      toAddress: "customer@example.com",
      subject: "Re: Question",
      messageId: MESSAGE_ID,
      status: "sent",
      sentAt: NOW,
      createdAt: NOW,
    },
  );
}

/** Defers a query builder's execution until `before` has run. */
function deferred(builder: object, before: () => Promise<void>): object {
  return new Proxy(builder, {
    get(target, prop) {
      if (prop === "then") {
        return (
          resolve: (value: unknown) => unknown,
          reject: (reason: unknown) => unknown,
        ) =>
          before()
            .then(() => target as PromiseLike<unknown>)
            .then(resolve, reject);
      }
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const next = value.apply(target, args);
        return next === target || (next && typeof next === "object")
          ? deferred(next, before)
          : next;
      };
    },
  });
}

/**
 * The real database, with `hook` run once just before the mirror's first
 * write to `sent_emails` executes, after both of its echo reads.
 */
function beforeSentInsert(db: Db, hook: () => Promise<void>): Db {
  let fired = false;
  const once = async () => {
    if (fired) return;
    fired = true;
    await hook();
  };
  return new Proxy(db, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (prop === "insert") {
        return (table: unknown) => {
          const builder = target.insert(table as typeof sentEmails);
          return table === sentEmails ? deferred(builder, once) : builder;
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as Db;
}

async function mirror(db: Db, outlookId: string, withAttachment = false) {
  const bytes = new TextEncoder().encode(sentCopy(withAttachment));
  const parsed = await parseRaw(bytes, {
    from: INBOX,
    to: INBOX,
  });
  return mirrorSentMessage(db, {
    env: env as unknown as CloudflareBindings,
    ids: { provider: "outlook", messageId: outlookId },
    parsed,
    inbox: INBOX,
    internalDomains: ["contoso.com"],
    historical: false,
  });
}

async function rowsForMessage(db: Db) {
  return db
    .select({ id: sentEmails.id, outlookId: sentEmails.outlookMessageId })
    .from(sentEmails)
    .where(eq(sentEmails.messageId, MESSAGE_ID));
}

describe("Outlook Sent mirror racing Postyard's own send", () => {
  it.each([
    { name: "a plain reply", withAttachment: false },
    { name: "a reply with an attachment", withAttachment: true },
  ])(
    "$name: the send writes its row between the mirror's read and insert",
    async ({ withAttachment }) => {
      const db = getDb();
      const racing = beforeSentInsert(db, () => sendWritesItsRow(db, "send-1"));

      await expect(mirror(racing, "ol-1", withAttachment)).resolves.toBe(false);

      expect(await rowsForMessage(db)).toEqual([
        { id: "send-1", outlookId: null },
      ]);
      // The refused mirror's files belong to no row: none may be left.
      const [{ n }] = await db.all<{ n: number }>(sql`
        SELECT count(*) AS n FROM ${attachments}
        WHERE ${attachments.kind} = 'sent'
          AND ${attachments.emailId} NOT IN (SELECT id FROM sent_emails)
      `);
      expect(n).toBe(0);
      const objects = await env.R2.list({ prefix: "attachments/sent/" });
      expect(objects.objects).toHaveLength(0);
    },
  );

  it("two overlapping ticks mirror the same Sent Items message once", async () => {
    const db = getDb();
    let second: Promise<boolean> | undefined;
    // The first tick's insert waits until the second tick has finished:
    // both passed the echo reads before either wrote.
    const racing = beforeSentInsert(db, async () => {
      second = mirror(db, "ol-1");
      await second;
    });

    const first = await mirror(racing, "ol-1");

    expect([first, await second]).toEqual([false, true]);
    expect(await rowsForMessage(db)).toEqual([
      { id: expect.any(String), outlookId: "ol-1" },
    ]);
  });
});
