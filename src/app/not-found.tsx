import Link from "next/link";
import { NOT_FOUND } from "./messages";

export default function NotFound() {
  return (
    <section className="card">
      <h1>Not found</h1>
      <p>{NOT_FOUND}</p>
      <Link href="/" className="button">
        Back to the recipes
      </Link>
    </section>
  );
}
