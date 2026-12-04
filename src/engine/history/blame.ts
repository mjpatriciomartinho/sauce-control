import { err, ok, type Result } from "../result";
import type { Version } from "../model";
import type { HistoryError } from "./errors";
import { byTimeThenId, unknownVersion, type VersionGraph } from "./graph";

/** Who added something and when ("Who added this?"). Points at the version that introduced it. */
export type Blame = {
  readonly versionId: string;
  readonly recipeId: string;
  readonly author: string;
  readonly createdAt: string;
};

const contains = (v: Version, entityId: string): boolean =>
  v.snapshot.ingredients.some((i) => i.id === entityId) || v.snapshot.steps.some((s) => s.id === entityId);

const toBlame = (v: Version): Blame => ({ versionId: v.id, recipeId: v.recipeId, author: v.author, createdAt: v.createdAt });

/**
 * The version that introduced an ingredient or step, as seen from `versionId` (requirements R8.2 to R8.4).
 *
 * Walk back through parents that still contain the item. A version none of whose parents contain it
 * introduced it. Because variants copy ids from their parent, the walk passes straight from a variant into the
 * parent recipe's history. If the item was removed and added again later, the walk stops at the later addition.
 * If an update has two parents that both contain it through different histories, the earliest introduction wins.
 */
export function blame(graph: VersionGraph, versionId: string, entityId: string): Result<Blame, HistoryError> {
  const start = graph.get(versionId);
  if (!start) return err(unknownVersion(versionId));
  if (!contains(start, entityId)) {
    return err({ code: "unknown_entity", message: `Version "${versionId}" has no ingredient or step "${entityId}".`, versionId });
  }

  const introductions: Version[] = [];
  const seen = new Set<string>([start.id]);
  const stack: Version[] = [start];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const holders = current.parents.map((p) => graph.get(p)!).filter((p) => contains(p, entityId));
    if (holders.length === 0) introductions.push(current);
    for (const holder of holders) {
      if (seen.has(holder.id)) continue;
      seen.add(holder.id);
      stack.push(holder);
    }
  }
  introductions.sort(byTimeThenId);
  return ok(toBlame(introductions[0]!));
}

/** Blame for every ingredient and step in a version, keyed by id. */
export function blameAll(graph: VersionGraph, versionId: string): Result<ReadonlyMap<string, Blame>, HistoryError> {
  const version = graph.get(versionId);
  if (!version) return err(unknownVersion(versionId));
  const result = new Map<string, Blame>();
  for (const id of [...version.snapshot.ingredients.map((i) => i.id), ...version.snapshot.steps.map((s) => s.id)]) {
    const found = blame(graph, versionId, id);
    if (!found.ok) return found;
    result.set(id, found.value);
  }
  return ok(result);
}
