import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  canonicalize,
  merge,
  mergeWithDecisions,
  scale,
  type Clash,
  type Decisions,
  type Op,
  type Snapshot,
} from "../../../src/engine";
import { applyOps } from "../../../src/engine";
import { lasagna } from "../fixtures";
import { arbOps, arbThreeWay } from "../generators";

const edit = (ops: Op[], from: Snapshot = lasagna): Snapshot => {
  const r = applyOps(from, ops);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};
const scaleOk = (s: Snapshot, servings: number): Snapshot => {
  const r = scale(s, servings);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const outcome = (mine: Snapshot, theirs: Snapshot, decisions: Decisions = {}, base: Snapshot = lasagna) => {
  const r = mergeWithDecisions(base, mine, theirs, decisions);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};
const ing = (s: Snapshot, id: string) => s.ingredients.find((i) => i.id === id);
const ids = (s: Snapshot) => [...s.ingredients.map((i) => i.id), ...s.steps.map((x) => x.id)];
const stepIds = (s: Snapshot) => s.steps.map((x) => x.id);
const clashIds = (clashes: readonly Clash[]) => clashes.map((c) => c.id);
const half = { n: 1, d: 2 };
const quarter = { n: 1, d: 4 };
const setQty = (id: string, qty: { n: number; d: number }): Op => ({ type: "set_quantity", id, qty });

describe("merge: automatic changes", () => {
  it("an untouched variant takes the parent's change (R6.1)", () => {
    const theirs = edit([setQty("ing_flour", half)]);
    const r = merge(lasagna, lasagna, theirs);
    expect(r).toEqual({ ok: true, value: { kind: "clean", snapshot: theirs } });
  });

  it("a parent that did not change keeps the variant's change", () => {
    const mine = edit([setQty("ing_flour", half)]);
    expect(merge(lasagna, mine, lasagna)).toEqual({ ok: true, value: { kind: "clean", snapshot: mine } });
  });

  it("edits to different items both apply", () => {
    const mine = edit([setQty("ing_flour", half)]);
    const theirs = edit([setQty("ing_butter", { n: 30, d: 1 })]);
    const { snapshot, clashes } = outcome(mine, theirs);
    expect(clashes).toEqual([]);
    expect(ing(snapshot, "ing_flour")?.qty).toEqual(half);
    expect(ing(snapshot, "ing_butter")?.qty).toEqual({ n: 30, d: 1 });
  });

  it("the same change on both sides is applied once, with no clash (R6.2)", () => {
    const both = edit([setQty("ing_flour", half), { type: "edit_step", id: "step_bake", text: "Bake at 200 C." }]);
    const { snapshot, clashes } = outcome(both, both);
    expect(clashes).toEqual([]);
    expect(snapshot).toEqual(both);
  });

  it("changes to different fields of one ingredient both apply", () => {
    const mine = edit([{ type: "rename_ingredient", id: "ing_onion", name: "red onion" }]);
    const theirs = edit([setQty("ing_onion", half), { type: "set_note", id: "ing_onion", note: "diced" }]);
    const { snapshot, clashes } = outcome(mine, theirs);
    expect(clashes).toEqual([]);
    expect(ing(snapshot, "ing_onion")).toEqual({ id: "ing_onion", name: "red onion", qty: half, unit: "", note: "diced" });
  });

  it("both sides adding items keeps both, and nothing clashes (R6.5)", () => {
    const mine = edit([{ type: "add_ingredient", ingredient: { id: "m1", name: "thyme", qty: { n: 1, d: 1 }, unit: "tsp" } }]);
    const theirs = edit([{ type: "add_ingredient", ingredient: { id: "t1", name: "basil", qty: { n: 5, d: 1 }, unit: "g" } }]);
    const { snapshot, clashes } = outcome(mine, theirs);
    expect(clashes).toEqual([]);
    expect(ids(snapshot)).toEqual(expect.arrayContaining(["m1", "t1"]));
    expect(snapshot.ingredients).toHaveLength(lasagna.ingredients.length + 2);
  });

  it("a swap in the variant survives a parent change elsewhere, in the same position", () => {
    const oil = { id: "m1", name: "olive oil", qty: { n: 3, d: 1 }, unit: "tbsp" };
    const mine = edit([{ type: "swap_ingredient", removeId: "ing_butter", add: oil }]);
    const theirs = edit([setQty("ing_salt", half)]);
    const { snapshot } = outcome(mine, theirs);
    expect(snapshot.ingredients.map((i) => i.id)).toEqual(mine.ingredients.map((i) => i.id));
    expect(ing(snapshot, "ing_salt")?.qty).toEqual(half);
  });

  it("a removal on one side wins over an untouched item on the other", () => {
    const mine = edit([{ type: "remove_ingredient", id: "ing_salt" }]);
    const theirs = edit([{ type: "remove_step", id: "step_bake" }]);
    const { snapshot, clashes } = outcome(mine, theirs);
    expect(clashes).toEqual([]);
    expect(ing(snapshot, "ing_salt")).toBeUndefined();
    expect(stepIds(snapshot)).not.toContain("step_bake");
  });

  it("both sides removing the same item removes it once", () => {
    const gone = edit([{ type: "remove_ingredient", id: "ing_salt" }]);
    const { snapshot, clashes } = outcome(gone, gone);
    expect(clashes).toEqual([]);
    expect(ing(snapshot, "ing_salt")).toBeUndefined();
  });

  it("the title follows whichever side changed it", () => {
    const renamed = edit([{ type: "set_title", title: "Light lasagna" }]);
    expect(outcome(renamed, lasagna).snapshot.title).toBe("Light lasagna");
    expect(outcome(lasagna, renamed).snapshot.title).toBe("Light lasagna");
  });
});

describe("merge: clashes", () => {
  const mine = edit([setQty("ing_flour", half)]);
  const theirs = edit([setQty("ing_flour", quarter)]);

  it("different changes to one field are a clash with both values (R6.3)", () => {
    const r = merge(lasagna, mine, theirs);
    expect(r).toMatchObject({ ok: true, value: { kind: "clashes" } });
    if (!r.ok || r.value.kind !== "clashes") throw new Error("expected clashes");
    expect(r.value.clashes).toEqual([
      {
        id: "ing_flour:amount",
        kind: "field",
        entityId: "ing_flour",
        field: "amount",
        mine: "½ cup",
        theirs: "¼ cup",
        description: "flour: you use ½ cup, the parent uses ¼ cup.",
      },
    ]);
    expect(ing(r.value.partial, "ing_flour")?.qty).toEqual(half);
  });

  it("decisions pick a side for each clash (R7.1)", () => {
    expect(ing(outcome(mine, theirs, { "ing_flour:amount": "take_parents" }).snapshot, "ing_flour")?.qty).toEqual(quarter);
    expect(ing(outcome(mine, theirs, { "ing_flour:amount": "keep_mine" }).snapshot, "ing_flour")?.qty).toEqual(half);
  });

  it("decided clashes are still reported, so callers can check coverage", () => {
    expect(clashIds(outcome(mine, theirs, { "ing_flour:amount": "take_parents" }).clashes)).toEqual(["ing_flour:amount"]);
  });

  it("quantity and unit travel together: a new quantity and a new unit clash", () => {
    const m = edit([setQty("ing_flour", half)]);
    const t = edit([{ type: "set_unit", id: "ing_flour", unit: "ml" }]);
    expect(clashIds(outcome(m, t).clashes)).toEqual(["ing_flour:amount"]);
  });

  it("clashes on names, notes and step text have their own ids", () => {
    const m = edit([
      { type: "rename_ingredient", id: "ing_onion", name: "red onion" },
      { type: "set_note", id: "ing_salt", note: "sea salt" },
      { type: "edit_step", id: "step_bake", text: "Bake 35 minutes." },
      { type: "set_title", title: "Mine" },
    ]);
    const t = edit([
      { type: "rename_ingredient", id: "ing_onion", name: "white onion" },
      { type: "set_note", id: "ing_salt", note: "table salt" },
      { type: "edit_step", id: "step_bake", text: "Bake 45 minutes." },
      { type: "set_title", title: "Theirs" },
    ]);
    expect(clashIds(outcome(m, t).clashes)).toEqual(["ing_onion:name", "ing_salt:note", "recipe:title", "step_bake:text"]);
    const allParent = outcome(m, t, Object.fromEntries(clashIds(outcome(m, t).clashes).map((id) => [id, "take_parents" as const]))).snapshot;
    expect(ing(allParent, "ing_onion")?.name).toBe("white onion");
    expect(ing(allParent, "ing_salt")?.note).toBe("table salt");
    expect(allParent.steps.find((s) => s.id === "step_bake")?.text).toBe("Bake 45 minutes.");
    expect(allParent.title).toBe("Theirs");
  });

  it("removed on one side and changed on the other is a clash, both ways round (R6.4)", () => {
    const removed = edit([{ type: "remove_ingredient", id: "ing_flour" }]);
    const changed = edit([setQty("ing_flour", half)]);

    const a = outcome(removed, changed);
    expect(a.clashes).toMatchObject([{ id: "ing_flour:presence", kind: "removed_vs_edited", mine: "Removed", theirs: "Kept, with changes" }]);
    expect(ing(a.snapshot, "ing_flour")).toBeUndefined();
    expect(ing(outcome(removed, changed, { "ing_flour:presence": "take_parents" }).snapshot, "ing_flour")?.qty).toEqual(half);

    const b = outcome(changed, removed);
    expect(b.clashes).toMatchObject([{ id: "ing_flour:presence", mine: "Kept, with changes", theirs: "Removed" }]);
    expect(ing(b.snapshot, "ing_flour")?.qty).toEqual(half);
    expect(ing(outcome(changed, removed, { "ing_flour:presence": "take_parents" }).snapshot, "ing_flour")).toBeUndefined();
  });

  it("removing a step that the other side edited is a clash", () => {
    const removed = edit([{ type: "remove_step", id: "step_bake" }]);
    const edited = edit([{ type: "edit_step", id: "step_bake", text: "Bake 35 minutes." }]);
    expect(clashIds(outcome(edited, removed).clashes)).toEqual(["step_bake:presence"]);
  });

  it("two different items added under the same id clash instead of silently picking one", () => {
    const x = (qty: { n: number; d: number }): Op => ({ type: "add_ingredient", ingredient: { id: "same", name: "x", qty, unit: "g" } });
    expect(clashIds(outcome(edit([x(half)]), edit([x(quarter)])).clashes)).toEqual(["same:amount"]);
    expect(outcome(edit([x(half)]), edit([x(half)])).clashes).toEqual([]);
  });

  it("reports an error, not a broken recipe, when one id means two different things", () => {
    const m = edit([{ type: "add_ingredient", ingredient: { id: "dup", name: "x", qty: half, unit: "" } }]);
    const t = edit([{ type: "add_step", step: { id: "dup", text: "x" }, afterId: null }]);
    expect(mergeWithDecisions(lasagna, m, t)).toMatchObject({ ok: false, error: { code: "invalid_result" } });
  });
});

describe("merge: servings", () => {
  it("a parent that doubled the servings brings the variant's edits along, rescaled (R6.7)", () => {
    const mine = edit([setQty("ing_beef", { n: 400, d: 1 })]); // 6 servings, less beef
    const theirs = edit([{ type: "set_servings", servings: 12 }, { type: "edit_step", id: "step_bake", text: "Bake 45 minutes." }]);
    const { snapshot, clashes } = outcome(mine, theirs);
    expect(clashes).toEqual([]);
    expect(snapshot.servings).toBe(12);
    expect(ing(snapshot, "ing_beef")?.qty).toEqual({ n: 800, d: 1 }); // 400 g for 6 = 800 g for 12
    expect(ing(snapshot, "ing_flour")?.qty).toEqual({ n: 2, d: 3 });
    expect(snapshot.steps.find((s) => s.id === "step_bake")?.text).toBe("Bake 45 minutes.");
  });

  it("a variant at another size merges as if it were never rescaled", () => {
    const mine = edit([{ type: "set_servings", servings: 4 }, setQty("ing_beef", { n: 400, d: 1 })]); // 4 servings: 400 g (was 333 g)
    const theirs = edit([setQty("ing_flour", half)]);
    const { snapshot, clashes } = outcome(mine, theirs);
    expect(clashes).toEqual([]);
    expect(snapshot.servings).toBe(4);
    expect(ing(snapshot, "ing_beef")?.qty).toEqual({ n: 400, d: 1 });
    expect(ing(snapshot, "ing_flour")?.qty).toEqual({ n: 1, d: 3 }); // 1/2 cup for 6 = 1/3 cup for 4
  });

  it("different servings on each side is a clash on servings only", () => {
    const mine = edit([{ type: "set_servings", servings: 4 }]);
    const theirs = edit([{ type: "set_servings", servings: 12 }]);
    const r = outcome(mine, theirs);
    expect(r.clashes).toMatchObject([{ id: "recipe:servings", kind: "servings", mine: "4 servings", theirs: "12 servings" }]);
    expect(r.snapshot.servings).toBe(4);
    expect(outcome(mine, theirs, { "recipe:servings": "take_parents" }).snapshot.servings).toBe(12);
    // Same quantities per serving either way: nothing else clashes.
    expect(ing(r.snapshot, "ing_beef")?.qty).toEqual({ n: 1000, d: 3 });
  });

  it("the same servings change on both sides is not a clash", () => {
    const both = edit([{ type: "set_servings", servings: 8 }]);
    expect(outcome(both, both).clashes).toEqual([]);
  });

  it("reports overflow instead of rounding", () => {
    const big: Snapshot = { ...lasagna, servings: 1, ingredients: [{ id: "x", name: "x", qty: { n: Number.MAX_SAFE_INTEGER, d: 1 }, unit: "" }] };
    expect(mergeWithDecisions({ ...lasagna, servings: 1000 }, big, big)).toMatchObject({ ok: false, error: { code: "overflow" } });
  });
});

describe("merge: step order (R6.6)", () => {
  const moveToFront = edit([{ type: "move_step", id: "step_bake", afterId: null }]);

  it("a reorder on one side carries over, with edits from the other", () => {
    const theirs = edit([{ type: "edit_step", id: "step_layer", text: "Layer everything twice." }]);
    const { snapshot, clashes } = outcome(moveToFront, theirs);
    expect(clashes).toEqual([]);
    expect(stepIds(snapshot)).toEqual(["step_bake", "step_sauce", "step_bechamel", "step_layer"]);
    expect(snapshot.steps.find((s) => s.id === "step_layer")?.text).toBe("Layer everything twice.");
  });

  it("the parent's reorder reaches an untouched variant", () => {
    expect(stepIds(outcome(lasagna, moveToFront).snapshot)).toEqual(["step_bake", "step_sauce", "step_bechamel", "step_layer"]);
  });

  it("the same reorder on both sides is not a clash", () => {
    expect(outcome(moveToFront, moveToFront).clashes).toEqual([]);
  });

  it("different reorders on both sides are one clash, and the decision picks the order", () => {
    const mine = moveToFront;
    const theirs = edit([{ type: "move_step", id: "step_sauce", afterId: "step_bake" }]);
    const r = outcome(mine, theirs);
    expect(r.clashes).toMatchObject([{ id: "steps:order", kind: "step_order" }]);
    expect(stepIds(r.snapshot)).toEqual(stepIds(mine));
    expect(stepIds(outcome(mine, theirs, { "steps:order": "take_parents" }).snapshot)).toEqual(stepIds(theirs));
  });

  it("the order clash shows each side's own steps, whatever happens to other clashes (found by a 5000-case run)", () => {
    // mine removes step_bake, theirs edits it (a clash), and both reorder the remaining steps differently.
    const mine = edit([
      { type: "remove_step", id: "step_bake" },
      { type: "move_step", id: "step_layer", afterId: null },
    ]);
    const theirs = edit([
      { type: "edit_step", id: "step_bake", text: "Bake 45 minutes." },
      { type: "move_step", id: "step_sauce", afterId: "step_layer" },
    ]);
    const a = outcome(mine, theirs).clashes;
    const b = outcome(theirs, mine).clashes;
    expect(clashIds(a)).toEqual(["step_bake:presence", "steps:order"]);
    const order = (cs: readonly Clash[]) => cs.find((c) => c.id === "steps:order")!;
    expect(order(a).mine).toBe(order(b).theirs);
    expect(order(a).theirs).toBe(order(b).mine);
    expect(order(a).mine.split(" | ")).toHaveLength(mine.steps.length);
  });

  it("a step added by the variant keeps its place when the parent reorders other steps", () => {
    const mine = edit([{ type: "add_step", step: { id: "m1", text: "Rest for 10 minutes." }, afterId: "step_bake" }]);
    const { snapshot, clashes } = outcome(mine, moveToFront);
    expect(clashes).toEqual([]);
    expect(stepIds(snapshot)).toEqual(["step_bake", "m1", "step_sauce", "step_bechamel", "step_layer"]);
  });

  it("steps added at the same spot on both sides are ordered by id, whichever side is mine", () => {
    const m = edit([{ type: "add_step", step: { id: "m1", text: "Mine." }, afterId: "step_layer" }]);
    const t = edit([{ type: "add_step", step: { id: "t1", text: "Theirs." }, afterId: "step_layer" }]);
    const expected = ["step_sauce", "step_bechamel", "step_layer", "m1", "t1", "step_bake"];
    expect(stepIds(outcome(m, t).snapshot)).toEqual(expected);
    expect(stepIds(outcome(t, m).snapshot)).toEqual(expected);
  });

  it("a step added after a step the parent removed moves up to the previous neighbour", () => {
    const mine = edit([{ type: "add_step", step: { id: "m1", text: "Rest." }, afterId: "step_bechamel" }]);
    const theirs = edit([{ type: "remove_step", id: "step_bechamel" }]);
    expect(stepIds(outcome(mine, theirs).snapshot)).toEqual(["step_sauce", "m1", "step_layer", "step_bake"]);
  });
});

describe("merge: properties", () => {
  const equivalent = (a: Snapshot, b: Snapshot) => expect(canonicalize(a)).toEqual(canonicalize(b));
  const merged = (base: Snapshot, mine: Snapshot, theirs: Snapshot, decisions: Decisions = {}) => {
    const r = mergeWithDecisions(base, mine, theirs, decisions);
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    return r.value;
  };
  const swapSides = (c: Clash) => ({ id: c.id, kind: c.kind, mine: c.theirs, theirs: c.mine });

  it("the generated cases reach every kind of clash, so the properties below are not vacuous", () => {
    const seen = new Map<string, number>();
    for (const { base, mine, theirs } of fc.sample(arbThreeWay, 3000)) {
      for (const c of merged(base, mine, theirs).clashes) {
        const key = c.kind === "field" ? `field:${c.field}` : c.kind;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
    }
    for (const key of ["field:amount", "field:name", "field:note", "field:text", "field:title", "removed_vs_edited", "step_order", "servings"]) {
      expect(seen.get(key) ?? 0, `no generated case produced a "${key}" clash`).toBeGreaterThan(0);
    }
  });

  it("P1: an untouched variant ends up equal to its parent", () => {
    fc.assert(
      fc.property(arbThreeWay, ({ base, theirs }) => {
        const r = merged(base, base, theirs);
        expect(r.clashes).toEqual([]);
        equivalent(r.snapshot, theirs);
      }),
    );
  });

  it("P2: a parent that did not change leaves the variant as it was", () => {
    fc.assert(
      fc.property(arbThreeWay, ({ base, mine }) => {
        const r = merged(base, mine, base);
        expect(r.clashes).toEqual([]);
        equivalent(r.snapshot, mine);
      }),
    );
  });

  it("P3: merging identical edits gives that edit, with no clashes", () => {
    fc.assert(
      fc.property(arbThreeWay, ({ base, mine }) => {
        const r = merged(base, mine, mine);
        expect(r.clashes).toEqual([]);
        equivalent(r.snapshot, mine);
      }),
    );
  });

  it("P7: rescaling either side first changes nothing except the servings", () => {
    fc.assert(
      fc.property(arbThreeWay, fc.integer({ min: 1, max: 24 }), fc.integer({ min: 1, max: 24 }), ({ base, mine, theirs }, a, b) => {
        const plain = merged(base, mine, theirs);
        const rescaled = merged(base, scaleOk(mine, a), scaleOk(theirs, b));
        const contentClashes = (cs: readonly Clash[]) => clashIds(cs).filter((id) => id !== "recipe:servings");
        expect(contentClashes(rescaled.clashes)).toEqual(contentClashes(plain.clashes));
        equivalent(scaleOk(rescaled.snapshot, base.servings), scaleOk(plain.snapshot, base.servings));
      }),
    );
  });

  it("P8: when a merge is clean, swapping mine and theirs gives the same recipe", () => {
    fc.assert(
      fc.property(arbThreeWay, ({ base, mine, theirs }) => {
        const a = merged(base, mine, theirs);
        fc.pre(a.clashes.length === 0);
        const b = merged(base, theirs, mine);
        expect(b.clashes).toEqual([]);
        equivalent(a.snapshot, b.snapshot);
      }),
    );
  });

  it("P9: swapping mine and theirs gives the same clashes with the sides swapped", () => {
    fc.assert(
      fc.property(arbThreeWay, ({ base, mine, theirs }) => {
        const a = merged(base, mine, theirs).clashes.map(swapSides);
        const b = merged(base, theirs, mine).clashes.map((c) => ({ id: c.id, kind: c.kind, mine: c.mine, theirs: c.theirs }));
        expect(b).toEqual(a);
      }),
    );
  });

  it("P10: no id is lost or invented", () => {
    fc.assert(
      fc.property(arbThreeWay, ({ base, mine, theirs }) => {
        const result = ids(merged(base, mine, theirs).snapshot);
        const allowed = new Set([...ids(mine), ...ids(theirs)]);
        for (const id of result) expect(allowed.has(id)).toBe(true);
        const inBoth = ids(mine).filter((id) => ids(theirs).includes(id));
        for (const id of inBoth) expect(result).toContain(id);
      }),
    );
  });

  it("P11: each surviving step appears exactly once, and the order is a permutation of them", () => {
    fc.assert(
      fc.property(arbThreeWay, ({ base, mine, theirs }) => {
        const result = stepIds(merged(base, mine, theirs).snapshot);
        expect(new Set(result).size).toBe(result.length);
        const bothHave = stepIds(mine).filter((id) => stepIds(theirs).includes(id));
        for (const id of bothHave) expect(result).toContain(id);
      }),
    );
  });

  it("P12: deciding every clash for one side gives that side's value on every clashed field", () => {
    fc.assert(
      fc.property(arbThreeWay, ({ base, mine, theirs }) => {
        const first = merged(base, mine, theirs);
        const all = (d: "keep_mine" | "take_parents"): Decisions => Object.fromEntries(first.clashes.map((c) => [c.id, d]));
        const m = scaleOk(mine, base.servings);
        const t = scaleOk(theirs, base.servings);
        const check = (side: Snapshot, decision: "keep_mine" | "take_parents") => {
          const r = merged(base, mine, theirs, all(decision));
          const atBase = scaleOk(r.snapshot, base.servings);
          for (const c of first.clashes) {
            if (c.kind !== "field") continue;
            if (c.id === "recipe:title") expect(atBase.title).toBe(side.title);
            const sideIng = side.ingredients.find((i) => i.id === c.entityId);
            const gotIng = atBase.ingredients.find((i) => i.id === c.entityId);
            if (c.field === "name") expect(gotIng?.name).toBe(sideIng?.name);
            if (c.field === "amount") expect([gotIng?.qty, gotIng?.unit]).toEqual([sideIng?.qty, sideIng?.unit]);
            if (c.field === "note") expect(gotIng?.note).toBe(sideIng?.note);
            if (c.field === "text") expect(atBase.steps.find((s) => s.id === c.entityId)?.text).toBe(side.steps.find((s) => s.id === c.entityId)?.text);
          }
        };
        check(m, "keep_mine");
        check(t, "take_parents");
      }),
    );
  });

  it("with no decisions, the provisional recipe is the same as deciding keep_mine everywhere", () => {
    fc.assert(
      fc.property(arbThreeWay, ({ base, mine, theirs }) => {
        const first = merged(base, mine, theirs);
        const all = Object.fromEntries(first.clashes.map((c) => [c.id, "keep_mine" as const]));
        expect(merged(base, mine, theirs, all).snapshot).toEqual(first.snapshot);
      }),
    );
  });

  it("is deterministic, and clashes are sorted by id", () => {
    fc.assert(
      fc.property(arbThreeWay, ({ base, mine, theirs }) => {
        const a = merged(base, mine, theirs);
        expect(merged(base, mine, theirs)).toEqual(a);
        const sorted = [...clashIds(a.clashes)].sort();
        expect(clashIds(a.clashes)).toEqual(sorted);
      }),
    );
  });

  it("always produces a valid recipe when both sides are valid", () => {
    fc.assert(
      fc.property(
        arbThreeWay.chain((c) => fc.tuple(fc.constant(c), arbOps(c.mine, { idPrefix: "x", maxOps: 3 }))),
        ([{ base, mine, theirs }, more]) => {
          const mine2 = edit(more, mine);
          expect(mergeWithDecisions(base, mine2, theirs).ok).toBe(true);
        },
      ),
    );
  });
});
