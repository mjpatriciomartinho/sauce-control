import type { Snapshot } from "../model";
import type { Op } from "../ops";
import { equals } from "../rational";
import { scale, type ScaleError } from "../scale";
import { ok, type Result } from "../result";

/** Longest common subsequence of two id lists (ids are unique within a list). Deterministic. */
function longestCommonSubsequence(x: readonly string[], y: readonly string[]): Set<string> {
  const n = x.length;
  const m = y.length;
  const width = m + 1;
  const table = new Array<number>((n + 1) * width).fill(0);
  const at = (i: number, j: number): number => table[i * width + j] ?? 0;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] = x[i] === y[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const keep = new Set<string>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      keep.add(x[i]!);
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return keep;
}

/**
 * The ops that turn `a` into `b`, matched by id (requirements R5).
 *
 * `b` is rescaled to `a`'s servings first, so a recipe doubled in servings with doubled quantities has an empty diff.
 * Servings are never part of a diff. Ingredient order is not diffed (see canonicalize).
 *
 * Op order: removals, edits, ingredient additions, then step additions and moves left to right, so each
 * step is placed after the one before it in `b`. Moves are minimal: only steps outside the longest common
 * subsequence of the two orders move.
 *
 * Units are compared as written: "1 cup" and "240 ml" differ. Unit conversion is not part of the engine yet.
 * The list is not capped at LIMITS.maxOps. Very different recipes can need more ops than one version stores.
 */
export function diff(a: Snapshot, b: Snapshot): Result<Op[], ScaleError> {
  const scaled = scale(b, a.servings);
  if (!scaled.ok) return scaled;
  const target = scaled.value;

  const ops: Op[] = [];
  const aIngredients = new Map(a.ingredients.map((i) => [i.id, i]));
  const bIngredients = new Map(target.ingredients.map((i) => [i.id, i]));
  const aSteps = new Map(a.steps.map((s) => [s.id, s]));
  const bSteps = new Map(target.steps.map((s) => [s.id, s]));

  // 1. Removals first, so an id that changes kind (ingredient to step) can be re-added below.
  for (const i of a.ingredients) if (!bIngredients.has(i.id)) ops.push({ type: "remove_ingredient", id: i.id });
  for (const s of a.steps) if (!bSteps.has(s.id)) ops.push({ type: "remove_step", id: s.id });

  // 2. Edits to items present on both sides.
  for (const before of a.ingredients) {
    const after = bIngredients.get(before.id);
    if (!after) continue;
    if (!equals(before.qty, after.qty)) ops.push({ type: "set_quantity", id: before.id, qty: after.qty });
    if (before.unit !== after.unit) ops.push({ type: "set_unit", id: before.id, unit: after.unit });
    if (before.name !== after.name) ops.push({ type: "rename_ingredient", id: before.id, name: after.name });
    if (before.note !== after.note) ops.push({ type: "set_note", id: before.id, note: after.note ?? null });
  }
  for (const before of a.steps) {
    const after = bSteps.get(before.id);
    if (after && before.text !== after.text) ops.push({ type: "edit_step", id: before.id, text: after.text });
  }
  if (a.title !== target.title) ops.push({ type: "set_title", title: target.title });

  // 3. New ingredients.
  for (const i of target.ingredients) if (!aIngredients.has(i.id)) ops.push({ type: "add_ingredient", ingredient: i });

  // 4. Steps: add new ones and move displaced ones, walking `b` left to right.
  const commonInA = a.steps.filter((s) => bSteps.has(s.id)).map((s) => s.id);
  const commonInB = target.steps.filter((s) => aSteps.has(s.id)).map((s) => s.id);
  const staysPut = longestCommonSubsequence(commonInA, commonInB);
  let previous: string | null = null;
  for (const step of target.steps) {
    if (!aSteps.has(step.id)) ops.push({ type: "add_step", step, afterId: previous });
    else if (!staysPut.has(step.id)) ops.push({ type: "move_step", id: step.id, afterId: previous });
    previous = step.id;
  }

  return ok(ops);
}
