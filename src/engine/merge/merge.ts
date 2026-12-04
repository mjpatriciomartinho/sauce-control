import { parseSnapshot, type Ingredient, type Snapshot, type Step } from "../model";
import { equals, formatQty, type Rational } from "../rational";
import { scale } from "../scale";
import { err, ok, type Result } from "../result";
import { clip } from "../text";
import { mergeSequence } from "./sequence";
import type { Clash, Decisions, MergeError, MergeOutcome, MergeResult } from "./types";

/**
 * Three-way merge ("update from parent"). `base` is the common ancestor, `mine` the variant, `theirs` the parent.
 *
 * Rules (requirements R6, engine-rules.md):
 * - Everything is compared at the base's servings, so rescaled copies merge as if never rescaled (rule 5).
 * - Items are matched by id. For each field: same change on both sides, or a change on one side only, merges
 *   automatically. Different changes to the same field are a clash.
 * - An ingredient's quantity and unit travel together as one "amount" ("2 cup" is not "2" plus "cup").
 * - One side removing what the other changed is a clash. One side removing what the other left alone is a removal.
 * - Both sides adding items keeps both. Step order merges as described in sequence.ts.
 * - Servings: if only one side changed them, take that and rescale. If both did, differently, that is a clash.
 * - Deterministic. Clashes are sorted by id. Swapping mine and theirs gives the same clashes with sides swapped.
 */

type Context = { readonly decisions: Decisions; readonly clashes: Clash[] };

const takesParent = (ctx: Context, clashId: string): boolean => ctx.decisions[clashId] === "take_parents";

type Base<T> = { readonly value: T } | undefined;

/** Which side's value wins for one field, or "clash". With no base value, any difference is a clash. */
function pick3<T>(base: Base<T>, mine: T, theirs: T, same: (a: T, b: T) => boolean): "mine" | "theirs" | "clash" {
  if (same(mine, theirs)) return "mine";
  if (base && same(base.value, mine)) return "theirs";
  if (base && same(base.value, theirs)) return "mine";
  return "clash";
}

function resolveField<T>(ctx: Context, base: Base<T>, mine: T, theirs: T, same: (a: T, b: T) => boolean, clash: () => Clash): T {
  const winner = pick3(base, mine, theirs, same);
  if (winner === "mine") return mine;
  if (winner === "theirs") return theirs;
  const c = clash();
  ctx.clashes.push(c);
  return takesParent(ctx, c.id) ? theirs : mine;
}

const sameText = (a: string, b: string): boolean => a === b;
const amountText = (qty: Rational, unit: string): string => (unit ? `${formatQty(qty)} ${unit}` : formatQty(qty));
type Amount = { readonly qty: Rational; readonly unit: string };
const sameAmount = (a: Amount, b: Amount): boolean => equals(a.qty, b.qty) && a.unit === b.unit;
const sameNote = (a: string | undefined, b: string | undefined): boolean => a === b;
const noteText = (note: string | undefined): string => (note === undefined ? "no note" : `"${note}"`);

const sameIngredient = (a: Ingredient, b: Ingredient): boolean =>
  a.name === b.name && sameAmount(a, b) && a.note === b.note;
const sameStep = (a: Step, b: Step): boolean => a.text === b.text;

/**
 * Merge one item (ingredient or step) across the three versions. Returns undefined when it ends up removed.
 * `both` merges the fields when the item exists on both sides.
 */
function mergeItem<E extends { readonly id: string }>(
  ctx: Context,
  base: E | undefined,
  mine: E | undefined,
  theirs: E | undefined,
  same: (a: E, b: E) => boolean,
  label: (item: E) => string,
  both: (base: E | undefined, mine: E, theirs: E) => E,
): E | undefined {
  if (mine && theirs) return both(base, mine, theirs);
  const only = mine ?? theirs;
  if (!only) return undefined; // removed on both sides
  if (!base) return only; // added on one side
  if (same(base, only)) return undefined; // removed on one side, untouched on the other

  // Removed on one side, changed on the other.
  const clash: Clash = {
    id: `${only.id}:presence`,
    kind: "removed_vs_edited",
    entityId: only.id,
    mine: mine ? "Kept, with changes" : "Removed",
    theirs: theirs ? "Kept, with changes" : "Removed",
    description: mine
      ? `${label(only)}: you changed it, but the parent removed it.`
      : `${label(only)}: you removed it, but the parent changed it.`,
  };
  ctx.clashes.push(clash);
  return takesParent(ctx, clash.id) ? theirs : mine;
}

function mergeIngredient(ctx: Context, base: Ingredient | undefined, mine: Ingredient, theirs: Ingredient): Ingredient {
  const id = mine.id;
  const name = resolveField(ctx, base && { value: base.name }, mine.name, theirs.name, sameText, () => ({
    id: `${id}:name`,
    kind: "field",
    entityId: id,
    field: "name",
    mine: `"${mine.name}"`,
    theirs: `"${theirs.name}"`,
    description: `You call this ingredient "${mine.name}", the parent calls it "${theirs.name}".`,
  }));
  const amount = resolveField<Amount>(
    ctx,
    base && { value: { qty: base.qty, unit: base.unit } },
    { qty: mine.qty, unit: mine.unit },
    { qty: theirs.qty, unit: theirs.unit },
    sameAmount,
    () => ({
      id: `${id}:amount`,
      kind: "field",
      entityId: id,
      field: "amount",
      mine: amountText(mine.qty, mine.unit),
      theirs: amountText(theirs.qty, theirs.unit),
      description: `${name}: you use ${amountText(mine.qty, mine.unit)}, the parent uses ${amountText(theirs.qty, theirs.unit)}.`,
    }),
  );
  const note = resolveField<string | undefined>(ctx, base && { value: base.note }, mine.note, theirs.note, sameNote, () => ({
    id: `${id}:note`,
    kind: "field",
    entityId: id,
    field: "note",
    mine: noteText(mine.note),
    theirs: noteText(theirs.note),
    description: `${name}: your note is ${noteText(mine.note)}, the parent's note is ${noteText(theirs.note)}.`,
  }));
  return { id, name, qty: amount.qty, unit: amount.unit, ...(note === undefined ? {} : { note }) };
}

function mergeStep(ctx: Context, base: Step | undefined, mine: Step, theirs: Step): Step {
  const id = mine.id;
  const text = resolveField(ctx, base && { value: base.text }, mine.text, theirs.text, sameText, () => ({
    id: `${id}:text`,
    kind: "field",
    entityId: id,
    field: "text",
    mine: clip(mine.text, 80),
    theirs: clip(theirs.text, 80),
    description: `Step "${clip((base ?? mine).text, 40)}": you and the parent changed it in different ways.`,
  }));
  return { id, text };
}

const byId = <E extends { readonly id: string }>(list: readonly E[]): Map<string, E> => new Map(list.map((e) => [e.id, e]));
const idsOf = (list: readonly { readonly id: string }[]): string[] => list.map((e) => e.id);

function mergeItems<E extends { readonly id: string }>(
  ctx: Context,
  base: readonly E[],
  mine: readonly E[],
  theirs: readonly E[],
  same: (a: E, b: E) => boolean,
  label: (item: E) => string,
  both: (base: E | undefined, mine: E, theirs: E) => E,
): Map<string, E> {
  const b = byId(base);
  const m = byId(mine);
  const t = byId(theirs);
  const merged = new Map<string, E>();
  for (const id of new Set([...b.keys(), ...m.keys(), ...t.keys()])) {
    const item = mergeItem(ctx, b.get(id), m.get(id), t.get(id), same, label, both);
    if (item) merged.set(id, item);
  }
  return merged;
}

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Merge with decisions applied. Returns the resulting recipe and every clash found, whether decided or not.
 * Clashes with no decision keep mine, which is what `merge` reports as the provisional recipe.
 */
export function mergeWithDecisions(
  base: Snapshot,
  mine: Snapshot,
  theirs: Snapshot,
  decisions: Decisions = {},
): Result<MergeOutcome, MergeError> {
  const mineAtBase = scale(mine, base.servings);
  if (!mineAtBase.ok) return mineAtBase;
  const theirsAtBase = scale(theirs, base.servings);
  if (!theirsAtBase.ok) return theirsAtBase;
  const m = mineAtBase.value;
  const t = theirsAtBase.value;

  const ctx: Context = { decisions, clashes: [] };

  const ingredients = mergeItems(ctx, base.ingredients, m.ingredients, t.ingredients, sameIngredient, (i) => i.name, (b, m2, t2) => mergeIngredient(ctx, b, m2, t2));
  const steps = mergeItems(ctx, base.steps, m.steps, t.steps, sameStep, (s) => `Step "${clip(s.text, 40)}"`, (b, m2, t2) => mergeStep(ctx, b, m2, t2));

  // Ingredient order never clashes: nothing reorders ingredients, so mine's order wins on a tie.
  const ingredientOrder = mergeSequence(idsOf(base.ingredients), idsOf(m.ingredients), idsOf(t.ingredients), new Set(ingredients.keys()), "mine");

  const stepChoice = takesParent(ctx, "steps:order") ? "theirs" : "mine";
  const stepOrder = mergeSequence(idsOf(base.steps), idsOf(m.steps), idsOf(t.steps), new Set(steps.keys()), stepChoice);
  if (stepOrder.conflict) {
    // Each side's own steps in its own order. This does not depend on how other clashes are decided,
    // so swapping mine and theirs only swaps the two texts.
    const text = (list: readonly Step[]): string => list.map((s) => clip(s.text, 30)).join(" | ");
    ctx.clashes.push({
      id: "steps:order",
      kind: "step_order",
      mine: text(m.steps),
      theirs: text(t.steps),
      description: "You and the parent both changed the order of the steps, in different ways.",
    });
  }

  const title = resolveField(ctx, { value: base.title }, mine.title, theirs.title, sameText, () => ({
    id: "recipe:title",
    kind: "field",
    field: "title",
    mine: `"${mine.title}"`,
    theirs: `"${theirs.title}"`,
    description: `You call the recipe "${mine.title}", the parent calls it "${theirs.title}".`,
  }));

  // Servings are compared as originally written. Quantities were already brought to the base scale above.
  const servings = resolveField(ctx, { value: base.servings }, mine.servings, theirs.servings, (a, b) => a === b, () => ({
    id: "recipe:servings",
    kind: "servings",
    field: "servings",
    mine: `${mine.servings} servings`,
    theirs: `${theirs.servings} servings`,
    description: `You serve ${mine.servings}, the parent serves ${theirs.servings}.`,
  }));

  const atBaseScale: Snapshot = {
    title,
    servings: base.servings,
    ingredients: ingredientOrder.order.map((id) => ingredients.get(id)!),
    steps: stepOrder.order.map((id) => steps.get(id)!),
  };
  const rescaled = scale(atBaseScale, servings);
  if (!rescaled.ok) return rescaled;

  const checked = parseSnapshot(rescaled.value);
  if (!checked.ok) {
    return err({
      code: "invalid_result",
      message: "The merged recipe is not valid. This usually means an id was used for two different things.",
      issues: checked.error.issues,
    });
  }

  return ok({ snapshot: checked.value, clashes: [...ctx.clashes].sort((a, b) => compareIds(a.id, b.id)) });
}

/** Merge and report: a finished recipe, or the clashes with a provisional recipe that keeps mine. */
export function merge(base: Snapshot, mine: Snapshot, theirs: Snapshot): Result<MergeResult, MergeError> {
  const outcome = mergeWithDecisions(base, mine, theirs);
  if (!outcome.ok) return outcome;
  const { snapshot, clashes } = outcome.value;
  return ok(clashes.length === 0 ? { kind: "clean", snapshot } : { kind: "clashes", clashes, partial: snapshot });
}
