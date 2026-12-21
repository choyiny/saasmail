[Postyard](../README.md) › [Docs](README.md) › **Appearance and mail layouts**

# Appearance and mail layouts

Each user picks how Postyard looks. The choice is saved to their account, so it
follows them to every browser and phone they sign in on.

Open **Settings → Appearance** (or the theme switch in the account menu) to choose:

| Setting                       | Options                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| Mail layout                   | **Default**, **Gmail-style**, **Outlook-style**                                      |
| Colour mode                   | Light, Dark, System (follows the device)                                             |
| Density                       | Comfortable, Compact                                                                 |
| Colour theme (Default layout) | Navy, Ink, Slate, Indigo, Forest, Claret, Paper — each with a light and dark version |

## The three layouts

- **Default** — Postyard's own design: a navy navigation rail and top band around
  one light work panel, with an indigo accent (emerald in dark mode). One
  timeline per customer, as described in [Inboxes and timelines](inboxes.md).
  Keyboard triage (`j`/`k`, `e` archive, `b` snooze, `s` star, `#` Trash, `r`
  reply, `/` search, `?` for the full list), a ⌘K command palette, and swipe
  actions on phones. **Mark all as read** and **Select all N** act on the whole
  folder and its filters on the server, not just the page you can see. The
  **All tabs** filter shows one of Primary, Promotions, Social or Updates.
- **Gmail-style** — for people who live in Gmail: a Compose button and folder list
  on the left, a full-width message list with stars and hover actions, the
  conversation opening in place of the list (or a reading pane right/below),
  Primary / Promotions / Social / Updates tabs, right-click menus, drag to
  folders, search operators (`from:`, `is:unread`, `has:attachment`, `in:`,
  `label:`…) with chips and suggestions, Gmail keyboard shortcuts including `g`
  and `*` sequences and `z` undo, and on phones the floating search bar,
  configurable swipes, selection mode and the Compose button.
- **Outlook-style** — for people who live in Outlook: the blue header, an app bar,
  a ribbon (New mail, Delete, Archive, Reply, Flag, Pin, Snooze…), a folder pane,
  the message list grouped by date with Focused / Other, expandable
  conversations, hover quick actions, right-click menus, drag to folders, Sweep,
  a reading pane (right, bottom or off), search refiners and query syntax
  (`from:`, `hasattachments:yes`, `isread:no`…), Outlook keyboard shortcuts and
  `Ctrl+Z` undo, and on phones Focused/Other, configurable swipes, action sheets
  and the round New mail button.

Tabs and Focused/Other use a category on each conversation: bulk mail (a
`List-Unsubscribe` header) is Promotions, social networks are Social, automated
senders (`no-reply@`, `notifications@`…) and mail only ever sent to a
notifications-style inbox are Updates, and everything else is Primary / Focused.
This is a guess from the mail itself. When it is wrong, correct it from the
conversation's menu: **Move to tab → Primary / Promotions / Social / Updates**
(default layout), **Move to Primary / …** (Gmail) or **Move to Focused / Other**
(Outlook). A correction is per sender and per user: all of that sender's mail goes
to the tab you picked, for you only, from then on. Group conversations follow
their headers and inbox and can't be corrected.

All three show the same mail and the same pages (templates, sequences, settings,
admin); only the layout and look change. Every layout has a light and a dark mode.

Each layout links the same pages: **Mail** (the [mailbox](mailbox-state.md#conventional-mailbox-ui)
at `/mail`), **Lists** and **Campaigns**
([Newsletters](newsletters.md)), and for admins **Automations**
([Automations](automations.md)), **Audit log** ([Audit log](audit-log.md)) and
**Contact data** (subject-access requests and erasure, see
[Privacy and retention](newsletters.md#privacy-and-retention)). The default layout lists them in the navigation rail, the
Gmail layout in its apps grid, the Outlook layout in its app launcher. The
robot button in each layout's header opens the [mail agent](agent.md#in-app-panel)
(⌘J / Ctrl+J), and admins see the sending-paused banner above every layout.

## Star, pin, archive and snooze

These work in every layout and use the same state as the
[mailbox at `/mail`](mailbox-state.md#rows-in-the-inbox-list), JMAP and the MCP
tools. **Star and pin are yours**; **archive, snooze and Trash are shared** by
everyone who can see the inbox: archiving a conversation moves it out of the
inbox for your teammates too, and out of `/mail`'s Inbox.

| Action  | Gmail name | Outlook name | What it does                                                     |
| ------- | ---------- | ------------ | ---------------------------------------------------------------- |
| Star    | Star       | Flag         | Marks the conversation; it shows under **Starred** / **Flagged** |
| Pin     | Pin        | Pin          | Keeps the conversation at the top of your inbox                  |
| Archive | Archive    | Archive      | Moves it out of the inbox. **New mail brings it back**           |
| Snooze  | Snooze     | Snooze       | Hides it until the chosen time, then it returns to the inbox     |

Folders: **Inbox**, **Starred**, **Snoozed**, **Sent** (conversations you have
written to), **Drafts**, **Sequenced**, **Archive**, **Trash** (Gmail) / **Deleted
Items** (Outlook), and one entry per inbox address (a "label" in the Gmail layout,
a folder in the Outlook layout).

## Trash

**Delete** moves a conversation to Trash, with an **Undo** button. Like archive,
Trash is shared by the inbox's members: the conversation disappears from their
other folders too (and from `/mail`'s), and new mail in that conversation brings
it back to the inbox.

**Undo** puts back exactly what the action changed, message by message, and
nothing else ([how](mailbox-state.md#changing-a-row)).

Inside Trash:

- **Restore** puts the conversation back where it was.
- **Delete forever** (admins only) removes the person and **all of their mail, for
  everyone** on the workspace. It asks first and can't be undone.
- **Empty Trash** (admins only) does Delete forever for every person in Trash,
  after asking.
- Group conversations (several outside participants) can't be deleted forever.
  They can only be restored, or left in Trash; Empty Trash leaves them there and
  says how many it skipped.

## Undo Send

Every Send button (new mail, reply, reply all, forward and the chat quick reply)
holds the message for a few seconds with a **Sending… Undo** notice. The composer
closes at once. **Undo** reopens it with everything you wrote, attachments
included; if the send fails, it reopens with the error. The draft is kept until
the message has really gone. Once the delay is over the message is on its way,
and a late click on **Undo** does nothing. A new message (or a reply to the same
message) opened during the delay starts empty, and a draft you save there
meanwhile is not removed when the first message goes.

If you leave a chat conversation before its quick reply comes back (you pressed
**Undo**, or the send failed), the message is kept as a draft on that
conversation and the notice says so; opening the conversation again puts it back
in the box. Attachments are kept only until the tab is reloaded.

Choose the delay under **Settings → Sending** (default layout), in the Gmail
layout's quick settings, or in the Outlook layout's settings: Off, 5, 10, 20 or 30
seconds (5 by default). The message waits in your browser, so keep the tab open
until it has gone; closing the tab during the delay asks first.

Sending again after a failed send never sends a second copy: in every layout a
message keeps one [idempotency key](users-and-api-keys.md#retrying-a-send-safely)
across its attempts, and a Gmail-layout forward one per recipient, so its retry
skips the recipients it already reached. Gmail and Outlook layout replies go to
the sender they show ([Replying](inboxes.md#replying)).

## Settings follow your account

Your layout settings are saved to your account, not to one browser, so they are
the same on every computer and phone you sign in on: in the default layout the
rail being collapsed, the width of the conversation list, the inbox sort and
"Hide signatures in chat"; in the Gmail and Outlook layouts the reading pane,
density, inbox type, tabs, swipe actions, favorites and collapsed folders. The
Undo Send delay is shared by all three layouts. Settings that older versions kept
only in the browser are not carried over: set them again once and they follow
your account from then on.

Two things stay on each device: whether you dismissed the push-notification prompt,
and recent searches.

## Previewing a layout

Add `?ui=gmail`, `?ui=outlook` or `?ui=default` to any URL to try a layout in that
browser tab without changing your saved choice. Picking a layout in Settings clears
the preview.

## API

| Endpoint                                                         | Use                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/user/preferences`                                      | `{ uiTheme, colorMode, density }` for the signed-in user                                                                                                                                                                             |
| `PATCH /api/user/preferences`                                    | Change any of them                                                                                                                                                                                                                   |
| `PATCH /api/mail-state`                                          | Star, pin, archive, snooze or trash up to 100 rows: `{ items: [{ type: "person" \| "group", id }], starred?, pinned?, archived?, snoozedUntil?, trashed? }` (unix seconds; `null` wakes). Answers `{ data, undo }`                   |
| `GET /api/people/grouped?folder=&category=&from=&hasAttachment=` | `all` (default, everything not in Trash), `inbox`, `starred`, `snoozed`, `archive`, `sent`, `trash`. Rows carry `starred`, `pinned`, `archivedAt`, `snoozedUntil`, `trashedAt`, `hasSent`, `latestSubject`, `snippet` and `category` |
| `GET /api/people/grouped/ids`                                    | Every row matching the same filters (up to 5000), for whole-folder actions such as Mark all as read, Select all N and Empty Trash                                                                                                    |
| `PUT /api/people/category`                                       | `{ senders: [email], category }` moves senders to a tab for the signed-in user; `category: null` removes the correction                                                                                                              |

Preferences live in `user_preferences` and tab corrections in
`category_overrides` (migration `0087`). Row state is the fork's per-message
state, plus `user_row_pins` for pins (migration `0089`); see
[Rows in the inbox list](mailbox-state.md#rows-in-the-inbox-list). Upstream's
`mail_item_states` table is not used.

## For contributors

Colours, fonts, radii and shadows are CSS variables in `src/index.css`, keyed off
`data-ui` and `data-mode` on `<html>`. Components use the semantic Tailwind names
(`bg-card`, `text-text-secondary`, `bg-accent` …), never hex values, so a page works
in every layout and mode. The Gmail and Outlook layouts live in `src/themes/gmail/`
and `src/themes/outlook/`; `src/themes/types.ts` is the contract a layout implements.
