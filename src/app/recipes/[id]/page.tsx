import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { saveServingsAction } from "../../actions";
import { ServingsScaler } from "../../components/ServingsScaler";
import { VersionHistory } from "../../components/VersionHistory";
import { formatDay } from "../../format/date";
import { blameNotes, loadFamilyHistory, loadRecipePage, loadUpdate, versionSummaries } from "../../services";
import { requireMember } from "../../server/session";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ updated?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const { sandbox, recipes } = await requireMember();
  const recipe = await recipes.getRecipe(sandbox, id);
  return { title: recipe?.name ?? "Recipe" };
}

export default async function RecipePage({ params, searchParams }: Props) {
  const { id } = await params;
  const { updated } = await searchParams;
  const { sandbox, recipes } = await requireMember();
  const page = await loadRecipePage(recipes, sandbox, id);
  const history = await loadFamilyHistory(recipes, sandbox, id);
  if (!page || !history) notFound();

  const summaries = versionSummaries(history, id);
  const latest = summaries[0];
  const update = page.parent ? await loadUpdate(recipes, sandbox, id) : null;

  return (
    <>
      <h1>{page.head.snapshot.title}</h1>
      <p className="muted">
        Version {latest?.number}, saved by <em>{page.head.author}</em> on {formatDay(page.head.createdAt)}
        {page.parent ? (
          <>
            {" · "}A variant of <Link href={`/recipes/${page.parent.id}`}>{page.parent.name}</Link>
          </>
        ) : null}
      </p>
      {updated === "1" && update?.upToDate ? (
        <p className="notice is-done" role="status">
          Updated from {update.parent.name}. The new version is at the top of the history.
        </p>
      ) : null}
      {update && !update.upToDate ? (
        <p className="notice update-banner">
          <strong>Update available.</strong> {update.parent.name} has {update.pendingVersions === 1 ? "a newer version" : `${update.pendingVersions} newer versions`}:{" "}
          {update.automatic.length === 1 ? "1 change comes in by itself" : `${update.automatic.length} changes come in by themselves`}
          {update.clashes.length > 0 ? `, and ${update.clashes.length} ${update.clashes.length === 1 ? "clash needs" : "clashes need"} your choice` : ""}.{" "}
          <Link href={`/recipes/${id}/update`}>See the update</Link>
        </p>
      ) : null}
      <p className="page-actions">
        <Link href={`/recipes/${id}/variant`} className="button">
          Make a variant with the AI
        </Link>{" "}
        <Link href={`/recipes/${id}/tree`} className="button quiet">
          Family tree
        </Link>{" "}
        {page.parent ? (
          <Link href={`/recipes/${id}/compare`} className="button quiet">
            Compare with {page.parent.name}
          </Link>
        ) : page.versions.length > 1 ? (
          <Link href={`/recipes/${id}/compare`} className="button quiet">
            Compare versions
          </Link>
        ) : null}
      </p>
      <p className="hint muted">Tap any ingredient or step to see who added it.</p>

      <ServingsScaler key={page.head.id} snapshot={page.head.snapshot} recipeId={id} headId={page.head.id} blame={blameNotes(history, page.head.id, id)} saveAction={saveServingsAction} />

      {page.variants.length > 0 ? (
        <section aria-labelledby="variants-heading" className="variants-section">
          <h2 id="variants-heading">Variants</h2>
          <ul>
            {page.variants.map((v) => (
              <li key={v.id}>
                <Link href={`/recipes/${v.id}`}>{v.name}</Link> <span className="muted">by {v.createdBy}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <VersionHistory recipeId={id} headId={page.head.id} summaries={summaries} />
    </>
  );
}
