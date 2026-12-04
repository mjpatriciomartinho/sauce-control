import { describe, expect, it } from "vitest";
import {
  SANDBOX_COOKIE,
  SANDBOX_MAX_AGE_SECONDS,
  createSandboxId,
  ensureSandbox,
  readSandboxCookie,
  resetDemo,
  serializeSandboxCookie,
  withSandboxCookie,
} from "../../src/app/services";
import { InMemoryRecipeStore, isSeeded, isValidSandboxId } from "../../src/store";
import type { Version } from "../../src/engine";

const unwrap = <T, E>(r: { ok: true; value: T } | { ok: false; error: E }): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};
const counter = (start = 0) => (n: number) => Uint8Array.from({ length: n }, (_, i) => (start + i * 7) % 256);
const cookieFor = (id: string) => `${SANDBOX_COOKIE}=${id}`;

describe("createSandboxId", () => {
  it("is 128 random bits in 22 URL-safe characters that the store accepts", () => {
    const id = createSandboxId();
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(isValidSandboxId(id)).toBe(true);
  });

  it("is different each time with the real random source", () => {
    const ids = new Set(Array.from({ length: 200 }, () => createSandboxId()));
    expect(ids.size).toBe(200);
  });

  it("depends only on the bytes it is given", () => {
    expect(createSandboxId(counter())).toBe(createSandboxId(counter()));
    expect(createSandboxId(counter())).not.toBe(createSandboxId(counter(1)));
    expect(createSandboxId(() => new Uint8Array(16).fill(255))).toBe("_____________________w");
    expect(createSandboxId(() => new Uint8Array(16).fill(251))).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});

describe("cookie", () => {
  const id = "AbCdEfGhIjKlMnOpQrStUv";

  it("lasts 24 hours and is kept from scripts and other sites", () => {
    expect(serializeSandboxCookie(id, { secure: true })).toBe(`sauce_sandbox=${id}; Max-Age=86400; Path=/; HttpOnly; SameSite=Lax; Secure`);
    expect(SANDBOX_MAX_AGE_SECONDS).toBe(86400);
  });

  it("leaves out Secure for plain http on a developer machine", () => {
    expect(serializeSandboxCookie(id, { secure: false })).not.toContain("Secure");
    expect(serializeSandboxCookie(id, { secure: false })).toContain("HttpOnly");
  });

  it("reads the id out of a header with other cookies", () => {
    expect(readSandboxCookie(`theme=dark; ${cookieFor(id)}; member=Maria`)).toBe(id);
    expect(readSandboxCookie(cookieFor(id))).toBe(id);
  });

  it("treats anything unusable as no cookie", () => {
    for (const header of [null, undefined, "", "theme=dark", "sauce_sandbox=", "sauce_sandbox=short", "sauce_sandbox=../../etc/passwd-0000", `sauce_sandbox=${id}#x`, `sauce_sandbox=${id} x`, `x_sauce_sandbox=${id}`]) {
      expect(readSandboxCookie(header), String(header)).toBeNull();
    }
  });

  it("treats two cookies with the same name as no cookie, so one cannot override the other", () => {
    expect(readSandboxCookie(`${cookieFor(id)}; ${cookieFor("ZyXwVuTsRqPoNmLkJiHgFe")}`)).toBeNull();
  });
});

describe("ensureSandbox", () => {
  it("gives a first-time visitor a new sandbox with the demo in it (R3.1)", async () => {
    const recipes = new InMemoryRecipeStore();
    const session = unwrap(await ensureSandbox({ recipes, secure: true, random: counter() }, undefined));
    expect(session.isNew).toBe(true);
    expect(isValidSandboxId(session.sandbox)).toBe(true);
    expect(session.setCookie).toBe(serializeSandboxCookie(session.sandbox, { secure: true }));
    expect((await recipes.listRecipes(session.sandbox)).map((r) => r.id)).toEqual(["r_lasagna", "r_healthy", "r_kids", "r_vegan"]);
  });

  it("knows a returning visitor, and renews their cookie", async () => {
    const recipes = new InMemoryRecipeStore();
    const first = unwrap(await ensureSandbox({ recipes, secure: true }, undefined));
    const again = unwrap(await ensureSandbox({ recipes, secure: true }, cookieFor(first.sandbox)));
    expect(again).toMatchObject({ sandbox: first.sandbox, isNew: false });
    expect(again.setCookie).toContain("Max-Age=86400");
  });

  it("gives a new sandbox when the cookie is not usable", async () => {
    const recipes = new InMemoryRecipeStore();
    const session = unwrap(await ensureSandbox({ recipes, secure: true }, "sauce_sandbox=nonsense"));
    expect(session.isNew).toBe(true);
    expect(session.sandbox).not.toBe("nonsense");
  });

  it("puts the demo back, under the same id, when the old data has expired", async () => {
    const recipes = new InMemoryRecipeStore();
    const first = unwrap(await ensureSandbox({ recipes, secure: true }, undefined));
    await recipes.resetSandbox(first.sandbox); // what the database's expiry does
    const back = unwrap(await ensureSandbox({ recipes, secure: true }, cookieFor(first.sandbox)));
    expect(back).toMatchObject({ sandbox: first.sandbox, isNew: false });
    expect(await isSeeded(recipes, first.sandbox)).toBe(true);
  });

  it("copes with a browser sending several requests at once on the first visit", async () => {
    const recipes = new InMemoryRecipeStore();
    const id = createSandboxId();
    const sessions = await Promise.all(Array.from({ length: 6 }, () => ensureSandbox({ recipes, secure: true }, cookieFor(id))));
    for (const s of sessions) expect(unwrap(s).sandbox).toBe(id);
    expect(await recipes.listRecipes(id)).toHaveLength(4);
    expect(await recipes.listVersions(id, "r_lasagna")).toHaveLength(4);
  });

  it("keeps one visitor's edits away from everyone else's (R3.2)", async () => {
    const recipes = new InMemoryRecipeStore();
    const a = unwrap(await ensureSandbox({ recipes, secure: true }, undefined));
    const b = unwrap(await ensureSandbox({ recipes, secure: true }, undefined));
    expect(a.sandbox).not.toBe(b.sandbox);
    const head = (await recipes.getVersion(a.sandbox, "r_lasagna", "v_lasagna_4"))!;
    const edited: Version = { ...head, id: "mine_1", parents: [head.id], createdAt: "2025-01-01T00:00:00Z", snapshot: { ...head.snapshot, title: "Edited" }, ops: [{ type: "set_title", title: "Edited" }] };
    unwrap(await recipes.saveVersion(a.sandbox, edited, head.id));
    expect(await recipes.getHead(a.sandbox, "r_lasagna")).toBe("mine_1");
    expect(await recipes.getHead(b.sandbox, "r_lasagna")).toBe("v_lasagna_4");
  });

  it("reports a failure, in plain words, if the store cannot take the demo", async () => {
    const broken = new InMemoryRecipeStore();
    broken.createRecipe = async () => ({ ok: false, error: { code: "limit_reached", message: "full" } });
    const r = await ensureSandbox({ recipes: broken, secure: true }, undefined);
    expect(r).toMatchObject({ ok: false, error: { code: "internal" } });
  });
});

describe("resetDemo (the reset button)", () => {
  it("removes the visitor's changes and what they made, and leaves other visitors alone", async () => {
    const recipes = new InMemoryRecipeStore();
    const a = unwrap(await ensureSandbox({ recipes, secure: true }, undefined));
    const b = unwrap(await ensureSandbox({ recipes, secure: true }, undefined));
    const head = (await recipes.getVersion(a.sandbox, "r_lasagna", "v_lasagna_4"))!;
    unwrap(await recipes.saveVersion(a.sandbox, { ...head, id: "mine_1", parents: [head.id], createdAt: "2025-01-01T00:00:00Z" }, head.id));
    unwrap(await recipes.createRecipe(a.sandbox, { id: "r_mine", name: "Mine", parentRecipeId: null, parentVersionId: null, createdBy: "Maria", createdAt: "2025-01-01T00:00:00Z" }, { ...head, id: "mine_first", recipeId: "r_mine", parents: [] }));
    unwrap(await recipes.saveVersion(b.sandbox, { ...head, id: "theirs_1", parents: [head.id], createdAt: "2025-01-01T00:00:00Z" }, head.id));

    unwrap(await resetDemo({ recipes }, a.sandbox));

    expect(await recipes.getHead(a.sandbox, "r_lasagna")).toBe("v_lasagna_4");
    expect(await recipes.getRecipe(a.sandbox, "r_mine")).toBeNull();
    expect((await recipes.listRecipes(a.sandbox)).map((r) => r.id)).toEqual(["r_lasagna", "r_healthy", "r_kids", "r_vegan"]);
    expect(await recipes.getHead(b.sandbox, "r_lasagna")).toBe("theirs_1");
  });
});

describe("withSandboxCookie (what the middleware passes on)", () => {
  const id = "AbCdEfGhIjKlMnOpQrStUv";

  it("adds the sandbox cookie to a request that had none, keeping the others", () => {
    expect(withSandboxCookie("theme=dark; sauce_member=Maria", id)).toBe(`sauce_sandbox=${id}; theme=dark; sauce_member=Maria`);
    expect(withSandboxCookie(null, id)).toBe(`sauce_sandbox=${id}`);
    expect(withSandboxCookie("", id)).toBe(`sauce_sandbox=${id}`);
  });

  it("replaces a bad or doubled sandbox cookie, so the page reads exactly one", () => {
    const passed = withSandboxCookie("sauce_sandbox=bad; theme=dark; sauce_sandbox=also-bad", id);
    expect(passed).toBe(`sauce_sandbox=${id}; theme=dark`);
    expect(readSandboxCookie(passed)).toBe(id);
  });

  it("always reads back as the id it was given", () => {
    for (const header of [null, "a=1", "sauce_sandbox=x", `sauce_sandbox=${id}; sauce_sandbox=ZyXwVuTsRqPoNmLkJiHgFe`]) {
      expect(readSandboxCookie(withSandboxCookie(header, id))).toBe(id);
    }
  });
});
