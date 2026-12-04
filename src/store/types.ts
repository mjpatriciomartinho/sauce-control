import { z } from "zod";
import { LIMITS, idSchema, parseWith, type ModelError, type ModelIssue, type Result, type Version } from "../engine";

import { isValidSandboxId, type SandboxId } from "./sandbox-id";
export { isValidSandboxId, type SandboxId } from "./sandbox-id";

/** Throws: an invalid sandbox id is a programmer error, because callers must validate the cookie first. */
export function assertSandboxId(value: string): asserts value is SandboxId {
  if (!isValidSandboxId(value)) throw new Error("Invalid sandbox id.");
}

/** A sandbox lasts this long from its first write, then starts again from the demo (store-and-deploy R3.3). */
export const SANDBOX_TTL_MS = 24 * 60 * 60 * 1000;

/** What one visitor may hold (store-and-deploy R3.4). */
export const STORE_LIMITS = { maxRecipes: 50, maxVersions: 500, maxProposals: 20 } as const;

const isoTime = z.iso.datetime({ offset: true });

/**
 * A recipe: the thing a family member sees in the list. Its history is its versions.
 * A variant records the recipe and the version it was made from. Both are null for an original.
 */
export const recipeMetaSchema = z
  .strictObject({
    id: idSchema,
    name: z.string().min(1).max(LIMITS.maxTitleLength),
    parentRecipeId: idSchema.nullable(),
    parentVersionId: idSchema.nullable(),
    createdBy: z.string().min(1).max(LIMITS.maxAuthorLength),
    createdAt: isoTime,
  })
  .superRefine((r, ctx) => {
    if ((r.parentRecipeId === null) !== (r.parentVersionId === null)) {
      ctx.addIssue({ code: "custom", path: ["parentVersionId"], message: "A variant needs both a parent recipe and a parent version." });
    }
  });
export type RecipeMeta = z.infer<typeof recipeMetaSchema>;
export const parseRecipeMeta = (input: unknown): Result<RecipeMeta, ModelError> => parseWith(recipeMetaSchema, input);

export type StoreError =
  /** Someone saved first. `headId` is the version that is the head now. Nothing was changed. */
  | { readonly code: "head_moved"; readonly message: string; readonly headId: string }
  | { readonly code: "limit_reached"; readonly message: string }
  | { readonly code: "recipe_not_found"; readonly message: string }
  | { readonly code: "duplicate_recipe"; readonly message: string }
  | { readonly code: "duplicate_version"; readonly message: string }
  /** The data is malformed or breaks a history rule (wrong parents, unknown source version). */
  | { readonly code: "invalid"; readonly message: string; readonly issues?: readonly ModelIssue[] };

/** Oldest first. Ties broken by id so every store lists versions in the same order. */
export function byTimeThenId(a: Version, b: Version): number {
  const dt = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (dt !== 0) return dt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
