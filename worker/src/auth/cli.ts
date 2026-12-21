import { createAuth } from "./index";

/**
 * The instance `yarn auth:generate` and `yarn auth:migrate` read (better-auth's
 * CLI looks for an exported `auth`). Built without `env`, so with no database:
 * the CLI only needs its options. It lives here, not in `index.ts`, because
 * an instance starts its own setup as soon as it exists, and an env-less one
 * in the Worker would log a schema mismatch in every isolate.
 */
export const auth = createAuth();
