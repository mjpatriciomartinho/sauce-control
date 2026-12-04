import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  MAX_DRAFT_OPS,
  PROPOSE_TOOL_NAME,
  assignIds,
  parseProposeInput,
  proposeEditsTool,
  type DraftOp,
  type ProposeInput,
} from "../../src/ai";
import { LIMITS, applyOps, type Op } from "../../src/engine";
import { lasagna } from "../engine/fixtures";
import { ALL_OP_TYPES, arbOps, arbSnapshot } from "../engine/generators";
import { newIdsOf, toDraft } from "./helpers";

const parse = (input: unknown): ProposeInput => {
  const r = parseProposeInput(input);
  if (!r.ok) throw new Error(JSON.stringify(r.error.issues));
  return r.value;
};
const issues = (input: unknown): string[] => {
  const r = parseProposeInput(input);
  if (r.ok) throw new Error("expected failure");
  return r.error.issues.map((i) => `${i.path}: ${i.message}`);
};
const opsOf = (p: ProposeInput): DraftOp[] => {
  if (p.kind !== "ops") throw new Error("expected ops");
  return p.ops;
};
const counter = (prefix = "n") => {
  let i = 0;
  return () => `${prefix}${++i}`;
};

describe("quantities", () => {
  const qtyOf = (qty: unknown) => {
    const op = opsOf(parse({ ops: [{ type: "set_quantity", id: "ing_flour", qty }] }))[0];
    if (op?.type !== "set_quantity") throw new Error("unexpected op");
    return op.qty;
  };

  it('parses decimal strings exactly: "0.67" is 67/100 (R2.3, task 2.1)', () => {
    expect(qtyOf("0.67")).toEqual({ n: 67, d: 100 });
    expect(qtyOf("250")).toEqual({ n: 250, d: 1 });
    expect(qtyOf(".5")).toEqual({ n: 1, d: 2 });
    expect(qtyOf("0")).toEqual({ n: 0, d: 1 });
    expect(qtyOf("0.125")).toEqual({ n: 1, d: 8 });
  });

  it("accepts an exact fraction object", () => {
    expect(qtyOf({ n: 1, d: 3 })).toEqual({ n: 1, d: 3 });
  });

  it("rejects JSON numbers, with a message that tells the model what to send", () => {
    for (const qty of [0.67, 2, 0, -1, 1e21]) {
      const found = issues({ ops: [{ type: "set_quantity", id: "a", qty }] });
      expect(found.join("\n")).toMatch(/decimal string/);
      expect(found.join("\n")).toMatch(/never a JSON number/);
    }
  });

  it("rejects text that is not a plain non-negative decimal", () => {
    for (const qty of ["", " 1", "1 ", "-1", "+1", "1e3", "1,5", "1/2", "abc", "1.", "0x10", "NaN", null, true, []]) {
      expect(parseProposeInput({ ops: [{ type: "set_quantity", id: "a", qty }] }).ok, JSON.stringify(qty)).toBe(false);
    }
  });

  it("rejects fractions that are not exact, reduced and non-negative", () => {
    for (const qty of [{ n: 2, d: 4 }, { n: -1, d: 2 }, { n: 1, d: 0 }, { n: 0.5, d: 1 }, { n: 1 }, { n: 1, d: 2, extra: 1 }]) {
      expect(parseProposeInput({ ops: [{ type: "set_quantity", id: "a", qty }] }).ok, JSON.stringify(qty)).toBe(false);
    }
  });

  it("rejects a decimal too precise to store exactly instead of rounding it", () => {
    expect(issues({ ops: [{ type: "set_quantity", id: "a", qty: `0.${"1".repeat(40)}` }] }).join()).toMatch(/too large or too precise/);
  });

  it("never accepts a JSON number, whatever it is", () => {
    fc.assert(
      fc.property(fc.oneof(fc.double(), fc.integer()), (qty) => {
        expect(parseProposeInput({ ops: [{ type: "set_quantity", id: "a", qty }] }).ok).toBe(false);
      }),
    );
  });
});

describe("parseProposeInput", () => {
  it("accepts ops, with an optional note", () => {
    const p = parse({ ops: [{ type: "set_title", title: "Lighter" }], note: "Less butter." });
    expect(p).toEqual({ kind: "ops", ops: [{ type: "set_title", title: "Lighter" }], note: "Less butter." });
    expect(parse({ ops: [{ type: "set_title", title: "Lighter" }] })).toEqual({ kind: "ops", ops: [{ type: "set_title", title: "Lighter" }] });
  });

  it("accepts a refusal", () => {
    expect(parse({ refusal: "That is not about this recipe." })).toEqual({ kind: "refusal", reason: "That is not about this recipe." });
  });

  it("needs exactly one of ops or a refusal", () => {
    expect(issues({}).join()).toMatch(/at least one op/);
    expect(issues({ ops: [] }).join()).toMatch(/at least one op/);
    expect(issues({ note: "x" }).join()).toMatch(/at least one op/);
    expect(issues({ ops: [{ type: "set_title", title: "x" }], refusal: "no" }).join()).toMatch(/not both/);
  });

  it("an empty list with a refusal is a refusal", () => {
    expect(parse({ ops: [], refusal: "No." })).toEqual({ kind: "refusal", reason: "No." });
  });

  it("caps a proposal at 30 ops (R2.4)", () => {
    const op = { type: "set_title", title: "x" };
    expect(parseProposeInput({ ops: Array.from({ length: MAX_DRAFT_OPS }, () => op) }).ok).toBe(true);
    expect(parseProposeInput({ ops: Array.from({ length: MAX_DRAFT_OPS + 1 }, () => op) }).ok).toBe(false);
  });

  it("does not let the model choose ids for new items (R2.3)", () => {
    const withId = (op: Record<string, unknown>) => parseProposeInput({ ops: [op] }).ok;
    expect(withId({ type: "add_ingredient", ingredient: { id: "mine", name: "x", qty: "1" } })).toBe(false);
    expect(withId({ type: "swap_ingredient", removeId: "ing_butter", add: { id: "mine", name: "x", qty: "1" } })).toBe(false);
    expect(withId({ type: "add_step", step: { id: "mine", text: "x" }, afterId: null })).toBe(false);
    expect(withId({ type: "add_ingredient", ingredient: { name: "x", qty: "1" } })).toBe(true);
  });

  it("defaults a missing unit to a count", () => {
    const op = opsOf(parse({ ops: [{ type: "add_ingredient", ingredient: { name: "eggs", qty: "2" } }] }))[0];
    expect(op).toEqual({ type: "add_ingredient", ingredient: { name: "eggs", qty: { n: 2, d: 1 }, unit: "" } });
  });

  it("rejects unknown op types, unknown keys, whole recipes and non-objects, naming the path", () => {
    expect(issues({ ops: [{ type: "rewrite_recipe", recipe: {} }] })).toHaveLength(1);
    expect(issues({ ops: [{ type: "set_title", title: "x", extra: 1 }] }).join()).toMatch(/ops\[0\]/);
    expect(parseProposeInput({ title: "A whole new recipe", servings: 4, ingredients: [], steps: [] }).ok).toBe(false);
    for (const bad of [null, undefined, 3, "ops", []]) expect(parseProposeInput(bad).ok).toBe(false);
    expect(issues({ ops: [{ type: "set_unit", id: "a b", unit: "g" }] }).join()).toMatch(/ops\[0\]\.id/);
  });

  it("rejects text over the limits", () => {
    expect(parseProposeInput({ ops: [{ type: "edit_step", id: "s", text: "x".repeat(LIMITS.maxTextLength + 1) }] }).ok).toBe(false);
    expect(parseProposeInput({ ops: [{ type: "set_title", title: "" }] }).ok).toBe(false);
    expect(parseProposeInput({ ops: [{ type: "set_title", title: "x" }], note: "x".repeat(301) }).ok).toBe(false);
  });
});

describe("proposeEditsTool", () => {
  const tool = proposeEditsTool();
  type Node = {
    type?: string;
    const?: string;
    required?: string[];
    additionalProperties?: boolean;
    properties: Record<string, Node>;
    anyOf?: Node[];
    oneOf?: Node[];
    items?: Node;
    maxItems?: number;
  };
  const schema = tool.inputSchema as unknown as Node;
  const variants = schema.properties["ops"]!.items!.oneOf!;

  it("is named and described for the model", () => {
    expect(tool.name).toBe(PROPOSE_TOOL_NAME);
    expect(tool.description).toMatch(/Never send a whole recipe/);
  });

  it("has a plain JSON Schema object as input, with no $schema key and nothing that is not JSON", () => {
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties).sort()).toEqual(["note", "ops", "refusal"]);
    expect(schema).not.toHaveProperty("$schema");
    expect(JSON.parse(JSON.stringify(tool))).toEqual(tool);
  });

  it("offers exactly the engine's op types, no more and no fewer", () => {
    expect(variants.map((v) => v.properties["type"]!.const).sort()).toEqual([...ALL_OP_TYPES].sort());
    expect(schema.properties["ops"]!.maxItems).toBe(MAX_DRAFT_OPS);
  });

  it("is strict, and never offers an id for a new item", () => {
    for (const v of variants) expect(v.additionalProperties).toBe(false);
    const get = (type: string) => variants.find((v) => v.properties["type"]!.const === type)!;
    expect(get("add_ingredient").properties["ingredient"]!.properties).not.toHaveProperty("id");
    expect(get("swap_ingredient").properties["add"]!.properties).not.toHaveProperty("id");
    expect(get("add_step").properties["step"]!.properties).not.toHaveProperty("id");
    expect(get("add_ingredient").properties["ingredient"]!.required).toEqual(["name", "qty"]);
  });

  it("describes a quantity as a decimal string or a fraction, never a number", () => {
    const qty = variants.find((v) => v.properties["type"]!.const === "set_quantity")!.properties["qty"]!;
    expect(qty.anyOf!.map((x) => x.type).sort()).toEqual(["object", "string"]);
  });
});

describe("assignIds", () => {
  const draft = (input: unknown): DraftOp[] => opsOf(parse(input));

  it("gives each new item an id, in order, and leaves other ops alone", () => {
    const ops = draft({
      ops: [
        { type: "add_ingredient", ingredient: { name: "thyme", qty: "1", unit: "tsp" } },
        { type: "set_title", title: "Herby" },
        { type: "swap_ingredient", removeId: "ing_butter", add: { name: "olive oil", qty: "3", unit: "tbsp" } },
        { type: "add_step", step: { text: "Rest." }, afterId: "step_bake" },
      ],
    });
    const r = assignIds(ops, counter());
    expect(r).toEqual({
      ok: true,
      value: [
        { type: "add_ingredient", ingredient: { id: "n1", name: "thyme", qty: { n: 1, d: 1 }, unit: "tsp" } },
        { type: "set_title", title: "Herby" },
        { type: "swap_ingredient", removeId: "ing_butter", add: { id: "n2", name: "olive oil", qty: { n: 3, d: 1 }, unit: "tbsp" } },
        { type: "add_step", step: { id: "n3", text: "Rest." }, afterId: "step_bake" },
      ],
    });
  });

  it("produces ops the engine accepts", () => {
    const ops = draft({
      ops: [
        { type: "swap_ingredient", removeId: "ing_butter", add: { name: "olive oil", qty: "0.67", unit: "tbsp" } },
        { type: "add_step", step: { text: "Rest." }, afterId: null },
      ],
    });
    const assigned = assignIds(ops, counter());
    if (!assigned.ok) throw new Error(assigned.error.message);
    expect(applyOps(lasagna, assigned.value)).toMatchObject({ ok: true });
  });

  it("skips ids that are already taken, including ones it just handed out", () => {
    const ops = draft({ ops: [{ type: "add_step", step: { text: "A" }, afterId: null }, { type: "add_step", step: { text: "B" }, afterId: null }] });
    const sequence = ["step_bake", "x", "x", "y"];
    let i = 0;
    const r = assignIds(ops, () => sequence[i++]!, ["step_bake"]);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.value.map((o) => (o.type === "add_step" ? o.step.id : ""))).toEqual(["x", "y"]);
  });

  it("fails, instead of reusing an id, when the generator cannot produce a free one", () => {
    const ops = draft({ ops: [{ type: "add_step", step: { text: "A" }, afterId: null }] });
    expect(assignIds(ops, () => "same", ["same"])).toMatchObject({ ok: false, error: { code: "id_collision" } });
  });

  it("does nothing for ops without new items", () => {
    const ops = draft({ ops: [{ type: "set_quantity", id: "ing_flour", qty: "0.5" }] });
    expect(assignIds(ops, () => { throw new Error("should not be called"); })).toEqual({
      ok: true,
      value: [{ type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 2 } }],
    });
  });
});

describe("round trip: engine ops, as a model would send them, come back identical", () => {
  it("for any valid op list, with quantities as strings or fractions", () => {
    fc.assert(
      fc.property(
        arbSnapshot.chain((s) => fc.tuple(fc.constant(s), arbOps(s), fc.boolean())),
        ([snapshot, ops, preferObject]) => {
          fc.pre(ops.length > 0);
          const sent = { ops: ops.map((op) => toDraft(op, preferObject)) };
          const parsed = parseProposeInput(sent);
          if (!parsed.ok) throw new Error(JSON.stringify(parsed.error.issues));
          const ids = newIdsOf(ops);
          let next = 0;
          const back = assignIds(opsOf(parsed.value), () => ids[next++]!, snapshot.ingredients.map((i) => i.id));
          if (!back.ok) throw new Error(back.error.message);
          expect(back.value).toEqual(ops satisfies Op[]);
          expect(next).toBe(ids.length);
        },
      ),
    );
  });
});
