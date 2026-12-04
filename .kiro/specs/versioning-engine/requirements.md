# Versioning engine: requirements

Scope: the pure engine in `src/engine`. No UI, AI client or database.

## Glossary

- **Recipe snapshot**: title, servings, ingredients (id, name, quantity, unit, note), steps (id, text), in order.
- **Version**: immutable record with id, recipe id, parent version ids (one, or two for an update), author, timestamp, snapshot, and the ops that produced it.
- **Variant**: a recipe whose first version has the parent recipe's version as its parent.
- **Merge base**: the most recent common ancestor version of two versions.
- **Clash**: a field, item or position that both sides changed differently from the merge base.

## R1. Recipe model

1. WHEN a recipe snapshot is created, THE engine SHALL require a unique id for every ingredient and every step.
2. THE engine SHALL store quantities as exact reduced rationals with a positive denominator.
3. THE engine SHALL reject snapshots that fail schema validation, with a typed error naming the path.

## R2. Edit operations

1. THE engine SHALL support these ops: `set_quantity`, `set_unit`, `rename_ingredient`, `set_note`, `add_ingredient`, `remove_ingredient`, `swap_ingredient`, `add_step`, `edit_step`, `remove_step`, `move_step`, `set_servings`, `set_title`.
2. WHEN an op references an id that does not exist, THE engine SHALL reject the whole op list and report which op failed. No partial application.
3. WHEN `swap_ingredient` is applied, THE engine SHALL remove the old ingredient and add the new one with a new id.
4. THE engine SHALL generate a plain-English description for each op. Same op, same text. Quantities in the text use the display format.
5. THE engine SHALL apply an op list as a pure function and return a new snapshot.

## R3. Scaling

1. WHEN `set_servings` is applied, THE engine SHALL multiply every quantity by `new / old` exactly.
2. WHEN servings are scaled up and then back to the original, THE snapshot SHALL equal the original.
3. IF new servings is not a positive integer, THEN THE engine SHALL reject the op.

## R4. Display formatting

1. THE display formatter SHALL be the only place where quantities are rounded.
2. THE formatter SHALL show the nearest culinary fraction (⅛ ¼ ⅓ ⅜ ½ ⅝ ⅔ ¾ ⅞ and mixed numbers such as 1½) when within a tolerance of 0.03 (inclusive), and a decimal rounded half-up to 2 places otherwise. A positive quantity SHALL never display as "0": values below 0.005 display as "<0.01".
3. Formatting SHALL NOT change the stored value.

## R5. Diff

1. WHEN two snapshots are given, THE engine SHALL rescale the second to the first's servings, then return the ops that turn the first into the second, matched by id.
2. WHEN the snapshots are equal after rescaling, THE diff SHALL be empty.
3. THE diff SHALL never report an ingredient as removed and re-added when its id is present on both sides.
4. Applying the diff to the first snapshot SHALL give the second (rescaled to the first's servings).

## R6. Three-way merge ("update from parent")

Inputs: base, mine (variant), theirs (parent). All three are rescaled to base servings first.

1. WHEN only one side changed an item or field, THE merge SHALL take that side's value.
2. WHEN both sides made the same change, THE merge SHALL apply it once, with no clash.
3. WHEN both sides changed the same field to different values, THE merge SHALL report a clash with both values. An ingredient's quantity and unit are one field ("amount").
4. WHEN one side removed an item and the other edited it, THE merge SHALL report a clash.
5. WHEN both sides added items, THE merge SHALL keep both. Ids differ, so there is no clash.
6. Step order SHALL merge by id. Steps moved or added on one side keep their position relative to unchanged neighbours. IF both sides reordered the shared steps in different ways, THEN THE merge SHALL report one clash for the step order. Steps added at the same spot on both sides SHALL be ordered by id.
7. WHEN servings changed on one side only, THE merge SHALL use that servings value and rescale the merged quantities to it. WHEN both changed it to different values, THE merge SHALL report a servings clash.
8. THE merge SHALL be deterministic: same inputs, same output, including clash order.
9. THE merge result SHALL be either `clean(snapshot)` or `clashes(list, partialSnapshot)`.

## R7. Clash resolution

1. THE engine SHALL accept one decision per clash: `keep_mine` or `take_parents`.
2. WHEN every clash has a decision, THE engine SHALL produce the final snapshot.
3. IF a decision is missing, refers to an unknown clash, or is not `keep_mine` or `take_parents`, THEN THE engine SHALL return an error and no snapshot. THE error SHALL list the missing and unknown clash ids.
4. The resulting version SHALL record both the variant's and the parent's version as parents.

## R8. History and blame

1. THE engine SHALL find the merge base of two versions in the version graph: the common ancestor that is not an ancestor of another common ancestor. WHEN several remain, THE engine SHALL pick the latest by time, then the smallest id.
2. FOR any ingredient or step id in a version, THE engine SHALL return the earliest version in its ancestry that contains that id, with author and timestamp.
3. WHEN a variant inherits an ingredient from its parent, blame SHALL point to the original version in the parent's history.
4. WHEN an ingredient id was removed and later re-added by a different edit, blame SHALL point to the most recent addition.
   WHEN two parents of an update each introduced the same id separately, blame SHALL point to the earlier introduction.
5. THE engine SHALL expose the family tree: recipes and variants as a graph with parent links.

## R9. Property-based tests (acceptance)

The following SHALL hold for generated recipes and generated op lists:

| # | Property |
|---|---|
| P1 | Untouched variant: `merge(base, mine = base, theirs)` equals `theirs`. |
| P2 | Parent unchanged: `merge(base, mine, theirs = base)` equals `mine`. |
| P3 | Idempotence: `merge(base, x, x)` equals `x`, with no clashes. |
| P4 | `applyOps(a, diff(a, b))` equals `b` (at a's servings). Ingredient order is not data, so equality ignores it (`canonicalize`). |
| P5 | `diff(a, a)` is empty. |
| P6 | Scaling up and back down returns the original snapshot. |
| P7 | Scale-independence: merging after scaling any side to any servings, then comparing at the base scale, gives the same result. |
| P8 | Disjoint edits commute: when the edits touch different ids, `merge(base, A, B)` equals `merge(base, B, A)` with roles swapped. |
| P9 | Clash symmetry: the set of clashes for `(mine, theirs)` equals the set for `(theirs, mine)`, with sides swapped. |
| P10 | Ids are never lost or invented: every id in the result exists in mine or theirs. |
| P11 | Step order: the merged order contains each surviving step id exactly once. |
| P12 | Resolving all clashes with `keep_mine` gives a snapshot whose edits all come from mine on clashed fields and from either side elsewhere. |
| P13 | Display formatting does not change stored values (`parse(format(x))` is not used for storage). |
| P14 | Blame: every id in any version has a blame result, and its version contains that id. |
