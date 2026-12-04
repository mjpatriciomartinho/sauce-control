import type { ModelIssue, Snapshot } from "../model";
import type { ScaleError } from "../scale";

/** The two answers a person gives to a clash (UI: "Keep mine" / "Take parent's"). */
export type Decision = "keep_mine" | "take_parents";
/** Clash id to decision. A clash without a decision falls back to `keep_mine`. */
export type Decisions = Readonly<Record<string, Decision>>;

export type ClashKind = "field" | "removed_vs_edited" | "step_order" | "servings";

/**
 * Something both sides changed differently from the base. "mine" is the variant, "theirs" is the parent.
 *
 * `id` is stable and derived from what clashed: `<entityId>:<field>` for items (name, amount, note, text),
 * `<entityId>:presence` when one side removed what the other changed, and `recipe:title`, `recipe:servings`,
 * `steps:order` for the recipe as a whole. Ids never contain ":" so these cannot collide.
 */
export type Clash = {
  readonly id: string;
  readonly kind: ClashKind;
  readonly entityId?: string;
  readonly field?: string;
  /** What "mine" has, as short display text. */
  readonly mine: string;
  /** What "theirs" has, as short display text. */
  readonly theirs: string;
  /** One plain-English sentence for the clash card. */
  readonly description: string;
};

export type MergeError = ScaleError | { readonly code: "invalid_result"; readonly message: string; readonly issues: readonly ModelIssue[] };

/** `snapshot` applies the decisions given. Clashes without a decision keep mine. `clashes` lists all clashes found. */
export type MergeOutcome = { readonly snapshot: Snapshot; readonly clashes: readonly Clash[] };

/** Requirement R6.9: either a finished recipe, or the clashes plus a provisional recipe (keeping mine). */
export type MergeResult =
  | { readonly kind: "clean"; readonly snapshot: Snapshot }
  | { readonly kind: "clashes"; readonly clashes: readonly Clash[]; readonly partial: Snapshot };
