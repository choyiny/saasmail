[saasmail](../README.md) › [Docs](README.md) › **Webhooks**

# Webhooks

POST to an external URL whenever a **new inbound message** is received — useful for help-desk automation (post to a team chat, trigger triage, draft a reply via n8n / Make / etc.).

- **Config:** Admins set a destination URL (and optional signing secret) on the **API keys** page. Global, single best-effort attempt, **disabled by default** (no URL = nothing fires). Any URL scheme is accepted, including `http://` for local automation.
- **Event:** one `message.received` per received message (deduped by `Message-ID`).
- **Security:** when a secret is set, each request includes `X-SaaSMail-Signature: sha256=<hmac>`, an HMAC-SHA256 of the raw request body. Verify it before trusting the payload.
- **Custom header (optional):** one extra request header sent with every delivery, for endpoints that require a key, e.g. `Authorization: Bearer <key>`. Its value is stored like the signing secret and never shown again after saving. Works alongside the signature, which is unchanged.

## Custom header

Set a header name and value under **Webhook → Custom header** on the API keys page, or with `PUT /api/webhook`:

```json
{
  "url": "https://hooks.example.com/saasmail",
  "headerName": "Authorization",
  "headerValue": "Bearer <key>"
}
```

- `GET /api/webhook` returns `headerName` and `hasHeaderValue`, never the value itself.
- Omit `headerName` or `headerValue` to keep the stored one (so you can rename the header, or rotate the key, without resending the other). Pass `headerName: null` or `""` to remove the header. A blank `url` disables the webhook and removes the header with it.
- The value is a credential, so it is never carried to a new host: changing the URL's scheme, host or port requires sending `headerValue` again (or removing the header). A path change on the same host keeps it. Deliveries with a custom header also don't follow redirects; a `3xx` is reported as a failed delivery.
- The name must be a valid HTTP header name. Headers the webhook sets itself, or that control the body or connection, are refused: `Content-Type`, `Content-Length`, `Content-Encoding`, `User-Agent`, `Host`, `Connection`, `Keep-Alive`, `Transfer-Encoding`, `TE`, `Trailer`, `Upgrade`, `Expect`, and anything starting with `X-SaaSMail-` or `Proxy-`. The value is trimmed and may only contain printable ASCII, so a smart quote or invisible character pasted from a document is caught when you save rather than breaking every delivery.
- **Send test** includes the header, so you can check the endpoint accepts it.

## Payload

```json
{
  "event": "message.received",
  "id": "abc123",
  "receivedAt": 1717459200,
  "inbox": "support@yourdomain.com",
  "from": { "address": "customer@example.com", "name": "Jane Customer" },
  "subject": "Help with my order",
  "textPreview": "Hi, I can't log in…",
  "conversationId": "…",
  "attachments": [
    { "filename": "screenshot.png", "contentType": "image/png", "size": 20481 }
  ],
  "auth": { "spf": "pass", "dkim": "pass", "dmarc": "pass" },
  "url": "https://mail.yourdomain.com/m/abc123"
}
```

## Verifying the signature

Node example:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(rawBody, header, secret) {
  const expected =
    "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(header ?? "");
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
```

---

**See also:** [Users and API keys](users-and-api-keys.md) · [Inboxes and timelines](inboxes.md) · [Per-inbox forwarding](inboxes.md#per-inbox-forwarding) if you want a copy of the mail itself rather than a callback
