import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FamilyTree } from "../../../components/FamilyTree";
import { loadFamilyTree } from "../../../services";
import { requireMember } from "../../../server/session";

type Props = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: "Family tree" };

export default async function TreePage({ params }: Props) {
  const { id } = await params;
  const { sandbox, recipes } = await requireMember();
  const [root, recipe] = await Promise.all([loadFamilyTree(recipes, sandbox, id), recipes.getRecipe(sandbox, id)]);
  if (!root || !recipe) notFound();
  return (
    <>
      <p>
        <Link href={`/recipes/${id}`}>← Back to {recipe.name}</Link>
      </p>
      <h1>Family tree of {root.name}</h1>
      <p className="muted">Every variant hangs below the recipe it was made from. Open any of them.</p>
      <FamilyTree root={root} currentId={id} />
    </>
  );
}
