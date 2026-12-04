import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compareSnapshots, loadComparison, wordDiff, type Comparison, type Piece } from "../../src/app/services";
import { scale, type Snapshot } from "../../src/engine";
import { InMemoryRecipeStore, seedSandbox } from "../../src/store";
import { arbSnapshot } from "../engine/generators";
import { SB } from "./harness";

async function seeded() {
  const store = new InMemoryRecipeStore();
  const r = await seedSandbox(store, SB);
  if (!r.ok) throw new Error(r.error.message);
  return store;
}

async function compare(recipeId: string, chosen: { before?: string; after?: string } = {}) {
  const page = await loadComparison(await seeded(), SB, recipeId, chosen);
  if (!page?.ok) throw new Error("no comparison");
  return page.value;
}

const textOf = (pieces: readonly Piece[], side: "before" | "after") =>
  pieces.filter((p) => p.kind === "same" || p.kind === (side === "before" ? "removed" : "added")).map((p) => p.text).join("");
const row = (c: Comparison, id: string) => [...c.ingredients, ...c.steps].find((r) => r.id === id);

describe("wordDiff", () => {
  it("marks only the words that changed", () => {
    expect(wordDiff("Bake at 180 C for 40 minutes.", "Bake for 45 minutes, until golden.")).toEqual([
      { text: "Bake ", kind: "same" },
      { text: "at 180 C ", kind: "removed" },
      { text: "for ", kind: "same" },
      { text: "40 minutes.", kind: "removed" },
      { text: "45 minutes, until golden.", kind: "added" },
    ]);
  });

  it("gives back each side exactly (property)", () => {
    const words = fc.array(fc.constantFrom("salt", "pepper", "the", "and", "oil", "bake", " ", "  ", ","), { maxLength: 30 }).map((w) => w.join(""));
    fc.assert(
      fc.property(words, words, (a, b) => {
        const pieces = wordDiff(a, b);
        expect(textOf(pieces, "before")).toBe(a);
        expect(textOf(pieces, "after")).toBe(b);
        expect(pieces.every((p) => p.text.length > 0)).toBe(true);
      }),
    );
  });

  it("shows very long texts as old then new", () => {
    const a = Array.from({ length: 300 }, (_, i) => `a${i}`).join(" ");
    const b = Array.from({ length: 300 }, (_, i) => `b${i}`).join(" ");
    expect(wordDiff(a, b)).toEqual([
      { text: a, kind: "removed" },
      { text: b, kind: "added" },
    ]);
  });
});

describe("compareSnapshots (properties)", () => {
  it("finds nothing between a recipe and itself, even resized", () => {
    fc.assert(
      fc.property(arbSnapshot, fc.integer({ min: 1, max: 24 }), (s, servings) => {
        const resized = scale(s, servings);
        fc.pre(resized.ok);
        const c = compareSnapshots(s, (resized as { value: Snapshot }).value);
        expect(c.ok).toBe(true);
        if (!c.ok) return;
        expect(c.value.counts).toEqual({ added: 0, removed: 0, changed: 0, moved: 0 });
        expect([...c.value.ingredients, ...c.value.steps].every((r) => r.status === "same")).toBe(true);
      }),
    );
  });

  it("lists every item of either side exactly once, and each side's text comes back whole", () => {
    fc.assert(
      fc.property(arbSnapshot, arbSnapshot, (a, b) => {
        const c = compareSnapshots(a, b);
        fc.pre(c.ok);
        if (!c.ok) return;
        // Ingredients and steps separately: an id can be an ingredient on one side and a step on the other.
        const shownIngredients = c.value.ingredients.map((r) => r.id);
        const shownSteps = c.value.steps.map((r) => r.id);
        expect(new Set(shownIngredients).size).toBe(shownIngredients.length);
        expect(new Set(shownSteps).size).toBe(shownSteps.length);
        expect(new Set(shownIngredients)).toEqual(new Set([...a.ingredients, ...b.ingredients].map((i) => i.id)));
        expect(new Set(shownSteps)).toEqual(new Set([...a.steps, ...b.steps].map((s) => s.id)));
        // The newer recipe's steps, in its order, are the rows that are not taken out.
        expect(c.value.steps.filter((r) => r.status !== "removed").map((r) => r.id)).toEqual(b.steps.map((s) => s.id));
        for (const r of c.value.steps) {
          const old = a.steps.find((s) => s.id === r.id);
          const now = b.steps.find((s) => s.id === r.id);
          if (old) expect(textOf(r.text, "before")).toBe(old.text);
          if (now) expect(textOf(r.text, "after")).toBe(now.text);
        }
      }),
    );
  });
});

describe("loadComparison on the demo (web-ui compare)", () => {
  it("compares a variant with its parent's latest version by default", async () => {
    const page = await compare("r_healthy");
    expect([page.before.id, page.after.id]).toEqual(["v_lasagna_4", "v_healthy_1"]);
    const c = page.comparison;
    expect([c.titleBefore, c.titleAfter]).toEqual(["Grandma's lasagna", "Lighter lasagna"]);
    expect(row(c, "ing_spinach")?.status).toBe("added");
    expect(row(c, "ing_oil")?.status).toBe("added");
    expect(row(c, "ing_butter")?.status).toBe("removed");
    expect(row(c, "ing_flour")).toMatchObject({ status: "changed", amountChanged: true, before: { qty: { n: 1, d: 2 } }, after: { qty: { n: 1, d: 4 } } });
    // Grandma's v4 added a resting step that the variant does not have yet.
    expect(row(c, "step_rest")?.status).toBe("removed");
    expect(row(c, "ing_pasta")?.status).toBe("same");
  });

  it("puts a removed item back where it was", async () => {
    const c = (await compare("r_healthy")).comparison;
    const ids = c.ingredients.map((r) => r.id);
    expect(ids.indexOf("ing_butter")).toBe(ids.indexOf("ing_tomato") + 1);
    expect(c.steps.map((r) => r.id).at(-1)).toBe("step_rest");
  });

  it("for an original, compares the latest version with the one before", async () => {
    const page = await compare("r_lasagna");
    expect([page.before.id, page.after.id]).toEqual(["v_lasagna_3", "v_lasagna_4"]);
    expect(page.comparison.counts).toEqual({ added: 1, removed: 0, changed: 2, moved: 0 });
  });

  it("shows a moved step with its old number, and an edited step word by word", async () => {
    const moved = (await compare("r_lasagna", { before: "v_lasagna_2", after: "v_lasagna_3" })).comparison;
    expect(row(moved, "step_bechamel")).toMatchObject({ status: "same", number: 2, movedFrom: 3 });
    expect(moved.counts.moved).toBe(1);
    // Two versions apart: the edits saved on the way still say it was the béchamel that moved, not the sauce.
    const twoApart = (await compare("r_lasagna", { before: "v_lasagna_1", after: "v_lasagna_3" })).comparison;
    expect(twoApart.steps.filter((r) => r.movedFrom !== null).map((r) => r.id)).toEqual(["step_bechamel"]);
    const edited = (await compare("r_lasagna", { before: "v_lasagna_1", after: "v_lasagna_2" })).comparison;
    expect(row(edited, "step_bake")).toMatchObject({ status: "changed" });
    expect(row(edited, "step_preheat")).toMatchObject({ status: "added", number: 1 });
  });

  it("compares across the family, between two variants", async () => {
    const c = (await compare("r_vegan", { before: "v_kids_1", after: "v_vegan_1" })).comparison;
    expect(row(c, "ing_carrot")?.status).toBe("removed");
    expect(row(c, "ing_lentils")?.status).toBe("added");
    expect(row(c, "ing_onion")?.status).toBe("added");
  });

  it("rescales the older version first, so resizing alone is no change", async () => {
    const store = await seeded();
    const head = (await store.getVersion(SB, "r_lasagna", "v_lasagna_4"))!;
    const resized = scale(head.snapshot, 12);
    if (!resized.ok) throw new Error("scale");
    const c = compareSnapshots(head.snapshot, resized.value);
    expect(c.ok && c.value.rescaledFrom).toBe(6);
    expect(c.ok && c.value.counts).toEqual({ added: 0, removed: 0, changed: 0, moved: 0 });
  });

  it("offers every version of the family, and ignores versions from elsewhere", async () => {
    const page = await compare("r_kids", { before: "not-a-version", after: "v_kids_1" });
    expect(page.choices.map((g) => [g.recipeId, g.versions.length])).toEqual([
      ["r_lasagna", 4],
      ["r_healthy", 1],
      ["r_kids", 1],
      ["r_vegan", 1],
    ]);
    // An unknown "before" falls back to the version the chosen one was made from.
    expect(page.before.id).toBe("v_lasagna_3");
    expect(page.choices[0]!.versions.at(-1)).toMatchObject({ id: "v_lasagna_4", number: 4, latest: true });
  });

  it("is null for a recipe that is not there", async () => {
    expect(await loadComparison(await seeded(), SB, "r_nope")).toBeNull();
  });
});
