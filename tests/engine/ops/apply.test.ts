import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { LIMITS, applyOps, parseSnapshot, scale, type Op, type OpError, type Snapshot } from "../../../src/engine";
import { lasagna } from "../fixtures";
import { ALL_OP_TYPES, arbOps, arbSnapshot } from "../generators";
import { deepFreeze } from "../helpers";

const apply = (ops: Op[], from: Snapshot = lasagna): Snapshot => {
  const r = applyOps(deepFreeze(structuredClone(from)), ops);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};
const failure = (ops: Op[], from: Snapshot = lasagna): OpError => {
  const r = applyOps(from, ops);
  if (r.ok) throw new Error("expected failure");
  return r.error;
};
const stepIds = (s: Snapshot) => s.steps.map((x) => x.id);
const ing = (s: Snapshot, id: string) => s.ingredients.find((i) => i.id === id);
const newItem = { id: "ing_oil", name: "olive oil", qty: { n: 3, d: 1 }, unit: "tbsp" };

describe("applyOps: ingredient edits", () => {
  it("set_quantity changes only that quantity", () => {
    const r = apply([{ type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 2 } }]);
    expect(ing(r, "ing_flour")?.qty).toEqual({ n: 1, d: 2 });
    expect(ing(r, "ing_flour")?.name).toBe("flour");
    expect(r.ingredients).toHaveLength(lasagna.ingredients.length);
  });

  it("set_unit, rename_ingredient keep the id", () => {
    const r = apply([
      { type: "set_unit", id: "ing_milk", unit: "cup" },
      { type: "rename_ingredient", id: "ing_onion", name: "red onion" },
    ]);
    expect(ing(r, "ing_milk")?.unit).toBe("cup");
    expect(ing(r, "ing_onion")?.name).toBe("red onion");
  });

  it("set_note adds, changes and removes a note", () => {
    const added = apply([{ type: "set_note", id: "ing_salt", note: "to taste" }]);
    expect(ing(added, "ing_salt")?.note).toBe("to taste");
    const removed = apply([{ type: "set_note", id: "ing_cheese", note: null }]);
    expect("note" in ing(removed, "ing_cheese")!).toBe(false);
  });

  it("add_ingredient appends; remove_ingredient removes", () => {
    const added = apply([{ type: "add_ingredient", ingredient: newItem }]);
    expect(added.ingredients.at(-1)).toEqual(newItem);
    const removed = apply([{ type: "remove_ingredient", id: "ing_salt" }]);
    expect(ing(removed, "ing_salt")).toBeUndefined();
    expect(removed.ingredients).toHaveLength(lasagna.ingredients.length - 1);
  });

  it("swap_ingredient puts a new id in the same position", () => {
    const r = apply([{ type: "swap_ingredient", removeId: "ing_butter", add: newItem }]);
    const at = lasagna.ingredients.findIndex((i) => i.id === "ing_butter");
    expect(r.ingredients[at]).toEqual(newItem);
    expect(ing(r, "ing_butter")).toBeUndefined();
    expect(r.ingredients).toHaveLength(lasagna.ingredients.length);
  });
});

describe("applyOps: steps", () => {
  it("add_step inserts first, after a step, and at the end", () => {
    const step = (id: string) => ({ id, text: "New." });
    expect(stepIds(apply([{ type: "add_step", step: step("n1"), afterId: null }]))).toEqual(["n1", "step_sauce", "step_bechamel", "step_layer", "step_bake"]);
    expect(stepIds(apply([{ type: "add_step", step: step("n1"), afterId: "step_bechamel" }]))).toEqual(["step_sauce", "step_bechamel", "n1", "step_layer", "step_bake"]);
    expect(stepIds(apply([{ type: "add_step", step: step("n1"), afterId: "step_bake" }]))).toEqual(["step_sauce", "step_bechamel", "step_layer", "step_bake", "n1"]);
  });

  it("edit_step and remove_step", () => {
    const r = apply([
      { type: "edit_step", id: "step_bake", text: "Bake at 200 C for 30 minutes." },
      { type: "remove_step", id: "step_sauce" },
    ]);
    expect(r.steps.map((x) => x.id)).toEqual(["step_bechamel", "step_layer", "step_bake"]);
    expect(r.steps.at(-1)?.text).toBe("Bake at 200 C for 30 minutes.");
  });

  it("move_step to the front, the middle and the end (step order is data)", () => {
    expect(stepIds(apply([{ type: "move_step", id: "step_bake", afterId: null }]))).toEqual(["step_bake", "step_sauce", "step_bechamel", "step_layer"]);
    expect(stepIds(apply([{ type: "move_step", id: "step_bechamel", afterId: "step_sauce" }]))).toEqual(stepIds(lasagna));
    expect(stepIds(apply([{ type: "move_step", id: "step_sauce", afterId: "step_layer" }]))).toEqual(["step_bechamel", "step_layer", "step_sauce", "step_bake"]);
    expect(stepIds(apply([{ type: "move_step", id: "step_sauce", afterId: "step_bake" }]))).toEqual(["step_bechamel", "step_layer", "step_bake", "step_sauce"]);
  });

  it("move_step after itself is rejected", () => {
    expect(failure([{ type: "move_step", id: "step_bake", afterId: "step_bake" }])).toMatchObject({ code: "invalid_op", opIndex: 0 });
  });
});

describe("applyOps: servings and title", () => {
  it("set_servings rescales every quantity", () => {
    const r = apply([{ type: "set_servings", servings: 12 }]);
    expect(r.servings).toBe(12);
    expect(ing(r, "ing_beef")?.qty).toEqual({ n: 1000, d: 1 });
    expect(ing(r, "ing_flour")?.qty).toEqual({ n: 2, d: 3 });
  });

  it("set_servings with an invalid number is rejected", () => {
    const ops = [{ type: "set_servings", servings: 0 }] as Op[];
    expect(failure(ops)).toMatchObject({ code: "invalid_servings", opIndex: 0 });
  });

  it("set_title", () => {
    expect(apply([{ type: "set_title", title: "Light lasagna" }]).title).toBe("Light lasagna");
  });
});

describe("applyOps: errors", () => {
  const unknownIdCases: [string, Op][] = [
    ["set_quantity", { type: "set_quantity", id: "nope", qty: { n: 1, d: 1 } }],
    ["set_unit", { type: "set_unit", id: "nope", unit: "g" }],
    ["rename_ingredient", { type: "rename_ingredient", id: "nope", name: "x" }],
    ["set_note", { type: "set_note", id: "nope", note: null }],
    ["remove_ingredient", { type: "remove_ingredient", id: "nope" }],
    ["swap_ingredient", { type: "swap_ingredient", removeId: "nope", add: newItem }],
    ["add_step after unknown", { type: "add_step", step: { id: "n1", text: "x" }, afterId: "nope" }],
    ["edit_step", { type: "edit_step", id: "nope", text: "x" }],
    ["remove_step", { type: "remove_step", id: "nope" }],
    ["move_step unknown id", { type: "move_step", id: "nope", afterId: null }],
    ["move_step unknown target", { type: "move_step", id: "step_bake", afterId: "nope" }],
  ];
  it.each(unknownIdCases)("%s with an unknown id is rejected", (_name, op) => {
    expect(failure([op])).toMatchObject({ code: "unknown_id", opIndex: 0 });
  });

  it("an ingredient op cannot target a step id, and the other way round", () => {
    expect(failure([{ type: "set_quantity", id: "step_bake", qty: { n: 1, d: 1 } }]).code).toBe("unknown_id");
    expect(failure([{ type: "edit_step", id: "ing_salt", text: "x" }]).code).toBe("unknown_id");
  });

  it("new ids must be unused, across ingredients and steps", () => {
    expect(failure([{ type: "add_ingredient", ingredient: { ...newItem, id: "ing_salt" } }]).code).toBe("duplicate_id");
    expect(failure([{ type: "add_ingredient", ingredient: { ...newItem, id: "step_bake" } }]).code).toBe("duplicate_id");
    expect(failure([{ type: "add_step", step: { id: "ing_salt", text: "x" }, afterId: null }]).code).toBe("duplicate_id");
    expect(failure([{ type: "swap_ingredient", removeId: "ing_butter", add: { ...newItem, id: "ing_butter" } }]).code).toBe("duplicate_id");
  });

  it("is all or nothing: a bad op later in the list returns an error, the input is untouched", () => {
    const original = deepFreeze(structuredClone(lasagna));
    const r = applyOps(original, [
      { type: "set_title", title: "Changed" },
      { type: "remove_ingredient", id: "ing_salt" },
      { type: "remove_ingredient", id: "ing_salt" },
    ]);
    expect(r).toMatchObject({ ok: false, error: { code: "unknown_id", opIndex: 2 } });
    expect(original).toEqual(lasagna);
  });

  it("later ops can use items added by earlier ones", () => {
    const r = apply([
      { type: "add_ingredient", ingredient: newItem },
      { type: "set_quantity", id: "ing_oil", qty: { n: 1, d: 1 } },
      { type: "add_step", step: { id: "n1", text: "Oil the dish." }, afterId: null },
      { type: "move_step", id: "n1", afterId: "step_sauce" },
    ]);
    expect(ing(r, "ing_oil")?.qty).toEqual({ n: 1, d: 1 });
    expect(stepIds(r)).toEqual(["step_sauce", "n1", "step_bechamel", "step_layer", "step_bake"]);
  });

  it("rejects a result that breaks model limits", () => {
    const full: Snapshot = {
      ...lasagna,
      ingredients: Array.from({ length: LIMITS.maxIngredients }, (_, i) => ({ id: `f${i}`, name: "x", qty: { n: 1, d: 1 }, unit: "" })),
    };
    expect(failure([{ type: "add_ingredient", ingredient: newItem }], full)).toMatchObject({ code: "invalid_result", opIndex: 0 });
  });

  it("rejects hand-built ops with invalid values instead of storing them", () => {
    const bad = [{ type: "set_quantity", id: "ing_flour", qty: { n: 2, d: 4 } }] as Op[];
    expect(failure(bad).code).toBe("invalid_result");
  });

  it("reports overflow from set_servings", () => {
    const big: Snapshot = { ...lasagna, servings: 1, ingredients: [{ id: "x", name: "x", qty: { n: Number.MAX_SAFE_INTEGER, d: 1 }, unit: "" }] };
    expect(failure([{ type: "set_servings", servings: 1000 }], big).code).toBe("overflow");
  });

  it("rejects too many ops", () => {
    const ops: Op[] = Array.from({ length: LIMITS.maxOps + 1 }, () => ({ type: "set_title", title: "x" }));
    expect(failure(ops).code).toBe("too_many_ops");
  });
});

describe("applyOps: properties", () => {
  it("an empty list changes nothing", () => {
    fc.assert(
      fc.property(arbSnapshot, (s) => {
        expect(apply([], s)).toEqual(s);
      }),
    );
  });

  it("valid op lists always give a valid snapshot, and never modify the input", () => {
    fc.assert(
      fc.property(
        arbSnapshot.chain((s) => fc.tuple(fc.constant(s), arbOps(s))),
        ([s, ops]) => {
          const r = apply(ops, s); // inputs are deep-frozen: any mutation would throw
          expect(parseSnapshot(r).ok).toBe(true);
        },
      ),
    );
  });

  it("is all or nothing for any list followed by a bad op", () => {
    fc.assert(
      fc.property(
        arbSnapshot.chain((s) => fc.tuple(fc.constant(s), arbOps(s))),
        ([s, ops]) => {
          const bad: Op = { type: "remove_ingredient", id: "does_not_exist" };
          expect(failure([...ops, bad], s)).toMatchObject({ code: "unknown_id", opIndex: ops.length });
        },
      ),
    );
  });

  it("edits that are not add, remove or swap keep the same set of ids", () => {
    const keepIds = ALL_OP_TYPES.filter((t) => !["add_ingredient", "remove_ingredient", "swap_ingredient", "add_step", "remove_step"].includes(t));
    fc.assert(
      fc.property(
        arbSnapshot.chain((s) => fc.tuple(fc.constant(s), arbOps(s, { kinds: keepIds }))),
        ([s, ops]) => {
          const r = apply(ops, s);
          expect(r.ingredients.map((i) => i.id)).toEqual(s.ingredients.map((i) => i.id));
          expect([...stepIds(r)].sort()).toEqual([...stepIds(s)].sort());
        },
      ),
    );
  });

  it("moving a step never loses or duplicates steps", () => {
    fc.assert(
      fc.property(
        arbSnapshot.chain((s) => fc.tuple(fc.constant(s), arbOps(s, { kinds: ["move_step"], maxOps: 10 }))),
        ([s, ops]) => {
          expect([...stepIds(apply(ops, s))].sort()).toEqual([...stepIds(s)].sort());
        },
      ),
    );
  });

  it("set_servings alone keeps ids, names, units and steps", () => {
    fc.assert(
      fc.property(
        arbSnapshot.chain((s) => fc.tuple(fc.constant(s), arbOps(s, { kinds: ["set_servings"] }))),
        ([s, ops]) => {
          const r = apply(ops, s);
          expect(r.steps).toEqual(s.steps);
          expect(r.ingredients.map((i) => [i.id, i.name, i.unit])).toEqual(s.ingredients.map((i) => [i.id, i.name, i.unit]));
        },
      ),
    );
  });

  it("set_servings gives exactly the same result as scale", () => {
    fc.assert(
      fc.property(arbSnapshot, fc.integer({ min: 1, max: 48 }), (s, servings) => {
        const viaOp = applyOps(s, [{ type: "set_servings", servings }]);
        expect(viaOp).toEqual(scale(s, servings));
      }),
    );
  });

  it("a swap keeps the position and the number of ingredients", () => {
    fc.assert(
      fc.property(
        arbSnapshot.filter((s) => s.ingredients.length > 0),
        fc.nat(100),
        (s, pick) => {
          const target = s.ingredients[pick % s.ingredients.length]!;
          const add = { id: "swapped", name: "olive oil", qty: { n: 1, d: 1 }, unit: "tbsp" };
          const r = apply([{ type: "swap_ingredient", removeId: target.id, add }], s);
          expect(r.ingredients.map((i) => i.id)).toEqual(s.ingredients.map((i) => (i.id === target.id ? "swapped" : i.id)));
        },
      ),
    );
  });

  it("the generator produces every op type", () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(
        arbSnapshot.filter((s) => s.ingredients.length > 1 && s.steps.length > 1).chain((s) => arbOps(s, { maxOps: 12 })),
        (ops) => {
          for (const o of ops) seen.add(o.type);
        },
      ),
      { numRuns: 300 },
    );
    expect([...seen].sort()).toEqual([...ALL_OP_TYPES].sort());
  });
});
