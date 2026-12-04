import fc from "fast-check";
import {
  applyOps,
  buildGraph,
  createUpdateVersion,
  make,
  mergeBase,
  mergeWithDecisions,
  type Op,
  type OpType,
  type Rational,
  type Snapshot,
  type Version,
} from "../../src/engine";
import { makeVersion } from "./story";

const unwrap = (r: ReturnType<typeof make>): Rational => {
  if (!r.ok) throw new Error(`generator produced invalid rational: ${r.error.message}`);
  return r.value;
};

/** Small, shrink-friendly rationals, in the range recipes use. */
export const arbRational: fc.Arbitrary<Rational> = fc
  .tuple(fc.integer({ min: -48, max: 48 }), fc.integer({ min: 1, max: 24 }))
  .map(([n, d]) => unwrap(make(n, d)));

export const arbPositiveRational: fc.Arbitrary<Rational> = fc
  .tuple(fc.integer({ min: 1, max: 48 }), fc.integer({ min: 1, max: 24 }))
  .map(([n, d]) => unwrap(make(n, d)));

export const arbNonZeroRational: fc.Arbitrary<Rational> = arbRational.filter((q) => q.n !== 0);

/** Anywhere in the safe-integer range. Used to test overflow handling. */
export const arbHugeRational: fc.Arbitrary<Rational> = fc
  .tuple(
    fc.integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
    fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
  )
  .map(([n, d]) => unwrap(make(n, d)));

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export const UNITS = ["", "g", "ml", "cup", "tsp", "tbsp"] as const;
export const NAMES = ["flour", "butter", "onion", "milk", "salt", "garlic", "basil", "olive oil", "eggs"] as const;
export const TEXTS = ["Mix well.", "Bake until golden.", "Simmer for 10 minutes.", "Season to taste.", "Let it rest.", "Chop finely."] as const;

const arbQuantity: fc.Arbitrary<Rational> = fc
  .tuple(fc.integer({ min: 0, max: 48 }), fc.integer({ min: 1, max: 24 }))
  .map(([n, d]) => unwrap(make(n, d)));

/** Small valid recipes: 0 to 8 ingredients and steps, ids i1.. and s1.. */
export const arbSnapshot: fc.Arbitrary<Snapshot> = fc
  .record({
    title: fc.constantFrom("Lasagna", "Soup", "Pancakes"),
    servings: fc.integer({ min: 1, max: 12 }),
    ingredients: fc.array(
      fc.record({
        name: fc.constantFrom(...NAMES),
        qty: arbQuantity,
        unit: fc.constantFrom(...UNITS),
        note: fc.option(fc.constantFrom("chopped", "to taste"), { nil: undefined }),
      }),
      { maxLength: 8 },
    ),
    steps: fc.array(fc.constantFrom(...TEXTS), { maxLength: 8 }),
  })
  .map(({ title, servings, ingredients, steps }) => ({
    title,
    servings,
    ingredients: ingredients.map(({ note, ...rest }, k) => ({ id: `i${k + 1}`, ...rest, ...(note === undefined ? {} : { note }) })),
    steps: steps.map((text, k) => ({ id: `s${k + 1}`, text })),
  }));

// ---------------------------------------------------------------------------
// Ops
// ---------------------------------------------------------------------------

export const ALL_OP_TYPES: readonly OpType[] = [
  "set_quantity", "set_unit", "rename_ingredient", "set_note", "add_ingredient", "remove_ingredient", "swap_ingredient",
  "add_step", "edit_step", "remove_step", "move_step", "set_servings", "set_title",
];

type Choice = {
  kind: OpType;
  a: number;
  b: number;
  qty: Rational;
  unit: string;
  text: string;
  servings: number;
  flag: boolean;
};

const arbChoice = (kinds: readonly OpType[]): fc.Arbitrary<Choice> =>
  fc.record({
    kind: fc.constantFrom(...kinds),
    a: fc.nat(1000),
    b: fc.nat(1000),
    qty: arbPositiveRational,
    unit: fc.constantFrom(...UNITS),
    text: fc.constantFrom(...NAMES, ...TEXTS),
    servings: fc.integer({ min: 1, max: 24 }),
    flag: fc.boolean(),
  });

const pick = <T>(list: readonly T[], i: number): T | undefined => (list.length === 0 ? undefined : list[i % list.length]);

/** Turn random choices into a valid op for the current recipe, or undefined if that kind cannot apply right now. */
function resolveOp(cur: Snapshot, c: Choice, newId: () => string): Op | undefined {
  const ingredient = pick(cur.ingredients, c.a);
  const step = pick(cur.steps, c.a);
  const newIngredient = () => ({ id: newId(), name: c.text, qty: c.qty, unit: c.unit });
  switch (c.kind) {
    case "set_quantity": return ingredient && { type: "set_quantity", id: ingredient.id, qty: c.qty };
    case "set_unit": return ingredient && { type: "set_unit", id: ingredient.id, unit: c.unit };
    case "rename_ingredient": return ingredient && { type: "rename_ingredient", id: ingredient.id, name: c.text };
    case "set_note": return ingredient && { type: "set_note", id: ingredient.id, note: c.flag ? c.text : null };
    case "add_ingredient": return { type: "add_ingredient", ingredient: newIngredient() };
    case "remove_ingredient": return ingredient && { type: "remove_ingredient", id: ingredient.id };
    case "swap_ingredient": return ingredient && { type: "swap_ingredient", removeId: ingredient.id, add: newIngredient() };
    case "add_step": {
      const after = c.flag ? undefined : pick(cur.steps, c.b);
      return { type: "add_step", step: { id: newId(), text: c.text }, afterId: after?.id ?? null };
    }
    case "edit_step": return step && { type: "edit_step", id: step.id, text: c.text };
    case "remove_step": return step && { type: "remove_step", id: step.id };
    case "move_step": {
      if (!step) return undefined;
      const after = c.flag ? undefined : pick(cur.steps, c.b);
      return { type: "move_step", id: step.id, afterId: after && after.id !== step.id ? after.id : null };
    }
    case "set_servings": return { type: "set_servings", servings: c.servings };
    case "set_title": return { type: "set_title", title: c.text };
  }
}

/**
 * Op lists that are valid for `base` by construction: each op is built against the recipe as left by the ones
 * before it. Use a different `idPrefix` per side when generating two independent edits of one base.
 */
export function arbOps(
  base: Snapshot,
  options: { idPrefix?: string; maxOps?: number; kinds?: readonly OpType[] } = {},
): fc.Arbitrary<Op[]> {
  const prefix = options.idPrefix ?? "n";
  return fc.array(arbChoice(options.kinds ?? ALL_OP_TYPES), { maxLength: options.maxOps ?? 6 }).map((choices) => {
    let cur = base;
    let counter = 0;
    const ops: Op[] = [];
    for (const choice of choices) {
      const op = resolveOp(cur, choice, () => `${prefix}${++counter}`);
      if (!op) continue;
      const next = applyOps(cur, [op]);
      if (!next.ok) continue;
      cur = next.value;
      ops.push(op);
    }
    return ops;
  });
}

// ---------------------------------------------------------------------------
// Merge cases
// ---------------------------------------------------------------------------

export type ThreeWay = { base: Snapshot; mine: Snapshot; theirs: Snapshot };

const applyOrThrow = (s: Snapshot, ops: Op[]): Snapshot => {
  const r = applyOps(s, ops);
  if (!r.ok) throw new Error(`generator produced invalid ops: ${r.error.message}`);
  return r.value;
};

/** A base recipe and two independent edits of it. Ids added by each side use different prefixes (m1.., t1..). */
export const arbThreeWay: fc.Arbitrary<ThreeWay> = arbSnapshot.chain((base) =>
  fc
    .tuple(arbOps(base, { idPrefix: "m", maxOps: 6 }), arbOps(base, { idPrefix: "t", maxOps: 6 }))
    .map(([mineOps, theirsOps]) => ({ base, mine: applyOrThrow(base, mineOps), theirs: applyOrThrow(base, theirsOps) })),
);

// ---------------------------------------------------------------------------
// Histories
// ---------------------------------------------------------------------------

const AUTHORS = ["Nonna", "Maria", "Luca"] as const;
const stamp = (k: number): string => `2020-01-01T00:${String(Math.floor(k / 60)).padStart(2, "0")}:${String(k % 60).padStart(2, "0")}Z`;

function nextVersion(versions: Version[]): fc.Arbitrary<Version[]> {
  const k = versions.length;
  return fc.tuple(fc.nat(k - 1), fc.nat(k - 1), fc.boolean()).chain(([i, j, wantMerge]) => {
    const a = versions[i]!;
    const b = versions[j]!;
    const author = AUTHORS[k % AUTHORS.length]!;

    if (wantMerge && a.id !== b.id) {
      const graph = buildGraph(versions);
      if (!graph.ok) throw new Error(graph.error.message);
      const baseId = mergeBase(graph.value, a.id, b.id);
      if (!baseId.ok || baseId.value === null) throw new Error("generated history has no common ancestor");
      const merged = mergeWithDecisions(graph.value.get(baseId.value)!.snapshot, a.snapshot, b.snapshot);
      if (!merged.ok) throw new Error(merged.error.message);
      const created = createUpdateVersion({ id: `v${k}`, author, createdAt: stamp(k), mine: a, theirs: b, snapshot: merged.value.snapshot });
      if (!created.ok) throw new Error(JSON.stringify(created.error));
      return fc.constant([...versions, created.value]);
    }
    return arbOps(a.snapshot, { idPrefix: `x${k}_`, maxOps: 4 }).map((ops) => [
      ...versions,
      makeVersion({ id: `v${k}`, recipeId: "r1", parents: [a.id], author, createdAt: stamp(k), from: a.snapshot, ops }),
    ]);
  });
}

/** A recipe's history: 2 to 7 versions, a mix of edits and updates with two parents. Version ids v0, v1, ... */
export const arbHistory: fc.Arbitrary<Version[]> = fc.integer({ min: 1, max: 6 }).chain((n) => {
  let arb: fc.Arbitrary<Version[]> = arbSnapshot.map((from) => [
    makeVersion({ id: "v0", recipeId: "r1", parents: [], author: "Nonna", createdAt: stamp(0), from, ops: [] }),
  ]);
  for (let step = 0; step < n; step++) arb = arb.chain(nextVersion);
  return arb;
});
