import {
  LIMITS,
  err,
  finishUpdate,
  idSchema,
  ok,
  opsBetween,
  pendingVersions,
  prepareUpdate,
  previewOps,
  type Clash,
  type Result,
} from "../../engine";
import { isValidSandboxId, type RecipeStore, type SandboxId } from "../../store";
import { MESSAGES, type ServiceError } from "./errors";
import { loadFamilyHistory } from "./history-view";
import type { SavedView } from "./variant-service";

/**
 * "Update from parent" (web-ui R5): what updating a variant from the recipe it was made from would do, and saving it.
 * The parent is the recipe the variant was made from; "mine" is the variant.
 */

export type UpdateView = {
  readonly recipeId: string;
  readonly recipeName: string;
  readonly parent: { readonly recipeId: string; readonly name: string; readonly headId: string };
  readonly mineHeadId: string;
  /** How many of the parent's versions the variant has not taken in yet. */
  readonly pendingVersions: number;
  readonly upToDate: boolean;
  /** What comes in by itself, in plain English. */
  readonly automatic: readonly string[];
  /** Where both changed the same thing differently: each needs "keep mine" or "take parent's". */
  readonly clashes: readonly Clash[];
};

/** Null when the recipe is not a variant, or is not there. Throws on a history that cannot be merged: that is a bug. */
export async function loadUpdate(store: RecipeStore, sandbox: SandboxId, recipeId: string): Promise<UpdateView | null> {
  const recipe = await store.getRecipe(sandbox, recipeId);
  if (!recipe || recipe.parentRecipeId === null) return null;
  const parent = await store.getRecipe(sandbox, recipe.parentRecipeId);
  const [mineHead, theirsHead] = await Promise.all([store.getHead(sandbox, recipe.id), parent ? store.getHead(sandbox, parent.id) : null]);
  if (!parent || mineHead === null || theirsHead === null) return null;
  const history = await loadFamilyHistory(store, sandbox, recipeId);
  if (!history) return null;

  const plan = prepareUpdate(history.graph, mineHead, theirsHead);
  if (!plan.ok) throw new Error(`Cannot work out the update for "${recipeId}": ${plan.error.code}.`);
  const pending = pendingVersions(history.graph, mineHead, theirsHead);
  const base = {
    recipeId: recipe.id,
    recipeName: recipe.name,
    parent: { recipeId: parent.id, name: parent.name, headId: theirsHead },
    mineHeadId: mineHead,
    pendingVersions: pending.ok ? pending.value.length : 0,
  };
  if (plan.value.upToDate) return { ...base, upToDate: true, automatic: [], clashes: [] };

  // The provisional result keeps "mine" wherever there is a clash, so the edits from mine to it are exactly what
  // comes in by itself.
  const result = plan.value.result;
  const merged = result.kind === "clean" ? result.snapshot : result.partial;
  const mine = history.graph.get(mineHead)!.snapshot;
  const between = opsBetween(mine, merged);
  const described = between.ok ? previewOps(mine, between.value) : null;
  return {
    ...base,
    upToDate: false,
    automatic: described?.ok ? described.value.descriptions : [],
    clashes: result.kind === "clashes" ? result.clashes : [],
  };
}

export type UpdateServiceDeps = { readonly recipes: RecipeStore; readonly newId: () => string; readonly now: () => string };

const bad = (message: string): Result<never, ServiceError> => err({ code: "invalid_input", message });
const isId = (value: unknown): value is string => idSchema.safeParse(value).success;
const PARENT_MOVED = "The recipes changed while you were choosing. Please look at the update again.";

/**
 * Save the update with the person's choices. The merge is worked out again from the stored versions: the browser sends
 * only the two versions it was shown and a choice per clash. If either recipe has moved on since, nothing is saved, so a
 * choice made for one merge is never applied to another.
 */
export async function saveUpdate(
  deps: UpdateServiceDeps,
  input: {
    readonly sandbox: SandboxId;
    readonly user: string;
    readonly recipeId: unknown;
    readonly expectedMineHead: unknown;
    readonly expectedParentHead: unknown;
    readonly decisions: unknown;
  },
): Promise<Result<SavedView, ServiceError>> {
  if (!isValidSandboxId(input.sandbox)) return bad("Your session is not valid. Please reload the page.");
  const user = input.user.trim();
  if (user.length < 1 || user.length > LIMITS.maxAuthorLength) return bad("Pick a family member first.");
  if (!isId(input.recipeId) || !isId(input.expectedMineHead) || !isId(input.expectedParentHead)) return bad("That request was not complete. Please reload the page.");

  const recipe = await deps.recipes.getRecipe(input.sandbox, input.recipeId);
  if (!recipe) return err({ code: "version_not_found", message: MESSAGES.version_not_found });
  if (recipe.parentRecipeId === null) return bad("Only a variant can be updated from the recipe it was made from.");
  const [mineHead, parentHead] = await Promise.all([deps.recipes.getHead(input.sandbox, recipe.id), deps.recipes.getHead(input.sandbox, recipe.parentRecipeId)]);
  if (mineHead !== input.expectedMineHead || parentHead !== input.expectedParentHead || parentHead === null) {
    return err({ code: "stale_version", message: PARENT_MOVED });
  }

  const history = await loadFamilyHistory(deps.recipes, input.sandbox, recipe.id);
  if (!history) return err({ code: "internal", message: MESSAGES.internal });
  const version = finishUpdate(history.graph, mineHead, parentHead, input.decisions, { id: deps.newId(), author: user, createdAt: deps.now() });
  if (!version.ok) {
    switch (version.error.code) {
      case "up_to_date":
        return err({ code: "no_changes", message: `This recipe already has everything from ${history.recipes.get(recipe.parentRecipeId)?.name ?? "its parent"}.` });
      case "decisions_mismatch":
        return version.error.missing.length > 0 ? bad("Every clash needs a choice: keep yours or take the parent's.") : err({ code: "stale_version", message: PARENT_MOVED });
      case "invalid_model":
        return bad("Those choices were not valid. Please choose again.");
      default:
        return err({ code: "internal", message: MESSAGES.internal });
    }
  }

  const saved = await deps.recipes.saveVersion(input.sandbox, version.value, mineHead);
  if (!saved.ok) {
    if (saved.error.code === "head_moved") return err({ code: "stale_version", message: PARENT_MOVED });
    if (saved.error.code === "limit_reached") return err({ code: "limit_reached", message: MESSAGES.limit_reached });
    return err({ code: "internal", message: MESSAGES.internal });
  }
  return ok({ recipeId: recipe.id, versionId: version.value.id, createdRecipe: false });
}

/** The choices in a submitted form: every `clash:<id>` field. Values are checked later, with the merge. */
export function decisionsFromForm(entries: Iterable<[string, unknown]>): Record<string, unknown> {
  const decisions: Record<string, unknown> = {};
  for (const [name, value] of entries) {
    if (name.startsWith("clash:") && name.length <= 206) decisions[name.slice("clash:".length)] = value;
  }
  return decisions;
}
