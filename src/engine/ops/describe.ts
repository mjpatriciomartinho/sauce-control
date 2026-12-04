import { LIMITS, type Snapshot } from "../model";
import { formatQty, type Rational } from "../rational";
import { err, ok, type Result } from "../result";
import { clip } from "../text";
import { applyOp, type OpError } from "./apply";
import { moveStepAfter } from "./lists";
import type { Op } from "./schema";

/**
 * Plain-English descriptions, generated from ops and never by the model (engine-rules.md rule 3).
 * Same op and same snapshot always give the same text. Quantities use the display format.
 */

const MAX_QUOTED = 80;
const clipText = (text: string): string => clip(text, MAX_QUOTED);

const amount = (qty: Rational, unit: string): string => (unit ? `${formatQty(qty)} ${unit}` : formatQty(qty));
const amountOf = (i: { qty: Rational; unit: string; name: string }): string => `${amount(i.qty, i.unit)} ${i.name}`;

/** Describe one op against the snapshot it will be applied to. Unknown ids fall back to the raw id, never throw. */
export function describeOp(op: Op, before: Snapshot): string {
  const ingredient = (id: string) => before.ingredients.find((i) => i.id === id);
  const stepNumber = (id: string): number | undefined => {
    const i = before.steps.findIndex((s) => s.id === id);
    return i === -1 ? undefined : i + 1;
  };
  const stepText = (id: string): string => clipText(before.steps.find((s) => s.id === id)?.text ?? id);

  switch (op.type) {
    case "set_quantity": {
      const old = ingredient(op.id);
      if (!old) return `Change the amount of ${op.id} to ${formatQty(op.qty)}`;
      const from = amount(old.qty, old.unit);
      const to = amount(op.qty, old.unit);
      return from === to ? `Adjust ${old.name} slightly (about ${to})` : `Change ${old.name} from ${from} to ${to}`;
    }
    case "set_unit": {
      const old = ingredient(op.id);
      return `Change the unit of ${old?.name ?? op.id} from ${old?.unit || "count"} to ${op.unit || "count"}`;
    }
    case "rename_ingredient":
      return `Rename "${ingredient(op.id)?.name ?? op.id}" to "${op.name}"`;
    case "set_note": {
      const old = ingredient(op.id);
      const name = old?.name ?? op.id;
      if (op.note === null) return `Remove the note from ${name}`;
      return old?.note === undefined ? `Add a note to ${name}: "${op.note}"` : `Change the note on ${name} to "${op.note}"`;
    }
    case "add_ingredient":
      return `Add ${amountOf(op.ingredient)}`;
    case "remove_ingredient":
      return `Remove ${ingredient(op.id)?.name ?? op.id}`;
    case "swap_ingredient":
      return `Swap ${ingredient(op.removeId)?.name ?? op.removeId} for ${amountOf(op.add)}`;
    case "add_step": {
      const at = op.afterId === null ? 1 : (stepNumber(op.afterId) ?? before.steps.length) + 1;
      return `Add step ${at}: "${clipText(op.step.text)}"`;
    }
    case "edit_step":
      return `Change step ${stepNumber(op.id) ?? "?"}: "${clipText(op.text)}"`;
    case "remove_step":
      return `Remove step ${stepNumber(op.id) ?? "?"}: "${stepText(op.id)}"`;
    case "move_step": {
      const moved = moveStepAfter(before.steps, op.id, op.afterId);
      const to = moved ? moved.findIndex((s) => s.id === op.id) + 1 : "?";
      return `Move step ${stepNumber(op.id) ?? "?"} ("${stepText(op.id)}") to position ${to}`;
    }
    case "set_servings":
      return `Change servings from ${before.servings} to ${op.servings}. All quantities are rescaled to match.`;
    case "set_title":
      return `Rename the recipe from "${before.title}" to "${op.title}"`;
    default: {
      const unreachable: never = op;
      return `Unknown change: ${JSON.stringify(unreachable)}`;
    }
  }
}

export type Preview = { readonly snapshot: Snapshot; readonly descriptions: readonly string[] };

/**
 * Validate, apply and describe a list of ops in one pass. Each description is written against the recipe as it
 * stands after the earlier ops, so "step 4" means step 4 at that point. This is what the preview screen shows.
 */
export function previewOps(snapshot: Snapshot, ops: readonly Op[]): Result<Preview, OpError> {
  if (ops.length > LIMITS.maxOps) {
    return err({ code: "too_many_ops", opIndex: 0, message: `A change can have at most ${LIMITS.maxOps} edits.` });
  }
  let current = snapshot;
  const descriptions: string[] = [];
  for (const [index, op] of ops.entries()) {
    const description = describeOp(op, current);
    const next = applyOp(current, op, index);
    if (!next.ok) return next;
    descriptions.push(description);
    current = next.value;
  }
  return ok({ snapshot: current, descriptions });
}
