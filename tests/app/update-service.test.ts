import { describe, expect, it } from "vitest";
import { decisionsFromForm, listRecipeCards, loadUpdate, saveUpdate, type UpdateView } from "../../src/app/services";
import { InMemoryRecipeStore, seedSandbox } from "../../src/store";

const SB = "sandbox-aaaaaaaaaaaaaaaa";

async function setup() {
  const recipes = new InMemoryRecipeStore();
  const seeded = await seedSandbox(recipes, SB);
  if (!seeded.ok) throw new Error(seeded.error.message);
  let n = 0;
  const deps = { recipes, newId: () => `upd_${++n}`, now: () => `2025-02-0${Math.min(9, n + 1)}T10:00:00Z` };
  const save = (over: Partial<{ sandbox: string; user: string; recipeId: unknown; expectedMineHead: unknown; expectedParentHead: unknown; decisions: unknown }> = {}) =>
    saveUpdate(deps, { sandbox: SB, user: "Maria", recipeId: "r_healthy", expectedMineHead: "v_healthy_1", expectedParentHead: "v_lasagna_4", decisions: { "ing_flour:amount": "take_parents" }, ...over });
  return { recipes, save };
}
const view = async (recipes: InMemoryRecipeStore, id: string): Promise<UpdateView> => {
  const v = await loadUpdate(recipes, SB, id);
  if (!v) throw new Error("no update view");
  return v;
};

describe("loadUpdate (R5.1, R5.2)", () => {
  it("Lighter lasagna: salt and a resting step come in by themselves, and the flour is a clash", async () => {
    const { recipes } = await setup();
    const v = await view(recipes, "r_healthy");
    expect(v).toMatchObject({
      recipeName: "Lighter lasagna",
      parent: { recipeId: "r_lasagna", name: "Grandma's lasagna", headId: "v_lasagna_4" },
      mineHeadId: "v_healthy_1",
      pendingVersions: 1,
      upToDate: false,
    });
    expect(v.automatic).toEqual(["Change salt from 1 tsp to 2 tsp", 'Add step 6: "Rest for 10 minutes before serving."']);
    expect(v.clashes.map((c) => [c.id, c.mine, c.theirs, c.description])).toEqual([["ing_flour:amount", "¼ cup", "½ cup", "flour: you use ¼ cup, the parent uses ½ cup."]]);
  });

  it("Kids: flour comes in, the salt clashes", async () => {
    const { recipes } = await setup();
    const v = await view(recipes, "r_kids");
    expect(v.automatic).toEqual(["Change flour from ⅓ cup to ½ cup", 'Add step 6: "Rest for 10 minutes before serving."']);
    expect(v.clashes.map((c) => c.id)).toEqual(["ing_salt:amount"]);
  });

  it("Vegan: everything comes in, nothing clashes", async () => {
    const { recipes } = await setup();
    const v = await view(recipes, "r_vegan");
    expect(v.clashes).toEqual([]);
    expect(v.automatic).toEqual(["Change flour from ⅓ cup to ½ cup", "Change salt from 1 tsp to 2 tsp", 'Add step 6: "Rest for 10 minutes before serving."']);
  });

  it("is nothing for an original recipe or a recipe that is not there", async () => {
    const { recipes } = await setup();
    expect(await loadUpdate(recipes, SB, "r_lasagna")).toBeNull();
    expect(await loadUpdate(recipes, SB, "nope")).toBeNull();
  });
});

describe("saveUpdate (R5.4, R5.5)", () => {
  it("saves a version with both parents and the chosen side of each clash, then nothing is pending", async () => {
    const { recipes, save } = await setup();
    expect(await save()).toEqual({ ok: true, value: { recipeId: "r_healthy", versionId: "upd_1", createdRecipe: false } });
    const v = (await recipes.getVersion(SB, "r_healthy", "upd_1"))!;
    expect(v.parents).toEqual(["v_healthy_1", "v_lasagna_4"]);
    expect(v.author).toBe("Maria");
    expect(v.snapshot.ingredients.find((i) => i.id === "ing_flour")?.qty).toEqual({ n: 1, d: 2 }); // took the parent's
    expect(v.snapshot.ingredients.find((i) => i.id === "ing_salt")?.qty).toEqual({ n: 2, d: 1 }); // came in by itself
    expect(v.snapshot.ingredients.some((i) => i.id === "ing_oil")).toBe(true); // Maria's swap stays
    expect((await view(recipes, "r_healthy")).upToDate).toBe(true);
  });

  it("keeps the variant's value when asked to", async () => {
    const { recipes, save } = await setup();
    expect((await save({ decisions: { "ing_flour:amount": "keep_mine" } })).ok).toBe(true);
    const v = (await recipes.getVersion(SB, "r_healthy", "upd_1"))!;
    expect(v.snapshot.ingredients.find((i) => i.id === "ing_flour")?.qty).toEqual({ n: 1, d: 4 });
  });

  it("saves an update with no clash and no choices", async () => {
    const { save } = await setup();
    expect((await save({ recipeId: "r_vegan", expectedMineHead: "v_vegan_1", decisions: {} })).ok).toBe(true);
  });

  it("refuses while a clash has no choice, and saves nothing", async () => {
    const { recipes, save } = await setup();
    expect(await save({ decisions: {} })).toMatchObject({ ok: false, error: { code: "invalid_input", message: "Every clash needs a choice: keep yours or take the parent's." } });
    expect(await recipes.getHead(SB, "r_healthy")).toBe("v_healthy_1");
  });

  it("refuses choices that are not keep mine or take parent's", async () => {
    const { save } = await setup();
    for (const decisions of [{ "ing_flour:amount": "both" }, { "ing_flour:amount": 1 }, "keep_mine", null]) {
      expect(await save({ decisions }), JSON.stringify(decisions)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
  });

  it("refuses when either recipe changed since the page was shown, so a choice never lands on a different merge", async () => {
    const { recipes, save } = await setup();
    expect(await save({ expectedMineHead: "v_lasagna_1" })).toMatchObject({ ok: false, error: { code: "stale_version" } });
    expect(await save({ expectedParentHead: "v_lasagna_3" })).toMatchObject({ ok: false, error: { code: "stale_version" } });
    // A choice for a clash that does not exist (the recipes moved on) counts as changed too.
    expect(await save({ decisions: { "ing_flour:amount": "keep_mine", "ing_salt:amount": "keep_mine" } })).toMatchObject({ ok: false, error: { code: "stale_version" } });
    expect(await recipes.getHead(SB, "r_healthy")).toBe("v_healthy_1");
  });

  it("lets only one of two saves of the same update through", async () => {
    const { recipes, save } = await setup();
    const results = await Promise.all([save(), save({ decisions: { "ing_flour:amount": "keep_mine" } })]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await recipes.listVersions(SB, "r_healthy")).toHaveLength(2);
  });

  it("says so when there is nothing left to take in", async () => {
    const { save } = await setup();
    expect((await save()).ok).toBe(true);
    expect(await save({ expectedMineHead: "upd_1" })).toMatchObject({ ok: false, error: { code: "no_changes", message: "This recipe already has everything from Grandma's lasagna." } });
  });

  it("refuses an original recipe, an unknown one, malformed ids, a bad session and no user", async () => {
    const { save } = await setup();
    expect(await save({ recipeId: "r_lasagna", expectedMineHead: "v_lasagna_4" })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await save({ recipeId: "nope" })).toMatchObject({ ok: false, error: { code: "version_not_found" } });
    expect(await save({ expectedParentHead: "a b" })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await save({ sandbox: "short" })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await save({ user: "" })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});

describe("decisionsFromForm", () => {
  it("picks the clash choices out of a form and nothing else", () => {
    const form = [["recipeId", "r"], ["clash:ing_flour:amount", "take_parents"], ["clash:steps:order", "keep_mine"], ["$ACTION_1:0", "{}"], ["clash", "x"]] as [string, unknown][];
    expect(decisionsFromForm(form)).toEqual({ "ing_flour:amount": "take_parents", "steps:order": "keep_mine" });
  });

  it("ignores absurdly long names", () => {
    expect(decisionsFromForm([[`clash:${"x".repeat(300)}`, "keep_mine"]])).toEqual({});
  });
});

describe("update available on the recipe list", () => {
  it("marks the three variants, not the original, and clears once updated", async () => {
    const { recipes, save } = await setup();
    const flags = async () => Object.fromEntries((await listRecipeCards(recipes, SB)).map((c) => [c.id, c.updateAvailable]));
    expect(await flags()).toEqual({ r_lasagna: false, r_healthy: true, r_kids: true, r_vegan: true });
    expect((await save()).ok).toBe(true);
    expect(await flags()).toEqual({ r_lasagna: false, r_healthy: false, r_kids: true, r_vegan: true });
  });
});
