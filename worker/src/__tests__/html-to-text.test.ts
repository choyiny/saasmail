import { describe, it, expect } from "vitest";
import { decodeEntities, htmlToText } from "../lib/html-to-text";

// Code points as hex: a lone surrogate in a failure message cannot cross the
// test pool's WebSocket, so compare numbers rather than strings.
const hex = (s: string) => Array.from(s, (c) => c.codePointAt(0)!.toString(16));

describe("numeric character references", () => {
  it("decodes a code point above U+10FFFF as U+FFFD", () => {
    expect(htmlToText("a&#99999999;b")).toBe("a\uFFFDb");
    expect(htmlToText("a&#x110000;b")).toBe("a\uFFFDb");
  });

  it("decodes a number too long to parse as U+FFFD", () => {
    expect(decodeEntities(`&#${"9".repeat(400)};`)).toBe("\uFFFD");
    expect(decodeEntities(`&#x${"f".repeat(300)};`)).toBe("\uFFFD");
  });

  it("decodes a surrogate or zero as U+FFFD", () => {
    expect(hex(decodeEntities("&#xD800;"))).toEqual(["fffd"]);
    expect(hex(decodeEntities("&#57343;"))).toEqual(["fffd"]);
    expect(hex(decodeEntities("&#0;"))).toEqual(["fffd"]);
  });

  it("still decodes valid references and named entities", () => {
    expect(decodeEntities("&#65;")).toBe("A");
    expect(decodeEntities("&#x1F600;")).toBe("\u{1F600}");
    expect(decodeEntities("&amp;")).toBe("&");
  });
});
