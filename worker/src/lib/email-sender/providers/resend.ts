import { Resend } from "resend";
import type { EmailSender, SendEmailParams, SendEmailResult } from "../types";
import { toBase64 } from "../shared";
import { inlineDataImages } from "../inline-images";
import { classifyErrorMessage } from "../classify";

export class ResendSender implements EmailSender {
  readonly provider = "resend" as const;
  private client: Resend;

  constructor(apiKey: string) {
    this.client = new Resend(apiKey);
  }

  async send(input: SendEmailParams): Promise<SendEmailResult> {
    const params = inlineDataImages(input);
    const result = await this.client.emails.send({
      from: params.from,
      to: params.to,
      ...(params.cc && params.cc.length > 0 ? { cc: params.cc } : {}),
      // Resend's `bcc` field is envelope-only: no Bcc header is written.
      ...(params.bcc && params.bcc.length > 0 ? { bcc: params.bcc } : {}),
      subject: params.subject,
      html: params.html,
      text: params.text,
      headers: params.headers,
      ...(params.attachments && params.attachments.length > 0
        ? {
            attachments: params.attachments.map((a) => ({
              filename: a.filename,
              content: toBase64(a.content),
              ...(a.contentId ? { contentId: a.contentId } : {}),
            })),
          }
        : {}),
    });
    if (result.error) {
      const message = result.error.message ?? "Resend send failed";
      return {
        id: null,
        error: {
          message,
          transient: classifyErrorMessage(
            `${result.error.name ?? ""} ${message}`,
          ),
        },
      };
    }
    return { id: result.data?.id ?? null, error: null };
  }

  maxAttachmentBytes(): number {
    return 25 * 1024 * 1024;
  }
}
