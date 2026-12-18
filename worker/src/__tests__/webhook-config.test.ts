import { beforeEach, describe, expect, it } from "vitest";
import { applyMigrations, cleanDb, getDb } from "./helpers";
import {
  getWebhookConfig,
  setWebhookConfig,
  validateWebhookHeaderName,
  validateWebhookHeaderValue,
} from "../lib/webhook-config";
import { appSettings } from "../db/app-settings.schema";

beforeEach(async () => {
  await applyMigrations();
  await cleanDb();
});

describe("webhook-config", () => {
  it("returns null when unconfigured", async () => {
    expect(await getWebhookConfig(getDb())).toBeNull();
  });

  it("round-trips url + secret", async () => {
    await setWebhookConfig(
      getDb(),
      { url: "https://hook.example.com", secret: "whsec_abc" },
      "user-1",
    );
    expect(await getWebhookConfig(getDb())).toEqual({
      url: "https://hook.example.com",
      secret: "whsec_abc",
      header: null,
    });
  });

  it("treats empty/whitespace url as disabled (null)", async () => {
    await setWebhookConfig(getDb(), { url: "   ", secret: "x" }, "user-1");
    expect(await getWebhookConfig(getDb())).toBeNull();
  });

  it("stores a null secret when none provided", async () => {
    await setWebhookConfig(
      getDb(),
      { url: "https://hook.example.com", secret: null },
      "user-1",
    );
    expect(await getWebhookConfig(getDb())).toEqual({
      url: "https://hook.example.com",
      secret: null,
      header: null,
    });
  });

  it("returns null on malformed stored JSON (no throw)", async () => {
    const now = Math.floor(Date.now() / 1000);
    await getDb()
      .insert(appSettings)
      .values({
        key: "webhook",
        value: "{not json",
        updatedAt: now,
        updatedBy: null,
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: "{not json", updatedAt: now, updatedBy: null },
      });
    expect(await getWebhookConfig(getDb())).toBeNull();
  });

  it("round-trips a custom header", async () => {
    const header = { name: "Authorization", value: "Bearer test-key" };
    await setWebhookConfig(
      getDb(),
      { url: "https://hook.example.com", secret: null, header },
      "user-1",
    );
    expect(await getWebhookConfig(getDb())).toEqual({
      url: "https://hook.example.com",
      secret: null,
      header,
    });
  });

  it("ignores a stored header that fails validation", async () => {
    const now = Math.floor(Date.now() / 1000);
    const value = JSON.stringify({
      url: "https://hook.example.com",
      secret: null,
      header: { name: "X-Api-Key", value: "bad\nvalue" },
    });
    await getDb()
      .insert(appSettings)
      .values({ key: "webhook", value, updatedAt: now, updatedBy: null });
    expect((await getWebhookConfig(getDb()))?.header).toBeNull();
  });

  it("reads a config stored before custom headers existed", async () => {
    const now = Math.floor(Date.now() / 1000);
    const value = JSON.stringify({
      url: "https://hook.example.com",
      secret: "whsec_abc",
    });
    await getDb()
      .insert(appSettings)
      .values({ key: "webhook", value, updatedAt: now, updatedBy: null });
    expect(await getWebhookConfig(getDb())).toEqual({
      url: "https://hook.example.com",
      secret: "whsec_abc",
      header: null,
    });
  });
});

describe("webhook header validation", () => {
  it("accepts ordinary header names", () => {
    for (const name of ["Authorization", "X-Api-Key", "x-webhook-token"]) {
      expect(validateWebhookHeaderName(name)).toBeNull();
    }
  });

  it("rejects names that aren't HTTP tokens", () => {
    for (const name of ["", "Bad Header", "Bad:Header", "Bad\r\nX-Evil"]) {
      expect(validateWebhookHeaderName(name)).not.toBeNull();
    }
  });

  it("rejects headers the webhook sets itself, case-insensitively", () => {
    for (const name of [
      "Content-Type",
      "content-length",
      "User-Agent",
      "Host",
      "X-SaaSMail-Signature",
      "x-saasmail-event",
      "X-SaaSMail-Anything",
      "Content-Encoding",
      "Transfer-Encoding",
      "TE",
      "Upgrade",
      "Expect",
      "Proxy-Authorization",
    ]) {
      expect(validateWebhookHeaderName(name)).not.toBeNull();
    }
  });

  it("rejects control and non-ASCII characters in values", () => {
    expect(validateWebhookHeaderValue("Bearer abc")).toBeNull();
    expect(validateWebhookHeaderValue("a\tb")).toBeNull();
    for (const value of [
      "a\rb",
      "a\nb",
      "a\r\nX-Evil: 1",
      "a\0b",
      "a\u200bb",
      "caf\u00e9",
      "a\x7fb",
    ]) {
      expect(validateWebhookHeaderValue(value)).not.toBeNull();
    }
  });
});
