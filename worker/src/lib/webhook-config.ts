import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { appSettings } from "../db/app-settings.schema";

const WEBHOOK_KEY = "webhook";

/** Optional extra request header, e.g. `Authorization: Bearer <key>`. */
export interface WebhookHeader {
  name: string;
  value: string;
}

export interface WebhookConfig {
  url: string;
  secret: string | null;
  header: WebhookHeader | null;
}

// RFC 9110 token characters.
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

// Headers the webhook sets itself, or that control body framing and the
// connection. A custom header may not replace them, so the signature and the
// body stay trustworthy.
const RESERVED_HEADER_NAMES = new Set([
  "content-type",
  "content-length",
  "content-encoding",
  "user-agent",
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "te",
  "trailer",
  "upgrade",
  "expect",
]);
const RESERVED_HEADER_PREFIXES = ["x-saasmail-", "proxy-"];

/** Returns an error message for an invalid header name, or null when valid. */
export function validateWebhookHeaderName(name: string): string | null {
  if (!HEADER_NAME_RE.test(name)) {
    return "Header name may only contain letters, digits and !#$%&'*+.^_`|~-.";
  }
  const lower = name.toLowerCase();
  if (
    RESERVED_HEADER_NAMES.has(lower) ||
    RESERVED_HEADER_PREFIXES.some((p) => lower.startsWith(p))
  ) {
    return `Header "${name}" is set by the webhook itself and can't be overridden.`;
  }
  return null;
}

/**
 * Returns an error message for an invalid header value, or null when valid.
 * Expects a trimmed value. Only printable ASCII, space and tab are allowed: the
 * value is write-only, so a stray character pasted from a document (a smart
 * quote, a zero-width space) would otherwise break every delivery unseen.
 */
export function validateWebhookHeaderValue(value: string): string | null {
  if (!/^[\t\x20-\x7e]*$/.test(value)) {
    return "Header value may only contain printable ASCII characters (no line breaks or special characters).";
  }
  return null;
}

/** A stored header is used only if it still passes validation. */
function parseHeader(raw: unknown): WebhookHeader | null {
  if (!raw || typeof raw !== "object") return null;
  const { name, value } = raw as { name?: unknown; value?: unknown };
  if (typeof name !== "string" || typeof value !== "string") return null;
  if (!value || validateWebhookHeaderName(name)) return null;
  if (validateWebhookHeaderValue(value)) return null;
  return { name, value };
}

/** Read the single global webhook config. null = unconfigured/disabled/malformed. */
export async function getWebhookConfig(
  db: DrizzleD1Database<any>,
): Promise<WebhookConfig | null> {
  const rows = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, WEBHOOK_KEY))
    .limit(1);
  const raw = rows[0]?.value;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      url?: unknown;
      secret?: unknown;
      header?: unknown;
    };
    const url = typeof parsed.url === "string" ? parsed.url.trim() : "";
    if (!url) return null;
    const secret =
      typeof parsed.secret === "string" && parsed.secret.length > 0
        ? parsed.secret
        : null;
    return { url, secret, header: parseHeader(parsed.header) };
  } catch {
    return null;
  }
}

/** Write the global webhook config. Pass null (or a blank url) to clear/disable. */
export async function setWebhookConfig(
  db: DrizzleD1Database<any>,
  cfg: WebhookConfig | null,
  updatedBy: string | null,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const url = cfg?.url.trim() ?? "";
  const value = url
    ? JSON.stringify({
        url,
        secret: cfg?.secret && cfg.secret.length > 0 ? cfg.secret : null,
        header: cfg?.header ?? null,
      })
    : null;
  await db
    .insert(appSettings)
    .values({ key: WEBHOOK_KEY, value, updatedAt: now, updatedBy })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value, updatedAt: now, updatedBy },
    });
}

/**
 * A settings update. Each optional field: omitted → keep the stored one;
 * null or "" → clear it (for the header, a blank `headerName` removes it).
 */
export interface WebhookUpdate {
  url: string;
  secret?: string | null;
  headerName?: string | null;
  headerValue?: string | null;
}

/** Scheme + host + port, for comparing destinations. Falls back to the raw URL. */
function originOf(url: string): string {
  try {
    const origin = new URL(url).origin;
    return origin === "null" ? url : origin;
  } catch {
    return url;
  }
}

/**
 * Merge an update into the stored config and validate it. Returns the config
 * to save (null = disable), or an error message for a 400.
 */
export function resolveWebhookUpdate(
  existing: WebhookConfig | null,
  update: WebhookUpdate,
): { config: WebhookConfig | null } | { error: string } {
  const url = update.url.trim();
  if (!url) return { config: null };

  const secret =
    update.secret === undefined
      ? (existing?.secret ?? null)
      : update.secret || null;

  const headerName =
    update.headerName === undefined
      ? (existing?.header?.name ?? "")
      : (update.headerName ?? "").trim();
  const keepStoredValue = update.headerValue === undefined;
  const headerValue = keepStoredValue
    ? (existing?.header?.value ?? "")
    : (update.headerValue ?? "").trim();

  if (!headerName) {
    if (headerValue && !keepStoredValue) {
      return { error: "A header name is required when a header value is set." };
    }
    return { config: { url, secret, header: null } };
  }
  const nameError = validateWebhookHeaderName(headerName);
  if (nameError) return { error: nameError };
  if (!headerValue) {
    return { error: "A header value is required when a header name is set." };
  }
  const valueError = validateWebhookHeaderValue(headerValue);
  if (valueError) return { error: valueError };
  // The stored value is a credential; never carry it to a different host.
  if (keepStoredValue && existing && originOf(existing.url) !== originOf(url)) {
    return {
      error:
        "Re-enter the header value when changing the webhook's host, or remove the header.",
    };
  }
  return {
    config: { url, secret, header: { name: headerName, value: headerValue } },
  };
}
