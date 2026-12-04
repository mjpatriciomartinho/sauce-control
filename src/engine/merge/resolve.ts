import { z } from "zod";
import type { ModelError } from "../model";
import { parseWith } from "../model/parse";
import type { Snapshot } from "../model";
import { err, ok, type Result } from "../result";
import { mergeWithDecisions } from "./merge";
import type { Decisions, MergeError } from "./types";

export const decisionsSchema = z.record(z.string().max(200), z.enum(["keep_mine", "take_parents"]));

export type ResolveError =
  | MergeError
  | ModelError
  | {
      readonly code: "decisions_mismatch";
      readonly message: string;
      /** Clashes that have no decision. */
      readonly missing: readonly string[];
      /** Decisions that name a clash that does not exist (for example, the parent changed in the meantime). */
      readonly unknown: readonly string[];
    };

const sorted = (list: Iterable<string>): string[] => [...list].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/**
 * Finish an update from parent: one decision per clash, no more and no fewer (requirements R7).
 * `decisions` is untrusted (it comes from the client), so it is validated. The merge is re-run here from the
 * three snapshots, so a client cannot supply a recipe, only choices.
 */
export function resolve(base: Snapshot, mine: Snapshot, theirs: Snapshot, decisions: unknown): Result<Snapshot, ResolveError> {
  const parsed = parseWith(decisionsSchema, decisions);
  if (!parsed.ok) return parsed;
  const chosen: Decisions = parsed.value;

  const outcome = mergeWithDecisions(base, mine, theirs, chosen);
  if (!outcome.ok) return outcome;

  const clashIds = new Set(outcome.value.clashes.map((c) => c.id));
  const decided = new Set(Object.keys(chosen));
  const missing = sorted([...clashIds].filter((id) => !decided.has(id)));
  const unknown = sorted([...decided].filter((id) => !clashIds.has(id)));
  if (missing.length > 0 || unknown.length > 0) {
    return err({
      code: "decisions_mismatch",
      message:
        missing.length > 0
          ? "Some clashes still need a choice."
          : "A choice refers to a clash that no longer exists. The recipes may have changed. Please review again.",
      missing,
      unknown,
    });
  }
  return ok(outcome.value.snapshot);
}
