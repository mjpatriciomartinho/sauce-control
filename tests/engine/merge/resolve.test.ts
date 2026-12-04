import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyOps, mergeWithDecisions, resolve, type Decisions, type Op, type Snapshot } from "../../../src/engine";
import { lasagna } from "../fixtures";
import { arbThreeWay } from "../generators";

const edit = (ops: Op[]): Snapshot => {
  const r = applyOps(lasagna, ops);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const mine = edit([{ type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 2 } }, { type: "set_title", title: "Mine" }]);
const theirs = edit([{ type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 4 } }, { type: "set_title", title: "Theirs" }]);

describe("resolve", () => {
  it("returns the recipe once every clash has a decision", () => {
    const r = resolve(lasagna, mine, theirs, { "ing_flour:amount": "take_parents", "recipe:title": "keep_mine" });
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) return;
    expect(r.value.ingredients.find((i) => i.id === "ing_flour")?.qty).toEqual({ n: 1, d: 4 });
    expect(r.value.title).toBe("Mine");
  });

  it("works with no clashes and no decisions", () => {
    expect(resolve(lasagna, mine, lasagna, {})).toMatchObject({ ok: true, value: mine });
  });

  it("lists the clashes that still need a choice (R7.3)", () => {
    expect(resolve(lasagna, mine, theirs, { "recipe:title": "keep_mine" })).toMatchObject({
      ok: false,
      error: { code: "decisions_mismatch", missing: ["ing_flour:amount"], unknown: [] },
    });
    expect(resolve(lasagna, mine, theirs, {})).toMatchObject({ ok: false, error: { missing: ["ing_flour:amount", "recipe:title"] } });
  });

  it("rejects a decision for a clash that does not exist, including when there are no clashes at all", () => {
    expect(resolve(lasagna, mine, theirs, { "ing_flour:amount": "keep_mine", "recipe:title": "keep_mine", "ing_salt:amount": "keep_mine" })).toMatchObject({
      ok: false,
      error: { code: "decisions_mismatch", missing: [], unknown: ["ing_salt:amount"] },
    });
    expect(resolve(lasagna, mine, lasagna, { "ing_flour:amount": "keep_mine" })).toMatchObject({ ok: false, error: { unknown: ["ing_flour:amount"] } });
  });

  it("rejects decisions that are not keep_mine or take_parents, or not an object", () => {
    for (const bad of [{ "ing_flour:amount": "maybe" }, { "ing_flour:amount": 1 }, [], null, undefined, "keep_mine"]) {
      expect(resolve(lasagna, mine, theirs, bad)).toMatchObject({ ok: false, error: { code: "invalid_model" } });
    }
  });

  it("handles hostile keys without crashing", () => {
    const hostile = JSON.parse('{"__proto__":"keep_mine","constructor":"keep_mine"}') as unknown;
    expect(resolve(lasagna, mine, lasagna, hostile)).toMatchObject({ ok: false });
  });

  it("passes merge errors through", () => {
    const big: Snapshot = { ...lasagna, servings: 1, ingredients: [{ id: "x", name: "x", qty: { n: Number.MAX_SAFE_INTEGER, d: 1 }, unit: "" }] };
    expect(resolve({ ...lasagna, servings: 1000 }, big, big, {})).toMatchObject({ ok: false, error: { code: "overflow" } });
  });

  it("agrees with mergeWithDecisions when the decisions are complete", () => {
    fc.assert(
      fc.property(arbThreeWay, fc.array(fc.constantFrom<"keep_mine" | "take_parents">("keep_mine", "take_parents"), { minLength: 20, maxLength: 20 }), ({ base, mine, theirs }, picks) => {
        const first = mergeWithDecisions(base, mine, theirs);
        if (!first.ok) throw new Error(first.error.message);
        const decisions: Decisions = Object.fromEntries(first.value.clashes.map((c, i) => [c.id, picks[i % picks.length]!]));
        const direct = mergeWithDecisions(base, mine, theirs, decisions);
        const resolved = resolve(base, mine, theirs, decisions);
        expect(resolved.ok && direct.ok && resolved.value).toEqual(direct.ok && direct.value.snapshot);
      }),
    );
  });

  it("fails whenever any single decision is left out", () => {
    fc.assert(
      fc.property(arbThreeWay, fc.nat(50), ({ base, mine, theirs }, pick) => {
        const first = mergeWithDecisions(base, mine, theirs);
        if (!first.ok) throw new Error(first.error.message);
        fc.pre(first.value.clashes.length > 0);
        const left = first.value.clashes[pick % first.value.clashes.length]!;
        const decisions: Decisions = Object.fromEntries(first.value.clashes.filter((c) => c.id !== left.id).map((c) => [c.id, "keep_mine" as const]));
        expect(resolve(base, mine, theirs, decisions)).toMatchObject({ ok: false, error: { code: "decisions_mismatch", missing: [left.id] } });
      }),
    );
  });
});
