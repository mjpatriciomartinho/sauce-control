import Link from "next/link";
import { formatDay } from "../format/date";
import type { VersionOrigin, VersionSummary } from "../services";

function Origin({ origin }: { origin: VersionOrigin }) {
  switch (origin.kind) {
    case "first":
      return <>The first version.</>;
    case "edit":
      return null;
    case "variant":
      return (
        <>
          Made from <Link href={`/recipes/${origin.recipeId}`}>{origin.recipeName}</Link>, version {origin.versionNumber}.
        </>
      );
    case "update":
      return (
        <>
          Updated from <Link href={`/recipes/${origin.recipeId}`}>{origin.recipeName}</Link>, version {origin.versionNumber}.
        </>
      );
  }
}

/** A recipe's saved versions, newest first, each with what changed in plain English (web-ui R2.4, R2.5). */
export function VersionHistory({ recipeId, headId, summaries }: { recipeId: string; headId: string; summaries: readonly VersionSummary[] }) {
  return (
    <section className="history-section" aria-labelledby="history-heading">
      <h2 id="history-heading">History</h2>
      <ul className="history">
        {summaries.map((s) => (
          <li key={s.id} className="card" data-version={s.id}>
            <p className="history-title">
              <strong>Version {s.number}</strong> by <em>{s.author}</em> on {formatDay(s.createdAt)}
              {s.id === headId ? <span className="badge">latest</span> : null}
            </p>
            <p className="muted">
              <Origin origin={s.origin} />
            </p>
            {s.changes.length > 0 ? (
              <ul className="changes">
                {s.changes.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            ) : null}
            <p className="history-links">
              {s.id !== headId ? <Link href={`/recipes/${recipeId}/versions/${s.id}`}>Look at version {s.number}</Link> : null}
              {s.id !== headId && s.previousId ? " · " : null}
              {s.previousId ? (
                <Link href={`/recipes/${recipeId}/compare?from=${s.previousId}&to=${s.id}`}>
                  {s.origin.kind === "variant" ? `Compare version ${s.number} with the recipe it came from` : `Compare version ${s.number} with the version before`}
                </Link>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
