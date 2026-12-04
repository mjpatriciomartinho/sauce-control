import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { saveUpdateAction } from "../../../actions";
import { UpdateForm } from "../../../components/UpdateForm";
import { loadUpdate } from "../../../services";
import { requireMember } from "../../../server/session";

type Props = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: "Update from parent" };

/** Take in what changed in the recipe this variant was made from (web-ui R5). */
export default async function UpdatePage({ params }: Props) {
  const { id } = await params;
  const { sandbox, recipes } = await requireMember();
  const view = await loadUpdate(recipes, sandbox, id);
  if (!view) notFound();
  const back = (
    <p>
      <Link href={`/recipes/${id}`}>← Back to {view.recipeName}</Link>
    </p>
  );

  if (view.upToDate) {
    return (
      <>
        {back}
        <h1>{view.recipeName} is up to date</h1>
        <p>
          It already has everything from <Link href={`/recipes/${view.parent.recipeId}`}>{view.parent.name}</Link>.
        </p>
      </>
    );
  }

  return (
    <>
      {back}
      <h1>
        Update {view.recipeName} from {view.parent.name}
      </h1>
      <p className="muted">
        {view.parent.name} has {view.pendingVersions === 1 ? "a newer version" : `${view.pendingVersions} newer versions`} since this variant was made. Whatever you did not change comes in by itself.
        {view.clashes.length > 0 ? " Where you both changed the same thing, choose which to keep." : null}
      </p>

      <section aria-labelledby="automatic-heading" className="card">
        <h2 id="automatic-heading">Comes in by itself</h2>
        {view.automatic.length > 0 ? (
          <ul className="changes">
            {view.automatic.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        ) : (
          <p className="muted">Nothing: every change from {view.parent.name} touches something you changed too.</p>
        )}
      </section>

      <section aria-labelledby="clashes-heading" className="clashes-section">
        <h2 id="clashes-heading">{view.clashes.length === 0 ? "No clashes" : view.clashes.length === 1 ? "One clash" : `${view.clashes.length} clashes`}</h2>
        {view.clashes.length === 0 ? <p className="muted">Everything fits together. Nothing is saved until you press Save.</p> : null}
        <UpdateForm
          recipeId={view.recipeId}
          mineHeadId={view.mineHeadId}
          parentHeadId={view.parent.headId}
          parentName={view.parent.name}
          clashes={view.clashes.map((c) => ({ id: c.id, kind: c.kind, description: c.description, mine: c.mine, theirs: c.theirs }))}
          action={saveUpdateAction}
        />
      </section>
    </>
  );
}
