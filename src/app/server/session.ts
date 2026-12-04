import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isSeeded, seedSandbox, type RecipeStore, type SandboxId } from "../../store";
import { readMemberCookie, readSandboxCookie, type FamilyMember } from "../services";
import { container } from "./container";

export type Session = { readonly sandbox: SandboxId; readonly member: FamilyMember | null; readonly recipes: RecipeStore };

/**
 * Who is asking and where their data is. The middleware makes sure a sandbox cookie exists before any page renders. This puts
 * the demo into the visitor's sandbox if it is not there yet (safe to repeat, and safe from several requests at once).
 */
export async function openSession(): Promise<Session> {
  const cookie = (await headers()).get("cookie");
  const sandbox = readSandboxCookie(cookie);
  if (!sandbox) throw new Error("No sandbox cookie. The middleware should have set one.");
  const { recipes } = await container();
  if (await recipes.isExpired(sandbox, new Date().toISOString())) await recipes.resetSandbox(sandbox);
  if (!(await isSeeded(recipes, sandbox))) {
    const seeded = await seedSandbox(recipes, sandbox);
    if (!seeded.ok) throw new Error(`Could not set up the demo: ${seeded.error.code}`);
  }
  return { sandbox, member: readMemberCookie(cookie), recipes };
}

/** Like `openSession`, but sends a visitor who has not picked a family member back to the picker. */
export async function requireMember(): Promise<Session & { readonly member: FamilyMember }> {
  const session = await openSession();
  if (!session.member) redirect("/");
  return { ...session, member: session.member };
}
