import type { Metadata } from "next";
import Link from "next/link";
import { resetDemoAction } from "../actions";
import { HowItWorks } from "../components/HowItWorks";

export const metadata: Metadata = { title: "How this works" };

type Props = { searchParams: Promise<{ reset?: string }> };

export default async function HowItWorksPage({ searchParams }: Props) {
  const { reset } = await searchParams;
  return (
    <>
      <HowItWorks headingLevel={1} />
      <section className="card reset" aria-labelledby="reset-heading">
        <h2 id="reset-heading">Start the demo again</h2>
        <p>This throws away everything you changed and puts Grandma&apos;s lasagna and its variants back as they were. Other visitors are not affected.</p>
        {reset === "unconfirmed" ? (
          <p role="alert" className="form-error">
            Tick the box first, to show you mean it.
          </p>
        ) : null}
        {reset === "failed" ? (
          <p role="alert" className="form-error">
            The demo could not be reset. Please try again.
          </p>
        ) : null}
        <form action={resetDemoAction} className="reset-form">
          <label className="confirm">
            <input type="checkbox" name="confirm" value="yes" required /> Yes, throw away my changes
          </label>
          <button type="submit" className="button quiet">
            Reset the demo
          </button>
        </form>
      </section>
      <p>
        <Link href="/">Back to the recipes</Link>
      </p>
    </>
  );
}
