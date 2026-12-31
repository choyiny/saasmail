import { useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { addInboxAlias, removeInboxAlias, type AdminInbox } from "@/lib/api";

interface InboxAliasesProps {
  inbox: AdminInbox;
  onChange: (aliases: string[]) => void;
}

/**
 * The extra addresses that deliver into an inbox, shown under its own.
 * Adding and removing save immediately, like the rest of the table.
 */
export default function InboxAliases({ inbox, onChange }: InboxAliasesProps) {
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (inbox.aliasOf) {
    return (
      <p
        data-testid="inbox-alias-of"
        className="mt-1 pl-9 text-[11px] leading-relaxed text-text-tertiary"
      >
        Alias of <span className="font-mono">{inbox.aliasOf}</span>. New mail
        goes there; earlier mail stays here.
      </p>
    );
  }

  async function run(action: () => Promise<{ aliases: string[] }>) {
    setBusy(true);
    setError(null);
    try {
      onChange((await action()).aliases);
      return true;
    } catch (err) {
      setError(
        err instanceof Error && err.message.trim() !== ""
          ? err.message
          : "Couldn't save. Please try again.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  function close() {
    setAdding(false);
    setValue("");
    setError(null);
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const alias = value.trim().toLowerCase();
    if (await run(() => addInboxAlias(inbox.email, alias))) close();
  }

  function handleRemove(alias: string) {
    if (
      !window.confirm(
        `Remove alias "${alias}"? New mail to it will no longer arrive in ${inbox.email}.`,
      )
    ) {
      return;
    }
    void run(() => removeInboxAlias(inbox.email, alias));
  }

  return (
    <div className="mt-1 pl-9">
      <div className="flex max-w-[280px] flex-wrap items-center gap-1">
        {inbox.aliases.map((alias) => (
          <span
            key={alias}
            data-testid="inbox-alias"
            className="inline-flex h-6 max-w-full items-center gap-1 rounded-md bg-bg-muted pl-2 pr-0.5 font-mono text-[11px] text-text-secondary"
          >
            <span className="truncate">{alias}</span>
            <button
              type="button"
              onClick={() => handleRemove(alias)}
              disabled={busy}
              aria-label={`Remove alias ${alias}`}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-text-tertiary hover:text-destructive disabled:opacity-50"
            >
              <X size={11} />
            </button>
          </span>
        ))}
        {!adding && (
          <button
            type="button"
            data-testid="inbox-alias-add"
            onClick={() => setAdding(true)}
            aria-label={`Add alias to ${inbox.email}`}
            className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-text-tertiary hover:bg-bg-muted hover:text-text-primary"
          >
            <Plus size={11} />
            Add alias
          </button>
        )}
      </div>
      {adding && (
        <form onSubmit={handleAdd} className="mt-1 w-[260px]">
          <div className="flex items-center gap-1">
            <input
              type="email"
              required
              autoFocus
              value={value}
              onChange={(e) => setValue(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") close();
              }}
              placeholder="hello@another-domain.com"
              aria-label={`New alias for ${inbox.email}`}
              aria-invalid={error ? true : undefined}
              data-testid="inbox-alias-input"
              className="h-8 min-w-0 flex-1 rounded-lg border border-border-strong bg-card px-2 font-mono text-xs text-text-primary placeholder:text-text-tertiary focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15"
            />
            <button
              type="submit"
              disabled={busy || value.trim() === ""}
              className="inline-flex h-8 items-center rounded-lg bg-accent px-2.5 text-xs font-medium text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
            >
              {busy ? <Loader2 size={12} className="animate-spin" /> : "Add"}
            </button>
            <button
              type="button"
              onClick={close}
              aria-label="Cancel adding alias"
              className="flex h-8 w-7 shrink-0 items-center justify-center rounded-lg text-text-tertiary hover:text-text-primary"
            >
              <X size={13} />
            </button>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-text-tertiary">
            Mail to this address will arrive in {inbox.email}. Replies go out
            from {inbox.email}.
          </p>
        </form>
      )}
      {error && (
        <p
          role="alert"
          data-testid="inbox-alias-error"
          className="mt-1 w-[260px] text-xs leading-relaxed text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}
