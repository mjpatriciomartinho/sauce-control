import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ONE,
  ZERO,
  add,
  compare,
  div,
  equals,
  make,
  mul,
  parseDecimal,
  sub,
  toNumber,
  type Rational,
  type RationalError,
  type Result,
} from "../../../src/engine";
import { arbHugeRational, arbNonZeroRational, arbPositiveRational, arbRational } from "../generators";

const value = (r: Result<Rational, RationalError>): Rational => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
/** Invariant from rational.ts: safe integers, d > 0, reduced, zero is 0/1. */
const isNormal = (q: Rational): boolean =>
  Number.isSafeInteger(q.n) && Number.isSafeInteger(q.d) && q.d > 0 && (q.n === 0 ? q.d === 1 : gcd(q.n, q.d) === 1);

describe("make", () => {
  it("reduces and normalises sign", () => {
    expect(value(make(2, 4))).toEqual({ n: 1, d: 2 });
    expect(value(make(1, -2))).toEqual({ n: -1, d: 2 });
    expect(value(make(0, 7))).toEqual({ n: 0, d: 1 });
  });

  it("rejects zero denominators and non-integers", () => {
    expect(make(1, 0)).toMatchObject({ ok: false, error: { code: "zero_denominator" } });
    expect(make(0.5, 1)).toMatchObject({ ok: false, error: { code: "not_integer" } });
    expect(make(Number.MAX_SAFE_INTEGER + 1, 1)).toMatchObject({ ok: false, error: { code: "not_integer" } });
  });

  it("always yields a reduced fraction with positive denominator", () => {
    fc.assert(
      fc.property(fc.integer({ min: -1000, max: 1000 }), fc.integer({ min: -1000, max: 1000 }).filter((d) => d !== 0), (n, d) => {
        expect(isNormal(value(make(n, d)))).toBe(true);
      }),
    );
  });

  it("equal fractions are structurally equal", () => {
    fc.assert(
      fc.property(fc.integer({ min: -100, max: 100 }), fc.integer({ min: 1, max: 100 }), fc.integer({ min: 1, max: 100 }), (n, d, k) => {
        expect(equals(value(make(n * k, d * k)), value(make(n, d)))).toBe(true);
      }),
    );
  });
});

describe("arithmetic", () => {
  it("add is commutative and associative", () => {
    fc.assert(
      fc.property(arbRational, arbRational, arbRational, (a, b, c) => {
        expect(value(add(a, b))).toEqual(value(add(b, a)));
        expect(value(add(value(add(a, b)), c))).toEqual(value(add(a, value(add(b, c)))));
      }),
    );
  });

  it("zero and one are identities", () => {
    fc.assert(
      fc.property(arbRational, (a) => {
        expect(value(add(a, ZERO))).toEqual(a);
        expect(value(mul(a, ONE))).toEqual(a);
        expect(value(mul(a, ZERO))).toEqual(ZERO);
      }),
    );
  });

  it("a - a = 0 and (a - b) + b = a", () => {
    fc.assert(
      fc.property(arbRational, arbRational, (a, b) => {
        expect(value(sub(a, a))).toEqual(ZERO);
        expect(value(add(value(sub(a, b)), b))).toEqual(a);
      }),
    );
  });

  it("mul distributes over add", () => {
    fc.assert(
      fc.property(arbRational, arbRational, arbRational, (a, b, c) => {
        expect(value(mul(a, value(add(b, c))))).toEqual(value(add(value(mul(a, b)), value(mul(a, c)))));
      }),
    );
  });

  it("(a / b) * b = a for non-zero b, so scaling up and back is exact", () => {
    fc.assert(
      fc.property(arbRational, arbNonZeroRational, (a, b) => {
        expect(value(mul(value(div(a, b)), b))).toEqual(a);
      }),
    );
  });

  it("division by zero is an error", () => {
    expect(div(ONE, ZERO)).toMatchObject({ ok: false, error: { code: "zero_denominator" } });
  });

  it("1/3 + 1/3 + 1/3 = 1 with no drift", () => {
    const third = value(make(1, 3));
    expect(value(add(value(add(third, third)), third))).toEqual(ONE);
  });
});

describe("compare", () => {
  it("is antisymmetric, reflexive, and agrees with toNumber on small values", () => {
    fc.assert(
      fc.property(arbRational, arbRational, (a, b) => {
        expect(compare(a, b)).toBe(-compare(b, a) || 0);
        expect(compare(a, a)).toBe(0);
        expect(compare(a, b) === 0).toBe(equals(a, b));
        if (!equals(a, b)) expect(Math.sign(toNumber(a) - toNumber(b))).toBe(compare(a, b));
      }),
    );
  });

  it("adding the same amount preserves order", () => {
    fc.assert(
      fc.property(arbRational, arbRational, arbRational, (a, b, c) => {
        expect(compare(value(add(a, c)), value(add(b, c)))).toBe(compare(a, b));
      }),
    );
  });

  it("multiplying by a positive amount preserves order", () => {
    fc.assert(
      fc.property(arbRational, arbRational, arbPositiveRational, (a, b, c) => {
        expect(compare(value(mul(a, c)), value(mul(b, c)))).toBe(compare(a, b));
      }),
    );
  });
});

describe("overflow", () => {
  it("never returns an unsafe or wrong value: ok results are exact, others are overflow errors", () => {
    const ops = [add, sub, mul, div] as const;
    fc.assert(
      fc.property(fc.oneof(arbHugeRational, arbRational), fc.oneof(arbHugeRational, arbRational), fc.constantFrom(...ops), (a, b, op) => {
        const r = op(a, b);
        if (!r.ok) {
          expect(["overflow", "zero_denominator"]).toContain(r.error.code);
          return;
        }
        expect(isNormal(r.value)).toBe(true);
        // Cross-check exactness in bigint: r = a op b  <=>  cross-multiplied sides equal.
        const [an, ad, bn, bd] = [BigInt(a.n), BigInt(a.d), BigInt(b.n), BigInt(b.d)];
        const [rn, rd] = [BigInt(r.value.n), BigInt(r.value.d)];
        let [en, ed] =
          op === add ? [an * bd + bn * ad, ad * bd]
          : op === sub ? [an * bd - bn * ad, ad * bd]
          : op === mul ? [an * bn, ad * bd]
          : [an * bd, ad * bn];
        if (ed < 0n) [en, ed] = [-en, -ed];
        expect(rn * ed).toBe(en * rd);
      }),
    );
  });

  it("reports overflow instead of rounding", () => {
    const huge = value(make(Number.MAX_SAFE_INTEGER, 1));
    expect(mul(huge, huge)).toMatchObject({ ok: false, error: { code: "overflow" } });
    expect(add(huge, ONE)).toMatchObject({ ok: false, error: { code: "overflow" } });
  });
});

describe("parseDecimal", () => {
  it("parses exactly, never through floats", () => {
    expect(value(parseDecimal("0.67"))).toEqual({ n: 67, d: 100 });
    expect(value(parseDecimal("0.5"))).toEqual({ n: 1, d: 2 });
    expect(value(parseDecimal("2"))).toEqual({ n: 2, d: 1 });
    expect(value(parseDecimal("-1.25"))).toEqual({ n: -5, d: 4 });
    expect(value(parseDecimal(".5"))).toEqual({ n: 1, d: 2 });
    expect(value(parseDecimal("0.1"))).toEqual({ n: 1, d: 10 });
    expect(value(parseDecimal("007.50"))).toEqual({ n: 15, d: 2 });
    expect(value(parseDecimal("-0"))).toEqual(ZERO);
  });

  it.each(["", " ", "abc", "1.", "+1", "1e3", "1,5", " 1", "1 ", "--1", "1.2.3", "-", "."])("rejects %j", (text) => {
    expect(parseDecimal(text)).toMatchObject({ ok: false, error: { code: "invalid_decimal" } });
  });

  it("matches the exact fraction for any digits", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.integer({ min: 0, max: 99999 }),
        fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 1, maxLength: 6 }),
        (neg, whole, fracDigits) => {
          const frac = fracDigits.join("");
          const text = `${neg ? "-" : ""}${whole}.${frac}`;
          const n = Number(`${whole}${frac}`);
          expect(value(parseDecimal(text))).toEqual(value(make(neg ? -n : n, 10 ** frac.length)));
        },
      ),
    );
  });

  it("reports overflow for absurdly long input", () => {
    expect(parseDecimal("0." + "1".repeat(40))).toMatchObject({ ok: false, error: { code: "overflow" } });
  });
});
