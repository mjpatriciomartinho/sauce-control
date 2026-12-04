export type SequenceChoice = "mine" | "theirs";

export type SequenceMerge = {
  /** Final order: every survivor exactly once. */
  readonly order: readonly string[];
  /** True when both sides reordered the shared items, in different ways. */
  readonly conflict: boolean;
};

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Three-way merge of an ordered list of unique ids (steps, and ingredients for their display order).
 *
 * 1. Reordering. Look only at base items present on BOTH sides, so the answer does not depend on how
 *    other clashes are decided. A side "reordered" if those items are no longer in base order.
 *    - Neither reordered: base order. One side reordered: that side's order.
 *    - Both reordered the same way: that order. Both reordered differently: a conflict, and `choice` picks a side.
 * 2. Placement of everything else (added items, and base items kept by a clash decision but missing from the
 *    chosen order). Each is placed right after its nearest preceding item in the list it came from
 *    (mine's list if it is there, else theirs). Items placed after the same neighbour are ordered by id, so
 *    the result does not depend on which side is "mine".
 *
 * `survivors` is the set of ids that exist in the result, decided by the caller. Each must appear in `mine` or
 * `theirs`: an id in neither list has no position to take.
 */
export function mergeSequence(
  base: readonly string[],
  mine: readonly string[],
  theirs: readonly string[],
  survivors: ReadonlySet<string>,
  choice: SequenceChoice,
): SequenceMerge {
  const mineSet = new Set(mine);
  const theirsSet = new Set(theirs);

  // Reordering is judged on base items that both sides still have.
  const shared = base.filter((id) => mineSet.has(id) && theirsSet.has(id));
  const sharedSet = new Set(shared);
  const mineShared = mine.filter((id) => sharedSet.has(id));
  const theirsShared = theirs.filter((id) => sharedSet.has(id));
  const reorderedMine = !sameList(mineShared, shared);
  const reorderedTheirs = !sameList(theirsShared, shared);

  const keptFromBase = base.filter((id) => survivors.has(id));
  const keptSet = new Set(keptFromBase);
  const mineKept = mine.filter((id) => keptSet.has(id));
  const theirsKept = theirs.filter((id) => keptSet.has(id));

  let primary: readonly string[];
  let conflict = false;
  if (!reorderedMine && !reorderedTheirs) primary = keptFromBase;
  else if (reorderedMine && !reorderedTheirs) primary = mineKept;
  else if (!reorderedMine && reorderedTheirs) primary = theirsKept;
  else if (sameList(mineShared, theirsShared)) primary = mineKept;
  else {
    conflict = true;
    primary = choice === "theirs" ? theirsKept : mineKept;
  }

  const primarySet = new Set(primary);
  const universe = [...new Set([...mine, ...theirs])];
  const late = universe.filter((id) => survivors.has(id) && !primarySet.has(id));
  const lateSet = new Set(late);

  // Anchor of a late item: nearest earlier item in its home list that is already in the result.
  const groups = new Map<string, string[]>(); // anchor id ("" = start) -> late items, sorted below
  for (const id of late) {
    const home = mineSet.has(id) ? mine : theirs;
    let anchor = "";
    for (let j = home.indexOf(id) - 1; j >= 0; j--) {
      const candidate = home[j]!;
      if (primarySet.has(candidate) || lateSet.has(candidate)) {
        anchor = candidate;
        break;
      }
    }
    const group = groups.get(anchor);
    if (group) group.push(id);
    else groups.set(anchor, [id]);
  }
  for (const group of groups.values()) group.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const order: string[] = [];
  const placed = new Set<string>();
  const place = (anchor: string): void => {
    for (const id of groups.get(anchor) ?? []) {
      if (placed.has(id)) continue;
      placed.add(id);
      order.push(id);
      place(id);
    }
  };
  place("");
  for (const id of primary) {
    order.push(id);
    placed.add(id);
    place(id);
  }
  // Safety net: nothing may be lost, whatever the input.
  for (const id of late) if (!placed.has(id)) order.push(id);

  return { order, conflict };
}
