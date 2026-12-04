// Narrow imports on purpose: the browser uses scale(), and the model index would pull zod into its bundle.
import { LIMITS } from "../model/limits";
import type { Snapshot } from "../model/schema";
import { make, mul, type RationalError } from "../rational";
import { err, ok, type Result } from "../result";

export type ScaleError = RationalError | { readonly code: "invalid_servings"; readonly message: string };

/**
 * Rescale a recipe to a new number of servings: every quantity is multiplied by `servings / snapshot.servings`,
 * exactly (engine-rules.md rule 4). Scaling up and back down returns the original snapshot.
 *
 * Returns the same snapshot object when the servings are unchanged. Snapshots are immutable by convention.
 */
export function scale(snapshot: Snapshot, servings: number): Result<Snapshot, ScaleError> {
  if (!Number.isInteger(servings) || servings < 1 || servings > LIMITS.maxServings) {
    return err({ code: "invalid_servings", message: `Servings must be a whole number from 1 to ${LIMITS.maxServings}.` });
  }
  if (servings === snapshot.servings) return ok(snapshot);

  const factor = make(servings, snapshot.servings);
  if (!factor.ok) return factor;

  const ingredients: Snapshot["ingredients"] = [];
  for (const ingredient of snapshot.ingredients) {
    const qty = mul(ingredient.qty, factor.value);
    if (!qty.ok) return qty;
    ingredients.push({ ...ingredient, qty: qty.value });
  }
  return ok({ ...snapshot, servings, ingredients });
}
