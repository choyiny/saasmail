import { describe, expect, it } from "vitest";
import { installationIdOf, resourceNames, validateName } from "../names.ts";

describe("names", () => {
  it("default name reproduces the documented names", () => {
    expect(resourceNames("postyard")).toEqual({
      worker: "postyard",
      d1: "postyard-db",
      attachments: "postyard-attachments",
      queue: "postyard-sequence-emails",
      workflow: "postyard-gmail-backfill",
    });
  });

  it("validateName rejects bad names and accepts good ones", () => {
    for (const bad of ["ab", "a".repeat(31), "-x1", "x1-", "Mail", "a_b"]) {
      expect(validateName(bad), bad).toEqual(expect.any(String));
    }
    expect(validateName("postyard")).toBeNull();
    expect(validateName("mail-1")).toBeNull();
    expect(validateName("a".repeat(30))).toBeNull();
  });

  it("installationIdOf is stable and depends on the hostname", () => {
    const a = installationIdOf("acct", "postyard", "workers.dev");
    expect(a).toMatch(/^postyard-[0-9a-f]{12}$/);
    expect(installationIdOf("acct", "postyard", "workers.dev")).toBe(a);
    expect(installationIdOf("acct", "postyard", "mail.example.com")).not.toBe(
      a,
    );
    expect(installationIdOf("other", "postyard", "workers.dev")).not.toBe(a);
  });
});
