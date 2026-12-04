import { describe, expect, it } from "vitest";
import { FAMILY_MEMBERS, MEMBER_COOKIE, isFamilyMember, readMemberCookie, serializeMemberCookie } from "../../src/app/services";

describe("family members", () => {
  it("are the people in the demo's history", () => {
    expect([...FAMILY_MEMBERS]).toEqual(["Nonna", "Zia Rosa", "Maria", "Sofia", "Luca"]);
  });

  it("accepts only names on the list, exactly", () => {
    for (const name of FAMILY_MEMBERS) expect(isFamilyMember(name)).toBe(true);
    for (const bad of ["", "maria", "MARIA", " Maria", "Maria ", "Admin", "Maria; Path=/", 5, null, undefined, {}, ["Maria"]]) {
      expect(isFamilyMember(bad), String(bad)).toBe(false);
    }
  });
});

describe("member cookie", () => {
  it("lasts a day and is kept from scripts and other sites", () => {
    expect(serializeMemberCookie("Maria", { secure: true })).toBe("sauce_member=Maria; Max-Age=86400; Path=/; HttpOnly; SameSite=Lax; Secure");
    expect(serializeMemberCookie("Maria", { secure: false })).not.toContain("Secure");
  });

  it("writes a name with a space so it survives the trip, and reads it back", () => {
    const set = serializeMemberCookie("Zia Rosa", { secure: false });
    expect(set).toContain("sauce_member=Zia%20Rosa;");
    expect(readMemberCookie("sauce_member=Zia%20Rosa")).toBe("Zia Rosa");
  });

  it("round-trips every member", () => {
    for (const m of FAMILY_MEMBERS) {
      const value = serializeMemberCookie(m, { secure: false }).split(";")[0]!;
      expect(readMemberCookie(`theme=dark; ${value}; other=1`)).toBe(m);
    }
  });

  it("treats anything unusable as no one picked yet", () => {
    for (const header of [null, undefined, "", "other=1", `${MEMBER_COOKIE}=`, `${MEMBER_COOKIE}=Admin`, `${MEMBER_COOKIE}=maria`, `${MEMBER_COOKIE}=%E0%A4%A`, `x${MEMBER_COOKIE}=Maria`]) {
      expect(readMemberCookie(header), String(header)).toBeNull();
    }
  });

  it("treats two cookies with the same name as no choice, so one cannot override the other", () => {
    expect(readMemberCookie("sauce_member=Maria; sauce_member=Luca")).toBeNull();
  });
});
