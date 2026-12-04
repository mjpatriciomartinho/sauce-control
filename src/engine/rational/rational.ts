import { err, ok, type Result } from "../result";

/**
 * Exact fraction. Invariants: n and d are safe integers, d > 0, gcd(|n|, d) = 1,
 * zero is 0/1. Because values are always reduced, two equal fractions are
 * structurally equal. Rounding exists only in the display formatter.
 */
export type Rational = Readonly<{ n: number; d: number }>;

export type RationalError =
  | { code: "zero_denominator"; message: string }
  | { code: "not_integer"; message: string }
  | { code: "overflow"; message: string }
  | { code: "invalid_decimal"; message: string };

const MAX = BigInt(Number.MAX_SAFE_INTEGER);

const abs = (x: bigint): bigint => (x < 0n ? -x : x);

function gcd(a: bigint, b: bigint): bigint {
  let x = abs(a);
  let y = abs(b);
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

/** Normalise sign, reduce, and check the result fits in safe integers. */
function fromBigInt(n: bigint, d: bigint): Result<Rational, RationalError> {
  if (d === 0n) return err({ code: "zero_denominator", message: "Denominator cannot be zero." });
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  if (g > 1n) {
    n /= g;
    d /= g;
  }
  if (abs(n) > MAX || d > MAX) {
    return err({ code: "overflow", message: "Quantity is too large or too precise to store exactly." });
  }
  return ok({ n: Number(n), d: Number(d) });
}

const big = (q: Rational): { n: bigint; d: bigint } => ({ n: BigInt(q.n), d: BigInt(q.d) });

export function make(n: number, d: number = 1): Result<Rational, RationalError> {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d)) {
    return err({ code: "not_integer", message: "Numerator and denominator must be safe integers." });
  }
  return fromBigInt(BigInt(n), BigInt(d));
}

export const ZERO: Rational = { n: 0, d: 1 };
export const ONE: Rational = { n: 1, d: 1 };

export function add(a: Rational, b: Rational): Result<Rational, RationalError> {
  const x = big(a);
  const y = big(b);
  return fromBigInt(x.n * y.d + y.n * x.d, x.d * y.d);
}

export function sub(a: Rational, b: Rational): Result<Rational, RationalError> {
  const x = big(a);
  const y = big(b);
  return fromBigInt(x.n * y.d - y.n * x.d, x.d * y.d);
}

export function mul(a: Rational, b: Rational): Result<Rational, RationalError> {
  const x = big(a);
  const y = big(b);
  return fromBigInt(x.n * y.n, x.d * y.d);
}

export function div(a: Rational, b: Rational): Result<Rational, RationalError> {
  const x = big(a);
  const y = big(b);
  return fromBigInt(x.n * y.d, x.d * y.n);
}

/** Exact comparison. Never overflows. */
export function compare(a: Rational, b: Rational): -1 | 0 | 1 {
  const x = big(a);
  const y = big(b);
  const l = x.n * y.d;
  const r = y.n * x.d;
  return l < r ? -1 : l > r ? 1 : 0;
}

/** Values are always reduced, so structural equality is exact equality. */
export const equals = (a: Rational, b: Rational): boolean => a.n === b.n && a.d === b.d;
export const isZero = (a: Rational): boolean => a.n === 0;
export const isNegative = (a: Rational): boolean => a.n < 0;

/** Approximate. For display and tolerance checks only. Never store the result. */
export const toNumber = (a: Rational): number => a.n / a.d;

const DECIMAL = /^-?\d*\.?\d+$/;

/** Parse "0.67" as exactly 67/100. Accepts "2", "-1.5", ".5". Rejects exponents, spaces, "1.", "+1". */
export function parseDecimal(text: string): Result<Rational, RationalError> {
  if (!DECIMAL.test(text)) {
    return err({ code: "invalid_decimal", message: `"${text.slice(0, 40)}" is not a decimal number.` });
  }
  const negative = text.startsWith("-");
  const body = negative ? text.slice(1) : text;
  const [whole = "", frac = ""] = body.split(".");
  const n = BigInt((whole + frac) || "0");
  return fromBigInt(negative ? -n : n, 10n ** BigInt(frac.length));
}
