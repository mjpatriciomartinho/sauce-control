import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyOps, describeOp, previewOps, type Op } from "../../../src/engine";
import { lasagna } from "../fixtures";
import { arbOps, arbSnapshot } from "../generators";

const item = { id: "ing_oil", name: "olive oil", qty: { n: 3, d: 1 }, unit: "tbsp" };

describe("describeOp golden text", () => {
  const golden: [string, Op, string][] = [
    ["set_quantity with unit", { type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 2 } }, "Change flour from ⅓ cup to ½ cup"],
    ["set_quantity for a count", { type: "set_quantity", id: "ing_onion", qty: { n: 1, d: 2 } }, "Change onion from 1 to ½"],
    ["set_quantity with a decimal-looking value", { type: "set_quantity", id: "ing_onion", qty: { n: 67, d: 100 } }, "Change onion from 1 to ⅔"],
    ["set_quantity that rounds the same", { type: "set_quantity", id: "ing_flour", qty: { n: 34, d: 100 } }, "Adjust flour slightly (about ⅓ cup)"],
    ["set_unit", { type: "set_unit", id: "ing_flour", unit: "ml" }, "Change the unit of flour from cup to ml"],
    ["set_unit from a count", { type: "set_unit", id: "ing_onion", unit: "g" }, "Change the unit of onion from count to g"],
    ["rename_ingredient", { type: "rename_ingredient", id: "ing_onion", name: "red onion" }, 'Rename "onion" to "red onion"'],
    ["set_note adding", { type: "set_note", id: "ing_salt", note: "to taste" }, 'Add a note to salt: "to taste"'],
    ["set_note changing", { type: "set_note", id: "ing_cheese", note: "shredded" }, 'Change the note on mozzarella to "shredded"'],
    ["set_note removing", { type: "set_note", id: "ing_cheese", note: null }, "Remove the note from mozzarella"],
    ["add_ingredient with unit", { type: "add_ingredient", ingredient: item }, "Add 3 tbsp olive oil"],
    ["add_ingredient count", { type: "add_ingredient", ingredient: { id: "e", name: "eggs", qty: { n: 2, d: 1 }, unit: "" } }, "Add 2 eggs"],
    ["remove_ingredient", { type: "remove_ingredient", id: "ing_salt" }, "Remove salt"],
    ["swap_ingredient", { type: "swap_ingredient", removeId: "ing_butter", add: item }, "Swap butter for 3 tbsp olive oil"],
    ["add_step in the middle", { type: "add_step", step: { id: "n1", text: "Sprinkle with parmesan." }, afterId: "step_layer" }, 'Add step 4: "Sprinkle with parmesan."'],
    ["add_step first", { type: "add_step", step: { id: "n1", text: "Preheat the oven." }, afterId: null }, 'Add step 1: "Preheat the oven."'],
    ["edit_step", { type: "edit_step", id: "step_bake", text: "Bake at 200 C for 30 minutes." }, 'Change step 4: "Bake at 200 C for 30 minutes."'],
    ["remove_step", { type: "remove_step", id: "step_bake" }, 'Remove step 4: "Bake at 180 C for 40 minutes."'],
    ["move_step to the front", { type: "move_step", id: "step_bake", afterId: null }, 'Move step 4 ("Bake at 180 C for 40 minutes.") to position 1'],
    ["move_step to the end", { type: "move_step", id: "step_sauce", afterId: "step_bake" }, 'Move step 1 ("Brown the beef and onion, add tomatoes and simmer for 30 minutes.") to position 4'],
    ["set_servings", { type: "set_servings", servings: 12 }, "Change servings from 6 to 12. All quantities are rescaled to match."],
    ["set_title", { type: "set_title", title: "Light lasagna" }, 'Rename the recipe from "Grandma\'s lasagna" to "Light lasagna"'],
  ];
  it.each(golden)("%s", (_name, op, expected) => {
    expect(describeOp(op, lasagna)).toBe(expected);
  });

  it("clips very long step text", () => {
    const long = "word ".repeat(100).trim();
    const text = describeOp({ type: "edit_step", id: "step_bake", text: long }, lasagna);
    expect(text.endsWith('…"')).toBe(true);
    expect(text.length).toBeLessThan(120);
  });

  it("never throws for unknown ids", () => {
    expect(describeOp({ type: "remove_ingredient", id: "ghost" }, lasagna)).toBe("Remove ghost");
    expect(describeOp({ type: "edit_step", id: "ghost", text: "x" }, lasagna)).toBe('Change step ?: "x"');
  });
});

describe("previewOps", () => {
  it("returns the new recipe and one description per op, each written against the recipe at that point", () => {
    const r = previewOps(lasagna, [
      { type: "add_step", step: { id: "n1", text: "Preheat the oven." }, afterId: null },
      { type: "edit_step", id: "step_bake", text: "Bake at 200 C." },
    ]);
    expect(r).toMatchObject({
      ok: true,
      value: { descriptions: ['Add step 1: "Preheat the oven."', 'Change step 5: "Bake at 200 C."'] },
    });
  });

  it("fails with the op index when an op is invalid", () => {
    expect(previewOps(lasagna, [{ type: "set_title", title: "x" }, { type: "remove_step", id: "ghost" }])).toMatchObject({
      ok: false,
      error: { code: "unknown_id", opIndex: 1 },
    });
  });

  it("gives one non-empty description per op, deterministically", () => {
    fc.assert(
      fc.property(
        arbSnapshot.chain((s) => fc.tuple(fc.constant(s), arbOps(s))),
        ([s, ops]) => {
          const a = previewOps(s, ops);
          const b = previewOps(s, ops);
          expect(a).toEqual(b);
          if (!a.ok) throw new Error(a.error.message);
          expect(a.value.descriptions).toHaveLength(ops.length);
          for (const d of a.value.descriptions) expect(d.trim().length).toBeGreaterThan(0);
        },
      ),
    );
  });

  it("agrees with applyOps on the resulting recipe", () => {
    fc.assert(
      fc.property(
        arbSnapshot.chain((s) => fc.tuple(fc.constant(s), arbOps(s))),
        ([s, ops]) => {
          const p = previewOps(s, ops);
          const a = applyOps(s, ops);
          expect(p.ok && a.ok && p.value.snapshot).toEqual(a.ok && a.value);
        },
      ),
    );
  });
});
