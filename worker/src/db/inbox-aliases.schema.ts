import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

/**
 * Extra addresses that deliver into an existing inbox.
 *
 * `alias` is the primary key, so an address feeds exactly one inbox. Both
 * columns are stored lowercased. `inbox` is an address rather than a foreign
 * key because `sender_identities` is sparse; adding an alias creates that row,
 * and it is kept for as long as the inbox has aliases.
 */
export const inboxAliases = sqliteTable(
  "inbox_aliases",
  {
    alias: text("alias").primaryKey(),
    inbox: text("inbox").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("inbox_aliases_inbox_idx").on(table.inbox)],
);
