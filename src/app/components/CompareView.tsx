import type { Amount, Comparison, IngredientRow, Piece, RowStatus, StepRow } from "../services";
import { Qty } from "./Qty";

const MARKS: Readonly<Record<RowStatus, { symbol: string; word: string } | null>> = {
  same: null,
  added: { symbol: "+", word: "added" },
  removed: { symbol: "−", word: "taken out" },
  changed: { symbol: "~", word: "changed" },
};

function Marker({ status }: { status: RowStatus }) {
  const mark = MARKS[status];
  if (!mark) return <span className="mark" aria-hidden="true" />;
  return (
    <>
      <span className="mark" aria-hidden="true">{mark.symbol}</span>
      <span className="sr-only">{mark.word}: </span>
    </>
  );
}

/**
 * Text with the words that changed marked. Inside a changed row the taken-out and put-in words are marked one by one;
 * in an added or taken-out row the whole row is already marked, so the text is plain.
 */
function Pieces({ pieces, marked }: { pieces: readonly Piece[]; marked: boolean }) {
  return (
    <>
      {pieces.map((p, i) => {
        if (p.kind === "same" || !marked) return <span key={i}>{p.text}</span>;
        if (p.kind === "removed")
          return (
            <del key={i}>
              <span className="sr-only">[was: </span>
              {p.text}
              <span className="sr-only">]</span>
            </del>
          );
        return (
          <ins key={i}>
            <span className="sr-only">[now: </span>
            {p.text}
            <span className="sr-only">]</span>
          </ins>
        );
      })}
    </>
  );
}

const amountText = (a: Amount) => (
  <>
    <Qty qty={a.qty} />
    {a.unit ? ` ${a.unit}` : ""}
  </>
);

function AmountCell({ row }: { row: IngredientRow }) {
  if (row.amountChanged && row.before && row.after) {
    return (
      <span className="amount">
        <del>
          <span className="sr-only">[was: </span>
          {amountText(row.before)}
          <span className="sr-only">]</span>
        </del>{" "}
        <ins>
          <span className="sr-only">[now: </span>
          {amountText(row.after)}
          <span className="sr-only">]</span>
        </ins>
      </span>
    );
  }
  const shown = row.after ?? row.before;
  return <span className="amount">{shown ? amountText(shown) : null}</span>;
}

function IngredientLine({ row }: { row: IngredientRow }) {
  const marked = row.status === "changed";
  return (
    <li data-id={row.id} className={row.status === "same" ? undefined : `is-${row.status}`}>
      <span className="row">
        <Marker status={row.status} />
        <AmountCell row={row} />{" "}
        <span className="row-text">
          <Pieces pieces={row.name} marked={marked} />
          {row.note.length > 0 ? (
            <span className="note">
              , <Pieces pieces={row.note} marked={marked} />
            </span>
          ) : null}
        </span>
      </span>
    </li>
  );
}

function StepLine({ row }: { row: StepRow }) {
  return (
    <li data-id={row.id} className={row.status === "same" && row.movedFrom === null ? undefined : `is-${row.status === "same" ? "moved" : row.status}`}>
      <span className="row">
        {row.status === "same" && row.movedFrom !== null ? (
          <>
            <span className="mark" aria-hidden="true">↕</span>
            <span className="sr-only">moved: </span>
          </>
        ) : (
          <Marker status={row.status} />
        )}
        <span className="step-number">{row.number !== null ? `${row.number}.` : "–"}</span>
        <span className="row-text">
          <Pieces pieces={row.text} marked={row.status === "changed"} />
          {row.movedFrom !== null ? (
            // A step can move past its neighbours and keep its number (when another step was added above it).
            <span className="moved-note">{row.movedFrom !== row.number ? ` (moved from step ${row.movedFrom})` : " (moved)"}</span>
          ) : null}
        </span>
      </span>
    </li>
  );
}

function countsSentence(c: Comparison["counts"]): string {
  const parts = [
    c.added ? `${c.added} added` : "",
    c.removed ? `${c.removed} taken out` : "",
    c.changed ? `${c.changed} changed` : "",
    c.moved ? `${c.moved} ${c.moved === 1 ? "step" : "steps"} moved` : "",
  ].filter(Boolean);
  return parts.length ? `${parts.join(", ")}.` : "No differences in the ingredients or steps.";
}

/** Two versions as one recipe, with what changed marked on it. */
export function CompareView({ comparison: c, beforeLabel }: { comparison: Comparison; beforeLabel: string }) {
  return (
    <div className="recipe compare">
      <p className="compare-counts" data-testid="compare-counts">
        <strong>{countsSentence(c.counts)}</strong>
      </p>
      {c.titleBefore !== c.titleAfter ? (
        <p className="muted">
          Name: <del>{c.titleBefore}</del> <ins>{c.titleAfter}</ins>
        </p>
      ) : null}
      <p className="muted">
        Shown for <strong>{c.servings}</strong> servings.
        {c.rescaledFrom !== null ? ` ${beforeLabel} is for ${c.rescaledFrom}, so its amounts were rescaled to match.` : ""}
      </p>
      <p className="legend muted" aria-hidden="true">
        <span className="is-added">+ added</span> <span className="is-removed">− taken out</span> <span className="is-changed">~ changed</span>{" "}
        <span className="is-moved">↕ moved</span>
      </p>
      <section className="recipe-section" aria-labelledby="compare-ingredients">
        <h2 id="compare-ingredients">Ingredients</h2>
        <ul className="ingredients">
          {c.ingredients.map((row) => (
            <IngredientLine key={row.id} row={row} />
          ))}
        </ul>
      </section>
      <section className="recipe-section" aria-labelledby="compare-steps">
        <h2 id="compare-steps">Steps</h2>
        <ul className="steps compare-steps">
          {c.steps.map((row) => (
            <StepLine key={row.id} row={row} />
          ))}
        </ul>
      </section>
    </div>
  );
}
