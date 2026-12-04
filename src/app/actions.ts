"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { SaveServingsState } from "./components/ServingsScaler";
import type { SaveUpdateState } from "./components/UpdateForm";
import { INTRO_COOKIE, INTRO_MAX_AGE_SECONDS, INTRO_SEEN, MEMBER_COOKIE, decisionsFromForm, isFamilyMember, resetDemo, saveServings, saveUpdate, ulid } from "./services";
import { cookiesSecure } from "./server/config";
import { openSession } from "./server/session";

/** The picker's buttons. The name comes from a form, so it is checked against the list. */
export async function selectMember(formData: FormData): Promise<void> {
  const member = formData.get("member");
  if (!isFamilyMember(member)) redirect("/");
  (await cookies()).set({ name: MEMBER_COOKIE, value: member, httpOnly: true, sameSite: "lax", secure: cookiesSecure(), path: "/", maxAge: 86400 });
  redirect("/");
}

/** "Switch": forget who was picked, so the picker shows again. */
export async function switchMember(): Promise<void> {
  (await cookies()).delete(MEMBER_COOKIE);
  redirect("/");
}

/** "Save this size as a new version". Called from the servings control. */
export async function saveServingsAction(_state: SaveServingsState, formData: FormData): Promise<SaveServingsState> {
  const session = await openSession();
  if (!session.member) return { error: "Pick a family member first." };
  const field = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
  };
  const saved = await saveServings(
    { recipes: session.recipes, newId: () => ulid(), now: () => new Date().toISOString() },
    { sandbox: session.sandbox, user: session.member, recipeId: field("recipeId"), expectedHeadId: field("expectedHeadId"), servings: field("servings") },
  );
  if (!saved.ok) return { error: saved.error.message };
  redirect(`/recipes/${saved.value.recipeId}`);
}

/** "Save the update": take in the parent's changes, with a choice for each clash. */
export async function saveUpdateAction(_state: SaveUpdateState, formData: FormData): Promise<SaveUpdateState> {
  const session = await openSession();
  if (!session.member) return { error: "Pick a family member first." };
  const field = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
  };
  const saved = await saveUpdate(
    { recipes: session.recipes, newId: () => ulid(), now: () => new Date().toISOString() },
    {
      sandbox: session.sandbox,
      user: session.member,
      recipeId: field("recipeId"),
      expectedMineHead: field("expectedMineHead"),
      expectedParentHead: field("expectedParentHead"),
      decisions: decisionsFromForm(formData.entries()),
    },
  );
  if (!saved.ok) return { error: saved.error.message };
  redirect(`/recipes/${saved.value.recipeId}?updated=1`);
}

/** "Got it" on the first-visit panel. */
export async function dismissIntro(): Promise<void> {
  (await cookies()).set({ name: INTRO_COOKIE, value: INTRO_SEEN, httpOnly: true, sameSite: "lax", secure: cookiesSecure(), path: "/", maxAge: INTRO_MAX_AGE_SECONDS });
  redirect("/");
}

/** Throw away this visitor's changes and start the demo again. Only when they ticked "yes". */
export async function resetDemoAction(formData: FormData): Promise<void> {
  if (formData.get("confirm") !== "yes") redirect("/how-it-works?reset=unconfirmed");
  const session = await openSession();
  const reset = await resetDemo({ recipes: session.recipes }, session.sandbox);
  redirect(reset.ok ? "/?reset=1" : "/how-it-works?reset=failed");
}
