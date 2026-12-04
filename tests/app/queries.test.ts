import { describe, expect, it } from "vitest";
import { listRecipeCards, loadRecipePage } from "../../src/app/services";
import { InMemoryRecipeStore, seedSandbox } from "../../src/store";

const SB = "sandbox-aaaaaaaaaaaaaaaa";
const seeded = async () => {
  const store = new InMemoryRecipeStore();
  const r = await seedSandbox(store, SB);
  if (!r.ok) throw new Error(r.error.message);
  return store;
};

describe("listRecipeCards", () => {
  it("lists the original first, then its variants, indented one level", async () => {
    const cards = await listRecipeCards(await seeded(), SB);
    expect(cards.map((c) => [c.id, c.depth, c.variantOf?.name ?? null])).toEqual([
      ["r_lasagna", 0, null],
      ["r_healthy", 1, "Grandma's lasagna"],
      ["r_kids", 1, "Grandma's lasagna"],
      ["r_vegan", 1, "Grandma's lasagna"],
    ]);
  });

  it("says who made each recipe and how many versions it has", async () => {
    const cards = await listRecipeCards(await seeded(), SB);
    expect(cards.map((c) => [c.name, c.madeBy, c.versions])).toEqual([
      ["Grandma's lasagna", "Nonna", 4],
      ["Lighter lasagna", "Maria", 1],
      ["Lasagna for the kids", "Sofia", 1],
      ["Vegan lasagna", "Luca", 1],
    ]);
  });

  it("is empty for a visitor with nothing", async () => {
    expect(await listRecipeCards(new InMemoryRecipeStore(), SB)).toEqual([]);
  });

  it("still lists a recipe whose parent is missing, as an original", async () => {
    const store = await seeded();
    const first = (await store.getVersion(SB, "r_healthy", "v_healthy_1"))!;
    const other = "sandbox-bbbbbbbbbbbbbbbb";
    // Same recipe in a sandbox that does not have its parent.
    const made = await store.createRecipe(other, { id: "r_lonely", name: "Lonely", parentRecipeId: null, parentVersionId: null, createdBy: "Nonna", createdAt: "2020-01-01T00:00:00Z" }, { ...first, id: "lonely_1", recipeId: "r_lonely", parents: [] });
    expect(made.ok).toBe(true);
    expect((await listRecipeCards(store, other)).map((c) => [c.id, c.depth])).toEqual([["r_lonely", 0]]);
  });
});

describe("loadRecipePage", () => {
  it("gives the head, the versions oldest first, the parent and the variants", async () => {
    const page = (await loadRecipePage(await seeded(), SB, "r_lasagna"))!;
    expect(page.recipe.name).toBe("Grandma's lasagna");
    expect(page.head.id).toBe("v_lasagna_4");
    expect(page.versions.map((v) => v.id)).toEqual(["v_lasagna_1", "v_lasagna_2", "v_lasagna_3", "v_lasagna_4"]);
    expect(page.parent).toBeNull();
    expect(page.variants.map((r) => r.id)).toEqual(["r_healthy", "r_kids", "r_vegan"]);
  });

  it("names a variant's parent", async () => {
    const page = (await loadRecipePage(await seeded(), SB, "r_healthy"))!;
    expect(page.parent?.id).toBe("r_lasagna");
    expect(page.variants).toEqual([]);
  });

  it("is null for a recipe that is not there, or is in another visitor's sandbox", async () => {
    const store = await seeded();
    expect(await loadRecipePage(store, SB, "nope")).toBeNull();
    expect(await loadRecipePage(store, "sandbox-bbbbbbbbbbbbbbbb", "r_lasagna")).toBeNull();
  });
});
