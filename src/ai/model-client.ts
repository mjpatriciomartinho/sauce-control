import type { Result } from "../engine";

/**
 * The only thing the AI layer knows about a language model. `bedrock-client.ts` implements it for Amazon Bedrock,
 * `fake-client.ts` scripts it for tests. No test and no development run needs a real model.
 */

/** A JSON Schema object, as the model's tool-calling API expects. */
export type JsonSchema = Readonly<Record<string, unknown>>;

export type ToolDefinition = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
};

export type ContentBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "tool_use"; readonly id: string; readonly name: string; readonly input: unknown }
  | { readonly type: "tool_result"; readonly toolUseId: string; readonly content: string; readonly isError?: boolean };

export type Message = { readonly role: "user" | "assistant"; readonly content: readonly ContentBlock[] };

export type ModelRequest = {
  readonly system: string;
  readonly messages: readonly Message[];
  /** The one tool the model may use. Implementations MUST force the model to call it. */
  readonly tool: ToolDefinition;
  readonly maxOutputTokens: number;
  /** Give up after this long. The client returns `model_timeout`. */
  readonly timeoutMs: number;
};

export type Usage = { readonly inputTokens: number; readonly outputTokens: number };

export type ModelResponse =
  | { readonly kind: "tool_call"; readonly id: string; readonly name: string; readonly input: unknown; readonly usage?: Usage }
  /** The model answered in prose instead of calling the tool. Treated as a failure by the caller. */
  | { readonly kind: "text"; readonly text: string; readonly usage?: Usage };

export type ModelClientError = {
  readonly code: "model_timeout" | "model_unavailable";
  readonly message: string;
};

export interface ModelClient {
  /** Never throws for expected failures (timeout, throttling, service down): those come back as `{ ok: false }`. */
  call(request: ModelRequest): Promise<Result<ModelResponse, ModelClientError>>;
}
