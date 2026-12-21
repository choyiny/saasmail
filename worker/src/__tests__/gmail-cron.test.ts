import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import { env } from "cloudflare:workers";
import { gmailAccounts } from "../db/gmail-accounts.schema";
import { senderIdentities } from "../db/sender-identities.schema";
import { emails } from "../db/emails.schema";
import { encryptSecret } from "../lib/crypto";
import { getDb, applyMigrations, cleanDb } from "./helpers";
import worker from "../index";

// 32 bytes ("0123456789abcdef" twice), base64-encoded — matches
// TOKEN_ENCRYPTION_KEY in vitest.config.test.ts.
const KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";

function b64url(s: string) {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function rawEmail(opts: {
  from: string;
  deliveredTo: string;
  messageId: string;
}) {
  return [
    `From: ${opts.from}`,
    `To: ${opts.deliveredTo}`,
    `Delivered-To: ${opts.deliveredTo}`,
    `Message-ID: ${opts.messageId}`,
    `Subject: Cron-synced subject`,
    `Content-Type: text/plain; charset=utf-8`,
    ``,
    `body text`,
  ].join("\r\n");
}

/** Stubs the three Gmail endpoints needed to sync a single new message. */
function stubGmail(opts: { messageId: string; raw: string }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });

      if (url.includes("oauth2.googleapis.com/token")) {
        return json({ access_token: "at-1", expires_in: 3599 });
      }
      if (url.includes("/users/me/history")) {
        return json({
          history: [
            {
              id: "9001",
              messagesAdded: [{ message: { id: opts.messageId } }],
            },
          ],
          historyId: "9100",
        });
      }
      if (url.includes(`/users/me/messages/${opts.messageId}`)) {
        return json({
          id: opts.messageId,
          threadId: `t-${opts.messageId}`,
          labelIds: ["INBOX"],
          raw: b64url(opts.raw),
        });
      }
      return json({}, 200);
    }),
  );
}

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await cleanDb();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * Runs the Worker's real `scheduled()` export in-process (imported from
 * `../index`, not through the `exports` RPC boundary, so the promise it hands
 * to `ctx.waitUntil` can be awaited here). Taking the Gmail sync out of the
 * cron tick makes this test fail.
 */
describe("Gmail sync on the cron tick", () => {
  it("scheduled() ingests a new Gmail message and advances the account's cursor", async () => {
    const now = Math.floor(Date.now() / 1000);
    await getDb()
      .insert(gmailAccounts)
      .values({
        id: "acct-1",
        emailAddress: "collector@acme.dev",
        refreshTokenEncrypted: await encryptSecret("rt-1", KEY),
        accessToken: null,
        expiresAt: null,
        historyId: "9000",
        connectedBy: "user-1",
        createdAt: now,
        updatedAt: now,
      });
    await getDb().insert(senderIdentities).values({
      email: "support@acme.dev",
      displayName: "support@acme.dev",
      source: "gmail",
      gmailAccountId: "acct-1",
      gmailGroupAddress: null,
      createdAt: now,
      updatedAt: now,
    });

    stubGmail({
      messageId: "m1",
      raw: rawEmail({
        from: "jane@example.com",
        deliveredTo: "support@acme.dev",
        messageId: "<cron1@example.com>",
      }),
    });

    const waits: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => {
        waits.push(p);
      },
      passThroughOnException: () => {},
      props: {},
    } as unknown as ExecutionContext;
    await worker.scheduled(
      { cron: "*/5 * * * *", scheduledTime: Date.now() } as ScheduledEvent,
      env as unknown as CloudflareBindings,
      ctx,
    );
    await Promise.all(waits);

    const rows = await getDb().select().from(emails);
    expect(rows).toHaveLength(1);
    expect(rows[0].recipient).toBe("support@acme.dev");
    expect(rows[0].gmailMessageId).toBe("m1");

    const [account] = await getDb().select().from(gmailAccounts);
    expect(account.historyId).toBe("9100");
  });
});
