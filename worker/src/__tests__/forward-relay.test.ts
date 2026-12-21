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
import { handleEmail } from "../email-handler";
import { emails } from "../db/emails.schema";
import { people } from "../db/people.schema";
import { sentEmails } from "../db/sent-emails.schema";
import { senderIdentities } from "../db/sender-identities.schema";
import {
  forwardRelayReplies,
  forwardRelays,
} from "../db/forward-relays.schema";
import {
  automatedReason,
  buildReplyAddress,
  parseReplyAddress,
  senderAuthenticates,
} from "../lib/forward-relay";
import { REPLY_MARKER } from "../lib/reply-extract";
import { getDb, applyMigrations, cleanDb } from "./helpers";

const INBOX = "support@acme.com";
const AGENT = "agent@gmail.com";
const CUSTOMER = "jane@example.com";
const AUTH_PASS =
  "Authentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass";

type Sent = {
  from: string;
  to: string | string[];
  cc?: string[];
  subject: string;
  html: string;
  text?: string;
  headers?: Record<string, string>;
  attachments?: Array<{ filename: string; content: string }>;
};

/** Every message handed to the provider (Resend, in the test config). */
let sent: Sent[] = [];

function stubProvider() {
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (new URL(url).hostname !== "api.resend.com") {
        throw new Error(`unexpected fetch in test: ${url}`);
      }
      sent.push(JSON.parse(init!.body as string) as Sent);
      return new Response(JSON.stringify({ id: `re_${sent.length}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
}

function toOf(message: Sent): string {
  return Array.isArray(message.to) ? message.to[0] : message.to;
}

function rawEmail(opts: {
  from: string;
  to: string;
  subject?: string;
  messageId?: string;
  cc?: string;
  text?: string;
  html?: string;
  extraHeaders?: string[];
  attachment?: { filename: string; contentType: string; content: string };
}): string {
  const headers = [
    ...(opts.extraHeaders ?? []),
    `From: ${opts.from}`,
    `To: ${opts.to}`,
    `Subject: ${opts.subject ?? "Help with my order"}`,
  ];
  if (opts.messageId) headers.push(`Message-ID: ${opts.messageId}`);
  if (opts.cc) headers.push(`Cc: ${opts.cc}`);

  const alt = "bnd-alt";
  const body = opts.html
    ? [
        `--${alt}`,
        "Content-Type: text/plain; charset=utf-8",
        "",
        opts.text ?? "",
        `--${alt}`,
        "Content-Type: text/html; charset=utf-8",
        "",
        opts.html,
        `--${alt}--`,
      ]
    : [opts.text ?? ""];
  const bodyType = opts.html
    ? `multipart/alternative; boundary="${alt}"`
    : "text/plain; charset=utf-8";

  if (!opts.attachment) {
    return [...headers, `Content-Type: ${bodyType}`, "", ...body].join("\r\n");
  }
  const mixed = "bnd-mixed";
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
    "",
    `--${mixed}`,
    `Content-Type: ${bodyType}`,
    "",
    ...body,
    `--${mixed}`,
    `Content-Type: ${opts.attachment.contentType}; name="${opts.attachment.filename}"`,
    "Content-Transfer-Encoding: base64",
    `Content-Disposition: attachment; filename="${opts.attachment.filename}"`,
    "",
    btoa(opts.attachment.content),
    `--${mixed}--`,
  ].join("\r\n");
}

/** Deliver through the real handler; returns the SMTP rejection, if any. */
async function deliver(
  opts: Parameters<typeof rawEmail>[0],
): Promise<string | null> {
  const raw = rawEmail(opts);
  let rejection: string | null = null;
  const background: Promise<unknown>[] = [];
  const address = (s: string) => /<([^>]+)>/.exec(s)?.[1] ?? s;
  await handleEmail(
    {
      raw: new Response(raw).body!,
      from: address(opts.from),
      to: address(opts.to),
      headers: new Headers(),
      rawSize: raw.length,
      setReject: (reason: string) => {
        rejection = reason;
      },
      forward: async () => {},
      reply: async () => {},
    } as unknown as ForwardableEmailMessage,
    env as unknown as CloudflareBindings,
    {
      waitUntil: (p: Promise<unknown>) => {
        background.push(p);
      },
      passThroughOnException: () => {},
      props: {},
    } as unknown as ExecutionContext,
  );
  await Promise.allSettled(background);
  return rejection;
}

async function configureInbox(
  over: Partial<typeof senderIdentities.$inferInsert> = {},
) {
  const now = Math.floor(Date.now() / 1000);
  await getDb()
    .insert(senderIdentities)
    .values({
      email: INBOX,
      displayName: "Acme Support",
      forwardTo: AGENT,
      forwardReplyMode: "relay",
      createdAt: now,
      updatedAt: now,
      ...over,
    });
}

/** A customer writes in; returns the copy that was forwarded to the agent. */
async function customerWritesIn(
  over: Partial<Parameters<typeof rawEmail>[0]> = {},
): Promise<Sent> {
  const before = sent.length;
  await deliver({
    from: `Jane Customer <${CUSTOMER}>`,
    to: INBOX,
    messageId: "<orig-1@example.com>",
    text: "Hi, I can't log in",
    html: "<p>Hi, I can't log in</p>",
    extraHeaders: [AUTH_PASS],
    ...over,
  });
  expect(sent.length).toBe(before + 1);
  return sent[sent.length - 1];
}

/** The agent's reply, the way Gmail writes one: text, then the quoted copy. */
function gmailReply(
  forwarded: Sent,
  typed: string,
): { html: string; text: string } {
  const attribution =
    "On Mon, Dec 21, 2026 at 10:00 AM Jane Customer (via Acme Support) <support@acme.com> wrote:";
  return {
    html:
      `<div dir="ltr">${typed}</div><br>` +
      `<div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">${attribution.replace(/</g, "&lt;").replace(/>/g, "&gt;")}<br></div>` +
      `<blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${forwarded.html}</blockquote></div>`,
    text:
      `${typed}\n\n${attribution}\n\n` +
      (forwarded.text ?? "")
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n"),
  };
}

async function agentReplies(
  forwarded: Sent,
  over: Partial<Parameters<typeof rawEmail>[0]> = {},
  typed = "Thanks Jane, that is fixed now.",
): Promise<string | null> {
  return deliver({
    from: `Agent Smith <${AGENT}>`,
    to: forwarded.headers!["Reply-To"],
    subject: `Re: ${forwarded.subject}`,
    messageId: "<agent-reply-1@mail.gmail.com>",
    extraHeaders: [AUTH_PASS],
    ...gmailReply(forwarded, typed),
    ...over,
  });
}

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await cleanDb();
  stubProvider();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("reply addresses", () => {
  it("round-trips an inbox and token", () => {
    const token = "abcdefghij0123456789";
    const address = buildReplyAddress("Support@Acme.com", token);
    expect(address).toBe(`support+r${token}@acme.com`);
    expect(parseReplyAddress(address!)).toEqual({ inbox: INBOX, token });
  });

  it("keeps an inbox's own plus tag", () => {
    const token = "abcdefghij0123456789";
    const address = buildReplyAddress("team+billing@acme.com", token)!;
    expect(parseReplyAddress(address)).toEqual({
      inbox: "team+billing@acme.com",
      token,
    });
  });

  it("does not mistake an ordinary address for one", () => {
    expect(parseReplyAddress("support@acme.com")).toBeNull();
    expect(parseReplyAddress("support+returns@acme.com")).toBeNull();
    expect(parseReplyAddress("support+rshort@acme.com")).toBeNull();
  });

  it("refuses an inbox too long to carry a token", () => {
    const local = "a".repeat(50);
    expect(
      buildReplyAddress(`${local}@acme.com`, "abcdefghij0123456789"),
    ).toBeNull();
  });
});

describe("automatedReason", () => {
  it("passes a message a person sent", () => {
    expect(automatedReason({ "auto-submitted": "no" }, AGENT)).toBeNull();
    expect(automatedReason({}, AGENT)).toBeNull();
  });

  it("flags vacation responders and bounces", () => {
    expect(automatedReason({ "auto-submitted": "auto-replied" }, AGENT)).toBe(
      "auto-submitted",
    );
    expect(automatedReason({ precedence: "bulk" }, AGENT)).toBe("precedence");
    expect(automatedReason({ "x-autoreply": "yes" }, AGENT)).toBe(
      "x-autoreply",
    );
    expect(automatedReason({}, "MAILER-DAEMON@gmail.com")).toBe("bounce");
    expect(
      automatedReason(
        { "content-type": "multipart/report; report-type=delivery-status" },
        AGENT,
      ),
    ).toBe("bounce");
  });
});

describe("senderAuthenticates", () => {
  it("accepts a DMARC pass", () => {
    expect(senderAuthenticates({ spf: null, dkim: null, dmarc: "pass" })).toBe(
      true,
    );
  });

  it("accepts SPF or DKIM where there is no DMARC verdict", () => {
    expect(
      senderAuthenticates({ spf: "pass", dkim: "none", dmarc: "none" }),
    ).toBe(true);
  });

  it("refuses a DMARC fail even when SPF passes", () => {
    expect(
      senderAuthenticates({ spf: "pass", dkim: "none", dmarc: "fail" }),
    ).toBe(false);
  });

  it("refuses a message nothing vouches for", () => {
    expect(senderAuthenticates({ spf: null, dkim: null, dmarc: null })).toBe(
      false,
    );
  });
});

describe("forwarding in relay mode", () => {
  it("puts a reply address, not the customer, in Reply-To", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();

    expect(toOf(forwarded)).toBe(AGENT);
    const replyTo = forwarded.headers!["Reply-To"];
    expect(replyTo).toMatch(/^support\+r[a-z0-9]{20}@acme\.com$/);
    expect(forwarded.html).toContain(REPLY_MARKER);
    expect(forwarded.text).toContain(REPLY_MARKER);
    expect(forwarded.headers!["Auto-Submitted"]).toBe("auto-generated");

    const [relay] = await getDb().select().from(forwardRelays);
    expect(relay.inbox).toBe(INBOX);
    expect(relay.destination).toBe(AGENT);
    expect(parseReplyAddress(replyTo)!.token).toBe(relay.token);
  });

  it("keeps the customer in Reply-To in direct mode", async () => {
    await configureInbox({ forwardReplyMode: "direct" });
    const forwarded = await customerWritesIn();

    expect(forwarded.headers!["Reply-To"]).toBe(CUSTOMER);
    expect(forwarded.html).not.toContain(REPLY_MARKER);
    expect(forwarded.headers!["Auto-Submitted"]).toBeUndefined();
    expect(await getDb().select().from(forwardRelays)).toHaveLength(0);
  });
});

describe("relaying the agent's reply", () => {
  it("sends only what the agent typed, to the customer, as the inbox", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();

    const rejection = await agentReplies(forwarded);
    expect(rejection).toBeNull();

    expect(sent).toHaveLength(2);
    const relayed = sent[1];
    expect(toOf(relayed)).toBe(CUSTOMER);
    expect(relayed.from).toContain(INBOX);
    expect(relayed.from).toContain("Acme Support");
    expect(relayed.subject).toBe("Re: Help with my order");
    expect(relayed.headers!["In-Reply-To"]).toBe("<orig-1@example.com>");

    expect(relayed.html).toContain("Thanks Jane, that is fixed now.");
    for (const body of [relayed.html, relayed.text ?? ""]) {
      expect(body).not.toContain("Forwarded by saasmail");
      expect(body).not.toContain(REPLY_MARKER);
      expect(body).not.toContain("can't log in");
      expect(body).not.toContain("wrote:");
      expect(body).not.toContain(AGENT);
      expect(body).not.toContain("+r");
    }
    expect(JSON.stringify(relayed)).not.toContain(AGENT);
  });

  it("records the reply on the timeline and not as inbound mail", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    await agentReplies(forwarded);

    const db = getDb();
    const sentRows = await db.select().from(sentEmails);
    expect(sentRows).toHaveLength(1);
    expect(sentRows[0].fromAddress).toBe(INBOX);
    expect(sentRows[0].toAddress).toBe(CUSTOMER);
    expect(sentRows[0].inReplyTo).toBe("<orig-1@example.com>");

    // The agent's message is not stored, creates no person and no inbox.
    expect(await db.select().from(emails)).toHaveLength(1);
    expect(
      await db.select().from(people).where(eq(people.email, AGENT)),
    ).toHaveLength(0);

    const [reply] = await db.select().from(forwardRelayReplies);
    expect(reply.outcome).toBe("sent");
    expect(reply.sentEmailId).toBe(sentRows[0].id);
    expect(reply.fromAddress).toBe(AGENT);
  });

  it("handles a plain-text reply", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    const { text } = gmailReply(forwarded, "Plain answer.");

    const rejection = await agentReplies(forwarded, { html: undefined, text });
    expect(rejection).toBeNull();
    expect(sent[1].text).toBe("Plain answer.");
    expect(sent[1].html).toContain("Plain answer.");
    expect(sent[1].html).not.toContain("Forwarded by saasmail");
  });

  it("copies in the people the customer copied", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn({
      cc: `Bob <bob@example.org>, ${AGENT}, sales@acme.com`,
    });
    await agentReplies(forwarded);

    // The other external recipient, but neither the agent nor our own inbox.
    expect(sent[1].cc).toEqual(["Bob <bob@example.org>"]);
  });

  it("carries an attachment the agent added", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    await agentReplies(forwarded, {
      attachment: {
        filename: "guide.txt",
        contentType: "text/plain",
        content: "step one",
      },
    });

    expect(sent[1].attachments).toHaveLength(1);
    expect(sent[1].attachments![0].filename).toBe("guide.txt");
    expect(atob(sent[1].attachments![0].content)).toBe("step one");
  });

  it("sends a second delivery of the same reply only once", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    await agentReplies(forwarded);
    const rejection = await agentReplies(forwarded);

    expect(rejection).toBeNull();
    expect(sent).toHaveLength(2);
    expect(await getDb().select().from(sentEmails)).toHaveLength(1);
  });

  it("relays a second, different reply to the same copy", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    await agentReplies(forwarded);
    await agentReplies(
      forwarded,
      { messageId: "<agent-reply-2@mail.gmail.com>" },
      "One more thing.",
    );

    expect(sent).toHaveLength(3);
    expect(sent[2].html).toContain("One more thing.");
  });
});

describe("replies that are not relayed", () => {
  async function expectNothingSent() {
    expect(sent).toHaveLength(1);
    expect(await getDb().select().from(sentEmails)).toHaveLength(0);
    expect(await getDb().select().from(emails)).toHaveLength(1);
  }

  it("rejects a reply from anyone but the forward destination", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    const rejection = await agentReplies(forwarded, {
      from: "Mallory <mallory@evil.example>",
    });

    expect(rejection).toMatch(/only accepts replies from the mailbox/);
    await expectNothingSent();
  });

  it("rejects a reply that does not authenticate", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    const rejection = await agentReplies(forwarded, {
      extraHeaders: [
        "Authentication-Results: mx.cloudflare.net; spf=fail; dkim=none; dmarc=fail",
      ],
    });

    expect(rejection).toMatch(/could not be verified/);
    await expectNothingSent();
  });

  it("does not let a sender overrule the verdict with their own header", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    // The receiving server's header is first; the forged one is further down,
    // where a sender's own headers sit.
    const rejection = await agentReplies(forwarded, {
      extraHeaders: [
        "Authentication-Results: mx.cloudflare.net; spf=fail; dkim=none; dmarc=fail",
        "Authentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass",
      ],
    });

    expect(rejection).toMatch(/could not be verified/);
    await expectNothingSent();
  });

  it("drops a vacation responder without relaying or bouncing it", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    const rejection = await agentReplies(forwarded, {
      extraHeaders: [AUTH_PASS, "Auto-Submitted: auto-replied"],
      html: "<p>I am out of the office until Monday.</p>",
      text: "I am out of the office until Monday.",
    });

    expect(rejection).toBeNull();
    await expectNothingSent();
  });

  it("rejects a reply with nothing typed above the quote", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    const rejection = await agentReplies(forwarded, {}, "");

    expect(rejection).toMatch(/No reply text was found/);
    await expectNothingSent();
    const [reply] = await getDb().select().from(forwardRelayReplies);
    expect(reply.outcome).toBe("rejected");
    expect(reply.reason).toBe("empty-reply");
  });

  it("rejects an address whose token was never issued", async () => {
    await configureInbox();
    await customerWritesIn();
    const rejection = await deliver({
      from: AGENT,
      to: "support+r00000000000000000000@acme.com",
      text: "hello",
      extraHeaders: [AUTH_PASS],
    });

    expect(rejection).toMatch(/not valid/);
    await expectNothingSent();
  });

  it("stops honouring reply addresses once the destination changes", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    await getDb()
      .update(senderIdentities)
      .set({ forwardTo: "someone-else@gmail.com" })
      .where(eq(senderIdentities.email, INBOX));

    const rejection = await agentReplies(forwarded);
    expect(rejection).toMatch(/no longer turned on/);
    await expectNothingSent();
  });

  it("stops honouring reply addresses once the inbox goes back to direct", async () => {
    await configureInbox();
    const forwarded = await customerWritesIn();
    await getDb()
      .update(senderIdentities)
      .set({ forwardReplyMode: "direct" })
      .where(eq(senderIdentities.email, INBOX));

    const rejection = await agentReplies(forwarded);
    expect(rejection).toMatch(/no longer turned on/);
    await expectNothingSent();
  });
});
