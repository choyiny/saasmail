import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { inboxAliases } from "../db/inbox-aliases.schema";

/**
 * The inbox mail for `address` belongs to: the inbox it is an alias of, or
 * the address itself. Always lowercased. Aliases never point at another
 * alias (the admin API refuses it), so one lookup is enough.
 */
export async function resolveInboxAlias(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: DrizzleD1Database<any>,
  address: string,
): Promise<string> {
  const normalized = address.trim().toLowerCase();
  const [row] = await db
    .select({ inbox: inboxAliases.inbox })
    .from(inboxAliases)
    .where(eq(inboxAliases.alias, normalized))
    .limit(1);
  return row?.inbox ?? normalized;
}
