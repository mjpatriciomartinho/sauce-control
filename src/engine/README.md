# Versioning engine

Git ideas for recipes: versions, variants, merging a parent's changes into a variant, and "who added this?".

Pure TypeScript. No I/O, no clock, no randomness, no imports from `next`, AWS, `ai`, `store` or `app` (enforced by ESLint). **The caller supplies every id and timestamp.** Import from `src/engine` only; anything not exported from `index.ts` is internal.

A working end-to-end example, using only the public API, is `tests/engine/demo-story.test.ts`. Requirements and design: `.kiro/specs/versioning-engine/`.

## The model

| Thing | What it is |
|---|---|
| `Snapshot` | One recipe at one moment: `title`, `servings`, `ingredients[]`, `steps[]`. |
| `Ingredient` | `id`, `name`, `qty` (exact fraction), `unit` (`""` for a count), optional `note`. |
| `Step` | `id`, `text`. Step order is data. |
| `Rational` | `{ n, d }`, safe integers, reduced, `d > 0`. The only number type for quantities. |
| `Op` | One edit, aimed at an id: `set_quantity`, `swap_ingredient`, `move_step`, `set_servings`, and so on (13 kinds). |
| `Version` | An immutable save: `id`, `recipeId`, `parents` (0, 1, or 2 for an update), `author`, `createdAt`, `snapshot`, `ops`. |
| `VersionGraph` | All versions of a recipe and of every ancestor recipe, indexed by id. |

Rules every caller must keep:

- **Ids never change.** Ingredients and steps keep their id through edits, variants and merges. Ids are unique across ingredients and steps in one snapshot, and contain only letters, digits, `_` and `-` (ULIDs are fine). Create ids outside the engine.
- **Never rewrite a recipe, send ops.** Quantities are `Rational`, never floats. Parse user or model text with `parseDecimal("0.67")`, which gives exactly `67/100`.
- **Round only to display.** `formatQty(q)` is the only rounding: `67/100` shows as `⅔`, `3/2` as `1½`.
- **Versions are immutable.** Saving appends a version. Nothing edits or deletes one.
- **Ingredient order is not data.** New ingredients are appended and merges place them by a fixed rule. Use `canonicalize(snapshot)` to compare recipes that may differ only in display order.
- **Untrusted input goes through the parsers:** `parseSnapshot`, `parseVersion`, `parseOps`, and the `decisions` argument of `finishUpdate` (validated inside). For your own zod schemas at other boundaries, `parseWith(schema, input)` returns the same `invalid_model` error with every issue and its path.

## Errors

Expected failures come back as `{ ok: false, error }`, with a `code` to switch on and a `message` fit to show. Only programmer errors throw.

| Function | Error codes |
|---|---|
| `parseSnapshot`, `parseVersion`, `parseOps` | `invalid_model` with `issues: { path, message }[]` (path like `ingredients[2].qty.d`) |
| `applyOps`, `previewOps` | `unknown_id`, `duplicate_id`, `invalid_op`, `invalid_servings`, `overflow`, `invalid_result`, `too_many_ops`, plus `opIndex` |
| `scale`, `diff` | `invalid_servings`, `overflow` |
| `merge`, `mergeWithDecisions` | `overflow`, `invalid_result` |
| `resolve`, `finishUpdate` | the above, `invalid_model` (bad decisions), `decisions_mismatch` with `missing[]` and `unknown[]`, and for `finishUpdate` also `up_to_date` |
| `buildGraph`, `blame`, `mergeBase`, `prepareUpdate`, `pendingVersions` | `duplicate_version`, `missing_parent`, `cycle`, `unknown_version`, `unknown_entity`, `no_common_ancestor` |

`overflow` means a quantity became too large or too precise to store exactly. The engine reports it and never rounds.

## For the AI layer: ops in, preview out

The model returns edit operations, never a recipe. After you assign ids to new items and turn its decimal strings into `Rational`s, hand the ops over:

```ts
const ops = parseOps(candidate);                   // untrusted: shape, reduced fractions, at most 100 ops
if (!ops.ok) return retryOrFail(ops.error);

const preview = previewOps(version.snapshot, ops.value);
if (!preview.ok) return retryOrFail(preview.error);  // unknown id, duplicate id, over a limit, and so on
// preview.value.descriptions: plain English, one per op, written by the engine (never by the model)
// preview.value.snapshot:     the recipe as it would be, for the side-by-side view
```

`previewOps` is all-or-nothing and changes nothing. Descriptions are deterministic: `"Swap butter for 3 tbsp olive oil"`, `"Change flour from ⅓ cup to ¼ cup"`, `"Change servings from 6 to 12. All quantities are rescaled to match."`. To save, create a `Version` with `parents: [source.id]` and `ops` set to the ops the user kept (re-run `previewOps` on those first: a later op may depend on one that was removed). For a new variant, the first version's parent is the source version in the parent recipe.

## For the UI and server

Load versions with `buildGraph(versions)`. Include the versions of every ancestor recipe: a variant's first version points into its parent's history.

```ts
// Display
formatQty(item.qty)                                   // "½", "1⅓", "0.45"
scale(snapshot, 12)                                   // view at another size; exact. Saving a size is a set_servings op

// Who added this?
blame(graph, versionId, ingredientOrStepId)           // { versionId, recipeId, author, createdAt }
blameAll(graph, versionId)                            // Map of id -> Blame, for a whole recipe page

// Family tree and "update available"
familyTree(graph)                                     // nodes with parent recipe, versions, children
pendingVersions(graph, variantHead, parentHead)       // what the parent has that the variant lacks; length is the count

// Update from parent
const plan = prepareUpdate(graph, variantHead, parentHead);
//   plan.value.upToDate                                nothing to take in
//   plan.value.result.kind === "clean"                 save straight away
//   plan.value.result.kind === "clashes"               .clashes to ask about, .partial for a preview that keeps the variant's side
const saved = finishUpdate(graph, variantHead, parentHead, decisions, { id, author, createdAt });
//   decisions: { [clash.id]: "keep_mine" | "take_parents" }, exactly one per clash
//   saved.value is a Version with parents [variantHead, parentHead]. The caller stores it.
```

Each `Clash` has a stable `id`, display text for each side (`mine`, `theirs`) and a one-sentence `description` ("flour: you use ¼ cup, the parent uses ½ cup."). "Mine" is the variant, "theirs" is the parent.

To list the changes an update takes automatically, in plain English:

```ts
const mine = graph.get(variantHead)!.snapshot;
const changes = previewOps(mine, opsBetween(mine, plan.result.partial).value).value.descriptions;
```

`finishUpdate` recomputes the merge from stored versions. The client sends choices, never a recipe, so it cannot change the outcome. If the parent changed after the user opened the clash screen, the decisions no longer match and the call returns `decisions_mismatch`: show the screen again.

## Things the store and callers still own

- Checking the head did not move before appending a version (`head_moved`). The engine does not know about heads.
- Choosing ids and `createdAt` for new versions.
- Limits on how many recipes and versions a visitor may hold.

## Known limits

- Units compare as written: `1 cup` and `240 ml` count as a change. Conversion within one kind of unit is not implemented.
- A quantity and its unit are one field when merging, so a new quantity from one side and a new unit from the other is a clash.
- `opsBetween` records an empty list if the changes would not fit in one version (100 ops).
- Quantities are limited to safe integers (about 9 quadrillion). Beyond that the engine reports `overflow`.

## Commands

```
pnpm check        typecheck, lint (including the import boundary) and all tests at 1000 cases per property
pnpm test         tests at 100 cases per property
pnpm test:stress  tests at 5000 cases per property
```

A failing property prints its seed. Replay it with `fc.assert(property, { seed, path })`.
