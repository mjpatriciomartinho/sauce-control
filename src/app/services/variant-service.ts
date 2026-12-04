import { LIMITS, applyOps, err, ok, parseVersion, previewOps, type Op, type Result, type Snapshot, type Version } from "../../engine";
import { propose, validatePrompt, type IdGenerator, type ModelClient, type ProposeError } from "../../ai";
import {
  isValidSandboxId,
  parseRecipeMeta,
  proposalExpiry,
  type ProposalStore,
  type RecipeMeta,
  type RecipeStore,
  type SandboxId,
  type StoreError,
  type StoredProposal,
  type UsageLimiter,
} from "../../store";
import { MESSAGES, rateLimitedMessage, type ServiceError } from "./errors";
import { highlightsFromOps, type SideHighlights } from "./history-view";
import { safeRequestId, type LogEvent, type Logger } from "./logging";

/**
 * Making a variant with the AI, as three calls a route handler can make (ai-variant-generation, design: Flow):
 *
 *   proposeVariant   ask the model, keep its proposal on the server, return what to show
 *   previewProposal  show the recipe with only some of the changes
 *   approveProposal  save the chosen changes as a new variant (or a new version)
 *
 * Nothing is saved before `approveProposal`. The client never sends a recipe or ops: only a proposal id and the
 * numbers of the changes it wants to keep, so it cannot change what gets saved.
 */

export type VariantServiceDeps = {
  readonly recipes: RecipeStore;
  readonly proposals: ProposalStore;
  readonly limiter: UsageLimiter;
  readonly model: ModelClient;
  /** Shown in logs. Set from configuration, never from a request. */
  readonly modelId: string;
  /** Ids for recipes, versions, proposals and new ingredients and steps. ULIDs in production. */
  readonly newId: IdGenerator;
  /** The current time as an ISO string. */
  readonly now: () => string;
  /** Milliseconds from any steady clock, for timing. */
  readonly nowMs: () => number;
  readonly log: Logger;
};

type Request = { readonly requestId: string; readonly sandbox: SandboxId };

export type ChangeItem = { readonly index: number; readonly description: string };

export type ProposalView = {
  readonly proposalId: string;
  readonly recipeId: string;
  readonly baseVersionId: string;
  /** One line per change, each with the number to send back in `keep`. */
  readonly items: readonly ChangeItem[];
  /** The assistant's own words. Show them labelled as the assistant's note. */
  readonly note?: string;
  /** The recipe with every change applied, for the side-by-side view. */
  readonly snapshot: Snapshot;
  /** What to mark on the recipe as it is now, and on the recipe with the changes. */
  readonly highlights: SideHighlights;
  readonly expiresAt: string;
};

export type PreviewView = {
  readonly proposalId: string;
  readonly items: readonly ChangeItem[];
  readonly snapshot: Snapshot;
  readonly highlights: SideHighlights;
};

export type SavedView = { readonly recipeId: string; readonly versionId: string; readonly createdRecipe: boolean };

const fail = (error: ServiceError): Result<never, ServiceError> => err(error);
const fixed = (code: keyof typeof MESSAGES): ServiceError => ({ code, message: MESSAGES[code] });

function fromProposeError(e: ProposeError): ServiceError {
  switch (e.code) {
    case "model_refused":
      return { code: e.code, message: e.message, ...(e.reason === undefined ? {} : { reason: e.reason }) };
    default:
      return { code: e.code, message: e.message };
  }
}

function fromStoreError(e: StoreError): ServiceError {
  switch (e.code) {
    case "head_moved":
      return fixed("stale_version");
    case "limit_reached":
      return fixed("limit_reached");
    case "recipe_not_found":
      return fixed("version_not_found");
    default:
      return fixed("internal"); // duplicates and invalid data here mean a bug, not something the person can fix
  }
}

/** What a call produced, plus the few numbers that may be logged about it. */
type Outcome<T> = {
  readonly result: Result<T, ServiceError>;
  readonly stats?: Pick<LogEvent, "calls" | "inputTokens" | "outputTokens">;
  readonly opCount?: number;
};

/** Run one call, then log how it ended. The log never sees anything but the fields of `LogEvent`. */
async function observed<T>(deps: VariantServiceDeps, event: LogEvent["event"], requestId: string, work: () => Promise<Outcome<T>>): Promise<Result<T, ServiceError>> {
  const started = deps.nowMs();
  const { result, stats, opCount } = await work();
  deps.log({
    event,
    requestId: safeRequestId(requestId),
    outcome: result.ok ? "ok" : result.error.code,
    latencyMs: Math.max(0, deps.nowMs() - started),
    modelId: deps.modelId,
    ...stats,
    ...(opCount === undefined ? {} : { opCount }),
  });
  return result;
}

const badInput = (message: string): Result<never, ServiceError> => fail({ code: "invalid_input", message });

function checkSandbox(sandbox: string): Result<void, ServiceError> {
  return isValidSandboxId(sandbox) ? ok(undefined) : badInput("Your session is not valid. Please reload the page.");
}

function checkUser(user: string): Result<string, ServiceError> {
  const name = user.trim();
  return name.length >= 1 && name.length <= LIMITS.maxAuthorLength ? ok(name) : badInput("Pick a family member first.");
}

/** `keep` is a list of change numbers: whole numbers, no repeats, at least one, all in range. Returned in order. */
function checkSelection(keep: readonly number[], total: number): Result<number[], ServiceError> {
  const unique = new Set(keep);
  if (keep.length === 0) return badInput("Choose at least one change.");
  if (unique.size !== keep.length || keep.some((i) => !Number.isInteger(i) || i < 0 || i >= total)) {
    return badInput("That choice of changes is not valid. Please reload the suggestion.");
  }
  return ok([...unique].sort((a, b) => a - b));
}

export async function proposeVariant(
  deps: VariantServiceDeps,
  input: Request & { readonly user: string; readonly recipeId: string; readonly versionId: string; readonly prompt: string },
): Promise<Result<ProposalView, ServiceError>> {
  return observed(deps, "propose", input.requestId, async (): Promise<Outcome<ProposalView>> => {
    const sandbox = checkSandbox(input.sandbox);
    if (!sandbox.ok) return { result: sandbox };
    const user = checkUser(input.user);
    if (!user.ok) return { result: user };

    // The request must be about the version the person is looking at, and that must still be the newest one (R1.3).
    const version = await deps.recipes.getVersion(input.sandbox, input.recipeId, input.versionId);
    if (!version) return { result: fail(fixed("version_not_found")) };
    if ((await deps.recipes.getHead(input.sandbox, input.recipeId)) !== version.id) return { result: fail(fixed("stale_version")) };

    // A bad request costs nothing: it is refused before it uses up any of the visitor's allowance.
    const prompt = validatePrompt(input.prompt);
    if (!prompt.ok) return { result: fail({ code: "prompt_invalid", message: prompt.error.message }) };

    const now = deps.now();
    const allowance = await deps.limiter.consume(input.sandbox, now);
    if (!allowance.allowed) {
      return {
        result: fail(
          allowance.reason === "daily_ceiling"
            ? fixed("ai_unavailable")
            : { code: "rate_limited", message: rateLimitedMessage(allowance.retryAfterSeconds), retryAfterSeconds: allowance.retryAfterSeconds },
        ),
      };
    }

    const proposed = await propose({ client: deps.model, snapshot: version.snapshot, prompt: prompt.value, newId: deps.newId });
    if (!proposed.ok) return { result: fail(fromProposeError(proposed.error)), stats: proposed.error.stats };
    const p = proposed.value;

    const stored: StoredProposal = {
      id: deps.newId(),
      recipeId: version.recipeId,
      baseVersionId: version.id,
      ops: p.ops,
      descriptions: p.descriptions,
      ...(p.note === undefined ? {} : { note: p.note }),
      createdBy: user.value,
      expiresAt: proposalExpiry(now),
    };
    const put = await deps.proposals.put(input.sandbox, stored, now);
    if (!put.ok) {
      const e: ServiceError = put.error.code === "limit_reached" ? { code: "limit_reached", message: "You have too many open suggestions. Use or wait for one to expire." } : fixed("internal");
      return { result: fail(e), stats: p.stats };
    }

    return {
      result: ok({
        proposalId: stored.id,
        recipeId: stored.recipeId,
        baseVersionId: stored.baseVersionId,
        items: p.descriptions.map((description, index) => ({ index, description })),
        ...(p.note === undefined ? {} : { note: p.note }),
        snapshot: p.snapshot,
        highlights: highlightsFromOps(version.snapshot, p.snapshot, p.ops),
        expiresAt: stored.expiresAt,
      }),
      stats: p.stats,
      opCount: p.ops.length,
    };
  });
}

/** Load a live proposal and the version it was made for, and check that version is still the newest. */
async function openProposal(
  deps: VariantServiceDeps,
  sandbox: SandboxId,
  proposalId: string,
  now: string,
): Promise<Result<{ proposal: StoredProposal; base: Version }, ServiceError>> {
  const proposal = await deps.proposals.get(sandbox, proposalId, now);
  if (!proposal) return fail(fixed("proposal_expired"));
  const base = await deps.recipes.getVersion(sandbox, proposal.recipeId, proposal.baseVersionId);
  if (!base || (await deps.recipes.getHead(sandbox, proposal.recipeId)) !== base.id) return fail(fixed("stale_version"));
  return ok({ proposal, base });
}

/** The chosen changes applied to the version, checked again by the engine (requirements R5.3). */
function applyChosen(base: Version, proposal: StoredProposal, keep: readonly number[]) {
  const chosen: Op[] = keep.map((i) => proposal.ops[i]!);
  const preview = previewOps(base.snapshot, chosen);
  if (!preview.ok) {
    return fail({
      code: "proposal_invalid",
      message: `Change ${keep[preview.error.opIndex]! + 1} cannot be saved without the changes you left out. Include them, or ask again.`,
    });
  }
  return ok({ chosen, preview: preview.value });
}

const itemsFor = (keep: readonly number[], descriptions: readonly string[]): ChangeItem[] => keep.map((index, i) => ({ index, description: descriptions[i]! }));

export async function previewProposal(
  deps: VariantServiceDeps,
  input: Request & { readonly proposalId: string; readonly keep: readonly number[] },
): Promise<Result<PreviewView, ServiceError>> {
  return observed(deps, "preview", input.requestId, async () => {
    const sandbox = checkSandbox(input.sandbox);
    if (!sandbox.ok) return { result: sandbox };
    const opened = await openProposal(deps, input.sandbox, input.proposalId, deps.now());
    if (!opened.ok) return { result: opened };
    const keep = checkSelection(input.keep, opened.value.proposal.ops.length);
    if (!keep.ok) return { result: keep };
    const applied = applyChosen(opened.value.base, opened.value.proposal, keep.value);
    if (!applied.ok) return { result: applied };
    return {
      result: ok({
        proposalId: input.proposalId,
        items: itemsFor(keep.value, applied.value.preview.descriptions),
        snapshot: applied.value.preview.snapshot,
        highlights: highlightsFromOps(opened.value.base.snapshot, applied.value.preview.snapshot, applied.value.chosen),
      }),
      opCount: keep.value.length,
    };
  });
}

export type ApproveTarget =
  /** Save as a new recipe made from the version the suggestion was for. */
  | { readonly kind: "variant"; readonly name: string }
  /** Save as the next version of the same recipe. */
  | { readonly kind: "version" };

export async function approveProposal(
  deps: VariantServiceDeps,
  input: Request & { readonly user: string; readonly proposalId: string; readonly keep: readonly number[]; readonly target: ApproveTarget },
): Promise<Result<SavedView, ServiceError>> {
  return observed(deps, "approve", input.requestId, async () => {
    const sandbox = checkSandbox(input.sandbox);
    if (!sandbox.ok) return { result: sandbox };
    const user = checkUser(input.user);
    if (!user.ok) return { result: user };

    const now = deps.now();
    const opened = await openProposal(deps, input.sandbox, input.proposalId, now);
    if (!opened.ok) return { result: opened };
    const { proposal, base } = opened.value;
    const keep = checkSelection(input.keep, proposal.ops.length);
    if (!keep.ok) return { result: keep };
    const applied = applyChosen(base, proposal, keep.value);
    if (!applied.ok) return { result: applied };

    const versionId = deps.newId();
    const newRecipeId = input.target.kind === "variant" ? deps.newId() : undefined;
    let recipe: RecipeMeta | undefined;
    let ops = applied.value.chosen;
    let snapshot = applied.value.preview.snapshot;
    if (input.target.kind === "variant") {
      const name = input.target.name.trim();
      // The name the person chose becomes the recipe's title too, recorded as an edit so the history shows it.
      if (name !== "" && name.length <= LIMITS.maxTitleLength && name !== snapshot.title) {
        const renamed = applyOps(snapshot, [{ type: "set_title", title: name }]);
        if (renamed.ok) {
          ops = [...ops, { type: "set_title", title: name }];
          snapshot = renamed.value;
        }
      }
      const meta = parseRecipeMeta({
        id: newRecipeId,
        name,
        parentRecipeId: base.recipeId,
        parentVersionId: base.id,
        createdBy: user.value,
        createdAt: now,
      });
      if (!meta.ok) return { result: badInput(`Give the variant a name of 1 to ${LIMITS.maxTitleLength} characters.`) };
      recipe = meta.value;
    }

    const built = parseVersion({
      id: versionId,
      recipeId: recipe?.id ?? base.recipeId,
      parents: [base.id],
      author: user.value,
      createdAt: now,
      snapshot,
      ops,
    });
    if (!built.ok) return { result: fail(fixed("internal")) };

    // Claim the proposal first. If two approvals arrive together, only one gets it.
    if (!(await deps.proposals.delete(input.sandbox, proposal.id, now))) return { result: fail(fixed("proposal_expired")) };

    const saved = recipe
      ? await deps.recipes.createRecipe(input.sandbox, recipe, built.value)
      : await deps.recipes.saveVersion(input.sandbox, built.value, base.id);
    if (!saved.ok) {
      await deps.proposals.put(input.sandbox, proposal, now); // give it back, so the person need not ask the AI again
      return { result: fail(fromStoreError(saved.error)) };
    }
    return {
      result: ok({ recipeId: built.value.recipeId, versionId: built.value.id, createdRecipe: recipe !== undefined }),
      opCount: keep.value.length,
    };
  });
}
