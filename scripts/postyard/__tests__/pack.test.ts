import { describe, expect, it } from "vitest";
import { npmManifest } from "../pack.mjs";

describe("npmManifest", () => {
  it("describes the published package", () => {
    expect(
      npmManifest({
        version: "1.2.0",
        commit: "abc",
        wranglerVersion: "4.127.0",
      }),
    ).toEqual({
      name: "postyard",
      version: "1.2.0",
      description: "Install and upgrade a Postyard deployment on Cloudflare.",
      license: "Apache-2.0",
      type: "module",
      bin: { postyard: "bin/postyard.js" },
      engines: { node: ">=22.0.0" },
      dependencies: { wrangler: "4.127.0" },
      postyardCommit: "abc",
      repository: {
        type: "git",
        url: "git+https://github.com/mrkpatchaa/postyard.git",
      },
      files: [
        "bin",
        "worker",
        "client",
        "migrations",
        "wrangler.jsonc.example",
        "README.md",
        "LICENSE",
      ],
    });
  });
});
