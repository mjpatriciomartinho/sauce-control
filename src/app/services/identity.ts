import { SEED_FAMILY } from "../../store";
import { readSingleCookie, serializeCookie } from "./cookies";

/**
 * "Who is cooking?" (web-ui R1). A visitor picks one of the family members. The choice is only a name on the versions
 * they save: no password, nothing to protect. It lives in its own cookie, apart from the sandbox cookie.
 */

export const MEMBER_COOKIE = "sauce_member";

export type FamilyMember = (typeof SEED_FAMILY)[number];
export const FAMILY_MEMBERS: readonly FamilyMember[] = SEED_FAMILY;

/** True only for a name on the list. The cookie and the form are both untrusted, so everything goes through this. */
export const isFamilyMember = (value: unknown): value is FamilyMember => typeof value === "string" && (FAMILY_MEMBERS as readonly string[]).includes(value);

/** The member in a `Cookie` header, or null when there is none, it is not on the list, or two cookies disagree. */
export function readMemberCookie(header: string | null | undefined): FamilyMember | null {
  const value = readSingleCookie(header, MEMBER_COOKIE);
  if (value === null) return null;
  const name = safeDecode(value);
  return isFamilyMember(name) ? name : null;
}

/** The `Set-Cookie` value. Names have a space in them ("Zia Rosa"), so the value is percent-encoded. */
export function serializeMemberCookie(member: FamilyMember, options: { secure: boolean }): string {
  return serializeCookie(MEMBER_COOKIE, encodeURIComponent(member), { maxAgeSeconds: 86400, secure: options.secure });
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}
