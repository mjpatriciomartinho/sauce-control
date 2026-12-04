import { z } from "zod";
import { make } from "../rational";
import type { Result } from "../result";
import { LIMITS } from "./limits";
import { parseWith, type ModelError } from "./parse";

/** Ids are supplied by the caller (ULIDs in production, readable strings in tests). Safe for use in keys. */
export const idSchema = z.string().regex(/^[A-Za-z0-9_-]+$/, "Id may only contain letters, digits, _ and -").max(LIMITS.maxIdLength);

const safeInt = z.number().int().safe();

/** Exact fraction: reduced, positive denominator, zero is 0/1 (see rational.ts). */
export const rationalSchema = z
  .strictObject({ n: safeInt, d: safeInt.positive() })
  .superRefine((q, ctx) => {
    const canonical = make(q.n, q.d);
    if (!canonical.ok || canonical.value.n !== q.n || canonical.value.d !== q.d) {
      ctx.addIssue({ code: "custom", message: "Fraction must be reduced (write 1/2, not 2/4; zero is 0/1)." });
    }
  });

/** Amounts in a recipe are never negative. */
export const quantitySchema = rationalSchema.refine((q) => q.n >= 0, { message: "Quantity cannot be negative." });

const text = z.string().min(1).max(LIMITS.maxTextLength);

export const ingredientSchema = z.strictObject({
  id: idSchema,
  name: text,
  qty: quantitySchema,
  /** Empty string means a count ("2 eggs"). */
  unit: z.string().max(LIMITS.maxUnitLength),
  note: text.optional(),
});

export const stepSchema = z.strictObject({
  id: idSchema,
  text,
});

export const snapshotSchema = z
  .strictObject({
    title: z.string().min(1).max(LIMITS.maxTitleLength),
    servings: z.number().int().positive().max(LIMITS.maxServings),
    ingredients: z.array(ingredientSchema).max(LIMITS.maxIngredients),
    steps: z.array(stepSchema).max(LIMITS.maxSteps),
  })
  .superRefine((snap, ctx) => {
    // Ids are unique across ingredients AND steps, so blame and clash keys never collide.
    const seen = new Set<string>();
    const check = (list: "ingredients" | "steps", items: readonly { id: string }[]) => {
      items.forEach((item, i) => {
        if (seen.has(item.id)) {
          ctx.addIssue({ code: "custom", path: [list, i, "id"], message: `Duplicate id "${item.id}".` });
        }
        seen.add(item.id);
      });
    };
    check("ingredients", snap.ingredients);
    check("steps", snap.steps);
  });

export type Ingredient = z.infer<typeof ingredientSchema>;
export type Step = z.infer<typeof stepSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;


/** Validate untrusted data (API input, AI output, stored JSON). The error names every failing path. */
export const parseSnapshot = (input: unknown): Result<Snapshot, ModelError> => parseWith(snapshotSchema, input);
