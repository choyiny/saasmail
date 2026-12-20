// Package mode keeps every installation under ~/.postyard/<slug>/ (state, lock, generated wrangler.jsonc).
import { cpSync, existsSync, readdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { UsageError } from "./status.ts";
import { listStates, type InstallState } from "./state.ts";

/** The installer's state directory name; `.saasmail` is read while it is the only one present. */
export const STATE_DIR = ".postyard";
export const LEGACY_STATE_DIR = ".saasmail";

/** A legacy state directory to move to its new place before the next write. */
export type StateMove = { from: string; to: string };

/** Where state is read from, and the move still owed when that is the legacy directory. */
export type StateRoot = { dir: string; move: StateMove | null };

// Installs made before the rename keep their state in .saasmail (docs/updating.md, "Renamed from saasmail").
/** `primary`, unless only `legacy` exists: then `legacy`, to be moved to `primary` on the next write. */
export function stateRoot(primary: string, legacy: string): StateRoot {
  if (!existsSync(primary) && existsSync(legacy))
    return { dir: legacy, move: { from: legacy, to: primary } };
  return { dir: primary, move: null };
}

/** `POSTYARD_HOME`, else `SAASMAIL_HOME`, else `~/.postyard` (or `~/.saasmail` while only it exists). */
export function postyardHome(
  env: Record<string, string | undefined>,
  userHome: string = homedir(),
): StateRoot {
  const set = env.POSTYARD_HOME || env.SAASMAIL_HOME;
  if (set) return { dir: set, move: null };
  return stateRoot(join(userHome, STATE_DIR), join(userHome, LEGACY_STATE_DIR));
}

/** What the person is told while state is read from the legacy directory. */
export const stateMoveNotice = (m: StateMove) =>
  `Reading installer state from ${m.from}. The next install or upgrade moves it to ${m.to} and keeps a copy in ${m.from}.bak.`;

/**
 * Moves the legacy directory to its new place (a rename, so modes and contents stay as they
 * were) and leaves a copy next to the old path as `<from>.bak` (or `<from>.bak-<n>` when taken).
 * Returns the copy's path. Throws, changing nothing, when the new place already exists.
 */
export function moveLegacyState(m: StateMove): string {
  if (existsSync(m.to))
    throw new Error(
      `${m.from} and ${m.to} both exist: keep one of them and run the command again. Nothing was changed.`,
    );
  let backup = `${m.from}.bak`;
  for (let n = 2; existsSync(backup); n++) backup = `${m.from}.bak-${n}`;
  // Back up first: if the copy fails, nothing has moved yet.
  cpSync(m.from, backup, { recursive: true, preserveTimestamps: true });
  renameSync(m.from, m.to);
  return backup;
}

export function installDir(home: string, slug: string): string {
  return join(home, slug);
}

/** Each subdirectory of `home` holding exactly one state file. Read-only. */
export function listInstalls(
  home: string,
): { slug: string; state: InstallState }[] {
  if (!existsSync(home)) return [];
  const out: { slug: string; state: InstallState }[] = [];
  for (const e of readdirSync(home, { withFileTypes: true })) {
    if (!e.isDirectory()) continue; // files, dangling symlinks
    const states = listStates(join(home, e.name));
    if (states.length === 1) out.push({ slug: e.name, state: states[0]! });
  }
  out.sort((a, b) => (a.slug < b.slug ? -1 : 1));
  return out;
}

/** The install called `name`, or the only one when no name is given. */
export function pickInstall(
  home: string,
  name: string | undefined,
): { slug: string; state: InstallState } {
  const all = listInstalls(home);
  if (name !== undefined) {
    const hit = all.find((i) => i.slug === name);
    if (!hit)
      throw new UsageError(`No Postyard install named ${name} in ${home}.`);
    return hit;
  }
  if (all.length === 0) throw new UsageError(`No Postyard install in ${home}.`);
  if (all.length > 1) {
    throw new UsageError(several(all));
  }
  return all[0]!;
}

const several = (xs: { slug: string }[]) =>
  `Several installs: ${xs.map((i) => i.slug).join(", ")}. Pass --name.`;

/**
 * The install `install --resume` continues: `name`, else the only unfinished one (or, with none
 * unfinished, the only install). Never a directory outside an install.
 */
export function pickResumable(
  home: string,
  name: string | undefined,
): { slug: string; state: InstallState } {
  const all = listInstalls(home);
  if (name !== undefined) {
    const hit = all.find((i) => i.slug === name);
    if (!hit)
      throw new UsageError(`No Postyard install named ${name} in ${home}.`);
    return hit;
  }
  const unfinished = all.filter((i) => i.state.status !== "installed");
  const candidates = unfinished.length > 0 ? unfinished : all;
  if (candidates.length === 0)
    throw new UsageError(`No Postyard install to resume in ${home}.`);
  if (candidates.length > 1) throw new UsageError(several(candidates));
  return candidates[0]!;
}
