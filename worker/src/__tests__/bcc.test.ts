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
import { eq } from "drizzle-orm";
import {
  applyMigrations,
  cleanDb,
  createTestUser,
  authFetch,
  getDb,
  buildSendForm,
} from "./helpers";
import {
  createEmailSender,
  BavimailSender,
  PostmarkSender,
} from "../lib/email-sender";
import { ResendSender } from "../lib/email-sender/providers/resend";
import { GmailSender } from "../lib/email-sender/providers/gmail";
import { OutlookSender } from "../lib/email-sender/providers/outlook";
import { sendWithSuppressionCheck } from "../lib/send";
import type { SendEmailParams } from "../lib/email-sender";
import { sentEmails } from "../db/sent-emails.schema";
import { suppressions } from "../db/suppressions.schema";

/**
 * BCC end to end: every provider must deliver to the BCC addresses, and no
 * provider may put a Bcc header in front of the To/Cc recipients — except
 * the two MIME submission APIs (Gmail, Outlook), which read the Bcc header
 * as a recipient list and strip it before delivery.
 */

const BASE: SendEmailParams = {
  from: '"Alice" <alice@ours.test>',
  to: "customer@example.com",
  cc: ["Carol <carol@example.com>"],
  bcc: ["Boss <boss@ours.test>", "archive@ours.test"],
  subject: "Quote",
  html: "<p>hi</p>",
  text: "hi",
};

/** Header block of a raw RFC 5322 message, with folded lines unfolded. */
function headerBlock(raw: string): string {
  const head = raw.split(/\r?\n\r?\n/)[0];
  return head.replace(/\r?\n[ \t]+/g, " ");
}

function headerLine(raw: string, name: string): string | undefined {
  return headerBlock(raw)
    .split(/\r?\n/)
    .find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`));
}

function decodeBase64(b64: string): string {
  const padded = b64.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "===".slice((padded.length + 3) % 4));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("BCC reaches each provider's payload", () => {
  it("Cloudflare: one extra envelope per BCC address, no Bcc header anywhere", async () => {
    const binding = {
      send: vi.fn().mockResolvedValue({ messageId: "cf-1" }),
    };
    const sender = createEmailSender({
      EMAIL: binding,
    } as unknown as CloudflareBindings);

    const result = await sender.send(BASE);

    expect(result.error).toBeNull();
    expect(result.id).toBe("cf-1");
    const calls = binding.send.mock.calls.map(
      (c) => c[0] as { from: string; to: string },
    );
    const envelopes = calls.map((m) => m.to);
    // BCC envelopes first, so a failure can only ever repeat a BCC copy.
    expect(envelopes).toEqual([
      "boss@ours.test",
      "archive@ours.test",
      "customer@example.com",
    ]);
    for (const m of calls) {
      const serialized = JSON.stringify(m);
      expect(serialized).not.toMatch(/\\nBcc:/i);
      expect(serialized).not.toContain("archive@ours.test>");
      expect(serialized).toContain("Cc:");
    }
  });

  it("Cloudflare: no BCC means exactly one send, as before", async () => {
    const binding = {
      send: vi.fn().mockResolvedValue({ messageId: "cf-2" }),
    };
    const sender = createEmailSender({
      EMAIL: binding,
    } as unknown as CloudflareBindings);
    await sender.send({ ...BASE, bcc: undefined });
    expect(binding.send).toHaveBeenCalledTimes(1);
  });

  it("Postmark: Bcc field, comma-separated", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ ErrorCode: 0, MessageID: "pm-1" }));
    const sender = new PostmarkSender("pm_test", fetchMock);
    await sender.send(BASE);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.Bcc).toBe("Boss <boss@ours.test>,archive@ours.test");
    expect(body.Cc).toBe("Carol <carol@example.com>");
    expect(JSON.stringify(body.Headers ?? [])).not.toMatch(/bcc/i);
  });

  it("Postmark: omits Bcc when there is none", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ ErrorCode: 0, MessageID: "pm-2" }));
    const sender = new PostmarkSender("pm_test", fetchMock);
    await sender.send({ ...BASE, bcc: [] });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body).not.toHaveProperty("Bcc");
  });

  it("Resend: bcc array on the API request", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ id: "re-1" }));
    try {
      const sender = new ResendSender("re_test");
      const result = await sender.send(BASE);
      expect(result.error).toBeNull();
      const [, init] = fetchSpy.mock.calls[0];
      const body = JSON.parse((init as RequestInit).body as string);
      expect(body.bcc).toEqual(["Boss <boss@ours.test>", "archive@ours.test"]);
      expect(body.cc).toEqual(["Carol <carol@example.com>"]);
      expect(JSON.stringify(body.headers ?? {})).not.toMatch(/bcc/i);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("Bavimail: bcc_emails as bare addresses", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: "bm-1" }));
    const sender = new BavimailSender("bm_test", "alias-1", fetchMock);
    await sender.send(BASE);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.bcc_emails).toEqual(["boss@ours.test", "archive@ours.test"]);
    expect(body.cc_emails).toEqual(["carol@example.com"]);
  });

  it("Gmail: Bcc header in the raw MIME (Gmail strips it on delivery)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ id: "gm-1", threadId: "t-1" }));
    const sender = new GmailSender("tok", fetchMock);
    const result = await sender.send(BASE);
    expect(result.error).toBeNull();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    const raw = decodeBase64(body.raw);
    const bcc = headerLine(raw, "Bcc");
    expect(bcc).toBeDefined();
    expect(bcc).toContain("boss@ours.test");
    expect(bcc).toContain("archive@ours.test");
    // BCC must not leak into the visible recipient headers.
    expect(headerLine(raw, "To")).not.toContain("boss@ours.test");
    expect(headerLine(raw, "Cc")).not.toContain("boss@ours.test");
  });

  it("Outlook: Bcc header in the MIME handed to Graph sendMail", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 202 }));
    const sender = new OutlookSender("tok", fetchMock);
    const result = await sender.send(BASE);
    expect(result.error).toBeNull();
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/me/sendMail");
    const raw = decodeBase64(init.body as string);
    const bcc = headerLine(raw, "Bcc");
    expect(bcc).toContain("boss@ours.test");
    expect(bcc).toContain("archive@ours.test");
    expect(headerLine(raw, "To")).not.toContain("archive@ours.test");
  });

  it("MIME builders write no Bcc header when there is no BCC", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ id: "gm-2", threadId: "t-2" }));
    await new GmailSender("tok", fetchMock).send({ ...BASE, bcc: undefined });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(headerLine(decodeBase64(body.raw), "Bcc")).toBeUndefined();
  });
});

describe("sendWithSuppressionCheck with BCC", () => {
  const sent: SendEmailParams[] = [];
  const fakeSender = {
    provider: "none" as const,
    maxAttachmentBytes: () => 25_000_000,
    send: vi.fn(async (p: SendEmailParams) => {
      sent.push(p);
      return { id: "fake", error: null };
    }),
  };
  const fakeEnv = {
    UNSUBSCRIBE_SECRET: "test-secret-do-not-use-in-prod",
    BASE_URL: "https://mail.example.com",
  };

  beforeAll(applyMigrations);
  beforeEach(async () => {
    await cleanDb();
    sent.length = 0;
  });

  it("transactional: one call carrying bcc beside cc", async () => {
    const out = await sendWithSuppressionCheck({
      db: getDb(),
      env: fakeEnv,
      sender: fakeSender,
      from: "a@ours.test",
      to: "customer@example.com",
      cc: [{ email: "carol@example.com", name: "Carol" }],
      bcc: [{ email: "boss@ours.test", name: "Boss" }],
      subject: "Hi",
      html: "<p>hi</p>",
      transactional: true,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("customer@example.com");
    expect(sent[0].cc).toEqual(["Carol <carol@example.com>"]);
    expect(sent[0].bcc).toEqual(["Boss <boss@ours.test>"]);
    expect(out.delivered).toEqual([
      "customer@example.com",
      "carol@example.com",
      "boss@ours.test",
    ]);
  });

  it("marketing: each BCC gets its own copy, and suppression applies", async () => {
    await getDb()
      .insert(suppressions)
      .values({
        id: "s-1",
        email: "gone@example.com",
        reason: "unsubscribe",
        source: "test",
        note: null,
        createdAt: Math.floor(Date.now() / 1000),
      });
    const out = await sendWithSuppressionCheck({
      db: getDb(),
      env: fakeEnv,
      sender: fakeSender,
      from: "a@ours.test",
      to: "customer@example.com",
      bcc: [{ email: "boss@ours.test" }, { email: "gone@example.com" }],
      subject: "Hi",
      html: "<p>hi</p>",
    });
    const tos = sent.map((p) => p.to).sort();
    expect(tos).toEqual(["boss@ours.test", "customer@example.com"]);
    // Nobody's copy names anybody else.
    for (const p of sent) {
      expect(p.bcc).toBeUndefined();
      expect(p.cc).toBeUndefined();
    }
    expect(out.suppressed).toEqual(["gone@example.com"]);
  });
});

describe("POST /api/send with bcc", () => {
  let apiKey: string;

  beforeAll(applyMigrations);
  beforeEach(async () => {
    await cleanDb();
    ({ apiKey } = await createTestUser());
    (env as any).DEMO_MODE = "1";
  });
  afterEach(() => {
    (env as any).DEMO_MODE = "0";
  });

  it("sends the BCC and records it on the sent row", async () => {
    const log = vi.spyOn(console, "log");
    try {
      const res = await authFetch("/api/send", {
        apiKey,
        method: "POST",
        body: buildSendForm({
          to: "customer@example.com",
          fromAddress: "me@saasmail.test",
          cc: [{ email: "carol@example.com" }],
          bcc: [{ email: "Boss@Ours.test", name: "Boss" }],
          subject: "Hello",
          bodyHtml: "<p>Hi</p>",
          transactional: true,
        }),
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as { id: string; delivered: string[] };
      expect(body.delivered).toContain("boss@ours.test");

      const demoLine = log.mock.calls
        .map((c) => String(c[0]))
        .find((l) => l.startsWith("[demo] Pretending to send"));
      expect(demoLine).toContain("bcc: Boss <boss@ours.test>");

      const [row] = await getDb()
        .select()
        .from(sentEmails)
        .where(eq(sentEmails.id, body.id));
      expect(JSON.parse(row.bcc!)).toEqual([
        { email: "boss@ours.test", name: "Boss" },
      ]);
    } finally {
      log.mockRestore();
    }
  });

  it("rejects a malformed BCC address like a malformed CC", async () => {
    const res = await authFetch("/api/send", {
      apiKey,
      method: "POST",
      body: buildSendForm({
        to: "customer@example.com",
        fromAddress: "me@saasmail.test",
        bcc: [{ email: "not-an-email" }],
        subject: "Hello",
        bodyHtml: "<p>Hi</p>",
      }),
    });
    expect(res.status).toBe(400);
  });

  it("leaves sent_emails.bcc null when there is no BCC", async () => {
    const res = await authFetch("/api/send", {
      apiKey,
      method: "POST",
      body: buildSendForm({
        to: "customer@example.com",
        fromAddress: "me@saasmail.test",
        subject: "Hello",
        bodyHtml: "<p>Hi</p>",
      }),
    });
    const body = (await res.json()) as { id: string };
    const [row] = await getDb()
      .select()
      .from(sentEmails)
      .where(eq(sentEmails.id, body.id));
    expect(row.bcc).toBeNull();
  });
});

describe("drafts keep BCC", () => {
  let apiKey: string;
  beforeAll(applyMigrations);
  beforeEach(async () => {
    await cleanDb();
    ({ apiKey } = await createTestUser());
  });

  it("round-trips bcc through PUT and GET /api/drafts", async () => {
    const put = await authFetch("/api/drafts", {
      apiKey,
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contextKey: "compose",
        to: "customer@example.com",
        bcc: [{ email: "boss@ours.test", name: "Boss" }],
        bodyHtml: "<p>draft</p>",
      }),
    });
    expect(put.status).toBe(200);
    const get = await authFetch("/api/drafts?contextKey=compose", { apiKey });
    const { draft } = (await get.json()) as {
      draft: { bcc: unknown; cc: unknown };
    };
    expect(draft.bcc).toEqual([{ email: "boss@ours.test", name: "Boss" }]);
    expect(draft.cc).toBeNull();
  });
});
