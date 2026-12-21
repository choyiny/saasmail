export interface SendEmailAttachment {
  filename: string;
  contentType: string;
  /** Raw bytes. */
  content: ArrayBuffer | Uint8Array;
  /**
   * Set for an image the html references as `cid:<contentId>`: the part is
   * sent inline rather than as a downloadable attachment.
   */
  contentId?: string;
}

export interface SendEmailParams {
  from: string;
  to: string;
  /** Optional CC list — each entry can be a bare address or "Name <addr>". */
  cc?: string[];
  /**
   * Optional BCC list, same format as `cc`. Each provider delivers to these
   * addresses without exposing them to the To/Cc recipients — see the
   * provider files for how each one does that.
   */
  bcc?: string[];
  subject: string;
  html: string;
  text?: string;
  headers?: Record<string, string>;
  attachments?: SendEmailAttachment[];
  /**
   * Gmail thread to reply within, instead of starting a new conversation.
   * Optional and Gmail-specific — other providers ignore it.
   */
  threadId?: string;
  /**
   * True for a marketing (non-transactional) send: the per-recipient path
   * that carries List-Unsubscribe and honors the suppression list. Providers
   * that keep bulk mail on its own stream (Postmark's Broadcast stream) use
   * it to pick that stream; the others ignore it.
   */
  marketing?: boolean;
}

export interface SendEmailError {
  message: string;
  /**
   * true = worth retrying via the outbox (429/5xx/quota/network);
   * false = terminal reject (bad recipient, auth failure).
   */
  transient: boolean;
  /**
   * Set when the provider's credentials for this mailbox are dead and a
   * resend of the identical request can never succeed — today, a Gmail grant
   * that was revoked or otherwise no longer refreshes.
   *
   * `transient: false` already says "do not queue this"; this says the
   * stronger thing the USER has to be told, which is that pressing send again
   * is pointless until the mailbox is reconnected.
   */
  reconnect?: boolean;
  /**
   * Set when the provider ACCEPTED the message and the failure is only that
   * we could not record it — today, a Gmail 2xx whose body carried no message
   * id. The mail is on its way to the recipient, so this is the one error on
   * which "send it again" is the wrong advice: it would deliver a second copy
   * of a real reply. A caller wrapping this error in its own sentence must
   * not add a retry instruction; `message` already says what happened.
   */
  delivered?: boolean;
  /**
   * Recipients the provider refused permanently because they are on the
   * PROVIDER's own suppression list (hard bounce, spam complaint, manual
   * suppression on their side) — today, Postmark ErrorCode 406. Lowercase
   * bare addresses. The send layer records each one as a saasmail
   * suppression (`reason: "provider"`) and, when every recipient of a send is
   * listed, reports the send as `suppressed` rather than `failed`, so callers
   * can tell "this address is dead" from "nothing is going out".
   *
   * Unset means the failure says nothing about individual recipients.
   */
  undeliverable?: string[];
}

export interface SendEmailResult {
  id: string | null;
  /**
   * Gmail's thread id for the message that was just sent — present on a
   * successful Gmail send whether or not a `threadId` was supplied on the
   * request (Gmail assigns a fresh one when it wasn't). Other providers
   * never set this. A reply to a Cloudflare-sourced message has no known
   * thread to pass in, so this is how the caller learns the one Gmail
   * assigned, to persist for later threading.
   */
  threadId?: string | null;
  error: SendEmailError | null;
}

export interface EmailSender {
  provider:
    | "resend"
    | "cloudflare"
    | "none"
    | "demo"
    | "bavimail"
    | "postmark"
    | "gmail"
    | "outlook";
  send(params: SendEmailParams): Promise<SendEmailResult>;
  maxAttachmentBytes(): number;
}
