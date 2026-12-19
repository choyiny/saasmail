[saasmail](../README.md) › [Docs](README.md) › **Email providers**

# Email providers

Inbound is always Cloudflare. Outbound is your pick of four.

|               | Cloudflare | Resend | Bavimail | Postmark |
| ------------- | ---------- | ------ | -------- | -------- |
| **Sending**   | ✅         | ✅     | ✅       | ✅       |
| **Receiving** | ✅         | ❌     | ❌       | ❌       |

## Inline images

Images pasted or dropped into the composer are stored as `data:` URIs, which most mail clients won't display. On sending, saasmail moves each one into an inline attachment and points the `<img>` at it by `cid:`. This happens with Cloudflare, Resend, Postmark, and with Gmail and Outlook mailboxes. Bavimail's API has no way to set a content ID, so Bavimail sends the HTML unchanged and many clients won't show those images.

## Choosing one

Pick one outbound provider at deploy time:

- **Cloudflare Email Sending** — no third-party account needed. Add a `send_email` binding (`EMAIL`) in `wrangler.jsonc` and onboard your domain at [Email Service](https://dash.cloudflare.com/?to=/:account/email-service).
- **[Resend](https://resend.com/)** — set `RESEND_API_KEY` as a secret.
- **[Bavimail](https://bavimail.com/)** — set `BAVIMAIL_API_KEY` and `BAVIMAIL_ALIAS_ID` as secrets. The alias ID identifies the sending alias configured in your Bavimail dashboard.
- **[Postmark](https://postmarkapp.com/)** — set `POSTMARK_API_KEY` as a secret (your Postmark server's API token). Verify each send-from domain in the Postmark dashboard. Postmark keeps bulk mail on a separate Broadcast message stream; create one on the server and set its ID as `POSTMARK_BROADCAST_STREAM` (for example `broadcast`) to send marketing mail through it. Marketing means every non-transactional send: the ones that carry `List-Unsubscribe` and honor the [suppression list](suppressions.md), sequence steps included. Transactional sends stay on the server's default stream. Unset, every send uses the default stream, as before.

## Selection precedence

At runtime: **Bavimail** (when both env vars are set) > **Postmark** (when `POSTMARK_API_KEY` is set) > **Resend** (when `RESEND_API_KEY` is set) > **Cloudflare Email Sending** (when the `EMAIL` binding exists). If none are configured, send attempts return a "No email provider configured" error.

Setting more than one provider's variables is not an error — the highest one in
that order wins, and the others are ignored.

---

**See also:** [Setup](setup.md) · [Configuration](configuration.md) · [Per-inbox forwarding](inboxes.md#per-inbox-forwarding) (why forwarding goes through your provider rather than Email Routing)
