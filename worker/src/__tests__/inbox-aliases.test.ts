import { beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import app from "../index";
import { handleEmail } from "../email-handler";
import { emails } from "../db/emails.schema";
import { inboxAliases } from "../db/inbox-aliases.schema";
import { installState } from "../db/install-state.schema";
import { senderIdentities } from "../db/sender-identities.schema";
import { fetchInternalDomains } from "../lib/internal-domains";
import {
  applyMigrations,
  authFetch,
  cleanDb,
  createTestEmail,
  createTestPerson,
  createTestUser,
  getDb,
} from "./helpers";

const SUPPORT = "support@acme.com";
const ALIAS = "hello@brand.org";
let apiKey: string;

beforeEach(async () => {
  await applyMigrations();
  await cleanDb();
  await getDb().delete(installState);
  ({ apiKey } = await createTestUser({ role: "admin" }));
});

async function addInbox(email: string, forwardTo: string | null = null) {
  await getDb().insert(senderIdentities).values({
    email,
    displayMode: "chat",
    forwardTo,
    createdAt: 1,
    updatedAt: 1,
  });
}
const base = (inbox: string) =>
  `/api/admin/inboxes/${encodeURIComponent(inbox)}`;
const addAlias = (inbox: string, alias: string, key = apiKey) =>
  authFetch(`${base(inbox)}/aliases`, {
    apiKey: key,
    method: "POST",
    body: JSON.stringify({ alias }),
  });

async function deliver(to: string, messageId: string, cc?: string) {
  const raw = [
    "From: Jane <jane@customer.net>",
    `To: ${to}`,
    ...(cc ? [`Cc: ${cc}`] : []),
    "Subject: Hi",
    `Message-ID: ${messageId}`,
    "",
    "Hello",
  ].join("\r\n");
  const pending: Promise<unknown>[] = [];
  await handleEmail(
    {
      from: "jane@customer.net",
      to,
      headers: new Headers({ "message-id": messageId }),
      raw: new Response(raw).body!,
      rawSize: raw.length,
      setReject: () => {},
      forward: async () => {},
      reply: async () => {},
    } as unknown as ForwardableEmailMessage,
    env,
    {
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext,
  );
  await Promise.allSettled(pending);
}

describe("inbox aliases", () => {
  it("delivers mail for an alias on another domain into the inbox", async () => {
    await addInbox(SUPPORT);
    const res = await addAlias(SUPPORT, "Hello@Brand.org");
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ email: SUPPORT, aliases: [ALIAS] });

    await deliver("HELLO@brand.org", "<1@x>");
    const rows = await getDb().select().from(emails);
    expect(rows.map((r) => r.recipient)).toEqual([SUPPORT]);
    expect(rows[0].rawHeaders?.toLowerCase()).toContain(ALIAS);
  });

  it("stores a message sent to the inbox and its alias once", async () => {
    await addInbox(SUPPORT);
    await addAlias(SUPPORT, ALIAS);
    await deliver(SUPPORT, "<2@x>");
    await deliver(ALIAS, "<2@x>");
    expect(await getDb().select().from(emails)).toHaveLength(1);
  });

  it("treats alias domains as internal, inbound and outbound alike", async () => {
    await addInbox(SUPPORT);
    await addAlias(SUPPORT, ALIAS);
    await deliver(SUPPORT, "<3@x>", ALIAS);
    const [row] = await getDb().select().from(emails);
    expect(row.conversationId).toBeNull();
    expect((await fetchInternalDomains(getDb())).sort()).toEqual([
      "acme.com",
      "brand.org",
    ]);
  });

  it("refuses addresses that are taken, chained or a forward destination", async () => {
    await addInbox(SUPPORT, "me@home.net");
    await addInbox("sales@acme.com");
    await addAlias(SUPPORT, ALIAS);
    expect((await addAlias(SUPPORT, SUPPORT)).status).toBe(400);
    expect((await addAlias(SUPPORT, "me@home.net")).status).toBe(400);
    expect((await addAlias(SUPPORT, "sales@acme.com")).status).toBe(409);
    expect((await addAlias("sales@acme.com", ALIAS)).status).toBe(409);
    expect((await addAlias("nobody@acme.com", "x@acme.com")).status).toBe(404);
    await createTestPerson();
    await createTestEmail({ recipient: ALIAS });
    expect((await addAlias(ALIAS, "x@acme.com")).status).toBe(409);
    // Repeating an existing alias is harmless.
    expect((await addAlias(SUPPORT, ALIAS)).status).toBe(201);
    expect(await getDb().select().from(inboxAliases)).toHaveLength(1);

    const create = await authFetch("/api/admin/inboxes", {
      apiKey,
      method: "POST",
      body: JSON.stringify({ email: ALIAS }),
    });
    expect(create.status).toBe(409);
    const forward = await authFetch(base(SUPPORT), {
      apiKey,
      method: "PATCH",
      body: JSON.stringify({ forwardTo: ALIAS }),
    });
    expect(forward.status).toBe(400);
  });

  it("lists aliases, and marks an address with old mail as an alias", async () => {
    await addInbox(SUPPORT);
    await createTestPerson();
    await createTestEmail({ recipient: ALIAS });
    await addAlias(SUPPORT, ALIAS);
    const rows = (await (
      await authFetch("/api/admin/inboxes", { apiKey })
    ).json()) as { email: string; aliases: string[]; aliasOf: string | null }[];
    expect(
      rows.map(({ email, aliases, aliasOf }) => ({ email, aliases, aliasOf })),
    ).toEqual([
      { email: ALIAS, aliases: [], aliasOf: SUPPORT },
      { email: SUPPORT, aliases: [ALIAS], aliasOf: null },
    ]);
  });

  it("keeps an inbox at default settings while it has aliases", async () => {
    await addInbox(SUPPORT);
    await addAlias(SUPPORT, ALIAS);
    await authFetch(base(SUPPORT), {
      apiKey,
      method: "PATCH",
      body: JSON.stringify({ displayName: null }),
    });
    expect(await getDb().select().from(senderIdentities)).toHaveLength(1);
  });

  it("stops delivering when the alias or its inbox is removed", async () => {
    await addInbox(SUPPORT);
    await addAlias(SUPPORT, ALIAS);
    const url = `${base(SUPPORT)}/aliases/${encodeURIComponent(ALIAS)}`;
    const removed = await authFetch(url, { apiKey, method: "DELETE" });
    expect(await removed.json()).toEqual({ email: SUPPORT, aliases: [] });
    expect((await authFetch(url, { apiKey, method: "DELETE" })).status).toBe(
      404,
    );
    await deliver(ALIAS, "<4@x>");
    expect((await getDb().select().from(emails))[0].recipient).toBe(ALIAS);

    await addAlias(SUPPORT, "other@brand.org");
    await authFetch(base(SUPPORT), { apiKey, method: "DELETE" });
    expect(await getDb().select().from(inboxAliases)).toHaveLength(0);
  });

  it("won't block an alias, and is admin only", async () => {
    await addInbox(SUPPORT);
    await addAlias(SUPPORT, ALIAS);
    const block = await authFetch("/api/blocklist", {
      apiKey,
      method: "POST",
      body: JSON.stringify({ type: "domain", value: "brand.org" }),
    });
    expect(block.status).toBe(400);
    const member = await createTestUser({
      id: "m",
      role: "member",
      email: "m@x.com",
    });
    expect((await addAlias(SUPPORT, "z@acme.com", member.apiKey)).status).toBe(
      403,
    );
  });
});

describe("mail domains", () => {
  const publish = (manifest: unknown) =>
    getDb()
      .insert(installState)
      .values({
        installationId: "i",
        ownershipNonce: "n",
        manifestJson: JSON.stringify(manifest),
        updatedAt: new Date(),
      });
  const get = async (vars: Record<string, string> = {}) => {
    const res = await app.fetch(
      new Request("http://localhost/api/admin/inboxes/domains", {
        headers: { Authorization: `Bearer ${apiKey}` },
      }),
      { ...env, ...vars } as unknown as CloudflareBindings,
      {
        waitUntil() {},
        passThroughOnException() {},
      } as unknown as ExecutionContext,
    );
    return res.json();
  };
  const create = (email: string) =>
    authFetch("/api/admin/inboxes", {
      apiKey,
      method: "POST",
      body: JSON.stringify({ email }),
    });

  it("without a list accepts any domain, even after the installer ran an older version", async () => {
    await publish({ schemaDigest: "d" });
    await addInbox(SUPPORT);
    expect(await get()).toEqual({
      managedBy: null,
      domains: [
        { domain: "acme.com", receives: false, sends: null, source: "inbox" },
      ],
    });
    expect((await create("a@anything.io")).status).toBe(201);
  });

  it("holds new inboxes and aliases to the CLI's list", async () => {
    await publish({
      schemaDigest: "d",
      domains: [
        { domain: "brand.org", receives: true, sends: null },
        { domain: "news.net", receives: false, sends: true },
      ],
    });
    await addInbox(SUPPORT);
    expect(await get()).toEqual({
      managedBy: "cli",
      domains: [
        { domain: "acme.com", receives: false, sends: null, source: "inbox" },
        { domain: "brand.org", receives: true, sends: null, source: "cli" },
        { domain: "news.net", receives: false, sends: true, source: "cli" },
      ],
    });

    const refused = await create("a@other.io");
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error:
        "other.io is not set up on this instance. Set it up with: npx saasmail domains add other.io",
    });
    expect((await create("a@news.net")).status).toBe(201);
    expect((await create("b@acme.com")).status).toBe(201);
    expect((await addAlias(SUPPORT, ALIAS)).status).toBe(201);
    expect((await addAlias(SUPPORT, "x@news.net")).status).toBe(400);
  });

  it("an empty CLI list is still a list", async () => {
    await publish({ domains: [] });
    expect(await get()).toEqual({ managedBy: "cli", domains: [] });
    expect((await create("a@other.io")).status).toBe(400);
  });

  it("reads MAIL_DOMAINS on instances deployed by hand", async () => {
    expect(await get({ MAIL_DOMAINS: "Acme.com, brand.org" })).toEqual({
      managedBy: "config",
      domains: ["acme.com", "brand.org"].map((domain) => ({
        domain,
        receives: true,
        sends: null,
        source: "config",
      })),
    });
  });
});
