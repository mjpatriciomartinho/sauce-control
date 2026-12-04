import { applyOps, parseVersion, type Op, type Result, type Snapshot, type Version, err, ok } from "../engine";
import type { RecipeStore } from "./recipe-store";
import type { RecipeMeta, SandboxId, StoreError } from "./types";

/**
 * The demo every visitor starts with (store-and-deploy R2). Fixed ids and times, so it is the same every time.
 *
 *   Grandma's lasagna (Nonna)   v1 --- v2 --- v3 --------- v4
 *                                              |  \  \
 *   Lighter lasagna (Maria)                    h1  \  \
 *   Lasagna for the kids (Sofia)                    k1  \
 *   Vegan lasagna (Luca)                                g1
 *
 * - v3 reorders a step (Zia Rosa), so there is a move to see in the history.
 * - Each variant adds something the original never had (spinach, carrot, lentils, oat milk), for "who added this?".
 * - v4 comes AFTER the variants were made. Updating from it gives:
 *     Lighter: salt and a new resting step come in by themselves, and the flour clashes (both changed it).
 *     Kids:    flour and the resting step come in by themselves, and the salt clashes.
 *     Vegan:   everything comes in by itself, no clash.
 */

/** The people the demo's history is written by, and who a visitor can pretend to be. */
export const SEED_FAMILY = ["Nonna", "Zia Rosa", "Maria", "Sofia", "Luca"] as const;

export const SEED_RECIPE_IDS = ["r_lasagna", "r_healthy", "r_kids", "r_vegan"] as const;

/** The last thing seeding does. If this version exists, seeding finished. */
export const SEED_MARKER = { recipeId: "r_lasagna", versionId: "v_lasagna_4" } as const;

export type SeedStep =
  | { readonly kind: "create"; readonly recipe: RecipeMeta; readonly version: Version }
  | { readonly kind: "save"; readonly version: Version; readonly expectedHeadId: string };

const qty = (n: number, d = 1) => ({ n, d });

const BASE: Snapshot = {
  title: "Grandma's lasagna",
  servings: 6,
  ingredients: [
    { id: "ing_pasta", name: "lasagna sheets", qty: qty(12), unit: "" },
    { id: "ing_beef", name: "ground beef", qty: qty(500), unit: "g" },
    { id: "ing_onion", name: "onion", qty: qty(1), unit: "" },
    { id: "ing_tomato", name: "crushed tomatoes", qty: qty(800), unit: "g" },
    { id: "ing_butter", name: "butter", qty: qty(50), unit: "g" },
    { id: "ing_flour", name: "flour", qty: qty(1, 3), unit: "cup" },
    { id: "ing_milk", name: "milk", qty: qty(500), unit: "ml" },
    { id: "ing_cheese", name: "mozzarella", qty: qty(250), unit: "g", note: "grated" },
    { id: "ing_salt", name: "salt", qty: qty(1), unit: "tsp" },
  ],
  steps: [
    { id: "step_sauce", text: "Brown the beef and onion, add the tomatoes and simmer for 30 minutes." },
    { id: "step_bechamel", text: "Melt the butter, whisk in the flour, then the milk, until thick." },
    { id: "step_layer", text: "Layer sauce, sheets, bechamel and cheese. Repeat." },
    { id: "step_bake", text: "Bake at 180 C for 40 minutes." },
  ],
};

/** A version made by applying `ops` to `from`. Throws if the seed itself is wrong: that is a bug, caught by tests. */
function made(args: { id: string; recipeId: string; parents: string[]; author: string; createdAt: string; from: Snapshot; ops: Op[] }): Version {
  const applied = applyOps(args.from, args.ops);
  if (!applied.ok) throw new Error(`seed ${args.id}: ${applied.error.message}`);
  const parsed = parseVersion({
    id: args.id, recipeId: args.recipeId, parents: args.parents, author: args.author,
    createdAt: args.createdAt, snapshot: applied.value, ops: args.ops,
  });
  if (!parsed.ok) throw new Error(`seed ${args.id}: ${JSON.stringify(parsed.error.issues)}`);
  return parsed.value;
}

const meta = (id: string, name: string, first: Version, parent?: { recipeId: string; versionId: string }): RecipeMeta => ({
  id,
  name,
  parentRecipeId: parent?.recipeId ?? null,
  parentVersionId: parent?.versionId ?? null,
  createdBy: first.author,
  createdAt: first.createdAt,
});

function buildSeed(): readonly SeedStep[] {
  const l1 = made({ id: "v_lasagna_1", recipeId: "r_lasagna", parents: [], author: "Nonna", createdAt: "2019-03-02T10:00:00Z", from: BASE, ops: [] });
  const l2 = made({
    id: "v_lasagna_2", recipeId: "r_lasagna", parents: [l1.id], author: "Nonna", createdAt: "2020-06-10T12:00:00Z", from: l1.snapshot,
    ops: [
      { type: "add_ingredient", ingredient: { id: "ing_nutmeg", name: "nutmeg", qty: qty(1, 4), unit: "tsp" } },
      { type: "add_step", step: { id: "step_preheat", text: "Preheat the oven to 180 C." }, afterId: null },
      { type: "edit_step", id: "step_bake", text: "Bake for 45 minutes, until bubbling and golden." },
    ],
  });
  const l3 = made({
    id: "v_lasagna_3", recipeId: "r_lasagna", parents: [l2.id], author: "Zia Rosa", createdAt: "2021-11-20T18:00:00Z", from: l2.snapshot,
    ops: [
      { type: "move_step", id: "step_bechamel", afterId: "step_preheat" },
      { type: "set_note", id: "ing_tomato", note: "San Marzano, if you can" },
    ],
  });

  const healthy = made({
    id: "v_healthy_1", recipeId: "r_healthy", parents: [l3.id], author: "Maria", createdAt: "2023-10-01T18:30:00Z", from: l3.snapshot,
    ops: [
      { type: "swap_ingredient", removeId: "ing_butter", add: { id: "ing_oil", name: "olive oil", qty: qty(3), unit: "tbsp" } },
      { type: "set_quantity", id: "ing_flour", qty: qty(1, 4) },
      { type: "set_quantity", id: "ing_cheese", qty: qty(150) },
      { type: "set_quantity", id: "ing_onion", qty: qty(67, 100) },
      { type: "add_ingredient", ingredient: { id: "ing_spinach", name: "spinach", qty: qty(200), unit: "g", note: "fresh" } },
      { type: "set_title", title: "Lighter lasagna" },
    ],
  });
  const kids = made({
    id: "v_kids_1", recipeId: "r_kids", parents: [l3.id], author: "Sofia", createdAt: "2023-11-05T09:00:00Z", from: l3.snapshot,
    ops: [
      { type: "remove_ingredient", id: "ing_onion" },
      { type: "set_quantity", id: "ing_salt", qty: qty(1, 2) },
      { type: "add_ingredient", ingredient: { id: "ing_carrot", name: "grated carrot", qty: qty(100), unit: "g" } },
      { type: "set_title", title: "Lasagna for the kids" },
    ],
  });
  const vegan = made({
    id: "v_vegan_1", recipeId: "r_vegan", parents: [l3.id], author: "Luca", createdAt: "2023-12-12T20:15:00Z", from: l3.snapshot,
    ops: [
      { type: "swap_ingredient", removeId: "ing_beef", add: { id: "ing_lentils", name: "brown lentils, cooked", qty: qty(400), unit: "g" } },
      { type: "swap_ingredient", removeId: "ing_butter", add: { id: "ing_oil_vegan", name: "olive oil", qty: qty(3), unit: "tbsp" } },
      { type: "swap_ingredient", removeId: "ing_milk", add: { id: "ing_oatmilk", name: "oat milk", qty: qty(500), unit: "ml" } },
      { type: "swap_ingredient", removeId: "ing_cheese", add: { id: "ing_vegan_cheese", name: "vegan mozzarella", qty: qty(250), unit: "g", note: "grated" } },
      { type: "set_title", title: "Vegan lasagna" },
    ],
  });

  // The parent improves AFTER the variants were made.
  const l4 = made({
    id: SEED_MARKER.versionId, recipeId: "r_lasagna", parents: [l3.id], author: "Nonna", createdAt: "2024-02-14T16:00:00Z", from: l3.snapshot,
    ops: [
      { type: "set_quantity", id: "ing_flour", qty: qty(1, 2) },
      { type: "set_quantity", id: "ing_salt", qty: qty(2) },
      { type: "add_step", step: { id: "step_rest", text: "Rest for 10 minutes before serving." }, afterId: "step_bake" },
    ],
  });

  const from = (v: Version) => ({ recipeId: v.recipeId, versionId: v.id });
  return [
    { kind: "create", recipe: meta("r_lasagna", "Grandma's lasagna", l1), version: l1 },
    { kind: "save", version: l2, expectedHeadId: l1.id },
    { kind: "save", version: l3, expectedHeadId: l2.id },
    { kind: "create", recipe: meta("r_healthy", "Lighter lasagna", healthy, from(l3)), version: healthy },
    { kind: "create", recipe: meta("r_kids", "Lasagna for the kids", kids, from(l3)), version: kids },
    { kind: "create", recipe: meta("r_vegan", "Vegan lasagna", vegan, from(l3)), version: vegan },
    { kind: "save", version: l4, expectedHeadId: l3.id },
  ];
}

/** The demo, in the order it must be written. Built once, from the data above. */
export const SEED: readonly SeedStep[] = buildSeed();

/**
 * Copy the demo into a visitor's sandbox, through the normal store calls so it passes the same checks as anything
 * else. Safe to run twice, or from two requests at once: a step that is already done is skipped, so a seeding that
 * stopped half way is finished by the next run.
 */
export async function seedSandbox(store: RecipeStore, sandbox: SandboxId): Promise<Result<void, StoreError>> {
  for (const step of SEED) {
    const recipeId = step.kind === "create" ? step.recipe.id : step.version.recipeId;
    if (await store.getVersion(sandbox, recipeId, step.version.id)) continue;

    const written = step.kind === "create" ? await store.createRecipe(sandbox, step.recipe, step.version) : await store.saveVersion(sandbox, step.version, step.expectedHeadId);
    if (written.ok) continue;
    // Someone else wrote the same step a moment ago (two requests seeding together): that is fine.
    if (await store.getVersion(sandbox, recipeId, step.version.id)) continue;
    return err(written.error);
  }
  return ok(undefined);
}

/** True when seeding finished in this sandbox. One read. */
export async function isSeeded(store: RecipeStore, sandbox: SandboxId): Promise<boolean> {
  return (await store.getVersion(sandbox, SEED_MARKER.recipeId, SEED_MARKER.versionId)) !== null;
}
