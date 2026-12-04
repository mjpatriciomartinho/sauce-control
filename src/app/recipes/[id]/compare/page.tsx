import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CompareView } from "../../../components/CompareView";
import { choiceLabel, loadComparison } from "../../../services";
import { requireMember } from "../../../server/session";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string | string[]; to?: string | string[] }> };

export const metadata: Metadata = { title: "Compare" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * What changed between any two versions of a recipe's family, drawn on the recipe itself. The two pickers are a plain
 * form that reloads the page, so it works before (and without) JavaScript.
 */
export default async function ComparePage({ params, searchParams }: Props) {
  const { id } = await params;
  const query = await searchParams;
  const { sandbox, recipes } = await requireMember();
  const [loaded, recipe] = await Promise.all([loadComparison(recipes, sandbox, id, { before: one(query.from), after: one(query.to) }), recipes.getRecipe(sandbox, id)]);
  if (!loaded || !recipe) notFound();
  if (!loaded.ok) {
    return (
      <>
        <h1>Compare</h1>
        <p className="form-error" role="alert">
          These two cannot be compared: the amounts get too large when one is resized to match the other.
        </p>
        <Link href={`/recipes/${id}`}>← Back to {recipe.name}</Link>
      </>
    );
  }
  const { before, after, choices, comparison } = loaded.value;
  const picker = (name: "from" | "to", selected: string) => (
    <select name={name} defaultValue={selected}>
      {choices.map((group) => (
        <optgroup key={group.recipeId} label={group.recipeName}>
          {group.versions.map((v) => (
            <option key={v.id} value={v.id}>
              {choiceLabel(v)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
  return (
    <>
      <p>
        <Link href={`/recipes/${id}`}>← Back to {recipe.name}</Link>
      </p>
      <h1>What changed</h1>
      <p className="lead">
        From <strong>{choiceLabel(before)}</strong> to <strong>{choiceLabel(after)}</strong>.
      </p>
      <form className="compare-form" method="get" action={`/recipes/${id}/compare`}>
        <label>
          From
          {picker("from", before.id)}
        </label>
        <label>
          To
          {picker("to", after.id)}
        </label>
        <button type="submit" className="button">
          Compare
        </button>
        <Link className="button quiet" href={`/recipes/${id}/compare?from=${after.id}&to=${before.id}`}>
          Swap
        </Link>
      </form>
      <CompareView comparison={comparison} beforeLabel={choiceLabel(before)} />
    </>
  );
}
