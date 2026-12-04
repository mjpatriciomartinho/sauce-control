import type { Snapshot } from "./schema";

/**
 * Ingredient order is display order, not tracked data: no op moves an ingredient, and merging places
 * ingredients by a fixed rule. Two recipes that differ only in ingredient order are the same recipe.
 * Compare `canonicalize(a)` with `canonicalize(b)` to test that. Step order is data and is kept.
 */
export function canonicalize(snapshot: Snapshot): Snapshot {
  const ingredients = [...snapshot.ingredients].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return { ...snapshot, ingredients };
}
