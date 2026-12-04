import { describe, expect, it } from "vitest";
import { applyOps, type Op, type Snapshot, type Version } from "../../src/engine";
import { STORE_LIMITS, type RecipeMeta, type RecipeStore } from "../../src/store";
import { lasagna } from "../engine/fixtures";
import { makeVersion } from "../engine/story";

/**
 * The rules every RecipeStore must keep. Run it against each implementation:
 *   describeRecipeStoreContract("InMemoryRecipeStore", () => new InMemoryRecipeStore());
 * (store-and-deploy requirements R1.1 to R1.5, R3.2, R3.4)
 */

const SB1 = "sandbox-aaaaaaaaaaaaaaaa";
const SB2 = "sandbox-bbbbbbbbbbbbbbbb";

const meta = (id: string, parent?: { recipeId: string; versionId: string }, createdAt = "2024-01-01T00:00:00Z"): RecipeMeta => ({
  id,
  name: `Recipe ${id}`,
  parentRecipeId: parent?.recipeId ?? null,
  parentVersionId: parent?.versionId ?? null,
  createdBy: "Nonna",
  createdAt,
});

let clock = 0;
const stamp = (): string => new Date(Date.UTC(2024, 0, 1) + ++clock * 1000).toISOString();

/** A version of `recipeId` made from `from`, with a simple edit so each one differs. */
function version(id: string, recipeId: string, parents: string[], from: Snapshot = lasagna, ops: Op[] = [{ type: "set_title", title: `Title ${id}` }]): Version {
  return makeVersion({ id, recipeId, parents, author: "Maria", createdAt: stamp(), from, ops });
}

export type StoreClock = { readonly now: () => number; readonly sandboxTtlMs: number };

/** `create` gets a clock and a lifetime when a test needs them, and must give a store that starts empty every time. */
export function describeRecipeStoreContract(name: string, create: (clock?: StoreClock) => RecipeStore): void {
  const withRecipe = async (store: RecipeStore, sandbox = SB1, recipeId = "r1", firstId = "v1") => {
    const first = version(firstId, recipeId, []);
    const made = await store.createRecipe(sandbox, meta(recipeId), first);
    if (!made.ok) throw new Error(made.error.message);
    return first;
  };

  describe(`${name}: RecipeStore contract`, () => {
    describe("creating and reading", () => {
      it("stores a recipe with its first version as the head", async () => {
        const store = create();
        const first = await withRecipe(store);
        expect(await store.getRecipe(SB1, "r1")).toEqual(meta("r1"));
        expect(await store.getHead(SB1, "r1")).toBe("v1");
        expect(await store.getVersion(SB1, "r1", "v1")).toEqual(first);
        expect(await store.listVersions(SB1, "r1")).toEqual([first]);
        expect(await store.listRecipes(SB1)).toEqual([meta("r1")]);
      });

      it("returns null or empty for things that do not exist", async () => {
        const store = create();
        expect(await store.getRecipe(SB1, "nope")).toBeNull();
        expect(await store.getHead(SB1, "nope")).toBeNull();
        expect(await store.getVersion(SB1, "nope", "v1")).toBeNull();
        expect(await store.listVersions(SB1, "nope")).toEqual([]);
        expect(await store.listRecipes(SB1)).toEqual([]);
      });

      it("only finds a version under the recipe it belongs to", async () => {
        const store = create();
        await withRecipe(store, SB1, "r1", "v1");
        await withRecipe(store, SB1, "r2", "w1");
        expect(await store.getVersion(SB1, "r2", "v1")).toBeNull();
        expect(await store.getVersion(SB1, "r1", "w1")).toBeNull();
      });

      it("lists recipes oldest first, ties by id", async () => {
        const store = create();
        for (const [id, at] of [["c", "2024-01-03T00:00:00Z"], ["a", "2024-01-02T00:00:00Z"], ["b", "2024-01-02T00:00:00Z"]] as const) {
          const r = await store.createRecipe(SB1, meta(id, undefined, at), version(`v_${id}`, id, []));
          expect(r.ok).toBe(true);
        }
        expect((await store.listRecipes(SB1)).map((r) => r.id)).toEqual(["a", "b", "c"]);
      });

      it("rejects a recipe that is malformed or does not match its first version", async () => {
        const store = create();
        const first = version("v1", "r1", []);
        expect(await store.createRecipe(SB1, { ...meta("r1"), name: "" }, first)).toMatchObject({ ok: false, error: { code: "invalid" } });
        expect(await store.createRecipe(SB1, meta("r1"), { ...first, author: "" })).toMatchObject({ ok: false, error: { code: "invalid" } });
        expect(await store.createRecipe(SB1, meta("other"), first)).toMatchObject({ ok: false, error: { code: "invalid" } });
        expect(await store.createRecipe(SB1, meta("r1"), { ...first, parents: ["x"] })).toMatchObject({ ok: false, error: { code: "invalid" } });
        expect(await store.listRecipes(SB1)).toEqual([]);
      });

      it("rejects a second recipe or version with an id that is taken", async () => {
        const store = create();
        await withRecipe(store);
        expect(await store.createRecipe(SB1, meta("r1"), version("v9", "r1", []))).toMatchObject({ ok: false, error: { code: "duplicate_recipe" } });
        expect(await store.createRecipe(SB1, meta("r2"), version("v1", "r2", []))).toMatchObject({ ok: false, error: { code: "duplicate_version" } });
        expect(await store.listRecipes(SB1)).toHaveLength(1);
        expect(await store.getRecipe(SB1, "r2")).toBeNull();
      });
    });

    describe("variants", () => {
      it("a variant's first version has its source version as its only parent", async () => {
        const store = create();
        const base = await withRecipe(store);
        const first = version("h1", "r_h", ["v1"], base.snapshot);
        const made = await store.createRecipe(SB1, meta("r_h", { recipeId: "r1", versionId: "v1" }), first);
        expect(made.ok).toBe(true);
        expect(await store.getRecipe(SB1, "r_h")).toMatchObject({ parentRecipeId: "r1", parentVersionId: "v1" });
        expect(await store.getHead(SB1, "r_h")).toBe("h1");
        expect(await store.getVersion(SB1, "r1", "h1")).toBeNull();
      });

      it("refuses a variant whose source does not exist, or whose parents do not match", async () => {
        const store = create();
        const base = await withRecipe(store);
        const link = { recipeId: "r1", versionId: "v1" };
        const bad = [
          [meta("a", { recipeId: "r1", versionId: "nope" }), version("a1", "a", ["nope"], base.snapshot)],
          [meta("b", { recipeId: "nope", versionId: "v1" }), version("b1", "b", ["v1"], base.snapshot)],
          [meta("c", { recipeId: "r1", versionId: "v1" }), version("c1", "c", [], base.snapshot)],
          [meta("d", link), version("d1", "d", ["v1", "v1x"], base.snapshot)],
        ] as const;
        for (const [m, v] of bad) expect(await store.createRecipe(SB1, m, v), m.id).toMatchObject({ ok: false, error: { code: "invalid" } });
        expect(await store.listRecipes(SB1)).toHaveLength(1);
      });

      it("a variant's source must belong to the recipe named as its parent", async () => {
        const store = create();
        await withRecipe(store, SB1, "r1", "v1");
        await withRecipe(store, SB1, "r2", "w1");
        const r = await store.createRecipe(SB1, meta("x", { recipeId: "r2", versionId: "v1" }), version("x1", "x", ["v1"]));
        expect(r).toMatchObject({ ok: false, error: { code: "invalid" } });
      });
    });

    describe("saving versions", () => {
      it("appends a version and moves the head", async () => {
        const store = create();
        const first = await withRecipe(store);
        const second = version("v2", "r1", ["v1"], first.snapshot);
        expect(await store.saveVersion(SB1, second, "v1")).toEqual({ ok: true, value: undefined });
        expect(await store.getHead(SB1, "r1")).toBe("v2");
        expect(await store.getVersion(SB1, "r1", "v2")).toEqual(second);
        expect((await store.listVersions(SB1, "r1")).map((v) => v.id)).toEqual(["v1", "v2"]);
      });

      it("keeps saving down a chain", async () => {
        const store = create();
        let previous = await withRecipe(store);
        for (let i = 2; i <= 6; i++) {
          const next = version(`v${i}`, "r1", [previous.id], previous.snapshot);
          expect((await store.saveVersion(SB1, next, previous.id)).ok).toBe(true);
          previous = next;
        }
        expect(await store.getHead(SB1, "r1")).toBe("v6");
        expect((await store.listVersions(SB1, "r1")).map((v) => v.id)).toEqual(["v1", "v2", "v3", "v4", "v5", "v6"]);
      });

      it("lists versions oldest first by time, ties by id", async () => {
        const store = create();
        const first = await withRecipe(store);
        const at = "2030-01-01T00:00:00Z";
        const b = makeVersion({ id: "b", recipeId: "r1", parents: ["v1"], author: "M", createdAt: at, from: first.snapshot, ops: [{ type: "set_title", title: "B" }] });
        const c = makeVersion({ id: "a", recipeId: "r1", parents: ["b"], author: "M", createdAt: at, from: b.snapshot, ops: [{ type: "set_title", title: "A" }] });
        await store.saveVersion(SB1, b, "v1");
        await store.saveVersion(SB1, c, "b");
        expect((await store.listVersions(SB1, "r1")).map((v) => v.id)).toEqual(["v1", "a", "b"]);
      });

      it("fails with head_moved, and changes nothing, when the head is not the one expected (R1.3)", async () => {
        const store = create();
        const first = await withRecipe(store);
        const v2 = version("v2", "r1", ["v1"], first.snapshot);
        await store.saveVersion(SB1, v2, "v1");

        const stale = version("v3", "r1", ["v1"], first.snapshot);
        const r = await store.saveVersion(SB1, stale, "v1");
        expect(r).toMatchObject({ ok: false, error: { code: "head_moved", headId: "v2" } });
        expect(await store.getHead(SB1, "r1")).toBe("v2");
        expect(await store.getVersion(SB1, "r1", "v3")).toBeNull();
        expect(await store.listVersions(SB1, "r1")).toHaveLength(2);
      });

      it("lets exactly one of several simultaneous saves win", async () => {
        const store = create();
        const first = await withRecipe(store);
        const attempts = Array.from({ length: 6 }, (_, i) => version(`c${i}`, "r1", ["v1"], first.snapshot));
        const results = await Promise.all(attempts.map((v) => store.saveVersion(SB1, v, "v1")));
        expect(results.filter((r) => r.ok)).toHaveLength(1);
        for (const r of results.filter((x) => !x.ok)) expect(r).toMatchObject({ error: { code: "head_moved" } });
        const winner = attempts.find((_, i) => results[i]!.ok)!;
        expect(await store.getHead(SB1, "r1")).toBe(winner.id);
        expect(await store.listVersions(SB1, "r1")).toHaveLength(2);
      });

      it("needs the recipe to exist", async () => {
        const store = create();
        expect(await store.saveVersion(SB1, version("v2", "ghost", ["v1"]), "v1")).toMatchObject({ ok: false, error: { code: "recipe_not_found" } });
      });

      it("refuses a version that is not made from the head it was based on", async () => {
        const store = create();
        const first = await withRecipe(store);
        const wrongParent = version("v2", "r1", ["v0"], first.snapshot);
        expect(await store.saveVersion(SB1, wrongParent, "v1")).toMatchObject({ ok: false, error: { code: "invalid" } });
        const noParent = version("v3", "r1", [], first.snapshot);
        expect(await store.saveVersion(SB1, noParent, "v1")).toMatchObject({ ok: false, error: { code: "invalid" } });
        expect(await store.listVersions(SB1, "r1")).toHaveLength(1);
      });

      it("refuses a malformed version", async () => {
        const store = create();
        const first = await withRecipe(store);
        const v2 = version("v2", "r1", ["v1"], first.snapshot);
        expect(await store.saveVersion(SB1, { ...v2, author: "" }, "v1")).toMatchObject({ ok: false, error: { code: "invalid" } });
        expect(await store.saveVersion(SB1, { ...v2, snapshot: { ...v2.snapshot, servings: 0 } }, "v1")).toMatchObject({ ok: false, error: { code: "invalid" } });
        expect(await store.listVersions(SB1, "r1")).toHaveLength(1);
      });

      it("refuses a version id that is already used, in this recipe or another", async () => {
        const store = create();
        const first = await withRecipe(store, SB1, "r1", "v1");
        await withRecipe(store, SB1, "r2", "w1");
        const v2 = version("v2", "r1", ["v1"], first.snapshot);
        await store.saveVersion(SB1, v2, "v1");
        expect(await store.saveVersion(SB1, version("v1", "r1", ["v2"], first.snapshot), "v2")).toMatchObject({ ok: false, error: { code: "duplicate_version" } });
        expect(await store.saveVersion(SB1, version("w1", "r1", ["v2"], first.snapshot), "v2")).toMatchObject({ ok: false, error: { code: "duplicate_version" } });
        expect(await store.getHead(SB1, "r1")).toBe("v2");
        expect(await store.listVersions(SB1, "r1")).toHaveLength(2);
      });

      it("an update from the parent recipe has two parents, the second in another recipe", async () => {
        const store = create();
        const base = await withRecipe(store, SB1, "r1", "v1");
        const h1 = version("h1", "r_h", ["v1"], base.snapshot);
        await store.createRecipe(SB1, meta("r_h", { recipeId: "r1", versionId: "v1" }), h1);
        const v2 = version("v2", "r1", ["v1"], base.snapshot);
        await store.saveVersion(SB1, v2, "v1");

        const update = version("h2", "r_h", ["h1", "v2"], h1.snapshot);
        expect(await store.saveVersion(SB1, update, "h1")).toMatchObject({ ok: true });
        expect((await store.getVersion(SB1, "r_h", "h2"))?.parents).toEqual(["h1", "v2"]);

        const dangling = version("h3", "r_h", ["h2", "does_not_exist"], h1.snapshot);
        expect(await store.saveVersion(SB1, dangling, "h2")).toMatchObject({ ok: false, error: { code: "invalid" } });
        expect(await store.getHead(SB1, "r_h")).toBe("h2");
      });
    });

    describe("versions are immutable (R1.2)", () => {
      it("has no way to change or delete a version", () => {
        const store = create() as unknown as Record<string, unknown>;
        for (const name of ["updateVersion", "deleteVersion", "removeVersion", "editVersion", "putVersion", "deleteRecipe", "updateRecipe"]) {
          expect(store[name], name).toBeUndefined();
        }
      });

      it("returns copies: changing what you got changes nothing stored", async () => {
        const store = create();
        const first = await withRecipe(store);
        const got = (await store.getVersion(SB1, "r1", "v1"))!;
        got.snapshot.title = "Vandalised";
        got.snapshot.ingredients.pop();
        (await store.listVersions(SB1, "r1"))[0]!.author = "Vandal";
        (await store.getRecipe(SB1, "r1"))!.name = "Vandalised";
        (await store.listRecipes(SB1))[0]!.name = "Vandalised";
        expect(await store.getVersion(SB1, "r1", "v1")).toEqual(first);
        expect(await store.getRecipe(SB1, "r1")).toEqual(meta("r1"));
      });

      it("keeps copies: changing what you saved afterwards changes nothing stored", async () => {
        const store = create();
        const first = await withRecipe(store);
        const v2 = version("v2", "r1", ["v1"], first.snapshot);
        const expected = structuredClone(v2);
        await store.saveVersion(SB1, v2, "v1");
        v2.snapshot.title = "Changed after saving";
        v2.snapshot.steps.length = 0;
        expect(await store.getVersion(SB1, "r1", "v2")).toEqual(expected);
      });

      it("a saved version reads back exactly, including ops and a note on an ingredient", async () => {
        const store = create();
        const first = await withRecipe(store);
        const richer = makeVersion({
          id: "v2", recipeId: "r1", parents: ["v1"], author: "Maria", createdAt: stamp(), from: first.snapshot,
          ops: [
            { type: "swap_ingredient", removeId: "ing_butter", add: { id: "ing_oil", name: "olive oil", qty: { n: 67, d: 100 }, unit: "tbsp", note: "extra virgin" } },
            { type: "move_step", id: "step_bake", afterId: null },
          ],
        });
        await store.saveVersion(SB1, richer, "v1");
        expect(await store.getVersion(SB1, "r1", "v2")).toEqual(richer);
        const replay = applyOps(first.snapshot, richer.ops);
        expect(replay).toMatchObject({ ok: true });
      });
    });

    describe("sandboxes (R1.4)", () => {
      it("keeps each visitor's data apart, even with the same ids", async () => {
        const store = create();
        await withRecipe(store, SB1);
        expect(await store.getRecipe(SB2, "r1")).toBeNull();
        expect(await store.listRecipes(SB2)).toEqual([]);
        const other = version("v1", "r1", []);
        expect((await store.createRecipe(SB2, { ...meta("r1"), name: "Visitor two" }, other)).ok).toBe(true);
        expect((await store.getRecipe(SB1, "r1"))?.name).toBe("Recipe r1");
        expect((await store.getRecipe(SB2, "r1"))?.name).toBe("Visitor two");

        const v2 = version("v2", "r1", ["v1"]);
        await store.saveVersion(SB2, v2, "v1");
        expect(await store.getHead(SB1, "r1")).toBe("v1");
        expect(await store.getHead(SB2, "r1")).toBe("v2");
      });

      it("a head in one sandbox does not block saving in another", async () => {
        const store = create();
        const a = await withRecipe(store, SB1);
        await withRecipe(store, SB2);
        expect((await store.saveVersion(SB1, version("v2", "r1", ["v1"], a.snapshot), "v1")).ok).toBe(true);
        expect((await store.saveVersion(SB2, version("v3", "r1", ["v1"], a.snapshot), "v1")).ok).toBe(true);
      });

      it("resetting removes that visitor's data only, and the ids can be used again", async () => {
        const store = create();
        await withRecipe(store, SB1);
        await withRecipe(store, SB2);
        await store.resetSandbox(SB1);
        expect(await store.listRecipes(SB1)).toEqual([]);
        expect(await store.getHead(SB1, "r1")).toBeNull();
        expect(await store.getVersion(SB1, "r1", "v1")).toBeNull();
        expect(await store.listRecipes(SB2)).toHaveLength(1);
        await expect(withRecipe(store, SB1)).resolves.toBeDefined();
      });

      it("resetting an empty or unknown sandbox is fine", async () => {
        await expect(create().resetSandbox(SB1)).resolves.toBeUndefined();
      });

      it("refuses malformed sandbox ids, which would otherwise end up in database keys", async () => {
        const store = create();
        for (const bad of ["", "short", "has space 123456789012", "a#b-0123456789012345", "x".repeat(65), "../etc/passwd-0000000"]) {
          await expect(store.getRecipe(bad, "r1"), bad).rejects.toThrow();
          await expect(store.resetSandbox(bad), bad).rejects.toThrow();
        }
      });
    });

    describe("expiry (R3.3)", () => {
      it("says a sandbox has expired once its lifetime has passed since its first write, and not before", async () => {
        let t = Date.now();
        const store = create({ now: () => t, sandboxTtlMs: 60_000 });
        const iso = (ms: number) => new Date(ms).toISOString();
        expect(await store.isExpired(SB1, iso(t))).toBe(false); // nothing there yet
        await withRecipe(store);
        const started = t;
        t += 30_000;
        const first = (await store.getVersion(SB1, "r1", "v1"))!;
        await store.saveVersion(SB1, version("v2", "r1", ["v1"], first.snapshot), "v1"); // a later write does not extend it
        expect(await store.isExpired(SB1, iso(started + 59_999))).toBe(false);
        expect(await store.isExpired(SB1, iso(started + 60_000))).toBe(true);
        expect(await store.isExpired(SB2, iso(started + 60_000))).toBe(false);
      });

      it("starts the clock again after a reset", async () => {
        let t = Date.now();
        const store = create({ now: () => t, sandboxTtlMs: 60_000 });
        await withRecipe(store);
        t += 120_000;
        expect(await store.isExpired(SB1, new Date(t).toISOString())).toBe(true);
        await store.resetSandbox(SB1);
        expect(await store.isExpired(SB1, new Date(t).toISOString())).toBe(false);
        await withRecipe(store);
        expect(await store.isExpired(SB1, new Date(t + 59_999).toISOString())).toBe(false);
      });
    });

    describe("limits (R3.4)", () => {
      it(`holds at most ${STORE_LIMITS.maxRecipes} recipes`, async () => {
        const store = create();
        for (let i = 0; i < STORE_LIMITS.maxRecipes; i++) {
          const r = await store.createRecipe(SB1, meta(`r${i}`), version(`v${i}`, `r${i}`, []));
          if (!r.ok) throw new Error(r.error.message);
        }
        const over = await store.createRecipe(SB1, meta("extra"), version("vextra", "extra", []));
        expect(over).toMatchObject({ ok: false, error: { code: "limit_reached" } });
        expect(await store.listRecipes(SB1)).toHaveLength(STORE_LIMITS.maxRecipes);
        expect((await store.createRecipe(SB2, meta("extra"), version("vextra", "extra", []))).ok).toBe(true);
      });

      it(`holds at most ${STORE_LIMITS.maxVersions} versions`, async () => {
        const store = create();
        let previous = await withRecipe(store);
        for (let i = 2; i <= STORE_LIMITS.maxVersions; i++) {
          const next = version(`v${i}`, "r1", [previous.id], previous.snapshot, []);
          const r = await store.saveVersion(SB1, next, previous.id);
          if (!r.ok) throw new Error(`save ${i}: ${r.error.message}`);
          previous = next;
        }
        const over = version("one_too_many", "r1", [previous.id], previous.snapshot);
        expect(await store.saveVersion(SB1, over, previous.id)).toMatchObject({ ok: false, error: { code: "limit_reached" } });
        expect(await store.getHead(SB1, "r1")).toBe(previous.id);
        expect(await store.listVersions(SB1, "r1")).toHaveLength(STORE_LIMITS.maxVersions);
      });
    });
  });
}
