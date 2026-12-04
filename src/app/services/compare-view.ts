import {
  buildGraph,
  diff,
  equals,
  err,
  familyRoot,
  familyTree,
  ok,
  scale,
  type Ingredient,
  type Op,
  type Rational,
  type Result,
  type ScaleError,
  type Snapshot,
  type Step,
  type Version,
} from "../../engine";
import type { RecipeStore, SandboxId } from "../../store";

/**
 * "Compare" (git's diff, drawn on the recipe): two versions laid out as one recipe, with what was added, taken out,
 * changed and moved marked on it. Any two versions of one family can be compared, across variants too.
 *
 * The "before" recipe is rescaled to the "after" one's servings first, so a recipe that was only resized shows no
 * changes, and amounts read the same way on both sides. Items are matched by id, never by name.
 */

/** A run of text, and whether it is in both versions, only the newer one or only the older one. */
export type Piece = { readonly text: string; readonly kind: "same" | "added" | "removed" };
export type RowStatus = "same" | "added" | "removed" | "changed";
export type Amount = { readonly qty: Rational; readonly unit: string };

export type IngredientRow = {
  readonly id: string;
  readonly status: RowStatus;
  /** Null on the side the ingredient is not on. */
  readonly before: Amount | null;
  readonly after: Amount | null;
  readonly amountChanged: boolean;
  readonly name: readonly Piece[];
  /** Empty when neither side has a note. */
  readonly note: readonly Piece[];
};

export type StepRow = {
  readonly id: string;
  readonly status: RowStatus;
  /** Its number in the newer version, or null for a step that was taken out. */
  readonly number: number | null;
  /** Set when the step moved: its number in the older version. */
  readonly movedFrom: number | null;
  readonly text: readonly Piece[];
};

export type Comparison = {
  readonly titleBefore: string;
  readonly titleAfter: string;
  /** Both are shown for this many servings. */
  readonly servings: number;
  /** The older version's own servings, when it was rescaled to match. */
  readonly rescaledFrom: number | null;
  readonly ingredients: readonly IngredientRow[];
  readonly steps: readonly StepRow[];
  readonly counts: { readonly added: number; readonly removed: number; readonly changed: number; readonly moved: number };
};

/** Above this many token pairs a changed text is shown as old-then-new instead of word by word. */
const MAX_WORD_PAIRS = 40_000;

/** A text as words, each with the spaces after it, so changes are shown a whole word at a time. */
const words = (text: string): string[] => text.match(/^\s+|\S+\s*/g) ?? [];

/** Which words were taken out and which put in, turning `before` into `after`. */
export function wordDiff(before: string, after: string): Piece[] {
  if (before === after) return before ? [{ text: before, kind: "same" }] : [];
  const a = words(before);
  const b = words(after);
  if (a.length * b.length > MAX_WORD_PAIRS) {
    return [
      ...(before ? [{ text: before, kind: "removed" as const }] : []),
      ...(after ? [{ text: after, kind: "added" as const }] : []),
    ];
  }
  const width = b.length + 1;
  const table = new Array<number>((a.length + 1) * width).fill(0);
  const at = (i: number, j: number) => table[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const pieces: Piece[] = [];
  const push = (text: string, kind: Piece["kind"]) => {
    const last = pieces[pieces.length - 1];
    if (last && last.kind === kind) pieces[pieces.length - 1] = { text: last.text + text, kind };
    else pieces.push({ text, kind });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      push(a[i++]!, "same");
      j++;
    } else if (j >= b.length || (i < a.length && at(i + 1, j) >= at(i, j + 1))) push(a[i++]!, "removed");
    else push(b[j++]!, "added");
  }
  return pieces;
}

/**
 * The newer list in its order, with the items only the older one has put back where they were: right after the item
 * that came before them in the older list.
 */
function interleave<T extends { readonly id: string }>(older: readonly T[], newer: readonly T[]): { id: string; before?: T; after?: T }[] {
  const olderById = new Map(older.map((x) => [x.id, x]));
  const out: { id: string; before?: T; after?: T }[] = newer.map((x) => {
    const before = olderById.get(x.id);
    return before ? { id: x.id, before, after: x } : { id: x.id, after: x };
  });
  const newerIds = new Set(newer.map((x) => x.id));
  older.forEach((item, index) => {
    if (newerIds.has(item.id)) return;
    let at = 0;
    for (let k = index - 1; k >= 0; k--) {
      const found = out.findIndex((row) => row.id === older[k]!.id);
      if (found >= 0) {
        at = found + 1;
        break;
      }
    }
    out.splice(at, 0, { id: item.id, before: item });
  });
  return out;
}

const whole = (text: string, kind: Piece["kind"]): Piece[] => (text ? [{ text, kind }] : []);

function ingredientRow(id: string, before: Ingredient | undefined, after: Ingredient | undefined): IngredientRow {
  const amount = (i: Ingredient | undefined): Amount | null => (i ? { qty: i.qty, unit: i.unit } : null);
  if (!before || !after) {
    const only = (before ?? after)!;
    const kind = before ? "removed" : "added";
    return { id, status: kind, before: amount(before), after: amount(after), amountChanged: false, name: whole(only.name, kind), note: whole(only.note ?? "", kind) };
  }
  const amountChanged = !equals(before.qty, after.qty) || before.unit !== after.unit;
  const name = wordDiff(before.name, after.name);
  const note = wordDiff(before.note ?? "", after.note ?? "");
  const textChanged = before.name !== after.name || (before.note ?? "") !== (after.note ?? "");
  return { id, status: amountChanged || textChanged ? "changed" : "same", before: amount(before), after: amount(after), amountChanged, name, note };
}

/**
 * `before` and `after` as one recipe with every difference marked. Fails only if rescaling overflows.
 *
 * `recordedOps`: when `after` was saved from `before` (directly or a few versions on), the edits saved on the way. They say which step was
 * moved: swapping two neighbours could be read as moving either one, and only the edit knows.
 */
export function compareSnapshots(before: Snapshot, after: Snapshot, recordedOps?: readonly Op[]): Result<Comparison, ScaleError> {
  const scaled = scale(before, after.servings);
  if (!scaled.ok) return scaled;
  const older = scaled.value;
  const ops = diff(older, after);
  if (!ops.ok) return ops;
  const movesIn = (list: readonly Op[]) => list.flatMap((op) => (op.type === "move_step" ? [op.id] : []));
  const afterIds = new Set(after.steps.map((x) => x.id));
  const olderIds = new Set(older.steps.map((x) => x.id));
  // A recorded move that put a step back where it was is not shown. Its neighbours' order is what counts.
  const sameNeighbours = (id: string) => {
    const commonOld = older.steps.map((x) => x.id).filter((x) => afterIds.has(x));
    const commonNew = after.steps.map((x) => x.id).filter((x) => olderIds.has(x));
    return commonOld.indexOf(id) === commonNew.indexOf(id) && commonOld[commonOld.indexOf(id) - 1] === commonNew[commonNew.indexOf(id) - 1];
  };
  const moved = new Set(
    (recordedOps ? movesIn(recordedOps) : movesIn(ops.value)).filter((id) => afterIds.has(id) && olderIds.has(id) && !(recordedOps && sameNeighbours(id))),
  );

  const ingredients = interleave(older.ingredients, after.ingredients).map((row) => ingredientRow(row.id, row.before, row.after));

  const oldNumber = new Map(older.steps.map((s, i) => [s.id, i + 1]));
  const newNumber = new Map(after.steps.map((s, i) => [s.id, i + 1]));
  const steps = interleave<Step>(older.steps, after.steps).map((row): StepRow => {
    const isMoved = moved.has(row.id);
    const base = { id: row.id, number: newNumber.get(row.id) ?? null, movedFrom: isMoved ? (oldNumber.get(row.id) ?? null) : null };
    if (!row.before) return { ...base, status: "added", text: whole(row.after!.text, "added") };
    if (!row.after) return { ...base, status: "removed", text: whole(row.before.text, "removed") };
    const changed = row.before.text !== row.after.text;
    return { ...base, status: changed ? "changed" : "same", text: wordDiff(row.before.text, row.after.text) };
  });

  const all = [...ingredients, ...steps];
  const count = (status: RowStatus) => all.filter((r) => r.status === status).length;
  return ok({
    titleBefore: before.title,
    titleAfter: after.title,
    servings: after.servings,
    rescaledFrom: before.servings !== after.servings ? before.servings : null,
    ingredients,
    steps,
    counts: { added: count("added"), removed: count("removed"), changed: count("changed"), moved: moved.size },
  });
}

/** One version a visitor can pick, named the way the page says it. */
export type VersionChoice = {
  readonly id: string;
  readonly recipeId: string;
  readonly recipeName: string;
  readonly number: number;
  readonly latest: boolean;
};

export type ComparePage = {
  /** Every version of the family, grouped by recipe in family order, oldest version first. */
  readonly choices: readonly { readonly recipeId: string; readonly recipeName: string; readonly versions: readonly VersionChoice[] }[];
  readonly before: VersionChoice;
  readonly after: VersionChoice;
  readonly comparison: Comparison;
};

export const choiceLabel = (c: VersionChoice) => `${c.recipeName}, version ${c.number}${c.latest ? " (latest)" : ""}`;

/**
 * What the compare page shows for a recipe. Without a choice it compares the recipe's latest version with its parent
 * recipe's latest (how the two differ now), or, for an original, with the version before. A chosen version must belong
 * to the same family; anything else falls back to the default. Null if the recipe is not there.
 */
export async function loadComparison(
  store: RecipeStore,
  sandbox: SandboxId,
  recipeId: string,
  chosen: { readonly before?: string | undefined; readonly after?: string | undefined } = {},
): Promise<Result<ComparePage, ScaleError> | null> {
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

  const choices: { recipeId: string; recipeName: string; versions: VersionChoice[] }[] = [];
  const byId = new Map<string, VersionChoice>();
  const seen = new Set<string>();
  const visit = (id: string) => {
    const node = tree.nodes.get(id);
    if (!node || seen.has(id)) return;
    seen.add(id);
    const recipeName = meta.get(id)?.name ?? "A recipe";
    const list = node.versionIds.map((vid, i) => ({ id: vid, recipeId: id, recipeName, number: i + 1, latest: heads.get(id) === vid }));
    for (const c of list) byId.set(c.id, c);
    choices.push({ recipeId: id, recipeName, versions: list });
    for (const child of node.children) visit(child);
  };
  visit(rootId);

  const headId = heads.get(recipeId);
  const head = headId ? byId.get(headId) : undefined;
  if (!head) return null;
  const pick = (id: string | undefined) => (id !== undefined ? byId.get(id) : undefined);
  const after = pick(chosen.after) ?? head;
  const parentHead = (() => {
    const parentId = tree.nodes.get(recipeId)?.parentRecipeId;
    const id = parentId ? heads.get(parentId) : undefined;
    return id ? byId.get(id) : undefined;
  })();
  const previous = pick(graph.value.get(after.id)?.parents[0]);
  const before = pick(chosen.before) ?? (chosen.after === undefined ? parentHead : undefined) ?? previous ?? after;

  const afterVersion = graph.value.get(after.id)!;
  // When `before` is an earlier version on the same line (first parents), the edits saved on the way say what moved.
  const recorded: Op[] = [];
  let walk: Version | undefined = afterVersion;
  while (walk && walk.id !== before.id) {
    recorded.unshift(...walk.ops);
    walk = walk.parents[0] !== undefined ? graph.value.get(walk.parents[0]) : undefined;
  }
  const comparison = compareSnapshots(graph.value.get(before.id)!.snapshot, afterVersion.snapshot, walk && before.id !== after.id ? recorded : undefined);
  if (!comparison.ok) return err(comparison.error);
  return ok({ choices, before, after, comparison: comparison.value });
}
