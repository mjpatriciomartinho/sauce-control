import { LIMITS, applyOps, err, idSchema, ok, parseVersion, type Result } from "../../engine";
import { isValidSandboxId, type RecipeStore, type SandboxId } from "../../store";
import { MESSAGES, type ServiceError } from "./errors";
import type { SavedView } from "./variant-service";

export type RecipeServiceDeps = {
  readonly recipes: RecipeStore;
  readonly newId: () => string;
  readonly now: () => string;
};

const bad = (message: string): Result<never, ServiceError> => err({ code: "invalid_input", message });
const isId = (value: unknown): value is string => idSchema.safeParse(value).success;

/** A whole number of servings from a form or a request: "12" or 12, from 1 to the limit. Anything else is refused. */
function parseServings(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d{1,4}$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= LIMITS.maxServings ? n : null;
}

/**
 * "Save this size as a new version" (web-ui R2.3). Saves the newest version again at another number of servings, every
 * quantity rescaled exactly, as one `set_servings` edit. Only if the recipe has not changed since the page was loaded.
 */
export async function saveServings(
  deps: RecipeServiceDeps,
  input: { readonly sandbox: SandboxId; readonly user: string; readonly recipeId: unknown; readonly expectedHeadId: unknown; readonly servings: unknown },
): Promise<Result<SavedView, ServiceError>> {
  if (!isValidSandboxId(input.sandbox)) return bad("Your session is not valid. Please reload the page.");
  const user = input.user.trim();
  if (user.length < 1 || user.length > LIMITS.maxAuthorLength) return bad("Pick a family member first.");
  if (!isId(input.recipeId) || !isId(input.expectedHeadId)) return bad("That request was not complete. Please reload the page.");
  const servings = parseServings(input.servings);
  if (servings === null) return bad(`Servings must be a whole number from 1 to ${LIMITS.maxServings}.`);

  const headId = await deps.recipes.getHead(input.sandbox, input.recipeId);
  if (headId === null) return err({ code: "version_not_found", message: MESSAGES.version_not_found });
  if (headId !== input.expectedHeadId) return err({ code: "stale_version", message: MESSAGES.stale_version });
  const head = await deps.recipes.getVersion(input.sandbox, input.recipeId, headId);
  if (!head) return err({ code: "version_not_found", message: MESSAGES.version_not_found });
  if (head.snapshot.servings === servings) return err({ code: "no_changes", message: `The recipe already serves ${servings}.` });

  const ops = [{ type: "set_servings" as const, servings }];
  const scaled = applyOps(head.snapshot, ops);
  if (!scaled.ok) return bad("That size is too large to work out exactly.");

  const version = parseVersion({
    id: deps.newId(),
    recipeId: head.recipeId,
    parents: [head.id],
    author: user,
    createdAt: deps.now(),
    snapshot: scaled.value,
    ops,
  });
  if (!version.ok) return err({ code: "internal", message: MESSAGES.internal });

  const saved = await deps.recipes.saveVersion(input.sandbox, version.value, head.id);
  if (!saved.ok) {
    if (saved.error.code === "head_moved") return err({ code: "stale_version", message: MESSAGES.stale_version });
    if (saved.error.code === "limit_reached") return err({ code: "limit_reached", message: MESSAGES.limit_reached });
    return err({ code: "internal", message: MESSAGES.internal });
  }
  return ok({ recipeId: head.recipeId, versionId: version.value.id, createdRecipe: false });
}
