import { err, ok, type Result } from "../result";
import type { HistoryError } from "./errors";
import { ancestors, unknownVersion, type VersionGraph } from "./graph";

/**
 * The most recent common ancestor of two versions, which is what an update merges from (requirements R8.1).
 * A version counts as its own ancestor, so if `a` is an ancestor of `b` the answer is `a`.
 *
 * Common ancestors that descend from another common ancestor are ignored. If several equally recent ones
 * remain (history that was merged both ways), the latest by time wins, then the smallest id. Always the same answer.
 * Returns null when the two versions share no history.
 */
export function mergeBase(graph: VersionGraph, a: string, b: string): Result<string | null, HistoryError> {
  if (!graph.has(a)) return err(unknownVersion(a));
  if (!graph.has(b)) return err(unknownVersion(b));

  const fromA = ancestors(graph, a);
  const fromB = ancestors(graph, b);
  const common = [...fromA].filter((id) => fromB.has(id));
  if (common.length === 0) return ok(null);

  const ancestorsOf = new Map(common.map((id) => [id, ancestors(graph, id)] as const));
  const best = common.filter((candidate) => !common.some((other) => other !== candidate && ancestorsOf.get(other)!.has(candidate)));

  const candidates = best.map((id) => graph.get(id)!);
  const latest = Math.max(...candidates.map((v) => Date.parse(v.createdAt)));
  const winner = candidates
    .filter((v) => Date.parse(v.createdAt) === latest)
    .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))[0]!;
  return ok(winner.id);
}
