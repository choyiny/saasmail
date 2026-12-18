import { beforeEach, describe, expect, it } from "vitest";
import {
  applyMigrations,
  authFetch,
  cleanDb,
  createTestUser,
  getDb,
} from "./helpers";
import { getWebhookConfig } from "../lib/webhook-config";

beforeEach(async () => {
  await applyMigrations();
  await cleanDb();
});

describe("webhooks router", () => {
  it("GET returns empty config by default", async () => {
    const { apiKey } = await createTestUser({ role: "admin" });
    const res = await authFetch("/api/webhook", { apiKey });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      url: "",
      hasSecret: false,
      headerName: "",
      hasHeaderValue: false,
    });
  });

  it("PUT sets url+secret; GET reports hasSecret without echoing it", async () => {
    const { apiKey } = await createTestUser({ role: "admin" });
    const put = await authFetch("/api/webhook", {
      apiKey,
      method: "PUT",
      body: JSON.stringify({ url: "https://hook.d.com", secret: "shh" }),
    });
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({
      url: "https://hook.d.com",
      hasSecret: true,
      headerName: "",
      hasHeaderValue: false,
    });

    const get = await authFetch("/api/webhook", { apiKey });
    const body = (await get.json()) as Record<string, unknown>;
    expect(body).toEqual({
      url: "https://hook.d.com",
      hasSecret: true,
      headerName: "",
      hasHeaderValue: false,
    });
    expect(JSON.stringify(body)).not.toContain("shh");
  });

  it("PUT with omitted secret preserves the existing secret", async () => {
    const { apiKey } = await createTestUser({ role: "admin" });
    await authFetch("/api/webhook", {
      apiKey,
      method: "PUT",
      body: JSON.stringify({ url: "https://hook.d.com", secret: "shh" }),
    });
    const put2 = await authFetch("/api/webhook", {
      apiKey,
      method: "PUT",
      body: JSON.stringify({ url: "https://hook2.d.com" }),
    });
    expect(await put2.json()).toEqual({
      url: "https://hook2.d.com",
      hasSecret: true,
      headerName: "",
      hasHeaderValue: false,
    });
  });

  it("PUT with blank url disables the webhook", async () => {
    const { apiKey } = await createTestUser({ role: "admin" });
    await authFetch("/api/webhook", {
      apiKey,
      method: "PUT",
      body: JSON.stringify({ url: "https://hook.d.com", secret: "shh" }),
    });
    const clear = await authFetch("/api/webhook", {
      apiKey,
      method: "PUT",
      body: JSON.stringify({ url: "" }),
    });
    expect(await clear.json()).toEqual({
      url: "",
      hasSecret: false,
      headerName: "",
      hasHeaderValue: false,
    });
  });

  it("allows http:// urls (no scheme restriction)", async () => {
    const { apiKey } = await createTestUser({ role: "admin" });
    const put = await authFetch("/api/webhook", {
      apiKey,
      method: "PUT",
      body: JSON.stringify({ url: "http://localhost:5678/webhook" }),
    });
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({
      url: "http://localhost:5678/webhook",
      hasSecret: false,
      headerName: "",
      hasHeaderValue: false,
    });
  });

  describe("custom header", () => {
    async function put(apiKey: string, body: Record<string, unknown>) {
      return authFetch("/api/webhook", {
        apiKey,
        method: "PUT",
        body: JSON.stringify(body),
      });
    }

    it("PUT sets the header; neither response echoes the value", async () => {
      const { apiKey } = await createTestUser({ role: "admin" });
      const res = await put(apiKey, {
        url: "https://hook.example.com",
        headerName: "Authorization",
        headerValue: "Bearer test-key-123",
      });
      expect(res.status).toBe(200);
      const putBody = await res.json();
      expect(putBody).toEqual({
        url: "https://hook.example.com",
        hasSecret: false,
        headerName: "Authorization",
        hasHeaderValue: true,
      });
      expect(JSON.stringify(putBody)).not.toContain("test-key-123");

      const get = await authFetch("/api/webhook", { apiKey });
      const getBody = await get.json();
      expect(getBody).toEqual(putBody);
      expect(JSON.stringify(getBody)).not.toContain("test-key-123");
    });

    it("keeps the stored value when it is omitted, and replaces it when given", async () => {
      const { apiKey } = await createTestUser({ role: "admin" });
      await put(apiKey, {
        url: "https://hook.example.com",
        headerName: "Authorization",
        headerValue: "Bearer old",
      });
      // Omitting both header fields (e.g. an older client) keeps the header,
      // including when only the path changes.
      const same = await put(apiKey, { url: "https://hook.example.com/v2" });
      expect(same.status).toBe(200);
      expect((await getWebhookConfig(getDb()))?.header).toEqual({
        name: "Authorization",
        value: "Bearer old",
      });

      // Name given, value omitted (the UI's blank field) keeps the value.
      await put(apiKey, {
        url: "https://hook.example.com/v2",
        headerName: "X-Api-Key",
      });
      expect((await getWebhookConfig(getDb()))?.header).toEqual({
        name: "X-Api-Key",
        value: "Bearer old",
      });

      await put(apiKey, {
        url: "https://hook.example.com/v2",
        headerValue: "new-key",
      });
      expect((await getWebhookConfig(getDb()))?.header).toEqual({
        name: "X-Api-Key",
        value: "new-key",
      });
    });

    it("won't carry the stored value to a different host", async () => {
      const { apiKey } = await createTestUser({ role: "admin" });
      await put(apiKey, {
        url: "https://hook.example.com",
        headerName: "Authorization",
        headerValue: "Bearer old",
      });
      const moved = await put(apiKey, { url: "https://other.example.net/x" });
      expect(moved.status).toBe(400);
      expect(JSON.stringify(await moved.json())).not.toContain("Bearer old");
      expect((await getWebhookConfig(getDb()))?.url).toBe(
        "https://hook.example.com",
      );

      // Re-entering the value, or removing the header, is accepted.
      const reentered = await put(apiKey, {
        url: "https://other.example.net/x",
        headerValue: "Bearer new",
      });
      expect(reentered.status).toBe(200);
      expect((await getWebhookConfig(getDb()))?.header).toEqual({
        name: "Authorization",
        value: "Bearer new",
      });
      const removed = await put(apiKey, {
        url: "https://third.example.org",
        headerName: null,
      });
      expect(removed.status).toBe(200);
    });

    it("trims the value and rejects one that is only whitespace", async () => {
      const { apiKey } = await createTestUser({ role: "admin" });
      const blank = await put(apiKey, {
        url: "https://hook.example.com",
        headerName: "X-Api-Key",
        headerValue: "   ",
      });
      expect(blank.status).toBe(400);
      await put(apiKey, {
        url: "https://hook.example.com",
        headerName: "X-Api-Key",
        headerValue: "  key-1  ",
      });
      expect((await getWebhookConfig(getDb()))?.header?.value).toBe("key-1");
    });

    it("rejects non-ASCII characters in the value", async () => {
      const { apiKey } = await createTestUser({ role: "admin" });
      for (const headerValue of [
        "Bearer abc\u200b",
        "Bearer \u201cabc\u201d",
      ]) {
        const res = await put(apiKey, {
          url: "https://hook.example.com",
          headerName: "Authorization",
          headerValue,
        });
        expect(res.status).toBe(400);
      }
      expect(await getWebhookConfig(getDb())).toBeNull();
    });

    it("null or blank headerName removes the header", async () => {
      const { apiKey } = await createTestUser({ role: "admin" });
      for (const headerName of [null, ""]) {
        await put(apiKey, {
          url: "https://hook.example.com",
          headerName: "Authorization",
          headerValue: "Bearer x",
        });
        const res = await put(apiKey, {
          url: "https://hook.example.com",
          headerName,
        });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
          headerName: "",
          hasHeaderValue: false,
        });
        expect((await getWebhookConfig(getDb()))?.header).toBeNull();
      }
    });

    it("rejects an invalid or reserved header name", async () => {
      const { apiKey } = await createTestUser({ role: "admin" });
      for (const headerName of [
        "Bad Header",
        "Content-Type",
        "X-SaaSMail-Signature",
      ]) {
        const res = await put(apiKey, {
          url: "https://hook.example.com",
          headerName,
          headerValue: "v",
        });
        expect(res.status).toBe(400);
      }
      expect(await getWebhookConfig(getDb())).toBeNull();
    });

    it("rejects CR/LF in the value", async () => {
      const { apiKey } = await createTestUser({ role: "admin" });
      const res = await put(apiKey, {
        url: "https://hook.example.com",
        headerName: "Authorization",
        headerValue: "Bearer x\r\nX-Evil: 1",
      });
      expect(res.status).toBe(400);
      expect(await getWebhookConfig(getDb())).toBeNull();
    });

    it("requires both a name and a value", async () => {
      const { apiKey } = await createTestUser({ role: "admin" });
      const noValue = await put(apiKey, {
        url: "https://hook.example.com",
        headerName: "Authorization",
      });
      expect(noValue.status).toBe(400);
      const noName = await put(apiKey, {
        url: "https://hook.example.com",
        headerValue: "Bearer x",
      });
      expect(noName.status).toBe(400);
    });

    it("blank url clears the header along with the rest", async () => {
      const { apiKey } = await createTestUser({ role: "admin" });
      await put(apiKey, {
        url: "https://hook.example.com",
        headerName: "Authorization",
        headerValue: "Bearer x",
      });
      await put(apiKey, { url: "" });
      expect(await getWebhookConfig(getDb())).toBeNull();
    });
  });

  it("POST /test returns 400 when unconfigured", async () => {
    const { apiKey } = await createTestUser({ role: "admin" });
    const res = await authFetch("/api/webhook/test", {
      apiKey,
      method: "POST",
    });
    expect(res.status).toBe(400);
  });

  it("POST /test attempts delivery to the configured URL and returns a result", async () => {
    const { apiKey } = await createTestUser({ role: "admin" });
    // miniflare blocks outbound fetch in tests, so delivery fails fast — we're
    // verifying the endpoint wires config → sendWebhook → returns a result
    // (the delivery mechanics themselves are unit-tested in webhook-delivery).
    await authFetch("/api/webhook", {
      apiKey,
      method: "PUT",
      body: JSON.stringify({ url: "http://127.0.0.1:1/webhook" }),
    });
    const res = await authFetch("/api/webhook/test", {
      apiKey,
      method: "POST",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(typeof body.ok).toBe("boolean");
    expect(body.ok).toBe(false);
  });

  it("returns 403 for a non-admin caller", async () => {
    const { apiKey } = await createTestUser({
      id: "u-mem",
      role: "member",
      email: "member@example.com",
    });
    const res = await authFetch("/api/webhook", { apiKey });
    expect(res.status).toBe(403);
  });
});
