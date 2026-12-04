import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { RecipeView } from "../../../../components/RecipeView";
import { formatDay } from "../../../../format/date";
import { blameNotes, highlightsFor, loadFamilyHistory, loadRecipePage, summarize } from "../../../../services";
import { requireMember } from "../../../../server/session";

type Props = { params: Promise<{ id: string; versionId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const { sandbox, recipes } = await requireMember();
  const recipe = await recipes.getRecipe(sandbox, id);
  return { title: recipe ? `${recipe.name}, an older version` : "Recipe" };
}

/** An older version, read-only (web-ui R2.5), with what it changed marked. */
export default async function VersionPage({ params }: Props) {
  const { id, versionId } = await params;
  const { sandbox, recipes } = await requireMember();
  const page = await loadRecipePage(recipes, sandbox, id);
  const history = await loadFamilyHistory(recipes, sandbox, id);
  if (!page || !history) notFound();
  const version = page.versions.find((v) => v.id === versionId);
  if (!version) notFound();
  if (version.id === page.head.id) redirect(`/recipes/${id}`);

  const summary = summarize(history, version);
  return (
    <>
      <h1>{version.snapshot.title}</h1>
      <p className="notice">
        You are looking at <strong>version {summary.number}</strong> of {page.versions.length}, saved by <em>{version.author}</em> on {formatDay(version.createdAt)}. Older versions
        cannot be changed. <Link href={`/recipes/${id}`}>See the latest version</Link>
      </p>

      {summary.changes.length > 0 ? (
        <section aria-labelledby="changes-heading">
          <h2 id="changes-heading">What changed in this version</h2>
          <ul className="changes">
            {summary.changes.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="hint muted">Tap any ingredient or step to see who added it.</p>
      <RecipeView snapshot={version.snapshot} highlights={highlightsFor(history, version.id)} blame={blameNotes(history, version.id, id)} />
    </>
  );
}
