import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { json200Response } from "../lib/helpers";
import {
  getWebhookConfig,
  resolveWebhookUpdate,
  setWebhookConfig,
  type WebhookConfig,
} from "../lib/webhook-config";
import { buildWebhookPayload, sendWebhook } from "../lib/webhook-delivery";
import type { Variables } from "../variables";

export const webhooksRouter = new OpenAPIHono<{
  Bindings: CloudflareBindings;
  Variables: Variables;
}>();

const ConfigResponse = z.object({
  url: z.string(),
  hasSecret: z.boolean(),
  headerName: z.string(),
  hasHeaderValue: z.boolean(),
});
const ErrorSchema = z.object({ error: z.string() });

/** Public view of the config: secret and header value are never returned. */
function toResponse(cfg: WebhookConfig | null) {
  return {
    url: cfg?.url ?? "",
    hasSecret: !!cfg?.secret,
    headerName: cfg?.header?.name ?? "",
    hasHeaderValue: !!cfg?.header?.value,
  };
}

// GET /api/webhook — current config (secret value never returned)
const getRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["Webhook"],
  description:
    "Get the global outbound webhook config: destination URL, whether a signing secret is set, and the custom header name and whether its value is set. Secret and header values are never returned. Admin only.",
  responses: { ...json200Response(ConfigResponse, "Webhook config") },
});

webhooksRouter.openapi(getRoute, async (c) => {
  const db = c.get("db");
  const cfg = await getWebhookConfig(db);
  return c.json(toResponse(cfg), 200);
});

// PUT /api/webhook — set/replace/clear config
const PutBody = z.object({
  url: z.string(),
  secret: z.string().nullable().optional(),
  headerName: z.string().nullable().optional(),
  headerValue: z.string().nullable().optional(),
});
const putRoute = createRoute({
  method: "put",
  path: "/",
  tags: ["Webhook"],
  description:
    "Set the global outbound webhook. Blank `url` disables it. Omit `secret` to keep the existing one; pass null or '' to clear it. `headerName` / `headerValue` add one custom request header (e.g. `Authorization: Bearer <key>`): omit either to keep the stored one (the value must be sent again when the URL's host changes), pass null or '' as `headerName` to remove the header. Admin only.",
  request: {
    body: { content: { "application/json": { schema: PutBody } } },
  },
  responses: {
    ...json200Response(ConfigResponse, "Updated"),
    400: {
      description: "Invalid request",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

webhooksRouter.openapi(putRoute, async (c) => {
  const db = c.get("db");
  const user = c.get("user");
  const result = resolveWebhookUpdate(
    await getWebhookConfig(db),
    c.req.valid("json"),
  );
  if ("error" in result) return c.json({ error: result.error }, 400);
  await setWebhookConfig(db, result.config, user?.id ?? null);
  return c.json(toResponse(result.config), 200);
});

// POST /api/webhook/test — synthetic delivery to confirm wiring
const TestResponse = z.object({
  ok: z.boolean(),
  status: z.number().optional(),
  error: z.string().optional(),
});
const testRoute = createRoute({
  method: "post",
  path: "/test",
  tags: ["Webhook"],
  description:
    "Send a synthetic message.received event to the configured URL (signed if a secret is set, with the custom header if one is set). Admin only.",
  responses: {
    ...json200Response(TestResponse, "Delivery result"),
    400: {
      description: "No URL configured",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

webhooksRouter.openapi(testRoute, async (c) => {
  const db = c.get("db");
  const cfg = await getWebhookConfig(db);
  if (!cfg) return c.json({ error: "No webhook URL configured." }, 400);
  const payload = buildWebhookPayload({
    emailId: "test_00000000",
    receivedAt: Math.floor(Date.now() / 1000),
    inbox: "you@example.com",
    fromAddress: "sender@example.com",
    fromName: "Test Sender",
    subject: "SaaSMail webhook test",
    bodyText: "This is a test webhook delivery from SaaSMail.",
    conversationId: "test-conversation",
    attachments: [],
    auth: { spf: "pass", dkim: "pass", dmarc: "pass" },
    baseUrl: c.env.BASE_URL,
  });
  const result = await sendWebhook(cfg, payload);
  return c.json(result, 200);
});
