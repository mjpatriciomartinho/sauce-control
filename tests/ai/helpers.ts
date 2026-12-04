import type { Ingredient, Op, Rational } from "../../src/engine";

/** Exact decimal text for a fraction whose denominator divides a power of ten, otherwise undefined. */
export function decimalOf(q: Rational): string | undefined {
  const d = BigInt(q.d);
  for (let k = 0; k <= 12; k++) {
    const scale = 10n ** BigInt(k);
    if (scale % d !== 0n) continue;
    const digits = (BigInt(q.n) * (scale / d)).toString().padStart(k + 1, "0");
    return k === 0 ? digits : `${digits.slice(0, -k)}.${digits.slice(-k)}`;
  }
  return undefined;
}

/** How the model might write a quantity: a decimal string when exact, else (or by choice) the fraction object. */
export const draftQty = (q: Rational, preferObject: boolean): string | Rational => (preferObject ? q : (decimalOf(q) ?? q));

/** An ingredient as the model sends it when adding: everything but the id. */
const newItem = (i: Ingredient, preferObject: boolean): Record<string, unknown> => ({
  name: i.name,
  qty: draftQty(i.qty, preferObject),
  unit: i.unit,
  ...(i.note === undefined ? {} : { note: i.note }),
});

/** What a model would send for an engine op: no ids on new items, quantities as strings or fractions. */
export function toDraft(op: Op, preferObject: boolean): Record<string, unknown> {
  switch (op.type) {
    case "set_quantity":
      return { ...op, qty: draftQty(op.qty, preferObject) };
    case "add_ingredient":
      return { type: op.type, ingredient: newItem(op.ingredient, preferObject) };
    case "swap_ingredient":
      return { type: op.type, removeId: op.removeId, add: newItem(op.add, preferObject) };
    case "add_step":
      return { type: op.type, step: { text: op.step.text }, afterId: op.afterId };
    default:
      return { ...op };
  }
}

/** The ids the engine ops give to new items, in order: what an id generator must return to reproduce them. */
export function newIdsOf(ops: readonly Op[]): string[] {
  return ops.flatMap((op) =>
    op.type === "add_ingredient" ? [op.ingredient.id] : op.type === "swap_ingredient" ? [op.add.id] : op.type === "add_step" ? [op.step.id] : [],
  );
}
