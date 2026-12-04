import { applyOps, err, ok, previewOps, type Op, type OpError, type Result, type Snapshot } from "../engine";
import { PROPOSE_TOOL_NAME, assignIds, parseProposeInput, proposeEditsTool, type IdGenerator } from "./draft-ops";
import type { ContentBlock, Message, ModelClient, ModelResponse, Usage } from "./model-client";
import { SYSTEM_PROMPT, buildUserMessage, validatePrompt } from "./prompt";

/** Limits for one model call (design: cost and abuse controls). Two calls at most, so about 30 seconds in the worst case. */
export const MAX_OUTPUT_TOKENS = 1500;
export const MODEL_TIMEOUT_MS = 15_000;
export const MAX_ATTEMPTS = 2;

/** What happened, for logging. Never contains the request or any recipe text. */
export type CallStats = { readonly calls: number; readonly inputTokens: number; readonly outputTokens: number };

/**
 * A validated proposal: nothing has been saved. `ops` are engine ops with ids assigned, `descriptions` are the engine's
 * plain-English line for each (one per op, in order), `snapshot` is the recipe as it would be.
 * `note` is the assistant's own words: show it labelled as the assistant's note, and never use it to decide anything.
 */
export type Proposal = {
  readonly ops: Op[];
  readonly descriptions: string[];
  readonly snapshot: Snapshot;
  readonly note?: string;
  readonly stats: CallStats;
};

export type ProposeErrorCode =
  | "prompt_invalid"
  | "model_timeout"
  | "model_unavailable"
  | "model_refused"
  | "proposal_invalid"
  | "no_changes";

export type ProposeError = {
  readonly code: ProposeErrorCode;
  /** Plain words, safe to show to the person. */
  readonly message: string;
  /** For `model_refused`: the assistant's reason. Untrusted text: show it as text, never as markup. */
  readonly reason?: string;
  /** Why it failed, for logs and tests, never for the person: for `proposal_invalid` the last attempt's problem, for a model failure the client's error name. */
  readonly detail?: string;
  readonly stats: CallStats;
};

export type ProposeParams = {
  readonly client: ModelClient;
  /** The recipe version the person is looking at. */
  readonly snapshot: Snapshot;
  /** What the person typed. Checked here: 1 to 500 characters. */
  readonly prompt: string;
  /** Where ids for new items come from. */
  readonly newId: IdGenerator;
};

const MESSAGES = {
  prompt_invalid: "",
  model_timeout: "The assistant took too long to answer. Please try again.",
  model_unavailable: "The assistant is not available right now. Please try again in a moment.",
  proposal_invalid: "I couldn't make that change. Try describing it in a different way.",
  no_changes: "That would not change anything in the recipe.",
} as const;

const signature = (s: Snapshot): string =>
  JSON.stringify([
    s.title,
    s.servings,
    s.ingredients.map((i) => [i.id, i.name, i.qty.n, i.qty.d, i.unit, i.note ?? null]),
    s.steps.map((x) => [x.id, x.text]),
  ]);

/** Keep only the ops that change the recipe (requirements R3.3). A no-op changes nothing, so later ops cannot depend on it. */
function dropNoOps(snapshot: Snapshot, ops: readonly Op[]): Op[] {
  const kept: Op[] = [];
  let current = snapshot;
  for (const op of ops) {
    const next = applyOps(current, [op]);
    if (!next.ok || signature(next.value) === signature(current)) continue;
    kept.push(op);
    current = next.value;
  }
  return kept;
}

const describeOpError = (error: OpError): string => `Edit ${error.opIndex + 1} was rejected: ${error.message}`;

type Checked =
  | { readonly kind: "proposal"; readonly ops: Op[]; readonly note: string | undefined }
  | { readonly kind: "refusal"; readonly reason: string }
  | { readonly kind: "retry"; readonly detail: string; readonly assistant: ContentBlock; readonly feedback: ContentBlock }
  | { readonly kind: "failed"; readonly detail: string };

/** Judge one model response: parse it, assign ids, run it through the engine. Nothing is saved. */
function check(response: ModelResponse, snapshot: Snapshot, newId: IdGenerator): Checked {
  const ask = `Reply only by calling ${PROPOSE_TOOL_NAME}, with ops or a refusal.`;

  if (response.kind === "text") {
    return {
      kind: "retry",
      detail: "The model answered in plain text.",
      assistant: { type: "text", text: response.text },
      feedback: { type: "text", text: `You replied with text. ${ask}` },
    };
  }

  const asked: ContentBlock = { type: "tool_use", id: response.id, name: response.name, input: response.input };
  const reject = (detail: string): Checked => ({
    kind: "retry",
    detail,
    assistant: asked,
    feedback: { type: "tool_result", toolUseId: response.id, content: `Not accepted. ${detail} ${ask}`, isError: true },
  });

  if (response.name !== PROPOSE_TOOL_NAME) return reject(`There is no tool named "${response.name}".`);

  const parsed = parseProposeInput(response.input);
  if (!parsed.ok) {
    const lines = parsed.error.issues.slice(0, 5).map((i) => `${i.path}: ${i.message}`);
    return reject(`The input is not valid. ${lines.join(" ")}`);
  }
  if (parsed.value.kind === "refusal") return { kind: "refusal", reason: parsed.value.reason };

  const assigned = assignIds(parsed.value.ops, newId, [...snapshot.ingredients.map((i) => i.id), ...snapshot.steps.map((s) => s.id)]);
  if (!assigned.ok) return { kind: "failed", detail: assigned.error.message };

  const preview = previewOps(snapshot, assigned.value);
  if (!preview.ok) return reject(describeOpError(preview.error));

  return { kind: "proposal", ops: assigned.value, note: parsed.value.note };
}

/**
 * Ask the model for edits to a recipe and return a validated proposal. Has no side effects: nothing is saved
 * (requirements R3.4). The model may be called twice: if its first answer is unusable, it is told what was wrong once.
 */
export async function propose(params: ProposeParams): Promise<Result<Proposal, ProposeError>> {
  const { client, snapshot, newId } = params;
  let calls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  const stats = (): CallStats => ({ calls, inputTokens, outputTokens });
  const fail = (code: ProposeErrorCode, extra: { message?: string; reason?: string; detail?: string } = {}) =>
    err<ProposeError>({
      code,
      message: extra.message ?? MESSAGES[code as keyof typeof MESSAGES],
      ...(extra.reason === undefined ? {} : { reason: extra.reason }),
      ...(extra.detail === undefined ? {} : { detail: extra.detail }),
      stats: stats(),
    });

  const request = validatePrompt(params.prompt);
  if (!request.ok) return fail("prompt_invalid", { message: request.error.message });

  const tool = proposeEditsTool();
  const messages: Message[] = [buildUserMessage(snapshot, request.value)];
  let lastDetail = "";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const reply = await client.call({ system: SYSTEM_PROMPT, messages, tool, maxOutputTokens: MAX_OUTPUT_TOKENS, timeoutMs: MODEL_TIMEOUT_MS });
    calls++;
    if (!reply.ok) return fail(reply.error.code, { detail: reply.error.message });
    const usage: Usage | undefined = reply.value.usage;
    inputTokens += usage?.inputTokens ?? 0;
    outputTokens += usage?.outputTokens ?? 0;

    const checked = check(reply.value, snapshot, newId);
    switch (checked.kind) {
      case "refusal":
        return fail("model_refused", { message: `The assistant can't do that: ${checked.reason}`, reason: checked.reason });
      case "failed":
        return fail("proposal_invalid", { detail: checked.detail });
      case "retry":
        lastDetail = checked.detail;
        messages.push({ role: "assistant", content: [checked.assistant] }, { role: "user", content: [checked.feedback] });
        continue;
      case "proposal": {
        const ops = dropNoOps(snapshot, checked.ops);
        if (ops.length === 0) return fail("no_changes");
        const preview = previewOps(snapshot, ops);
        if (!preview.ok) return fail("proposal_invalid", { detail: describeOpError(preview.error) });
        // Edits that cancel each other out (add a step, then remove it) leave the recipe as it was.
        if (signature(preview.value.snapshot) === signature(snapshot)) return fail("no_changes");
        return ok({
          ops,
          descriptions: [...preview.value.descriptions],
          snapshot: preview.value.snapshot,
          ...(checked.note === undefined ? {} : { note: checked.note }),
          stats: stats(),
        });
      }
    }
  }
  return fail("proposal_invalid", { detail: lastDetail });
}
