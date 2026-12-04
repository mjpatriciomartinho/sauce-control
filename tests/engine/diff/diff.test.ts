import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyOps, canonicalize, diff, parseOps, scale, type Op, type Snapshot } from "../../../src/engine";
import { lasagna } from "../fixtures";
import { arbOps, arbSnapshot } from "../generators";

const diffOk = (a: Snapshot, b: Snapshot): Op[] => {
  const r = diff(a, b);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const applyOk = (s: Snapshot, ops: Op[]): Snapshot => {
  const r = applyOps(s, ops);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};
const scaleOk = (s: Snapshot, servings: number): Snapshot => {
  const r = scale(s, servings);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

describe("diff examples", () => {
  it("is empty for equal recipes", () => {
    expect(diffOk(lasagna, structuredClone(lasagna))).toEqual([]);
  });

  it("reports a quantity change as one op, not remove and re-add", () => {
    const b = applyOk(lasagna, [{ type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 2 } }]);
    expect(diffOk(lasagna, b)).toEqual([{ type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 2 } }]);
  });

  it("reports a rename, unit change and note change as separate small ops", () => {
    const b = applyOk(lasagna, [
      { type: "rename_ingredient", id: "ing_onion", name: "red onion" },
      { type: "set_unit", id: "ing_milk", unit: "cup" },
      { type: "set_note", id: "ing_cheese", note: null },
    ]);
    // Ops follow the ingredient order of the first recipe: onion, milk, cheese.
    expect(diffOk(lasagna, b)).toEqual([
      { type: "rename_ingredient", id: "ing_onion", name: "red onion" },
      { type: "set_unit", id: "ing_milk", unit: "cup" },
      { type: "set_note", id: "ing_cheese", note: null },
    ]);
  });

  it("shows a swap as a removal plus an addition (new id)", () => {
    const add = { id: "ing_oil", name: "olive oil", qty: { n: 3, d: 1 }, unit: "tbsp" };
    const b = applyOk(lasagna, [{ type: "swap_ingredient", removeId: "ing_butter", add }]);
    expect(diffOk(lasagna, b)).toEqual([
      { type: "remove_ingredient", id: "ing_butter" },
      { type: "add_ingredient", ingredient: add },
    ]);
  });

  it("is empty when the other recipe is the same recipe at another size", () => {
    expect(diffOk(lasagna, scaleOk(lasagna, 12))).toEqual([]);
    expect(diffOk(lasagna, scaleOk(lasagna, 4))).toEqual([]);
  });

  it("reports real changes at the first recipe's scale, even when sizes differ", () => {
    const bigger = applyOk(scaleOk(lasagna, 12), [{ type: "set_quantity", id: "ing_beef", qty: { n: 1100, d: 1 } }]);
    expect(diffOk(lasagna, bigger)).toEqual([{ type: "set_quantity", id: "ing_beef", qty: { n: 550, d: 1 } }]);
  });

  it("moving one step is exactly one move op", () => {
    const b = applyOk(lasagna, [{ type: "move_step", id: "step_bake", afterId: null }]);
    expect(diffOk(lasagna, b)).toEqual([{ type: "move_step", id: "step_bake", afterId: null }]);
    const c = applyOk(lasagna, [{ type: "move_step", id: "step_sauce", afterId: "step_bake" }]);
    expect(diffOk(lasagna, c)).toEqual([{ type: "move_step", id: "step_sauce", afterId: "step_bake" }]);
  });

  it("adds a step in the middle after its neighbour", () => {
    const step = { id: "n1", text: "Sprinkle with parmesan." };
    const b = applyOk(lasagna, [{ type: "add_step", step, afterId: "step_layer" }]);
    expect(diffOk(lasagna, b)).toEqual([{ type: "add_step", step, afterId: "step_layer" }]);
  });

  it("handles an id that changes from step to ingredient", () => {
    const b: Snapshot = { ...lasagna, steps: lasagna.steps.filter((s) => s.id !== "step_bake"), ingredients: [...lasagna.ingredients, { id: "step_bake", name: "x", qty: { n: 1, d: 1 }, unit: "" }] };
    expect(applyOk(lasagna, diffOk(lasagna, b))).toEqual(b);
  });

  it("reports an overflow instead of rounding when the other recipe cannot be rescaled", () => {
    // Rescaling b from 1 serving up to a's 1000 multiplies its quantities by 1000.
    const big: Snapshot = { ...lasagna, servings: 1, ingredients: [{ id: "x", name: "x", qty: { n: Number.MAX_SAFE_INTEGER, d: 1 }, unit: "" }] };
    expect(diff({ ...lasagna, servings: 1000 }, big)).toMatchObject({ ok: false, error: { code: "overflow" } });
  });
});

describe("diff properties", () => {
  const arbPair = fc.tuple(arbSnapshot, arbSnapshot);
  const arbDerived = arbSnapshot.chain((a) => fc.tuple(fc.constant(a), arbOps(a, { maxOps: 8 })));

  it("P4: applying the diff to a gives b, at a's servings (ingredient order aside)", () => {
    fc.assert(
      fc.property(arbPair, ([a, b]) => {
        const result = applyOk(a, diffOk(a, b));
        expect(canonicalize(result)).toEqual(canonicalize(scaleOk(b, a.servings)));
      }),
    );
  });

  it("P4 also holds when b was made from a by edits", () => {
    fc.assert(
      fc.property(arbDerived, ([a, ops]) => {
        const b = applyOk(a, ops);
        expect(canonicalize(applyOk(a, diffOk(a, b)))).toEqual(canonicalize(scaleOk(b, a.servings)));
      }),
    );
  });

  it("P5: the diff of a recipe with itself, or with a rescaled copy, is empty", () => {
    fc.assert(
      fc.property(arbSnapshot, fc.integer({ min: 1, max: 48 }), (a, servings) => {
        expect(diffOk(a, a)).toEqual([]);
        expect(diffOk(a, scaleOk(a, servings))).toEqual([]);
      }),
    );
  });

  it("never removes and re-adds an id that is present on both sides", () => {
    fc.assert(
      fc.property(arbPair, ([a, b]) => {
        const kept = new Set(a.ingredients.map((i) => i.id).filter((id) => b.ingredients.some((i) => i.id === id)));
        const keptSteps = new Set(a.steps.map((s) => s.id).filter((id) => b.steps.some((s) => s.id === id)));
        for (const op of diffOk(a, b)) {
          if (op.type === "remove_ingredient") expect(kept.has(op.id)).toBe(false);
          if (op.type === "add_ingredient") expect(kept.has(op.ingredient.id)).toBe(false);
          if (op.type === "remove_step") expect(keptSteps.has(op.id)).toBe(false);
          if (op.type === "add_step") expect(keptSteps.has(op.step.id)).toBe(false);
        }
      }),
    );
  });

  it("produces ops that pass the op schema", () => {
    fc.assert(
      fc.property(arbPair, ([a, b]) => {
        expect(parseOps(diffOk(a, b)).ok).toBe(true);
      }),
    );
  });

  it("moves each displaced step once, never more than the number of steps", () => {
    fc.assert(
      fc.property(arbPair, ([a, b]) => {
        const moves = diffOk(a, b).filter((op) => op.type === "move_step");
        expect(moves.length).toBeLessThanOrEqual(Math.max(0, Math.min(a.steps.length, b.steps.length) - 1));
        expect(new Set(moves.map((m) => m.id)).size).toBe(moves.length);
      }),
    );
  });

  it("moving a single step is a single move op", () => {
    fc.assert(
      fc.property(
        arbSnapshot.filter((s) => s.steps.length >= 2),
        fc.nat(50),
        fc.nat(50),
        (a, pick, target) => {
          const step = a.steps[pick % a.steps.length]!;
          const others = a.steps.filter((s) => s.id !== step.id);
          const afterId = target % (others.length + 1) === 0 ? null : others[(target % (others.length + 1)) - 1]!.id;
          const b = applyOk(a, [{ type: "move_step", id: step.id, afterId }]);
          const ops = diffOk(a, b);
          expect(ops.length).toBeLessThanOrEqual(1);
          if (ops.length === 1) expect(ops[0]!.type).toBe("move_step");
        },
      ),
    );
  });

  it("is deterministic", () => {
    fc.assert(
      fc.property(arbPair, ([a, b]) => {
        expect(diffOk(a, b)).toEqual(diffOk(a, b));
      }),
    );
  });
});
