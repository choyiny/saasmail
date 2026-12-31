// e2e/support/reset-db.ts
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

// Playwright always runs tests from the repo root, so process.cwd() is reliable.
const REPO_ROOT = process.cwd();
const WRANGLER = resolve(REPO_ROOT, "node_modules/wrangler/bin/wrangler.js");

/** Run wrangler without a shell, so no argument is ever parsed as a command. */
function wrangler(args: string[], stdio: "inherit" | "pipe"): void {
  execFileSync(process.execPath, [WRANGLER, ...args], {
    cwd: REPO_ROOT,
    stdio,
  });
}

/**
 * Read the D1 database name from wrangler.jsonc by scanning for the
 * "database_name" key.  Avoids full JSONC parsing (which is complicated by
 * double-slash sequences inside string values such as URLs).
 * Falls back to "saasmail-db" when the file is absent or unparseable.
 */
function getDbName(): string {
  try {
    const raw = readFileSync(resolve(REPO_ROOT, "wrangler.jsonc"), "utf-8");
    // Match: "database_name": "some-value"
    const match = raw.match(/"database_name"\s*:\s*"([^"]+)"/);
    if (match?.[1]) return match[1];
  } catch {
    // ignore
  }
  return "saasmail-db";
}

/**
 * Full reset: drop local D1 state, re-apply migrations, seed SQL.
 * Only safe to call BEFORE the dev server is running (else miniflare holds file locks).
 * Used by globalSetup.
 */
export function wipeAndSeed(): void {
  // Delete the entire local D1 state dir so migrations start from scratch.
  rmSync(resolve(REPO_ROOT, ".wrangler/state/v3/d1"), {
    recursive: true,
    force: true,
  });

  const dbName = getDbName();

  wrangler(["d1", "migrations", "apply", dbName, "--local"], "inherit");

  wrangler(
    ["d1", "execute", dbName, "--local", "--file=seeds/e2e.sql"],
    "inherit",
  );
}

/**
 * Soft reset: re-runs seeds/e2e.sql (which DELETEs then INSERTs) against the
 * live miniflare instance. Safe while the dev server is running.
 * Used by each spec file's beforeAll.
 */
export function truncateAndReseed(): void {
  const dbName = getDbName();
  wrangler(
    ["d1", "execute", dbName, "--local", "--file=seeds/e2e.sql"],
    "pipe",
  );
}

/**
 * Wipe only BetterAuth user/session/account tables while leaving inboxes,
 * people, and emails intact.  Safe to call while the dev server is running
 * (uses `wrangler d1 execute --local --command`).
 * Used by auth.spec.ts beforeAll to give the setup-wizard a clean slate.
 */
export function wipeUsers(): void {
  const dbName = getDbName();
  // Delete in dependency order: child tables first, then parent tables.
  // `sessions`, `accounts`, `passkeys`, `verifications` all cascade from
  // `users` via ON DELETE CASCADE, but we DELETE them explicitly to be safe
  // and to avoid any FK constraint issues in SQLite's strict mode.
  const sql = [
    "DELETE FROM oauth_access_tokens",
    "DELETE FROM oauth_refresh_tokens",
    "DELETE FROM oauth_consents",
    "DELETE FROM oauth_clients",
    "DELETE FROM passkeys",
    "DELETE FROM verifications",
    "DELETE FROM accounts",
    "DELETE FROM sessions",
    "DELETE FROM users",
    // Also clear any outstanding invitations so no stale tokens linger.
    "DELETE FROM invitations",
  ].join("; ");

  wrangler(["d1", "execute", dbName, "--local", `--command=${sql}`], "pipe");
}
