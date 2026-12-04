import { z } from "zod";
import { LIMITS } from "../model/limits";
import { parseWith, type ModelError } from "../model/parse";
import { idSchema, ingredientSchema, quantitySchema, stepSchema } from "../model/schema";
import type { Result } from "../result";

const text = z.string().min(1).max(LIMITS.maxTextLength);

/**
 * Edit operations (requirements R2). Targets are always ids, never names or positions (engine-rules.md rule 1).
 * New items arrive with ids chosen by the caller, so the engine stays deterministic.
 *
 * - Ingredient order is not tracked as data. New ingredients are appended. A swap keeps the old item's position.
 * - Step order is data. `afterId: null` means "first".
 */
export const opSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("set_quantity"), id: idSchema, qty: quantitySchema }),
  z.strictObject({ type: z.literal("set_unit"), id: idSchema, unit: z.string().max(LIMITS.maxUnitLength) }),
  z.strictObject({ type: z.literal("rename_ingredient"), id: idSchema, name: text }),
  /** `note: null` removes the note. */
  z.strictObject({ type: z.literal("set_note"), id: idSchema, note: text.nullable() }),
  z.strictObject({ type: z.literal("add_ingredient"), ingredient: ingredientSchema }),
  z.strictObject({ type: z.literal("remove_ingredient"), id: idSchema }),
  /** Removes `removeId` and puts a NEW ingredient (new id) in the same position. */
  z.strictObject({ type: z.literal("swap_ingredient"), removeId: idSchema, add: ingredientSchema }),
  z.strictObject({ type: z.literal("add_step"), step: stepSchema, afterId: idSchema.nullable() }),
  z.strictObject({ type: z.literal("edit_step"), id: idSchema, text }),
  z.strictObject({ type: z.literal("remove_step"), id: idSchema }),
  z.strictObject({ type: z.literal("move_step"), id: idSchema, afterId: idSchema.nullable() }),
  /** Always rescales every quantity (engine-rules.md rule 4). */
  z.strictObject({ type: z.literal("set_servings"), servings: z.number().int().positive().max(LIMITS.maxServings) }),
  z.strictObject({ type: z.literal("set_title"), title: z.string().min(1).max(LIMITS.maxTitleLength) }),
]);

export type Op = z.infer<typeof opSchema>;
export type OpType = Op["type"];

export const opListSchema = z.array(opSchema).max(LIMITS.maxOps);

/** Validate untrusted ops (API input, stored JSON). Does not check ids against a recipe: `applyOps` does. */
export const parseOps = (input: unknown): Result<Op[], ModelError> => parseWith(opListSchema, input);
