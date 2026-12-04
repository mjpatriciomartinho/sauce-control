import { blameAll, buildGraph, diff, previewOps, type Op, type Snapshot, type Version, type VersionGraph } from "../../engine";
import { byTimeThenId, type RecipeMeta, type RecipeStore, type SandboxId } from "../../store";
import { formatDay } from "../format/date";

/**
 * What the recipe pages show about history: the versions with what changed in each, "who added this?" for every
 * ingredient and step, and which items a version touched. Plain data, worked out on the server with the engine.
 */

export type FamilyHistory = {
  readonly graph: VersionGraph;
  /** The recipes the graph covers: the one asked for and its ancestors (or, if needed, all of them). */
  readonly recipes: ReadonlyMap<string, RecipeMeta>;
  /** Each version's number within its own recipe: 1 for the first. */
  readonly numbers: ReadonlyMap<string, number>;
};

/**
 * Load a recipe's history and that of every recipe it descends from, so blame can follow an ingredient back to where it
 * came from. If a version points outside that line (it should not), everything in the sandbox is loaded instead, which is
 * at most 500 versions. Null if the recipe does not exist. Throws on history that cannot be read: that is a bug.
 */
export async function loadFamilyHistory(store: RecipeStore, sandbox: SandboxId, recipeId: string): Promise<FamilyHistory | null> {
  let current = await store.getRecipe(sandbox, recipeId);
  if (!current) return null;

  const recipes = new Map<string, RecipeMeta>();
  let versions: Version[] = [];
  while (current && !recipes.has(current.id)) {
    recipes.set(current.id, current);
    versions.push(...(await store.listVersions(sandbox, current.id)));
    current = current.parentRecipeId !== null ? await store.getRecipe(sandbox, current.parentRecipeId) : null;
  }

  let graph = buildGraph(versions);
  if (!graph.ok) {
    versions = [];
    for (const recipe of await store.listRecipes(sandbox)) {
      recipes.set(recipe.id, recipe);
      versions.push(...(await store.listVersions(sandbox, recipe.id)));
    }
    graph = buildGraph(versions);
    if (!graph.ok) throw new Error(`The history of "${recipeId}" cannot be read: ${graph.error.code}.`);
  }

  const numbers = new Map<string, number>();
  const byRecipe = new Map<string, Version[]>();
  for (const v of graph.value.values()) byRecipe.set(v.recipeId, [...(byRecipe.get(v.recipeId) ?? []), v]);
  for (const list of byRecipe.values()) list.sort(byTimeThenId).forEach((v, i) => numbers.set(v.id, i + 1));

  return { graph: graph.value, recipes, numbers };
}

type Source = { readonly recipeId: string; readonly recipeName: string; readonly versionNumber: number };

export type VersionOrigin =
  | { readonly kind: "first" }
  | { readonly kind: "edit" }
  /** The first version of a variant, made from a version of another recipe. */
  | ({ readonly kind: "variant" } & Source)
  /** An update from the parent recipe: it took in that recipe's changes. */
  | ({ readonly kind: "update" } & Source);

export type VersionSummary = {
  readonly id: string;
  readonly number: number;
  readonly author: string;
  readonly createdAt: string;
  readonly origin: VersionOrigin;
  /** What changed, in plain English, one line per edit. Empty for a first version. */
  readonly changes: readonly string[];
  /** The version this one was saved from (in this recipe, or the one a variant was made from). Null for a first version. */
  readonly previousId: string | null;
};

function sourceOf(history: FamilyHistory, versionId: string): Source {
  const v = history.graph.get(versionId)!;
  return { recipeId: v.recipeId, recipeName: history.recipes.get(v.recipeId)?.name ?? "another recipe", versionNumber: history.numbers.get(v.id) ?? 0 };
}

export function summarize(history: FamilyHistory, version: Version): VersionSummary {
  const [first, second] = version.parents;
  let origin: VersionOrigin;
  if (first === undefined) origin = { kind: "first" };
  else if (second !== undefined) origin = { kind: "update", ...sourceOf(history, second) };
  else if (history.graph.get(first)!.recipeId !== version.recipeId) origin = { kind: "variant", ...sourceOf(history, first) };
  else origin = { kind: "edit" };

  let changes: readonly string[] = [];
  if (first !== undefined) {
    const preview = previewOps(history.graph.get(first)!.snapshot, version.ops);
    changes = preview.ok ? preview.value.descriptions : [];
  }
  return { id: version.id, number: history.numbers.get(version.id) ?? 0, author: version.author, createdAt: version.createdAt, origin, changes, previousId: first ?? null };
}

/** A recipe's own versions, newest first. */
export function versionSummaries(history: FamilyHistory, recipeId: string): VersionSummary[] {
  return [...history.graph.values()]
    .filter((v) => v.recipeId === recipeId)
    .sort((a, b) => byTimeThenId(b, a))
    .map((v) => summarize(history, v));
}

/**
 * "Who added this?" for every ingredient and step of a version, as one sentence each (web-ui R3). When the item came from
 * an ancestor recipe, the sentence names that recipe (R3.2).
 */
export function blameNotes(history: FamilyHistory, versionId: string, viewingRecipeId: string): Record<string, string> {
  const all = blameAll(history.graph, versionId);
  if (!all.ok) throw new Error(`Cannot work out who added what in "${versionId}": ${all.error.code}.`);
  const notes: Record<string, string> = {};
  for (const [id, b] of all.value) {
    const day = formatDay(b.createdAt);
    const n = history.numbers.get(b.versionId) ?? 0;
    notes[id] =
      b.recipeId === viewingRecipeId
        ? `${b.author} added this on ${day} (version ${n}).`
        : `${b.author} added this to ${history.recipes.get(b.recipeId)?.name ?? "another recipe"} on ${day} (version ${n} of that recipe).`;
  }
  return notes;
}

/** What to mark on each side of a before-and-after view. */
export type SideHighlights = {
  readonly before: Readonly<Record<string, "removed" | "changed">>;
  readonly after: Readonly<Record<string, "added" | "changed">>;
};

/**
 * Which items some edits touched, for each side: removed and changed on the "before" recipe, added and changed on the
 * "after" one. Read from the edits themselves, because they say what was done: swapping two neighbouring steps could be
 * read as moving either one, and only the edit says which. A size or title change marks nothing.
 */
export function highlightsFromOps(before: Snapshot, after: Snapshot, ops: readonly Op[]): SideHighlights {
  const idsOf = (s: Snapshot) => new Set([...s.ingredients.map((i) => i.id), ...s.steps.map((x) => x.id)]);
  const inBefore = idsOf(before);
  const inAfter = idsOf(after);
  const b: Record<string, "removed" | "changed"> = {};
  const a: Record<string, "added" | "changed"> = {};

  const changed = (id: string) => {
    if (inBefore.has(id) && b[id] !== "removed") b[id] = "changed";
    if (inAfter.has(id) && a[id] !== "added") a[id] = "changed";
  };
  const removed = (id: string) => {
    if (inBefore.has(id)) b[id] = "removed";
  };
  const added = (id: string) => {
    if (inAfter.has(id)) a[id] = "added";
  };

  for (const op of ops) {
    switch (op.type) {
      case "add_ingredient":
        added(op.ingredient.id);
        break;
      case "add_step":
        added(op.step.id);
        break;
      case "swap_ingredient":
        removed(op.removeId);
        added(op.add.id);
        break;
      case "remove_ingredient":
      case "remove_step":
        removed(op.id);
        break;
      case "set_quantity":
      case "set_unit":
      case "rename_ingredient":
      case "set_note":
      case "edit_step":
      case "move_step":
        changed(op.id);
        break;
      default:
        break; // servings and title change no single item
    }
  }
  return { before: b, after: a };
}

/**
 * Which items a version added or changed, compared with the version it was made from. Uses the edits the version
 * recorded; if it recorded none, compares the two recipes at the same scale instead. Removed items are not in the
 * version, so only its list of changes names them.
 */
export function highlightsFor(history: FamilyHistory, versionId: string): Record<string, "added" | "changed"> {
  const version = history.graph.get(versionId);
  const parentId = version?.parents[0];
  if (!version || parentId === undefined) return {};
  const parent = history.graph.get(parentId)!.snapshot;

  let ops: readonly Op[] = version.ops;
  if (ops.length === 0) {
    const compared = diff(parent, version.snapshot);
    ops = compared.ok ? compared.value : [];
  }
  return { ...highlightsFromOps(parent, version.snapshot, ops).after };
}
