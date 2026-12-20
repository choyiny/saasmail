import { Hono, type Context } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { schema } from "../db/schema";

/** Public: what `yarn postyard install` reads to recognise an existing installation. Never the nonce. */
export const installRouter = new Hono<{ Bindings: CloudflareBindings }>();

function installationIdOf(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const id = (JSON.parse(raw) as { installationId?: unknown }).installationId;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

function schemaDigestOf(manifestJson: string | null | undefined) {
  if (!manifestJson) return null;
  try {
    const d = (JSON.parse(manifestJson) as { schemaDigest?: unknown })
      .schemaDigest;
    return typeof d === "string" ? d : null;
  } catch {
    return null;
  }
}

// Installs from before the rename carry SAASMAIL_* vars and the CLI asked
// /.well-known/saasmail (docs/updating.md, "Renamed from saasmail"), so both
// names are read and both paths serve the same document.
async function wellKnown(c: Context<{ Bindings: CloudflareBindings }>) {
  const installationId = installationIdOf(
    c.env.POSTYARD_INSTALLATION || c.env.SAASMAIL_INSTALLATION,
  );
  let schemaDigest: string | null = null;
  if (installationId) {
    const row = await drizzle(c.env.DB, { schema })
      .select({ manifestJson: schema.installState.manifestJson })
      .from(schema.installState)
      .where(eq(schema.installState.installationId, installationId))
      .get();
    schemaDigest = schemaDigestOf(row?.manifestJson);
  }
  return c.json({
    installationId,
    version: c.env.POSTYARD_VERSION || c.env.SAASMAIL_VERSION || null,
    schemaDigest,
  });
}

installRouter.get("/.well-known/postyard", wellKnown);
installRouter.get("/.well-known/saasmail", wellKnown);
