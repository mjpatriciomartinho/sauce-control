import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatQty, make, parseDecimal, type Rational } from "../../../src/engine";
import { arbHugeRational, arbPositiveRational, arbRational } from "../generators";

const dec = (text: string): Rational => {
  const r = parseDecimal(text);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const frac = (n: number, d: number): Rational => {
  const r = make(n, d);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

describe("formatQty golden cases", () => {
  const golden: [string, Rational, string][] = [
    ["zero", frac(0, 1), "0"],
    ["whole number", frac(2, 1), "2"],
    ["large whole number", frac(500, 1), "500"],
    ["0.67 reads as two thirds", dec("0.67"), "⅔"],
    ["exact 2/3", frac(2, 3), "⅔"],
    ["0.33", dec("0.33"), "⅓"],
    ["one half", frac(1, 2), "½"],
    ["0.5", dec("0.5"), "½"],
    ["quarter", dec("0.25"), "¼"],
    ["three quarters", dec("0.75"), "¾"],
    ["eighth", dec("0.125"), "⅛"],
    ["three eighths", dec("0.375"), "⅜"],
    ["five eighths", dec("0.6"), "⅝"],
    ["seven eighths", dec("0.9"), "⅞"],
    ["mixed 3/2", frac(3, 2), "1½"],
    ["mixed 7/3", frac(7, 3), "2⅓"],
    ["mixed 1.25", dec("1.25"), "1¼"],
    ["rounds up to whole", dec("0.99"), "1"],
    ["rounds up to whole, above 1", dec("2.98"), "3"],
    ["rounds down to whole", dec("2.02"), "2"],
    ["decimal when no fraction is close", dec("0.2"), "0.2"],
    ["decimal, two places", dec("0.45"), "0.45"],
    ["decimal with whole part", dec("1.45"), "1.45"],
    ["decimal below an eighth", dec("0.07"), "0.07"],
    ["decimal 0.93", dec("0.93"), "0.93"],
    ["exactly 0.03 away counts as close: 0.095 -> ⅛", dec("0.095"), "⅛"],
    ["just over 0.03 away is decimal: 0.0949", dec("0.0949"), "0.09"],
    ["tiny positive never shows 0: 0.02", dec("0.02"), "0.02"],
    ["tiny positive below a hundredth", dec("0.004"), "<0.01"],
    ["half-up rounding at a hundredth", dec("0.005"), "0.01"],
    ["negative", frac(-1, 2), "-½"],
  ];

  it.each(golden)("%s", (_name, q, expected) => {
    expect(formatQty(q)).toBe(expected);
  });
});

const GLYPHS: Record<string, number> = { "": 0, "⅛": 1 / 8, "¼": 1 / 4, "⅓": 1 / 3, "⅜": 3 / 8, "½": 1 / 2, "⅝": 5 / 8, "⅔": 2 / 3, "¾": 3 / 4, "⅞": 7 / 8 };

/** Test-side reader of the display format, to check output is faithful within tolerance. */
function readBack(text: string): number | "tiny" {
  if (text === "<0.01") return "tiny";
  const m = /^(\d+)?([⅛¼⅓⅜½⅝⅔¾⅞])?$/.exec(text);
  if (m && (m[1] !== undefined || m[2] !== undefined)) return Number(m[1] ?? 0) + (GLYPHS[m[2] ?? ""] ?? NaN);
  if (/^\d+(\.\d{1,2})?$/.test(text)) return Number(text);
  throw new Error(`unreadable output: ${text}`);
}

describe("formatQty properties", () => {
  it("is total: any valid rational, including huge ones, gives a non-empty string", () => {
    fc.assert(
      fc.property(fc.oneof(arbRational, arbHugeRational), (q) => {
        expect(formatQty(q).length).toBeGreaterThan(0);
      }),
    );
  });

  it("is faithful: the output reads back within 0.03 of the true value", () => {
    fc.assert(
      fc.property(arbPositiveRational, (q) => {
        const shown = readBack(formatQty(q));
        const exact = q.n / q.d;
        if (shown === "tiny") return expect(exact).toBeLessThan(0.005);
        expect(Math.abs(shown - exact)).toBeLessThanOrEqual(0.03 + 1e-9);
      }),
    );
  });

  it("never shows zero for a positive quantity", () => {
    fc.assert(
      fc.property(arbPositiveRational, fc.integer({ min: 1, max: 1_000_000 }), (q, k) => {
        expect(formatQty(q)).not.toBe("0");
        expect(formatQty(frac(1, k * 1000))).not.toBe("0");
      }),
    );
  });

  it("shows every culinary fraction exactly, with any whole part", () => {
    const table: [number, number, string][] = [
      [1, 8, "⅛"], [1, 4, "¼"], [1, 3, "⅓"], [3, 8, "⅜"], [1, 2, "½"], [5, 8, "⅝"], [2, 3, "⅔"], [3, 4, "¾"], [7, 8, "⅞"],
    ];
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 99 }), fc.constantFrom(...table), (whole, [n, d, glyph]) => {
        expect(formatQty(frac(whole * d + n, d))).toBe(`${whole === 0 ? "" : whole}${glyph}`);
      }),
    );
  });

  it("shows whole numbers as plain digits", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100000 }), (w) => {
        expect(formatQty(frac(w, 1))).toBe(String(w));
      }),
    );
  });

  it("does not change the value it formats (P13)", () => {
    fc.assert(
      fc.property(arbRational, (q) => {
        const frozen = Object.freeze({ ...q });
        const before = JSON.stringify(frozen);
        formatQty(frozen);
        expect(JSON.stringify(frozen)).toBe(before);
      }),
    );
  });

  it("is deterministic", () => {
    fc.assert(fc.property(arbRational, (q) => formatQty(q) === formatQty({ ...q })));
  });
});
