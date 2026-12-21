// docs/inboxes.md, "Plus addresses": an admin lets a Cloudflare-routed inbox
// take mail to its plus addresses.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import {
  applyMigrations,
  authFetch,
  cleanDb,
  createTestUser,
  getDb,
} from "./helpers";
import { senderIdentities } from "../db/sender-identities.schema";

const INBOX = "support@postyard.test";

function patch(apiKey: string, body: unknown) {
  return authFetch(`/api/admin/inboxes/${encodeURIComponent(INBOX)}`, {
    apiKey,
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

async function identity() {
  const [row] = await getDb()
    .select()
    .from(senderIdentities)
    .where(eq(senderIdentities.email, INBOX));
  return row;
}

async function addIdentity(
  values: Partial<typeof senderIdentities.$inferInsert> = {},
) {
  const now = Math.floor(Date.now() / 1000);
  await getDb()
    .insert(senderIdentities)
    .values({ email: INBOX, createdAt: now, updatedAt: now, ...values });
}

let apiKey = "";

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await cleanDb();
  apiKey = (await createTestUser({ role: "admin" })).apiKey;
});

describe("PATCH /api/admin/inboxes/{email} — plusAddresses", () => {
  it("turns it on, lists it, audits it, and turns it off again", async () => {
    const on = await patch(apiKey, { plusAddresses: true });
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({ plusAddresses: true });
    expect((await identity()).plusAddresses).toBe(1);

    const list = (await (
      await authFetch("/api/admin/inboxes", { apiKey })
    ).json()) as Array<{ email: string; plusAddresses: boolean }>;
    expect(list.find((r) => r.email === INBOX)?.plusAddresses).toBe(true);

    const audit = await env.DB.prepare(
      "SELECT details FROM audit_events WHERE action = 'inbox.updated' AND target_id = ?",
    )
      .bind(INBOX)
      .first<{ details: string }>();
    expect(JSON.parse(audit!.details)).toMatchObject({
      plusAddresses: { from: false, to: true },
    });

    // Everything else is at its defaults, so the row goes with the switch.
    const off = await patch(apiKey, { plusAddresses: false });
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ plusAddresses: false });
    expect(await identity()).toBeUndefined();
  });

  it("keeps the row when only the other settings go back to defaults", async () => {
    await addIdentity({ displayName: "Support", plusAddresses: 1 });
    const res = await patch(apiKey, { displayName: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ plusAddresses: true });
    expect(await identity()).toMatchObject({
      displayName: null,
      plusAddresses: 1,
    });
  });

  it("leaves it alone when a request does not name it", async () => {
    await addIdentity({ plusAddresses: 1 });
    expect((await patch(apiKey, { displayName: "Support" })).status).toBe(200);
    expect((await identity()).plusAddresses).toBe(1);
  });

  it("refuses it on a Gmail-mapped inbox (400)", async () => {
    await addIdentity({ source: "gmail", gmailAccountId: "g-1" });
    const res = await patch(apiKey, { plusAddresses: true });
    expect(res.status).toBe(400);
    expect((await identity()).plusAddresses).toBe(0);
  });

  it("refuses it in the same PATCH that maps the inbox to Outlook (400)", async () => {
    const res = await patch(apiKey, {
      source: "outlook",
      outlookAccountId: "o-1",
      plusAddresses: true,
    });
    expect(res.status).toBe(400);
    expect(await identity()).toBeUndefined();
  });

  it("accepts turning it off on a mapped inbox", async () => {
    await addIdentity({ source: "gmail", gmailAccountId: "g-1" });
    const res = await patch(apiKey, { plusAddresses: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ plusAddresses: false });
  });
});
