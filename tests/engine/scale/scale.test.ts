import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { LIMITS, parseSnapshot, scale, type Snapshot } from "../../../src/engine";
import { lasagna } from "../fixtures";
import { arbSnapshot } from "../generators";
import { deepFreeze } from "../helpers";

const scaled = (s: Snapshot, servings: number): Snapshot => {
  const r = scale(s, servings);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

describe("scale examples", () => {
  it("doubles every quantity when servings double", () => {
    const r = scaled(lasagna, 12);
    expect(r.servings).toBe(12);
    expect(r.ingredients.find((i) => i.id === "ing_beef")?.qty).toEqual({ n: 1000, d: 1 });
    expect(r.ingredients.find((i) => i.id === "ing_flour")?.qty).toEqual({ n: 2, d: 3 });
  });

  it("keeps exact fractions when scaling down: 1/3 cup for 6 becomes 2/9 cup for 4", () => {
    const r = scaled(lasagna, 4);
    expect(r.ingredients.find((i) => i.id === "ing_flour")?.qty).toEqual({ n: 2, d: 9 });
    expect(r.ingredients.find((i) => i.id === "ing_onion")?.qty).toEqual({ n: 2, d: 3 });
  });

  it("changes nothing but servings and quantities", () => {
    const r = scaled(lasagna, 9);
    expect(r.title).toBe(lasagna.title);
    expect(r.steps).toEqual(lasagna.steps);
    expect(r.ingredients.map(({ id, name, unit, note }) => ({ id, name, unit, note }))).toEqual(
      lasagna.ingredients.map(({ id, name, unit, note }) => ({ id, name, unit, note })),
    );
  });

  it("returns the same snapshot for the same servings", () => {
    expect(scaled(lasagna, 6)).toBe(lasagna);
  });

  it("rejects servings that are not whole numbers from 1 to the limit", () => {
    for (const servings of [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY, LIMITS.maxServings + 1]) {
      expect(scale(lasagna, servings)).toMatchObject({ ok: false, error: { code: "invalid_servings" } });
    }
  });

  it("reports overflow instead of rounding", () => {
    const big: Snapshot = {
      ...lasagna,
      servings: 1,
      ingredients: [{ id: "x", name: "x", qty: { n: Number.MAX_SAFE_INTEGER, d: 1 }, unit: "" }],
    };
    expect(scale(big, 1000)).toMatchObject({ ok: false, error: { code: "overflow" } });
  });

  it("does not mutate its input", () => {
    expect(() => scale(deepFreeze(structuredClone(lasagna)), 10)).not.toThrow();
  });
});

describe("scale properties", () => {
  const arbServings = fc.integer({ min: 1, max: 48 });

  it("P6: scaling up and back down returns the original snapshot", () => {
    fc.assert(
      fc.property(arbSnapshot, arbServings, (s, other) => {
        expect(scaled(scaled(s, other), s.servings)).toEqual(s);
      }),
    );
  });

  it("scaling in two steps equals scaling directly", () => {
    fc.assert(
      fc.property(arbSnapshot, arbServings, arbServings, (s, a, b) => {
        expect(scaled(scaled(s, a), b)).toEqual(scaled(s, b));
      }),
    );
  });

  it("always produces a valid snapshot with the requested servings", () => {
    fc.assert(
      fc.property(arbSnapshot, arbServings, (s, servings) => {
        const r = scaled(s, servings);
        expect(r.servings).toBe(servings);
        expect(parseSnapshot(r).ok).toBe(true);
      }),
    );
  });

  it("keeps ids, names, units, notes, steps and their order", () => {
    fc.assert(
      fc.property(arbSnapshot, arbServings, (s, servings) => {
        const r = scaled(s, servings);
        expect(r.steps).toEqual(s.steps);
        expect(r.ingredients.map((i) => [i.id, i.name, i.unit, i.note])).toEqual(s.ingredients.map((i) => [i.id, i.name, i.unit, i.note]));
      }),
    );
  });

  it("keeps the ratio between ingredients", () => {
    fc.assert(
      fc.property(arbSnapshot, arbServings, (s, servings) => {
        const r = scaled(s, servings);
        s.ingredients.forEach((before, k) => {
          const after = r.ingredients[k]!;
          // after.qty * s.servings == before.qty * servings, in exact integer arithmetic.
          expect(BigInt(after.qty.n) * BigInt(before.qty.d) * BigInt(s.servings)).toBe(
            BigInt(before.qty.n) * BigInt(after.qty.d) * BigInt(servings),
          );
        });
      }),
    );
  });
});
