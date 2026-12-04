// The rational module only: this runs in the browser, and the engine index would pull zod into its bundle.
import { add, equals, formatQty, make, parseDecimal, type Rational } from "../../engine/rational";

/**
 * How to show a quantity (web-ui R2.1, R7.2): the display text from the engine, the exact value for people who want
 * it, and whether the display is only an approximation. `0.67` shows as ⅔ and is approximate; ½ is exact.
 */
export type QtyDisplay = {
  /** What to show: "½", "1⅓", "0.45". */
  readonly text: string;
  /** The exact stored value: "2/3", "67/100", "2". */
  readonly exact: string;
  /** True when `text` is not exactly the stored value. */
  readonly approximate: boolean;
};

const GLYPHS: Readonly<Record<string, readonly [number, number]>> = {
  "⅛": [1, 8], "¼": [1, 4], "⅓": [1, 3], "⅜": [3, 8], "½": [1, 2], "⅝": [5, 8], "⅔": [2, 3], "¾": [3, 4], "⅞": [7, 8],
};

/** The exact value the display text stands for, or null if it cannot be read (it never should). */
function valueOfDisplay(text: string): Rational | null {
  if (text.startsWith("<")) return null; // "<0.01": always an approximation
  const negative = text.startsWith("-");
  const body = negative ? text.slice(1) : text;
  const glyph = body.match(/[⅛¼⅓⅜½⅝⅔¾⅞]$/)?.[0];
  const digits = glyph ? body.slice(0, -1) : body;
  const whole = digits === "" ? make(0) : parseDecimal(digits);
  if (!whole.ok) return null;
  let value = whole.value;
  if (glyph) {
    const [n, d] = GLYPHS[glyph]!;
    const part = make(n, d);
    if (!part.ok) return null;
    const sum = add(value, part.value);
    if (!sum.ok) return null;
    value = sum.value;
  }
  if (negative) {
    const flipped = make(-value.n, value.d);
    return flipped.ok ? flipped.value : null;
  }
  return value;
}

export function describeQty(q: Rational): QtyDisplay {
  const text = formatQty(q);
  const shown = valueOfDisplay(text);
  return { text, exact: q.d === 1 ? String(q.n) : `${q.n}/${q.d}`, approximate: shown === null || !equals(shown, q) };
}
