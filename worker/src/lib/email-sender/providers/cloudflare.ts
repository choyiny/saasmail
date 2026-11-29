import { EmailMessage } from "cloudflare:email";
// The `browser` entrypoint, not the default `node` one: the node build pulls in
// `mime-types`, a CJS package that fails to load in the Workers runtime
// ("require is not defined"). Workers has no Node builtins, so the browser
// build is the correct target. The only behavioral difference is that
// attachment Content-Type validation becomes permissive.
import { createMimeMessage, Mailbox } from "mimetext/browser";
import type { EmailSender, SendEmailParams, SendEmailResult } from "../types";
import { parseFrom, toBase64 } from "../shared";
import { inlineDataImages } from "../inline-images";
import { classifyErrorMessage } from "../classify";

export class CloudflareSender implements EmailSender {
  readonly provider = "cloudflare" as const;
  constructor(private binding: SendEmail) {}

  async send(input: SendEmailParams): Promise<SendEmailResult> {
    try {
      const params = inlineDataImages(input);
      const { name, address } = parseFrom(params.from);
      const msg = createMimeMessage();
      msg.setSender(name ? { name, addr: address } : { addr: address });
      msg.setRecipient(params.to);
      if (params.cc && params.cc.length > 0) {
        // setCc REPLACES the Cc header rather than appending to it, so
        // calling it once per address (as a loop would) keeps only the
        // last one — silently dropping every earlier recipient. Build the
        // full array first and call it exactly once.
        msg.setCc(
          params.cc.map((c) => {
            const parsed = parseFrom(c);
            return parsed.name
              ? { name: parsed.name, addr: parsed.address }
              : { addr: parsed.address };
          }),
        );
      }
      msg.setSubject(params.subject);
      if (params.text) {
        msg.addMessage({ contentType: "text/plain", data: params.text });
      }
      if (params.html) {
        msg.addMessage({ contentType: "text/html", data: params.html });
      }
      if (params.attachments) {
        for (const a of params.attachments) {
          msg.addAttachment({
            filename: a.filename,
            contentType: a.contentType,
            data: toBase64(a.content),
            ...(a.contentId
              ? { inline: true, headers: { "Content-ID": `<${a.contentId}>` } }
              : {}),
          });
        }
      }
      if (params.headers) {
        for (const [key, value] of Object.entries(params.headers)) {
          // Reply-To is a predefined address-type header in mimetext, so a bare
          // string fails its mailbox validate/dump (unlike plain headers like
          // Message-ID / In-Reply-To). Wrap it in a Mailbox so it serializes.
          if (key.toLowerCase() === "reply-to") {
            // mimetext defines Reply-To as a single-mailbox header
            // (validateMailboxSingle), so it needs one Mailbox, not an array.
            msg.setHeader(key, new Mailbox(value));
          } else {
            msg.setHeader(key, value);
          }
        }
      }
      // The raw message never carries a Bcc header: `EmailMessage` hands it
      // over as-is, so a header here would reach every To/Cc recipient.
      // Each BCC address instead gets the same raw message in an envelope of
      // its own — what an SMTP relay does with an extra RCPT TO.
      //
      // BCC envelopes go first. If one fails, the error below sends the whole
      // message back to the outbox for a retry, and a retry after the primary
      // had already gone out would hand the customer a second copy. Going
      // first, the worst a retry repeats is a BCC copy.
      const raw = msg.asRaw();
      for (const b of params.bcc ?? []) {
        await this.binding.send(
          new EmailMessage(address, parseFrom(b).address, raw),
        );
      }
      const message = new EmailMessage(address, params.to, raw);
      const result = await this.binding.send(message);
      return { id: result?.messageId ?? null, error: null };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Surface the cause: this path was previously swallowed, making send
      // failures invisible in logs and the API response.
      console.error(
        "[CloudflareSender] send failed:",
        message,
        e instanceof Error ? e.stack : "",
      );
      return {
        id: null,
        error: { message, transient: classifyErrorMessage(message) },
      };
    }
  }

  maxAttachmentBytes(): number {
    return Math.floor((25 * 1024 * 1024) / 1.4);
  }
}
