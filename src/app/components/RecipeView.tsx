import type { ReactNode } from "react";
import type { Snapshot } from "../../engine";
import { Qty } from "./Qty";

/** What happened to an item, as far as this side of a comparison is concerned. */
export type Highlight = "added" | "changed" | "removed";

const MARKS: Readonly<Record<Highlight, { symbol: string; word: string }>> = {
  added: { symbol: "+", word: "added" },
  changed: { symbol: "~", word: "changed" },
  removed: { symbol: "−", word: "removed" },
};

function Marker({ highlight }: { highlight: Highlight | undefined }) {
  if (!highlight) return <span className="mark" aria-hidden="true" />;
  const { symbol, word } = MARKS[highlight];
  return (
    <>
      <span className="mark" aria-hidden="true">{symbol}</span>
      <span className="sr-only">{word}: </span>
    </>
  );
}

/**
 * "Who added this?" (web-ui R3). The browser's own disclosure widget: it opens with a tap, a click, Enter or Space, needs
 * no JavaScript, and screen readers announce it as something that expands.
 */
function WhoAdded({ note, children }: { note: string | undefined; children: ReactNode }) {
  if (note === undefined) return <>{children}</>;
  return (
    <details className="who">
      <summary>
        {children}
        <span className="sr-only">. Who added this?</span>
      </summary>
      <p className="who-note">{note}</p>
    </details>
  );
}

const cls = (highlight: Highlight | undefined) => (highlight ? `is-${highlight}` : undefined);

type Props = {
  readonly snapshot: Snapshot;
  /** What happened to each item, by id, for comparisons. */
  readonly highlights?: Readonly<Record<string, Highlight>>;
  /** One sentence per item id saying who added it. Items that have one can be opened to read it. */
  readonly blame?: Readonly<Record<string, string>>;
  /** Shown instead of the "Serves N" line: a servings control. */
  readonly servings?: ReactNode;
  /** Heading level for "Ingredients" and "Steps", so the card fits under the page's own headings. */
  readonly headingLevel?: 2 | 3 | 4;
  /** Makes the heading ids unique when two recipes are on one page (side by side). */
  readonly idPrefix?: string;
};

/**
 * A recipe card: servings, ingredients and steps. A highlighted item gets a symbol, a tint and (for screen readers) a word,
 * so colour is never the only signal. Plain markup with no state, so it works in server and client components.
 */
export function RecipeView({ snapshot, highlights = {}, blame = {}, servings, headingLevel = 2, idPrefix = "recipe" }: Props) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const ingredientsId = `${idPrefix}-ingredients`;
  const stepsId = `${idPrefix}-steps`;
  return (
    <div className="recipe">
      {servings ?? (
        <p className="muted">
          Serves <strong>{snapshot.servings}</strong>
        </p>
      )}

      <section className="recipe-section" aria-labelledby={ingredientsId}>
        <Heading id={ingredientsId}>Ingredients</Heading>
        {snapshot.ingredients.length === 0 ? (
          <p className="muted">No ingredients yet.</p>
        ) : (
          <ul className="ingredients">
            {snapshot.ingredients.map((i) => (
              <li key={i.id} data-id={i.id} className={cls(highlights[i.id])}>
                <WhoAdded note={blame[i.id]}>
                  <span className="row">
                    <Marker highlight={highlights[i.id]} />
                    <span className="amount">
                      <Qty qty={i.qty} />
                      {i.unit ? ` ${i.unit}` : ""}
                    </span>{" "}
                    <span className="row-text">
                      {i.name}
                      {i.note ? <span className="note">, {i.note}</span> : null}
                    </span>
                  </span>
                </WhoAdded>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="recipe-section" aria-labelledby={stepsId}>
        <Heading id={stepsId}>Steps</Heading>
        {snapshot.steps.length === 0 ? (
          <p className="muted">No steps yet.</p>
        ) : (
          <ol className="steps">
            {snapshot.steps.map((s) => (
              <li key={s.id} data-id={s.id} className={cls(highlights[s.id])}>
                <WhoAdded note={blame[s.id]}>
                  <span className="row">
                    <Marker highlight={highlights[s.id]} />
                    <span className="row-text">{s.text}</span>
                  </span>
                </WhoAdded>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
