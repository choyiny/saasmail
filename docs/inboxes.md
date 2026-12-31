[saasmail](../README.md) › [Docs](README.md) › **Inboxes and timelines**

# Inboxes and timelines

![Unified customer timeline](screenshots/inbox-timeline.jpg)

## One timeline per customer

Every email from a given person — marketing campaigns, transactional notifications, support replies — lands on a single timeline. People are sorted by recency with unread counts, so the customer who needs attention is always on top. Click in to see the latest message, and open the thread sidebar to replay the full history. Messages render as sanitized HTML with a Slack-style reply composer.

## Multi-inbox with team permissions

Run multiple inbound addresses from a single deployment. Admins configure display names per inbox (`support@`, `sales@`, etc.) and assign members to specific inboxes. Members only see email, templates, and sequences scoped to the inboxes they're allowed to access.

## Several domains

One instance can handle mail for any number of domains. The **Inboxes** page
lists the ones that are set up, and whether each receives mail, sends it, or
both. New inboxes and aliases pick their domain from that list.

To add a domain, run this in your terminal and reload the page:

```bash
npx saasmail domains add example.org
```

It shows what will change and asks before doing it. It then points the domain's
Email Routing catch-all at saasmail and, if you send with Cloudflare, sets the
domain up for sending and prints the DNS records to add. The domain must be an
active zone in the same Cloudflare account. No redeploy is needed.

- `--receive-only` leaves sending alone.
- `--send-only` leaves the domain's incoming mail where it is, for example on
  Google Workspace. With Resend, Postmark or Bavimail this only adds the domain
  to the list: verify it in your provider's dashboard.
- `npx saasmail domains` lists what is set up. In a clone, use
  `yarn saasmail domains`. Pass `--name <name>` if you run several instances.

**Upgrading an instance the CLI installed:** `npx saasmail@latest upgrade`
fills the list from the domains you gave the installer. If you routed another
domain by hand in the Cloudflare dashboard, run `domains add` for it once; it
recognises the existing route.

**Deployed by hand:** list your domains in the `MAIL_DOMAINS` var in
`wrangler.jsonc` (`"example.com,example.org"`) and deploy. Until then saasmail
cannot tell which domains are yours, and accepts any address.

The list also offers the domains of connected Google and Microsoft mailboxes, and
any domain an existing inbox already uses, marked **Not set up** if the CLI does
not know it.

Once your addresses span more than one domain, the page shows a filter for each.
Display name, signature, forwarding and members are set per inbox, so two brands
can share an instance without sharing a team.

## Aliases

An alias is an extra address that delivers into an existing inbox. Use one when
several addresses should reach the same people: `help@` and `support@`, or
`support@` on two domains.

On the **Inboxes** page, choose **Add alias** under an inbox's address and enter
the extra address. The dropdown offers the domains saasmail receives mail for.

- New mail to the alias arrives in the inbox and is treated as the inbox's own:
  same members, notifications, forwarding and webhooks.
- Replies go out from the **inbox's** address, not the alias. If customers should
  see the other address, make it an inbox of its own instead.
- An address feeds one inbox. If it is already set up as an inbox, delete that
  inbox first. Mail it received before stays listed under the old address.
- A message sent to both the inbox and its alias is stored once.
- Removing an alias leaves delivered mail where it is. New mail to that address
  is then listed under the address itself. Deleting an inbox removes its aliases.

Aliases apply to mail that Cloudflare Email Routing delivers. For addresses on a
connected Google or Microsoft mailbox, see
[Several inboxes on one mailbox](gmail.md#several-inboxes-on-one-mailbox).

## Thread or chat, per inbox

Different inboxes call for different UX. Set each inbox to render as **Thread** or **Chat**:

- **Thread** — traditional email threading with subject lines, quoted history, and formatted HTML. The right fit for `marketing@` and `newsletters@`, where context lives inside the message.
- **Chat** — bubble-style conversation view that strips away subjects and signatures so replies feel like iMessage. The right fit for `support@`, where customers expect a back-and-forth, not a formal thread.

One deployment, one person timeline, but the interaction model matches the channel.

## Where an inbox gets its mail

Each row on the **Inboxes** page has a **Source** dropdown: **Cloudflare** —
the default, mail arrives through Cloudflare Email Routing — or one of the
Google mailboxes connected in the **Connected Google mailboxes** section at the
top of the same page. Pointing an inbox at a Google mailbox makes saasmail read
that mailbox over the Gmail API instead, and send its replies through it.

Everything about that path — connecting a mailbox, what the mapping is checked
against before it saves, the 15-minute poll, and why it never backfills — is in
[Gmail integration](gmail.md). Setting it up on a local instance is
[Gmail on a local instance](gmail-local-setup.md).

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

That IP belongs to Cloudflare, not to you, so there is no delisting path. saasmail
sidesteps it by sending the copy itself through your [configured outbound
provider](email-providers.md) — different IPs, and DKIM-signed for your own domain,
so it authenticates cleanly.

How the forwarded copy looks:

- **From** the inbox address, with the original sender named in the display name
  (`"Jane Customer (via Acme Support)" <support@acme.com>`). It cannot keep the
  original `From:` — sending as `jane@example.com` from your infrastructure would
  fail SPF and DMARC and get filtered harder than the block being avoided.
- **Reply-To** the original sender, so replying reaches the customer — unless the
  inbox is set to send replies as itself, described
  [below](#replying-to-forwarded-mail-as-the-inbox).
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
`X-SaaSMail-Forwarded-For` header is never forwarded again.

## Replying to forwarded mail as the inbox

By default a reply to a forwarded copy goes straight to the customer, from the
mailbox that received the copy: forward `support@acme.com` to your personal Gmail,
answer there, and the customer gets mail from your personal address.

Set the inbox to **Reply as this inbox** (the dropdown under **Forward
to** on the **Inboxes** page) and the reply goes through saasmail instead:

1. The forwarded copy's `Reply-To` is a per-message reply address on the inbox,
   `support+r<token>@acme.com`, and the copy opens with the line
   `##- Reply above this line -##`.
2. You reply from your own mail client as usual.
3. saasmail receives the reply, removes the quoted message, and sends what you
   typed to the customer **from the inbox address**, threaded onto their message.
   It appears on the timeline as a sent reply. Your own address never reaches the
   customer.

What gets sent:

- Only the text above the quoted message. If nothing is found there, or the quoted
  message cannot be separated from your reply, nothing is sent.
- Ordinary attachments on your reply. An image pasted into the body is sent as an
  attachment rather than inline.
- To the customer, plus anyone outside your domains the customer had on `Cc`, so
  the reply stays in the same conversation.
- Your mail client's own signature, if it adds one. The inbox signature is not
  appended.

Who can use a reply address:

- Only the inbox's current **Forward to** address, and only if the reply passes
  SPF, DKIM or DMARC. Replying from a different address or alias is refused.
- Changing or clearing **Forward to**, or switching the dropdown back, turns off
  every reply address already issued for that inbox.
- Automatic replies — vacation responders, bounces — are ignored, so an
  out-of-office note is never sent to a customer under your name.

When a reply is not sent, it is rejected at delivery with the reason, which your
mail provider shows you as a bounce. A reply the sending provider later refuses for
good is listed in the Outbox, like any other send.

Requirements and limits:

- The inbox must receive its mail through Cloudflare. A reply address is delivered
  by the zone's Email Routing catch-all, which `yarn saasmail install` points at
  the worker. If you route addresses one by one instead, point the catch-all at the
  worker too, or replies will bounce. Inboxes whose **Source** is a Google or
  Microsoft mailbox cannot use this yet.
- The inbox address needs a local part of 42 characters or fewer.
- Anyone you add to `To` or `Cc` on your reply is mailed by your own mail client,
  from your own address — saasmail only handles the copy sent to the reply address.
- Replies teammates send from saasmail itself are not copied to the forward
  destination.

---

**See also:** [Gmail integration](gmail.md) for the **Source** dropdown · [Users and API keys](users-and-api-keys.md) for the permission model · [Webhooks](webhooks.md) to fire on inbound mail · [Email providers](email-providers.md)
