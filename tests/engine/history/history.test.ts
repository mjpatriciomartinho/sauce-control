import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ancestors,
  applyOps,
  blame,
  blameAll,
  buildGraph,
  canonicalize,
  familyTree,
  finishUpdate,
  mergeBase,
  parseVersion,
  pendingVersions,
  prepareUpdate,
  type Version,
  type VersionGraph,
} from "../../../src/engine";
import { arbHistory } from "../generators";

const graphOf = (versions: Version[]): VersionGraph => {
  const g = buildGraph(versions);
  if (!g.ok) throw new Error(g.error.message);
  return g.value;
};
const holds = (v: Version, id: string) => v.snapshot.ingredients.some((i) => i.id === id) || v.snapshot.steps.some((s) => s.id === id);
const entityIds = (v: Version) => [...v.snapshot.ingredients.map((i) => i.id), ...v.snapshot.steps.map((s) => s.id)];
const arbPair = fc.tuple(arbHistory, fc.nat(100), fc.nat(100));
const pick = (versions: Version[], i: number): Version => versions[i % versions.length]!;

describe("generated histories", () => {
  it("are valid graphs of valid versions", () => {
    fc.assert(
      fc.property(arbHistory, (versions) => {
        expect(buildGraph(versions).ok).toBe(true);
        for (const v of versions) expect(parseVersion(v).ok).toBe(true);
      }),
    );
  });

  it("include updates with two parents, so the properties below are not vacuous", () => {
    let twoParents = 0;
    for (const versions of fc.sample(arbHistory, 300)) twoParents += versions.filter((v) => v.parents.length === 2).length;
    expect(twoParents).toBeGreaterThan(0);
  });

  it("record ops that replay from the first parent to the saved recipe", () => {
    fc.assert(
      fc.property(arbHistory, (versions) => {
        const graph = graphOf(versions);
        for (const v of versions) {
          if (v.parents.length === 0) continue;
          const first = graph.get(v.parents[0]!)!;
          const replay = applyOps(first.snapshot, v.ops);
          if (!replay.ok) throw new Error(replay.error.message);
          expect(canonicalize(replay.value)).toEqual(canonicalize(v.snapshot));
        }
      }),
    );
  });
});

describe("P14: blame", () => {
  it("every id in every version has a blame, which is an ancestor that holds the id and whose parents do not", () => {
    fc.assert(
      fc.property(arbHistory, (versions) => {
        const graph = graphOf(versions);
        for (const v of versions) {
          const all = blameAll(graph, v.id);
          if (!all.ok) throw new Error(all.error.message);
          expect([...all.value.keys()].sort()).toEqual(entityIds(v).sort());
          for (const [id, b] of all.value) {
            const source = graph.get(b.versionId)!;
            expect(ancestors(graph, v.id).has(source.id)).toBe(true);
            expect(holds(source, id)).toBe(true);
            expect(source.parents.some((p) => holds(graph.get(p)!, id))).toBe(false);
            expect([b.author, b.createdAt, b.recipeId]).toEqual([source.author, source.createdAt, source.recipeId]);
          }
        }
      }),
    );
  });

  it("an item a version did not change is credited to the same version as in its parent", () => {
    fc.assert(
      fc.property(arbHistory, (versions) => {
        const graph = graphOf(versions);
        for (const v of versions) {
          if (v.parents.length !== 1) continue;
          const parent = graph.get(v.parents[0]!)!;
          for (const id of entityIds(v).filter((e) => holds(parent, e))) {
            const here = blame(graph, v.id, id);
            const there = blame(graph, parent.id, id);
            expect(here).toEqual(there);
          }
        }
      }),
    );
  });
});

describe("mergeBase properties", () => {
  it("is a common ancestor, nothing newer is common, and it does not depend on the order of the arguments", () => {
    fc.assert(
      fc.property(arbPair, ([versions, i, j]) => {
        const graph = graphOf(versions);
        const a = pick(versions, i).id;
        const b = pick(versions, j).id;
        const found = mergeBase(graph, a, b);
        const swapped = mergeBase(graph, b, a);
        expect(found).toEqual(swapped);
        if (!found.ok || found.value === null) throw new Error("histories here share a root");
        const base = found.value;
        const common = [...ancestors(graph, a)].filter((id) => ancestors(graph, b).has(id));
        expect(common).toContain(base);
        for (const other of common) {
          if (other !== base) expect(ancestors(graph, other).has(base)).toBe(false);
        }
      }),
    );
  });

  it("is the version itself when it is compared with itself, and the older one when one contains the other", () => {
    fc.assert(
      fc.property(arbPair, ([versions, i, j]) => {
        const graph = graphOf(versions);
        const a = pick(versions, i).id;
        const b = pick(versions, j).id;
        expect(mergeBase(graph, a, a)).toEqual({ ok: true, value: a });
        if (ancestors(graph, b).has(a)) expect(mergeBase(graph, a, b)).toEqual({ ok: true, value: a });
      }),
    );
  });
});

describe("updates on generated histories", () => {
  it("pending versions are exactly what the parent has and the variant lacks", () => {
    fc.assert(
      fc.property(arbPair, ([versions, i, j]) => {
        const graph = graphOf(versions);
        const mine = pick(versions, i).id;
        const theirs = pick(versions, j).id;
        const pending = pendingVersions(graph, mine, theirs);
        if (!pending.ok) throw new Error(pending.error.message);
        const expected = [...ancestors(graph, theirs)].filter((id) => !ancestors(graph, mine).has(id)).sort();
        expect(pending.value.map((v) => v.id).sort()).toEqual(expected);
        expect(pending.value.length === 0).toBe(ancestors(graph, mine).has(theirs));
      }),
    );
  });

  it("finishing an update gives a version with both parents that leaves nothing pending", () => {
    fc.assert(
      fc.property(arbPair, ([versions, i, j]) => {
        const graph = graphOf(versions);
        const mine = pick(versions, i);
        const theirs = pick(versions, j);
        const plan = prepareUpdate(graph, mine.id, theirs.id);
        if (!plan.ok) throw new Error(plan.error.message);
        fc.pre(!plan.value.upToDate);

        const decisions = plan.value.result.kind === "clean" ? {} : Object.fromEntries(plan.value.result.clashes.map((c) => [c.id, "take_parents" as const]));
        const saved = finishUpdate(graph, mine.id, theirs.id, decisions, { id: "u1", author: "Maria", createdAt: "2030-01-01T00:00:00Z" });
        if (!saved.ok) throw new Error(JSON.stringify(saved.error));

        expect(saved.value.parents).toEqual([mine.id, theirs.id]);
        expect(saved.value.recipeId).toBe(mine.recipeId);
        const next = graphOf([...versions, saved.value]);
        const left = pendingVersions(next, "u1", theirs.id);
        expect(left.ok && left.value).toEqual([]);
        expect(mergeBase(next, "u1", theirs.id)).toEqual({ ok: true, value: theirs.id });
        expect(prepareUpdate(next, "u1", theirs.id)).toMatchObject({ ok: true, value: { upToDate: true } });

        // Blame still holds in the extended history.
        const all = blameAll(next, "u1");
        expect(all.ok).toBe(true);
      }),
    );
  });

  it("a recipe with one lineage is one tree with one root", () => {
    fc.assert(
      fc.property(arbHistory, (versions) => {
        const tree = familyTree(graphOf(versions));
        expect(tree.roots).toEqual(["r1"]);
        expect(tree.nodes.get("r1")?.versionIds).toHaveLength(versions.length);
      }),
    );
  });
});
