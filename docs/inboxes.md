[Postyard](../README.md) › [Docs](README.md) › **Inboxes and timelines**

# Inboxes and timelines

![Unified customer timeline](screenshots/inbox-timeline.jpg)

## One timeline per customer

Every email from a given person — marketing campaigns, transactional notifications, support replies — lands on a single timeline. People are sorted by recency with unread counts, so the customer who needs attention is always on top. Click in to see the latest message, and open the thread sidebar to replay the full history. Messages render as sanitized HTML with a Slack-style reply composer.

## Multi-inbox with team permissions

Run multiple inbound addresses from a single deployment. Admins configure display names per inbox (`support@`, `sales@`, etc.) and assign members to specific inboxes. Members only see email, templates, and sequences scoped to the inboxes they're allowed to access.

## Thread or chat, per inbox

Different inboxes call for different UX. Set each inbox to render as **Thread** or **Chat**:

- **Thread** — traditional email threading with subject lines, quoted history, and formatted HTML. The right fit for `marketing@` and `newsletters@`, where context lives inside the message.
- **Chat** — bubble-style conversation view that strips away subjects and signatures so replies feel like iMessage. The right fit for `support@`, where customers expect a back-and-forth, not a formal thread.

One deployment, one person timeline, but the interaction model matches the channel.

## Conversations: by customer or by thread

Thread or chat is how an inbox's mail looks. **Conversations** (on the Inboxes page, under the Thread/Chat toggle) is how it is grouped, which decides what snooze and assignment apply to and what a JMAP mail client sees as a thread:

- **By customer** (the default): all mail with a person is one conversation (a group conversation has its own). Snoozing or assigning a message snoozes or assigns the customer.
- **By thread**: replies form threads by their `In-Reply-To` and `References` headers, like a mail client. Snooze and assignment apply to the thread, and JMAP clients see ordinary threads.

In an inbox grouped by thread, a message joins the thread of the first message it cites (its `In-Reply-To`, then its `References` from the nearest back to the root, at most 20) that is in the same inbox: received mail, mail sent from the inbox, or a JMAP send by the Message-ID the client gave it. A message that cites nothing known starts a thread of its own. There is no subject matching: mail clients set these headers reliably, and subjects merge unrelated mail. Sequence, campaign and template sends start their own threads; replies from the composer join the thread they answer. The customer view and the person timeline are the same in both modes.

Changing the mode asks for confirmation, then:

1. **Regroups the inbox's mail in the background**, on the queue, oldest first. Going to threads walks the mail twice, so a reply that arrived before the message it answers ends up in its thread. The control shows how far it got; if it stops part-way, **Retry** runs it again. Mail that arrives meanwhile is grouped the new way at once.
2. **Clears the inbox's snoozes and assignments.** They were keyed by conversations that no longer exist and can't be mapped one-to-one. The audit log records how many were cleared.
3. **Makes every JMAP client resync once** the regrouping ends (or stops), since thread ids changed under the account it holds ([JMAP: the account epoch](jmap.md#ids-and-account-breaking-in-this-release)).

Good to know:

- Mail is walked in date order, so a reply chain whose dates run backwards over several generations (a sender with a clock far off) can stay split.
- While an import into the inbox is running, the mode can't be changed (`409`): wait for it to finish. An import into an inbox grouped by thread ends with one more walk that joins replies imported before the messages they answer ([Import mail](data.md#import-mail)).
- Deleting an inbox grouped by thread keeps its mail and clears its threads in the background; an inbox can't be deleted while its mail is being regrouped (`409`).
- A JMAP draft saved before the switch keeps its thread until it is sent.
- On a demo deployment (no queue), the regrouping runs after the request and in the hourly run, which suits demo-sized inboxes only.

Over the API: `PATCH /api/admin/inboxes/{email}` with `{"threadingMode": "headers"}` (or `"relationship"`) starts the change, `409` while a regrouping of that inbox runs; sending the current mode again after a regrouping stopped runs it again. `GET /api/admin/inboxes` lists each inbox's `threadingMode` and its last regrouping (`threadBackfill`: mode, status, processed and total).

## Replying

A reply goes where the sender asked for it. When a received message has a
`Reply-To` header (a ticketing system, a contact form, a `noreply@` notification
that names a real support address), the reply is addressed to that address
instead of the `From` address. If the header lists several addresses, the first
becomes To and the others are added to Cc.

The reply composer and the chat view's quick reply say so before you send
("Replies go to support@acme.com (the sender asked for replies there)"), name
every address that will get a copy, and offer **Reply to the sender instead**,
which ignores the header altogether. The mail view's reading pane shows the
`Reply-To:` line on such a message. An address is never both in To and in Cc.

Replies from the [Gmail and Outlook layouts](appearance.md) go to the sender
they show, whatever the header says; to answer the Reply-To address, reply from
the default layout.

Two guards apply:

- A Reply-To address that is one of this instance's own inboxes is ignored, so a
  message whose Reply-To points back at you never makes Postyard mail itself.
  With no other address left, the reply goes to the sender.
- [Rule auto-replies](automations.md#auto-replies) always answer the sender,
  whatever the header says.

The reply stays on the original sender's timeline, marked with the address it
went to; it does not start a timeline for the Reply-To address. A reply written
in a group conversation stays in that conversation.

The API and MCP behave the same way. `POST /api/send/reply/{emailId}` and the
MCP tool `reply_email` follow Reply-To by default; pass `recipient: "sender"` to
answer the `From` address. Both return `to`, the address the reply went to,
`cc`, every address it was copied to, and `repliedTo` (`reply_to` or `sender`).
To see the addresses beforehand, read `replyRecipients` on the message
(`GET /api/emails/{id}`, MCP `read_email`). The web composers always send
`recipient`, so a reply never goes to an address they did not show.

## Plus addresses

By default a plus address is an address of its own: `support+orders@` is not
the inbox `support@`. Mail to it is refused when
[unknown recipients](#unknown-recipients) are refused, and otherwise stored
under the catch-all as a separate address.

Turn on **Accept plus addresses** under Source on the **Inboxes** page (or
`PATCH /api/admin/inboxes/{email}` with `{"plusAddresses": true}`; off by
default) and mail to `support+anything@` lands in `support@`:

- **An exact address still wins.** An inbox with the address
  `support+orders@` itself keeps its mail, and so does an address with members
  assigned to it.
- **The detail is kept.** The part after the `+` (lowercased) is stored with
  the message, as for a [test inbox](#test-inboxes).
- **It is normal mail of the inbox.** Spam scoring, [rules](automations.md),
  notifications, the webhook, the forward and suggested replies run as for
  mail to `support@`, and refusing unknown recipients does not refuse it.
- **Turn on Cloudflare's subaddressing.** In the Cloudflare dashboard: Email
  Routing → Settings → Subaddressing on, so a literal rule for `support@` also
  matches `support+anything@` and passes the full address to Postyard.
  Without it, plus mail needs a catch-all, which only the apex domain has.
- **Cloudflare-routed inboxes only.** A Gmail or Outlook sync loses the
  `+detail`, so the switch is hidden for a mapped inbox and the API answers
  `400` when it is turned on for one, or in the same request that maps the
  inbox. Mapping an inbox turns it off.

A test inbox always takes its plus addresses, whatever the switch says.

## Unknown recipients

An Email Routing catch-all rule sends mail for any address under your domain to
Postyard, and by default all of it is stored, including mail to addresses no
inbox has. Turn on **Reject mail to addresses that aren't inboxes** at the
bottom of the **Inboxes** page (or `PATCH /api/admin/settings` with
`{"rejectUnknownRecipients": true}`) and such mail is refused while the sending
server is connected, with `No such mailbox`. Nothing is stored, and the audit
log records `inbound.rejected` with the address. The check runs first, before
the blocklist and the [rules](automations.md#rejecting-mail).

An address counts as an inbox when it has a sender identity (it was created or
edited on the Inboxes page) or members assigned to it, whatever its case. The
Inboxes page also lists addresses that only ever received mail through the
catch-all; those are not inboxes, and turning the setting on first lists the
ones that received mail in the last 30 days and asks you to confirm. To keep
one, give it a sender identity or assign members. Also:

- Plus addresses are separate addresses: `support+orders@` is refused unless
  it is an inbox itself, or `support@` has
  [Accept plus addresses](#plus-addresses) on or is a
  [test inbox](#test-inboxes) (then it goes to `support@` when no inbox has
  the exact address).
- A **Forward to** address on your own domain that is not an inbox is refused
  too, so forwarded copies to it bounce.
- Refusing unknown addresses tells a sender which addresses exist, as any mail
  server that rejects them does.
- Each refusal writes one audit row (kept 180 days by default), so a
  dictionary attack shows up there in volume.

## Learning spam filter

Each inbox can have a spam filter that learns from your team: **Learn from junk
marks** under Spam threshold on the **Inboxes** page (off by default). It is a
naive-Bayes filter in the style of SpamAssassin's and Thunderbird's, one per
inbox, kept in D1.

- **What trains it**: a person marking a message as junk (spam) or taking it
  out of Junk (not spam), from the web app, the API, MCP or JMAP, and a person
  replying to a received message nobody has labelled yet (not spam; through
  the web app, the API or MCP's `reply_email`). Rules, the spam threshold, the
  agent, auto-replies and imports never train it, so it cannot learn from its
  own output or from a model a message talked into something. A message counts
  once, even if two people mark it at the same moment; changing its label
  moves it, and a reply never undoes an explicit junk mark. One web or API mark
  trains at most 50 messages; a JMAP client moves messages one by one, so each
  one it moves trains. An API key or MCP client that replies to everything
  automatically would teach the filter that everything is fine: give such
  integrations their own inbox.
- **When it scores**: once it has seen 20 junk and 20 not-junk messages, each
  new message gets a spam probability from 0 to 1 (Graham's method with
  Robinson's smoothing: a word seen once or twice weighs little) (shown in the reading pane
  as "Spam probability 0.97 (learned filter)" and on the message as
  `spamProbability`). A message with too little evidence gets none.
- **Acting on it is a rule**: the condition `spam_probability ≥ 0.9` with Mark
  as spam. **Create the junk rule** opens Automations with that rule
  prefilled for the inbox. The filter itself never files anything.
- **Reset** forgets everything it learned (it stays on or off). Each inbox keeps
  about 100,000 tokens: the hourly pass removes the rarest, oldest ones beyond
  that, at most 10,000 at a time.

The API: `GET /api/admin/inboxes` returns `spamFilter: { enabled,
spamMessages, hamMessages, ready }`, `PUT /api/admin/inboxes/{email}/spam-filter`
with `{ enabled }` turns it on or off, and
`POST /api/admin/inboxes/{email}/spam-filter/reset` empties it; both are
recorded as `inbox.updated`.

## Where an inbox gets its mail

Each row on the **Inboxes** page has a **Source** dropdown: **Cloudflare** —
the default, mail arrives through Cloudflare Email Routing — or one of the
Google mailboxes connected in the **Connected Google mailboxes** section at the
top of the same page. Pointing an inbox at a Google mailbox makes Postyard read
that mailbox over the Gmail API instead, and send its replies through it.

Everything about that path — connecting a mailbox, what the mapping is checked
against before it saves, the hourly poll, and why it never backfills — is in
[Gmail integration](gmail.md). Setting it up on a local instance is
[Gmail on a local instance](gmail-local-setup.md).

## Test inboxes

A test inbox receives the mail an app under test sends (a sign-up link, a
password reset, a newsletter) so an automated test can read it through
[`GET /api/test-mail/wait`](test-mail.md). Turn on **Test inbox** under Source
on the **Inboxes** page, or `PATCH /api/admin/inboxes/{email}` with
`{"purpose": "test"}`. The inbox row shows a **Test** badge.

- **Plus addresses map to it.** Mail to `e2e+run1@example.com` is stored in the
  test inbox `e2e@example.com`, with `run1` (lowercased) kept as the message's
  detail, so each test run can use its own address. An inbox with the exact
  address still wins, and so does an address with members assigned to it.
  Normal inboxes keep their plus addresses separate unless
  [Accept plus addresses](#plus-addresses) is on.
- **Turn on Cloudflare's subaddressing.** In the Cloudflare dashboard: Email
  Routing → Settings → Subaddressing on. With it on, a literal rule for
  `e2e@example.com` (Send to a Worker → Postyard) also matches
  `e2e+anything@example.com` and passes the full address to Postyard. Without
  it, plus mail needs a catch-all, which only the apex domain has.
- **Its mail is stored and nothing else happens.** No spam scoring, no
  [rules](automations.md) (reject rules included, and no rule match is
  recorded), no suggested reply, no waking a snoozed conversation, no
  real-time or push notification, no webhook, no forward and no sequence
  cancellation. The blocklist and the duplicate check still apply. The mail is
  visible in the web app, the mailbox and JMAP to whoever has access to the
  inbox.
- **One message, one copy.** A message sent to `e2e+a@` and `e2e+b@` at once is
  stored once, with the detail `a`: duplicates are found by Message-ID per
  inbox. A test uses one address per message.
- **It deletes its mail.** Messages older than the inbox's retention (3 days by
  default, 1 to 30, the **Keep mail** field or `testRetentionDays`) are deleted
  by the hourly pass, through the normal delete path: at most 40 per pass, oldest first across test inboxes, so a large backlog takes a few hours.
- **Only an empty inbox becomes a test inbox.** Turning it on for an inbox that
  holds received mail answers `409`: retention would delete that mail. Create a
  new inbox for tests. Turning it off is always allowed; the mail stays and
  retention stops.
- **Cloudflare-routed inboxes only.** A Gmail or Outlook sync loses the plus
  detail, so the switch is hidden for those inboxes and the API answers `400`,
  also when one request both maps an inbox to a mailbox and makes it a test
  inbox.

Each change of the setting is recorded as `inbox.updated` in the audit log.

## Per-inbox forwarding

Give any inbox a **Forward to** address and every message it receives is re-sent to
that address. Configured per inbox on the **Inboxes** page, right next to display
name, signature, mode, and member permissions. Off by default.

**Why not just use a Cloudflare Email Routing forwarding rule?** Because Email
Routing relays forwarded mail from a shared IP pool that Outlook, Hotmail, and Live
blocklist. Forwards to a Microsoft-hosted mailbox come back as:

```
permanent error (550): 5.7.1 Unfortunately, messages from [104.30.10.66] weren't
sent. Please contact your Internet service provider since part of their network is
on our block list (S3150).
```

That IP belongs to Cloudflare, not to you, so there is no delisting path. Postyard
sidesteps it by sending the copy itself through your [configured outbound
provider](email-providers.md) — different IPs, and DKIM-signed for your own domain,
so it authenticates cleanly.

How the forwarded copy looks:

- **From** the inbox address, with the original sender named in the display name
  (`"Jane Customer (via Acme Support)" <support@acme.com>`). It cannot keep the
  original `From:` — sending as `jane@example.com` from your infrastructure would
  fail SPF and DMARC and get filtered harder than the block being avoided.
- **Reply-To** the original sender, so replying reaches the customer.
- Original `From` / `Date` / `Subject` / `Cc` and the SPF/DKIM/DMARC verdicts are
  restated in a header block at the top of the body.
- Attachments are included, up to your provider's size ceiling; anything too large
  is named in the body rather than silently dropped. Inline images arrive as regular
  attachments.
- The original `Cc` recipients are **not** re-sent to — only the destination is.

Forwarding is best-effort and never blocks inbound mail: it runs after the message
is safely stored, and after the blocklist and duplicate checks, so blocked senders
and duplicate deliveries are never forwarded. There is no retry — failures are
logged. Loops are prevented three ways: an inbox can't forward to itself, can't
forward to another inbox on the same instance, and any message already carrying the
`X-Postyard-Forwarded-For` header is never forwarded again (each forward also carries the header's old name, `X-SaaSMail-Forwarded-For`, and a message with either one is not forwarded).

---

**See also:** [Gmail integration](gmail.md) for the **Source** dropdown · [Users and API keys](users-and-api-keys.md) for the permission model · [Webhooks](webhooks.md) to fire on inbound mail · [Email providers](email-providers.md)
