import { z } from "zod";
import { opSchema } from "../ops/schema";
import type { Result } from "../result";
import { LIMITS } from "./limits";
import { parseWith, type ModelError } from "./parse";
import { idSchema, snapshotSchema } from "./schema";

/**
 * A saved version. Immutable once stored (engine-rules.md rule 8).
 * `ops` records what produced it, for history. Merging works from snapshots, not from ops.
 */
export const versionSchema = z
  .strictObject({
    id: idSchema,
    recipeId: idSchema,
    /** 0 parents = first version, 1 = normal save, 2 = update from parent. */
    parents: z.array(idSchema).max(LIMITS.maxParents),
    author: z.string().min(1).max(LIMITS.maxAuthorLength),
    /** ISO 8601 with offset or Z. Supplied by the caller, never read from the clock. */
    createdAt: z.iso.datetime({ offset: true }),
    snapshot: snapshotSchema,
    ops: z.array(opSchema).max(LIMITS.maxOps),
  })
  .superRefine((v, ctx) => {
    if (new Set(v.parents).size !== v.parents.length) {
      ctx.addIssue({ code: "custom", path: ["parents"], message: "Parents must be different versions." });
    }
    if (v.parents.includes(v.id)) {
      ctx.addIssue({ code: "custom", path: ["parents"], message: "A version cannot be its own parent." });
    }
  });

export type Version = z.infer<typeof versionSchema>;

export const parseVersion = (input: unknown): Result<Version, ModelError> => parseWith(versionSchema, input);
