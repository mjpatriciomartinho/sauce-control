import type { Version } from "../model";
import { err, ok, type Result } from "../result";
import type { HistoryError } from "./errors";

/** All versions that can be reached, by id. A version points at its parents, so history is a DAG. */
export type VersionGraph = ReadonlyMap<string, Version>;

/**
 * Check a set of versions and index them. Fails on duplicate ids, parents that are not in the set, and cycles.
 * A variant's first version has its source version (in the parent recipe) as its parent, so one graph spans
 * a whole family of recipes. Load every version of the recipe and of its ancestors.
 */
export function buildGraph(versions: readonly Version[]): Result<VersionGraph, HistoryError> {
  const graph = new Map<string, Version>();
  for (const v of versions) {
    if (graph.has(v.id)) return err({ code: "duplicate_version", message: `Version "${v.id}" appears twice.`, versionId: v.id });
    graph.set(v.id, v);
  }
  for (const v of versions) {
    for (const parent of v.parents) {
      if (!graph.has(parent)) {
        return err({ code: "missing_parent", message: `Version "${v.id}" has parent "${parent}", which is not loaded.`, versionId: v.id });
      }
    }
  }

  // Depth-first search without recursion. state 1 = on the current path, 2 = finished.
  const state = new Map<string, 1 | 2>();
  for (const start of graph.keys()) {
    if (state.has(start)) continue;
    state.set(start, 1);
    const stack: { id: string; next: number }[] = [{ id: start, next: 0 }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const parents = graph.get(top.id)!.parents;
      if (top.next < parents.length) {
        const parent = parents[top.next++]!;
        const seen = state.get(parent);
        if (seen === 1) return err({ code: "cycle", message: `History loops back on itself at "${parent}".`, versionId: parent });
        if (seen === undefined) {
          state.set(parent, 1);
          stack.push({ id: parent, next: 0 });
        }
      } else {
        state.set(top.id, 2);
        stack.pop();
      }
    }
  }
  return ok(graph);
}

/** The version itself and everything it descends from. */
export function ancestors(graph: VersionGraph, id: string): Set<string> {
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    const version = graph.get(current);
    if (!version) continue;
    seen.add(current);
    stack.push(...version.parents);
  }
  return seen;
}

export const unknownVersion = (id: string): HistoryError => ({
  code: "unknown_version",
  message: `There is no version "${id}".`,
  versionId: id,
});

/** Oldest first. Ties broken by id so the order is always the same. */
export function byTimeThenId(a: Version, b: Version): number {
  const dt = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (dt !== 0) return dt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
