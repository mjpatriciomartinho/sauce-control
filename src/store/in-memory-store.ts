import { err, ok, parseVersion, type Result, type Version } from "../engine";
import type { RecipeStore } from "./recipe-store";
import { STORE_LIMITS, assertSandboxId, byTimeThenId, parseRecipeMeta, type RecipeMeta, type SandboxId, type StoreError } from "./types";

type Sandbox = {
  readonly createdAt: number;
  readonly recipes: Map<string, RecipeMeta>;
  /** Every version in the sandbox, by id: ids are unique across recipes. */
  readonly versions: Map<string, Version>;
  /** A recipe's version ids, in the order saved. */
  readonly chain: Map<string, string[]>;
  readonly heads: Map<string, string>;
};

const emptySandbox = (createdAt: number): Sandbox => ({ createdAt, recipes: new Map(), versions: new Map(), chain: new Map(), heads: new Map() });
const fail = (error: StoreError): Result<never, StoreError> => err(error);

/**
 * For tests, development and seed data. Every method finishes without waiting, so each call is atomic: two saves
 * "at the same time" are still handled one after the other, and exactly one wins.
 */
export type InMemoryRecipeStoreOptions = {
  /** Milliseconds since 1970, for when a sandbox started. Tests pass a fake clock. */
  readonly now?: () => number;
  /** How long a sandbox lives. Unset: forever, which is what development wants. */
  readonly sandboxTtlMs?: number;
};

export class InMemoryRecipeStore implements RecipeStore {
  private readonly sandboxes = new Map<SandboxId, Sandbox>();
  private readonly now: () => number;
  private readonly ttl: number | undefined;

  constructor(options: InMemoryRecipeStoreOptions = {}) {
    this.now = options.now ?? Date.now;
    this.ttl = options.sandboxTtlMs;
  }

  private sandbox(id: SandboxId, create: boolean): Sandbox | undefined {
    assertSandboxId(id);
    let box = this.sandboxes.get(id);
    if (!box && create) {
      box = emptySandbox(this.now());
      this.sandboxes.set(id, box);
    }
    return box;
  }

  async createRecipe(sandboxId: SandboxId, recipe: RecipeMeta, first: Version): Promise<Result<void, StoreError>> {
    const box = this.sandbox(sandboxId, true)!;

    const meta = parseRecipeMeta(recipe);
    if (!meta.ok) return fail({ code: "invalid", message: "The recipe is not valid.", issues: meta.error.issues });
    const version = parseVersion(first);
    if (!version.ok) return fail({ code: "invalid", message: "The first version is not valid.", issues: version.error.issues });
    const r = meta.value;
    const v = version.value;

    if (v.recipeId !== r.id) return fail({ code: "invalid", message: "The first version belongs to a different recipe." });
    if (box.recipes.has(r.id)) return fail({ code: "duplicate_recipe", message: `Recipe "${r.id}" already exists.` });
    if (box.versions.has(v.id)) return fail({ code: "duplicate_version", message: `Version "${v.id}" already exists.` });

    if (r.parentRecipeId === null) {
      if (v.parents.length !== 0) return fail({ code: "invalid", message: "An original recipe's first version has no parents." });
    } else {
      const source = box.versions.get(r.parentVersionId!);
      if (!box.recipes.has(r.parentRecipeId) || !source || source.recipeId !== r.parentRecipeId) {
        return fail({ code: "invalid", message: "The version this variant was made from does not exist." });
      }
      if (v.parents.length !== 1 || v.parents[0] !== r.parentVersionId) {
        return fail({ code: "invalid", message: "A variant's first version must have its source version as its only parent." });
      }
    }

    if (box.recipes.size >= STORE_LIMITS.maxRecipes) return fail({ code: "limit_reached", message: "There are too many recipes." });
    if (box.versions.size >= STORE_LIMITS.maxVersions) return fail({ code: "limit_reached", message: "There are too many versions." });

    box.recipes.set(r.id, structuredClone(r));
    box.versions.set(v.id, structuredClone(v));
    box.chain.set(r.id, [v.id]);
    box.heads.set(r.id, v.id);
    return ok(undefined);
  }

  async getRecipe(sandboxId: SandboxId, recipeId: string): Promise<RecipeMeta | null> {
    const recipe = this.sandbox(sandboxId, false)?.recipes.get(recipeId);
    return recipe ? structuredClone(recipe) : null;
  }

  async listRecipes(sandboxId: SandboxId): Promise<RecipeMeta[]> {
    const recipes = [...(this.sandbox(sandboxId, false)?.recipes.values() ?? [])];
    recipes.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return structuredClone(recipes);
  }

  async getVersion(sandboxId: SandboxId, recipeId: string, versionId: string): Promise<Version | null> {
    const version = this.sandbox(sandboxId, false)?.versions.get(versionId);
    return version && version.recipeId === recipeId ? structuredClone(version) : null;
  }

  async listVersions(sandboxId: SandboxId, recipeId: string): Promise<Version[]> {
    const box = this.sandbox(sandboxId, false);
    const ids = box?.chain.get(recipeId) ?? [];
    const versions = ids.map((id) => box!.versions.get(id)!);
    versions.sort(byTimeThenId);
    return structuredClone(versions);
  }

  async getHead(sandboxId: SandboxId, recipeId: string): Promise<string | null> {
    return this.sandbox(sandboxId, false)?.heads.get(recipeId) ?? null;
  }

  async saveVersion(sandboxId: SandboxId, version: Version, expectedHeadId: string): Promise<Result<void, StoreError>> {
    const box = this.sandbox(sandboxId, true)!;

    const parsed = parseVersion(version);
    if (!parsed.ok) return fail({ code: "invalid", message: "The version is not valid.", issues: parsed.error.issues });
    const v = parsed.value;

    const head = box.heads.get(v.recipeId);
    if (head === undefined) return fail({ code: "recipe_not_found", message: `Recipe "${v.recipeId}" does not exist.` });
    if (head !== expectedHeadId) {
      return fail({ code: "head_moved", message: "Someone saved a newer version first.", headId: head });
    }

    if (v.parents[0] !== expectedHeadId) {
      return fail({ code: "invalid", message: "A new version must be made from the current head." });
    }
    for (const parent of v.parents.slice(1)) {
      if (!box.versions.has(parent)) return fail({ code: "invalid", message: `Parent version "${parent}" does not exist.` });
    }
    if (box.versions.has(v.id)) return fail({ code: "duplicate_version", message: `Version "${v.id}" already exists.` });
    if (box.versions.size >= STORE_LIMITS.maxVersions) return fail({ code: "limit_reached", message: "There are too many versions." });

    box.versions.set(v.id, structuredClone(v));
    box.chain.get(v.recipeId)!.push(v.id);
    box.heads.set(v.recipeId, v.id);
    return ok(undefined);
  }

  async resetSandbox(sandboxId: SandboxId): Promise<void> {
    assertSandboxId(sandboxId);
    this.sandboxes.delete(sandboxId);
  }

  async isExpired(sandboxId: SandboxId, now: string): Promise<boolean> {
    const box = this.sandbox(sandboxId, false);
    const t = Date.parse(now);
    if (Number.isNaN(t)) throw new Error("`now` must be an ISO time.");
    return box !== undefined && this.ttl !== undefined && t >= box.createdAt + this.ttl;
  }
}
