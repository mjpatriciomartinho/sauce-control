import { describe, expect, it } from "vitest";
import { saveServings } from "../../src/app/services";
import { InMemoryRecipeStore, seedSandbox } from "../../src/store";

const SB = "sandbox-aaaaaaaaaaaaaaaa";

async function setup() {
  const recipes = new InMemoryRecipeStore();
  const seeded = await seedSandbox(recipes, SB);
  if (!seeded.ok) throw new Error(seeded.error.message);
  let n = 0;
  const deps = { recipes, newId: () => `saved_${++n}`, now: () => `2025-01-0${Math.min(9, n + 1)}T10:00:00Z` };
  const save = (over: Partial<{ sandbox: string; user: string; recipeId: unknown; expectedHeadId: unknown; servings: unknown }> = {}) =>
    saveServings(deps, { sandbox: SB, user: "Maria", recipeId: "r_lasagna", expectedHeadId: "v_lasagna_4", servings: "12", ...over });
  return { recipes, save };
}

describe("saveServings", () => {
  it("saves the newest version again at the new size, every quantity rescaled exactly (R2.3)", async () => {
    const { recipes, save } = await setup();
    const r = await save({ servings: "12" });
    expect(r).toEqual({ ok: true, value: { recipeId: "r_lasagna", versionId: "saved_1", createdRecipe: false } });

    expect(await recipes.getHead(SB, "r_lasagna")).toBe("saved_1");
    const v = (await recipes.getVersion(SB, "r_lasagna", "saved_1"))!;
    expect(v).toMatchObject({ parents: ["v_lasagna_4"], author: "Maria", ops: [{ type: "set_servings", servings: 12 }] });
    expect(v.snapshot.servings).toBe(12);
    expect(v.snapshot.ingredients.find((i) => i.id === "ing_beef")?.qty).toEqual({ n: 1000, d: 1 });
    expect(v.snapshot.ingredients.find((i) => i.id === "ing_flour")?.qty).toEqual({ n: 1, d: 1 });
    expect(v.snapshot.steps).toEqual((await recipes.getVersion(SB, "r_lasagna", "v_lasagna_4"))!.snapshot.steps);
  });

  it("going up a size and back down gives exactly the original quantities", async () => {
    const { recipes, save } = await setup();
    const original = (await recipes.getVersion(SB, "r_lasagna", "v_lasagna_4"))!.snapshot;
    expect((await save({ servings: "7" })).ok).toBe(true);
    expect((await save({ servings: "6", expectedHeadId: "saved_1" })).ok).toBe(true);
    expect((await recipes.getVersion(SB, "r_lasagna", "saved_2"))!.snapshot).toEqual(original);
  });

  it("refuses when the recipe has changed since the page was loaded, and saves nothing", async () => {
    const { recipes, save } = await setup();
    expect(await save({ expectedHeadId: "v_lasagna_3" })).toMatchObject({ ok: false, error: { code: "stale_version" } });
    expect(await recipes.getHead(SB, "r_lasagna")).toBe("v_lasagna_4");
  });

  it("lets only one of two saves made from the same page through", async () => {
    const { recipes, save } = await setup();
    const [a, b] = await Promise.all([save({ servings: "8" }), save({ servings: "10" })]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(await recipes.listVersions(SB, "r_lasagna")).toHaveLength(5);
  });

  it("says so when the recipe already has that size", async () => {
    const { save } = await setup();
    expect(await save({ servings: "6" })).toMatchObject({ ok: false, error: { code: "no_changes", message: "The recipe already serves 6." } });
  });

  it.each([["", "empty"], ["0", "zero"], ["-1", "negative"], ["2.5", "a fraction"], ["1e2", "an exponent"], ["abc", "text"], ["1001", "over the limit"], [" 12", "a space"], [null, "missing"], [12.5, "a fractional number"]])(
    "refuses %j (%s) as servings",
    async (servings, what) => {
      const { save } = await setup();
      expect(await save({ servings }), what).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    },
  );

  it("accepts a number as well as text", async () => {
    const { save } = await setup();
    expect((await save({ servings: 9 })).ok).toBe(true);
  });

  it("refuses an unknown recipe, malformed ids, a bad session and no user", async () => {
    const { save } = await setup();
    expect(await save({ recipeId: "nope" })).toMatchObject({ ok: false, error: { code: "version_not_found" } });
    expect(await save({ recipeId: "has space" })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await save({ expectedHeadId: "" })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await save({ sandbox: "short" })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await save({ user: "  " })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("works for a variant too", async () => {
    const { recipes, save } = await setup();
    expect((await save({ recipeId: "r_healthy", expectedHeadId: "v_healthy_1", servings: "3" })).ok).toBe(true);
    const head = (await recipes.getVersion(SB, "r_healthy", (await recipes.getHead(SB, "r_healthy"))!))!;
    expect(head.snapshot.ingredients.find((i) => i.id === "ing_onion")?.qty).toEqual({ n: 67, d: 200 });
  });
});
