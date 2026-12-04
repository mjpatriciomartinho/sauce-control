import { describe, expect, it } from "vitest";
import {
  applyOps,
  blame,
  blameAll,
  buildGraph,
  canonicalize,
  familyRoot,
  familyTree,
  finishUpdate,
  mergeBase,
  parseVersion,
  pendingVersions,
  prepareUpdate,
  type Version,
  type VersionGraph,
} from "../../../src/engine";
import { makeVersion, buildStory } from "../story";

const graphOf = (versions: Version[]): VersionGraph => {
  const g = buildGraph(versions);
  if (!g.ok) throw new Error(g.error.message);
  return g.value;
};
const story = buildStory();
const graph = graphOf(story.all);
const unwrap = <T, E>(r: { ok: true; value: T } | { ok: false; error: E }): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};
const meta = { id: "h2", author: "Maria", createdAt: "2024-03-01T08:00:00Z" };

describe("buildGraph", () => {
  it("accepts the story, in any order", () => {
    expect(buildGraph([...story.all].reverse()).ok).toBe(true);
  });

  it("rejects duplicate versions, missing parents and cycles", () => {
    expect(buildGraph([story.v1, story.v1])).toMatchObject({ ok: false, error: { code: "duplicate_version" } });
    expect(buildGraph([story.v2])).toMatchObject({ ok: false, error: { code: "missing_parent", versionId: "v2" } });
    const a: Version = { ...story.v1, id: "a", parents: ["b"] };
    const b: Version = { ...story.v1, id: "b", parents: ["a"] };
    expect(buildGraph([a, b])).toMatchObject({ ok: false, error: { code: "cycle" } });
    const self: Version = { ...story.v1, id: "s", parents: ["s"] };
    expect(buildGraph([self])).toMatchObject({ ok: false, error: { code: "cycle" } });
  });
});

describe("mergeBase", () => {
  it("finds the version both were made from", () => {
    expect(mergeBase(graph, "h1", "v3")).toEqual({ ok: true, value: "v2" });
    expect(mergeBase(graph, "k1", "h1")).toEqual({ ok: true, value: "v2" });
  });

  it("is the older version when one contains the other, and the version itself for the same version", () => {
    expect(mergeBase(graph, "h1", "v2")).toEqual({ ok: true, value: "v2" });
    expect(mergeBase(graph, "v2", "h1")).toEqual({ ok: true, value: "v2" });
    expect(mergeBase(graph, "h1", "h1")).toEqual({ ok: true, value: "h1" });
  });

  it("is null for unrelated histories, and an error for unknown versions", () => {
    const other = makeVersion({ id: "z1", recipeId: "r_other", parents: [], author: "X", createdAt: "2021-01-01T00:00:00Z", from: story.v1.snapshot, ops: [] });
    expect(mergeBase(graphOf([...story.all, other]), "z1", "h1")).toEqual({ ok: true, value: null });
    expect(mergeBase(graph, "nope", "h1")).toMatchObject({ ok: false, error: { code: "unknown_version" } });
  });

  it("after merging both ways, picks the latest common ancestor, then the smallest id", () => {
    // x and y are both updates of a and b, so a and b are both maximal common ancestors of x and y.
    const a = makeVersion({ id: "a", recipeId: "r", parents: ["v1"], author: "X", createdAt: "2021-01-01T00:00:00Z", from: story.v1.snapshot, ops: [{ type: "set_title", title: "A" }] });
    const b = makeVersion({ id: "b", recipeId: "r", parents: ["v1"], author: "X", createdAt: "2021-02-01T00:00:00Z", from: story.v1.snapshot, ops: [{ type: "set_title", title: "B" }] });
    const x = makeVersion({ id: "x", recipeId: "r", parents: ["a", "b"], author: "X", createdAt: "2021-03-01T00:00:00Z", from: a.snapshot, ops: [] });
    const y = makeVersion({ id: "y", recipeId: "r", parents: ["b", "a"], author: "X", createdAt: "2021-03-02T00:00:00Z", from: a.snapshot, ops: [] });
    expect(mergeBase(graphOf([story.v1, a, b, x, y]), "x", "y")).toEqual({ ok: true, value: "b" }); // b is later
    const b2 = { ...b, createdAt: "2021-01-01T00:00:00Z" };
    expect(mergeBase(graphOf([story.v1, a, b2, x, y]), "x", "y")).toEqual({ ok: true, value: "a" }); // same time: smaller id
  });
});

describe("mergeBase: clock skew", () => {
  it("prefers the newest version in the history over the latest timestamp", () => {
    // c1 was made from v1 but carries an earlier timestamp (a clock set wrong). It is still the closer ancestor.
    const root = makeVersion({ id: "s0", recipeId: "r", parents: [], author: "X", createdAt: "2021-05-01T00:00:00Z", from: story.v1.snapshot, ops: [] });
    const c1 = makeVersion({ id: "s1", recipeId: "r", parents: ["s0"], author: "X", createdAt: "2021-01-01T00:00:00Z", from: root.snapshot, ops: [{ type: "set_title", title: "C" }] });
    const x = makeVersion({ id: "sx", recipeId: "r", parents: ["s1"], author: "X", createdAt: "2021-06-01T00:00:00Z", from: c1.snapshot, ops: [{ type: "set_title", title: "X" }] });
    const y = makeVersion({ id: "sy", recipeId: "r", parents: ["s1"], author: "X", createdAt: "2021-06-02T00:00:00Z", from: c1.snapshot, ops: [{ type: "set_title", title: "Y" }] });
    expect(mergeBase(graphOf([root, c1, x, y]), "sx", "sy")).toEqual({ ok: true, value: "s1" });
  });
});

describe("blame: who added this?", () => {
  it("when an update's two parents added the same id separately, the earliest addition is credited whichever parent is listed first", () => {
    const add = (qty: number): Version["ops"] => [{ type: "add_ingredient", ingredient: { id: "ing_x", name: "x", qty: { n: qty, d: 1 }, unit: "g" } }];
    const a = makeVersion({ id: "pa", recipeId: "r", parents: ["v1"], author: "Early", createdAt: "2021-01-01T00:00:00Z", from: story.v1.snapshot, ops: add(1) });
    const b = makeVersion({ id: "pb", recipeId: "r", parents: ["v1"], author: "Late", createdAt: "2021-02-01T00:00:00Z", from: story.v1.snapshot, ops: add(2) });
    for (const parents of [["pa", "pb"], ["pb", "pa"]]) {
      const m = makeVersion({ id: "pm", recipeId: "r", parents, author: "X", createdAt: "2021-03-01T00:00:00Z", from: a.snapshot, ops: [] });
      const g = graphOf([story.v1, a, b, m]);
      expect(unwrap(blame(g, "pm", "ing_x"))).toMatchObject({ versionId: "pa", author: "Early" });
    }
  });

  const who = (versionId: string, entityId: string) => unwrap(blame(graph, versionId, entityId));

  it("points a variant's inherited ingredient at the original recipe's history", () => {
    expect(who("h1", "ing_flour")).toEqual({ versionId: "v1", recipeId: "r_lasagna", author: "Nonna", createdAt: "2019-03-02T10:00:00Z" });
    expect(who("h1", "ing_nutmeg")).toEqual({ versionId: "v2", recipeId: "r_lasagna", author: "Nonna", createdAt: "2020-06-10T12:00:00Z" });
    expect(who("h1", "step_bake")).toMatchObject({ versionId: "v1" }); // edited later, but added in v1
  });

  it("points a variant's own addition at the variant", () => {
    expect(who("h1", "ing_oil")).toEqual({ versionId: "h1", recipeId: "r_healthy", author: "Maria", createdAt: "2023-10-01T18:30:00Z" });
  });

  it("works for steps, and in the parent's newest version", () => {
    expect(who("v3", "step_rest")).toMatchObject({ versionId: "v3", author: "Nonna" });
    expect(who("v3", "ing_butter")).toMatchObject({ versionId: "v1" });
  });

  it("errors for an item the version does not have, and for an unknown version", () => {
    expect(blame(graph, "h1", "ing_butter")).toMatchObject({ ok: false, error: { code: "unknown_entity" } });
    expect(blame(graph, "nope", "ing_flour")).toMatchObject({ ok: false, error: { code: "unknown_version" } });
  });

  it("blameAll covers every ingredient and step", () => {
    const all = unwrap(blameAll(graph, "h1"));
    const h1 = story.h1.snapshot;
    expect([...all.keys()].sort()).toEqual([...h1.ingredients.map((i) => i.id), ...h1.steps.map((s) => s.id)].sort());
    expect(all.get("ing_oil")?.versionId).toBe("h1");
  });

  it("an ingredient removed and added again is credited to the later addition (R8.4)", () => {
    const removed = makeVersion({ id: "r2", recipeId: "r_lasagna", parents: ["v1"], author: "Luca", createdAt: "2021-01-01T00:00:00Z", from: story.v1.snapshot, ops: [{ type: "remove_ingredient", id: "ing_salt" }] });
    const added = makeVersion({
      id: "r3", recipeId: "r_lasagna", parents: ["r2"], author: "Maria", createdAt: "2022-01-01T00:00:00Z", from: removed.snapshot,
      ops: [{ type: "add_ingredient", ingredient: { id: "ing_salt", name: "salt", qty: { n: 1, d: 1 }, unit: "tsp" } }],
    });
    const g = graphOf([story.v1, removed, added]);
    expect(unwrap(blame(g, "r3", "ing_salt"))).toMatchObject({ versionId: "r3", author: "Maria" });
    expect(unwrap(blame(g, "v1", "ing_salt"))).toMatchObject({ versionId: "v1" });
  });
});

describe("pendingVersions and family tree", () => {
  it("lists what a variant has not taken in yet", () => {
    expect(unwrap(pendingVersions(graph, "h1", "v3")).map((v) => v.id)).toEqual(["v3"]);
    expect(unwrap(pendingVersions(graph, "k1", "v3")).map((v) => v.id)).toEqual(["v3"]);
    expect(unwrap(pendingVersions(graph, "h1", "v2"))).toEqual([]);
    expect(unwrap(pendingVersions(graph, "v3", "v3"))).toEqual([]);
  });

  it("builds the tree of recipes", () => {
    const tree = familyTree(graph);
    expect(tree.roots).toEqual(["r_lasagna"]);
    expect(tree.nodes.get("r_lasagna")).toEqual({
      recipeId: "r_lasagna", parentRecipeId: null, forkedFromVersionId: null, versionIds: ["v1", "v2", "v3"], children: ["r_healthy", "r_kids"],
    });
    expect(tree.nodes.get("r_healthy")).toMatchObject({ parentRecipeId: "r_lasagna", forkedFromVersionId: "v2", versionIds: ["h1"], children: [] });
    expect(familyRoot(tree, "r_kids")).toBe("r_lasagna");
    expect(familyRoot(tree, "r_lasagna")).toBe("r_lasagna");
    expect(familyRoot(tree, "missing")).toBeUndefined();
  });

  it("shows a variant of a variant", () => {
    const grand = makeVersion({ id: "g1", recipeId: "r_grand", parents: ["h1"], author: "Luca", createdAt: "2024-01-01T00:00:00Z", from: story.h1.snapshot, ops: [] });
    const tree = familyTree(graphOf([...story.all, grand]));
    expect(tree.nodes.get("r_healthy")?.children).toEqual(["r_grand"]);
    expect(familyRoot(tree, "r_grand")).toBe("r_lasagna");
  });
});

describe("update from parent", () => {
  it("auto-merges what it can and reports the one clash (healthy variant, parent v3)", () => {
    const plan = unwrap(prepareUpdate(graph, "h1", "v3"));
    expect(plan.base.id).toBe("v2");
    expect(plan.upToDate).toBe(false);
    expect(plan.result).toMatchObject({ kind: "clashes", clashes: [{ id: "ing_flour:amount", mine: "¼ cup", theirs: "½ cup" }] });
    if (plan.result.kind !== "clashes") throw new Error("expected clashes");
    const partial = plan.result.partial;
    expect(partial.ingredients.find((i) => i.id === "ing_salt")?.qty).toEqual({ n: 2, d: 1 }); // from the parent
    expect(partial.steps.map((s) => s.id)).toContain("step_rest"); // from the parent
    expect(partial.ingredients.find((i) => i.id === "ing_oil")).toBeDefined(); // the variant's own swap
    expect(partial.title).toBe("Lighter lasagna");
  });

  it("saving needs a decision for the clash", () => {
    expect(finishUpdate(graph, "h1", "v3", {}, meta)).toMatchObject({ ok: false, error: { code: "decisions_mismatch", missing: ["ing_flour:amount"] } });
  });

  it("saves a version with both parents, in the variant's recipe", () => {
    const saved = unwrap(finishUpdate(graph, "h1", "v3", { "ing_flour:amount": "take_parents" }, meta));
    expect(saved).toMatchObject({ id: "h2", recipeId: "r_healthy", parents: ["h1", "v3"], author: "Maria" });
    expect(saved.snapshot.ingredients.find((i) => i.id === "ing_flour")?.qty).toEqual({ n: 1, d: 2 });
    expect(parseVersion(saved).ok).toBe(true);
    // The recorded ops replay on the variant's version to give the saved recipe.
    const replay = unwrap(applyOps(story.h1.snapshot, saved.ops));
    expect(canonicalize(replay)).toEqual(canonicalize(saved.snapshot));
    expect(saved.ops.length).toBeGreaterThan(0);
  });

  it("keep mine keeps the variant's flour", () => {
    const saved = unwrap(finishUpdate(graph, "h1", "v3", { "ing_flour:amount": "keep_mine" }, meta));
    expect(saved.snapshot.ingredients.find((i) => i.id === "ing_flour")?.qty).toEqual({ n: 1, d: 4 });
  });

  it("afterwards, the variant is up to date and blame crosses both parents", () => {
    const saved = unwrap(finishUpdate(graph, "h1", "v3", { "ing_flour:amount": "take_parents" }, meta));
    const g = graphOf([...story.all, saved]);
    expect(unwrap(pendingVersions(g, "h2", "v3"))).toEqual([]);
    expect(unwrap(prepareUpdate(g, "h2", "v3")).upToDate).toBe(true);
    expect(finishUpdate(g, "h2", "v3", {}, { ...meta, id: "h3" })).toMatchObject({ ok: false, error: { code: "up_to_date" } });
    expect(unwrap(mergeBase(g, "h2", "v3"))).toBe("v3");
    expect(unwrap(blame(g, "h2", "ing_oil"))).toMatchObject({ versionId: "h1", author: "Maria" }); // came from the variant side
    expect(unwrap(blame(g, "h2", "step_rest"))).toMatchObject({ versionId: "v3", author: "Nonna" }); // came from the parent side
    expect(familyTree(g).nodes.get("r_healthy")?.versionIds).toEqual(["h1", "h2"]);
  });

  it("the kids variant clashes on the salt instead", () => {
    const plan = unwrap(prepareUpdate(graph, "k1", "v3"));
    expect(plan.result).toMatchObject({ kind: "clashes", clashes: [{ id: "ing_salt:amount", mine: "½ tsp", theirs: "2 tsp" }] });
    if (plan.result.kind !== "clashes") throw new Error("expected clashes");
    expect(plan.result.partial.ingredients.find((i) => i.id === "ing_onion")).toBeUndefined(); // the variant's removal stays
    expect(plan.result.partial.ingredients.find((i) => i.id === "ing_flour")?.qty).toEqual({ n: 1, d: 2 }); // parent's change taken
  });

  it("updating from the version it was made from changes nothing, and unrelated recipes cannot be merged", () => {
    expect(unwrap(prepareUpdate(graph, "h1", "v2")).upToDate).toBe(true);
    const other = makeVersion({ id: "z1", recipeId: "r_other", parents: [], author: "X", createdAt: "2021-01-01T00:00:00Z", from: story.v1.snapshot, ops: [] });
    expect(prepareUpdate(graphOf([...story.all, other]), "h1", "z1")).toMatchObject({ ok: false, error: { code: "no_common_ancestor" } });
    expect(prepareUpdate(graph, "h1", "nope")).toMatchObject({ ok: false, error: { code: "unknown_version" } });
  });

  it("an update with no clash can be saved with no decisions", () => {
    const plain = makeVersion({ id: "p1", recipeId: "r_plain", parents: ["v2"], author: "Luca", createdAt: "2023-12-01T00:00:00Z", from: story.v2.snapshot, ops: [] });
    const g = graphOf([...story.all, plain]);
    const saved = unwrap(finishUpdate(g, "p1", "v3", {}, { id: "p2", author: "Luca", createdAt: "2024-03-02T00:00:00Z" }));
    expect(canonicalize(saved.snapshot)).toEqual(canonicalize(story.v3.snapshot));
    expect(saved.parents).toEqual(["p1", "v3"]);
  });
});
