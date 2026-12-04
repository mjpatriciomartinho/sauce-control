/**
 * Public surface of the versioning engine. The AI, store and app layers import from here only.
 * Anything not listed is internal and may change. See README.md in this folder.
 */

// Results: expected failures are returned, never thrown.
export { ok, err, type Result } from "./result";

// Exact numbers and display.
export {
  make,
  ZERO,
  ONE,
  add,
  sub,
  mul,
  div,
  compare,
  equals,
  isZero,
  isNegative,
  toNumber,
  parseDecimal,
  formatQty,
  type Rational,
  type RationalError,
} from "./rational";

// Recipe model: schemas, parsing of untrusted data, limits.
export {
  LIMITS,
  idSchema,
  rationalSchema,
  quantitySchema,
  ingredientSchema,
  stepSchema,
  snapshotSchema,
  versionSchema,
  parseSnapshot,
  parseVersion,
  canonicalize,
  parseWith,
  type Ingredient,
  type Step,
  type Snapshot,
  type Version,
  type ModelError,
  type ModelIssue,
} from "./model";

// Servings.
export { scale, type ScaleError } from "./scale";

// Edit operations: validate, apply, describe in plain English.
export {
  opSchema,
  opListSchema,
  parseOps,
  applyOps,
  describeOp,
  previewOps,
  type Op,
  type OpType,
  type OpError,
  type OpErrorCode,
  type Preview,
} from "./ops";

// Comparing two recipes.
export { diff } from "./diff";

// Merging: "update from parent".
export {
  merge,
  mergeWithDecisions,
  resolve,
  decisionsSchema,
  type Clash,
  type ClashKind,
  type Decision,
  type Decisions,
  type MergeError,
  type MergeOutcome,
  type MergeResult,
  type ResolveError,
} from "./merge";

// History: versions, blame, family tree, saving an update.
export {
  buildGraph,
  ancestors,
  mergeBase,
  blame,
  blameAll,
  familyTree,
  familyRoot,
  pendingVersions,
  opsBetween,
  createUpdateVersion,
  prepareUpdate,
  finishUpdate,
  type VersionGraph,
  type HistoryError,
  type HistoryErrorCode,
  type Blame,
  type FamilyNode,
  type FamilyTree,
  type UpdatePlan,
  type UpdateError,
  type UpdateVersionInput,
  type FinishUpdateError,
} from "./history";
