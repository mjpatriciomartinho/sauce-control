import { buildGraph, familyRoot, familyTree, pendingVersions, type Version } from "../../engine";
import type { RecipeMeta, RecipeStore, SandboxId } from "../../store";

/** One recipe in a family tree (web-ui R6), with the variants made from it. */
export type TreeNode = {
  readonly id: string;
  readonly name: string;
  readonly madeBy: string;
  readonly createdAt: string;
  readonly versions: number;
  /** For a variant: the number of the parent's version it was made from. Null for the original. */
  readonly madeFromVersion: number | null;
  /** A variant whose parent has versions it has not taken in yet. */
  readonly updateAvailable: boolean;
  /** Oldest first. */
  readonly children: readonly TreeNode[];
};

const byCreated = (a: RecipeMeta, b: RecipeMeta) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The whole family a recipe belongs to: its original at the top, every variant below the recipe it was made from. Built
 * from the version history itself (the engine's `familyTree`), so it cannot disagree with what blame and updates use.
 * Null if the recipe is not there.
 */
export async function loadFamilyTree(store: RecipeStore, sandbox: SandboxId, recipeId: string): Promise<TreeNode | null> {
  const recipes = await store.listRecipes(sandbox);
  const meta = new Map(recipes.map((r) => [r.id, r]));
  if (!meta.has(recipeId)) return null;

  const versions: Version[] = [];
  const heads = new Map<string, string | null>();
  for (const r of recipes) {
    versions.push(...(await store.listVersions(sandbox, r.id)));
    heads.set(r.id, await store.getHead(sandbox, r.id));
  }
  const graph = buildGraph(versions);
  if (!graph.ok) throw new Error(`The recipes cannot be read as one history: ${graph.error.code}.`);
  const tree = familyTree(graph.value);
  const rootId = familyRoot(tree, recipeId);
  if (rootId === undefined) return null;

  const seen = new Set<string>();
  const build = (id: string): TreeNode => {
    seen.add(id);
    const node = tree.nodes.get(id)!;
    const recipe = meta.get(id)!;
    const parent = node.parentRecipeId !== null ? tree.nodes.get(node.parentRecipeId) : undefined;
    const madeFrom = parent && node.forkedFromVersionId !== null ? parent.versionIds.indexOf(node.forkedFromVersionId) + 1 : 0;
    const mine = heads.get(id);
    const theirs = node.parentRecipeId !== null ? heads.get(node.parentRecipeId) : null;
    const pending = mine && theirs ? pendingVersions(graph.value, mine, theirs) : null;
    return {
      id,
      name: recipe.name,
      madeBy: recipe.createdBy,
      createdAt: recipe.createdAt,
      versions: node.versionIds.length,
      madeFromVersion: madeFrom > 0 ? madeFrom : null,
      updateAvailable: pending?.ok === true && pending.value.length > 0,
      children: node.children
        .map((child) => meta.get(child))
        .filter((child): child is RecipeMeta => child !== undefined && !seen.has(child.id))
        .sort(byCreated)
        .map((child) => build(child.id)),
    };
  };
  return build(rootId);
}
