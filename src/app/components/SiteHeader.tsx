import Link from "next/link";
import { switchMember } from "../actions";
import type { FamilyMember } from "../services";

export function SiteHeader({ member }: { member: FamilyMember | null }) {
  return (
    <header className="site-header">
      <div className="page">
        <Link href="/" className="brand">
          Sauce Control
        </Link>
        <nav aria-label="Site" className="site-nav">
          <Link href="/how-it-works">How this works</Link>
        </nav>
        {member ? (
          <form action={switchMember} className="member-chip">
            <span>
              Cooking as <strong>{member}</strong>
            </span>
            <button type="submit" className="button quiet small">
              Switch
            </button>
          </form>
        ) : null}
      </div>
    </header>
  );
}
