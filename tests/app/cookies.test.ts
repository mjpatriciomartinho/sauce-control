import { describe, expect, it } from "vitest";
import { INTRO_COOKIE, hasSeenIntro, readSingleCookie, serializeCookie } from "../../src/app/services";

describe("readSingleCookie", () => {
  it("finds one cookie among others", () => {
    expect(readSingleCookie("a=1; b=two; c=3", "b")).toBe("two");
    expect(readSingleCookie("b=two", "b")).toBe("two");
    expect(readSingleCookie("b=", "b")).toBe("");
  });

  it("is null when it is missing, has a longer name, or appears twice", () => {
    for (const header of [null, undefined, "", "a=1", "bb=2", "xb=2", "b=1; b=2", "b=1; b=1"]) expect(readSingleCookie(header, "b"), String(header)).toBeNull();
  });
});

describe("serializeCookie", () => {
  it("always uses HttpOnly, SameSite=Lax and the whole site, and Secure when asked", () => {
    expect(serializeCookie("n", "v", { maxAgeSeconds: 60, secure: true })).toBe("n=v; Max-Age=60; Path=/; HttpOnly; SameSite=Lax; Secure");
    expect(serializeCookie("n", "v", { maxAgeSeconds: 60, secure: false })).toBe("n=v; Max-Age=60; Path=/; HttpOnly; SameSite=Lax");
  });
});

describe("hasSeenIntro", () => {
  it("is true only for the exact value the app sets", () => {
    expect(hasSeenIntro(`${INTRO_COOKIE}=seen`)).toBe(true);
    for (const header of [null, "", `${INTRO_COOKIE}=yes`, `${INTRO_COOKIE}=`, `${INTRO_COOKIE}=seen; ${INTRO_COOKIE}=seen`, "other=seen"]) {
      expect(hasSeenIntro(header), String(header)).toBe(false);
    }
  });
});
