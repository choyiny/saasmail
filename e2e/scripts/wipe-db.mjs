// e2e/scripts/wipe-db.mjs
// Run BEFORE `playwright test` so the dev server starts against a clean DB.
// Usage: node e2e/scripts/wipe-db.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../..");
const WRANGLER = resolve(REPO_ROOT, "node_modules/wrangler/bin/wrangler.js");

/** Run wrangler without a shell, so no argument is ever parsed as a command. */
function wrangler(args) {
  execFileSync(process.execPath, [WRANGLER, ...args], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
}

function getDbName() {
  const raw = readFileSync(resolve(REPO_ROOT, "wrangler.jsonc"), "utf-8");
  const match = raw.match(/"database_name"\s*:\s*"([^"]+)"/);
  return match?.[1] ?? "saasmail-db";
}

const dbName = getDbName();
console.log(`[wipe-db] Using database: ${dbName}`);

rmSync(resolve(REPO_ROOT, ".wrangler/state/v3/d1"), {
  recursive: true,
  force: true,
});
console.log(`[wipe-db] Cleared .wrangler/state/v3/d1`);

wrangler(["d1", "migrations", "apply", dbName, "--local"]);
console.log(`[wipe-db] Migrations applied`);

wrangler(["d1", "execute", dbName, "--local", "--file=seeds/e2e.sql"]);
console.log(`[wipe-db] Seed applied`);
