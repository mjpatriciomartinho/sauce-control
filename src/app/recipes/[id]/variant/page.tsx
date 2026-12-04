import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { VariantMaker } from "../../../components/VariantMaker";
import { ERROR_MESSAGES } from "../../../messages";
import { loadRecipePage } from "../../../services";
import { container } from "../../../server/container";
import { requireMember } from "../../../server/session";

type Props = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: "Make a variant" };

const EXAMPLES = ["make it healthier", "make it vegan", "make it for kids", "double it"] as const;

export default async function VariantPage({ params }: Props) {
  const { id } = await params;
  const { sandbox, recipes } = await requireMember();
  const page = await loadRecipePage(recipes, sandbox, id);
  if (!page) notFound();
  const { limiter, demoModel } = await container();
  const available = await limiter.aiAvailable(new Date().toISOString());

  return (
    <>
      <p>
        <Link href={`/recipes/${id}`}>← Back to {page.head.snapshot.title}</Link>
      </p>
      <h1>Make a variant of {page.head.snapshot.title}</h1>
      <p className="muted">Describe a change. The assistant suggests edits, you see each one in plain words, and nothing is saved until you choose.</p>
      {demoModel ? (
        <p className="demo-note">
          <strong>Demo assistant.</strong> No AI model is connected, so a stand-in answers. It knows only a few kinds of change: healthier, vegan, for kids, gluten-free, spicier, less or more
          salt, double, half, or for a number of people.
        </p>
      ) : null}
      {available ? (
        <VariantMaker key={page.head.id} recipeId={id} versionId={page.head.id} original={page.head.snapshot} examples={EXAMPLES} />
      ) : (
        <p className="notice" role="status">
          {ERROR_MESSAGES.ai_unavailable}
        </p>
      )}
    </>
  );
}
