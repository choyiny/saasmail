// The public installation document a deployed worker serves. Workers deployed before the rename
// serve it only at /.well-known/saasmail (docs/updating.md, "Renamed from saasmail").
export const WELL_KNOWN_PATH = "/.well-known/postyard";
export const LEGACY_WELL_KNOWN_PATH = "/.well-known/saasmail";

export type WellKnownAnswer = {
  /** The URL that gave this answer. */
  url: string;
  status: number;
  ok: boolean;
  text: string;
};

const isJsonObject = (text: string) => {
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v);
  } catch {
    return false;
  }
};

async function get(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number,
): Promise<WellKnownAnswer> {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  return { url, status: res.status, ok: res.ok, text: await res.text() };
}

/**
 * `/.well-known/postyard`, unless it fails or answers anything but HTTP 200 with a JSON object
 * (an older worker answers unknown paths with the web app): then `/.well-known/saasmail`, whose
 * answer (or error) is returned as it is.
 */
export async function fetchWellKnown(
  fetchImpl: typeof fetch,
  baseUrl: string,
  timeoutMs = 10_000,
): Promise<WellKnownAnswer> {
  try {
    const first = await get(
      fetchImpl,
      `${baseUrl}${WELL_KNOWN_PATH}`,
      timeoutMs,
    );
    if (first.status === 200 && isJsonObject(first.text)) return first;
  } catch {
    // An older worker, or no answer at all: the legacy path says which.
  }
  return get(fetchImpl, `${baseUrl}${LEGACY_WELL_KNOWN_PATH}`, timeoutMs);
}
