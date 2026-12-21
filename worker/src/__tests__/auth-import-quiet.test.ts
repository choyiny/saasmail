// The auth module builds a better-auth instance only for a request's `env`.
// An env-less one at import (the schema CLI's, now in `auth/cli.ts`) logged a
// Drizzle schema mismatch in every isolate that loaded the Worker.
import { afterEach, describe, expect, it, vi } from "vitest";

describe("importing the auth module", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs nothing", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    vi.resetModules();
    await import("../auth");
    // better-auth starts building an instance's context as soon as it
    // exists, and logs from there: give that time to run.
    await new Promise((resolve) => setTimeout(resolve, 500));
    for (const spy of spies) {
      expect(spy.mock.calls).toEqual([]);
    }
  });
});
