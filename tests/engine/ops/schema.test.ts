import { describe, expect, it } from "vitest";
import { LIMITS, parseOps } from "../../../src/engine";

const q = { n: 1, d: 2 };
const item = { id: "new1", name: "olive oil", qty: { n: 3, d: 1 }, unit: "tbsp" };

describe("parseOps", () => {
  it("accepts every op type", () => {
    const ops = [
      { type: "set_quantity", id: "a", qty: q },
      { type: "set_unit", id: "a", unit: "ml" },
      { type: "set_unit", id: "a", unit: "" },
      { type: "rename_ingredient", id: "a", name: "red onion" },
      { type: "set_note", id: "a", note: "chopped" },
      { type: "set_note", id: "a", note: null },
      { type: "add_ingredient", ingredient: item },
      { type: "remove_ingredient", id: "a" },
      { type: "swap_ingredient", removeId: "a", add: item },
      { type: "add_step", step: { id: "s9", text: "Rest." }, afterId: null },
      { type: "add_step", step: { id: "s9", text: "Rest." }, afterId: "s1" },
      { type: "edit_step", id: "s1", text: "Mix." },
      { type: "remove_step", id: "s1" },
      { type: "move_step", id: "s1", afterId: null },
      { type: "set_servings", servings: 4 },
      { type: "set_title", title: "Light lasagna" },
    ];
    expect(parseOps(ops)).toEqual({ ok: true, value: ops });
  });

  it("accepts an empty list", () => {
    expect(parseOps([])).toEqual({ ok: true, value: [] });
  });

  it("rejects unknown types, extra keys and missing fields", () => {
    expect(parseOps([{ type: "delete_everything" }]).ok).toBe(false);
    expect(parseOps([{ type: "set_title", title: "x", extra: 1 }]).ok).toBe(false);
    expect(parseOps([{ type: "set_quantity", id: "a" }]).ok).toBe(false);
    expect(parseOps("set_title").ok).toBe(false);
  });

  it("rejects floats and unreduced fractions as quantities", () => {
    expect(parseOps([{ type: "set_quantity", id: "a", qty: 0.67 }]).ok).toBe(false);
    expect(parseOps([{ type: "set_quantity", id: "a", qty: { n: 0.67, d: 1 } }]).ok).toBe(false);
    expect(parseOps([{ type: "set_quantity", id: "a", qty: { n: 2, d: 4 } }]).ok).toBe(false);
    expect(parseOps([{ type: "set_quantity", id: "a", qty: { n: -1, d: 2 } }]).ok).toBe(false);
  });

  it("rejects bad servings, empty text and an empty note", () => {
    for (const servings of [0, 2.5, LIMITS.maxServings + 1]) {
      expect(parseOps([{ type: "set_servings", servings }]).ok).toBe(false);
    }
    expect(parseOps([{ type: "edit_step", id: "s1", text: "" }]).ok).toBe(false);
    expect(parseOps([{ type: "set_note", id: "a", note: "" }]).ok).toBe(false);
  });

  it("limits the number of ops and names the failing path", () => {
    const many = Array.from({ length: LIMITS.maxOps + 1 }, () => ({ type: "set_title", title: "x" }));
    expect(parseOps(many).ok).toBe(false);
    const r = parseOps([{ type: "set_title", title: "ok" }, { type: "set_unit", id: "a", unit: 5 }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.issues.map((i) => i.path)).toContain("[1].unit");
  });
});
