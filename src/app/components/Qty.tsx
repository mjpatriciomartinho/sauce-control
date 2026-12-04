import type { Rational } from "../../engine";
import { describeQty } from "../format/qty";

/**
 * A quantity as people read it: ⅔, 1½, 0.45. The engine rounds only here, for display. When the shown value is
 * not exactly the stored one, the exact value is in a tooltip and is read out to screen readers too.
 */
export function Qty({ qty }: { qty: Rational }) {
  const { text, exact, approximate } = describeQty(qty);
  return (
    <span className="qty" title={approximate ? `exactly ${exact}` : undefined}>
      {text}
      {approximate ? <span className="sr-only"> (about; exactly {exact})</span> : null}
    </span>
  );
}
