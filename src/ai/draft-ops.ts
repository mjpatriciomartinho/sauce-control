import { z } from "zod";
import {
  LIMITS,
  err,
  idSchema,
  ok,
  parseDecimal,
  parseWith,
  quantitySchema,
  type ModelError,
  type Op,
  type Result,
} from "../engine";
import type { ToolDefinition } from "./model-client";

/**
 * What the model sends back (requirements R2). The same edits as the engine's ops, with two differences:
 *
 * - New items (`add_ingredient`, `add_step`, `swap_ingredient.add`) carry no `id`. The model never chooses ids.
 *   `assignIds` gives each one an id, then the result is a plain engine `Op[]`.
 * - A quantity is a decimal STRING such as "0.67", or an exact fraction object `{ "n": 1, "d": 3 }`. A JSON number
 *   is rejected: floats lose precision before we can see them. Strings parse exactly ("0.67" is 67/100).
 */

/** Longest list one proposal may contain (requirements R2.4). */
export const MAX_DRAFT_OPS = 30;

const text = z.string().min(1).max(LIMITS.maxTextLength);

const QTY_ERROR = 'A quantity must be a decimal string such as "0.5" (never a JSON number) or an exact fraction {"n": 1, "d": 2}.';

const draftQuantity = z
  .union([z.string().regex(/^\d*\.?\d+$/, QTY_ERROR).describe('Decimal string, for example "0.5" or "250"'), quantitySchema], { error: QTY_ERROR })
  .transform((value, ctx) => {
    if (typeof value !== "string") return value;
    const parsed = parseDecimal(value);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: parsed.error.message });
      return z.NEVER;
    }
    return parsed.value;
  });

const newIngredient = z.strictObject({
  name: text,
  qty: draftQuantity,
  /** Empty or omitted for a count ("2 eggs"). */
  unit: z.string().max(LIMITS.maxUnitLength).default(""),
  note: text.optional(),
});

export const draftOpSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("set_quantity"), id: idSchema, qty: draftQuantity }),
  z.strictObject({ type: z.literal("set_unit"), id: idSchema, unit: z.string().max(LIMITS.maxUnitLength) }),
  z.strictObject({ type: z.literal("rename_ingredient"), id: idSchema, name: text }),
  z.strictObject({ type: z.literal("set_note"), id: idSchema, note: text.nullable() }),
  z.strictObject({ type: z.literal("add_ingredient"), ingredient: newIngredient }),
  z.strictObject({ type: z.literal("remove_ingredient"), id: idSchema }),
  z.strictObject({ type: z.literal("swap_ingredient"), removeId: idSchema, add: newIngredient }),
  z.strictObject({ type: z.literal("add_step"), step: z.strictObject({ text }), afterId: idSchema.nullable() }),
  z.strictObject({ type: z.literal("edit_step"), id: idSchema, text }),
  z.strictObject({ type: z.literal("remove_step"), id: idSchema }),
  z.strictObject({ type: z.literal("move_step"), id: idSchema, afterId: idSchema.nullable() }),
  z.strictObject({ type: z.literal("set_servings"), servings: z.number().int().positive().max(LIMITS.maxServings) }),
  z.strictObject({ type: z.literal("set_title"), title: z.string().min(1).max(LIMITS.maxTitleLength) }),
]);

export type DraftOp = z.output<typeof draftOpSchema>;

/** The tool's input. Exactly one of `ops` (not empty) or `refusal` must be present: see `parseProposeInput`. */
export const proposeInputSchema = z.strictObject({
  ops: z.array(draftOpSchema).max(MAX_DRAFT_OPS).optional().describe(`The edits, at most ${MAX_DRAFT_OPS}. Omit when refusing.`),
  note: z.string().min(1).max(300).optional().describe("One or two sentences for the cook about what you changed and why."),
  refusal: z.string().min(1).max(300).optional().describe("Only when the request is not about changing this recipe: say why, briefly."),
});

export type ProposeInput =
  | { readonly kind: "ops"; readonly ops: DraftOp[]; readonly note?: string }
  | { readonly kind: "refusal"; readonly reason: string };

/** Validate the model's tool input. Every problem is reported with its path, so it can be sent back for a retry. */
export function parseProposeInput(input: unknown): Result<ProposeInput, ModelError> {
  const parsed = parseWith(proposeInputSchema, input);
  if (!parsed.ok) return parsed;
  const { ops, note, refusal } = parsed.value;
  const hasOps = ops !== undefined && ops.length > 0;

  if (hasOps && refusal !== undefined) {
    return err({ code: "invalid_model", issues: [{ path: "(root)", message: "Send either ops or a refusal, not both." }] });
  }
  if (hasOps) return ok({ kind: "ops", ops, ...(note === undefined ? {} : { note }) });
  if (refusal !== undefined) return ok({ kind: "refusal", reason: refusal });
  return err({
    code: "invalid_model",
    issues: [{ path: "ops", message: "Send at least one op, or a refusal explaining why the request cannot be done." }],
  });
}

export const PROPOSE_TOOL_NAME = "propose_edits";

/** The tool definition sent to the model. The input schema is generated from `proposeInputSchema`. */
export function proposeEditsTool(): ToolDefinition {
  const inputSchema = { ...z.toJSONSchema(proposeInputSchema, { io: "input" }) } as Record<string, unknown>;
  delete inputSchema["$schema"]; // tool APIs want the bare schema
  return {
    name: PROPOSE_TOOL_NAME,
    description:
      "Propose edits to the recipe. Send a list of edit operations that refer to existing ingredients and steps by their ids. " +
      "Never send a whole recipe. If the request is not about changing this recipe, send a refusal instead of ops.",
    inputSchema,
  };
}

/** Where new ids come from. ULIDs in production, a counter in tests. */
export type IdGenerator = () => string;

export type AssignIdsError = { readonly code: "id_collision"; readonly message: string };

/**
 * Give every new item an id and return engine ops. Ids already in the recipe, and ids handed out earlier in the
 * same call, are never reused: a generator that returns one is asked again, a few times, then the call fails.
 */
export function assignIds(
  draft: readonly DraftOp[],
  newId: IdGenerator,
  taken: Iterable<string> = [],
): Result<Op[], AssignIdsError> {
  const used = new Set(taken);
  const fresh = (): string | undefined => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = newId();
      if (!used.has(id)) {
        used.add(id);
        return id;
      }
    }
    return undefined;
  };
  const collision = err({ code: "id_collision" as const, message: "The id generator kept returning ids that are already in use." });

  const ops: Op[] = [];
  for (const op of draft) {
    switch (op.type) {
      case "add_ingredient": {
        const id = fresh();
        if (id === undefined) return collision;
        ops.push({ type: "add_ingredient", ingredient: { id, ...op.ingredient } });
        break;
      }
      case "swap_ingredient": {
        const id = fresh();
        if (id === undefined) return collision;
        ops.push({ type: "swap_ingredient", removeId: op.removeId, add: { id, ...op.add } });
        break;
      }
      case "add_step": {
        const id = fresh();
        if (id === undefined) return collision;
        ops.push({ type: "add_step", step: { id, text: op.step.text }, afterId: op.afterId });
        break;
      }
      default:
        ops.push(op);
    }
  }
  return ok(ops);
}
