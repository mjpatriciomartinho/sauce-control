import Link from "next/link";
import type { ReactNode } from "react";

/**
 * "How this works" (web-ui R7.5): the idea in four steps, in kitchen words. `action` is what goes under it: a
 * "Got it" button on the first visit, nothing on the page of its own.
 */
export function HowItWorks({ headingLevel = 2, tryIt, action }: { headingLevel?: 1 | 2; tryIt?: { id: string; name: string } | undefined; action?: ReactNode }) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <section className="card intro" aria-labelledby="how-heading">
      <Heading id="how-heading">How this works</Heading>
      <p>
        Sauce Control keeps family recipes the way programmers keep their code: every change is saved, nothing is lost, and you can always see who did what.
      </p>
      <ol className="intro-steps">
        <li>
          <strong>Versions.</strong> Every save is a new version. Older ones stay, so you can look back at any of them.
        </li>
        <li>
          <strong>Variants.</strong> Make your own take on a recipe: lighter, vegan, for the kids. Ask the assistant for the change, read every edit in plain words, and keep only what you
          want.
        </li>
        <li>
          <strong>Update from parent.</strong> When the original improves, a variant can take in the changes. What you did not touch comes in by itself. Where you both changed the same
          thing, you choose.
        </li>
        <li>
          <strong>Who added this?</strong> Tap any ingredient or step to see who added it and when, even if it came from Grandma&apos;s original.
        </li>
      </ol>
      {tryIt ? (
        <p>
          Try it: <Link href={`/recipes/${tryIt.id}`}>{tryIt.name}</Link> has an update waiting from the original.
        </p>
      ) : null}
      {action}
    </section>
  );
}
