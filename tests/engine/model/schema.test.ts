import { describe, expect, it } from "vitest";
import { LIMITS, parseSnapshot, parseVersion, type Snapshot } from "../../../src/engine";
import { lasagna } from "../fixtures";

const clone = (): Snapshot => structuredClone(lasagna);
const issuePaths = (input: unknown): string[] => {
  const r = parseSnapshot(input);
  if (r.ok) throw new Error("expected failure");
  return r.error.issues.map((i) => i.path);
};

describe("parseSnapshot", () => {
  it("accepts the lasagna fixture and returns equal data", () => {
    const r = parseSnapshot(lasagna);
    expect(r).toEqual({ ok: true, value: lasagna });
  });

  it("accepts an empty recipe body (no ingredients or steps yet)", () => {
    expect(parseSnapshot({ ...clone(), ingredients: [], steps: [] }).ok).toBe(true);
  });

  it("rejects non-objects", () => {
    for (const bad of [null, undefined, 42, "x", []]) expect(parseSnapshot(bad).ok).toBe(false);
  });

  it("names the path of a bad denominator", () => {
    const s = clone();
    s.ingredients[2] = { ...s.ingredients[2]!, qty: { n: 1, d: 0 } };
    expect(issuePaths(s)).toContain("ingredients[2].qty.d");
  });

  it("rejects unreduced fractions and non-canonical zero", () => {
    for (const qty of [{ n: 2, d: 4 }, { n: 0, d: 5 }]) {
      const s = clone();
      s.ingredients[0] = { ...s.ingredients[0]!, qty };
      expect(issuePaths(s)).toContain("ingredients[0].qty");
    }
  });

  it("rejects float and unsafe-integer parts, and negative quantities", () => {
    for (const qty of [{ n: 0.5, d: 1 }, { n: Number.MAX_SAFE_INTEGER + 1, d: 1 }, { n: -1, d: 1 }]) {
      const s = clone();
      s.ingredients[0] = { ...s.ingredients[0]!, qty };
      expect(parseSnapshot(s).ok).toBe(false);
    }
  });

  it("rejects duplicate ids within ingredients, and across ingredients and steps", () => {
    const dupIng = clone();
    dupIng.ingredients[3] = { ...dupIng.ingredients[3]!, id: "ing_pasta" };
    expect(issuePaths(dupIng)).toEqual(["ingredients[3].id"]);

    const cross = clone();
    cross.steps[1] = { ...cross.steps[1]!, id: "ing_salt" };
    expect(issuePaths(cross)).toEqual(["steps[1].id"]);
  });

  it("rejects bad ids", () => {
    for (const id of ["", "has space", "a/b", "x".repeat(LIMITS.maxIdLength + 1)]) {
      const s = clone();
      s.steps[0] = { ...s.steps[0]!, id };
      expect(parseSnapshot(s).ok).toBe(false);
    }
  });

  it("rejects bad servings", () => {
    for (const servings of [0, -2, 2.5, LIMITS.maxServings + 1]) {
      expect(parseSnapshot({ ...clone(), servings }).ok).toBe(false);
    }
  });

  it("rejects unknown keys and missing fields", () => {
    expect(parseSnapshot({ ...clone(), extra: 1 }).ok).toBe(false);
    const noSteps: Record<string, unknown> = { ...clone() };
    delete noSteps["steps"];
    expect(issuePaths(noSteps)).toContain("steps");
  });

  it("enforces size limits", () => {
    const manyIngredients = Array.from({ length: LIMITS.maxIngredients + 1 }, (_, i) => ({
      id: `i${i}`, name: "x", qty: { n: 1, d: 1 }, unit: "",
    }));
    expect(parseSnapshot({ ...clone(), ingredients: manyIngredients, steps: [] }).ok).toBe(false);

    const longStep = { id: "s", text: "x".repeat(LIMITS.maxTextLength + 1) };
    expect(parseSnapshot({ ...clone(), steps: [longStep] }).ok).toBe(false);
    expect(parseSnapshot({ ...clone(), steps: [{ id: "s", text: "" }] }).ok).toBe(false);
  });

  it("reports every problem, not just the first", () => {
    const s = clone();
    s.title = "";
    s.servings = 0;
    expect(issuePaths(s).sort()).toEqual(["servings", "title"]);
  });
});

describe("parseVersion", () => {
  const base = {
    id: "v2",
    recipeId: "r1",
    parents: ["v1"],
    author: "Nonna",
    createdAt: "2019-03-02T10:00:00Z",
    snapshot: lasagna,
    ops: [],
  };

  it("accepts a normal version, a root version and an update (two parents)", () => {
    expect(parseVersion(base).ok).toBe(true);
    expect(parseVersion({ ...base, parents: [] }).ok).toBe(true);
    expect(parseVersion({ ...base, parents: ["v1", "v0"] }).ok).toBe(true);
    expect(parseVersion({ ...base, createdAt: "2019-03-02T10:00:00+01:00" }).ok).toBe(true);
  });

  it("rejects bad parents", () => {
    expect(parseVersion({ ...base, parents: ["v1", "v1"] }).ok).toBe(false);
    expect(parseVersion({ ...base, parents: ["v2"] }).ok).toBe(false);
    expect(parseVersion({ ...base, parents: ["a", "b", "c"] }).ok).toBe(false);
  });

  it("rejects bad timestamps and empty authors", () => {
    for (const createdAt of ["yesterday", "2019-03-02", "2019-13-45T00:00:00Z", ""]) {
      expect(parseVersion({ ...base, createdAt }).ok).toBe(false);
    }
    expect(parseVersion({ ...base, author: "" }).ok).toBe(false);
  });

  it("accepts recorded ops and names the path of a bad one", () => {
    const good = { ...base, ops: [{ type: "set_title", title: "Light lasagna" }] };
    expect(parseVersion(good).ok).toBe(true);
    const bad = { ...base, ops: [{ type: "set_quantity", id: "ing_flour", qty: 0.5 }] };
    const r = parseVersion(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.issues.map((i) => i.path)).toContain("ops[0].qty");
  });

  it("requires the ops field", () => {
    const withoutOps: Record<string, unknown> = { ...base };
    delete withoutOps["ops"];
    expect(parseVersion(withoutOps).ok).toBe(false);
  });

  it("names the nested path when the snapshot is invalid", () => {
    const r = parseVersion({ ...base, snapshot: { ...lasagna, servings: 0 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.issues.map((i) => i.path)).toContain("snapshot.servings");
  });
});
