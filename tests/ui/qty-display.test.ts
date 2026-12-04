import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { describeQty } from "../../src/app/format/qty";
import { make, parseDecimal, type Rational } from "../../src/engine";
import { arbPositiveRational } from "../engine/generators";

const frac = (n: number, d: number): Rational => {
  const r = make(n, d);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const dec = (s: string): Rational => {
  const r = parseDecimal(s);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

describe("describeQty", () => {
  it.each([
    [dec("0.67"), "⅔", "67/100", true],
    [frac(2, 3), "⅔", "2/3", false],
    [frac(1, 2), "½", "1/2", false],
    [frac(3, 2), "1½", "3/2", false],
    [frac(7, 3), "2⅓", "7/3", false],
    [frac(500, 1), "500", "500", false],
    [frac(0, 1), "0", "0", false],
    [dec("0.45"), "0.45", "9/20", false],
    [dec("0.2"), "0.2", "1/5", false],
    [dec("0.33"), "⅓", "33/100", true],
    [dec("0.99"), "1", "99/100", true],
    [dec("0.004"), "<0.01", "1/250", true],
    [dec("1.337"), "1⅓", "1337/1000", true],
    [dec("0.125"), "⅛", "1/8", false],
    [frac(-1, 2), "-½", "-1/2", false],
    [dec("0.1234"), "⅛", "617/5000", true],
    [dec("0.0949"), "0.09", "949/10000", true],
  ])("%j shows %s, exactly %s, approximate: %s", (qty, text, exact, approximate) => {
    expect(describeQty(qty)).toEqual({ text, exact, approximate });
  });

  it("never claims an approximate display is exact, nor the other way round", () => {
    fc.assert(
      fc.property(arbPositiveRational, (q) => {
        const d = describeQty(q);
        // A whole number or a plain culinary fraction on the nose is exact. Anything else, only if it reads back equal.
        const wholeOrGlyph = q.d === 1 || [2, 3, 4, 8].includes(q.d);
        if (q.d === 1) expect(d.approximate).toBe(false);
        if (!wholeOrGlyph && /[⅛¼⅓⅜½⅝⅔¾⅞]/.test(d.text)) expect(d.approximate).toBe(true);
        expect(d.exact).toBe(q.d === 1 ? String(q.n) : `${q.n}/${q.d}`);
      }),
    );
  });
});
