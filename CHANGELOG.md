# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-21

### Upgrading: the project is now Postyard

- This fork of saasmail is now called **Postyard**. An instance that never set a brand name shows "Postyard" instead of "saasmail" after deploying (the top-nav wordmark, the login screen, invitation emails and the MCP server name); set `brand_name` in Settings to keep another name.
- The npm package and the CLI are `postyard` (`npx postyard install`, `npx postyard@latest upgrade`, `yarn postyard` in a clone). Existing installs, webhooks, sessions and backups keep working; see [Renamed from saasmail](docs/updating.md#renamed-from-saasmail) for what changed and what still answers to the old names.

### Upgrading to the mailbox/agent/JMAP release

- Public subscribe forms are removed (see Removed). Apply migrations `0090` and `0091` with `yarn db:migrate:prod` **before** deploying the new Worker, and deploy it straight after: the old Worker fails on the new `list_members` table and the new Worker fails on the old one. `0090` deletes members still waiting for a double opt-in confirmation.
- Apply D1 migrations `0037` through `0070` with `yarn db:migrate:prod` **before** deploying the new Worker. Every outbound send writes the `outbox_emails.bookkeeping_owner` column added in `0053`, so a Worker deployed ahead of that migration fails every send: compose, reply, sequences, campaigns and auto-replies. Migrations `0054` through `0060` add the JMAP upload, draft, message-content and submission tables and their change-log triggers; the JMAP routes fail without them in the same way.
- Diff your gitignored `wrangler.jsonc` against `wrangler.jsonc.example` and add the `AI` binding, the `MAIL_AGENT` Durable Object binding for `MailAgent`, and the `v2` Durable Object migration that creates `MailAgent`.
- Review the optional `AGENT_APPROVAL_SECRET` and `DB_LOG_QUERIES` variables. Enabling the `AI` binding enables paid Workers AI fallback usage when no Anthropic or OpenAI API key is configured.

### Added

- **Plus addresses per inbox.** An admin can turn on **Accept plus addresses** for a Cloudflare-routed inbox on the Inboxes page (or `plusAddresses: true` on `PATCH /api/admin/inboxes/{email}`; off by default), so mail to `support+orders@` lands in `support@` with `orders` kept as its detail and goes through the inbox's normal processing (spam, rules, notifications, webhook, forward, suggested reply); refusing unknown recipients does not refuse it. An inbox with the exact address, or an address with members, still wins. A Gmail- or Outlook-mapped inbox answers `400`, and mapping an inbox turns it off. `GET /api/admin/inboxes` lists `plusAddresses`. Turn on Email Routing → Settings → Subaddressing in Cloudflare for plus addresses to arrive. Migration `0096` adds one defaulted column: apply it with `yarn db:migrate:prod` before deploying. See [Plus addresses](docs/inboxes.md#plus-addresses).

- **Test inboxes and a wait-for-mail endpoint.** An admin can turn an empty, Cloudflare-routed inbox into a test inbox (**Test inbox** on the Inboxes page, or `purpose: "test"` on `PATCH /api/admin/inboxes/{email}`), so an end-to-end test can read the mail an app sends. Mail to `e2e+run1@` lands in the test inbox `e2e@` with `run1` kept as its detail (an exact inbox, or an address with members, still wins; normal inboxes keep plus addresses separate). Test mail is stored and nothing else happens: no spam score, rules, suggested reply, wake, notification, webhook, forward or sequence cancellation. It is deleted after the inbox's retention (3 days by default, 1–30) by the hourly pass. Turning it on for an inbox that holds mail answers `409`, and for a Gmail- or Outlook-mapped inbox `400`. `GET /api/test-mail/wait` (session or `sk_` key) waits up to 30 seconds for the first matching message to a test inbox, by `detail`, `since`, `subject` and `from`, and returns it with the `links` and numeric `codes` found in it, or `204`; any other inbox is `403`. The MCP tool `wait_for_test_mail` does the same with the `email:read` scope. Use a member key granted only the test inbox in CI. Turn on Email Routing → Settings → Subaddressing in Cloudflare for plus addresses to arrive. Migration `0095` adds three nullable or defaulted columns: apply it with `yarn db:migrate:prod` before deploying. See [Test mail](docs/test-mail.md) and [Test inboxes](docs/inboxes.md#test-inboxes).

- **Delivery webhooks.** The webhook can now also send events about mail sent from saasmail: `message.sent` when the provider accepts a message, `message.bounced`, `message.complained` and `message.failed`. Each is opt-in with a checkbox on the API keys page (a saved config keeps sending `message.received` only) and carries the send's `id` as `message.id`, the addresses and the subject, never the body. They get up to 4 attempts over about 36 minutes, carry an `X-SaaSMail-Delivery` header for dedupe and are delivered at least once; `message.received` keeps its single attempt. After 20 failed deliveries in a row the delivery events pause, with a banner and a Re-enable button. The page lists the last 20 deliveries, and the test button sends any event. Apply migration `0094` with `yarn db:migrate:prod` before deploying. See [Webhooks](docs/webhooks.md#delivery-events).

- **Prompt-injection check for inbound mail.** Before a model reads a received message on its own, a small classifier call checks it for instructions aimed at an AI, once: the answer is stored on the message and every AI feature reuses it. AI filing neither files nor archives a flagged message and records `mail.injection_flagged` in the audit log; suggested replies (which already screened each message) now reuse the stored answer, leave flagged earlier messages out of the drafting history, and skip at once on a request the provider will never accept instead of retrying it. The agent's `read_message` checks the mail it reads and returns `injectionVerdict` (`unchecked` with a note when the check fails, the mail still returned), and the agent is told to warn you about a flagged message rather than act on it. A flagged received message shows a **Possible prompt injection** chip in the reading pane and on the conversation's message cards in every layout. The message reads, MCP and WebMCP tools return the stored `injectionVerdict` and never run the check. Nothing is hidden or moved: it is not a spam filter. The check runs on the agent's provider; the optional `GUARD_MODEL` variable picks a small model for it (falling back to `TRIAGE_MODEL`, then `AGENT_MODEL`). Admins can turn it off for filing and the agent in **Settings** (`injectionGuard` on `PATCH /api/admin/settings`); it is on after deploy, so inboxes with an AI-filing rule make one more model call per received message. Migration `0093` adds two nullable columns to `emails`: apply it with `yarn db:migrate:prod` before deploying. See [Prompt safety](docs/agent.md#the-prompt-injection-check).

- **Bounces and complaints from Cloudflare Email Sending.** saasmail now records what Cloudflare reports after it accepted a message: a bounce, a spam complaint, a rejection or a failure. A hard bounce suppresses the address (reason `hard_bounce`), unsubscribes it from every newsletter list and refuses even transactional mail to it: a transactional compose and every reply (HTTP, MCP, and replies from Gmail- or Outlook-mapped inboxes) answer `422` with code `RECIPIENT_HARD_BOUNCED` and the `addresses`, JMAP submissions `invalidRecipients`, and a delayed JMAP send or outbox retry to it fails without sending. A spam complaint suppresses the address (`complaint`) and unsubscribes it from every list but still lets transactional mail through; a third soft bounce in 30 days suppresses it (`soft_bounce`); a rejection by Cloudflare's own list suppresses it (`provider`). The sent message shows "Bounced", "Marked as spam", "Rejected" or "Not delivered" with the SMTP details in every layout, the campaign page counts bounces and complaints, list members show why they left, and the contact export and erase cover the events. Removing an address in saasmail does not remove it from Cloudflare's own suppression list. Events arrive on the existing queue (no new queue, binding or cron): after deploying, subscribe the queue to each sending domain's `message.bounced`, `message.complained`, `message.failed` and `message.rejected` events; `yarn doctor` warns when a domain has none. An unsubscribe link's Re-subscribe now removes only the `unsubscribe` suppression it made (`410` when a bounce, complaint, provider or admin suppression remains) and never restores a membership a bounce or complaint removed. Migration `0092` adds `delivery_events` and `delivery_message_ids`: apply it with `yarn db:migrate:prod` **before** deploying, since the message, conversation and campaign reads query it; it only adds tables. Other providers report nothing yet. See [Suppressions](docs/suppressions.md#bounces-and-complaints) and [Email providers](docs/email-providers.md#bounces-and-complaints).

- **Doctor check and build stamp.** `yarn build` stamps the Worker with its version, commit, build time, uncommitted changes and migration list; the web app never carries it, and `GET /api/health` and `/.well-known/saasmail` are unchanged. The admin-only `GET /api/admin/doctor` returns the stamp and runtime checks: migrations not applied, missing secrets (as booleans, never values), dev flags on a public address, missing bindings, the outbound provider, the hourly cron, stuck outbox rows, backups and inbound mail. **Settings → System** shows the build and runs the checks. `yarn doctor --config <wrangler file> --url <base url>` (with `SAASMAIL_ADMIN_KEY`, and optionally `CLOUDFLARE_API_TOKEN` for the Email Routing and Email Sending checks) adds the pending migrations and secret names from Wrangler, compares the deployed commit with `HEAD` and `origin/main`, and exits 1 on a failure (`--strict`: on a warning too). No migration; the cron now writes `app_settings.last_cron_at` once per tick, so the cron check fails for up to an hour after the first deploy. See [Doctor](docs/doctor.md).

- **Upstream catch-up, part 5.** Star, pin, archive, snooze and Trash are back in the grouped inbox, in all three layouts, with the Starred, Snoozed, Archive and Trash folders (Flagged and Deleted Items in the Outlook layout), swipes and shortcuts. They use the same per-message state as the [mailbox at `/mail`](docs/mailbox-state.md#rows-in-the-inbox-list), JMAP and the MCP tools, so one archive shows everywhere; upstream's `mail_item_states` table is not used. Star and pin are personal; archive, snooze and Trash are shared by everyone who can see the inbox, and new mail brings an archived or trashed conversation back. Undo puts back exactly the messages the action changed. **Delete forever** and **Empty Trash** (admins only) stay upstream's: they delete the person and all their mail for everyone, and group conversations can only be restored. The inbox list's unread count follows each user's own read state. `PATCH /api/mail-state` (at most 5,000 messages per request; a failure part-way answers `500` with `partial: true`); `GET /api/people/grouped` takes every folder again. Migration `0089` adds `user_row_pins`; apply it with `yarn db:migrate:prod` before deploying, it only adds a table. Tell your team: archiving or trashing in the inbox list now moves the conversation for everyone in that inbox.

- **Upstream catch-up, part 4.** Merges upstream saasmail up to `8caf8fe2` (v2.0.0): better-auth 1.7.10 with its OAuth and passkey plugins (#326) and the dependency bumps (zod, dompurify, `@codemirror/view`, body-parser, fast-uri, ip-address; `@modelcontextprotocol/sdk` stays at the fork's exact `1.30.0`). The fork now matches upstream v2.0.0. Upstream's migration `0051` arrives as `0088_upstream_better_auth_1_7` (see [Updating](docs/updating.md#upstream-migrations)); apply it with `yarn db:migrate:prod` **before** deploying, since the new code fails every OAuth call against the old schema; it only adds columns, tables and indexes. MCP clients connected before the upgrade stay connected: their access and refresh tokens keep working. Re-presenting a refresh token that was already rotated ends the client's grant ([MCP server](docs/mcp.md#connecting-a-client)). Backups leave out `oauth_client_assertions`.

- **Upstream catch-up, part 3.** Merges upstream saasmail up to `d3376611` (#347, #348): the new look. The default layout gets upstream's navigation rail and top band, colour themes and density, and every user can switch to a **Gmail-style** or **Outlook-style** layout under **Settings → Appearance** (or try one in a tab with `?ui=gmail` / `?ui=outlook`), saved to the account with their other layout settings ([Appearance](docs/appearance.md)). The fork's pages are in every layout's navigation: Mail (`/mail`), Lists, Campaigns, Subscribe forms, and for admins Automations, Audit log and Contact data; the mail agent has a button in each layout's header and keeps ⌘J / Ctrl+J, and the sending-paused banner shows above every layout. **Undo Send** holds every web send (new mail, reply, chat quick reply) for the delay chosen under **Settings → Sending** (5 seconds by default, Off to send at once): Undo comes before any request, closing the composer meanwhile still sends the message once, and a retry after a failed send reuses the same idempotency key, in every layout's composers (a Gmail-layout forward keys each recipient, so its retry skips those already reached). Replies from the Gmail and Outlook layouts go to the sender they show, not to a Reply-To address. Star, pin, archive, snooze and Trash in the grouped inbox arrive in a later release: their buttons, menus, swipes, shortcuts and folders are hidden in all three layouts, and `GET /api/people/grouped` takes `folder=all`, `inbox` or `sent` only; the [mailbox at `/mail`](docs/mailbox-state.md#conventional-mailbox-ui) keeps its own star, archive, snooze and Trash. Upstream's migrations `0048`–`0050` arrive as `0087_upstream_user_preferences` (`user_preferences` and `category_overrides`; upstream's `mail_item_states` is not created, see [Updating](docs/updating.md#upstream-migrations)); apply it with `yarn db:migrate:prod` before deploying, it only adds tables. `npx saasmail adopt` and `status --from` are removed upstream (#348).

- **Upstream catch-up, part 2.** Merges upstream saasmail up to `d27cff1c` (#341): the Gmail sync, Sent-folder mirror and one-year import, Gmail replies (#295), the Outlook integration (#324), inline images as `cid:` parts (#341), push previews (#318), the installer and `/.well-known/saasmail` (#327). Gmail and Outlook stay off until an admin sets up Google or Microsoft and `TOKEN_ENCRYPTION_KEY` is set ([Gmail integration](docs/gmail.md), [Outlook integration](docs/outlook.md)). Synced mail is stored like any inbound or imported message: live mail runs the rules, spam filter, push, webhook and forward; the one-year import runs none of them. Only replies from a mapped inbox leave through Gmail or Outlook, under the daily caps and `Idempotency-Key`; they are never held: while sending is paused such a reply is refused (`409`, `MAILBOX_SEND_NOT_HELD`), and when the mailbox may have sent it a retry with the same key replays the `502` instead of sending again. New mail, templates, sequences, campaigns and the outbox keep the configured provider, and a reply from a mapped inbox whose mailbox cannot produce a token is refused (`502`) rather than rerouted. The cron stays hourly, so mailbox mail takes up to an hour to appear. Upstream's migrations `0036`–`0047` arrive as `0086_upstream_gmail_outlook` (see [Updating](docs/updating.md#upstream-migrations)); apply it with `yarn db:migrate:prod` before deploying, it only adds columns, tables and indexes. Backups leave out the Outlook tokens and the installer's state.

- **Upstream catch-up, part 1.** Merges upstream saasmail up to `db9031cf` (#293): the dependency bumps (dompurify 3.4.16; `@modelcontextprotocol/sdk` stays at the fork's exact `1.30.0`), the Gmail credential layer (#292) and the source-agnostic inbound entry point (#293). Gmail is present but off: with no `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` or `TOKEN_ENCRYPTION_KEY`, `GET /api/admin/gmail/connect` answers `503` and nothing reads mail from Gmail yet ([Gmail integration](docs/gmail.md)). Live inbound mail behaves as before: the handler now parses the message and passes it to `ingestParsedEmail`, which runs the same pipeline and reports whether the message was stored, a duplicate, blocked or rejected. Upstream's `gmail_accounts` table arrives as migration `0085_upstream_gmail_accounts` (upstream's own `0035` file is not used, see [Updating](docs/updating.md#upstream-migrations)), and database backups leave it out, because its tokens are encrypted with this instance's key. Apply `0085` with `yarn db:migrate:prod` before deploying; it only adds a table.

- **Threads like a mail client, per inbox.** Each inbox has a new **Conversations** setting on the Inboxes page: **By customer** (the default, as before: all mail with a person is one conversation) or **By thread**, where replies form threads by their `In-Reply-To` and `References` headers, as in a mail client, with no subject matching. In an inbox grouped by thread, snooze and assignment (also from rules) apply to the thread rather than the customer, and JMAP clients see ordinary threads; the customer view and the person timeline don't change. Changing the setting asks for confirmation, regroups the inbox's mail in the background on the queue (the control shows the progress and offers Retry if it stops), clears the inbox's snoozes and assignments, and is recorded in the audit log. An import into an inbox grouped by thread ends by joining replies imported before the messages they answer. Over the API: `PATCH /api/admin/inboxes/{email}` takes `threadingMode` (`409` while a regrouping runs) and `GET /api/admin/inboxes` lists it with the last regrouping. New columns `emails.thread_key`, `sent_emails.thread_key` and `sender_identities.threading_mode` (migration 0084): apply it before deploying. See [Conversations](docs/inboxes.md#conversations-by-customer-or-by-thread).

- **Scheduled backups to R2 and a restore script.** Admins can turn on a daily backup of the whole database at **Settings → Data → Backups** (off by default), choose its hour (UTC) and how many days backups are kept (14 by default), and **Back up now**. A backup is one gzip-compressed NDJSON file per table plus a manifest (rows, columns, primary keys, the SHA-256 of each part, the last migration) in the `BACKUPS` bucket when one is bound, else the attachments bucket under `backups/`; sessions, tokens, OAuth signing keys and short-lived counters are left out, and R2 objects are not copied (copy the bucket to move accounts). With `BACKUP_ENCRYPTION_KEY` (64 hex characters) every file is AES-256-GCM encrypted. Backups run in resumable steps on the queue, so a large database never nears a Worker's limits; a failed one is retried, then marked failed with its files deleted; old backups are pruned hourly. `node scripts/restore-backup.mjs --from <dir> --database <name>` checks every file's hashes and the target's migrations, prints the plan, and loads the backup (every table emptied and reloaded in foreign-key order, values over D1's statement limit appended in pieces); `--tables` writes chosen tables' rows over the current ones without deleting anything, `--dry-run` only writes the SQL, `--local`/`--persist-to` rehearse it locally. `GET /api/admin/backups`, `PATCH /api/admin/backups/settings`, `POST /api/admin/backups/run`, `GET /api/admin/backups/{id}/manifest`; the audit log records `backup.started`, `backup.completed` and `backup.failed`. Migration 0083 adds `backup_runs`. See [docs/data.md](docs/data.md#backups).

- **Import mail from mbox and .eml.** Admins can bring old mail into an inbox at **Settings → Data → Import mail**: an mbox file (Gmail Takeout, Thunderbird, Apple Mail, Fastmail) or a single `.eml`, up to 5 GB, uploaded from the browser in 32 MiB parts and imported in the background in slices on the queue. By default only mail to or from the inbox is taken (mail from it becomes Sent, mail to it received, the rest skipped and counted); "Everything as received" takes every message not from the inbox. Imported mail is stored by the same code as live mail (the inbound handler's storage is now `lib/inbound/store-received.ts`), but as history: read, counted only in the sender's total, and with no rules, notifications, webhooks, forwards or spam-filter training. Gmail's `X-Gmail-Labels` and saasmail's own `X-Saasmail-Labels` become Junk, Trash, archived, starred and custom folders (created once, optional). A message already in the inbox is skipped, by Message-ID or, without one, a hash of its bytes, so the same file imports once. Labels are read only from the block the exporter writes above a message's own headers, so a message cannot file itself; Gmail drafts are skipped. Attachments follow live mail's limits, messages over 32 MB are skipped, a message that keeps failing is skipped so the rest of the file still imports, and bodies are cut to 250,000 characters in D1 with the whole message kept in R2; skips and drops are noted (first 50). Only an existing inbox can be imported into. Progress, counts and notes show in the list, with a done notice; the uploaded file is deleted a day after. `POST /api/admin/imports`, `PUT /api/admin/imports/{id}/parts/{n}`, `POST /api/admin/imports/{id}/complete`, `GET`, `DELETE`; the audit log records `import.started` and `import.completed`. Migration 0082 adds `emails.import_job_id` and `sent_emails.import_job_id`. See [docs/data.md](docs/data.md#import-mail).

- **Export a mailbox as mbox; download any message as .eml.** **Settings → Data → Export mailbox** (and an Export button on each row of the Inboxes page for admins) writes an inbox you can read to one mbox file (`mboxrd`), the format Thunderbird, Apple Mail and Gmail import: received and sent mail, oldest first, every folder, with an optional date range; Trash and campaign sends only when asked. Messages are written exactly as received or sent when saasmail kept the original, and otherwise rebuilt from the stored headers, bodies and attachments and marked `X-Saasmail-Reconstructed: yes`. Folder, starred and seen state, the person and the conversation go in `X-Saasmail-*` headers that other programs ignore. The export runs in the background in slices on the queue, streamed into one R2 multipart upload, a retried slice never writes a message twice, and the hourly cron queues again an export that stopped moving; when it is done the requester gets an in-app notice and a push notification, and the file can be downloaded for 7 days, then the hourly cron deletes it. One export per inbox runs at a time; only the requester (while they can still read the inbox) and admins can see or download it. `POST /api/exports`, `GET /api/exports`, `GET /api/exports/{id}`, `GET /api/exports/{id}/download`, `DELETE /api/exports/{id}`; the audit log records `export.started`, `export.completed` and `export.downloaded`. **Download (.eml)** in the reading pane (and **.eml** in a customer's timeline) saves one message, also as `GET /api/messages/{received|sent}/{id}/raw.eml`. Migration 0081 adds `async_jobs.params` and `async_jobs.requested_by`. See [docs/data.md](docs/data.md).

- **A spam filter that learns from your junk marks.** Each inbox can turn on a learning spam filter (**Learn from junk marks** on the Inboxes page): a naive-Bayes model per inbox that people train by marking mail as junk, taking it out of Junk, or replying to a message nobody labelled yet; rules, the spam threshold, the agent, auto-replies and imports never train it, and a message counts once. Once it has seen 20 junk and 20 not-junk messages it scores new mail (`spamProbability`, 0–1, shown in the reading pane), and a new rule condition, `spam_probability`, acts on the score; **Create the junk rule** prefills `spam_probability ≥ 0.9 → mark as spam` for the inbox. Admins can reset what it learned. Scoring reads at most 150 tokens per message in one query; each inbox keeps at most 100,000 tokens, pruned hourly. Migration 0080 adds `spam_models`, `spam_tokens`, `spam_training` and `emails.spam_probability`. See [docs/inboxes.md](docs/inboxes.md#learning-spam-filter).

- **AI filing into folders.** A custom folder can now have a colour and a description of what belongs in it ("What belongs here?", in the folder's settings in Mail), and a new rule action, **Let the AI file into folders** (`ai_file`, optionally archiving what it files), lets a model file incoming mail into the inbox's described folders. Filing runs in the background a few seconds after the message arrives and open mail lists refresh when it lands; the model sees the message as quoted data and can only pick folders from the list (at most five), so a hostile message can at worst land in the wrong folder (or skip the inbox, with the archive option); mail in Junk or Trash is never filed. **File with AI** in Mail does the same for selected messages (at most 50 per request and 20 requests an hour per person, `POST /api/messages/ai-file`). Changing a folder's description is recorded in the audit log (`folder.updated`). Message rows show chips for the custom folders a message is in, and the rail shows each folder's colour. `TRIAGE_MODEL` picks the model for filing, on the agent's provider. Up to 30 described folders per inbox. Migration 0079 adds `mailboxes.color` and `mailboxes.ai_description`. See [docs/automations.md](docs/automations.md#ai-filing).

- **Reject mail at the door.** A new rule action, **Reject the message** (`reject`, with an optional reason), refuses a message while the sending server is still connected: it gets a `5xx` and the reason, and nothing is stored, forwarded, auto-replied or webhooked. It must be the rule's only action. To make that possible, which rules match is now decided before the message is stored (the same rules match as before, in the same order, honouring Stop processing); their other actions still run after storage. A reject rule applies before the inbox spam threshold. A new admin setting on the Inboxes page, **Reject mail to addresses that aren't inboxes** (`rejectUnknownRecipients`, off by default), refuses mail to addresses that are not inboxes (no sender identity and no assigned members) with `No such mailbox` instead of storing it through the catch-all; turning it on first lists the addresses with mail in the last 30 days that would start bouncing. Blocked senders and redeliveries are still dropped silently. Each rejection counts as a rule match and is recorded as `inbound.rejected` in the audit log. The rule test reports `wouldReject`. See [docs/automations.md](docs/automations.md#rejecting-mail).

- **Sign-in rate limits hold across Workers.** better-auth's rate limiter was never on: it only switches itself on when `NODE_ENV` is `production`, which Workers do not set, and its counters lived in memory, per isolate. It is now on everywhere but local development and demo deploys, with its counts in D1 so they hold across Workers: 3 sign-in attempts per 10 seconds per client address (`cf-connecting-ip`), 3 a minute on the password-reset routes and 100 per 10 seconds on the other auth routes, answered with `429` and `X-Retry-After` (now readable cross-origin). The OAuth provider's own limits apply on its endpoints: 20 token requests, 30 authorizations, 30 revocations, 60 userinfo calls and 5 client registrations a minute per address. Requests to paths better-auth does not serve share one counter per address. Reading the session is not limited. Session records now also store the address Cloudflare saw. Migration 0078 adds `auth_rate_limits`, pruned hourly. A second sign-in factor is not part of this change: a password cannot sign in to an account that has a passkey, so on its own it would guard nothing.

- **Pause outbound sending, agent kill switch and daily send caps.** Admins can pause all outgoing mail at **Settings → Sending**: every send is still accepted and recorded and waits in the outbox as `retrying`, including list subscription confirmations, which now go through the outbox; nothing is refused. While paused no provider is called, the hourly outbox run and a manual retry hold the message without using up an attempt, a held message can be canceled at once, a delayed JMAP send stays scheduled, send answers carry `paused: true`, admins see a banner with who paused and since when, and composers say "Sending is paused; your message will be queued". Inbox forwards are skipped and a campaign test send answers `sent: false` (neither has an outbox entry). Resuming delivers the held mail through the queue straight away, 50 messages at a time, then the delayed JMAP sends that came due. An API key can pause but not resume or change a limit (`403 SESSION_REQUIRED`). `MCP_SEND_ENABLED=false` makes the MCP `send_email`, `reply_email`, `send_template` and `enroll_sequence` tools refuse with `MCP_SEND_DISABLED`, and `whoami` reports `sendEnabled`. Daily send limits cap the messages each person sends per UTC day through the web app, API keys, MCP (200 by default) and JMAP; over the limit the HTTP routes answer `429 DAILY_SEND_LIMIT_REACHED` with `Retry-After` to midnight UTC, MCP a tool error and JMAP `forbiddenToSend`. Campaigns, sequences and replayed idempotent requests are not counted, a refused send gives its slot back, and two sends racing at the limit cannot both pass. The audit log records `sending.paused`, `sending.resumed` and the first `send.limit_reached` of a day. `GET` and `PATCH /api/admin/settings` (pause and limits), `GET /api/admin/send-usage`, `outboundPaused` in `/api/config`, `held` and `paused` in `/api/outbox/count`. Migration 0077 adds `send_counters`. See [docs/sending.md](docs/sending.md).

- **Idempotency keys for sends.** A retried send no longer goes out twice. `POST /api/send`, `POST /api/send/reply/{emailId}` and `POST /api/email-templates/{slug}/send` take an `Idempotency-Key` header (or `idempotencyKey` in the payload), and the MCP tools `send_email`, `reply_email` and `send_template` an `idempotencyKey` input. A retry of the same request with the same key gets the first answer back (`Idempotency-Replayed: true`, or `replayed: true` over MCP) and sends nothing; the same key with a different request is refused (`422 IDEMPOTENCY_KEY_REUSED`); a retry while the first is still running is told to wait (`409 IDEMPOTENCY_IN_PROGRESS`, `Retry-After: 2`). A failed request releases its key. Keys belong to the user and are kept 24 hours. The web compose, reply and chat windows send one key per message, so a retry after a timeout is safe there too. Migration 0076 adds `send_idempotency`.

- **Audit log.** Admins can now see who did what at **Admin → Audit log**: sends, permanent deletions, changes to shared mail state (archive, junk, trash, folders, snooze, assignment), settings, inboxes and who can access them, folders, rules, invitations, roles, passkeys, sign-ins, API keys, OAuth clients, customer links, sequences, list members, campaigns, and the agent's approved or declined actions. Each event names its actor (a person, an API key by its prefix, an MCP or JMAP client, the agent, a rule, or the system; an admin acting as another user is named as such), the channel, the target and inbox, a one-sentence summary and small JSON details; a bulk action is one event with a count of what really changed. Reads, per-user read and star state and a rule's routine filing are not recorded, a failed sign-in is recorded only against an existing account and at most once a minute, no secret is ever written, and a failed write to the log never fails the action. Filter by action, person, inbox, date and text, page through the list, or download up to 10,000 rows as CSV; the same is available at `GET /api/admin/audit`, `/api/admin/audit/actions` and `/api/admin/audit/export.csv`. Events are kept 180 days (`AUDIT_RETENTION_DAYS`, minimum 30) and pruned hourly. Migration 0075 adds `audit_events`. See [docs/audit-log.md](docs/audit-log.md).

- **Replies follow the sender's Reply-To.** A reply to a received message now goes to the address its `Reply-To` header names instead of always to the `From` address, so answering a ticketing system, a contact form or a `noreply@` notification reaches the right mailbox. With several Reply-To addresses the first becomes To and the others are added to Cc. An address that is one of your own inboxes is skipped, so a Reply-To pointing back at you never makes saasmail mail itself, and rule auto-replies keep answering the sender. The reply composer and the chat quick reply name every address the reply will reach and offer "Reply to the sender instead"; the mail view's reading pane shows the `Reply-To:` line. The reply stays on the original sender's timeline, and in its group conversation. `POST /api/send/reply/{emailId}` and MCP `reply_email` accept `recipient: "sender"` and return `to`, `cc` and `repliedTo`. `GET /api/messages` returns `replyTo`, the addresses a reply would use, and the email routes return the same list as `replyRecipients`; `replyTo` on `GET /api/emails/{id}` is now also filled on the person and conversation timelines, and no longer names one of your own inboxes. Migration 0074 adds `emails.reply_to`; older mail is read from its stored headers, with no backfill. JMAP still returns `replyTo: null` for received mail.

- **JMAP: `Email/import`, so aerc can send.** A client that writes the whole message itself and imports it into Drafts before sending (aerc does, for send and postpone) now works. `Email/import` creates drafts only: the message is parsed into saasmail's own draft structure (addresses with names, subject, date, Message-ID and threading headers, text and HTML bodies, attachments and inline parts with their bytes; other headers dropped), created through the `Email/set` draft rules, and its `blobId` is the rebuilt message. Signed or encrypted mail, a second inline text or HTML body, over 32 attachments or over the size limit is refused and nothing is stored. The import's `#creationId` works as `EmailSubmission/set`'s `emailId`. Because aerc keeps one Drafts and one Sent for the whole account, an import into another inbox's Drafts lands in the From inbox's Drafts, and another inbox's Sent or Drafts in `onSuccessUpdateEmail` is remapped to the draft's own inbox; a plain `Email/set` stays strict. See [docs/jmap.md](docs/jmap.md#importing-a-message-emailimport).

- **JMAP: live updates and search.** A JMAP client now hears about new mail and changes made elsewhere without restarting: the Session advertises an EventSource push URL (`GET /jmap/eventsource/`, RFC 8620 §7.3) that sends a `state` event within about 10 seconds of a change, re-checks the caller's access before each one, and closes cleanly after 5 minutes or 40 D1 queries for the client to reconnect. Existing deployments should add the `enable_request_signal` compatibility flag to `wrangler.jsonc` so a stream stops when its client disconnects. `Email/queryChanges` and `Thread/changes` are implemented, so a client can update an open folder instead of reloading it. `Email/query` accepts the `subject`, `body` and `inMailboxOtherThan` filters and `AND` operators that reduce to one condition (what aerc sends for search and its "All mail" folder), and returns up to 10,000 ids per call instead of 256, reporting `"limit": 10000` when it capped the page. See [docs/jmap.md](docs/jmap.md#push-eventsource).

- **Trashing a scheduled message asks about its send.** In the web mail view, trashing a message that is still scheduled asks whether to cancel the scheduled send too; confirmed, it cancels first and then trashes, and a send that has already started is reported rather than claimed canceled. Trash alone still never cancels (a JMAP `Email/set` move doesn't touch the submission). `POST /api/outbox/scheduled/by-message/{sentEmailId}/cancel`.

- **Mail-client drafts in the web, read-only.** Drafts made in a JMAP client are listed in the web Drafts folder (marked "Mail client") and open in a read-only preview with their recipients, body and attachment names; they can be deleted there, while editing and sending stay in the mail client. Publishing a web draft no longer makes a revision when nothing changed, and never pulls a draft a mail client moved to Trash back into Drafts (moved back, it publishes again). Deleting a web draft leaves its JMAP copy alone if a mail client moved that copy to Trash. Saved empty fields are stored as null (a draft saved earlier with empty strings publishes once more on its next save). `GET /api/drafts/list?includeMailClient=1`, `GET /api/drafts/jmap-preview`.

- **Web drafts appear in JMAP.** A draft written in the web composer is published to JMAP as a draft in its inbox's Drafts mailbox when the composer closes and after a minute idle; each publish is a new revision (the previous `D…` Email is destroyed), keeping the folders and flag a JMAP client gave it. Deleting the web draft deletes it in JMAP; a draft sent or deleted from a JMAP client stops publishing. First slice of shared drafts. Migration 0073 (`drafts.jmap_draft_id`, `dirty`, `jmap_state`).

- **JMAP: delayed send.** A JMAP client can hold a message for up to 24 hours with RFC 4865 FUTURERELEASE (`HOLDFOR` or `HOLDUNTIL` on `envelope.mailFrom.parameters`); the Session advertises `maxDelayedSend: 86400` and both FUTURERELEASE arguments. The submission is `pending` and its Email is filed into Sent right away, marked "Scheduled for …" in the web UI; a queue message sends it at its time, and the hourly cron sends any the queue missed. Until the send starts it can be canceled with `EmailSubmission/set` `{"undoStatus": "canceled"}` (afterwards `cannotUnsend`), and the canceled Email can then be moved back to Drafts under the same id. The web **Outbox** lists your scheduled sends, and its Cancel does both steps. Migrations 0071 (`jmap_submissions.released_at`, `restore_to_drafts`, `sent_emails.alias_restore`) and 0072 (change triggers).

- **JMAP: drafts in custom folders.** A draft can be filed in custom folders of its inbox besides Drafts or Trash, from creation on (`Email/set` create with Drafts plus folders) or later; it shows in `Email/query` and in the folders' counts for its author. A draft can still never be in Inbox, Archive, Junk or Sent except through its own submission. Deleting a folder takes it off every draft. Migrations 0069 (`jmap_drafts.folder_ids`) and 0070 (change triggers).

- **JMAP: received mail keeps its raw message.** Inbound mail is now stored exactly as it arrived (in R2, deleted with the message), and a JMAP client can download it: the received Email's `blobId` is that raw message and its `size` is exact. Mail received earlier keeps `blobId: null`. Migration 0068 adds `emails.raw_r2_key` and `raw_size`.

- **Resend: no duplicate after a crash mid-send.** Every outbound message sent through Resend carries an idempotency key that is the same on its first attempt and every outbox retry (per recipient for marketing sends), so a retry of a message Resend already accepted returns Resend's original answer instead of sending it again (Resend keeps keys for 24 hours). The same key with a changed payload is treated as a permanent failure, never as a resend. Other providers ignore the key.

- **JMAP: several To addresses and Bcc.** `EmailSubmission/set` sends a draft with more than one To and with Bcc recipients, up to 50 recipients in all. Bcc recipients are delivered from the envelope and never appear in the message's headers; the Sent Email keeps them, and the web reading pane shows every To and a Bcc line on sent mail. Cloudflare, Resend and Postmark support this; on Bavimail, whose API takes a single To, such a submission is refused with `invalidEmail`. Outbox retries reach every recipient. Migrations 0065 (outbox) and 0066 (`sent_emails.additional_to`, `bcc`) add the storage.

- **JMAP sending (EmailSubmission).** A standards JMAP client can now keep drafts, upload attachments and send from any inbox the user can access that has a sender identity. `Email/set` creates, updates and destroys drafts, which are stored separately from web composer drafts and each have a real RFC 5322 blob. `POST /jmap/upload/{accountId}/` accepts attachments, and the download route serves uploads, attachments, raw messages and body parts. `EmailSubmission/set` sends a draft as a transactional message with one or more To, Cc and Bcc, up to 50 recipients in all (no suppression filtering, no unsubscribe footer), and `onSuccessUpdateEmail`/`onSuccessDestroyEmail` run as one ordinary implicit `Email/set`: filing the draft into Sent keeps its id and every immutable property. `EmailSubmission/get`, `/query` and `/changes` and a read-only `Identity/set` are included. Outbox retries of JMAP sends replay the stored message, and an hourly recovery pass finishes submissions interrupted by a crash. `yarn jmap:e2e` checks a deployment end to end. See [docs/jmap.md](docs/jmap.md).

- **JMAP change tracking and safe Email state writes.** JMAP now keeps a 30-day permission-scoped change log, supports Email/changes and Mailbox/changes, and accepts update-only Email/set calls for seen/flagged state and mailbox membership. Snooze remains app-only and invisible to JMAP.

- **JMAP mail access.** Authenticated clients can discover a JMAP Session and read permission-scoped mailboxes, messages, threads, identities, and attachment blobs through a bounded RFC 8620/8621 subset. The adapter reuses the unified message/state services and supports result references and the documented Email/query filters.

- **Approval-gated CRM actions for the native agent.** The in-app agent can now list sequences/lists/customer identity and request sequence enrollment or cancellation, list membership, conversation assignment, and customer linking. Every CRM write pauses for an explicit Approve/Deny decision, shows a permission-checked D1-derived summary, re-checks role/inbox access at execution time, and is capped at five approved CRM actions per user turn. Sending, trash, and delete remain unavailable.

- **Customer identity graph.** Multiple person/email rows can now be linked as one customer without collapsing the underlying people. Linked customer timelines, the native agent, suggested replies, the customer UI, and read-only MCP customer lookup share the identity graph while retaining the existing inbox permission boundary.

- **Rule auto-replies.** Inbox-scoped automation rules can send a plain-text, threaded reply through the normal outbox and Sent history, with the inbox signature and `Auto-Submitted: auto-replied`. Automated mail, own identities, blocked/suppressed senders, Junk, and repeat senders within 24 hours are skipped; attempts are rate-limited before send and never retried after failure.

- **Automations and assignment UI.** Admins can now manage ordered inbound rules from `/automations`, build and dry-run conditions/actions, reorder, enable/disable, and delete rules with inline validation. Mail adds permission-scoped assignment menus, assignee chips, bulk assignment, and an **Assigned to me** view.

- **Inbound automation rules and conversation assignment.** Admins can create ordered, inbox-scoped or global `message.received` rules with bounded, case-insensitive conditions and best-effort archive, junk, folder, snooze, and assignment actions. Rule-spam follows the existing silent junk path; D21 auto-junk skips rules entirely. Conversation assignment is permission-checked, persists across new inbound mail, can be filtered through the unified message API, and rules are visible read-only through MCP under `email:read`.

- **Per-inbox suggested replies.** Inbox admins can opt individual inboxes into automatic AI reply suggestions. Eligible inbound mail is queued after storage, screened for prompt injection in a fail-closed model call, then drafted with no tools from inbox-scoped recent context and optional agent instructions. Suggestions are review-only: users can load one into the existing reply draft, replace an existing non-empty draft only after confirmation, or dismiss it; nothing is sent automatically. Realtime updates are WebSocket-only with no push notification.

- **Native in-app mail agent UI.** A global Agent side panel now opens from the top navigation or Mod+J, manages caller-owned sessions, renders sanitized Markdown with tool-state badges, and opens saved drafts back into the existing compose/reply flows. Inbox admins can add up to 4000 characters of per-inbox agent instructions. Markdown images are deliberately not rendered so untrusted model/mail content cannot trigger automatic remote image or tracking-pixel fetches. When no model provider is configured, the panel remains available for session management and shows a configuration hint instead of adding a production mock.

- **Native in-app mail agent backend.** A per-user/per-session `MailAgent` Durable Object now stores chat transcripts separately from mail while all mail access continues through permission-scoped D1 services. Provider selection is Anthropic → OpenAI → Workers AI with exact-pinned AI/Agents dependencies and a configurable `AGENT_MODEL`. The agent tools can read/search mail, inspect customer history/templates/playbooks, organize message state, and save caller-owned drafts, but it cannot send, trash, delete, or enroll contacts. Agent sessions are caller-only, request auth is revalidated at the Durable Object boundary, session ownership is re-read from D1 each turn, and user role/inbox scope is refreshed on every tool call. Mail content is framed as quoted untrusted data rather than instructions, and reply drafting preserves any non-empty human autosave.

- **Drafts folder and per-inbox spam threshold.** The conventional mailbox now lists the signed-in user's existing autosaved drafts, supports independent `draft:<id>` compose contexts alongside `compose` and `reply:<emailId>`, resumes reply drafts in the reading pane, and allows draft deletion. Inbox admins can optionally set a SpamAssassin-style `X-Spam-Score` threshold; matching inbound mail is filed to Junk with system-owned state and arrives silently without waking snoozed conversations or sending realtime/push notifications.

- **Conventional mailbox UI.** A new `/mail` surface adds inbox/system/custom-folder navigation, cursor-paged message rows, sanitized reading pane, reply and state actions, conversation snooze, custom-folder moves, realtime New messages handling, and a per-browser Customers/Mailbox default-home preference. It now also supports loaded-page multi-select with chunked bulk state actions, nested folder create/rename/delete management, and page-scoped keyboard shortcuts with an in-app reference dialog. It uses the same unified messages and message-state APIs as the customer-centric inbox; the existing `/` customer view remains available.

- **Conversation snooze.** Inbox conversations can now be snoozed until a future Unix timestamp (up to 366 days) and appear in a derived Snoozed folder while active. Snooze is scoped by inbox plus group conversation id or one-to-one person key, expires at read time without cron work, wakes on newly received mail, and is exposed through HTTP, MCP, and reversible WebMCP state actions.

- **Message state, folders, and state-aware message APIs.** Received and sent messages now have persistent personal state (seen/starred), shared inbox state (archive/spam/trash), and custom mailbox membership. `GET /api/messages` exposes cursor-paged state-aware reads without changing the visibility-neutral default of `queryMessages()`; system folder definitions are explicit, the Sent folder hides campaign sends by default, and person timelines hide spam/trash while keeping archived mail. New mailbox/state mutation routes are documented in OpenAPI. Remote MCP gains `list_messages` and `set_message_state`; WebMCP gains the same pair but deliberately cannot trash or delete mail.

- **A block editor for newsletter templates.** A template now records how it was authored in a `format` column: `html` is the raw-HTML editor that has always existed, and `block` is a new visual editor built on Tiptap. Seven block types — heading, paragraph, list, quote, image, button, separator — arranged in an editor whose live preview is compiled by the same module the worker runs on save, so the preview is the email rather than an approximation of it. Multi-column layouts are deliberately not supported.

  `bodyHtml` remains the single rendering source for every send path. A block template compiles into it server-side on write, so campaign snapshots, sequence steps, the send API, variable analysis and link rewriting are unchanged and never learn that blocks exist. `{{variable}}` tags work inside blocks exactly as they do in HTML templates — including as a whole link target, which is what `{{unsubscribe_url}}` needs.

  Rich text inside a block is restricted to bold, italic, underline, strikethrough and links, enforced by a server-side allowlist sanitizer that runs on every write path (the template API accepts block documents directly, so client-side sanitization would not be a control). Converting a block template to HTML is allowed and one-way; the reverse is refused with `422`, because parsing arbitrary email HTML back into blocks would silently discard layout.

- **Hosted images for newsletters.** `POST /api/newsletter-assets` stores an image and returns a public, immutable URL under `/newsletter-images/{id}` that a subscriber's mail client can fetch months later with no credentials. PNG, JPEG, GIF and WebP up to 5 MB; the format and dimensions are read from the file header, so a file is accepted for what its bytes are rather than what it claims to be, and SVG is excluded as a scriptable document. Identical bytes de-duplicate to one stored object. Uploads are refused in `DEMO_MODE`.

  Newsletter images are never garbage-collected: one referenced by a sent campaign has to outlive the template that introduced it, because the campaign's frozen `htmlSnapshot` still points at that URL. See [`docs/newsletters.md`](docs/newsletters.md).

- **Newsletters: lists and campaigns.** Bulk marketing mail, kept separate from the transactional and sequence paths that share the worker. Documented in [`docs/newsletters.md`](docs/newsletters.md).
  - **Subscribers are `contacts`, not `people`.** `people` drives the inbox list, which is ordered by last contact — importing ten thousand subscribers into it would bury every real correspondent. The two are linked but never merged: a campaign send fills in `contacts.personId` only when a `people` row already exists, and never creates one. The hourly pass backfills the link for subscribers who later turn up in `people` on their own.
  - **Lists and members** with full consent provenance (`consentSource`, `consentAt`, `importJobId`). Removing a member is a status change, never a row delete — the row is the answer to "why do we have this address?". A list with campaign history is archived rather than dropped. CSV export is formula-injection-safe; CSV import is a resumable, cancellable background job with progress in the UI.
  - **No public signup endpoint.** Only authenticated members add addresses to a list — manually, by CSV import, or through `POST /api/lists/{id}/members` with an API key, which is how a signup form on your own site reaches saasmail. Nothing lets an anonymous caller add an address or make the instance send mail to one.
  - **Campaigns** with an explicit state machine — anything unlisted answers `409`, because a campaign is real mail to real people and an unspecified transition should fail loudly rather than do something plausible. Content is frozen on send, so editing the source template cannot change mail already going out. Fan-out is cursor-paged and resumable, each recipient is claimed with one atomic `UPDATE … RETURNING` so a duplicate queue delivery sends nothing twice, and a crash between "provider accepted" and "we wrote it down" self-heals on the next hourly pass instead of re-sending. A campaign scheduled more than 24 hours ago moves to `overdue` rather than firing silently.
  - **Per-list unsubscribe.** Campaign mail carries a v2 token naming the list, campaign and contact: clicking it leaves that list rather than suppressing the address globally. Legacy v1 tokens keep their global-suppression meaning and keep verifying. The same URL appears in the body, the footer and both `List-Unsubscribe*` headers, including after an outbox retry. One-click undo is available for 7 days; after that only a team member can add the address back — a token lives in an email forever.
  - **Open and click tracking**, with a per-recipient pixel and opaque per-recipient redirects. A click token carries a link id, never a URL: HMAC protects integrity, not confidentiality, and campaign links can themselves carry signed parameters. Unsubscribe, open and click tokens use three keys derived from `UNSUBSCRIBE_SECRET`, so a token leaked from one context cannot be replayed against another. The text part is deliberately not link-rewritten. Counts are labelled `~opens`/`~clicks`: Apple Mail Privacy Protection pre-fetches every pixel and some proxies pre-fetch links, so both over-count.
  - **Retention and subject rights.** Concrete windows — engagement events 13 months, undo 7d — each swept in bounded batches by the hourly cron. `GET /api/contacts/{email}/export` answers a subject-access request; `POST /api/contacts/{email}/erase` replaces the address with a keyed one-way pseudonym everywhere while keeping the rows, which are the evidence that a suppression or consent happened.
  - **WebMCP gains four read tools** (`list_newsletter_lists`, `get_newsletter_list`, `list_campaigns`, `get_campaign_stats`) and deliberately no newsletter action tools. A send is irreversible and reaches thousands of strangers at once — exactly the capability that should stay behind a human click.
  - Fan-out and link storage write in chunks sized by D1's cap on bound variables per statement. A 100-recipient page in one INSERT is 1200 variables and fails outright with `too many SQL variables`; the page size stays 100 because it is the coordinator's unit of work, not a statement size.
  - New setting `PROVIDER_DAILY_SEND_LIMIT` (unset by default) refuses to start a campaign that would push the sending identity past a daily quota, rather than discovering it half-delivered.

- **Gmail-style and Outlook-style layouts.** Each user can switch saasmail to a layout that works like Gmail or like Outlook, on desktop and on phones, from **Settings → Appearance**; the choice is saved to their account. Every layout has light and dark modes and a compact density. `?ui=gmail|outlook|default` previews one in a single tab. See [Appearance and mail layouts](docs/appearance.md).
- **Star, pin, archive and snooze.** Per-user actions on any conversation, with **Starred**, **Snoozed**, **Sent** and **Archive** folders. New mail brings an archived conversation back to the inbox, and a snoozed one returns at its time. New: `user_preferences` and `mail_item_states` (migration `0048`), `GET`/`PATCH /api/user/preferences`, `PATCH /api/mail-state`, and `folder`, `category`, `from` and `hasAttachment` plus per-row state, category, latest subject and snippet on `GET /api/people/grouped`, and per-inbox unread counts (`inboxUnread`) on `GET /api/stats` (default `folder=all` keeps the old behaviour for API callers).
- **Trash.** Delete now moves a conversation to your own **Trash** (Gmail: Trash, Outlook: Deleted Items) with **Undo**, instead of deleting it for everyone. Trash is per user and new mail brings a conversation back. Inside Trash, **Restore** puts it back; **Delete forever** and **Empty Trash** (admins only, both ask first) remove the person and all their mail for everyone. Group conversations can only be restored. In the default layout: a Trash item in the rail, Move to Trash in the row menu, selection bar and conversation header, and the `#` shortcut. `trashed` on `PATCH /api/mail-state`, `folder=trash` and `trashedAt` on `GET /api/people/grouped`. See [Trash](docs/appearance.md#trash).
- **Undo Send.** Every Send button (new mail, reply, reply all, forward, chat quick reply) holds the message for a few seconds with an Undo button; the composer closes at once and Undo reopens it with what you wrote. A failed send reopens it with the error, and the draft is kept until the message has gone. Set the delay (Off, 5, 10, 20 or 30 seconds; 5 by default) in **Settings → Sending**, or in the Gmail and Outlook layouts' settings. See [Undo Send](docs/appearance.md#undo-send).
- **Whole-folder actions.** **Mark all as read** marks every unread conversation in the current folder and filters on the server, not just the loaded page, and **Select all N** applies archive, snooze, star, Trash, restore and mark as read to every matching conversation. New: `GET /api/people/grouped/ids`.
- **Correct a conversation's tab.** **Move to tab → Primary / Promotions / Social / Updates** (Gmail: Move to Primary…, Outlook: Move to Focused / Other) always files that sender's mail in the tab you pick, for you only. The default layout also gets an **All tabs** filter. New: `PUT /api/people/category`.

### Changed

- **`message.received` webhooks are retried.** Each received message's webhook is now recorded and sent from the queue like the delivery events: up to 4 attempts over about 36 minutes, listed under Recent deliveries, and held while the webhook is paused. A failed `message.received` delivery does not count toward the 20-failure pause. The body gains a `deliveryId` field and the request an `X-Postyard-Delivery` header with the same id on every retry: receivers should dedupe on `X-Postyard-Delivery`, since an event can now arrive more than once. See [Webhooks](docs/webhooks.md#headers-retries-and-dedupe).

- **New look.** The default layout now follows the cite-met design system: a navy navigation rail and top band around a light work panel, Inter with IBM Plex Mono labels, an indigo accent, and a dark mode. Seven colour themes (Navy, Ink, Slate, Indigo, Forest, Claret, Paper) in Settings → Appearance (migration `0049`).
- **Faster triage in the default layout.** Keyboard shortcuts (`?` lists them), the next conversation opens after archive or snooze, recipient suggestions and templates in compose, command palette actions, and swipe actions on phones.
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

- **JMAP account reset when an inbox's conversation mode changes (breaking for JMAP clients).** The JMAP account id now mixes in an instance-wide account epoch, so deploying this release resets every JMAP client once more (the previous account id answers `accountNotFound`; resync from `/.well-known/jmap`). The reset exposes `replyTo` for received mail, which used to be `null`. From then on the epoch moves whenever an inbox's conversation regrouping ends or stops, since that changes immutable `threadId`s: clients resync again, without a code change. See [the account epoch](docs/jmap.md#ids-and-account-breaking-in-this-release).

- **JMAP: received mail has `inReplyTo` and `references` (breaking for JMAP clients).** Received Emails now expose the In-Reply-To and References they arrived with, so a JMAP client can see which message a reply answers. New columns `emails.in_reply_to` and `emails.references_header` are filled on receipt; migration 0063 backfills existing mail from its stored headers. Because both properties are immutable and were `null`, the JMAP account was reset again (id format v3): the account id changed, the previous one answers `accountNotFound`, and states are `j3-`. Connected JMAP clients must resync, as after the v2 reset. Apply migrations 0062 and 0063 before deploying.

- **JMAP ids are RFC 8620-valid (breaking for JMAP clients).** Every JMAP id now uses only `A-Za-z0-9-_` and is at most 255 octets; mailbox and identity ids no longer embed email addresses. Because this reallocates ids, the JMAP account id changed and state strings moved to `j2-`: connected JMAP clients must resync (drop their cache and refetch). The web UI and HTTP API are unaffected.

- **Reply threading.** Manual replies now include a `References` header equal to `In-Reply-To` when the original Message-ID is available, improving standards-based thread reconstruction.

- **Sequence sends now carry durable provenance in sent mail.** New sequence-created `sent_emails` rows record `sequence_id` and `sequence_enrollment_id`, and the unified message contract exposes both alongside `campaignId`. Historical rows are backfilled best-effort from durable sequence-step links and surviving outbox rows; older failed/suppressed sends without a backlink remain un-attributed. Initial suppression still creates no sent-mail row.

- **Received and sent mail now share one permission-scoped read service.** Customer timelines, message search, and group-conversation detail use the same `UnifiedMessage` contract over `emails ∪ sent_emails`, with deterministic cross-source ordering, cursor pagination for new consumers, and shared attachment enrichment. Existing HTTP response shapes and page/offset behavior remain compatible; operational outbox/campaign/sequence ledger rows never appear as duplicate messages. Conversation reads also inherit case-insensitive inbox scoping instead of a hand-rolled allow check.

- **A campaign now owns its content, and is edited on the campaign page.** Previously a campaign pointed at a template and its body could not be changed after creation, which forced one throwaway template per campaign and left "template" meaning nothing reusable. `campaigns` gains `format`, `body_json` and `body_html`; `template_slug` becomes optional and means _start from this_ — the template's content is copied in once at creation, and the campaign owns it from then on. Editing or deleting that template afterwards cannot reach back into a campaign started from it.

  Templates are unchanged for the transactional and sequence paths, where a template genuinely is the content and carries a `{{variable}}` send contract. Creating a campaign now redirects to the campaign itself rather than back to the list, and a campaign with an empty body is refused at send time instead of mailing a blank page.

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

### Removed

- **`npx saasmail adopt` is gone**, along with `status --from <checkout>`. Installs already adopted keep upgrading with `npx saasmail@latest upgrade`; a clone or hand-made install that was never adopted should either keep updating its checkout (see [Forks and modified code](docs/updating.md#forks-and-modified-code)) or adopt with a v1.x CLI (`npx saasmail@1 adopt …`) before upgrading.
- `GET /api/outbox` no longer accepts a bare `createdAt` cursor; pass back the `nextCursor` it returned. A malformed cursor is a `400`.
- **Public subscribe forms.** `POST /subscribe/{formId}`, `GET /subscribe/confirm/{token}`, the admin `/api/subscribe-forms` API and the form pages are gone. The public endpoint could undo an opt-out: a single opt-in form moved an `unsubscribed` member back to `subscribed`, and a confirmation link (valid 48 hours, usable more than once) re-subscribed anyone who had left since, so anyone who knew an address, or a link scanner fetching the mail again, could put that person back on a list. Lists are now filled only by authenticated members: manual adds, CSV import, and `POST /api/lists/{id}/members` with an API key, which is how a signup form on your own site reaches saasmail. The 7-day one-click undo on the unsubscribe page stays. Migration `0090` keeps each double opt-in confirmation time as the member's `consentAt` (unless a later consent is already stored), deletes `pending` members (they never confirmed, and no campaign reached them), and rewrites the `form` source to `api`; `0091` drops `subscribe_forms`, `subscribe_attempts`, `lists.double_opt_in`, `lists.confirmation_template_slug` and `list_members.form_id`, `submitted_ip` and `confirmed_at`. The API loses `doubleOptIn` and `confirmationTemplateSlug` on lists, `confirmedAt` on members, the `pending` status, `counts.pending`, the `form` source and the erase route's `attempts` count. The forms never shipped in a release; this entry is for instances running `main`. See [Adding subscribers](docs/newsletters.md#adding-subscribers).

### Security

- Attachment responses now carry `X-Content-Type-Options: nosniff` and a sandboxing `Content-Security-Policy`, and `GET /api/attachments/{id}/inline` serves only raster image types inline. An attachment's Content-Type is chosen by its sender, so an SVG or HTML file previously opened from that route rendered on the app's own origin; it now downloads instead.
- Attachment reads are scoped to the caller's allowed inboxes. `GET /api/attachments/{id}` and `/{id}/inline` looked the attachment up by id alone, so any authenticated user could read any attachment in the deployment given only its id. Both routes now resolve the owning inbox through the attachment's message — `emails.recipient` for inbound, `sent_emails.from_address` for sent — and answer `404` when it is not allowed, so the response does not confirm the id exists.
- Inline attachments are served with `Cache-Control: private` instead of `public`, so shared caches in front of the worker cannot store authenticated mailbox content and hand it to a different caller.
- Attachment downloads sanitize the filename before interpolating it into `Content-Disposition` and add an RFC 5987 `filename*` field, so a stored filename carrying quotes or CR/LF can no longer inject headers or split the response.
- The public invite-acceptance and first-run setup pages no longer show an unauthenticated visitor the raw text of an internal failure. Both forwarded whatever `auth.api.createUser` threw; they now forward only better-auth's own `APIError` message — the text written for the person filling in the form, such as "User already exists" — and answer anything else with a generic "please try again" while the real reason goes to the Worker log. A database error's message names the statement it was running, and on that path its bound parameters are the credentials being registered.
- The Gmail and Outlook OAuth callbacks no longer write tokens to the Worker log. When storing a connected mailbox failed, the callback logged the error's message, and a failed database query's message lists its bound parameters: the mailbox's plaintext access token and its sealed refresh token. The log now names only the error's kind (the provider's error code or the error class).

### Fixed

- **Deleting a conversation in All Mail (Gmail layout) takes it off the list.** It stayed on screen, marked as in Trash, until the next reload, when it vanished; it now leaves at once, as in the other folders, and Undo brings it back.
- **The Worker no longer logs a Drizzle schema mismatch in every isolate.** The auth module built a database-less better-auth instance for the schema CLI at import, and that instance logged `ERROR [Better Auth]: Drizzle schema mismatch … Missing tables` in each isolate's logs (`wrangler tail`, Workers Logs). The CLI's instance now lives in `worker/src/auth/cli.ts`, which `yarn auth:generate` and `yarn auth:migrate` read.
- **A reply sent through Outlook no longer shows twice when a sync runs while it is being sent.** The Sent Items mirror now checks the reply's `Message-ID` in the same statement that writes its copy, so a sync tick that read before the reply's row was written still skips it. See [Outlook replies](docs/outlook.md#replies).
- **Saving one setting of an inbox no longer reverts another setting an admin saved at the same moment.** `PATCH /api/admin/inboxes/{email}` now writes only the fields it was sent (the mapping as one), and its answer reports what is stored.
- **Drafts and Undo Send no longer overwrite each other.** Opening a new message while another waited out its Undo Send delay brought back the message being sent; it now starts empty, and Undo still reopens the sent message. Once a message goes, its draft is removed only if no newer draft was saved in its place, so a draft written in the meantime is no longer deleted (default, Gmail and Outlook layouts).
- **Gmail layout: switching a reply from Reply all to Reply drops the hidden Cc.** The Cc row disappeared but its recipients were still copied; switching back to Reply all brings them back.
- **A reply from a Gmail- or Outlook-mapped inbox is refused when that provider's sign-in is not set up.** With the Google or Microsoft OAuth client or `TOKEN_ENCRYPTION_KEY` missing (or a stored client secret that no longer decrypts), such a reply used to go out through the configured provider instead, or nowhere on a mailbox-only install. It now answers `502`, keeps the draft, and says the sign-in is not set up on this server and that an admin can set it up on the Inboxes page. Inboxes that are not mapped are unchanged. See [Sending through Gmail](docs/gmail.md#a-broken-grant-refuses-the-reply-it-does-not-reroute-it).
- **An HTML email with an out-of-range numeric character reference is decoded with U+FFFD.** A reference such as `&#x110000;`, a surrogate or `&#0;` now becomes the replacement character, as the HTML spec says, in the text derived from HTML mail and in push notification previews.
- **A quick reply that fails after you leave the conversation is kept.** In the chat view, a message whose delayed send failed after you closed its conversation was lost. It is now kept as a draft on that conversation, attachments included (attachments are kept until the tab is reloaded), and the error toast says so; an undone message to a contact with no earlier mail is kept the same way. Pressing Undo just as the undo window ends no longer reopens a message that is already being sent.
- **Editing an inbox signature opens the editor where you can see it.** On Admin → Inboxes, **Edit** in a row's Signature column now scrolls the editor into view and puts the cursor in it; before, a row further down opened it off-screen and the click looked like it did nothing. Switching to another inbox's signature while one was open also kept the first inbox's text in the editor.
- **A retried campaign email keeps its per-list unsubscribe link.** The outbox row didn't store the campaign's v2 unsubscribe URL, so a send that failed once and went out on retry carried a fresh global (v1) link: clicking it suppressed the reader from all mail instead of removing them from that one list. The row now stores the URL, and the retry sends the same link as the first attempt.

- **Erasing a newsletter subject also clears their address from the audit log.** Their list member and campaign test-send events now name them by the erasure pseudonym, and the erase response counts them as `auditEvents`.

- **Templates scoped to another inbox stay unreadable through newsletters.** A member could seed a campaign from, or set as a list's confirmation mail, a template scoped to an inbox they can't use, and so read its content. Both now answer `404 Template not found`, the same as `GET /api/email-templates/{slug}`.

- **Contact export and erase no longer write the address to the logs.** Their `[audit]` lines name the subject by its erasure pseudonym, so an erased address doesn't survive in the worker logs.

- **Resuming a draft keeps its sender.** Opening a draft from the Drafts folder could switch From to the first inbox, and autosave then saved that back into the draft.

- **A password alone opens nothing but passkey setup.** In production a session from a password sign-in, before the account has a passkey, was already refused on `/api`, but better-auth's own endpoints answered it: such a session could impersonate a member (admin accounts), list and change users, change the account's email or password, or grant an MCP client, with the password alone. Those endpoints now refuse it too (`403 PASSKEY_REQUIRED`); signing in and out, reading the session and registering a passkey still work. Registering an account's first passkey now ends its other sessions and OAuth grants, and an MCP access token minted before that first passkey is refused, so a session or grant someone opened with a leaked password in that window does not turn into full access when the real user registers. A refused password sign-in for an account that has a passkey now counts against the sign-in rate limit.

- **Members see and change only their own inboxes' mail.** A conversation or a sender with mail in both a granted and a private inbox leaked the private inbox to a member: marking the conversation (or the person, with a private `recipient`) read changed the private rows too, and the People list and detail counted the private inbox's address, counts, recency, drafts and attachments. Each is now scoped to the member's inboxes; person detail returns counts and timestamps over visible mail only and finds contacts a member has only written to. Admins are unchanged.

- **Members no longer see or change mail in inboxes they aren't granted through a shared conversation or sender.** Marking a group conversation read marked every unread message with that conversation id, including ones in inboxes the member can't access; it now marks only the member's. The people list, a person's detail and the grouped view counted a sender's mail in every inbox: a member could see the private inbox's address, message and unread counts, last activity, attachments, and a group conversation's other participants and CC. They now count only the member's inboxes; admins are unchanged.

- **JMAP works for members of many inboxes.** D1 accepts at most 100 bound parameters per statement, and several JMAP and mail-list queries bound the member's inbox list, or a list of ids, once per value and per union arm, so they failed with `serverFail` past a threshold: `Email/query`, `Email/get` and the web message list for a member of about 45 inboxes, `Thread/changes` for a member of about 30 or with about 50 changed drafts, and `inMailboxOtherThan` naming about 17 custom folders; on the web, the people lists, stats, conversation mark-read and the templates list answered `500` for large grants. Every such list is now bound once, as JSON. A push stream's change check is one query for any number of inboxes, and its 40-query budget now counts from the first query of the request: a stream that runs out while connecting sends no event and the client reconnects. `Mailbox/get` counts only the mailboxes it returns and `Mailbox/query` counts none; `Mailbox/get` with `ids: null` answers `requestTooLarge` when the caller has more than 256 mailboxes. See [docs/jmap.md](docs/jmap.md#mailboxes).

- **`Email/import` reads every `Content-Type` one way.** saasmail's MIME scan and postal-mime could still read a malformed `Content-Type` differently (an RFC 2231 `boundary*0` continuation, or a stray word between two `boundary` parameters), so a crafted message could hide a signed part from the "signed mail is refused" rule. `Content-Type` and `Content-Disposition` must now fit one strict grammar at every depth, and anything else is refused with `invalidEmail` and nothing stored; `name*` and `filename*` stay accepted for non-ASCII file names. Every header line of every part must be a plain `Name: value` line or its continuation, a `boundary` must use only RFC 2046 characters (at most 70), and a non-ASCII byte in these headers is refused except inside a file name. A message of many tiny parts is refused at its 101st part without splitting the rest. See [docs/jmap.md](docs/jmap.md#importing-a-message-emailimport).

- **Sent never counts unread mail.** An unread filter on Sent (JMAP `unreadEmails`/`unreadThreads`, `Email/query` with `notKeyword: "$seen"`, and the web's `unseen`/`seen=false` query) returned the inbox's unread received mail instead of nothing, so a mail client showed Sent with the Inbox's unread count.

- **JMAP Session URLs are absolute.** `apiUrl`, `uploadUrl` and `downloadUrl` were paths (`/jmap/api`); some clients use them as given and couldn't make a single call (aerc, through go-jmap: `unsupported protocol scheme`). They are now absolute URLs on the host the client reached, and the Session `state` includes that host.

- **JMAP lists every To address (account reset, id format v4).** Received mail's `to` used to be the inbox it arrived in; it is now the To header as it arrived, with names (mail stored without one still lists the inbox), and the web reading pane shows the other To addresses too. A sent message's `to` now lists its further To addresses and `bcc` its Bcc. `to` and `bcc` are immutable, so the JMAP account id changed again: the v3 account id answers `accountNotFound`, states are `j4-…`, and clients resync from `/.well-known/jmap`. Found by `yarn jmap:e2e` step 7.

- **JMAP state strings each have one source.** `Email/query` and `Mailbox/query` `queryState` now come from the change log, like `/changes` (the old count-and-latest-timestamp fingerprint could miss two changes in the same second). The Session `state` no longer changes whenever mail arrives, only when the Session does, and the Identity state is a hash of the identities you see, so every visible change moves it.

- **The JMAP on-success step never loses a sent message.** If a Sent message was deleted in the web UI in the moment before its JMAP bookkeeping ran, the step used to delete the draft and finish anyway, leaving no Email at all; it now re-creates the Sent message from the stored submission first, and never deletes the draft or finishes without it.

- **A queued JMAP draft stays locked while its send is still owed.** The hourly sweep released a draft whose message the provider had accepted but whose bookkeeping wasn't done yet; one shared rule now keeps the lock while delivery is pending or accepted work is owed, and releases it on a terminal failure, an Outbox cancel, or completed bookkeeping.

- **A message addressed to two of your inboxes appears in both.** Inbound mail was deduplicated by Message-ID across all inboxes, so the second inbox's copy was dropped; it is now deduplicated per inbox (migration 0067 replaces the unique index on `emails.message_id` with one on `(message_id, recipient)`). A redelivery to the same inbox is still dropped. Found while sending a JMAP message To one inbox and Bcc another.

- **The mailbox list no longer drops a message you just moved.** Restoring, unarchiving or otherwise changing a message and then opening another folder before the change reached the server could show that folder without the message until a reload; the list now reloads when a change lands after you moved on. An older folder's list can also no longer overwrite the newer one when you switch folders quickly. This also fixes the intermittently failing "custom folders" end-to-end test.

- **JMAP dates are validated strictly.** An impossible `sentAt` such as `2026-02-30` used to be stored as March 2; it is now refused, and `before`/`after` filters accept only UTCDates.

- **Faster Message-ID lookups.** Migration 0064 indexes `sent_emails.message_id` and `jmap_message_content.message_id`, which JMAP thread lookup and reply-chain mapping query on every draft and submission.

- **Cc is delivered on Cloudflare.** The Cloudflare sender handed Cloudflare a raw message whose only envelope recipient was the To, so Cc recipients (web replies, composed mail, JMAP submissions) never received a copy even though saasmail listed them as delivered. It now uses the `send_email` binding's structured form, where every To and Cc is a real recipient with its display name, Reply-To and inline images are native fields, and threading and unsubscribe headers are passed through. Failures are classified by Cloudflare's error code, so a misconfigured sender or a refused recipient is no longer retried for a day. Two Cloudflare quirks of this form remain and are documented: a text attachment arrives with a line break appended, and an inline image loses its filename.

- **An accepted message can't be sent twice from the Outbox tab.** A send the provider has accepted but whose bookkeeping hasn't finished (`bookkeeping_pending`) no longer appears in the Outbox list, and Retry and Cancel refuse it with 409. Before, once its retry time had passed, Retry could send it again and Cancel could mark a delivered message failed.

- **Display names can't inject headers.** A line break in a Cc display name is refused with 400, and every From, To and Cc name has CR and LF replaced with spaces before it is written into a header.

- **Sends respect Cloudflare's per-message limits.** Messages carry at most 50 recipients (one To plus 49 Cc; it was 51) and 32 attachments (it was 50) on every send path, and a forwarded inbound message names the attachments beyond 32 instead of failing. Cloudflare's attachment allowance now follows its 5 MiB message limit (about 3.7 MB of attachments, down from about 18 MB, which Cloudflare refused). A JMAP submission on a server with no provider configured is refused with `forbiddenToSend` instead of `tooLarge`. Messages finished by JMAP crash recovery or the campaign bookkeeping sweep now record their delivered Message-ID too.

- **Replies thread on Cloudflare.** Cloudflare Email Service replaces the Message-ID of every message it sends. The sent message now records the Message-ID recipients received, so a reply from the web UI cites an id they have, and a JMAP follow-up that cites a JMAP-sent Email's own `messageId` goes out citing its delivered id. The JMAP Email keeps its own `messageId`. Messages sent before this release keep the id saasmail submitted. See [docs/jmap.md](docs/jmap.md#message-ids-the-emails-own-and-the-delivered-one).

- **Inline images in JMAP-sent mail show in the web UI.** The Sent view pointed `<img src="cid:…">` at nothing; it now serves the stored inline attachment, as it does for received mail.

- **The web shows a sent message's From name.** The reading pane showed only the inbox address; it now shows the inbox identity's current display name. The JMAP view of mail not sent through JMAP is unchanged.

- **Display names with commas are quoted.** Outbound Cc names such as `Doe, Jane` are now sent as `"Doe, Jane" <…>` instead of being split into two addresses by the provider. The Cloudflare provider now uses the bare address as the envelope recipient when To carries a display name.

- **Sent attachments survive a crash mid-send:** compose and reply now store attachments before the provider call (database record first, then R2), so an outbox retry after a Worker crash always resends them. Suppressed or failed-to-start sends clean up both the records and the R2 objects, and the hourly cron removes attachments left by a send that never reached the outbox.

- **Durable agent approvals:** signed approval metadata now survives the chat library's persistence rebuild through a bounded Durable Object-side ledger; missing or mismatched ledger entries expire visibly instead of leaving an inert "Approved" card, while tampered tool input still fails signature verification.
- **Agent session list race:** a session created with **New** before the panel's initial session list arrives no longer disappears when that list loads.
- **Agent answer after a mid-turn reload:** if the page reloads just as an agent turn finishes, the panel now picks up the persisted answer instead of showing only the question until the next reload.
- **Denied agent actions:** a tool the user denied is labelled "denied" instead of "error", and the agent is told to say it did not act because the user declined rather than calling it a failure.
- **Send API content type:** `POST /api/send` and `/api/send/reply/{emailId}` with a non-multipart body (for example JSON) return 400 with a message naming the expected `multipart/form-data` shape instead of an unhandled 500.
- **Agent approval continuation on the client:** approving an agent action no longer flashes "No tool invocation found" with a Retry button. The install-time AI SDK compatibility patch now also makes `@ai-sdk/react`'s `useChat` transport proxy forward Cloudflare's tool-continuation flag, so the continuation extends the existing assistant message. Deploys must run `yarn install` with scripts enabled.
- **Agent panel layout:** the desktop panel is bounded to the dashboard viewport, long transcripts scroll inside the panel with the composer pinned, and Markdown tables scroll horizontally instead of widening the panel.
- **Agent E2E configuration:** the not-configured hint test now stubs agent status explicitly instead of depending on local Workers AI bindings.
- **Suggested reply grounding:** drafting instructions prohibit invented navigation, prices, policies, dates, links, signatures, and placeholders; placeholder-bearing drafts fail closed after safe trailing placeholder cleanup.

- **First-admin onboarding sign-in:** setup now uses Better Auth's email sign-in method after creating the first administrator, so successful setup signs the new admin in automatically instead of falling through to the login page because the old client method mapped to a nonexistent endpoint.
- **Automation reference safety:** deleted folders and unavailable assignees are surfaced as rule warnings; missing-folder actions log and skip without blocking later actions, and folder deletion warns how many automation rules will become dangling.
- **Automated inbound guards:** suggested replies and rule auto-replies now reject bounce/report signals, auto-response headers, and common no-reply sender local-parts in addition to the existing list/bulk headers.
- **Auto-reply deduplication:** migration `0052` keeps the latest legacy rate-limit row per rule/sender, enforces uniqueness, and the 24-hour claim now atomically updates that single row.
- **JMAP conformance:** negative Email/Mailbox query positions are offsets from the end, unknown requested `/get` properties return `invalidArguments`, and cookie-authenticated JMAP POSTs require JSON plus a trusted Origin when one is supplied.
- **Transactional send guidance:** docs and OpenAPI now make clear that 1:1 `/api/send` and MCP mail should use `transactional: true` to omit unsubscribe metadata; this is documentation-only and does not change send behavior.

- **QA data correctness:** canonicalize every persisted outbound inbox key used by sequences, campaigns, templates, lists, drafts, the outbox, and sent history so mixed-case sender addresses cannot disappear from permission-scoped Sent or JMAP reads. Migration `0051` repairs existing rows.
- **Customer identity safety:** merging two existing customer graphs is admin-only after both people pass visibility checks; self-links are rejected, agent approvals identify merges, and PersonDetail surfaces the server error inline.
- **Bulk message state writes:** state and folder mutations use bounded multi-row statements inside D1 batches instead of one sequential write per message/folder pair.
- **Agent CRM lookup:** selecting the latest permitted inbox is performed in SQL with the permission predicate and `LIMIT 1`.
- **Person deletion:** group-conversation snooze/assignment state is removed only when deleting a person's messages leaves no message in that inbox conversation.
- **Display-name parsing:** quoted From names containing `@`, commas, escaped quotes, or backslashes now round-trip through the formatter without retaining a stray quote.

- **Native agent reasoning and approvals.** Suggested replies now work with the default reasoning-capable Workers AI model by disabling thinking for the classifier/drafter, using adequate output budgets, and failing closed on missing final text. Once an assistant message is complete, the chat panel can surface a reasoning-only answer when no final text exists, including no-tool answers, without flashing reasoning while a message is still streaming. Approval continuations retain their original composite tool invocation, approval requests are signed with a stable server secret, and old or rotated approval cards fail with a readable expiry message without executing or poisoning later turns.
- **Native agent teammate lookup.** The agent can now list permission-scoped assignees for an inbox and resolve teammate names before requesting an assignment. The route and tool share one assignee query, and approval-gated CRM tools rely on the approval card instead of asking for a duplicate text confirmation.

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

[Unreleased]: https://github.com/mrkpatchaa/postyard/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/mrkpatchaa/postyard/releases/tag/v1.0.0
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
