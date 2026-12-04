import { applyOps, parseVersion, type Op, type Snapshot, type Version } from "../../src/engine";
import { lasagna } from "./fixtures";

/** Build a real version: the snapshot is the result of applying `ops` to `from`, and the whole thing is validated. */
export function makeVersion(args: {
  id: string;
  recipeId: string;
  parents: string[];
  author: string;
  createdAt: string;
  from: Snapshot;
  ops: Op[];
}): Version {
  const applied = applyOps(args.from, args.ops);
  if (!applied.ok) throw new Error(`story: ${args.id}: ${applied.error.message}`);
  const parsed = parseVersion({
    id: args.id,
    recipeId: args.recipeId,
    parents: args.parents,
    author: args.author,
    createdAt: args.createdAt,
    snapshot: applied.value,
    ops: args.ops,
  });
  if (!parsed.ok) throw new Error(`story: ${args.id}: ${JSON.stringify(parsed.error.issues)}`);
  return parsed.value;
}

/**
 * The demo story (also the seed for the app later):
 *
 *   v1 --- v2 --------- v3        Grandma's lasagna (Nonna). v3 is the parent's newer version.
 *           |  \
 *           |   h1                 "Lighter lasagna" (Maria), made from v2
 *           k1                     "Kids lasagna" (Sofia), made from v2
 *
 * v3 and h1 both change the flour (clash). v3 also changes the salt and adds a resting step (no clash with h1).
 * v3 and k1 both change the salt (clash).
 */
export function buildStory() {
  const v1 = makeVersion({ id: "v1", recipeId: "r_lasagna", parents: [], author: "Nonna", createdAt: "2019-03-02T10:00:00Z", from: lasagna, ops: [] });
  const v2 = makeVersion({
    id: "v2", recipeId: "r_lasagna", parents: ["v1"], author: "Nonna", createdAt: "2020-06-10T12:00:00Z", from: v1.snapshot,
    ops: [
      { type: "add_ingredient", ingredient: { id: "ing_nutmeg", name: "nutmeg", qty: { n: 1, d: 4 }, unit: "tsp" } },
      { type: "edit_step", id: "step_bake", text: "Bake at 180 C for 45 minutes." },
    ],
  });
  const h1 = makeVersion({
    id: "h1", recipeId: "r_healthy", parents: ["v2"], author: "Maria", createdAt: "2023-10-01T18:30:00Z", from: v2.snapshot,
    ops: [
      { type: "swap_ingredient", removeId: "ing_butter", add: { id: "ing_oil", name: "olive oil", qty: { n: 3, d: 1 }, unit: "tbsp" } },
      { type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 4 } },
      { type: "set_quantity", id: "ing_cheese", qty: { n: 150, d: 1 } },
      { type: "set_title", title: "Lighter lasagna" },
    ],
  });
  const k1 = makeVersion({
    id: "k1", recipeId: "r_kids", parents: ["v2"], author: "Sofia", createdAt: "2023-11-05T09:00:00Z", from: v2.snapshot,
    ops: [
      { type: "remove_ingredient", id: "ing_onion" },
      { type: "set_quantity", id: "ing_salt", qty: { n: 1, d: 2 } },
    ],
  });
  const v3 = makeVersion({
    id: "v3", recipeId: "r_lasagna", parents: ["v2"], author: "Nonna", createdAt: "2024-02-14T16:00:00Z", from: v2.snapshot,
    ops: [
      { type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 2 } },
      { type: "set_quantity", id: "ing_salt", qty: { n: 2, d: 1 } },
      { type: "add_step", step: { id: "step_rest", text: "Rest for 10 minutes before serving." }, afterId: "step_bake" },
    ],
  });
  return { v1, v2, h1, k1, v3, all: [v1, v2, h1, k1, v3] };
}
