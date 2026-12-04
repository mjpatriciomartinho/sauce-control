import { describe, expect, it } from "vitest";
import {
  blame,
  blameAll,
  buildGraph,
  canonicalize,
  familyRoot,
  familyTree,
  finishUpdate,
  formatQty,
  opsBetween,
  parseSnapshot,
  parseVersion,
  pendingVersions,
  prepareUpdate,
  previewOps,
  type Version,
  type VersionGraph,
} from "../../src/engine";
import {
  SEED,
  SEED_FAMILY,
  SEED_MARKER,
  SEED_RECIPE_IDS,
  STORE_LIMITS,
  isSeeded,
  seedSandbox,
  type RecipeStore,
} from "../../src/store";

const SB1 = "sandbox-aaaaaaaaaaaaaaaa";
const SB2 = "sandbox-bbbbbbbbbbbbbbbb";

const unwrap = <T, E>(r: { ok: true; value: T } | { ok: false; error: E }): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};

async function load(store: RecipeStore, sandbox: string): Promise<{ graph: VersionGraph; versions: Version[] }> {
  const versions: Version[] = [];
  for (const recipe of await store.listRecipes(sandbox)) versions.push(...(await store.listVersions(sandbox, recipe.id)));
  return { graph: unwrap(buildGraph(versions)), versions };
}

/** What the demo must look like once copied into a sandbox. Run it against every RecipeStore. */
export function describeSeedContract(name: string, create: () => RecipeStore): void {
  const seeded = async (sandbox = SB1) => {
    const store = create();
    unwrap(await seedSandbox(store, sandbox));
    return store;
  };

  describe(`${name}: seed data`, () => {
    it("copies in Grandma's lasagna and its three variants, with the history written by the family (R2.1)", async () => {
      const store = await seeded();
      expect((await store.listRecipes(SB1)).map((r) => [r.id, r.name, r.createdBy])).toEqual([
        ["r_lasagna", "Grandma's lasagna", "Nonna"],
        ["r_healthy", "Lighter lasagna", "Maria"],
        ["r_kids", "Lasagna for the kids", "Sofia"],
        ["r_vegan", "Vegan lasagna", "Luca"],
      ]);
      expect((await store.listVersions(SB1, "r_lasagna")).map((v) => [v.id, v.author])).toEqual([
        ["v_lasagna_1", "Nonna"], ["v_lasagna_2", "Nonna"], ["v_lasagna_3", "Zia Rosa"], ["v_lasagna_4", "Nonna"],
      ]);
      for (const id of ["r_healthy", "r_kids", "r_vegan"]) expect(await store.listVersions(SB1, id)).toHaveLength(1);
      expect(await store.getHead(SB1, "r_lasagna")).toBe("v_lasagna_4");
      expect([...SEED_RECIPE_IDS]).toEqual(["r_lasagna", "r_healthy", "r_kids", "r_vegan"]);
      const people = new Set((await load(store, SB1)).versions.map((v) => v.author));
      for (const person of people) expect(SEED_FAMILY).toContain(person);
    });

    it("says whether seeding finished", async () => {
      const store = create();
      expect(await isSeeded(store, SB1)).toBe(false);
      unwrap(await seedSandbox(store, SB1));
      expect(await isSeeded(store, SB1)).toBe(true);
      expect(SEED_MARKER).toEqual({ recipeId: "r_lasagna", versionId: "v_lasagna_4" });
    });

    it("is the same every time: two visitors get identical data (R2.4)", async () => {
      const store = create();
      unwrap(await seedSandbox(store, SB1));
      unwrap(await seedSandbox(store, SB2));
      const a = await load(store, SB1);
      const b = await load(store, SB2);
      expect(a.versions).toEqual(b.versions);
      expect(await store.listRecipes(SB1)).toEqual(await store.listRecipes(SB2));
    });

    it("is valid: every version and snapshot passes the engine's checks, ids are unique, and time moves forward (R2.5)", async () => {
      const { versions, graph } = await load(await seeded(), SB1);
      expect(graph.size).toBe(versions.length);
      expect(versions).toHaveLength(SEED.length);
      for (const v of versions) {
        expect(parseVersion(v).ok, v.id).toBe(true);
        expect(parseSnapshot(v.snapshot).ok, v.id).toBe(true);
        for (const p of v.parents) expect(Date.parse(graph.get(p)!.createdAt), v.id).toBeLessThan(Date.parse(v.createdAt));
      }
    });

    it("leaves plenty of room under the limits", async () => {
      const store = await seeded();
      const { versions } = await load(store, SB1);
      expect((await store.listRecipes(SB1)).length).toBeLessThanOrEqual(STORE_LIMITS.maxRecipes / 5);
      expect(versions.length).toBeLessThanOrEqual(STORE_LIMITS.maxVersions / 20);
    });

    it("can be run twice, or at the same time, without harm", async () => {
      const store = create();
      const results = await Promise.all(Array.from({ length: 5 }, () => seedSandbox(store, SB1)));
      for (const r of results) expect(r.ok).toBe(true);
      unwrap(await seedSandbox(store, SB1));
      const single = await load(await seeded(SB2), SB2);
      expect((await load(store, SB1)).versions).toEqual(single.versions);
    });

    it("finishes a seeding that stopped half way", async () => {
      const store = create();
      for (const step of SEED.slice(0, 4)) {
        unwrap(step.kind === "create" ? await store.createRecipe(SB1, step.recipe, step.version) : await store.saveVersion(SB1, step.version, step.expectedHeadId));
      }
      expect(await isSeeded(store, SB1)).toBe(false);
      unwrap(await seedSandbox(store, SB1));
      expect(await isSeeded(store, SB1)).toBe(true);
      expect((await store.listRecipes(SB1)).map((r) => r.id)).toEqual(["r_lasagna", "r_healthy", "r_kids", "r_vegan"]);
    });

    describe("the story the demo tells", () => {
      it("has a family tree of one original and three variants made from the same version", async () => {
        const { graph } = await load(await seeded(), SB1);
        const tree = familyTree(graph);
        expect(tree.roots).toEqual(["r_lasagna"]);
        expect(tree.nodes.get("r_lasagna")?.children).toEqual(["r_healthy", "r_kids", "r_vegan"]);
        for (const id of ["r_healthy", "r_kids", "r_vegan"]) {
          expect(tree.nodes.get(id)).toMatchObject({ parentRecipeId: "r_lasagna", forkedFromVersionId: "v_lasagna_3" });
          expect(familyRoot(tree, id)).toBe("r_lasagna");
        }
      });

      it("has a step that was moved, and ingredients that only the variants have (R2.3)", async () => {
        const store = await seeded();
        const v1 = (await store.getVersion(SB1, "r_lasagna", "v_lasagna_1"))!;
        const v3 = (await store.getVersion(SB1, "r_lasagna", "v_lasagna_3"))!;
        expect(v3.ops.some((o) => o.type === "move_step")).toBe(true);
        expect(v1.snapshot.steps.map((s) => s.id)).toEqual(["step_sauce", "step_bechamel", "step_layer", "step_bake"]);
        expect(v3.snapshot.steps.map((s) => s.id)).toEqual(["step_preheat", "step_bechamel", "step_sauce", "step_layer", "step_bake"]);

        const base = new Set((await store.listVersions(SB1, "r_lasagna")).flatMap((v) => v.snapshot.ingredients.map((i) => i.id)));
        for (const [recipe, ingredient] of [["r_healthy", "ing_spinach"], ["r_kids", "ing_carrot"], ["r_vegan", "ing_lentils"], ["r_vegan", "ing_oatmilk"]] as const) {
          const head = (await store.getVersion(SB1, recipe, (await store.getHead(SB1, recipe))!))!;
          expect(head.snapshot.ingredients.some((i) => i.id === ingredient), ingredient).toBe(true);
          expect(base.has(ingredient), ingredient).toBe(false);
        }
      });

      it("keeps 0.67 onion exact and shows it as two thirds", async () => {
        const store = await seeded();
        const healthy = (await store.getVersion(SB1, "r_healthy", "v_healthy_1"))!;
        const onion = healthy.snapshot.ingredients.find((i) => i.id === "ing_onion")!;
        expect(onion.qty).toEqual({ n: 67, d: 100 });
        expect(formatQty(onion.qty)).toBe("⅔");
      });

      it("every variant has an update waiting: the parent's newest version", async () => {
        const { graph } = await load(await seeded(), SB1);
        for (const head of ["v_healthy_1", "v_kids_1", "v_vegan_1"]) {
          expect(unwrap(pendingVersions(graph, head, "v_lasagna_4")).map((v) => v.id), head).toEqual(["v_lasagna_4"]);
        }
      });

      it("Lighter lasagna: salt and a resting step come in by themselves, and only the flour clashes (R2.2)", async () => {
        const { graph } = await load(await seeded(), SB1);
        const plan = unwrap(prepareUpdate(graph, "v_healthy_1", "v_lasagna_4"));
        expect(plan.base.id).toBe("v_lasagna_3");
        if (plan.result.kind !== "clashes") throw new Error("expected a clash");
        expect(plan.result.clashes.map((c) => [c.id, c.mine, c.theirs])).toEqual([["ing_flour:amount", "¼ cup", "½ cup"]]);
        const mine = graph.get("v_healthy_1")!.snapshot;
        const automatic = unwrap(previewOps(mine, unwrap(opsBetween(mine, plan.result.partial)))).descriptions;
        expect(automatic).toEqual(["Change salt from 1 tsp to 2 tsp", 'Add step 6: "Rest for 10 minutes before serving."']);
      });

      it("Lasagna for the kids: flour and the resting step come in, and only the salt clashes", async () => {
        const { graph } = await load(await seeded(), SB1);
        const plan = unwrap(prepareUpdate(graph, "v_kids_1", "v_lasagna_4"));
        if (plan.result.kind !== "clashes") throw new Error("expected a clash");
        expect(plan.result.clashes.map((c) => [c.id, c.mine, c.theirs])).toEqual([["ing_salt:amount", "½ tsp", "2 tsp"]]);
        const mine = graph.get("v_kids_1")!.snapshot;
        expect(unwrap(previewOps(mine, unwrap(opsBetween(mine, plan.result.partial)))).descriptions).toEqual([
          "Change flour from ⅓ cup to ½ cup",
          'Add step 6: "Rest for 10 minutes before serving."',
        ]);
      });

      it("Vegan lasagna: the update goes in with no questions, and its swaps survive", async () => {
        const { graph } = await load(await seeded(), SB1);
        const plan = unwrap(prepareUpdate(graph, "v_vegan_1", "v_lasagna_4"));
        expect(plan.result.kind).toBe("clean");
        const saved = unwrap(finishUpdate(graph, "v_vegan_1", "v_lasagna_4", {}, { id: "v_vegan_2", author: "Luca", createdAt: "2024-03-01T10:00:00Z" }));
        const ids = saved.snapshot.ingredients.map((i) => i.id);
        expect(ids).toEqual(expect.arrayContaining(["ing_lentils", "ing_oil_vegan", "ing_oatmilk", "ing_vegan_cheese"]));
        expect(ids).not.toContain("ing_beef");
        expect(saved.snapshot.ingredients.find((i) => i.id === "ing_flour")?.qty).toEqual({ n: 1, d: 2 });
        expect(saved.snapshot.steps.map((s) => s.id)).toContain("step_rest");
        expect(saved.snapshot.title).toBe("Vegan lasagna");
      });

      it("shows who added what, across variants", async () => {
        const { graph } = await load(await seeded(), SB1);
        const who = (version: string, id: string) => {
          const b = unwrap(blame(graph, version, id));
          return `${b.author}, ${b.recipeId}, ${b.createdAt.slice(0, 4)}`;
        };
        expect(who("v_healthy_1", "ing_flour")).toBe("Nonna, r_lasagna, 2019");
        expect(who("v_healthy_1", "ing_nutmeg")).toBe("Nonna, r_lasagna, 2020");
        expect(who("v_healthy_1", "step_preheat")).toBe("Nonna, r_lasagna, 2020");
        expect(who("v_healthy_1", "ing_spinach")).toBe("Maria, r_healthy, 2023");
        expect(who("v_healthy_1", "ing_oil")).toBe("Maria, r_healthy, 2023");
        expect(who("v_kids_1", "ing_carrot")).toBe("Sofia, r_kids, 2023");
        expect(who("v_vegan_1", "ing_lentils")).toBe("Luca, r_vegan, 2023");
        expect(who("v_lasagna_4", "step_rest")).toBe("Nonna, r_lasagna, 2024");
        for (const head of ["v_lasagna_4", "v_healthy_1", "v_kids_1", "v_vegan_1"]) expect(unwrap(blameAll(graph, head)).size).toBeGreaterThan(8);
      });
    });

    it("keeps each visitor's edits to themselves, and a reset gives the demo back (R3.2)", async () => {
      const store = create();
      unwrap(await seedSandbox(store, SB1));
      unwrap(await seedSandbox(store, SB2));
      const head = (await store.getVersion(SB1, "r_lasagna", "v_lasagna_4"))!;
      const edited: Version = { ...head, id: "mine_1", parents: ["v_lasagna_4"], author: "Maria", createdAt: "2025-01-01T00:00:00Z", snapshot: { ...head.snapshot, title: "My edit" }, ops: [{ type: "set_title", title: "My edit" }] };
      unwrap(await store.saveVersion(SB1, edited, "v_lasagna_4"));
      expect(await store.getHead(SB1, "r_lasagna")).toBe("mine_1");
      expect(await store.getHead(SB2, "r_lasagna")).toBe("v_lasagna_4");

      await store.resetSandbox(SB1);
      unwrap(await seedSandbox(store, SB1));
      expect(await store.getHead(SB1, "r_lasagna")).toBe("v_lasagna_4");
      expect(canonicalize((await store.getVersion(SB1, "r_lasagna", "v_lasagna_4"))!.snapshot)).toEqual(canonicalize(head.snapshot));
    });
  });
}
