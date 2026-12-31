import { desc } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { gmailAccounts } from "../db/gmail-accounts.schema";
import { installState } from "../db/install-state.schema";
import { outlookAccounts } from "../db/outlook-accounts.schema";
import { senderIdentities } from "../db/sender-identities.schema";

export type MailDomain = {
  domain: string;
  /** Cloudflare Email Routing delivers its mail here, as far as we were told. */
  receives: boolean;
  /** Set up for sending; null when only the outbound provider knows. */
  sends: boolean | null;
  /**
   * How the domain is known: set up with the `saasmail` CLI, listed in the
   * `MAIL_DOMAINS` var, the domain of a connected Google or Microsoft mailbox,
   * or only through an inbox that already uses it.
   */
  source: "cli" | "config" | "mailbox" | "inbox";
};

export type MailDomains = {
  /**
   * Who keeps the list. Null when nobody does (deployed by hand without
   * `MAIL_DOMAINS`): any domain is then accepted, since we cannot tell.
   */
  managedBy: "cli" | "config" | null;
  domains: MailDomain[];
};

export function domainOf(address: string): string {
  return address
    .slice(address.lastIndexOf("@") + 1)
    .trim()
    .toLowerCase();
}

/** The CLI's list from the install manifest; null when it never wrote one. */
function parseManifest(json: string | null | undefined): MailDomain[] | null {
  if (!json) return null;
  try {
    const list = (JSON.parse(json) as { domains?: unknown }).domains;
    if (!Array.isArray(list)) return null;
    return list.flatMap((d: Partial<MailDomain> | null) =>
      typeof d?.domain === "string" && d.domain
        ? [
            {
              domain: d.domain.toLowerCase(),
              receives: d.receives === true,
              sends: typeof d.sends === "boolean" ? d.sends : null,
              source: "cli" as const,
            },
          ]
        : [],
    );
  } catch {
    return null;
  }
}

export async function listMailDomains(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: DrizzleD1Database<any>,
  mailDomainsVar: string | undefined,
): Promise<MailDomains> {
  const [states, gmail, outlook, identities] = await Promise.all([
    db
      .select({ manifestJson: installState.manifestJson })
      .from(installState)
      .orderBy(desc(installState.updatedAt))
      .limit(1),
    db.select({ email: gmailAccounts.emailAddress }).from(gmailAccounts),
    db.select({ email: outlookAccounts.emailAddress }).from(outlookAccounts),
    db.select({ email: senderIdentities.email }).from(senderIdentities),
  ]);
  const cli = parseManifest(states[0]?.manifestJson);
  const config = (mailDomainsVar ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((d) => d.toLowerCase());

  // The first source to name a domain describes it.
  const byDomain = new Map<string, MailDomain>();
  const add = (d: MailDomain) => {
    if (d.domain && !byDomain.has(d.domain)) byDomain.set(d.domain, d);
  };
  cli?.forEach(add);
  for (const domain of config)
    add({ domain, receives: true, sends: null, source: "config" });
  for (const { email } of [...gmail, ...outlook])
    add({
      domain: domainOf(email),
      receives: false,
      sends: null,
      source: "mailbox",
    });
  for (const { email } of identities)
    add({
      domain: domainOf(email),
      receives: false,
      sends: null,
      source: "inbox",
    });

  return {
    managedBy: cli ? "cli" : config.length > 0 ? "config" : null,
    domains: [...byDomain.values()].sort((a, b) =>
      a.domain.localeCompare(b.domain),
    ),
  };
}

/**
 * Why `address` cannot be used, or null when it can. An alias needs a domain
 * whose mail Cloudflare delivers here; an inbox may also be send-only or read
 * a connected mailbox, so any listed domain will do.
 */
export function domainProblem(
  { managedBy, domains }: MailDomains,
  address: string,
  use: "inbox" | "alias",
): string | null {
  if (managedBy === null) return null;
  const domain = domainOf(address);
  const known = domains.find((d) => d.domain === domain);
  if (known && (use === "inbox" || known.receives)) return null;
  const what = known
    ? `saasmail is not set up to receive mail for ${domain}.`
    : `${domain} is not set up on this instance.`;
  return managedBy === "cli"
    ? `${what} Set it up with: npx saasmail domains add ${domain}`
    : `${what} Add it to MAIL_DOMAINS in wrangler.jsonc and deploy.`;
}
