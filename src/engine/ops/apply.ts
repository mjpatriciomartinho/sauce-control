import { LIMITS, parseSnapshot, type Ingredient, type ModelIssue, type Snapshot } from "../model";
import { scale } from "../scale";
import { err, ok, type Result } from "../result";
import { insertStepAfter, moveStepAfter } from "./lists";
import type { Op } from "./schema";

export type OpErrorCode =
  | "unknown_id"
  | "duplicate_id"
  | "invalid_op"
  | "invalid_servings"
  | "overflow"
  | "invalid_result"
  | "too_many_ops";

/** `opIndex` is the zero-based position of the failing op in the list. */
export type OpError = {
  readonly code: OpErrorCode;
  readonly opIndex: number;
  readonly message: string;
  readonly issues?: readonly ModelIssue[];
};

const fail = (code: OpErrorCode, opIndex: number, message: string): Result<never, OpError> =>
  err({ code, opIndex, message });

const idInUse = (s: Snapshot, id: string): boolean =>
  s.ingredients.some((i) => i.id === id) || s.steps.some((x) => x.id === id);

function updateIngredient(
  s: Snapshot,
  id: string,
  index: number,
  change: (ingredient: Ingredient) => Ingredient,
): Result<Snapshot, OpError> {
  if (!s.ingredients.some((i) => i.id === id)) return fail("unknown_id", index, `There is no ingredient with id "${id}".`);
  return ok({ ...s, ingredients: s.ingredients.map((i) => (i.id === id ? change(i) : i)) });
}

function updateStepText(s: Snapshot, id: string, index: number, text: string): Result<Snapshot, OpError> {
  if (!s.steps.some((x) => x.id === id)) return fail("unknown_id", index, `There is no step with id "${id}".`);
  return ok({ ...s, steps: s.steps.map((x) => (x.id === id ? { ...x, text } : x)) });
}

/** Apply one op, then check the whole result against the model schema (limits, unique ids, reduced fractions). */
export function applyOp(s: Snapshot, op: Op, index: number): Result<Snapshot, OpError> {
  const next = applyUnchecked(s, op, index);
  if (!next.ok) return next;
  const checked = parseSnapshot(next.value);
  if (checked.ok) return checked;
  const first = checked.error.issues[0];
  return err({
    code: "invalid_result",
    opIndex: index,
    message: `This change would make the recipe invalid${first ? ` (${first.path}: ${first.message})` : ""}.`,
    issues: checked.error.issues,
  });
}

function applyUnchecked(s: Snapshot, op: Op, index: number): Result<Snapshot, OpError> {
  switch (op.type) {
    case "set_quantity":
      return updateIngredient(s, op.id, index, (i) => ({ ...i, qty: op.qty }));

    case "set_unit":
      return updateIngredient(s, op.id, index, (i) => ({ ...i, unit: op.unit }));

    case "rename_ingredient":
      return updateIngredient(s, op.id, index, (i) => ({ ...i, name: op.name }));

    case "set_note":
      return updateIngredient(s, op.id, index, (i) => {
        const copy: Ingredient = { ...i };
        if (op.note === null) delete copy.note;
        else copy.note = op.note;
        return copy;
      });

    case "add_ingredient":
      if (idInUse(s, op.ingredient.id)) return fail("duplicate_id", index, `The id "${op.ingredient.id}" is already used.`);
      return ok({ ...s, ingredients: [...s.ingredients, op.ingredient] });

    case "remove_ingredient":
      if (!s.ingredients.some((i) => i.id === op.id)) return fail("unknown_id", index, `There is no ingredient with id "${op.id}".`);
      return ok({ ...s, ingredients: s.ingredients.filter((i) => i.id !== op.id) });

    case "swap_ingredient":
      if (!s.ingredients.some((i) => i.id === op.removeId)) {
        return fail("unknown_id", index, `There is no ingredient with id "${op.removeId}".`);
      }
      // A swap always creates a new id, so this also rejects reusing removeId.
      if (idInUse(s, op.add.id)) return fail("duplicate_id", index, `The id "${op.add.id}" is already used.`);
      return ok({ ...s, ingredients: s.ingredients.map((i) => (i.id === op.removeId ? op.add : i)) });

    case "add_step": {
      if (idInUse(s, op.step.id)) return fail("duplicate_id", index, `The id "${op.step.id}" is already used.`);
      const steps = insertStepAfter(s.steps, op.step, op.afterId);
      if (!steps) return fail("unknown_id", index, `There is no step with id "${String(op.afterId)}".`);
      return ok({ ...s, steps });
    }

    case "edit_step":
      return updateStepText(s, op.id, index, op.text);

    case "remove_step":
      if (!s.steps.some((x) => x.id === op.id)) return fail("unknown_id", index, `There is no step with id "${op.id}".`);
      return ok({ ...s, steps: s.steps.filter((x) => x.id !== op.id) });

    case "move_step": {
      if (op.afterId === op.id) return fail("invalid_op", index, "A step cannot be moved after itself.");
      if (!s.steps.some((x) => x.id === op.id)) return fail("unknown_id", index, `There is no step with id "${op.id}".`);
      const steps = moveStepAfter(s.steps, op.id, op.afterId);
      if (!steps) return fail("unknown_id", index, `There is no step with id "${String(op.afterId)}".`);
      return ok({ ...s, steps });
    }

    case "set_servings": {
      const scaled = scale(s, op.servings);
      if (scaled.ok) return scaled;
      return fail(scaled.error.code === "invalid_servings" ? "invalid_servings" : "overflow", index, scaled.error.message);
    }

    case "set_title":
      return ok({ ...s, title: op.title });

    default: {
      const unreachable: never = op;
      return fail("invalid_op", index, `Unknown operation: ${JSON.stringify(unreachable)}`);
    }
  }
}

/**
 * Apply ops in order and return a new snapshot. All or nothing: if any op fails, the error names the op
 * and no result is returned (requirements R2.2). The input is never modified.
 */
export function applyOps(snapshot: Snapshot, ops: readonly Op[]): Result<Snapshot, OpError> {
  if (ops.length > LIMITS.maxOps) return fail("too_many_ops", 0, `A change can have at most ${LIMITS.maxOps} edits.`);
  let current = snapshot;
  for (const [index, op] of ops.entries()) {
    const next = applyOp(current, op, index);
    if (!next.ok) return next;
    current = next.value;
  }
  return ok(current);
}
