import { diff } from "../diff";
import { LIMITS, parseVersion, type ModelError, type Snapshot, type Version } from "../model";
import { merge, resolve, type MergeError, type MergeResult, type ResolveError } from "../merge";
import type { Op } from "../ops";
import type { ScaleError } from "../scale";
import { err, ok, type Result } from "../result";
import type { HistoryError } from "./errors";
import { unknownVersion, type VersionGraph } from "./graph";
import { mergeBase } from "./merge-base";

/**
 * Ops that turn `from` into `to`, including the servings change, so replaying them on `from` gives `to`
 * (ingredient order aside). Empty if the list would not fit in one version (LIMITS.maxOps).
 */
export function opsBetween(from: Snapshot, to: Snapshot): Result<Op[], ScaleError> {
  const changes = diff(from, to);
  if (!changes.ok) return changes;
  const ops = [...changes.value];
  if (to.servings !== from.servings) ops.push({ type: "set_servings", servings: to.servings });
  return ok(ops.length > LIMITS.maxOps ? [] : ops);
}

export type UpdateVersionInput = {
  readonly id: string;
  readonly author: string;
  readonly createdAt: string;
  /** The variant's version being updated. The new version belongs to its recipe. */
  readonly mine: Version;
  /** The parent version being taken in. */
  readonly theirs: Version;
  /** The finished recipe, from `resolve` or a clean `merge`. */
  readonly snapshot: Snapshot;
};

/**
 * The version saved by "update from parent". It records both versions as parents (requirements R7.4), the
 * variant's first. Its ops describe what changed in the variant, which the history view can show.
 */
export function createUpdateVersion(input: UpdateVersionInput): Result<Version, ModelError | ScaleError> {
  const ops = opsBetween(input.mine.snapshot, input.snapshot);
  if (!ops.ok) return ops;
  return parseVersion({
    id: input.id,
    recipeId: input.mine.recipeId,
    parents: [input.mine.id, input.theirs.id],
    author: input.author,
    createdAt: input.createdAt,
    snapshot: input.snapshot,
    ops: ops.value,
  });
}

export type UpdatePlan = {
  /** The common ancestor the merge started from. */
  readonly base: Version;
  /** True when the variant already contains the parent version: nothing to take in. */
  readonly upToDate: boolean;
  readonly result: MergeResult;
};

export type UpdateError = HistoryError | MergeError;

/** Work out what updating `mineId` from `theirsId` would do, without saving anything. */
export function prepareUpdate(graph: VersionGraph, mineId: string, theirsId: string): Result<UpdatePlan, UpdateError> {
  const mine = graph.get(mineId);
  if (!mine) return err(unknownVersion(mineId));
  const theirs = graph.get(theirsId);
  if (!theirs) return err(unknownVersion(theirsId));

  const baseId = mergeBase(graph, mineId, theirsId);
  if (!baseId.ok) return baseId;
  if (baseId.value === null) {
    return err({ code: "no_common_ancestor", message: "These two versions do not share any history, so they cannot be merged." });
  }
  const base = graph.get(baseId.value)!;
  const result = merge(base.snapshot, mine.snapshot, theirs.snapshot);
  if (!result.ok) return result;
  return ok({ base, upToDate: base.id === theirs.id, result: result.value });
}

export type FinishUpdateError = UpdateError | ResolveError | ModelError | ScaleError | { readonly code: "up_to_date"; readonly message: string };

/**
 * Save an update from parent. Recomputes the merge from the stored versions (nothing from the client but the
 * decisions), checks every clash has exactly one decision, and builds the new version. The caller stores it.
 */
export function finishUpdate(
  graph: VersionGraph,
  mineId: string,
  theirsId: string,
  decisions: unknown,
  meta: { readonly id: string; readonly author: string; readonly createdAt: string },
): Result<Version, FinishUpdateError> {
  const plan = prepareUpdate(graph, mineId, theirsId);
  if (!plan.ok) return plan;
  if (plan.value.upToDate) return err({ code: "up_to_date", message: "This recipe already has everything from the parent." });

  const mine = graph.get(mineId)!;
  const theirs = graph.get(theirsId)!;
  const snapshot = resolve(plan.value.base.snapshot, mine.snapshot, theirs.snapshot, decisions);
  if (!snapshot.ok) return snapshot;
  return createUpdateVersion({ ...meta, mine, theirs, snapshot: snapshot.value });
}
