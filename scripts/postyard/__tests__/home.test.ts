import {
  existsSync,
  mkdirSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installDir,
  listInstalls,
  moveLegacyState,
  pickInstall,
  postyardHome,
} from "../home.ts";
import { installationIdOf, resourceNames } from "../names.ts";
import { UsageError } from "../status.ts";
import { newState, statePath, writeState } from "../state.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "postyard-home-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const put = (name: string) => {
  const id = installationIdOf("a".repeat(32), name, "workers.dev");
  const dir = installDir(home, name);
  mkdirSync(dir, { recursive: true });
  writeState(
    dir,
    newState({
      installationId: id,
      accountId: "a".repeat(32),
      inputs: {
        name,
        hostname: null,
        workersDev: true,
        inboundDomains: [],
        provider: "cloudflare",
        sendDomains: [],
        cookiePrefix: "postyard",
      },
      names: resourceNames(name),
      baseUrl: "",
    }),
  );
  return statePath(dir, id);
};

describe("postyardHome", () => {
  it("POSTYARD_HOME overrides, then SAASMAIL_HOME, else ~/.postyard", () => {
    expect(
      postyardHome({ POSTYARD_HOME: "/x/new", SAASMAIL_HOME: "/x/old" }),
    ).toEqual({ dir: "/x/new", move: null });
    expect(postyardHome({ SAASMAIL_HOME: "/x/old" })).toEqual({
      dir: "/x/old",
      move: null,
    });
    expect(postyardHome({}, home)).toEqual({
      dir: join(home, ".postyard"),
      move: null,
    });
  });

  it("reads ~/.saasmail while ~/.postyard is missing, and owes the move", () => {
    mkdirSync(join(home, ".saasmail"));
    expect(postyardHome({}, home)).toEqual({
      dir: join(home, ".saasmail"),
      move: { from: join(home, ".saasmail"), to: join(home, ".postyard") },
    });
    mkdirSync(join(home, ".postyard"));
    expect(postyardHome({}, home)).toEqual({
      dir: join(home, ".postyard"),
      move: null,
    });
  });
});

describe("moveLegacyState", () => {
  it("moves the directory with its modes and leaves a copy as .bak", () => {
    const from = join(home, ".saasmail");
    const to = join(home, ".postyard");
    mkdirSync(join(from, "acme"), { recursive: true, mode: 0o700 });
    writeFileSync(join(from, "acme", "s.json"), "{}\n", { mode: 0o600 });
    expect(moveLegacyState({ from, to })).toBe(`${from}.bak`);
    expect(existsSync(from)).toBe(false);
    expect(readFileSync(join(to, "acme", "s.json"), "utf8")).toBe("{}\n");
    expect(statSync(join(to, "acme", "s.json")).mode & 0o777).toBe(0o600);
    expect(statSync(join(to, "acme")).mode & 0o777).toBe(0o700);
    expect(readFileSync(join(`${from}.bak`, "acme", "s.json"), "utf8")).toBe(
      "{}\n",
    );
    expect(statSync(join(`${from}.bak`, "acme", "s.json")).mode & 0o777).toBe(
      0o600,
    );
  });

  it("a taken .bak gets a number; an existing target changes nothing", () => {
    const from = join(home, ".saasmail");
    const to = join(home, ".postyard");
    mkdirSync(from);
    mkdirSync(`${from}.bak`);
    expect(moveLegacyState({ from, to })).toBe(`${from}.bak-2`);
    mkdirSync(from);
    expect(() => moveLegacyState({ from, to })).toThrow("both exist");
    expect(existsSync(from)).toBe(true);
  });
});

describe("pickInstall", () => {
  it("several installs need --name", () => {
    const a = put("acme");
    const b = put("beta");
    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(a, old, old);
    utimesSync(b, old, old);
    expect(() => pickInstall(home, undefined)).toThrow(UsageError);
    expect(() => pickInstall(home, undefined)).toThrow(
      "Several installs: acme, beta. Pass --name.",
    );
    expect(statSync(a).mtimeMs).toBe(old.getTime());
    expect(statSync(b).mtimeMs).toBe(old.getTime());
    expect(pickInstall(home, "beta").slug).toBe("beta");
  });

  it("one install is picked", () => {
    put("acme");
    expect(pickInstall(home, undefined).slug).toBe("acme");
    expect(listInstalls(home).map((i) => i.slug)).toEqual(["acme"]);
  });

  it("empty home", () => {
    expect(() => pickInstall(home, undefined)).toThrow(
      `No Postyard install in ${home}.`,
    );
    expect(() => pickInstall(join(home, "missing"), undefined)).toThrow(
      UsageError,
    );
  });
});

describe("listInstalls", () => {
  it("skips files and dangling symlinks", () => {
    put("acme");
    writeFileSync(join(home, "note.txt"), "x");
    symlinkSync(join(home, "nowhere"), join(home, "dangling"));
    expect(listInstalls(home).map((i) => i.slug)).toEqual(["acme"]);
  });
});
