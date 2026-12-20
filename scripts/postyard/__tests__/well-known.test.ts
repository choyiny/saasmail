import { describe, expect, it } from "vitest";
import { fetchWellKnown } from "../well-known.ts";

const BASE = "https://mail.example.com";
const DOC = { installationId: "acme-1a2b3c4d5e6f", version: "1.0.0" };

/** A fetch answering per path; a path without an answer throws like an unreachable host. */
function fake(answers: Record<string, () => Response>) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const a = answers[url.slice(BASE.length)];
    if (!a) throw new TypeError("fetch failed");
    return a();
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("fetchWellKnown", () => {
  it("asks /.well-known/postyard first and stops there when it answers", async () => {
    const f = fake({ "/.well-known/postyard": () => Response.json(DOC) });
    const r = await fetchWellKnown(f.fetchImpl, BASE);
    expect(f.calls).toEqual([`${BASE}/.well-known/postyard`]);
    expect(r).toMatchObject({
      url: `${BASE}/.well-known/postyard`,
      status: 200,
    });
    expect(JSON.parse(r.text)).toEqual(DOC);
  });

  it.each([
    ["a 404", () => new Response("not found", { status: 404 })],
    [
      "the web app's HTML",
      () => new Response("<!doctype html>", { status: 200 }),
    ],
    ["a JSON array", () => Response.json([])],
  ])("falls back to /.well-known/saasmail on %s", async (_, first) => {
    const f = fake({
      "/.well-known/postyard": first,
      "/.well-known/saasmail": () => Response.json(DOC),
    });
    const r = await fetchWellKnown(f.fetchImpl, BASE);
    expect(f.calls).toEqual([
      `${BASE}/.well-known/postyard`,
      `${BASE}/.well-known/saasmail`,
    ]);
    expect(r.url).toBe(`${BASE}/.well-known/saasmail`);
    expect(JSON.parse(r.text)).toEqual(DOC);
  });

  it("falls back when the first request fails, and returns the legacy answer as it is", async () => {
    const f = fake({
      "/.well-known/saasmail": () => new Response("down", { status: 503 }),
    });
    const r = await fetchWellKnown(f.fetchImpl, BASE);
    expect(r).toEqual({
      url: `${BASE}/.well-known/saasmail`,
      status: 503,
      ok: false,
      text: "down",
    });
  });

  it("throws when neither path can be reached", async () => {
    const f = fake({});
    await expect(fetchWellKnown(f.fetchImpl, BASE)).rejects.toThrow(
      "fetch failed",
    );
    expect(f.calls).toHaveLength(2);
  });
});
