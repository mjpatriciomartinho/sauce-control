import { err, ok, type Result } from "../../engine";
import { isSeeded, seedSandbox, type RecipeStore, type SandboxId } from "../../store";
import { MESSAGES, type ServiceError } from "./errors";
import type { RandomBytes } from "./ids";
import { createSandboxId, readSandboxCookie, serializeSandboxCookie } from "./sandbox-cookie";

/**
 * Each visitor gets a private copy of the demo, found by a random id in a cookie (store-and-deploy R3). The id
 * only names the copy. It is not a login and holds no personal data.
 */

export { SANDBOX_COOKIE, SANDBOX_MAX_AGE_SECONDS, createSandboxId, readSandboxCookie, serializeSandboxCookie, withSandboxCookie } from "./sandbox-cookie";

export type SandboxDeps = { readonly recipes: RecipeStore; readonly secure: boolean; readonly random?: RandomBytes };

export type SandboxSession = {
  readonly sandbox: SandboxId;
  /** True when this visitor had no usable cookie and got a new sandbox. */
  readonly isNew: boolean;
  /** Send this on every response. The expiry moves forward each visit. */
  readonly setCookie: string;
};

/**
 * Find the visitor's sandbox, or make one, and make sure the demo is in it. Call this at the start of every request.
 * A cookie that points at a sandbox whose data has expired gets the demo again under the same id.
 */
export async function ensureSandbox(deps: SandboxDeps, cookieHeader: string | null | undefined): Promise<Result<SandboxSession, ServiceError>> {
  const existing = readSandboxCookie(cookieHeader);
  const sandbox = existing ?? createSandboxId(deps.random);
  if (!(await isSeeded(deps.recipes, sandbox))) {
    const seeded = await seedSandbox(deps.recipes, sandbox);
    if (!seeded.ok) return err({ code: "internal", message: MESSAGES.internal });
  }
  return ok({ sandbox, isNew: existing === null, setCookie: serializeSandboxCookie(sandbox, { secure: deps.secure }) });
}

/** The "reset" button: throw away this visitor's changes and copy the demo in again. */
export async function resetDemo(deps: Pick<SandboxDeps, "recipes">, sandbox: SandboxId): Promise<Result<void, ServiceError>> {
  await deps.recipes.resetSandbox(sandbox);
  const seeded = await seedSandbox(deps.recipes, sandbox);
  return seeded.ok ? ok(undefined) : err({ code: "internal", message: MESSAGES.internal });
}
