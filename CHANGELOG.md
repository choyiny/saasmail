# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Inbox aliases.** Any inbox can have extra addresses, on the same domain or another one, whose mail is delivered to it: **Inboxes** → **Add alias** under the inbox's address. Aliased mail gets the inbox's members, notifications, forwarding and webhooks, and replies go out from the inbox's own address. New table `inbox_aliases` (migration `0054`; run `yarn db:migrate:prod` before deploying) and `POST`/`DELETE /api/admin/inboxes/{email}/aliases`. See [Aliases](docs/inboxes.md#aliases).
- **Pick domains from a list.** The **Inboxes** page shows which mail domains are set up and whether each receives, sends or both, and new inboxes and aliases choose their domain from a dropdown instead of typing it. The list comes from the CLI, or from the new `MAIL_DOMAINS` var on instances deployed by hand; an instance with neither still accepts any address. Where a list exists the API refuses other domains with a 400. With several domains the page also gets a filter per domain. New: `GET /api/admin/inboxes/domains`. See [Several domains](docs/inboxes.md#several-domains).
- **`npx saasmail domains`** lists an installation's mail domains, and `domains add <domain>` routes and onboards another one without a redeploy (`--receive-only`, `--send-only`, `--plan`).

- **Reply to forwarded mail as the inbox.** An inbox with a **Forward to** address can now be set to **Reply as this inbox** (the dropdown under it on the **Inboxes** page). Its forwarded copies then carry a per-message reply address (`inbox+r<token>@domain`) in `Reply-To` instead of the customer's. When the forward destination replies from their own mail client, saasmail receives the reply, removes the quoted message, and sends what they typed to the customer from the inbox address, threaded onto the customer's message and recorded on the timeline — so you can answer from a personal mailbox without the customer seeing it. Only the current forward destination can use a reply address, the reply must pass SPF, DKIM or DMARC, and automatic replies are ignored; a reply that is not sent is rejected at delivery with the reason. Off by default: existing forwards keep replying straight to the customer. Needs a Cloudflare-sourced inbox and the Email Routing catch-all the installer sets up. `PATCH /api/admin/inboxes/{email}` takes `forwardReplyMode` (`direct` or `relay`), and the inbox routes return it. Migration `0052`. See [Replying to forwarded mail as the inbox](docs/inboxes.md#replying-to-forwarded-mail-as-the-inbox).
- **Postmark Broadcast stream for marketing mail.** Set `POSTMARK_BROADCAST_STREAM` to a Postmark Broadcast message stream ID and every marketing send (non-transactional: List-Unsubscribe, suppression list, sequence steps) goes out on it, keeping bulk mail off the transactional stream that carries sign-in codes and receipts. Transactional sends are unchanged; unset, nothing changes. See [Email providers](docs/email-providers.md).
- **Caller-owned one-click unsubscribe on transactional sends.** `POST /api/send` takes an optional `listUnsubscribeUrl` (https, `transactional: true` only) and adds RFC 8058 `List-Unsubscribe` / `List-Unsubscribe-Post` headers pointing at it, for apps that keep their own per-feature email preferences. See [Suppressions](docs/suppressions.md).
- **Gmail-style and Outlook-style layouts.** Each user can switch saasmail to a layout that works like Gmail or like Outlook, on desktop and on phones, from **Settings → Appearance**; the choice is saved to their account. Every layout has light and dark modes and a compact density. `?ui=gmail|outlook|default` previews one in a single tab. See [Appearance and mail layouts](docs/appearance.md).
- **Star, pin, archive and snooze.** Per-user actions on any conversation, with **Starred**, **Snoozed**, **Sent** and **Archive** folders. New mail brings an archived conversation back to the inbox, and a snoozed one returns at its time. New: `user_preferences` and `mail_item_states` (migration `0048`), `GET`/`PATCH /api/user/preferences`, `PATCH /api/mail-state`, and `folder`, `category`, `from` and `hasAttachment` plus per-row state, category, latest subject and snippet on `GET /api/people/grouped`, and per-inbox unread counts (`inboxUnread`) on `GET /api/stats` (default `folder=all` keeps the old behaviour for API callers).
- **Trash.** Delete now moves a conversation to your own **Trash** (Gmail: Trash, Outlook: Deleted Items) with **Undo**, instead of deleting it for everyone. Trash is per user and new mail brings a conversation back. Inside Trash, **Restore** puts it back; **Delete forever** and **Empty Trash** (admins only, both ask first) remove the person and all their mail for everyone. Group conversations can only be restored. In the default layout: a Trash item in the rail, Move to Trash in the row menu, selection bar and conversation header, and the `#` shortcut. `trashed` on `PATCH /api/mail-state`, `folder=trash` and `trashedAt` on `GET /api/people/grouped`. See [Trash](docs/appearance.md#trash).
- **Undo Send.** Every Send button (new mail, reply, reply all, forward, chat quick reply) holds the message for a few seconds with an Undo button; the composer closes at once and Undo reopens it with what you wrote. A failed send reopens it with the error, and the draft is kept until the message has gone. Set the delay (Off, 5, 10, 20 or 30 seconds; 5 by default) in **Settings → Sending**, or in the Gmail and Outlook layouts' settings. See [Undo Send](docs/appearance.md#undo-send).
- **Bcc.** Every composer (new message and reply, in all three layouts) has a **Bcc** toggle next to Cc, and `POST /api/send`, `POST /api/send/reply/{id}` and the MCP `send_email` / `reply_email` tools take an optional `bcc` list (same shape and 50-entry cap as `cc`). Each provider delivers to BCC without exposing it to the To/Cc recipients; on marketing sends each BCC recipient gets their own copy and the suppression list applies, as for Cc. BCC is saved with drafts, Undo Send and the sent record (migration `0053`).
- **Whole-folder actions.** **Mark all as read** marks every unread conversation in the current folder and filters on the server, not just the loaded page, and **Select all N** applies archive, snooze, star, Trash, restore and mark as read to every matching conversation. New: `GET /api/people/grouped/ids`.
- **Correct a conversation's tab.** **Move to tab → Primary / Promotions / Social / Updates** (Gmail: Move to Primary…, Outlook: Move to Focused / Other) always files that sender's mail in the tab you pick, for you only. The default layout also gets an **All tabs** filter. New: `PUT /api/people/category`.
- **Custom header on the inbound-message webhook.** Admins can add one request header to every webhook delivery, such as `Authorization: Bearer <key>`, so SaaSMail can post straight to endpoints that require a key. Set it on the API keys page or with `headerName` / `headerValue` on `PUT /api/webhook`. The value is stored like the signing secret and never returned (`GET /api/webhook` reports `headerName` and `hasHeaderValue`). The `X-SaaSMail-Signature` signature is unchanged. No migration. See [Webhooks](docs/webhooks.md#custom-header).

### Changed

- **Inbox members are shown as circles with their initials.** Click them to open a list of names and tick who can use the inbox.
- **`{{unsubscribe_url}}` works in every template.** Put it where the unsubscribe link belongs and saasmail fills in each recipient's URL, in place of the footer it otherwise appends. It used to work only on sequence steps: a template sent through `POST /api/email-templates/{slug}/send` or the template editor's test send failed with `missingVariables: ["unsubscribe_url"]`. It is no longer listed as a required variable by `GET /api/email-templates/{slug}/variables`. Templates without it keep the appended footer.
- **Provider-refused recipients come back as `suppressed`, not `failed`.** When Postmark refuses a recipient as inactive (ErrorCode 406: hard bounce, spam complaint or manual suppression on Postmark's side), the address is added to the suppression list with the new reason `provider` and `source: "postmark"`, and a send whose every recipient was refused returns `status: "suppressed"` with them in `suppressed`. `failed` now only means the provider rejected the request itself. Senders expose this as `undeliverable` on the send error, so other providers can opt in. See [Suppressions](docs/suppressions.md). ([#362](https://github.com/choyiny/saasmail/issues/362))
- **New look.** The default layout now follows the cite-met design system: a navy navigation rail and top band around a light work panel, Inter with IBM Plex Mono labels, an indigo accent, and a dark mode. Seven colour themes (Navy, Ink, Slate, Indigo, Forest, Claret, Paper) in Settings → Appearance (migration `0049`).
- **Faster triage in the default layout.** Keyboard shortcuts (`?` lists them), the next conversation opens after archive or snooze, recipient suggestions and templates in compose, command palette actions, and swipe actions on phones.
- **Cleaner compose window.** In the default layout's New message window, From, To, Cc and Subject start on the same left edge, Cc is a plain row like the others instead of a boxed field, and the message body fills the window down to the footer (click anywhere below the text to keep writing). The editor toolbar groups its buttons into text style, formatting, blocks and insert, and the field labels are easier to read.
- **Layout settings follow your account.** The default layout's collapsed rail, conversation-list width, inbox sort and "Hide signatures in chat", and the Gmail and Outlook layouts' view settings, are saved to your account instead of one browser, so they are the same on every device. Values a browser had saved before are not carried over, so set them once more after upgrading. Dismissing the push-notification prompt and recent searches stay per device.

- **Install and upgrade from npm, no clone.** `npx saasmail install` does what `yarn saasmail install` did, from the published `saasmail` package (Node.js 22+), with its own pinned wrangler; sign in with the `npx wrangler@<version> login` command it prints, or set `CLOUDFLARE_API_TOKEN`. Installs live in `~/.saasmail/<slug>/` (`SAASMAIL_HOME` overrides) and are never committed. `npx saasmail@latest upgrade` moves an install to a new release (`--plan`, `--expect-plan`, `--resume`, `--yes`): it never downgrades, stops on custom code (a running version that is not a release) unless `--replace-custom-code`, and its migrations cannot be undone. `npx saasmail adopt --from <checkout>` moves a clone install into `~/.saasmail` (the clone then refuses to deploy it), and `npx saasmail adopt --worker <name>` takes over an install made without the CLI (it stops, changing nothing, on worker vars the first upgrade would drop or change). `npx saasmail status` also shows the latest version on npm. `yarn saasmail install|status` from a clone remains for forks and modified code. Publishing a GitHub release publishes the package (prereleases under the `next` tag); it uses npm trusted publishing, so no npm token is stored. See [Setup](docs/setup.md) and [Updating](docs/updating.md).
- **`yarn saasmail install` deploys a whole instance in one command.** It plans read-only (`--plan`, with a digest the apply must match), creates or reuses the D1 database, R2 bucket, Queue and worker by deterministic names (it never touches a same-named resource this installation didn't create), generates `wrangler.jsonc`, migrates, generates the instance's secrets once, deploys, and verifies. Runs are resumable (`--resume`, also to add domains or credentials later) and `yarn saasmail status` checks a recorded installation. The installer needs Node.js 22.18+ (checked when it starts; the rest of the repo keeps its requirements). `/saasmail-onboarding` now drives it. See [Setup](docs/setup.md).
- **A one-time setup code protects the first admin account.** The installer prints it once; `/onboarding` asks for it (`SETUP_CODE_HASH`, `codeRequired` on `GET /api/setup/status`) so nobody who finds the URL first can claim the instance. Lost it before the admin exists: `--resume --new-setup-code`. Instances without the secret behave as before.
- **Email Routing and Email Sending are set up for you.** For each `--inbound-domain` the installer enables Email Routing and points the catch-all at the worker, stopping if the domain has other MX records or the catch-all does something else. For each `--send-domain` it onboards the Email Sending subdomain and lists the DNS records to add; it never writes DNS.
- `TOKEN_ENCRYPTION_KEY` is now generated by the installer, so Gmail connections work without a manual secret. Public `GET /.well-known/saasmail` reports the installation id, version and schema digest.
- **Outlook mailboxes.** Connect a Microsoft 365 or outlook.com mailbox from Inboxes → **Connected Microsoft mailboxes**, the same way as Gmail: enter the Entra app's client ID and secret under **Microsoft settings** (optionally pinned to one tenant), connect, and map inboxes to the mailbox's own address or its aliases. Live mail syncs from Inbox and Sent Items on the 15-minute cron through Microsoft Graph delta queries; an expired cursor re-reads from the last sync, so Outlook has no sync gaps. The one-year import covers every folder but Junk, Deleted Items and Drafts, with the same progress bar, and shares the one-at-a-time turn with Gmail imports. Replies from an Outlook-mapped inbox go out through Graph `sendMail` as MIME — never rerouted through another provider — with attachments up to about 2.25 MB. New: `outlook_accounts`, `outlook_message_id` on `emails` and `sent_emails`, `outlook_account_id` and source `"outlook"` on `sender_identities` (migration `0047`), and `/api/admin/outlook`. See [Outlook integration](docs/outlook.md).
- **Google's OAuth settings are entered in the app.** Inboxes → Connected mailboxes → **Google settings** takes the client ID and secret, shows the exact redirect URI to register (with a copy button), and warns before a client ID change that would need connected mailboxes reconnected. The secret is stored in `app_settings` encrypted with `TOKEN_ENCRYPTION_KEY` — now the only Worker secret the integration needs — and is never sent back to the browser. `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` still work as a fallback when nothing is saved, so existing installs need no change. New admin API: `GET /api/admin/integrations`, `PUT`/`DELETE /api/admin/integrations/{google|microsoft}`. See [Setup](docs/gmail.md#setup).
- **One Google mailbox can feed several inboxes.** Map an account's own address and its "Send mail as" aliases (say `choyin@` and `hello@`) to the same connected mailbox, and each message lands in the inbox named on its `To:`/`Cc:` line. Mail naming none of them goes to the account's own inbox. Replies sent from Gmail as an alias are mirrored under that alias. This used to stall sync with `ambiguous_inbox_mapping`, and that error no longer exists. See [Several inboxes on one mailbox](docs/gmail.md#several-inboxes-on-one-mailbox).
- **Connecting a Google mailbox imports its last year.** The import runs as its own background job — a Cloudflare Workflow, `GMAIL_BACKFILL` — newest first, separate from the 15-minute sync, which keeps its 50-message budget for live mail. The job pages through the mailbox 25 messages per step and hands off to a fresh instance every 250, running continuously rather than 50 messages per cron tick. It starts when an inbox is mapped to the mailbox, and the cron restarts it if it stops. **One import runs at a time** across all mailboxes; the rest wait their turn, and the mailbox row says which one they are waiting for. A running import shows a **progress bar** — how far back through the year it has reached, by date, with its message count — and the page refreshes itself while it runs. The import is quiet: imported mail is stored read, at its original time, with no push notifications, webhooks, forwards or sequence cancellations. Reconnecting restarts it, which refills the gap a reconnect leaves. Mailboxes that are already connected run it once after upgrading; one that already imported three months on a build from `main` imports only the nine months before them (migrations `0043`–`0045`). `GET /api/admin/gmail` returns its progress as `backfill` (`status`, `count`, `progress` from 0 to 1, `reachedAt`). **Add the `workflows` block from `wrangler.jsonc.example` to your `wrangler.jsonc`** to get the job; without it the import still runs, inside the cron sync's budget. See [The one-year import](docs/gmail.md#the-one-year-import).

### Changed

- **better-auth 1.7** (from 1.6.28), with its OAuth and passkey plugins. Migration `0051` adds the new OAuth columns and tables; it only adds, so run `yarn db:migrate:prod` before deploying. MCP clients connected before the upgrade keep working. Clients that register a `http://localhost` callback (Claude Code, Cursor) are registered as native apps, which 1.7 requires for an http redirect. The `auth:*` scripts now use the `auth` CLI, which replaces the deprecated `@better-auth/cli`.

- **Push notifications show the start of the email, not just its subject.** The sender is the title, as before; the body is now the subject followed by the opening of the message, and the device shows however much of it fits. HTML-only messages are flattened to text for the preview, and quoted replies are left out.
- **A Gmail-mapped inbox whose Google grant cannot produce a token now refuses the reply instead of rerouting it.** It used to fall back to the configured provider, which was dishonest in both directions: on a Gmail-only install there is no provider, so the outbox marked the row failed while the API answered `201` and the composer cleared the draft — nothing sent, the user told it was; on an install with Resend or Postmark the reply left a real Workspace address through a service that domain's SPF/DKIM does not authorise, failing DMARC and retrying every 15 minutes. The reply is now refused with a `502`, nothing is written and nothing is queued, and the composer keeps the draft. An inbox that is **not** Gmail-mapped — including every inbox when the OAuth secrets are unset — still uses the configured provider exactly as before. **If you were relying on the old fallback, this is a behaviour change.** See [A broken grant refuses the reply](docs/gmail.md#a-broken-grant-refuses-the-reply-it-does-not-reroute-it).
- A Gmail `2xx` that carries no message id is now treated as **delivered** rather than as a transient failure, and the error text says so instead of advising a resend — Gmail accepted the message, so sending it again would deliver the customer a second copy. What is lost is saasmail's own `sent_emails` row; the Sent-folder mirror puts the message back on the timeline.
- Remapping an inbox to a different Google mailbox, unmapping it, or disconnecting a mailbox now **clears the Gmail thread ids** stored for those inboxes. Thread ids are per-mailbox, so a stale one handed to a different account's send endpoint is a `4xx` — terminal, never queued — which made every conversation predating the change permanently unreplyable. Replies on those conversations now start a new Gmail thread; the saasmail timeline, which groups by person and conversation, does not move.
- The send-as verification on `PATCH /api/admin/inboxes/{email}` keys on the mapping the request would **result** in, not on which fields it carried, so a body naming only `gmailAccountId` can no longer write a Gmail mapping without the check. A body combining `"source": "cloudflare"` with a `gmailAccountId` is refused with a `400` before Google is contacted.
- The OAuth consent flow is **bound to the admin who started it**. The signed `state` names that admin and the callback requires the session finishing it to be the same one; a flow completed in somebody else's browser is refused with `?gmail=wrong_admin`, before the authorization code is spent.
- The connected-mailbox list shows who added each mailbox and when — "Added 3 days ago · last connected by Jane Ops" — and `GET /api/admin/gmail` returns `connectedBy`. It is null on a mailbox connected before the column existed, and its `name`/`email` are null if that admin has since been deleted.
- A sync run that fails before syncing anything now records `lastError` on the account: `sync_failed:http_500`, `sync_failed:rate_limited`, `sync_failed:unknown`, or a bare auth code. A mailbox that had stopped syncing used to look healthy. **Reconnect is offered only for `sync_failed:http_401` and `sync_failed:http_403`** — the credential being refused is the only one a fresh grant fixes; every other code withholds the button, because a consent round trip would re-seed the cursor and lose mail to fix nothing. Neither the cursor nor `lastSyncedAt` moves.

- **API failures show the server's explanation instead of a status code.** The web app used to surface `API error: 502` for anything that failed, which tells a user nothing about what to do; it now shows the message the server sent — why a mapping was refused, why a reply could not be sent, which address needs verifying — and falls back to the bare status only when the response carries no message of its own.
- The remote MCP server identifies itself with the instance's brand name instead of the hardcoded string `saasmail`. It reports the `brand_name` app setting as `serverInfo.name` and `serverInfo.title` in the MCP handshake, and publishes it as RFC 9728 `resource_name` in `/.well-known/oauth-protected-resource`, so an operator connecting two saasmail deployments to the same client can tell them apart wherever the client names a connector from discovery. Unset brand name still reports `saasmail`. Clients that ask for a connection name themselves (`claude mcp add <name>`, the key in an `mcpServers` block) are unaffected — those labels are local.
- **Docs split out of the README.** The 790-line README is now a 135-line overview — what saasmail is, quickstart, screenshots, cost, and a linked feature index — and the reference material moved into [`docs/`](docs/README.md) as 14 cross-linked pages with an index at `docs/README.md`: setup, email providers, configuration, updating, architecture, local development, inboxes, templates, sequences, suppressions, users and API keys, MCP, WebMCP, and webhooks. Every page carries a breadcrumb back to the index. Prose is unchanged apart from rewritten cross-links; nothing was dropped. Old deep links still work: every heading the README used to carry is redeclared as an anchor on the line that replaced it, so `README.md#template-syntax` lands on the Email templates entry and `README.md#local-development` on the documentation index.
- The README's ASCII architecture sketch is now a rendered diagram, in light and dark variants selected with `prefers-color-scheme`. It is generated rather than hand-drawn: self-contained HTML sources live in `docs/diagrams/`, skinned with the product's own design tokens from `src/index.css` (lime primary, violet for external provider calls), and exported to PNG at 2×.

### Removed

- **`npx saasmail adopt` is gone**, along with `status --from <checkout>`. Installs already adopted keep upgrading with `npx saasmail@latest upgrade`; a clone or hand-made install that was never adopted should either keep updating its checkout (see [Forks and modified code](docs/updating.md#forks-and-modified-code)) or adopt with a v1.x CLI (`npx saasmail@1 adopt …`) before upgrading.
- `GET /api/outbox` no longer accepts a bare `createdAt` cursor; pass back the `nextCursor` it returned. A malformed cursor is a `400`.

### Security

- Updated the packages behind the high severity advisories for `undici`, `ws`, `sharp`, `parse5` and `@modelcontextprotocol/server`. Only the last is in the web app, through `@mcp-b/global` (now 6.2.0), the WebMCP polyfill loaded by browsers without native support; the others are development tools. The e2e database scripts run wrangler without a shell.
- Updated Vitest to 4.1.12 and the `esbuild` that `drizzle-kit` pulls in to 0.25, for their medium severity advisories, and every copy of `ws` to 8.23.4 for four high severity ones published on 30 and 31 December 2026. All are development tools.
- **SPF/DKIM/DMARC verdicts are read from the receiving server's `Authentication-Results` header only.** A message can carry several; the receiving server adds its own at the top, and any further down were on the message when it arrived. saasmail read the last one, so a sender could add `Authentication-Results: …; dmarc=pass` to their own mail and have it stored — and shown, and used to decide whether to update a person's name — as authenticated. It now reads the first.
- Attachment responses now carry `X-Content-Type-Options: nosniff` and a sandboxing `Content-Security-Policy`, and `GET /api/attachments/{id}/inline` serves only raster image types inline. An attachment's Content-Type is chosen by its sender, so an SVG or HTML file previously opened from that route rendered on the app's own origin; it now downloads instead.
- Attachment reads are scoped to the caller's allowed inboxes. `GET /api/attachments/{id}` and `/{id}/inline` looked the attachment up by id alone, so any authenticated user could read any attachment in the deployment given only its id. Both routes now resolve the owning inbox through the attachment's message — `emails.recipient` for inbound, `sent_emails.from_address` for sent — and answer `404` when it is not allowed, so the response does not confirm the id exists.
- Inline attachments are served with `Cache-Control: private` instead of `public`, so shared caches in front of the worker cannot store authenticated mailbox content and hand it to a different caller.
- Attachment downloads sanitize the filename before interpolating it into `Content-Disposition` and add an RFC 5987 `filename*` field, so a stored filename carrying quotes or CR/LF can no longer inject headers or split the response.
- The public invite-acceptance and first-run setup pages no longer show an unauthenticated visitor the raw text of an internal failure. Both forwarded whatever `auth.api.createUser` threw; they now forward only better-auth's own `APIError` message — the text written for the person filling in the form, such as "User already exists" — and answer anything else with a generic "please try again" while the real reason goes to the Worker log. A database error's message names the statement it was running, and on that path its bound parameters are the credentials being registered.

### Fixed

- **Fresh deployments create the notifications Durable Object again.** Since 9 July 2026 Cloudflare refuses new key-value backed Durable Object namespaces on accounts that do not already have one, so a first deploy from `wrangler.jsonc.example` (what `npx saasmail install` renders) failed with _Creating new key-value backed Durable Object namespaces is no longer supported on this account. Please create a namespace using a `new_sqlite_classes` migration instead._ The template now declares `NotificationsHub` with `new_sqlite_classes`, and the CI fixture matches. Existing installs are unaffected — their `v1` migration has already been applied — and the class keeps no state of its own, so no code changed.
- **Editing an inbox signature opens the editor where you can see it.** On Admin → Inboxes, **Edit** in a row's Signature column now scrolls the editor into view and puts the cursor in it; before, a row further down opened it off-screen and the click looked like it did nothing. Switching to another inbox's signature while one was open also kept the first inbox's text in the editor.
- **Images pasted into a message now show up for the recipient.** The composer embeds images as `data:` URIs, which Gmail, Outlook and most webmail clients refuse to display, so recipients saw a missing image. Each one is now sent as an inline attachment the HTML references by `cid:`, through Cloudflare, Resend, Postmark, Gmail and Outlook. Bavimail still sends them as `data:` URIs. See [Email providers](docs/email-providers.md#inline-images).
- **Gmail syncs only the Inbox.** Received mail is ingested only when Gmail has it in the Inbox; Sent mail is still mirrored. Scheduled sends used to land on timelines as mail from yourself, and archived mail, chats and mail filtered past the Inbox were ingested too. Now the live sync and the one-year import both skip them. See [Limits](docs/gmail.md#limits). **Outlook's one-year import** likewise reads only Inbox and Sent Items, matching its live sync; it used to import every folder but Junk, Deleted Items and Drafts, Archive and your own folders included. See [The one-year import](docs/outlook.md#the-one-year-import).
- **Creating the first admin account no longer reports "Setup failed".** The onboarding page called a sign-in method that doesn't exist, so after the account was created it showed an error and stayed put; it now signs the new admin in and continues. CI now type-checks the frontend (`yarn tsc -b`); the old `yarn tsc --noEmit` step checked no files.
- **Installing with `wrangler login` works with a custom hostname and mail domains.** `wrangler login` cannot grant reading DNS records, so preflight's checks of a custom hostname's records and an inbound domain's MX records, and the Email Sending DNS check, failed with "Authentication error". The installer now reads those records from public DNS (Cloudflare's DNS over HTTPS); no Cloudflare permission is needed for them, and records added in the last few minutes may not show yet. The Email Sending check also accepts the domain's own DMARC policy (any `v=DMARC1` record) instead of reporting it missing when it differs from Cloudflare's suggested one.
- **`npx saasmail adopt --worker` finds the mail domains and accepts old installs' harmless vars.** Without `--inbound-domain`, the inbound domains are the account's zones whose catch-all sends mail to the worker with Email Routing on (a catch-all to the worker where Email Routing is off is a note, not a domain); without `--send-domain`, with Email Sending, the send domains are the enabled Email Sending subdomains in those zones. Before, adopt recorded none unless given flags, so the first upgrade managed no mail domains. It no longer stops on `APP_NAME` and `APP_LOGO_LETTER` (vars saasmail no longer reads) or on a `TRUSTED_ORIGINS` that the upgrade only trims of `localhost`/`127.0.0.1`/`[::1]` origins: the plan lists them under "The first upgrade drops these vars".
- **One message delivered to two connected Gmail mailboxes now reaches both inboxes.** `emails.message_id` was globally unique, so the second mailbox's copy hit the dedupe, was counted as ingested, and the sync advanced its cursor past it — the message vanished with nothing recorded. The dedupe key is now `(message_id, recipient)`. Migration `0038`.
- A reply mirrored from a Gmail Sent folder can no longer be written twice by two overlapping cron ticks. Migration `0041` makes `sent_emails (gmail_message_id, from_address)` unique. **Upgrade caveat:** SQLite refuses to build a unique index over data that already violates it, so an instance that ran an earlier build of the Gmail sending feature must clear any duplicate pair before this migration applies — the check query is in [Setup](docs/gmail.md#setup).
- The admin **Inboxes** page can load the connected-mailbox list at all. The client requested `/api/admin/gmail/` with a trailing slash, which the worker does not route: in production the SPA catch-all answered it with `index.html` and a `200`, so parsing the body threw. The list always read "Couldn't load the connected mailboxes", which also disabled every **Source** dropdown and locked every mapped row — the whole Gmail admin UI was unreachable.
- A Gmail reply's inbound attachments are stored after the message row rather than before, so a failure part-way through no longer leaves orphaned attachment rows and live R2 objects behind; and a failure to cancel a person's sequences no longer aborts the ingest that had already been written.
- A failed Gmail reply's `502` no longer carries the text of the token re-authorization that failed — it classifies to a code and logs that instead. That frame ends in a D1 statement binding the plaintext access token, and a D1 error carries the parameters bound to it.

- **Every timestamp in the connected-mailbox list.** "Synced 5 minutes ago" and the **Sync gap** notice read the unix seconds the worker stores as milliseconds, so every healthy mailbox rendered as "Synced 20698 days ago" and every sync gap as ancient history — inverting the one signal each line exists to give. Only the admin **Inboxes** page was affected.
- **Cloudflare Email Sending carries every `Cc` recipient.** It kept only the last one: the header was set once per address, and each call replaced the previous, so a message Cc'd to three people reached one of them with no error anywhere. This affects every install sending through Cloudflare Email Sending, Gmail or not — replies, forwards, and any send with more than one `Cc`. Resend, Postmark and Bavimail were never affected.
- `PATCH /api/emails/bulk` works. It was registered after `PATCH /api/emails/{id}`, and Hono matches in registration order, so the request bound `id: "bulk"`, was answered by the single-email handler, and returned `404` without marking anything — the bulk handler was unreachable dead code. Registering it before the parameterised route makes it live; it applies the same inbox scoping it always contained, silently skipping ids the caller may not access.
- The `/saasmail-onboarding` wizard now sets `UNSUBSCRIBE_SECRET` alongside `BETTER_AUTH_SECRET` in its production-secrets step. It used to skip it, so a fresh deployment could not sign one-click unsubscribe tokens and marketing sends failed.
- Inbox list: hydrate group participants/CC after pagination so `GET /api/people/grouped` no longer 500s on mailboxes with 50+ group threads (D1's 100 bound-parameter cap). Stats still counted unread while the people list failed empty.
- Blocklist: mark matching unread mail as read when a rule is created, so the nav unread badge cannot stick on senders the inbox list has hidden. Migration `0033` clears existing blocked unread counts.
- README: correct OpenAPI doc URLs (`/doc` and `/swagger-ui`, not `/api/doc`) and OpenAPI version (3.0).

### Added

- **Image attachments open in the app instead of downloading.** PNG, JPEG, GIF, WebP, AVIF and BMP attachments show as thumbnails on the message (thread view, chat view and the full-email view); clicking one opens it full size in a viewer with arrow-key navigation between a message's images and a download button. Other files are still download chips.
- **An admin UI for Gmail mailboxes.** Connecting a mailbox and mapping an inbox to it no longer need hand-made API calls. The **Inboxes** page gains a **Connected Google mailboxes** section — connect a mailbox, see when each one last synced, reconnect one whose grant broke, and disconnect one behind an inline confirm — and every inbox row gains a **Source** dropdown that points it at Cloudflare Email Routing or at one of the connected mailboxes. Returning from Google's consent screen shows whether the connection worked; a failure says only that it failed, because the underlying error can carry the access token. A mailbox that has stopped syncing prints the reason it stopped, and offers **Reconnect** only for the errors a fresh grant can fix — `no_personal_inbox`, `ambiguous_inbox_mapping`, `history_gap` and `message_failed:<id>` mean the mapping or the mail is wrong, not the grant, so the button is hidden and the note says what to do instead. **Reconnect targets the mailbox it belongs to:** that address is sent to Google as a `login_hint` and sealed into the signed OAuth state, and if a different Google account is granted anyway the callback writes nothing and says which mailbox you meant versus which one you gave — previously it would have replaced a different mailbox's credentials and reset its sync cursor. **A reconnect now records a sync gap**, because re-seeding the cursor at the mailbox's current position permanently skips whatever arrived while the grant was dead; like every sync gap it never clears, since reconnecting cannot un-lose that mail. Disconnecting a mailbox unmaps the inboxes that read from it rather than leaving them pointing at a mailbox that is gone. A row whose mapping cannot be matched now distinguishes "Mailbox no longer connected" from "Couldn't check" when the mailbox list itself failed to load, and **any failure to load that list locks every mapped row** — a row the last good list can still name keeps showing its address rather than an opaque id, but changing it is refused until the list is reloaded, so a network blip cannot talk you into unmapping a working inbox. Mapping an inbox is still verified against what the connected account can actually send from, and the UI now shows you which of the three refusals you hit and what it needs: a `400` (the account cannot send as that address — add it under **Send mail as**, and note that an alias awaiting verification is refused too, since Gmail will not send from one), a `502` (the check could not be completed — retry), or a `503` (Gmail integration is not configured — set the OAuth secrets). `PATCH /api/admin/inboxes/{email}` also rejects `"source": "gmail"` with no `gmailAccountId` with a `400`. Connecting still does **not** backfill, and mail still takes up to 15 minutes to appear. See [Gmail integration](docs/gmail.md).
- **Gmail mailbox sync.** An admin can connect a Google Workspace mailbox to saasmail over OAuth, map it to a saasmail inbox, and its mail starts landing on that inbox's timeline — through `GET /api/admin/gmail/connect`, `GET /api/admin/gmail`, `DELETE /api/admin/gmail/{id}`, the `GET /api/admin/gmail/callback` Google redirects to, and `PATCH /api/admin/inboxes/{email}` for the mapping. This exists because a domain has one set of MX records: a root domain already on Google Workspace can never reach Cloudflare Email Routing, so saasmail has to read that mailbox through the Gmail API instead of competing for delivery. A cron tick polls every connected mailbox every 15 minutes, so **a message can take up to 15 minutes to appear**. Connecting a mailbox does **not backfill** — the timeline starts empty and fills going forward only, never importing mail that was already there. **Only personal Gmail mailboxes are supported**, one mailbox per inbox; Google Group addresses are rejected with a `400`, since routing a shared mailbox's mail by message headers turned out to be forgeable by the sender and was withdrawn rather than shipped. A mapping is checked before it is saved against the addresses the connected account can actually send from — its own address plus each "Send mail as" alias whose verification has completed — so a mapping the account could not honour is rejected with a `400` at mapping time instead of failing later on a real reply; an alias that is listed but still awaiting verification is refused too, because Gmail will not send from one. If Gmail cannot be reached to run that check, the mapping is refused with a `502` rather than saved unverified. Read state isn't written back to Gmail in either direction — that's later work. A revoked grant stops that mailbox syncing until it's reconnected, and if a mailbox goes unpolled for about a week, Gmail expires its history cursor and re-seeds from the present — mail from inside that gap cannot be recovered; the new `lastGapAt` field on `GET /api/admin/gmail` records when that last happened. The refresh token is sealed with AES-GCM under `TOKEN_ENCRYPTION_KEY`, and the list route never returns token material. Requires `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and `TOKEN_ENCRYPTION_KEY`; without all three the routes answer `503`. The consent screen must be **Internal**, which limits this to an operator who owns the Workspace they are connecting. Migrations `0035`, `0036`, `0037`. See [Gmail integration](docs/gmail.md), and [Gmail on a local instance](docs/gmail-local-setup.md) to set it up locally.
- **Gmail sending, and a two-way Sent mirror.** A reply typed in saasmail to a Gmail-mapped inbox (`POST /api/send/reply/{emailId}`) now sends through that mailbox's real Gmail account instead of the configured provider — landing in its own Sent folder, threaded onto the Gmail conversation. And the sync in the other direction: a reply typed directly in Gmail is mirrored from that mailbox's Sent folder onto the customer timeline within the next poll (up to 15 minutes), which is the consolidation this whole feature exists for. **Bulk and campaign mail still goes out through the configured provider, on purpose** — new compose, template sends, and sequence steps never touch Gmail, even for a Gmail-mapped `fromAddress`, because Google Workspace caps sending at roughly 2,000 messages/day per user and Gmail API sends count against it; routing bulk mail through Gmail would burn a real person's quota and risk their account. **A failed Gmail reply is not retried** — saasmail returns a `502` and does not queue it, because the retry queue would resend through the configured provider under a different identity, with different DKIM, missing from the Sent folder and with threading broken; send it again by hand, unless the error asks you to reconnect the mailbox. If the OAuth secrets are unset no inbox is Gmail-mapped at all, so replies go through the configured provider as they always did. But an inbox that **is** Gmail-mapped and cannot produce a token — a revoked grant, or Google unreachable — has its reply **refused** with the `502` above rather than rerouted; the account's `lastError` records the failed token refresh. (Unset secrets write no `lastError`: saasmail never reaches the account row to write one.) saasmail's own replies coming back through the Sent mirror are recognized and skipped, so nothing appears twice. Migrations `0039`, `0040`. See [Sending through Gmail](docs/gmail.md#sending-through-gmail).
- **WebMCP support.** The web app now registers 20 WebMCP tools (`document.modelContext`) so a browser AI agent — ChatGPT's in-app browser, or Chrome 149+ with `chrome://flags/#enable-webmcp-testing` — can operate saasmail from inside the logged-in page using the session cookie. Read tools (search, list, and read mail/contacts/templates/sequences) return data; action tools drive the visible UI — navigating to a contact, opening the compose drawer pre-filled, drafting a reply into the inbox **Drafts** filter, enrolling a contact in a sequence and switching to the **Sequenced** filter. `get_playbook` briefs the agent on how to run common workflows (summarize unread, reply to unread, enroll by criteria), and `visualize_plan` renders its live step-by-step plan on a new **Agent Plan** inbox tab so the user can watch progress during long inference. **WebMCP never sends or deletes:** compose and reply produce drafts the signed-in user reviews and sends by hand. A bottom-right **activity popup** surfaces each tool call as it runs (running → done/error) so the agent's work is never invisible. This complements, and differs from, the existing remote `/mcp` server (OAuth 2.1, for external agents): WebMCP is in-page, session-scoped, and can only do what the signed-in user can. Turn it off per instance with the `webmcp_enabled` app setting. Adds `GET /api/emails/search` and a `Permissions-Policy: tools=(self)` header on the app HTML.
- **Per-inbox forwarding.** Admins can set an optional destination address per inbox on the **Inboxes** page (alongside display name, signature, mode, and members). Every message the inbox receives is re-sent to that address through the configured outbound provider. This exists because Cloudflare Email Routing's own forwarding rules relay from shared IPs that Outlook/Hotmail blocklist (`550 5.7.1 … S3150`), so those forwards bounce; re-sending leaves from different IPs and is DKIM-signed for your own domain. Copies are sent from the inbox address with the original sender in `Reply-To`. Off by default. Migration `0031`.
- OpenAPI email responses: document `attachments` on `EmailSchema`, clarify `replyTo` is only populated on `GET /api/emails/{id}` for received messages.
- OpenAPI `/doc`: register `SendEmailSchema`, `CcEntry`, and `ReplyEmailSchema` under `components.schemas` (including `transactional` and reply payload fields).
- OpenAPI `/doc`: global auth documentation, `BearerAuth` security scheme, and `security` requirements on integrator-facing routes (`/api/send`, template send, sequence enroll, API keys).
- OpenAPI sequences: `fromAddress` and typed `variables` on `EnrollmentSchema`; document enroll and delete error responses (400/404).
- OpenAPI send paths: document multipart parse errors (400/413), inbox permission 403, and reply/template-not-found 404 on `/api/send`, `/api/send/reply/{emailId}`, and `/api/email-templates/{slug}/send`.
- OpenAPI bootstrap: add unauthenticated `GET /api/health` and `GET /api/config` to the generated spec.
- OpenAPI notifications: convert `notifications-router` to zod-openapi; document config, WebSocket stream, push subscribe/unsubscribe, and subscription management routes.
- New outbound email provider: **Postmark**. Set `POSTMARK_API_KEY` (your Postmark server API token) as a secret to send through Postmark. Runtime precedence is Bavimail > Postmark > Resend > Cloudflare Email Sending.
- Mustache-style sections in templates: `{{#items}}…{{/items}}` renders
  conditionally and iterates arrays, `{{^items}}…{{/items}}` inverts, and
  `{{.}}` refers to the current item. (#112)
- `{{key?}}` marks a variable optional — it renders empty instead of failing
  the send, so a template can add a variable before every caller supplies it. (#227)
- `{{key|nl2br}}` converts newlines to `<br>` after escaping, for multi-line
  values such as message bodies and address blocks. (#227)
- Malformed templates now fail with a `400` carrying the parse diagnostic
  (internally `TEMPLATE_PARSE_ERROR`) instead of rendering something
  half-formed. Unbalanced or mismatched section tags (`{{#items}}` with no
  `{{/items}}`, `{{/other}}` closing the wrong section) and unknown filters
  are parse errors. This is a new failure mode on
  `POST /api/email-templates/{slug}/send`,
  `GET /api/email-templates/{slug}/variables`, and
  `POST /api/send/reply/{id}` — those routes could not return 400 for this
  reason before. A sequence step whose template does not parse is marked
  `failed` rather than retried forever. (#112)
- Template `variables` payloads may nest objects and arrays up to 32 levels
  deep; deeper is rejected with `400` naming the limit. Zod's recursive descent
  through the self-referencing value schema has no bound of its own, so a
  payload of a few KB but thousands of levels deep overflowed the stack — a
  `RangeError`, which is not a `ZodError` and so surfaced as an unhandled 500.
  The guard applies on every send path, including the MCP tools. (#227)
- Templates are validated when they are written. `POST` and `PUT
/api/email-templates` reject a template whose tags do not parse, with the
  diagnostic naming the offending tag. Previously a broken template stored
  cleanly and failed much later — on every send, on `/variables`, and by
  marking sequence steps `failed` terminally, with a worker log as the only
  trace. `PUT` validates the template as it will exist after the merge, since
  editing only the subject can still unbalance a section across the pair.
  (#227)
- The template editor understands the full grammar. Detected variables are
  grouped into Required / Optional / Sections with each chip showing the tag as
  written (`{{^promo}}`, `{{#promo?}}`, `{{name?}}`), the live preview
  substitutes sample values so a section renders as repeated content, and a
  "Syntax & styling" card documents the tag table, escaping, and multi-line
  values. The editor now renders through the worker's own renderer rather than
  a copy, so the preview and the chips cannot disagree with what a send does.
  (#112)
- The sequence editor's enroll snippet and the template list's variable badge
  use the same analyzer. Both previously scanned for `{{name}}` with a regex
  that, for a section template, collected the per-item names the endpoint
  ignores and omitted the section name it rejects the request for — so the
  snippet was copy-pasteable into a `400`. The snippet now shows a section as
  an array of its own fields. (#112)
- Section nesting is capped at 64 levels; deeper templates are rejected as a
  parse error rather than overflowing the renderer's stack. (#112)
- Total section expansion is capped at 20,000 body renders per template, as
  `TEMPLATE_RENDER_ERROR` (a parse error to every caller). The 64-level cap
  bounds how deep a template nests and the variables cap bounds the payload,
  but neither bounds their product: a section nested inside itself cannot
  resolve the inner name against the item frame, so it falls back to the same
  top-level array and iterates it again, making work grow as N^depth from a
  few hundred bytes of template. A 20-element array nested 8 deep asks for
  2.6e10 renders. (#112)

### Changed

- **Behavior change:** a template variable used inside a section that creates
  no per-item scope is now validated, and a send that omits it fails with
  `400` instead of substituting nothing. A section only scopes its body when
  its value is an array or an object; an inverted `{{^key}}` section, and a
  `{{#key}}` section given a boolean, render against the top level, so names
  in those bodies are ordinary top-level lookups. Previously they were treated
  as per-item and blanked, so `{{^has_orders}}Hi {{first_name}}{{/has_orders}}`
  mailed "Hi ," and reported success. Names inside an _iterating_ section still
  render empty when absent, since items legitimately differ in which optional
  fields they carry. These names do not appear in
  `GET /api/email-templates/{slug}/variables`, which is a static analysis and
  cannot know what value a section will receive — the check happens at send
  time. Sequence sends are unaffected; they have no failure channel and keep
  rendering as before. (#112)
- **Behavior change:** a variable used in scalar position that receives an
  object or an array is rejected with `400` rather than rendering as an empty
  string. Before the payload schema widened this was unrepresentable; now it
  parses cleanly and mails a blank. Names used as sections are unaffected, so
  boolean conditional sections keep working. (#112)

- **BREAKING:** Template variables are now HTML-escaped by default. `{{name}}`
  escapes its value; use `{{{name}}}` to pass pre-rendered HTML through
  unescaped. Templates that intentionally rendered HTML from a variable must
  switch those tags to the triple-brace form. Affects both the templates API
  and sequence sends. Escaping applies to the HTML body; the subject line is
  a plain-text header and is substituted as-is, as it always was. (#227)
- **BREAKING:** Templates containing three or more consecutive braces now
  parse differently, because `{{{key}}}` means raw output. Previously
  `{{{name}}}` rendered as `{` + the value + `}`; it is now an unescaped
  substitution. Templates that only use `{{key}}` and ordinary text are
  unaffected. (#112)
- `GET /api/email-templates/{slug}/variables` returns three lists. `variables`
  keeps its name, its `string[]` type, and its meaning — the names a caller
  must supply or the send is rejected — so existing integrations are
  unaffected. Alongside it, `optional` carries names that render empty when
  absent (`{{key?}}` tags and inverted sections), and `sections` carries each
  section's name, whether it is inverted, and the names its body references.
  Section-body names stay out of `variables`: they resolve against the current
  item at render time, so listing them would suggest a contract that does not
  exist. (#112, #227)
- **A row's "⋯" menu no longer jumps to the top-left corner.** In the Inbox conversation list (and on group conversations), moving the pointer from a row's hover bar onto its open menu sent the menu to the page's top-left corner: the hover bar collapsed as soon as the row lost hover, which zeroed the menu trigger's box. The bar now stays laid out while one of its menus is open.

## [0.10.0] - 2026-06-23

### Added

- Spam score column: inbound emails now capture the upstream `X-Spam-Score` header and store it as a nullable `spam_score` (real) column on the `emails` table. Migration `0028`.
- Failed-send status indicator: sends rejected by the provider are now surfaced in both chat-bubble and thread views with a "Failed to send" badge and red tint. The `status` field is exposed on conversation and single-email API endpoints.

### Dependencies

- Bumped `actions/checkout` from 6 to 7.
- Bumped the radix-ui group with 7 updates (`@radix-ui/react-avatar`, `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-label`, `@radix-ui/react-scroll-area`, `@radix-ui/react-separator`, `@radix-ui/react-slot`).
- Bumped the tiptap group with 5 updates.
- Bumped the cloudflare dev-dependency group with 4 updates.
- Bumped the better-auth group with 2 updates.

## [0.9.0] - 2026-06-21

### Added

- Outbound webhook on inbound messages: configure a target URL via the admin API-keys page and saasmail will POST a `message.received` payload (signed with HMAC-SHA256) whenever a new email arrives. Downstream services can react in real time without polling.
  - `GET /api/admin/webhooks` / `PUT /api/admin/webhooks` / `POST /api/admin/webhooks/test` admin endpoints backed by `app_settings`.
  - HMAC-SHA256 `X-Saasmail-Signature` header on every delivery; delivery is best-effort (fire-and-forget, non-blocking).
  - Frontend webhook config UI on the API-keys admin page.
  - In-app signature-verification guidance: a copyable AI prompt generates verifier code for your stack.

### Dependencies

- Bumped `hono` from 4.12.23 to 4.12.25.
- Bumped `dompurify` from 3.4.9 to 3.4.11.

## [0.8.0] - 2026-06-20

### Added

- Inbox refresh: mobile pull-to-refresh (rubber-band indicator while fetching) and a desktop refresh button in the inbox toolbar. Both share a single `refreshPeople` path that re-fetches in place without flashing the full-pane loading state.
- Re-target a message to a different or new person. New `PATCH /api/emails/:id/person` accepts `{ email?, name?, fromAddress? }` and handles both received and sent messages: for a received message it re-attributes the sender's person; for a sent message — e.g. a contact-form notification mailed from a generic address with the real submitter in the body — it re-attributes the person AND rewrites the stored `toAddress` so a reply reaches them, with an optional `fromAddress` to switch the sending identity. Conversation threading is left intact and per-person counts recomputed. In the UI: a per-message "Reassign" control on both received and sent messages (pre-filled from the inbound `Reply-To` when present), plus inline-editable From/To rows in the message viewer for sent messages.

### Performance

- Added database indexes for hot query paths to avoid full table scans: `emails.conversation_id` and `sent_emails.conversation_id` (group thread lookups), `sent_emails.(from_address, sent_at)` (inbox-scoped sent listings), `users.role` (inbound-email admin fan-out), and `invitations.created_at` / `suppressions.created_at` (list ordering). Migration `0027` uses `CREATE INDEX IF NOT EXISTS`, so re-applying is safe.

### Dependencies

- Bumped the radix-ui group with 7 updates (`@radix-ui/react-avatar`, `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-label`, `@radix-ui/react-scroll-area`, `@radix-ui/react-separator`, `@radix-ui/react-slot`).
- Bumped the tiptap group (`@tiptap/extension-image`, `@tiptap/extension-placeholder`, `@tiptap/pm`, `@tiptap/react`, `@tiptap/starter-kit`) from 3.24.0 to 3.26.1.
- Bumped the cloudflare dev-dependency group (`@cloudflare/vite-plugin` 1.39.0 → 1.40.2, `@cloudflare/vitest-pool-workers` 0.16.10 → 0.16.15, `@cloudflare/workers-types` 4.20260601.1 → 4.20260615.1, `wrangler` → 4.100.0).
- Bumped the better-auth group (`@better-auth/passkey`, `better-auth`) from 1.6.11 to 1.6.18.
- Bumped the testing dev-dependency group (`@playwright/test` 1.60.0 → 1.61.0, `@vitest/runner`, `@vitest/snapshot`, `vitest` 4.1.7 → 4.1.9).
- Bumped `hono` from 4.12.18 to 4.12.23.
- Bumped `@codemirror/view` from 6.43.0 to 6.43.1.
- Bumped `vite` from 7.3.2 to 7.3.5.
- Bumped `dompurify` from 3.4.0 to 3.4.9.

## [0.7.0] - 2026-06-04

### Added

- Suppression list with admin UI at `/admin/suppressions` and CRUD API at `/api/suppressions` (admin-only).
- Public unsubscribe page at `/unsubscribe?token=…` with one-click POST handling and a re-subscribe button.
- `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) headers on marketing sends.
- Template variable `{{unsubscribe_url}}` available in marketing email templates. If the rendered body doesn't include the URL, an unsubscribe footer is auto-appended (HTML and plaintext).
- `transactional: boolean` flag on `POST /api/send` (default `false`) to bypass suppression checks and unsubscribe injection for account-critical mail (password resets, OTPs, system notifications).
- `suppressed: string[]` field on the `POST /api/send` response, listing recipients that were dropped because they're on the suppression list.
- Sequence dispatcher and template preview/test send now respect the suppression list — unsubscribed recipients no longer receive scheduled or test sends.

### Changed

- **Behavior shift for API integrators:** sends through `POST /api/send` now have `List-Unsubscribe` headers added and (if the body lacks the URL) an unsubscribe footer auto-appended UNLESS the caller passes `transactional: true`. To preserve previous behavior for transactional mail (password resets, OTPs, etc.), set the flag explicitly on every transactional send.
- `POST /api/send` response: `id` is now nullable. When every recipient is suppressed, the response is `{ id: null, status: "suppressed", delivered: [], suppressed: [...] }` with no message dispatched.
- The `sequence_emails.status` enum now includes `suppressed` for steps dropped due to suppression.

### Configuration

- New required env var: `UNSUBSCRIBE_SECRET` — Worker secret used to sign one-click unsubscribe tokens (HMAC). Set in prod via `wrangler secret put UNSUBSCRIBE_SECRET`. Generate with `openssl rand -hex 32`.
- The existing `BASE_URL` var is reused to build absolute unsubscribe URLs — no new `APP_URL` introduced.

## [0.6.0] - 2026-06-02

### Added

- Support optional `Reply-To` header on `POST /api/send` and the reply route.
- Inbound `Reply-To` is now surfaced on the single-email endpoint (`GET /api/emails/:id`).
- Inbox can be deep-linked to a filtered view via `?q=` query parameter; individual messages now have shareable per-message links.
- Admins can revoke invitations from the admin users page.
- Added `/use-saasmail` skill documenting how to call a deployed saasmail instance from Claude.

### Fixed

- Prevented iOS auto-zoom on focused inputs across forms.
- Sequence step delays now accumulate correctly so emails space out as configured instead of all sending at once.
- Wrapped `Reply-To` values in a mimetext `Mailbox` on the Cloudflare sender path so sends with a `replyTo` no longer silently fail.

### Dependencies

- Bumped the tiptap group with 5 updates.
- Bumped the cloudflare dev-dependency group with 4 updates.
- Bumped `resend` from 6.11.0 to 6.12.4.

## [0.5.2] - 2026-05-26

### Dependencies

- Bumped `@tiptap/extension-image`, `@tiptap/extension-placeholder`, `@tiptap/pm`, `@tiptap/react`, and `@tiptap/starter-kit` from 3.23.4 to 3.23.6.
- Bumped `@cloudflare/vite-plugin` from 1.37.1 to 1.38.0.
- Bumped `@cloudflare/vitest-pool-workers` from 0.16.6 to 0.16.9.
- Bumped `@cloudflare/workers-types` from 4.20260518.1 to 4.20260525.1.
- Bumped `wrangler` from 4.92.0 to the latest in the cloudflare group.
- Bumped `tsx` from 4.21.0 to 4.22.3.
- Bumped `@vitest/runner`, `@vitest/snapshot`, and `vitest` from 4.1.6 to 4.1.7.

## [0.5.1] - 2026-05-23

### Added

- TipTap editor images are now resizable via drag handles.

### Fixed

- Quick reply in chat-bubble view now defaults to reply-all, matching the behaviour of the full reply composer.
- Image aspect ratio is preserved in chat-bubble HTML previews.

## [0.5.0] - 2026-05-19

### Added

- Outbound email attachments (≤25 MB, up to 50 files): compose, reply, and quick-reply drawers now include a paperclip button and drag-and-drop target for attaching files. Attachments are persisted to R2 and the `attachments` table; sent attachments are surfaced in thread and conversation detail responses.
- `attachments.kind` column (`'inbound'` / `'sent'`) distinguishes received from sent attachments in the database.
- `POST /api/send` and `POST /api/send/reply/:emailId` now accept `multipart/form-data` with the JSON payload in a `payload` field and files in `files` fields; total upload capped at 25 MB.
- Shared `AttachmentPicker` and `AttachmentChips` UI components reused across compose, reply, and quick-reply.

### Dependencies

- Bumped `@playwright/test` from 1.59.1 to 1.60.0.
- Bumped `@vitest/runner`, `@vitest/snapshot`, and `vitest` from 4.1.5 to 4.1.6.
- Bumped `@better-auth/passkey` and `better-auth` from 1.6.10 to 1.6.11.
- Bumped `@cloudflare/vite-plugin` from 1.36.3 to 1.37.1.
- Bumped `@cloudflare/vitest-pool-workers` from 0.16.3 to 0.16.6.
- Bumped `@cloudflare/workers-types` from 4.20260511.1 to 4.20260518.1.
- Bumped `wrangler` from 4.90.0 to 4.92.0.
- Bumped `@codemirror/view` from 6.42.1 to 6.43.0.
- Bumped the tiptap group (`@tiptap/extension-placeholder`, `@tiptap/pm`, `@tiptap/react`, `@tiptap/starter-kit`) from 3.23.1 to 3.23.4.

## [0.4.3] - 2026-05-13

### Fixed

- HTML preview in chat inbox no longer shows a blurred overlay; content is readable at a glance with a persistent "View original" action, and the redundant "HTML email" tag has been removed (`ChatInboxSection`).
- Removed the fade-out gradient overlay that partially obscured HTML preview content in the chat view.

### Dependencies

- Bumped `kysely` from 0.28.16 to 0.28.17.
- Bumped `better-auth` group with 2 updates.
- Bumped `@codemirror/view` in the codemirror group.
- Bumped the tiptap group with 4 updates.
- Bumped the cloudflare dev-dependency group across 1 directory with 4 updates.

## [0.4.2] - 2026-05-12

### Security

- Closed stored-XSS surface on per-inbox signatures: a new HTMLRewriter-based sanitizer (`worker/src/lib/sanitize-signature.ts`) strips dangerous tags (`script`, `style`, `iframe`, etc.), every `on*` event handler, `style` attributes, and unsafe URL schemes (`javascript:`, `vbscript:`, non-image `data:`). Signatures are sanitized at write time in the PATCH inbox endpoint (with a 20 000-character schema cap) and on the client in `ComposeModal` and `ReplyComposer` as defense-in-depth.
- `inbox-permissions.ts` lowercases addresses at resolution time, closing a latent permission-check bypass for mixed-case `inbox_permissions.email` rows.

### Fixed

- `EmailHtmlModal`: converted a `useMemo` side-effect to `useEffect`, eliminating a "Cannot update a component while rendering" warning under React StrictMode.
- Send and reply routes now cap CC arrays at 50 entries and normalize `fromAddress`, `to`, and every CC email to lowercase at the route boundary, ensuring consistent `computeConversationId` results.
- Inbound CC entries are now lowercased, trimmed, name-truncated, and filtered through a regex email-shape gate before storage; capped at 50 entries per inbound message.
- Non-admin member can no longer fetch a sent email authored from an inbox they do not own via `GET /api/emails/:id` (previously returned 200; now returns 404).
- Removed dead `inboxMode` toggle, unreachable `ThreadInboxSection` branch, and related state from `ConversationDetail` (~130 lines).

### Changed

- Drizzle meta snapshots reconciled for migrations 0021–0024, fixing a `parent snapshot collision` that prevented `drizzle-kit generate` from running; missing `app_settings` table export added to `worker/src/db/index.ts`.

## [0.4.1] - 2026-05-08

### Changed

- Compose modal converted to a right-side drawer matching the Reply composer: Radix Dialog primitives, fixed-right layout, same header/metadata/editor/footer pattern. ⌘/Ctrl+Enter sends; Send disabled until To and body are filled.
- Inbox page chrome trimmed: page title removed, Compose button moved into the toolbar row, bottom gap eliminated.
- Compact density pass: tighter padding and spacing throughout to fit more content on screen at default Mac scale.
- Footer slimmed: tighter vertical padding, smaller pill padding and font sizes, ~30 px shorter overall.

### Fixed

- Inbox card height restored to a hard `h-[calc(100vh-13rem)]` so inner scroll regions function correctly and the footer stays fully in view below the fold.
- LoginPage error message now applies `text-destructive` for correct theme colouring.
- Sign out menu item added to the user dropdown (exposes `logout-button` test ID for E2E).
- User email surfaced as the accessible title on the dropdown trigger.
- WebGL shader disabled in headless/low-capability browsers to prevent CI rendering failures.
- Templates link wired into the navigation bar.
- E2E selector and actionability drift fixed across multiple tests to align with the updated UI chrome.

## [0.4.0] - 2026-05-07

A large UX/visual overhaul plus a new bulk-actions API. Frontend, brand,
and admin tooling all changed; the data model is unchanged.

### Added

- **Brand refresh**: lime + violet palette via Tailwind v4 `@theme` tokens, Inter + Caveat fonts, animated GrainGradient backdrop on auth screens, soft pastel backdrop on the dashboard, mail-glyph favicon, OpenGraph image, comprehensive SEO meta + JSON-LD `SoftwareApplication`.
- **Top-nav layout**: floating dark pill nav with brand wordmark, route tabs, breadcrumbs strip, and a unified `Footer` (light variant for dashboard, dark variant for auth) — replaces the persistent left sidebar.
- **Inbox table view + filter toolbar**: new default view shows people as a sortable table with stats strip (people / unread / multi-inbox / with attachments). Single unified toolbar combines search, inbox dropdown, unread/attachments chips, and a List ↔ Table view toggle.
- **Bulk actions**: select multiple people via per-row checkboxes; floating `SelectionBar` exposes "Mark as read" with optimistic UI. Click an unread badge to mark just that person's emails as read. Per-inbox "Mark all in `<inbox>` as read" button on the active tab in `PersonDetail`.
- **Per-person tabbed inbox view**: when a contact has emailed multiple inboxes, each inbox is its own tab (short label, count, unread badge, mode dot) instead of stacked sections.
- **Drawer pattern for "View original" and "Reply"**: right-side animated slide-in (320 ms eased) with rich detail, From/To/ID/Time metadata, attachments with sizes, Rendered/Plain text toggle, copy-text. Reply drawer renders the email being replied to plus the surrounding thread alongside the editor (collapsible history).
- **Chat redesign**: sticky reply input always visible, day separators (Today / Yesterday / weekday), top + bottom fade affordances, "Jump to latest" / "New messages" pill when scrolled away from bottom, larger bubbles with shadow + ring.
- **Mobile-first overhaul**: floating compose FAB, full-screen drawers under `sm`, edge-to-edge inbox card on mobile, person tap opens full-screen, scroll-snap on inbox tabs, bottom-anchored selection bar with safe-area padding, larger touch targets (min 44 px), `text-base` on toolbar inputs to prevent iOS zoom.
- **Capability-aware animation gating**: new `useReducedAnimations()` hook detects `prefers-reduced-motion`, `navigator.connection.saveData`, slow connections, low device memory (< 4 GB), low core count (< 4) and renders a static CSS gradient fallback instead of the WebGL shader. Global CSS `@media (prefers-reduced-motion: reduce)` zero-duration overrides for animations and transitions.
- **Reusable page chrome**: `PageHeader` and `PageContainer` components applied to ApiKeys, Templates, Sequences, AdminUsers, Settings, and Inboxes — consistent title / subtitle / action layout, capped at `max-w-[1600px]` to better use desktop real estate.
- **Inboxes admin redesign**: real `<table>` with bulk select header checkbox, bulk Thread/Chat/Delete actions in a contextual bar, inline display-name editing, per-row mode toggle, and a popover-based member assignment cell.
- **Public legal pages**: `/terms` and `/privacy` rendered through a new `LegalLayout` (light readable doc style) with content appropriate for self-hosted Apache 2.0 software (operator-as-data-controller framing).
- **API**: `POST /api/people/mark-read` bulk endpoint (with optional `recipient` scope); `GET /api/people/grouped` accepts `recipient` / `unread` / `hasAttachment` filters and returns a new `recipients: string[]` field.
- **Demo seed generator**: `seeds/generate-demo.ts` (run via `npx tsx`) produces a 100-person / ~700-email dataset across 6 inboxes for stress-testing UI behaviour. The committed `seeds/demo.sql` is unchanged — use the generator to overwrite locally.

### Changed

- **Default inbox view** is now `Table` (was `List`).
- **Default `displayMode`** for inboxes is now `chat` (was `thread`). Existing rows keep their explicit setting; only the fallback for rows without a `sender_identities` entry flipped. Tests updated accordingly.
- **`PersonList` is now controlled** — data fetching for the people list lives in `InboxPage` so both Table and List views see the same paginated data. Previously the fetch was inside `PersonList`, which made the Table view show empty state.
- **`InboxToolbar`** consolidates what used to be three separate components (search input in the sidebar header, filter bar above the inbox card, view toggle on its own row) into a single bordered bar.
- **Auth pages** (`Login`, `Onboarding`, `InviteAccept`, `SetupPasskey`) restyled with the glass-card pattern on the animated dark backdrop. Login flow simplified to `Continue with passkey` (primary) and `Continue with email` (secondary fallback).
- **Footer** is a single-row layout (Privacy/Terms pills · copyright · sponsor pill), with a `variant="dark"` mode for auth pages so it stays legible against the dark backdrop.
- **`PeopleTable` "Inboxes" column** shows the actual inbox names as chips (first 3 + overflow `+N`), not just a count.

### Fixed

- Table view scroll: nested flex containers need `min-h-0 + overflow-hidden` on the immediate parent to constrain inner scroll regions; wrapper around `PeopleTable` updated.
- Footer was painted over by the fixed `dashboard-backdrop-mask` overlay; mask gradient now fades earlier and `Footer` is wrapped in `relative z-10`.
- Right-side drawers now slide in via pure-CSS keyframes (`drawer-slide-in / drawer-slide-out`) rather than relying on tailwindcss-animate's specific class names.

### Dependencies

- Added `@paper-design/shaders-react` for the auth-screen GrainGradient. `vite.config.ts` adds `resolve.dedupe: ["react","react-dom"]` and `optimizeDeps.include` so the lazy-loaded shader doesn't end up with a duplicate React copy.

## [0.3.3] - 2026-05-05

### Fixed

- Person-list search bar on iOS Safari: inputs with `font-size` below 16 px triggered automatic viewport zoom on focus. The search bar now uses 16 px text and a taller, more tappable input on mobile, reverting to the compact desktop size at the `sm` breakpoint.

### Dependencies

- Bumped the tiptap group (`@tiptap/extension-placeholder`, `@tiptap/pm`, `@tiptap/react`, `@tiptap/starter-kit`) from 3.22.4 to 3.22.5.
- Bumped `react` and `react-dom` from 18.3.1 to 19.2.5; bumped `@types/react` from 18.3.20 to 19.2.14.
- Bumped `@vitejs/plugin-react-swc` from 3.11.0 to 4.3.0.

## [0.3.2] - 2026-05-02

### Dependencies

- Bumped `better-auth` and `@better-auth/passkey` from 1.6.7 to 1.6.9.
- Bumped Cloudflare dev group: `@cloudflare/vite-plugin` 1.33.1 → 1.33.2, `@cloudflare/vitest-pool-workers` 0.14.9 → 0.15.0, `@cloudflare/workers-types` 4.20260423.1 → 4.20260426.1, `wrangler` 4.84.1 → 4.85.0.
- Bumped `@asteasolutions/zod-to-openapi` from 7.3.0 to 8.5.0.
- Bumped `@hono/swagger-ui` from 0.5.3 to 0.6.1.
- Bumped `actions/cache` from 4 to 5.
- Bumped `actions/checkout` from 4 to 6.

## [0.3.1] - 2026-04-30

### Dependencies

- Bumped `better-auth` and `@better-auth/passkey` from 1.6.7 to 1.6.9.
- Bumped Cloudflare dev group: `@cloudflare/vite-plugin` 1.33.1 → 1.33.2, `@cloudflare/vitest-pool-workers` 0.14.9 → 0.15.0, `@cloudflare/workers-types` 4.20260423.1 → 4.20260426.1, `wrangler` 4.84.1 → 4.85.0.
- Bumped `@asteasolutions/zod-to-openapi` from 7.3.0 to 8.5.0.
- Bumped `@hono/swagger-ui` from 0.5.3 to 0.6.1.
- Bumped `actions/cache` from 4 to 5.
- Bumped `actions/checkout` from 4 to 6.

## [0.3.0] - 2026-04-29

### Added

- Full-text email search via FTS5: the search box now surfaces people whose emails match the query by subject or body text, not just by name or email address. An `emails_fts` FTS5 virtual table is created with INSERT/UPDATE/DELETE triggers to keep the index in sync; existing emails are backfilled on migration. For members, FTS results are scoped to their permitted inboxes to prevent cross-inbox content leakage. The search box placeholder is updated to "Search…" and a clear (×) button appears when text is entered.

## [0.2.2] - 2026-04-26

### Fixed

- Clicking a Web Push notification now deep-links directly to the person's conversation instead of landing on the generic inbox view. Two bugs were fixed: `InboxPage` now reads `personId` from URL params and falls back to `fetchPerson(id)` when the contact isn't already in the loaded list; the service worker now `postMessage`s the target URL to any open same-origin tab (falling back to `openWindow`), and `App.tsx` adds a `/inbox/:inbox/:personId` route with a `NotificationClickListener` that calls `navigate(url)` on receipt.

## [0.2.1] - 2026-04-25

### Fixed

- Web push notifications now successfully decrypt in Chrome and other browsers: `deriveAes128GcmKeys` was appending a redundant `0x01` counter byte to the HKDF info before calling `hkdfExpand`, but `hkdfExpand` (RFC 5869) already appends its own counter byte for the first output block. The double-`0x01` caused "AES-GCM decryption failed" in `chrome://gcm-internals` while FCM silently accepted the malformed ciphertext. A known-answer test against the RFC 8291 §5 vector has been added to catch future regressions.

### Dependencies

- Bumped `postcss` from 8.5.9 to 8.5.10 (dev dependency).

## [0.2.0] - 2026-04-24

### Added

- Browser push notifications: users can now receive push alerts for new emails without the tab being open, powered by the Web Push Protocol (VAPID).
- `push_subscriptions` table stores per-user browser subscriptions.
- `GET /api/notifications/config` returns the server's VAPID public key so the frontend can subscribe.
- `POST/DELETE /api/notifications/subscriptions` for managing push subscriptions.
- `/deliver` endpoint on `NotificationsHub` Durable Object fans out new-email events to active WebSocket connections and falls back to Web Push when no WebSocket is present.
- Service worker (`sw.js`) that handles incoming push events and displays system notifications.
- Push orchestration library in the frontend (`usePush`) that manages subscription lifecycle, permission requests, and server sync.
- Contextual opt-in banner shown in the inbox when push permission has not yet been granted.
- Notifications settings page where users can subscribe or unsubscribe from push alerts.
- "Settings" entry added to the user dropdown in the sidebar for quick access to the new page.
- `vapid:generate` script (`scripts/generate-vapid.ts`) to generate a VAPID keypair for new deployments.
- VAPID configuration step added to the onboarding and update skills.
- `VAPID_SUBJECT` added to `wrangler.jsonc.example` and regenerated `worker-configuration.d.ts`.
- E2E smoke test covering the notifications settings page.
- Admin delete-person action: admins can delete a person and all associated emails from the person list via a new kebab menu, with a confirmation dialog and `DELETE /api/people/:id` endpoint.

### Fixed

- Web push is now always attempted when a new email is delivered; the previous logic skipped push if any WebSocket was open, even for other users.
- Push subscription UI in settings now surfaces errors, shows a loading state, and prevents double-clicks while a request is in-flight.

### Changed

- `NotificationsHub` Durable Object now captures `env` in its constructor so the `/deliver` handler can access bindings without passing them per-call.
- `/deliver` path on `NotificationsHub` now logs missing VAPID config, empty subscription lists, non-2xx push responses, and thrown `sendPush` errors instead of silently swallowing them, and warns if `VAPID_SUBJECT` is not a valid `mailto:`/`https:` URL.

### Dependencies

- Bumped `actions/setup-node` from 4 to 6.
- Bumped `github/codeql-action` from 3 to 4.
- Bumped `actions/upload-artifact` from 4 to 7.
- Bumped `@codemirror/view` (codemirror group).
- Bumped the tiptap group (4 packages).

## [0.1.2] - 2026-04-23

### Added

- Real-time inbox updates via Durable Object WebSockets: the inbox, person list, and open conversation now refetch automatically when new mail arrives, without any manual refresh.
- `NotificationsHub` Durable Object maintains hibernatable, per-user WebSocket connections keyed by user ID so only the correct user's connections are notified.
- `/api/notifications/stream` WebSocket upgrade endpoint; session and inbox permissions are validated in the main worker before the connection is forwarded to the DO.
- `useRealtimeUpdates` React hook that opens a WebSocket, reconnects on close, and fires a callback on `email_received` events.
- `wrangler.jsonc.example` now documents the DO binding and the required v1 migration for fresh deployers.

### Changed

- Emails are now marked read only when the user explicitly clicks the mark-read control. Auto-marking on conversation open has been removed because it conflicted with the upstream `onEmailRead` callback contract and broke the unread-count-sync test.

### Security

- WebSocket upgrade endpoint validates the `Origin` header against `TRUSTED_ORIGINS` to block Cross-Site WebSocket Hijacking (CSWSH).

## [0.1.1] - 2026-04-23

### Added

- Issue and pull-request templates, Code of Conduct, Dependabot config, CodeQL scanning, and `.editorconfig` for open-source community hygiene.
- Type-check step added to the CI test workflow.
- CI, license, and Cloudflare badges added to the README.

### Fixed

- Cloudflare Email Sending binding now works with custom headers (Message-ID, In-Reply-To): the sender rewrites outbound messages as raw MIME via `mimetext` instead of the object-form builder, which rejects non-whitelisted headers.
- Sidebar unread and total counts now update immediately when an email is read or deleted, instead of remaining stale until the next refetch.

## [0.1.0] - 2026-04-21

### Added

- Reply action is now available on sent messages, allowing you to continue outbound conversations from the person detail view.
- `/reply/{emailId}` endpoint accepts sent-email IDs in addition to received-email IDs.
- `message_id` column on `sent_emails` table; a standards-compliant Message-ID header is generated and persisted on every send, reply, and sequence delivery.
- `generateMessageId` helper in the worker for consistent Message-ID generation.
- Saasmail logo adopted as the default app branding; `APP_NAME` and `APP_LOGO_LETTER` environment variables removed.
- Email links inside message bodies open in a new tab.

### Changed

- Compose editor simplified to plain rich-text format with an enlarged modal.

### Fixed

- Reply endpoint now rejects sent-email IDs belonging to inboxes the caller does not own.
- Person detail header displays the contact's email address inline beside their name.
- Compose editor padding restored after accidental removal.
- Email attachments are now handled correctly end-to-end.

## [0.0.1] - 2026-04-18

### Added

- Initial release of saasmail — self-hosted email server on Cloudflare Workers.
- One unified timeline per customer, collapsing marketing, notifications, and support emails into a single per-person view.
- Multi-inbox support with per-inbox display names and team member permissions.
- Per-inbox display mode: render as **Thread** (traditional email threading) or **Chat** (bubble-style conversation).
- Inbound email via Cloudflare Email Workers.
- Outbound email via Cloudflare Email Sending (`EMAIL` binding) or Resend (`RESEND_API_KEY`).
- Admin UI to create and configure inboxes.
- Authentication via better-auth, including passkey support.
- Drizzle ORM schema and migrations backed by Cloudflare D1.
- Hono + Zod OpenAPI backend with Swagger UI.
- React + Tailwind frontend with TipTap rich-text composer and CodeMirror HTML editor.
- Person detail view with `ChatInboxSection` (bubble layout, pagination, plain-text quick reply) and `ThreadInboxSection`.
- Stats endpoint with per-inbox and per-person aggregates.
- Demo deploy mode (`deploy:demo`) for DB-only demo instances.
- Project scaffolding: Vite build, Vitest tests, Prettier, Husky + lint-staged, TypeScript strict mode.

[Unreleased]: https://github.com/choyiny/saasmail/compare/v0.10.0...HEAD
[0.10.0]: https://github.com/choyiny/saasmail/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/choyiny/saasmail/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/choyiny/saasmail/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/choyiny/saasmail/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/choyiny/saasmail/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/choyiny/saasmail/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/choyiny/saasmail/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/choyiny/saasmail/compare/v0.4.3...v0.5.0
[0.4.3]: https://github.com/choyiny/saasmail/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/choyiny/saasmail/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/choyiny/saasmail/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/choyiny/saasmail/compare/v0.3.3...v0.4.0
[0.3.3]: https://github.com/choyiny/saasmail/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/choyiny/saasmail/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/choyiny/saasmail/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/choyiny/saasmail/compare/v0.2.2...v0.3.0
[0.2.2]: https://github.com/choyiny/saasmail/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/choyiny/saasmail/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/choyiny/saasmail/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/choyiny/saasmail/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/choyiny/saasmail/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/choyiny/saasmail/compare/v0.0.1...v0.1.0
[0.0.1]: https://github.com/choyiny/saasmail/releases/tag/v0.0.1
