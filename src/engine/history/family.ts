import type { Version } from "../model";
import { err, ok, type Result } from "../result";
import type { HistoryError } from "./errors";
import { ancestors, byTimeThenId, unknownVersion, type VersionGraph } from "./graph";

export type FamilyNode = {
  readonly recipeId: string;
  /** The recipe this one was made from, or null for an original recipe. */
  readonly parentRecipeId: string | null;
  /** The version of the parent recipe it was made from. */
  readonly forkedFromVersionId: string | null;
  /** This recipe's versions, oldest first. */
  readonly versionIds: readonly string[];
  /** Variants made directly from this recipe, sorted by recipe id. */
  readonly children: readonly string[];
};

export type FamilyTree = {
  readonly nodes: ReadonlyMap<string, FamilyNode>;
  /** Original recipes (not made from another), sorted by recipe id. */
  readonly roots: readonly string[];
};

/**
 * The family tree of every recipe in the graph. A recipe's first version has no parent inside the same
 * recipe: it has none at all (an original) or its source version in another recipe (a variant).
 */
export function familyTree(graph: VersionGraph): FamilyTree {
  const byRecipe = new Map<string, Version[]>();
  for (const v of graph.values()) {
    const list = byRecipe.get(v.recipeId);
    if (list) list.push(v);
    else byRecipe.set(v.recipeId, [v]);
  }

  const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const parentOf = new Map<string, { recipeId: string; versionId: string } | null>();
  for (const [recipeId, versions] of byRecipe) {
    versions.sort(byTimeThenId);
    const first = versions.find((v) => !v.parents.some((p) => graph.get(p)?.recipeId === recipeId)) ?? versions[0]!;
    const source = first.parents.map((p) => graph.get(p)).find((p): p is Version => p !== undefined && p.recipeId !== recipeId);
    parentOf.set(recipeId, source ? { recipeId: source.recipeId, versionId: source.id } : null);
  }

  const children = new Map<string, string[]>();
  for (const [recipeId, parent] of parentOf) {
    if (!parent) continue;
    const list = children.get(parent.recipeId);
    if (list) list.push(recipeId);
    else children.set(parent.recipeId, [recipeId]);
  }

  const nodes = new Map<string, FamilyNode>();
  for (const [recipeId, versions] of byRecipe) {
    const parent = parentOf.get(recipeId) ?? null;
    nodes.set(recipeId, {
      recipeId,
      parentRecipeId: parent?.recipeId ?? null,
      forkedFromVersionId: parent?.versionId ?? null,
      versionIds: versions.map((v) => v.id),
      children: (children.get(recipeId) ?? []).sort(compare),
    });
  }
  const roots = [...nodes.values()].filter((n) => n.parentRecipeId === null).map((n) => n.recipeId).sort(compare);
  return { nodes, roots };
}

/** The original recipe at the top of `recipeId`'s family. */
export function familyRoot(tree: FamilyTree, recipeId: string): string | undefined {
  let current = tree.nodes.get(recipeId);
  const seen = new Set<string>();
  while (current && current.parentRecipeId !== null && !seen.has(current.recipeId)) {
    seen.add(current.recipeId);
    current = tree.nodes.get(current.parentRecipeId);
  }
  return current?.recipeId;
}

/**
 * Versions of the parent that a variant has not taken in yet, oldest first: everything `theirsHead`
 * descends from that `mineHead` does not. Empty means up to date. The UI's "update available" count.
 */
export function pendingVersions(graph: VersionGraph, mineHead: string, theirsHead: string): Result<Version[], HistoryError> {
  if (!graph.has(mineHead)) return err(unknownVersion(mineHead));
  if (!graph.has(theirsHead)) return err(unknownVersion(theirsHead));
  const have = ancestors(graph, mineHead);
  const pending = [...ancestors(graph, theirsHead)].filter((id) => !have.has(id)).map((id) => graph.get(id)!);
  return ok(pending.sort(byTimeThenId));
}
