import { describe, expect, it } from "vitest";
import {
  REPLY_MARKER,
  extractReply,
  extractReplyHtml,
  extractReplyText,
  htmlToText,
} from "../lib/reply-extract";

/** The top of a relay-mode forwarded copy, as `buildForwardMessage` writes it. */
const COPY_HTML =
  `<div style="color:#888"><div>${REPLY_MARKER}</div><div>Your reply will be sent to Jane &lt;jane@example.com&gt; from support@acme.com.</div></div>` +
  `<div style="border-left:3px solid #ddd"><div>Forwarded by saasmail</div><div>From: Jane &lt;jane@example.com&gt;</div><div>Authentication: spf=pass dkim=pass dmarc=pass</div></div>` +
  `<p>Hi, I can't log in</p>`;

const COPY_TEXT = [
  REPLY_MARKER,
  "Your reply will be sent to Jane <jane@example.com> from support@acme.com.",
  "",
  "---------- Forwarded by saasmail ----------",
  "From: Jane <jane@example.com>",
  "Authentication: spf=pass dkim=pass dmarc=pass",
  "",
  "Hi, I can't log in",
].join("\n");

const quoted = (text: string) =>
  text
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");

async function kept(html: string): Promise<string> {
  return htmlToText((await extractReplyHtml(html)).html);
}

describe("extractReplyHtml — mail clients", () => {
  it("cuts a Gmail reply at its quote container", async () => {
    const html =
      `<div dir="ltr">Thanks Jane.<div><br></div><div>It is fixed.</div></div><br>` +
      `<div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Mon, Dec 21, 2026 at 10:00 AM Jane (via Acme Support) &lt;<a href="mailto:support@acme.com">support@acme.com</a>&gt; wrote:<br></div>` +
      `<blockquote class="gmail_quote">${COPY_HTML}</blockquote></div>`;
    expect(await kept(html)).toBe("Thanks Jane.\n\nIt is fixed.");
  });

  it("keeps the agent's own Gmail signature", async () => {
    const html =
      `<div dir="ltr">Done.<br clear="all"><div><div dir="ltr" class="gmail_signature">Agent Smith</div></div></div>` +
      `<div class="gmail_quote"><blockquote class="gmail_quote">${COPY_HTML}</blockquote></div>`;
    expect(await kept(html)).toBe("Done.\nAgent Smith");
  });

  it("cuts an Outlook on the web reply at divRplyFwdMsg", async () => {
    const html =
      `<html><head><style>p{margin:0}</style></head><body><div class="elementToProof">Sorted, thanks.</div>` +
      `<div id="appendonsend"></div><hr style="display:inline-block;width:98%" tabindex="-1">` +
      `<div id="divRplyFwdMsg" dir="ltr"><font face="Calibri"><b>From:</b> Jane (via Acme Support) &lt;support@acme.com&gt;<br><b>Sent:</b> Monday<br><b>Subject:</b> Help</font></div>` +
      `<div>${COPY_HTML}</div></body></html>`;
    const out = await extractReplyHtml(html);
    expect(htmlToText(out.html)).toBe("Sorted, thanks.");
    expect(out.html).not.toContain("<style");
    expect(out.html).not.toContain("<hr");
  });

  it("cuts an Outlook desktop reply at its ruled header block", async () => {
    const html =
      `<div class="WordSection1"><p class="MsoNormal">All done.</p>` +
      `<div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0in 0in 0in"><p class="MsoNormal"><b>From:</b> Jane (via Acme Support)<br><b>Sent:</b> Monday</p></div>` +
      `${COPY_HTML}</div>`;
    expect(await kept(html)).toBe("All done.");
  });

  it("cuts an Apple Mail reply at its cite blockquote", async () => {
    const html =
      `<html><body><div>Fixed on our side.</div><br>` +
      `<blockquote type="cite"><div>On 21 Dec 2026, at 10:00, Jane (via Acme Support) &lt;support@acme.com&gt; wrote:</div><br><div>${COPY_HTML}</div></blockquote></body></html>`;
    expect(await kept(html)).toBe("Fixed on our side.");
  });

  it("cuts a Thunderbird reply at its cite prefix", async () => {
    const html =
      `<p>Should work now.</p>` +
      `<div class="moz-cite-prefix">On 21/12/2026 10:00, Jane wrote:<br></div>` +
      `<blockquote type="cite">${COPY_HTML}</blockquote>`;
    expect(await kept(html)).toBe("Should work now.");
  });
});

describe("extractReplyHtml — the marker", () => {
  it("cuts at the marker when the client's quote markup is unknown", async () => {
    const html =
      `<p>Here you go.</p><p>On Mon, 21 Dec 2026, Jane &lt;support@acme.com&gt; wrote:</p>` +
      `<section class="some-client-quote"><div>${COPY_HTML}</div></section>`;
    const out = await extractReplyHtml(html);
    expect(htmlToText(out.html)).toBe("Here you go.");
    expect(out.html).not.toContain("Forwarded by saasmail");
  });

  it("recognises a marker whose spaces became non-breaking", async () => {
    const html = `<p>Reply.</p><p>##-&nbsp;Reply above this&nbsp;line&nbsp;-##</p><p>Forwarded by saasmail</p>`;
    expect(await kept(html)).toBe("Reply.");
  });

  it("leaves a message with no quote untouched", async () => {
    const html = `<div>Just the answer.</div><div><br></div><div>Second line.</div>`;
    expect((await extractReplyHtml(html)).html).toBe(html);
  });
});

describe("extractReplyHtml — content", () => {
  it("drops scripts and comments", async () => {
    const html = `<div>Hi<!-- note --><script>alert(1)</script></div>`;
    expect((await extractReplyHtml(html)).html).toBe("<div>Hi</div>");
  });

  it("reports cid images in the kept part and removes their tags", async () => {
    const html =
      `<div>See <img src="cid:shot1@agent" alt="shot"> here.</div>` +
      `<div class="gmail_quote"><img src="cid:logo@customer">${COPY_HTML}</div>`;
    const out = await extractReplyHtml(html);
    expect(out.inlineCids).toEqual(["shot1@agent"]);
    expect(out.html).not.toContain("<img");
  });

  it("keeps a linked image", async () => {
    const html = `<div><img src="https://example.com/a.png"></div>`;
    const out = await extractReplyHtml(html);
    expect(out.inlineCids).toEqual([]);
    expect(out.html).toContain("https://example.com/a.png");
  });
});

describe("extractReplyText", () => {
  it("cuts at a Gmail attribution line", () => {
    const text = `Thanks Jane.\n\nOn Mon, Dec 21, 2026 at 10:00 AM Jane (via Acme Support) <support@acme.com> wrote:\n\n${quoted(COPY_TEXT)}`;
    expect(extractReplyText(text)).toBe("Thanks Jane.");
  });

  it("cuts at an attribution line the client wrapped", () => {
    const text = `Thanks Jane.\n\nOn Mon, Dec 21, 2026 at 10:00 AM Jane (via Acme Support) <\nsupport@acme.com> wrote:\n\n${quoted(COPY_TEXT)}`;
    expect(extractReplyText(text)).toBe("Thanks Jane.");
  });

  it("cuts at a localised attribution line above the quote", () => {
    const text = `Erledigt.\n\nAm 21.12.2026 um 10:00 schrieb Jane <support@acme.com>:\n${quoted(COPY_TEXT)}`;
    expect(extractReplyText(text)).toBe("Erledigt.");
  });

  it("keeps the author's own line that ends in a colon", () => {
    const text = `Here is what to do:\n\n${quoted(COPY_TEXT)}`;
    expect(extractReplyText(text)).toBe("Here is what to do:");
  });

  it("cuts at the marker when nothing else marks the quote", () => {
    const text = `Top answer.\n\n${COPY_TEXT}`;
    expect(extractReplyText(text)).toBe("Top answer.");
  });

  it("cuts at a marker wrapped across two quoted lines", () => {
    const text = `Top answer.\n| ##- Reply above this\n| line -##\n| Forwarded by saasmail`;
    expect(extractReplyText(text)).toBe("Top answer.");
  });

  it("cuts at Outlook's original-message rule and header block", () => {
    expect(
      extractReplyText(`Fine.\r\n\r\n-----Original Message-----\r\nFrom: Jane`),
    ).toBe("Fine.");
    expect(
      extractReplyText(
        `Fine.\n\nFrom: Jane (via Acme Support)\nSent: Monday\nTo: Agent\nSubject: Help\n\n${COPY_TEXT}`,
      ),
    ).toBe("Fine.");
  });

  it("leaves a message with no quote untouched", () => {
    expect(extractReplyText("Line one.\n\nFrom: me to you, with care.")).toBe(
      "Line one.\n\nFrom: me to you, with care.",
    );
  });
});

describe("extractReply", () => {
  it("returns the typed reply in both forms", async () => {
    const r = await extractReply({
      html: `<div>Thanks.</div><div class="gmail_quote">${COPY_HTML}</div>`,
      text: `Thanks.\n\n${quoted(COPY_TEXT)}`,
    });
    expect(r).toEqual({
      ok: true,
      html: "<div>Thanks.</div>",
      text: "Thanks.",
      inlineCids: [],
    });
  });

  it("refuses a reply with nothing above the quote", async () => {
    const r = await extractReply({
      html: `<div><br></div><div class="gmail_quote">${COPY_HTML}</div>`,
      text: quoted(COPY_TEXT),
    });
    expect(r).toEqual({ ok: false, reason: "empty" });
  });

  it("refuses when the forwarded header block survives", async () => {
    // No marker (the client dropped it) and no quote markup this module knows.
    const r = await extractReply({
      html: `<p>Answer.</p><table><tr><td>Forwarded by saasmail</td></tr><tr><td>From: Jane</td></tr></table>`,
      text: null,
    });
    expect(r).toEqual({ ok: false, reason: "leak" });
  });

  it("refuses when the reply address survives", async () => {
    const r = await extractReply({
      html: `<p>Answer. Sent to support+rabcdefghij0123456789@acme.com</p>`,
      text: null,
      secrets: ["abcdefghij0123456789"],
    });
    expect(r).toEqual({ ok: false, reason: "leak" });
  });

  it("rebuilds the text part from clean HTML when the text cut missed", async () => {
    const r = await extractReply({
      html: `<div>Thanks.</div><div class="gmail_quote">${COPY_HTML}</div>`,
      // A text part with the header block but neither marker nor quote prefix.
      text: `Thanks.\n\nForwarded by saasmail\nJane said hi`,
    });
    expect(r).toEqual({
      ok: true,
      html: "<div>Thanks.</div>",
      text: "Thanks.",
      inlineCids: [],
    });
  });

  it("builds HTML for a plain-text reply and escapes it", async () => {
    const r = await extractReply({
      html: null,
      text: `Use <b> & enjoy.\n\n${quoted(COPY_TEXT)}`,
    });
    expect(r.ok && r.text).toBe("Use <b> & enjoy.");
    expect(r.ok && r.html).toContain("Use &lt;b&gt; &amp; enjoy.");
  });
});

describe("extractReplyHtml — dropped elements cannot be reassembled", () => {
  // Each input is built so that removing one thing joins the pieces on either
  // side of it into an element the first pass would have dropped.
  const cases: Array<[string, string]> = [
    [
      "an empty wrapper inside a tag name",
      '<div>Hi</div><ifr<b></b>ame src="https://evil.example/x"></ifr<b></b>ame>',
    ],
    [
      "a dropped element between a stray < and the tag name",
      "<div>Hi</div><<script></script>script>alert(1)<<script></script>/script>",
    ],
    [
      "a comment between a stray < and the tag name",
      '<div>Hi</div><<!-- x -->iframe src="https://evil.example/x">',
    ],
    [
      "several layers of the same trick",
      "<div>Hi</div><<<script></script>script></<script></script>script>script>alert(1)",
    ],
  ];

  for (const [name, html] of cases) {
    it(name, async () => {
      const out = (await extractReplyHtml(html)).html;
      expect(out).not.toMatch(/<\s*(?:script|iframe)\b/i);
    });
  }

  it("keeps nothing of markup that never settles", async () => {
    const layers = 40;
    const html =
      "<div>Hi</div>" +
      "<".repeat(layers) +
      "<script></script>script>".repeat(layers) +
      "alert(1)";
    const out = await extractReplyHtml(html);
    expect(out.html).not.toMatch(/<\s*script\b/i);
  });

  it("leaves an ordinary reply byte for byte", async () => {
    const html =
      '<div dir="ltr">Hi Jane,<div><br></div><div>See <a href="https://acme.com/x?a=1&amp;b=2">this</a> &lt;now&gt;.</div></div>';
    expect((await extractReplyHtml(html)).html).toBe(html);
  });
});

describe("htmlToText", () => {
  it("leaves no tag behind when tags are nested in each other", () => {
    expect(htmlToText("a<<b>i>b</i>c")).not.toMatch(/<[^>]*>/);
  });

  it("turns breaks and block ends into line breaks in one pass", () => {
    expect(htmlToText('<p>a</p><div>b<br clear="all">c</div>d')).toBe(
      "a\nb\nc\nd",
    );
  });
});
