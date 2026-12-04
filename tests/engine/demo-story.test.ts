import { beforeAll, describe, expect, it } from "vitest";
import {
  blame,
  buildGraph,
  canonicalize,
  diff,
  familyTree,
  finishUpdate,
  formatQty,
  opsBetween,
  parseDecimal,
  pendingVersions,
  prepareUpdate,
  previewOps,
  scale,
  type Op,
  type Snapshot,
  type Version,
  type VersionGraph,
} from "../../src/engine";
import { lasagna } from "./fixtures";
import { makeVersion } from "./story";

/**
 * The demo, in the order a judge will see it. Everything here goes through the engine's public API only.
 *
 *   1. Nonna writes Grandma's lasagna and improves it once.
 *   2. Maria asks the AI for a healthier variant, reads the changes in plain English, and saves.
 *   3. Sofia makes a kids variant and changes nothing yet.
 *   4. Nonna improves the original. Both variants have an update available.
 *   5. Sofia's untouched variant takes the update with no questions.
 *   6. Maria's variant takes it too, with one clash that she settles.
 *   7. "Who added this?" works across variants. Servings rescale exactly.
 */

const unwrap = <T, E>(r: { ok: true; value: T } | { ok: false; error: E }): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};
const graphOf = (versions: Version[]): VersionGraph => unwrap(buildGraph(versions));
const amountOf = (s: Snapshot, id: string): string => {
  const i = s.ingredients.find((x) => x.id === id);
  return i ? `${formatQty(i.qty)}${i.unit ? ` ${i.unit}` : ""}` : "(none)";
};

let v1: Version, v2: Version, h1: Version, k1: Version, v3: Version;
let graph: VersionGraph;

describe("demo story", () => {
  beforeAll(() => {
    v1 = makeVersion({ id: "v1", recipeId: "r_lasagna", parents: [], author: "Nonna", createdAt: "2019-03-02T10:00:00Z", from: lasagna, ops: [] });
    v2 = makeVersion({
      id: "v2", recipeId: "r_lasagna", parents: ["v1"], author: "Nonna", createdAt: "2020-06-10T12:00:00Z", from: v1.snapshot,
      ops: [
        { type: "add_ingredient", ingredient: { id: "ing_nutmeg", name: "nutmeg", qty: { n: 1, d: 4 }, unit: "tsp" } },
        { type: "edit_step", id: "step_bake", text: "Bake at 180 C for 45 minutes." },
      ],
    });
  });

  describe("1 to 3: a variant made with the AI, and an untouched one", () => {
    // What the AI layer hands over after it has assigned ids to new items: a list of ops, never a rewritten recipe.
    const onion = unwrap(parseDecimal("0.67"));
    const aiProposal: Op[] = [
      { type: "swap_ingredient", removeId: "ing_butter", add: { id: "ing_oil", name: "olive oil", qty: { n: 3, d: 1 }, unit: "tbsp" } },
      { type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 4 } },
      { type: "set_quantity", id: "ing_cheese", qty: { n: 150, d: 1 } },
      { type: "set_quantity", id: "ing_onion", qty: onion },
      { type: "set_title", title: "Lighter lasagna" },
    ];

    it("shows the AI's changes in plain English before anything is saved", () => {
      const preview = unwrap(previewOps(v2.snapshot, aiProposal));
      expect(preview.descriptions).toEqual([
        "Swap butter for 3 tbsp olive oil",
        "Change flour from ⅓ cup to ¼ cup",
        "Change mozzarella from 250 g to 150 g",
        "Change onion from 1 to ⅔",
        'Rename the recipe from "Grandma\'s lasagna" to "Lighter lasagna"',
      ]);
      // The original is untouched until the user saves.
      expect(v2.snapshot.title).toBe("Grandma's lasagna");
    });

    it("keeps full precision: 0.67 onion is stored exactly and only displays as ⅔", () => {
      const saved = unwrap(previewOps(v2.snapshot, aiProposal)).snapshot;
      expect(saved.ingredients.find((i) => i.id === "ing_onion")?.qty).toEqual({ n: 67, d: 100 });
      expect(amountOf(saved, "ing_onion")).toBe("⅔");
    });

    it("saves the variant as a new recipe whose first version comes from v2", () => {
      h1 = makeVersion({ id: "h1", recipeId: "r_healthy", parents: ["v2"], author: "Maria", createdAt: "2023-10-01T18:30:00Z", from: v2.snapshot, ops: aiProposal });
      k1 = makeVersion({ id: "k1", recipeId: "r_kids", parents: ["v2"], author: "Sofia", createdAt: "2023-11-05T09:00:00Z", from: v2.snapshot, ops: [] });
      expect(h1.parents).toEqual(["v2"]);
      expect(h1.snapshot.title).toBe("Lighter lasagna");
    });
  });

  describe("4: the parent improves", () => {
    it("Nonna saves a new version of the original", () => {
      v3 = makeVersion({
        id: "v3", recipeId: "r_lasagna", parents: ["v2"], author: "Nonna", createdAt: "2024-02-14T16:00:00Z", from: v2.snapshot,
        ops: [
          { type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 2 } },
          { type: "set_quantity", id: "ing_salt", qty: { n: 2, d: 1 } },
          { type: "add_step", step: { id: "step_rest", text: "Rest for 10 minutes before serving." }, afterId: "step_bake" },
        ],
      });
      graph = graphOf([v1, v2, h1, k1, v3]);
    });

    it("both variants show one update available", () => {
      expect(unwrap(pendingVersions(graph, "h1", "v3")).map((v) => v.id)).toEqual(["v3"]);
      expect(unwrap(pendingVersions(graph, "k1", "v3")).map((v) => v.id)).toEqual(["v3"]);
    });
  });

  describe("5: an untouched variant takes the update with no questions", () => {
    it("ends up equal to the parent", () => {
      const plan = unwrap(prepareUpdate(graph, "k1", "v3"));
      expect(plan.result.kind).toBe("clean");
      const saved = unwrap(finishUpdate(graph, "k1", "v3", {}, { id: "k2", author: "Sofia", createdAt: "2024-03-01T10:00:00Z" }));
      expect(canonicalize(saved.snapshot)).toEqual(canonicalize(v3.snapshot));
      expect(saved.parents).toEqual(["k1", "v3"]);
    });
  });

  describe("6: a variant with its own changes takes the update, with one clash", () => {
    it("takes what the variant did not touch, and asks about the flour", () => {
      const plan = unwrap(prepareUpdate(graph, "h1", "v3"));
      expect(plan.base.id).toBe("v2");
      if (plan.result.kind !== "clashes") throw new Error("expected a clash");

      expect(plan.result.clashes).toHaveLength(1);
      expect(plan.result.clashes[0]).toMatchObject({
        id: "ing_flour:amount",
        mine: "¼ cup",
        theirs: "½ cup",
        description: "flour: you use ¼ cup, the parent uses ½ cup.",
      });

      // "Changes taken automatically", in plain English: what updating would change in the variant.
      const mine = graph.get("h1")!.snapshot;
      const automatic = unwrap(previewOps(mine, unwrap(opsBetween(mine, plan.result.partial)))).descriptions;
      expect(automatic).toEqual(["Change salt from 1 tsp to 2 tsp", 'Add step 5: "Rest for 10 minutes before serving."']);
    });

    it("cannot be saved until the clash has an answer", () => {
      const meta = { id: "h2", author: "Maria", createdAt: "2024-03-02T08:00:00Z" };
      expect(finishUpdate(graph, "h1", "v3", {}, meta)).toMatchObject({ ok: false, error: { code: "decisions_mismatch", missing: ["ing_flour:amount"] } });
    });

    it("keeps Maria's flour, and everything else from both sides", () => {
      const h2 = unwrap(finishUpdate(graph, "h1", "v3", { "ing_flour:amount": "keep_mine" }, { id: "h2", author: "Maria", createdAt: "2024-03-02T08:00:00Z" }));
      expect(h2.parents).toEqual(["h1", "v3"]);
      expect(h2.recipeId).toBe("r_healthy");
      const s = h2.snapshot;
      expect(amountOf(s, "ing_flour")).toBe("¼ cup"); // Maria's choice
      expect(amountOf(s, "ing_salt")).toBe("2 tsp"); // taken from Nonna
      expect(amountOf(s, "ing_oil")).toBe("3 tbsp"); // Maria's swap
      expect(amountOf(s, "ing_butter")).toBe("(none)");
      expect(s.title).toBe("Lighter lasagna");
      expect(s.steps.map((x) => x.id)).toEqual(["step_sauce", "step_bechamel", "step_layer", "step_bake", "step_rest"]);
      graph = graphOf([v1, v2, h1, k1, v3, h2]);
    });

    it("leaves nothing pending", () => {
      expect(unwrap(pendingVersions(graph, "h2", "v3"))).toEqual([]);
      expect(unwrap(prepareUpdate(graph, "h2", "v3")).upToDate).toBe(true);
    });
  });

  describe("7: who added this, and rescaling", () => {
    it("credits each item to whoever added it, across variants", () => {
      const who = (entity: string) => {
        const b = unwrap(blame(graph, "h2", entity));
        return `${b.author} in ${b.recipeId}, ${b.createdAt.slice(0, 4)}`;
      };
      expect(who("ing_flour")).toBe("Nonna in r_lasagna, 2019"); // the variant changed the amount, but Nonna added the flour
      expect(who("ing_nutmeg")).toBe("Nonna in r_lasagna, 2020");
      expect(who("ing_oil")).toBe("Maria in r_healthy, 2023");
      expect(who("step_rest")).toBe("Nonna in r_lasagna, 2024");
    });

    it("rescales exactly and rounds only for display", () => {
      const h2 = graph.get("h2")!.snapshot;
      const twelve = unwrap(scale(h2, 12));
      expect(amountOf(twelve, "ing_beef")).toBe("1000 g");
      expect(amountOf(twelve, "ing_flour")).toBe("½ cup");
      expect(amountOf(twelve, "ing_onion")).toBe("1⅓"); // 67/50 stored, shown as 1⅓
      expect(twelve.ingredients.find((i) => i.id === "ing_onion")?.qty).toEqual({ n: 67, d: 50 });
      // Same recipe at another size: nothing to update.
      expect(unwrap(diff(h2, twelve))).toEqual([]);
      expect(unwrap(scale(twelve, h2.servings))).toEqual(h2);
    });

    it("shows the family tree", () => {
      const tree = familyTree(graph);
      expect(tree.roots).toEqual(["r_lasagna"]);
      expect(tree.nodes.get("r_lasagna")?.children).toEqual(["r_healthy", "r_kids"]);
      expect(tree.nodes.get("r_healthy")).toMatchObject({ parentRecipeId: "r_lasagna", forkedFromVersionId: "v2", versionIds: ["h1", "h2"] });
    });
  });
});
