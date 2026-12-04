import type { Step } from "../model/schema";

/** Index at which to insert after `afterId` (null = first). -1 if `afterId` is not in the list. */
function insertionIndex(steps: readonly Step[], afterId: string | null): number {
  if (afterId === null) return 0;
  const i = steps.findIndex((s) => s.id === afterId);
  return i === -1 ? -1 : i + 1;
}

/** New list with `step` inserted after `afterId`, or null if `afterId` does not exist. */
export function insertStepAfter(steps: readonly Step[], step: Step, afterId: string | null): Step[] | null {
  const at = insertionIndex(steps, afterId);
  if (at === -1) return null;
  return [...steps.slice(0, at), step, ...steps.slice(at)];
}

/** New list with step `id` moved after `afterId`, or null if either does not exist or `afterId === id`. */
export function moveStepAfter(steps: readonly Step[], id: string, afterId: string | null): Step[] | null {
  if (afterId === id) return null;
  const moving = steps.find((s) => s.id === id);
  if (!moving) return null;
  return insertStepAfter(
    steps.filter((s) => s.id !== id),
    moving,
    afterId,
  );
}
