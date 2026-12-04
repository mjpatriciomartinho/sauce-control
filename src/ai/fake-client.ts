import { err, ok, type Result } from "../engine";
import type { ModelClient, ModelClientError, ModelRequest, ModelResponse, Usage } from "./model-client";

/** One scripted reply: a response, an error, or a function that decides from the request. */
export type ScriptedStep =
  | ModelResponse
  | { readonly error: ModelClientError }
  | ((request: ModelRequest) => ModelResponse | { readonly error: ModelClientError });

/** A model call that returns the scripted tool input. Pass anything: tests often send invalid input on purpose. */
export const toolCall = (input: unknown, options: { id?: string; name?: string; usage?: Usage } = {}): ModelResponse => ({
  kind: "tool_call",
  id: options.id ?? "toolu_fake",
  name: options.name ?? "propose_edits",
  input,
  ...(options.usage ? { usage: options.usage } : {}),
});

export const textOnly = (text: string): ModelResponse => ({ kind: "text", text });

export const failure = (code: ModelClientError["code"], message: string = code): { error: ModelClientError } => ({ error: { code, message } });

/**
 * Plays back a script, one step per call, and records every request so tests can inspect what was sent.
 * Running out of script throws: that is a mistake in the test, not a model failure.
 */
export class FakeModelClient implements ModelClient {
  readonly requests: ModelRequest[] = [];
  private next = 0;

  constructor(private readonly script: readonly ScriptedStep[]) {}

  get remaining(): number {
    return this.script.length - this.next;
  }

  async call(request: ModelRequest): Promise<Result<ModelResponse, ModelClientError>> {
    this.requests.push(request);
    const step = this.script[this.next++];
    if (step === undefined) throw new Error(`FakeModelClient: call ${this.next} has no scripted response.`);
    const outcome = typeof step === "function" ? step(request) : step;
    return "error" in outcome ? err(outcome.error) : ok(outcome);
  }
}
