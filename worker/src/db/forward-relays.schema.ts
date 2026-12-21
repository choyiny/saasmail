import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * One row per forwarded copy sent in "relay" mode: the capability that lets
 * the forward destination answer the original message through this instance.
 *
 * `token` is the secret half of the copy's Reply-To address
 * (`inbox+r<token>@domain`). It is lowercase letters and digits only, because
 * inbound recipient addresses are lowercased before anything reads them — an
 * `emails.id` (nanoid, case-sensitive) cannot ride in an address.
 *
 * `destination` is the address the copy was sent to. A reply is honoured only
 * while the inbox still forwards there, so changing or clearing the inbox's
 * forward destination revokes every reply address issued for the old one.
 */
export const forwardRelays = sqliteTable(
  "forward_relays",
  {
    token: text("token").primaryKey(),
    /** The inbound `emails.id` the forwarded copy was made from. */
    emailId: text("email_id").notNull(),
    /** Canonical (lowercased) inbox the message arrived at. */
    inbox: text("inbox").notNull(),
    /** Canonical (lowercased) address the copy was forwarded to. */
    destination: text("destination").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("forward_relays_email_idx").on(table.emailId)],
);

/**
 * Every reply that reached a reply address and got as far as being claimed:
 * the dedupe key and the audit trail.
 *
 * The row is inserted BEFORE the relayed reply is sent, keyed on the Message-ID
 * of the destination's reply, so a second delivery of that same message finds
 * the claim and sends nothing. `outcome` then records what became of it.
 */
export const forwardRelayReplies = sqliteTable(
  "forward_relay_replies",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull(),
    /** Message-ID of the destination's reply, or a content hash without one. */
    sourceMessageId: text("source_message_id").notNull(),
    /** Who the reply came from (the forward destination). */
    fromAddress: text("from_address").notNull(),
    /** pending (claimed, send in flight) | sent | rejected | dropped. */
    outcome: text("outcome").notNull().default("pending"),
    /** Why, for a rejected or dropped reply. */
    reason: text("reason"),
    /** The `sent_emails.id` this reply became, once sent. */
    sentEmailId: text("sent_email_id"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("forward_relay_replies_source_unique").on(
      table.sourceMessageId,
    ),
    index("forward_relay_replies_token_idx").on(table.token),
  ],
);
