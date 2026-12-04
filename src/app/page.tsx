import { headers } from "next/headers";
import Link from "next/link";
import { dismissIntro } from "./actions";
import { HowItWorks } from "./components/HowItWorks";
import { MemberPicker } from "./components/MemberPicker";
import { formatDay } from "./format/date";
import { hasSeenIntro, listRecipeCards } from "./services";
import { openSession } from "./server/session";

type Props = { searchParams: Promise<{ reset?: string }> };

export default async function Home({ searchParams }: Props) {
  const { sandbox, member, recipes } = await openSession();
  if (!member) return <MemberPicker />;

  const { reset } = await searchParams;
  const showIntro = !hasSeenIntro((await headers()).get("cookie"));
  const cards = await listRecipeCards(recipes, sandbox);
  const tryIt = cards.find((c) => c.id === "r_healthy" && c.updateAvailable) ?? cards.find((c) => c.updateAvailable);
  return (
    <>
      {reset === "1" ? (
        <p className="notice is-done" role="status">
          The demo was reset. Everything is as it was at the start.
        </p>
      ) : null}
      {showIntro ? (
        <HowItWorks
          tryIt={tryIt ? { id: tryIt.id, name: tryIt.name } : undefined}
          action={
            <form action={dismissIntro}>
              <button type="submit" className="button small">
                Got it
              </button>
            </form>
          }
        />
      ) : null}
      <h1>Family recipes</h1>
      <p className="muted">Every recipe keeps its history. Variants stay linked to the recipe they were made from.</p>
      <ul className="recipe-list">
        {cards.map((c) => (
          <li key={c.id} className={c.depth > 0 ? "variant" : undefined}>
            <Link href={`/recipes/${c.id}`} className="card">
              <span className="name">{c.name}</span>
              {c.updateAvailable ? <span className="badge is-update">Update available</span> : null}
              <br />
              <span className="muted">
                {c.variantOf ? `A variant of ${c.variantOf.name}. ` : ""}Started by <em>{c.madeBy}</em> on {formatDay(c.createdAt)} · {c.versions} {c.versions === 1 ? "version" : "versions"}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
