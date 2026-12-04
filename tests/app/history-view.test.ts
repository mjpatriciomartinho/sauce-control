import { describe, expect, it } from "vitest";
import { blameNotes, highlightsFor, highlightsFromOps, loadFamilyHistory, saveServings, summarize, versionSummaries, type FamilyHistory } from "../../src/app/services";
import { applyOps, buildGraph, finishUpdate } from "../../src/engine";
import { InMemoryRecipeStore, seedSandbox } from "../../src/store";

const SB = "sandbox-aaaaaaaaaaaaaaaa";

async function seeded() {
  const store = new InMemoryRecipeStore();
  const r = await seedSandbox(store, SB);
  if (!r.ok) throw new Error(r.error.message);
  return store;
}
const history = async (store: InMemoryRecipeStore, recipeId: string): Promise<FamilyHistory> => {
  const h = await loadFamilyHistory(store, SB, recipeId);
  if (!h) throw new Error("no history");
  return h;
};

describe("loadFamilyHistory", () => {
  it("loads the recipe and the recipes it descends from, not its siblings", async () => {
    const h = await history(await seeded(), "r_healthy");
    expect([...h.recipes.keys()].sort()).toEqual(["r_healthy", "r_lasagna"]);
    expect([...h.graph.keys()].sort()).toEqual(["v_healthy_1", "v_lasagna_1", "v_lasagna_2", "v_lasagna_3", "v_lasagna_4"]);
  });

  it("numbers each version within its own recipe", async () => {
    const h = await history(await seeded(), "r_healthy");
    expect(["v_lasagna_1", "v_lasagna_4", "v_healthy_1"].map((id) => h.numbers.get(id))).toEqual([1, 4, 1]);
  });

  it("is null for a recipe that is not there", async () => {
    expect(await loadFamilyHistory(await seeded(), SB, "nope")).toBeNull();
  });

  it("falls back to every recipe when a version points outside the line of ancestors", async () => {
    const store = await seeded();
    // A kids version that took something from the vegan sibling: not an ancestor of the kids recipe.
    const all = [];
    for (const r of await store.listRecipes(SB)) all.push(...(await store.listVersions(SB, r.id)));
    const graph = buildGraph(all);
    if (!graph.ok) throw new Error("bad graph");
    const odd = finishUpdate(graph.value, "v_kids_1", "v_vegan_1", { "recipe:title": "keep_mine" }, { id: "k_odd", author: "Sofia", createdAt: "2025-01-01T00:00:00Z" });
    if (!odd.ok) throw new Error(JSON.stringify(odd.error));
    expect((await store.saveVersion(SB, odd.value, "v_kids_1")).ok).toBe(true);

    const h = await history(store, "r_kids");
    expect(h.graph.has("v_vegan_1")).toBe(true);
    expect(h.recipes.has("r_vegan")).toBe(true);
  });
});

describe("versionSummaries", () => {
  it("lists Grandma's lasagna newest first, with what each version changed in plain English", async () => {
    const summaries = versionSummaries(await history(await seeded(), "r_lasagna"), "r_lasagna");
    expect(summaries.map((s) => [s.number, s.author, s.origin.kind])).toEqual([
      [4, "Nonna", "edit"],
      [3, "Zia Rosa", "edit"],
      [2, "Nonna", "edit"],
      [1, "Nonna", "first"],
    ]);
    expect(summaries[0]!.changes).toEqual([
      "Change flour from ⅓ cup to ½ cup",
      "Change salt from 1 tsp to 2 tsp",
      'Add step 6: "Rest for 10 minutes before serving."',
    ]);
    expect(summaries[1]!.changes).toEqual([
      'Move step 3 ("Melt the butter, whisk in the flour, then the milk, until thick.") to position 2',
      'Add a note to crushed tomatoes: "San Marzano, if you can"',
    ]);
    expect(summaries[3]!.changes).toEqual([]);
  });

  it("says which recipe and version a variant was made from", async () => {
    const [only] = versionSummaries(await history(await seeded(), "r_healthy"), "r_healthy");
    expect(only!.origin).toEqual({ kind: "variant", recipeId: "r_lasagna", recipeName: "Grandma's lasagna", versionNumber: 3 });
    expect(only!.changes[0]).toBe("Swap butter for 3 tbsp olive oil");
    expect(only!.changes).toContain("Change onion from 1 to ⅔");
    expect(only!.changes).toHaveLength(6);
  });

  it("says which parent version an update came from, and what it brought in", async () => {
    const store = await seeded();
    const h = await history(store, "r_healthy");
    const update = finishUpdate(h.graph, "v_healthy_1", "v_lasagna_4", { "ing_flour:amount": "keep_mine" }, { id: "h_upd", author: "Maria", createdAt: "2025-01-01T00:00:00Z" });
    if (!update.ok) throw new Error(JSON.stringify(update.error));
    expect((await store.saveVersion(SB, update.value, "v_healthy_1")).ok).toBe(true);

    const [latest] = versionSummaries(await history(store, "r_healthy"), "r_healthy");
    expect(latest!.origin).toEqual({ kind: "update", recipeId: "r_lasagna", recipeName: "Grandma's lasagna", versionNumber: 4 });
    expect(latest!.changes).toEqual(["Change salt from 1 tsp to 2 tsp", 'Add step 6: "Rest for 10 minutes before serving."']);
  });

  it("describes a saved size as one servings change", async () => {
    const store = await seeded();
    const saved = await saveServings({ recipes: store, newId: () => "big", now: () => "2025-01-01T00:00:00Z" }, { sandbox: SB, user: "Luca", recipeId: "r_lasagna", expectedHeadId: "v_lasagna_4", servings: "12" });
    expect(saved.ok).toBe(true);
    const h = await history(store, "r_lasagna");
    expect(summarize(h, h.graph.get("big")!).changes).toEqual(["Change servings from 6 to 12. All quantities are rescaled to match."]);
    expect(highlightsFor(h, "big")).toEqual({});
  });
});

describe("blameNotes: who added this?", () => {
  it("names the ancestor recipe for anything that came from it, and says when", async () => {
    const notes = blameNotes(await history(await seeded(), "r_healthy"), "v_healthy_1", "r_healthy");
    expect(notes["ing_flour"]).toBe("Nonna added this to Grandma's lasagna on 2 Mar 2019 (version 1 of that recipe).");
    expect(notes["step_preheat"]).toBe("Nonna added this to Grandma's lasagna on 10 Jun 2020 (version 2 of that recipe).");
    expect(notes["ing_spinach"]).toBe("Maria added this on 1 Oct 2023 (version 1).");
    expect(notes["ing_oil"]).toBe("Maria added this on 1 Oct 2023 (version 1).");
  });

  it("covers every ingredient and step", async () => {
    const store = await seeded();
    const h = await history(store, "r_healthy");
    const notes = blameNotes(h, "v_healthy_1", "r_healthy");
    const v = h.graph.get("v_healthy_1")!;
    expect(Object.keys(notes).sort()).toEqual([...v.snapshot.ingredients.map((i) => i.id), ...v.snapshot.steps.map((s) => s.id)].sort());
  });

  it("on the original, says when Nonna added each thing, in her own recipe", async () => {
    const notes = blameNotes(await history(await seeded(), "r_lasagna"), "v_lasagna_4", "r_lasagna");
    expect(notes["step_rest"]).toBe("Nonna added this on 14 Feb 2024 (version 4).");
    expect(notes["ing_nutmeg"]).toBe("Nonna added this on 10 Jun 2020 (version 2).");
  });
});

describe("highlightsFor", () => {
  it("marks what a version changed and added, compared with the one before", async () => {
    const h = await history(await seeded(), "r_lasagna");
    expect(highlightsFor(h, "v_lasagna_4")).toEqual({ ing_flour: "changed", ing_salt: "changed", step_rest: "added" });
    expect(highlightsFor(h, "v_lasagna_3")).toEqual({ step_bechamel: "changed", ing_tomato: "changed" });
    expect(highlightsFor(h, "v_lasagna_1")).toEqual({});
  });

  it("for a variant, compares with the version it was made from", async () => {
    const h = await history(await seeded(), "r_healthy");
    expect(highlightsFor(h, "v_healthy_1")).toEqual({ ing_oil: "added", ing_spinach: "added", ing_flour: "changed", ing_cheese: "changed", ing_onion: "changed" });
  });

  it("marks the step the person moved, not just any step that would explain the new order", async () => {
    // Zia Rosa moved the bechamel up. Swapping two neighbours could also be read as moving the sauce down.
    const h = await history(await seeded(), "r_lasagna");
    expect(highlightsFor(h, "v_lasagna_3")["step_bechamel"]).toBe("changed");
    expect(highlightsFor(h, "v_lasagna_3")["step_sauce"]).toBeUndefined();
  });

  it("keeps an item that was added and then edited in the same version as added", async () => {
    const store = await seeded();
    const head = (await store.getVersion(SB, "r_lasagna", "v_lasagna_4"))!;
    const ops = [
      { type: "add_ingredient" as const, ingredient: { id: "ing_basil", name: "basil", qty: { n: 5, d: 1 }, unit: "g" } },
      { type: "set_quantity" as const, id: "ing_basil", qty: { n: 10, d: 1 } },
    ];
    const snapshot = applyOps(head.snapshot, ops);
    if (!snapshot.ok) throw new Error(snapshot.error.message);
    expect((await store.saveVersion(SB, { ...head, id: "v_basil", parents: [head.id], createdAt: "2025-01-01T00:00:00Z", snapshot: snapshot.value, ops }, head.id)).ok).toBe(true);
    expect(highlightsFor(await history(store, "r_lasagna"), "v_basil")).toEqual({ ing_basil: "added" });
  });

  it("falls back to comparing the recipes when the version recorded no edits", async () => {
    const store = await seeded();
    const head = (await store.getVersion(SB, "r_lasagna", "v_lasagna_4"))!;
    const snapshot = { ...head.snapshot, ingredients: head.snapshot.ingredients.map((i) => (i.id === "ing_salt" ? { ...i, qty: { n: 3, d: 1 } } : i)) };
    expect((await store.saveVersion(SB, { ...head, id: "v_noops", parents: [head.id], createdAt: "2025-01-01T00:00:00Z", snapshot, ops: [] }, head.id)).ok).toBe(true);
    expect(highlightsFor(await history(store, "r_lasagna"), "v_noops")).toEqual({ ing_salt: "changed" });
  });

  it("is empty for an unknown version", async () => {
    expect(highlightsFor(await history(await seeded(), "r_lasagna"), "nope")).toEqual({});
  });
});

describe("highlightsFromOps (before and after)", () => {
  const before = (async () => (await seeded()).getVersion(SB, "r_lasagna", "v_lasagna_4"))();

  it("marks a swap as removed on one side and added on the other", async () => {
    const v = (await before)!;
    const ops = [{ type: "swap_ingredient" as const, removeId: "ing_butter", add: { id: "ing_oil", name: "olive oil", qty: { n: 3, d: 1 }, unit: "tbsp" } }];
    const after = applyOps(v.snapshot, ops);
    if (!after.ok) throw new Error(after.error.message);
    expect(highlightsFromOps(v.snapshot, after.value, ops)).toEqual({ before: { ing_butter: "removed" }, after: { ing_oil: "added" } });
  });

  it("marks a change on both sides, and a removal wins over an earlier change", async () => {
    const v = (await before)!;
    const ops = [
      { type: "set_quantity" as const, id: "ing_salt", qty: { n: 1, d: 1 } },
      { type: "set_quantity" as const, id: "ing_flour", qty: { n: 1, d: 4 } },
      { type: "remove_ingredient" as const, id: "ing_flour" },
    ];
    const after = applyOps(v.snapshot, ops);
    if (!after.ok) throw new Error(after.error.message);
    expect(highlightsFromOps(v.snapshot, after.value, ops)).toEqual({ before: { ing_salt: "changed", ing_flour: "removed" }, after: { ing_salt: "changed" } });
  });

  it("marks nothing for a size or a title change, and nothing that is not there", async () => {
    const v = (await before)!;
    const ops = [
      { type: "set_servings" as const, servings: 12 },
      { type: "set_title" as const, title: "Big" },
      { type: "add_step" as const, step: { id: "tmp", text: "x" }, afterId: null },
      { type: "remove_step" as const, id: "tmp" },
    ];
    const after = applyOps(v.snapshot, ops);
    if (!after.ok) throw new Error(after.error.message);
    expect(highlightsFromOps(v.snapshot, after.value, ops)).toEqual({ before: {}, after: {} });
  });
});
