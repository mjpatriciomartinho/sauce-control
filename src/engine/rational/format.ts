import type { Rational } from "./rational";

/**
 * Display formatting. This is the ONLY place a quantity is rounded (engine-rules.md rule 6).
 * It reads a Rational and returns a string. It never produces a value to store.
 *
 * Rules (requirements R4):
 * - Show the nearest culinary fraction when within 0.03 of it: ⅛ ¼ ⅓ ⅜ ½ ⅝ ⅔ ¾ ⅞, with a whole part (1½).
 * - Otherwise show a decimal rounded half-up to 2 places, trailing zeros trimmed.
 * - A positive quantity never displays as "0": tiny values show "0.0x" or "<0.01".
 *
 * All matching is done in exact integer arithmetic (bigint), so the tolerance boundary has no float error.
 */

/** Culinary fractions in 24ths, ascending. 0 and 24 are the whole-number neighbours. */
const FRACTIONS_IN_24THS: readonly { k: bigint; glyph: string }[] = [
  { k: 0n, glyph: "" },
  { k: 3n, glyph: "⅛" },
  { k: 6n, glyph: "¼" },
  { k: 8n, glyph: "⅓" },
  { k: 9n, glyph: "⅜" },
  { k: 12n, glyph: "½" },
  { k: 15n, glyph: "⅝" },
  { k: 16n, glyph: "⅔" },
  { k: 18n, glyph: "¾" },
  { k: 21n, glyph: "⅞" },
  { k: 24n, glyph: "" },
];

/** Tolerance 0.03 = 3/100. */
const TOLERANCE_NUM = 3n;
const TOLERANCE_DEN = 100n;

const abs = (x: bigint): bigint => (x < 0n ? -x : x);

function formatDecimal(n: bigint, d: bigint): string {
  // Round half up to hundredths.
  const hundredths = (2n * n * 100n + d) / (2n * d);
  if (hundredths === 0n) return "<0.01";
  const whole = hundredths / 100n;
  const frac = hundredths % 100n;
  if (frac === 0n) return `${whole}`;
  const digits = frac.toString().padStart(2, "0").replace(/0$/, "");
  return `${whole}.${digits}`;
}

function formatPositive(n: bigint, d: bigint): string {
  const whole = n / d;
  const rem = n - whole * d;

  // Nearest candidate, measured as |rem/d - k/24| = |rem*24 - k*d| / (24*d).
  let best = FRACTIONS_IN_24THS[0]!;
  let bestDist = -1n;
  for (const candidate of FRACTIONS_IN_24THS) {
    const dist = abs(rem * 24n - candidate.k * d);
    if (bestDist < 0n || dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }

  // dist / (24 d) <= 3/100
  const within = bestDist * TOLERANCE_DEN <= TOLERANCE_NUM * 24n * d;
  if (!within) return formatDecimal(n, d);

  const shownWhole = best.k === 24n ? whole + 1n : whole;
  if (shownWhole === 0n && best.glyph === "") return formatDecimal(n, d); // positive, but would read as "0"
  return shownWhole === 0n ? best.glyph : `${shownWhole}${best.glyph}`;
}

/** `67/100` gives "⅔", `3/2` gives "1½", `0` gives "0". Display only. */
export function formatQty(q: Rational): string {
  if (q.n === 0) return "0";
  const n = BigInt(q.n);
  const d = BigInt(q.d);
  return n < 0n ? `-${formatPositive(-n, d)}` : formatPositive(n, d);
}
