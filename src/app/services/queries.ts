import { buildGraph, pendingVersions, type Version } from "../../engine";
import type { RecipeMeta, RecipeStore, SandboxId } from "../../store";

/** What the recipe list shows for one recipe. */
export type RecipeCard = {
  readonly id: string;
  readonly name: string;
  readonly madeBy: string;
  readonly createdAt: string;
  readonly versions: number;
  /** The recipe it was made from, or null for an original. */
  readonly variantOf: { readonly id: string; readonly name: string } | null;
  /** 0 for an original, 1 for a variant of an original, and so on. Used to indent the list. */
  readonly depth: number;
  /** A variant whose parent has versions it has not taken in yet. */
  readonly updateAvailable: boolean;
};

/**
 * The visitor's recipes in family order: each original followed by its variants (and their variants), oldest first at
 * every level. A recipe whose parent is missing is listed as an original, so nothing is ever hidden.
 */
export async function listRecipeCards(store: RecipeStore, sandbox: SandboxId): Promise<RecipeCard[]> {
  const recipes = await store.listRecipes(sandbox);
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const childrenOf = new Map<string, RecipeMeta[]>();
  const roots: RecipeMeta[] = [];
  for (const r of recipes) {
    const parent = r.parentRecipeId !== null ? byId.get(r.parentRecipeId) : undefined;
    if (!parent) roots.push(r);
    else childrenOf.set(parent.id, [...(childrenOf.get(parent.id) ?? []), r]);
  }

  // One read per recipe, then one graph for everybody: enough to tell which variants have an update waiting.
  const versionsOf = new Map<string, Version[]>();
  const heads = new Map<string, string | null>();
  for (const r of recipes) {
    versionsOf.set(r.id, await store.listVersions(sandbox, r.id));
    heads.set(r.id, await store.getHead(sandbox, r.id));
  }
  const graph = buildGraph([...versionsOf.values()].flat());
  const hasUpdate = (recipe: RecipeMeta, parent: RecipeMeta | undefined): boolean => {
    const mine = heads.get(recipe.id);
    const theirs = parent ? heads.get(parent.id) : null;
    if (!graph.ok || !mine || !theirs) return false;
    const pending = pendingVersions(graph.value, mine, theirs);
    return pending.ok && pending.value.length > 0;
  };

  const cards: RecipeCard[] = [];
  const visit = (recipe: RecipeMeta, depth: number): void => {
    const parent = recipe.parentRecipeId !== null ? byId.get(recipe.parentRecipeId) : undefined;
    cards.push({
      id: recipe.id,
      name: recipe.name,
      madeBy: recipe.createdBy,
      createdAt: recipe.createdAt,
      versions: versionsOf.get(recipe.id)?.length ?? 0,
      variantOf: parent ? { id: parent.id, name: parent.name } : null,
      depth,
      updateAvailable: hasUpdate(recipe, parent),
    });
    for (const child of childrenOf.get(recipe.id) ?? []) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);
  return cards;
}

export type RecipePage = {
  readonly recipe: RecipeMeta;
  readonly head: Version;
  /** Oldest first. */
  readonly versions: readonly Version[];
  readonly parent: RecipeMeta | null;
  readonly variants: readonly RecipeMeta[];
};

/** Everything the recipe page needs, or null if the recipe does not exist in this sandbox. */
export async function loadRecipePage(store: RecipeStore, sandbox: SandboxId, recipeId: string): Promise<RecipePage | null> {
  const recipe = await store.getRecipe(sandbox, recipeId);
  if (!recipe) return null;
  const versions = await store.listVersions(sandbox, recipeId);
  const headId = await store.getHead(sandbox, recipeId);
  const head = versions.find((v) => v.id === headId);
  if (!head) return null;
  const all = await store.listRecipes(sandbox);
  return {
    recipe,
    head,
    versions,
    parent: recipe.parentRecipeId !== null ? (all.find((r) => r.id === recipe.parentRecipeId) ?? null) : null,
    variants: all.filter((r) => r.parentRecipeId === recipeId),
  };
}
