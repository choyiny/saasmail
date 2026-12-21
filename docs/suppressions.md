[saasmail](../README.md) › [Docs](README.md) › **Suppressions and unsubscribe**

# Suppressions and unsubscribe

saasmail tracks unsubscribed, manually-suppressed and provider-refused recipients in a `suppressions` table. Suppression checks run on every outbound dispatch path: `POST /api/send`, scheduled sequence steps, and admin template test-sends. Admins manage the list at `/admin/suppressions` (CRUD also exposed at `/api/suppressions`).

- **List-Unsubscribe headers**: marketing sends automatically include `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) headers so Gmail/Yahoo bulk-sender rules and major mail clients render native unsubscribe affordances.
- **Unsubscribe link**: put `{{unsubscribe_url}}` in a template or an HTML or plaintext body, usually as `<a href="{{unsubscribe_url}}">Unsubscribe</a>`, and saasmail fills in that recipient's unsubscribe URL. You never pass a value for it; it works on template sends, sequence steps, `POST /api/send` and template replies. If a marketing email doesn't use it, saasmail appends a minimal unsubscribe footer instead.
- **Unsubscribe page**: recipients land on `/unsubscribe?token=…`. The page POSTs to `/api/unsubscribe` on JavaScript mount (so URL-preview crawlers don't trigger it) and offers a "Re-subscribe" button. One-click unsubscribe (RFC 8058) also works via `POST /api/unsubscribe?token=…` directly — no session, no UI; the token signs the recipient's email.
- **Transactional sends**: account-critical mail (password resets, OTPs, system notifications) should pass `transactional: true` in the `POST /api/send` body. This bypasses the suppression check, skips the unsubscribe headers, and skips the footer auto-append. Anyone you genuinely _need_ to email will still get the message.
- **Provider-refused recipients**: when the email provider refuses a recipient because it is on the provider's own suppression list (a hard bounce, spam complaint or manual suppression on their side), saasmail adds the address to its list with reason `provider` and the provider name as `source`. If the provider refused every recipient of a send, the send returns `status: "suppressed"` with the addresses in `suppressed`, the same as a send blocked by saasmail's own list; `failed` keeps meaning the provider rejected the request itself (bad API key, unverified sender, suspended account). Today this is Postmark's inactive-recipient error (ErrorCode 406). Transactional sends still skip the list and always try; if the provider refuses again, the reply is `suppressed`. Remove an entry in `/admin/suppressions` once the address is reactivated with the provider.
- **Your own one-click unsubscribe**: apps that keep their own per-feature email preferences (a weekly digest, alerts for one author) can send `transactional: true` with `listUnsubscribeUrl` set to an https endpoint of theirs. saasmail then adds `List-Unsubscribe: <url>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058), so Gmail and Yahoo show their Unsubscribe button. The endpoint must take a POST and opt the recipient out with no confirmation page. The instance suppression list isn't touched. The field is rejected on marketing sends, which already carry the instance's own headers.

> **Behavior shift for API integrators**: `POST /api/send` now adds `List-Unsubscribe` headers and (if the body lacks the URL) appends an unsubscribe footer to every send UNLESS the caller passes `transactional: true`. If your integration sends password resets, OTPs, or other account-critical mail through `/api/send`, set the flag explicitly on those calls to preserve the previous behavior.

The Worker signs unsubscribe tokens with `UNSUBSCRIBE_SECRET` (see [Configuration](configuration.md#devvars)) and builds absolute URLs from the existing `BASE_URL` setting.

---

**See also:** [Email templates](templates.md) · [Sequences](sequences.md) · [Configuration](configuration.md)
