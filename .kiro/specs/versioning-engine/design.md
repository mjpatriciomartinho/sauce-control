# Versioning engine: design

## Data model

```ts
type Rational = { n: number; d: number };            // reduced, d > 0, safe integers

type Ingredient = { id: string; name: string; qty: Rational; unit: string; note?: string };
type Step       = { id: string; text: string };

type Snapshot = {
  title: string;
  servings: number;                                  // positive integer
  ingredients: Ingredient[];                         // display order
  steps: Step[];                                     // order is data
};

type Version = {
  id: string;
  recipeId: string;
  parents: string[];                                 // 0 root, 1 normal, 2 update-from-parent
  author: string;
  createdAt: string;                                 // ISO, supplied by caller
  snapshot: Snapshot;
  ops: Op[];                                         // what produced it (for history, not for merging)
};
```

Rationals are safe-integer pairs. Servings are integers, so scale factors `new/old` are exact. If an intermediate value exceeds the safe-integer range, the engine returns an error instead of rounding.

Decimal input like `0.67` is parsed as the exact rational `67/100`. The display formatter turns it into `⅔`. Stored value stays `67/100`.

## Ops

Discriminated union on `type`. Examples:

```ts
{ type: "set_quantity", id, qty }
{ type: "swap_ingredient", removeId, add: { id, name, qty, unit } }
{ type: "move_step", id, afterId: string | null }
{ type: "set_servings", servings }
```

- `applyOps(snapshot, ops) -> Result<Snapshot, OpError>` validates all ids first, then applies in order.
- `describe(op, before) -> string` uses the snapshot to name things: "Swap butter for olive oil", "Use ½ onion instead of 1".
- New ids come from the caller (the op carries them), so the engine has no randomness.
- The AI route produces ops. The engine validates them. The UI shows `describe(...)` for each, and the user approves.

## Diff

`diff(a, b)`:
1. Rescale `b` to `a.servings`.
2. Ingredients: match by id. Missing in `b` gives `remove_ingredient`. Missing in `a` gives `add_ingredient`. Same id with different fields gives the per-field ops.
3. Steps: match by id, same as ingredients. Order is handled by emitting `move_step` for steps whose relative order against the longest common subsequence of ids differs.
4. Title gives `set_title`. Servings is not diffed, because rescaling removes it. The merge handles it separately.

## Three-way merge

`merge(base, mine, theirs)` and `mergeWithDecisions(base, mine, theirs, decisions)`. "Mine" is the variant, "theirs" is the parent.

1. Rescale `mine` and `theirs` to `base.servings`. Remember each side's original servings.
2. Match items by id, per item and per field. The merge works on the snapshots directly, not through `diff`:
   - changed on one side only: take that side. Same change on both: take it once.
   - changed differently on both sides: clash.
   - removed on one side and untouched on the other: removed. Removed on one side and changed on the other: clash (`<id>:presence`).
   - an item that exists on one side only, and not in the base, is an addition and is kept. Two sides adding the same id with different content clash.
3. Fields: ingredient `name`, `amount` and `note`; step `text`; recipe `title` and `servings`. **Quantity and unit are one field, `amount`**, so a new quantity from one side never combines with a new unit from the other ("2" plus "g" instead of "2 cup").
4. Servings: one side changed them, take that. Both changed them differently: `recipe:servings` clash. After deciding, the merged quantities are rescaled to the final servings.
5. Order: see below.
6. The result is validated with `parseSnapshot`. A failure (for example one id used for an ingredient on one side and a step on the other) is an `invalid_result` error, never a broken recipe.
7. Clashes are sorted by id. Swapping mine and theirs gives the same clashes with the sides swapped.

`mergeWithDecisions` takes a decision per clash id and returns the snapshot plus every clash found, decided or not. A clash without a decision keeps mine. `merge` is `mergeWithDecisions` with no decisions, reported as `clean` or `clashes(list, partial)`.

### Order (steps, and ingredients' display order)

`mergeSequence(base, mine, theirs, survivors, choice)` in `merge/sequence.ts`:

1. Only base items that both sides still have are used to judge reordering, so the answer does not depend on how other clashes are decided.
2. Neither side reordered: base order. One side reordered: that side's order. Both reordered the same way: that order.
3. **Both reordered differently: one `steps:order` clash** for the whole list, not one per step. "Keep mine" takes the variant's order, "take parent's" takes the parent's. This is simpler to explain to a cook than per-step neighbour logic, and it cannot produce a blend of two orders that neither person wrote.
4. Everything else (added steps, and base items kept by a clash decision but missing from the chosen order) is placed right after its nearest preceding neighbour that is in the result, in the list it came from. Items placed after the same neighbour are ordered by id, so the result is the same whichever side is "mine".
5. Ingredient order never clashes. Nothing reorders ingredients, so it only reflects adds and removes, and mine's order wins on a tie.

Ingredient order is not tracked as data: `canonicalize` sorts ingredients by id so tests can compare recipes that differ only in display order.

## Clash model

```ts
type Clash = {
  id: string;                       // `<entityId>:<field>`, `<entityId>:presence`, `recipe:title`, `recipe:servings`, `steps:order`
  kind: "field" | "removed_vs_edited" | "step_order" | "servings";
  entityId?: string;
  field?: string;                   // "name" | "amount" | "note" | "text" | "title" | "servings"
  mine: string;                     // display text for the variant's side
  theirs: string;                   // display text for the parent's side
  description: string;              // one plain-English sentence, "you" = the variant, "the parent"
};
```

Ids never contain ":" so clash ids cannot collide with item ids. `resolve` (task 11) checks that every clash has a decision and that no decision names an unknown clash, then calls `mergeWithDecisions`.

## Resolving clashes and saving an update

- `resolve(base, mine, theirs, decisions)` validates `decisions` (untrusted: a record of clash id to `keep_mine` or `take_parents`), re-runs the merge from the three snapshots, and returns the finished recipe. It fails with `decisions_mismatch` (listing `missing` and `unknown` clash ids) unless every clash has exactly one decision. A client can send choices, never a recipe.
- `createUpdateVersion({ id, author, createdAt, mine, theirs, snapshot })` builds the new version: `parents = [mine.id, theirs.id]`, `recipeId = mine.recipeId`, and `ops = opsBetween(mine.snapshot, snapshot)`. `opsBetween` is the diff plus a final `set_servings` if the servings changed, so replaying the ops on the variant's version gives the saved recipe. If that list would exceed `LIMITS.maxOps` it is recorded as empty.
- `prepareUpdate(graph, mineId, theirsId)` finds the merge base and runs `merge`. It returns `{ base, upToDate, result }`. `upToDate` means the variant already contains the parent version.
- `finishUpdate(graph, mineId, theirsId, decisions, { id, author, createdAt })` is `prepareUpdate`, then `resolve`, then `createUpdateVersion`. It fails with `up_to_date` when there is nothing to take in. The caller stores the version.
- `pendingVersions(graph, mineHead, theirsHead)` lists what the parent has that the variant lacks, oldest first. Its length is the "update available" count.

## History and blame

- `buildGraph(versions)` indexes versions by id and rejects duplicates, parents that are not loaded, and cycles. A variant's first version has its source version (in the parent recipe) as its parent, so one graph spans a whole family. Load the versions of the recipe and of every ancestor recipe.
- `mergeBase(graph, a, b)`: take the common ancestors (a version counts as its own ancestor), drop any that descend from another common ancestor, then pick the latest by time and the smallest id on a tie. Dropping descendants first means a wrong clock cannot make an older ancestor win. Returns null for unrelated histories.
- `blame(graph, versionId, entityId)`: walk back through parents that still contain the item. A version none of whose parents contain it introduced it. If several walks end in different introductions (two parents that each added the same id), the earliest wins. Because variants copy ids from their parent, a variant's blame passes into the parent recipe's history with no extra bookkeeping. An item removed and added again is credited to the later addition, because the walk cannot cross the version where it was missing.
- `blameAll(graph, versionId)` gives blame for every ingredient and step in a version, keyed by id.
- `familyTree(graph)` groups versions by recipe. A recipe's first version has no parent in the same recipe: none at all (an original) or its source version in another recipe (a variant). Nodes carry the parent recipe, the version it was forked from, its versions oldest first, and its child recipes. `familyRoot(tree, recipeId)` climbs to the original.

## Display formatting

`formatQty(q: Rational) -> string`. Find the nearest value among the culinary fractions (including mixed numbers). If the distance is at most 0.03, show the fraction. Otherwise show a decimal with up to 2 places. Pure, with no effect on stored values.

## Test strategy

- fast-check arbitraries: `arbRational`, `arbSnapshot` (up to 8 ingredients and 8 steps), `arbOps(snapshot)`, which only generates ops valid for the given snapshot.
- Properties P1 to P14 from the requirements, each in its own test with a descriptive name.
- Example tests for the demo story: the lasagna base, a healthier variant, a parent change, then an update with one clash.
- Golden tests for `describe` and `formatQty`.

## Risks

| Risk | Mitigation |
|---|---|
| Step-order merge gives odd results | Both sides reordering differently is a single clash. Property P11 and examples cover the rest. |
| Rational overflow after many scalings | Return an error. Scaling always starts from the stored value, never from a rounded one. |
| AI invents ids | Validate all ids before showing the preview. |
| Unit mismatch looks like a change (1 cup vs 240 ml) | Not handled yet: units are compared as written, so `diff` and `merge` report a change. Conversion within one dimension would need `diff` and `applyOps` to agree on equality, and is left out of the MVP. |
