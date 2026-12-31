import { useRef, useState } from "react";
import type { MailDomain, MailDomains } from "@/lib/api";
import { cn } from "@/lib/utils";

interface AddressInputProps {
  /** The full address, or "" when nothing has been entered. */
  value: string;
  onChange: (address: string) => void;
  mailDomains: MailDomains;
  /** Offer only domains whose mail is delivered here (aliases). */
  receivingOnly?: boolean;
  onEscape?: () => void;
  autoFocus?: boolean;
  placeholder?: string;
  label: string;
  testId: string;
  /** Height and text size, shared by both halves. */
  className?: string;
}

const split = (address: string): [local: string, domain: string] => {
  const at = address.lastIndexOf("@");
  return at === -1
    ? [address, ""]
    : [address.slice(0, at), address.slice(at + 1).toLowerCase()];
};

export function isCompleteAddress(address: string): boolean {
  const [local, domain] = split(address.trim());
  return local !== "" && domain !== "";
}

const NOTE: Partial<Record<MailDomain["source"], string>> = {
  mailbox: "connected mailbox",
  inbox: "not set up",
};
const optionLabel = (d: MailDomain) => {
  const note = NOTE[d.source] ?? (d.receives ? null : "sends only");
  return note ? `${d.domain} (${note})` : d.domain;
};

/**
 * An email address on one of this instance's domains: the part before the @
 * is typed and the domain is picked. Where nothing lists the domains, it is a
 * plain email field.
 */
export default function AddressInput({
  value,
  onChange,
  mailDomains,
  receivingOnly = false,
  onEscape,
  autoFocus,
  placeholder,
  label,
  testId,
  className,
}: AddressInputProps) {
  const selectRef = useRef<HTMLSelectElement>(null);
  const [picked, setPicked] = useState("");
  const [unknown, setUnknown] = useState<string | null>(null);
  const field =
    "min-w-0 border-border-strong bg-card px-3 text-text-primary shadow-card transition-[border-color,box-shadow] placeholder:text-text-tertiary hover:border-text-tertiary/60 focus:relative focus:z-10 focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15";
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onEscape?.();
  };

  if (mailDomains.managedBy === null) {
    return (
      <input
        type="email"
        required
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        onKeyDown={onKeyDown}
        placeholder={
          placeholder?.includes("@")
            ? placeholder
            : `${placeholder}@example.com`
        }
        aria-label={label}
        data-testid={testId}
        className={cn(field, "w-full flex-1 rounded-lg border", className)}
      />
    );
  }

  const options = mailDomains.domains.filter(
    (d) => !receivingOnly || d.receives,
  );
  const [local, typedDomain] = split(value);
  const domain =
    [typedDomain, picked].find((d) => options.some((o) => o.domain === d)) ??
    options[0]?.domain ??
    "";
  const emit = (l: string, d: string) => onChange(l === "" ? "" : `${l}@${d}`);

  function handleLocal(text: string) {
    setUnknown(null);
    if (!text.includes("@")) return emit(text.trim(), domain);
    // A whole address was pasted: take it apart.
    const [l, d] = split(text.trim());
    if (options.some((o) => o.domain === d)) {
      setPicked(d);
      emit(l, d);
    } else {
      if (d !== "") setUnknown(d);
      emit(l, domain);
    }
  }

  return (
    <div className="min-w-0 flex-1">
      <div className="flex">
        <input
          type="text"
          required
          autoFocus={autoFocus}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          value={local}
          onChange={(e) => handleLocal(e.currentTarget.value)}
          onKeyDown={(e) => {
            onKeyDown(e);
            // Typing on past the @ picks the domain by its first letters.
            if (e.key === "@") {
              e.preventDefault();
              selectRef.current?.focus();
            }
          }}
          disabled={options.length === 0}
          placeholder={placeholder}
          aria-label={label}
          data-testid={testId}
          className={cn(field, "flex-1 rounded-l-lg border", className)}
        />
        <span
          aria-hidden
          className={cn(
            "-ml-px flex items-center border border-border-strong bg-bg-subtle px-2 text-text-tertiary",
            className,
          )}
        >
          @
        </span>
        <select
          ref={selectRef}
          value={domain}
          onChange={(e) => {
            setUnknown(null);
            setPicked(e.currentTarget.value);
            emit(local, e.currentTarget.value);
          }}
          onKeyDown={onKeyDown}
          disabled={options.length === 0}
          aria-label={`${label}: domain`}
          data-testid={`${testId}-domain`}
          className={cn(
            field,
            "-ml-px max-w-[60%] rounded-r-lg border bg-bg-subtle",
            className,
          )}
        >
          {options.length === 0 && <option value="">No domains yet</option>}
          {options.map((o) => (
            <option key={o.domain} value={o.domain}>
              {optionLabel(o)}
            </option>
          ))}
        </select>
      </div>
      {unknown && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {unknown} isn&apos;t{" "}
          {receivingOnly ? "set up to receive mail" : "set up"} here. Pick a
          domain from the list, or add it first.
        </p>
      )}
    </div>
  );
}
