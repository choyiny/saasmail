import type { MailDomain, MailDomains } from "@/lib/api";
import { cn } from "@/lib/utils";

const DOCS =
  "https://github.com/choyiny/saasmail/blob/main/docs/inboxes.md#several-domains";

function statusOf(d: MailDomain): { text: string; title: string } {
  if (d.source === "mailbox")
    return {
      text: "Connected mailbox",
      title: "Mail comes from a connected Google or Microsoft mailbox.",
    };
  if (d.source === "inbox")
    return {
      text: "Not set up",
      title:
        "An inbox uses this domain, but it isn't in the list of domains set up for this instance.",
    };
  if (!d.receives)
    return {
      text: "Sends only",
      title: "Mail to this domain is not delivered to saasmail.",
    };
  if (d.sends === null)
    return {
      text: "Receives",
      title: "Verify the domain with your email provider to send from it.",
    };
  return d.sends
    ? { text: "Receives and sends", title: "Set up for both directions." }
    : {
        text: "Receives only",
        title: "Not set up for sending with Cloudflare.",
      };
}

/** Which domains this instance is set up for, and how to add another. */
export default function MailDomainList({
  mailDomains: { managedBy, domains },
}: {
  mailDomains: MailDomains;
}) {
  const docsLink = (
    <a
      href={DOCS}
      target="_blank"
      rel="noreferrer"
      className="text-text-secondary underline underline-offset-2 hover:text-text-primary"
    >
      How domains work
    </a>
  );
  const code = "rounded bg-bg-muted px-1.5 py-0.5 font-mono text-[11px]";

  return (
    <section
      aria-label="Domains"
      data-testid="mail-domains"
      className="rounded-2xl border border-border bg-card p-4 shadow-card"
    >
      <div className="font-label mb-2 text-text-tertiary">Domains</div>
      {managedBy !== null && domains.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-2">
          {domains.map((d) => {
            const status = statusOf(d);
            return (
              <li
                key={d.domain}
                className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5"
              >
                <span className="font-mono text-xs text-text-primary">
                  {d.domain}
                </span>
                <span
                  title={status.title}
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-medium",
                    d.source === "inbox"
                      ? "bg-bg-muted text-text-tertiary"
                      : "bg-accent-subtle text-accent-subtle-fg",
                  )}
                >
                  {status.text}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs leading-relaxed text-text-tertiary">
        {managedBy === "cli" && (
          <>
            {domains.length === 0 && "No domains are set up yet. "}
            To add one, run{" "}
            <code className={code}>
              npx saasmail domains add example.com
            </code>{" "}
            in your terminal, then reload this page.{" "}
          </>
        )}
        {managedBy === "config" && (
          <>
            This list comes from <code className={code}>MAIL_DOMAINS</code> in
            your <code className={code}>wrangler.jsonc</code>. Add a domain
            there and deploy.{" "}
          </>
        )}
        {managedBy === null &&
          "saasmail hasn't been told which domains this instance handles, so any address can be entered. List your domains to pick from them instead. "}
        {docsLink}
      </p>
    </section>
  );
}
