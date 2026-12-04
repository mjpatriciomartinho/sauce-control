import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { mergeSequence } from "../../../src/engine/merge/sequence";

const run = (base: string[], mine: string[], theirs: string[], survivors?: string[], choice: "mine" | "theirs" = "mine") =>
  mergeSequence(base, mine, theirs, new Set(survivors ?? [...new Set([...mine, ...theirs])]), choice);

describe("mergeSequence examples", () => {
  const base = ["a", "b", "c", "d"];

  it("keeps base order when nobody reordered", () => {
    expect(run(base, base, base).order).toEqual(base);
  });

  it("takes the order of the only side that reordered", () => {
    expect(run(base, ["d", "a", "b", "c"], base).order).toEqual(["d", "a", "b", "c"]);
    expect(run(base, base, ["b", "c", "d", "a"]).order).toEqual(["b", "c", "d", "a"]);
  });

  it("accepts the same reorder on both sides", () => {
    const r = run(base, ["d", "a", "b", "c"], ["d", "a", "b", "c"]);
    expect(r).toMatchObject({ order: ["d", "a", "b", "c"], conflict: false });
  });

  it("reports a conflict when both reorder differently, and lets the choice pick", () => {
    const mine = ["d", "a", "b", "c"];
    const theirs = ["b", "c", "d", "a"];
    expect(run(base, mine, theirs)).toMatchObject({ order: mine, conflict: true });
    expect(run(base, mine, theirs, undefined, "theirs")).toMatchObject({ order: theirs, conflict: true });
  });

  it("places added items after the neighbour they had on their own side", () => {
    expect(run(base, ["a", "b", "x", "c", "d"], base).order).toEqual(["a", "b", "x", "c", "d"]);
    expect(run(base, base, ["y", "a", "b", "c", "d"]).order).toEqual(["y", "a", "b", "c", "d"]);
    expect(run(base, ["a", "x", "z", "b", "c", "d"], base).order).toEqual(["a", "x", "z", "b", "c", "d"]);
  });

  it("orders items added after the same neighbour by id, whichever side added them", () => {
    const a = run(base, ["a", "b", "m1", "c", "d"], ["a", "b", "t1", "c", "d"]).order;
    const b = run(base, ["a", "b", "t1", "c", "d"], ["a", "b", "m1", "c", "d"]).order;
    expect(a).toEqual(["a", "b", "m1", "t1", "c", "d"]);
    expect(b).toEqual(a);
  });

  it("anchors an addition to the nearest neighbour that still exists", () => {
    // mine adds x after b. theirs removed b (and mine left it alone), so b does not survive.
    const r = run(base, ["a", "b", "x", "c", "d"], ["a", "c", "d"], ["a", "c", "d", "x"]);
    expect(r.order).toEqual(["a", "x", "c", "d"]);
  });

  it("puts an item added at the very start first", () => {
    expect(run(base, ["n", ...base], base).order).toEqual(["n", ...base]);
  });

  it("ignores items removed by one side when judging reorders", () => {
    // theirs removed c and kept the rest in order, mine moved a to the end: only mine reordered.
    const r = run(base, ["b", "c", "d", "a"], ["a", "b", "d"], ["a", "b", "d"]);
    expect(r).toMatchObject({ order: ["b", "d", "a"], conflict: false });
  });
});

describe("mergeSequence properties", () => {
  const pool = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const arbCase = fc.shuffledSubarray(pool).chain((base) =>
    fc.tuple(
      fc.constant(base),
      fc.shuffledSubarray([...base, "m1", "m2"]),
      fc.shuffledSubarray([...base, "t1", "t2"]),
      fc.constantFrom<"mine" | "theirs">("mine", "theirs"),
      fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }),
    ),
  );

  it("P11: every survivor appears exactly once, and nothing else does", () => {
    fc.assert(
      fc.property(arbCase, ([base, mine, theirs, choice, keep]) => {
        // Survivors always come from one of the two sides.
        const universe = [...new Set([...mine, ...theirs])];
        const survivors = universe.filter((_id, i) => keep[i % keep.length]);
        const { order } = mergeSequence(base, mine, theirs, new Set(survivors), choice);
        expect([...order].sort()).toEqual([...survivors].sort());
      }),
    );
  });

  it("is the same whichever side is called mine, when there is no conflict", () => {
    fc.assert(
      fc.property(arbCase, ([base, mine, theirs]) => {
        // As in a clean merge: a base item survives only if both sides kept it, and added items survive.
        const survivors = new Set([...mine, ...theirs].filter((id) => !base.includes(id) || (mine.includes(id) && theirs.includes(id))));
        const a = mergeSequence(base, mine, theirs, survivors, "mine");
        const b = mergeSequence(base, theirs, mine, survivors, "mine");
        expect(a.conflict).toBe(b.conflict);
        if (!a.conflict) expect(a.order).toEqual(b.order);
      }),
    );
  });

  it("an untouched side returns the other side's order exactly", () => {
    fc.assert(
      fc.property(fc.shuffledSubarray(pool), fc.shuffledSubarray([...pool, "t1", "t2"]), (base, theirs) => {
        const survivors = new Set(theirs);
        const { order } = mergeSequence(base, base, theirs, survivors, "mine");
        expect(order).toEqual(theirs);
      }),
    );
  });

});
