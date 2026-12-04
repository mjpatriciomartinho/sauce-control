import type { Result, Version } from "../engine";
import type { RecipeMeta, SandboxId, StoreError } from "./types";

/**
 * Where recipes and their versions live. The engine never sees a database: everything goes through this.
 *
 * Rules every implementation must keep (checked by `tests/store/recipe-store.contract.ts`, which the in-memory
 * and the DynamoDB store both run):
 * - Versions are immutable. There is no way to change or delete one (requirements R1.2). `resetSandbox` removes a
 *   visitor's whole copy at once, nothing smaller.
 * - Every call is scoped to a sandbox. Sandboxes never see each other's data (R1.4).
 * - `saveVersion` is a compare-and-set on the head. If someone saved first it fails with `head_moved` and changes
 *   nothing (R1.3), even when two saves run at the same moment.
 * - A new version must descend from the head it was based on: `version.parents[0] === expectedHeadId`. Any other
 *   parent (an update from the parent recipe) must already exist in the sandbox.
 * - Version ids are unique across the whole sandbox, because history is one graph across recipes.
 * - Data that comes back is a copy. Changing it changes nothing in the store.
 */
export interface RecipeStore {
  /** Create a recipe with its first version, which becomes the head. A variant's first version has its source version as its only parent. */
  createRecipe(sandbox: SandboxId, recipe: RecipeMeta, first: Version): Promise<Result<void, StoreError>>;

  getRecipe(sandbox: SandboxId, recipeId: string): Promise<RecipeMeta | null>;
  /** Oldest recipe first, ties by id. */
  listRecipes(sandbox: SandboxId): Promise<RecipeMeta[]>;

  /** The version, if it belongs to that recipe. */
  getVersion(sandbox: SandboxId, recipeId: string, versionId: string): Promise<Version | null>;
  /** A recipe's own versions, oldest first (by time, ties by id). Empty for an unknown recipe. */
  listVersions(sandbox: SandboxId, recipeId: string): Promise<Version[]>;
  /** The id of the newest version, or null for an unknown recipe. */
  getHead(sandbox: SandboxId, recipeId: string): Promise<string | null>;

  /** Append a version to the recipe in `version.recipeId`, if its head is still `expectedHeadId`. */
  saveVersion(sandbox: SandboxId, version: Version, expectedHeadId: string): Promise<Result<void, StoreError>>;

  /** Remove everything this visitor has stored. The app seeds the demo data again afterwards. */
  resetSandbox(sandbox: SandboxId): Promise<void>;

  /**
   * True once a sandbox is older than its lifetime (24 hours from its first write). The app then resets it and seeds it
   * again, so a visitor never sees a history that the database has started to clear away. False for an empty sandbox.
   */
  isExpired(sandbox: SandboxId, now: string): Promise<boolean>;
}
