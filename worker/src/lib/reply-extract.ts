/**
 * Cuts a reply down to what its author typed.
 *
 * Used by the forward relay (`lib/forward-relay.ts`): the forward destination
 * answers a forwarded copy from their own mail client, and what comes back is
 * their text followed by a quote of the copy — the customer's message, the
 * "Forwarded by saasmail" header block and its SPF/DKIM/DMARC verdicts. Only
 * the part above the quote may reach the customer.
 *
 * `trimQuotedHtml` / `trimQuotedText` in `email-parser.ts` do a similar job
 * for DISPLAY, where a missed quote costs a longer message on the timeline.
 * Here a missed quote is sent to a customer under the company's name, so this
 * module does three things those do not:
 *
 *   1. It cuts at a marker line the forwarded copy carries at its very top
 *      (`REPLY_MARKER`), which works whatever the mail client's quote markup
 *      looks like, as well as at each client's own quote wrapper.
 *   2. It parses the HTML rather than slicing the string, so what is left is
 *      well-formed.
 *   3. It checks the result and refuses (`ok: false`) when nothing is left or
 *      when forwarded material survived the cut. The caller sends nothing.
 */

/** The line a relay-mode forwarded copy opens with. Everything from it on is cut. */
export const REPLY_MARKER = "##- Reply above this line -##";

/**
 * The marker as it comes back: a client may put `> ` or `| ` quote prefixes in
 * front of it, wrap it across two quoted lines, or turn its spaces into
 * `&nbsp;`.
 */
const MARKER_GAP = "(?:\\s|\\u00a0|&nbsp;|>|&gt;|\\|)";
const MARKER_SOURCE = `##-${MARKER_GAP}*Reply${MARKER_GAP}+above${MARKER_GAP}+this${MARKER_GAP}+line${MARKER_GAP}*-##`;
const MARKER_RE = new RegExp(MARKER_SOURCE, "i");

/** Title of the header block `buildForwardMessage` puts on every copy. */
const FORWARD_BLOCK_RE = /Forwarded by saasmail/i;

/** Stand-in element the marker is swapped for, so the HTML pass can cut on it. */
const CUT_TAG = "saasmail-cut";

/** Elements that carry no reply text and are not worth relaying. */
const DROP_TAGS = new Set([
  "head",
  "title",
  "meta",
  "link",
  "base",
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
]);

/** Class names mail clients put on the element that opens the quoted history. */
const QUOTE_CLASSES = new Set([
  "gmail_quote",
  "gmail_quote_container",
  "moz-cite-prefix",
  "yahoo_quoted",
  "protonmail_quote",
  "zmail_extra",
  "outlookmessageheader",
]);

/** Element ids that open the quoted history. */
const QUOTE_IDS = new Set([
  "divrplyfwdmsg",
  "appendonsend",
  "mail-editor-reference-message-container",
]);

/** Outlook desktop's rule above its "From: / Sent: / To:" block. */
const OUTLOOK_RULE_RE = /border:none;border-top:solid#[0-9a-f]{3,6}1\.0pt/i;

type QuoteProbe = {
  tagName: string;
  getAttribute(name: string): string | null;
};

function opensQuote(el: QuoteProbe): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === CUT_TAG) return true;

  const id = (el.getAttribute("id") ?? "").trim().toLowerCase();
  if (id && (QUOTE_IDS.has(id) || id.startsWith("yahoo_quoted"))) return true;

  const classes = (el.getAttribute("class") ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (classes.some((c) => QUOTE_CLASSES.has(c))) return true;

  // Apple Mail and Thunderbird.
  if (
    tag === "blockquote" &&
    (el.getAttribute("type") ?? "").trim().toLowerCase() === "cite"
  ) {
    return true;
  }

  const style = (el.getAttribute("style") ?? "").replace(/\s+/g, "");
  return tag === "div" && OUTLOOK_RULE_RE.test(style);
}

function cidOf(src: string | null): string | null {
  const m = /^\s*cid:(.+)$/i.exec(src ?? "");
  return m ? m[1].trim() : null;
}

const ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === "#") {
      const hex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return ENTITIES[body.toLowerCase()] ?? match;
  });
}

const BREAK_TAG_RE =
  /^<(?:br\b|\/(?:div|p|li|tr|h[1-6]|blockquote|pre|table)\s*>)/i;

/**
 * `html` with its tags taken out: a line break for a `<br>` or the end of a
 * block, nothing for the rest.
 *
 * One pass already consumes every `<` that has a `>` after it, so it leaves
 * no complete tag. Repeating until nothing changes makes that hold whatever
 * the pattern is later changed to.
 */
function stripTags(html: string): string {
  let out = html;
  for (;;) {
    const next = out.replace(/<[^>]*>/g, (tag) =>
      BREAK_TAG_RE.test(tag) ? "\n" : "",
    );
    if (next === out) return out;
    out = next;
  }
}

/**
 * The text a reader would see in `html`, with block ends as line breaks.
 *
 * The result is plain text: a `<` in it came from `&lt;` and is a character,
 * not markup.
 */
export function htmlToText(html: string): string {
  return decodeEntities(stripTags(html))
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Elements the cut left with nothing in them — the wrappers that were open
 * when the quote began. An element holding a `<br>` is a blank line the author
 * typed (Gmail writes `<div><br></div>`), so only truly empty ones go.
 */
const EMPTY_ELEMENT_RE =
  /<(div|span|blockquote|font|p|b|i|u|strong|em|a|ul|ol)\b[^>]*>\s*<\/\1\s*>/gi;

/**
 * The attribution line a client writes above a quote ("On … wrote:"), when it
 * is the last thing left. Clients that wrap the quote and its attribution in
 * one element lose both to the cut; this catches the ones that do not.
 */
const TRAILING_ATTRIBUTION_HTML_RE =
  /On\s[^<>]{3,300}?(?:<[^>]+>[^<>]{0,300}?){0,4}wrote:(?=(?:\s|&nbsp;|<[^>]+>)*$)/i;

const TRAILING_RULE_RE = /(?:<hr\b[^>]*>)(?=(?:\s|&nbsp;|<[^>]+>)*$)/i;

export interface ExtractedHtml {
  html: string;
  /** `cid:` references of images that stood in the kept part. */
  inlineCids: string[];
}

/** Remove every empty wrapper, including the ones a removal empties. */
function removeEmptyElements(html: string): string {
  let out = html;
  for (;;) {
    const next = out.replace(EMPTY_ELEMENT_RE, "");
    if (next === out) return out;
    out = next;
  }
}

/**
 * Take off what the cut left dangling: emptied wrappers, a rule that is now
 * the last thing in the message, an attribution line with no quote under it.
 * Each removal can expose another, so this runs until nothing changes; every
 * pass that changes anything shortens the string.
 */
function tidy(html: string): string {
  let out = html;
  for (;;) {
    const next = removeEmptyElements(out)
      .replace(TRAILING_RULE_RE, "")
      .replace(TRAILING_ATTRIBUTION_HTML_RE, "");
    if (next === out) return out;
    out = next;
  }
}

/** Remove `DROP_TAGS` elements and comments; `removed` counts them. */
async function dropUnwanted(
  html: string,
): Promise<{ html: string; removed: number }> {
  let removed = 0;
  const rewriter = new HTMLRewriter()
    .on("*", {
      element(el) {
        if (DROP_TAGS.has(el.tagName.toLowerCase())) {
          removed++;
          el.remove();
        }
      },
    })
    .onDocument({
      comments(comment) {
        removed++;
        comment.remove();
      },
    });
  return { html: await rewriter.transform(new Response(html)).text(), removed };
}

/**
 * How many times the result is re-read before giving up. An ordinary reply
 * settles on the first; only markup built to defeat the check needs more.
 */
const MAX_SETTLE_ROUNDS = 8;

/**
 * The part of `html` above the quoted history.
 *
 * `<img src="cid:…">` tags in the kept part are removed and their content ids
 * returned: the relay sends those images as ordinary attachments, because the
 * reply path does not carry inline parts.
 *
 * Taking something out of a string joins what stood on either side of it, and
 * the join can spell an element that was not there before:
 * `<<script></script>script>` becomes `<script>` once the inner element is
 * gone. So the result is parsed again after every removal, until a parse
 * finds nothing to remove. What is returned is therefore a string a parser
 * has read from end to end and found no dropped element or comment in. Markup
 * that has not settled after `MAX_SETTLE_ROUNDS` is not a reply anyone typed,
 * and none of it is kept.
 */
export async function extractReplyHtml(html: string): Promise<ExtractedHtml> {
  const marked = html.replace(MARKER_RE, `<${CUT_TAG}></${CUT_TAG}>`);

  let cut = false;
  const inlineCids: string[] = [];

  const rewriter = new HTMLRewriter()
    .on("*", {
      element(el) {
        if (cut) {
          el.remove();
          return;
        }
        if (opensQuote(el)) {
          cut = true;
          el.remove();
          return;
        }
        const tag = el.tagName.toLowerCase();
        if (DROP_TAGS.has(tag)) {
          el.remove();
          return;
        }
        if (tag === "img") {
          const cid = cidOf(el.getAttribute("src"));
          if (cid) {
            if (!inlineCids.includes(cid)) inlineCids.push(cid);
            el.remove();
          }
        }
      },
    })
    .onDocument({
      text(chunk) {
        if (cut) chunk.remove();
      },
      comments(comment) {
        comment.remove();
      },
    });

  let out = await rewriter.transform(new Response(marked)).text();

  for (let round = 0; round < MAX_SETTLE_ROUNDS; round++) {
    const checked = await dropUnwanted(tidy(out));
    out = checked.html;
    if (checked.removed === 0) return { html: out.trim(), inlineCids };
  }

  return { html: "", inlineCids: [] };
}

const QUOTE_LINE_RES = [
  /^-{2,}\s*Original Message\s*-{2,}$/i,
  /^-{2,}\s*Forwarded message\s*-{2,}$/i,
  /^_{10,}$/,
];

/** "On … wrote:" on one line, or wrapped by the client across up to three. */
const ATTRIBUTION_TEXT_RE = /^On\s.+(?:\n.+){0,2}?wrote:[ \t]*$/im;

/** What an attribution line has and an ordinary sentence usually lacks. */
const ATTRIBUTION_HINT_RE = /@|\b\d{4}\b|\b\d{1,2}[:.]\d{2}\b/;

/** The part of a plain-text body above the quoted history. */
export function extractReplyText(text: string): string {
  const body = text.replace(/\r\n?/g, "\n");
  const lines = body.split("\n");

  // Offset of each line's first character, for turning a line number into a
  // cut position.
  const offsets: number[] = [];
  let pos = 0;
  for (const line of lines) {
    offsets.push(pos);
    pos += line.length + 1;
  }

  let cutAt = body.length;
  const consider = (index: number) => {
    if (index >= 0 && index < cutAt) cutAt = index;
  };

  const marker = MARKER_RE.exec(body);
  if (marker) consider(body.lastIndexOf("\n", marker.index) + 1);

  const attribution = ATTRIBUTION_TEXT_RE.exec(body);
  if (attribution) consider(attribution.index);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    if (line.startsWith(">")) {
      // The line above a quote that ends in a colon and names an address, a
      // year or a time is its attribution, in whatever language the client
      // wrote it ("Am 21.12.2026 um 10:00 schrieb …:"). The hint is what
      // keeps "Here is what to do:" — the author's own last line — in.
      let above = i - 1;
      if (above >= 0 && lines[above].trim() === "") above--;
      const attributed =
        above >= 0 &&
        /:\s*$/.test(lines[above]) &&
        ATTRIBUTION_HINT_RE.test(lines[above]);
      consider(offsets[attributed ? above : i]);
      break;
    }

    if (QUOTE_LINE_RES.some((re) => re.test(line))) {
      consider(offsets[i]);
      break;
    }

    // Outlook's plain-text header block: "From:" then "Sent:"/"Date:" and
    // "To:"/"Subject:" within the next few lines.
    if (/^From:\s/i.test(line)) {
      const next = lines.slice(i + 1, i + 5).join("\n");
      if (
        /^(?:Sent|Date):\s/im.test(next) &&
        /^(?:To|Subject):\s/im.test(next)
      ) {
        consider(offsets[i]);
        break;
      }
    }
  }

  return body.slice(0, cutAt).trimEnd();
}

export type ReplyExtractFailure =
  /** Nothing was typed above the quote. */
  | "empty"
  /** Forwarded material survived the cut; sending it would leak it. */
  | "leak";

export type ExtractedReply =
  | { ok: true; html: string; text: string; inlineCids: string[] }
  | { ok: false; reason: ReplyExtractFailure };

function leaks(text: string, secrets: string[]): boolean {
  if (MARKER_RE.test(text) || FORWARD_BLOCK_RE.test(text)) return true;
  const haystack = text.toLowerCase();
  return secrets.some((s) => s !== "" && haystack.includes(s.toLowerCase()));
}

/**
 * Reduce a reply's bodies to what its author typed, or say why that is not
 * safe to send.
 *
 * `secrets` are strings that must not appear in what is sent — the reply
 * token and the reply address. They only ever occur inside the forwarded
 * copy, so finding one means the cut missed.
 */
export async function extractReply(input: {
  html: string | null;
  text: string | null;
  secrets?: string[];
}): Promise<ExtractedReply> {
  const secrets = input.secrets ?? [];

  if (input.html) {
    const { html, inlineCids } = await extractReplyHtml(input.html);
    const visible = htmlToText(html);
    if (leaks(visible, secrets) || leaks(html, secrets)) {
      return { ok: false, reason: "leak" };
    }
    if (visible === "" && inlineCids.length === 0 && !/<img\b/i.test(html)) {
      return { ok: false, reason: "empty" };
    }
    // The text part is the same message a second time. When its own cut
    // missed, the HTML's did not, so the text is rebuilt from the HTML rather
    // than failing a reply whose HTML is clean.
    let text = input.text ? extractReplyText(input.text) : visible;
    if (text === "" || leaks(text, secrets)) text = visible;
    return { ok: true, html, text, inlineCids };
  }

  const text = input.text ? extractReplyText(input.text) : "";
  if (text.trim() === "") return { ok: false, reason: "empty" };
  if (leaks(text, secrets)) return { ok: false, reason: "leak" };
  return {
    ok: true,
    html: `<div style="white-space:pre-wrap">${escapeHtml(text)}</div>`,
    text,
    inlineCids: [],
  };
}
