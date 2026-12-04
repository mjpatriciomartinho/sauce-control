import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ContentBlock as BedrockContentBlock,
  type ConverseCommandInput,
  type ConverseCommandOutput,
  type Message as BedrockMessage,
} from "@aws-sdk/client-bedrock-runtime";
import { err, ok, type Result } from "../engine";
import type { ContentBlock, ModelClient, ModelClientError, ModelRequest, ModelResponse } from "./model-client";

/**
 * Amazon Bedrock through the Converse API. The only file that imports the AWS SDK (enforced by lint).
 *
 * Credentials come from the usual AWS chain: an IAM role when deployed, `AWS_PROFILE` locally. Nothing is read
 * from the request and nothing secret is ever put in a message or a log.
 */

/** What the client needs from the SDK. A test can pass a small stand-in. */
export type BedrockSender = {
  send(command: ConverseCommand, options?: { abortSignal?: AbortSignal }): Promise<ConverseCommandOutput>;
};

export type BedrockClientOptions = {
  /** Model or inference profile id, for example `global.amazon.ergo-1.0`. From configuration, never from a request. */
  readonly modelId: string;
  /** Used to build the SDK client when `sender` is not given. */
  readonly region?: string;
  readonly sender?: BedrockSender;
  /**
   * `tool` forces the one tool by name. `any` makes the model call some tool, which with one tool is the same thing:
   * use it for a model that does not accept a named choice.
   */
  readonly toolChoice?: "tool" | "any";
  /**
   * Keep the SDK's own error message, not just the error's name. For development and the smoke test only: the message
   * can echo parts of the request, so it must never reach a log in production. Off by default.
   */
  readonly includeErrorMessages?: boolean;
  /** Model-specific settings passed through as they are (for example how much to reason). */
  readonly additionalModelRequestFields?: Record<string, unknown>;
};

function toBedrockBlock(block: ContentBlock): BedrockContentBlock {
  switch (block.type) {
    case "text":
      return { text: block.text };
    case "tool_use":
      return { toolUse: { toolUseId: block.id, name: block.name, input: block.input as never } };
    case "tool_result":
      return { toolResult: { toolUseId: block.toolUseId, content: [{ text: block.content }], status: block.isError ? "error" : "success" } };
  }
}

/** Errors by name, so tests and the SDK agree without sharing classes. */
const TIMEOUT_NAMES = new Set(["AbortError", "TimeoutError", "ModelTimeoutException", "RequestTimeout"]);

function toClientError(cause: unknown, includeMessage: boolean): ModelClientError {
  const name = cause instanceof Error ? cause.name : "UnknownError";
  const text = includeMessage && cause instanceof Error && cause.message ? `Bedrock: ${name}: ${cause.message}` : `Bedrock: ${name}`;
  if (TIMEOUT_NAMES.has(name)) return { code: "model_timeout", message: text };
  // Throttling, the service being down, no access to the model, a rejected request: all mean "not available now".
  // By default only the error's name is kept. Its message can echo the request, so it is left out.
  return { code: "model_unavailable", message: text };
}

function toResponse(output: ConverseCommandOutput): ModelResponse {
  const usage = output.usage?.inputTokens !== undefined && output.usage.outputTokens !== undefined
    ? { usage: { inputTokens: output.usage.inputTokens, outputTokens: output.usage.outputTokens } }
    : {};
  const blocks = output.output?.message?.content ?? [];

  // A reply cut off by the token limit may hold a half-written tool call. Do not trust it.
  if (output.stopReason === "max_tokens") {
    return { kind: "text", text: "(the reply was cut off by the output limit)", ...usage };
  }
  for (const block of blocks) {
    if (block.toolUse?.toolUseId && block.toolUse.name) {
      return { kind: "tool_call", id: block.toolUse.toolUseId, name: block.toolUse.name, input: block.toolUse.input, ...usage };
    }
  }
  // Reasoning blocks are the model thinking aloud: ignored.
  return { kind: "text", text: blocks.map((b) => b.text ?? "").join(""), ...usage };
}

export class BedrockModelClient implements ModelClient {
  private readonly sender: BedrockSender;

  constructor(private readonly options: BedrockClientOptions) {
    this.sender = options.sender ?? new BedrockRuntimeClient({ ...(options.region === undefined ? {} : { region: options.region }) });
  }

  async call(request: ModelRequest): Promise<Result<ModelResponse, ModelClientError>> {
    const input: ConverseCommandInput = {
      modelId: this.options.modelId,
      system: [{ text: request.system }],
      messages: request.messages.map((m): BedrockMessage => ({ role: m.role, content: m.content.map(toBedrockBlock) })),
      toolConfig: {
        tools: [{ toolSpec: { name: request.tool.name, description: request.tool.description, inputSchema: { json: request.tool.inputSchema as never } } }],
        toolChoice: this.options.toolChoice === "any" ? { any: {} } : { tool: { name: request.tool.name } },
      },
      inferenceConfig: { maxTokens: request.maxOutputTokens },
      ...(this.options.additionalModelRequestFields ? { additionalModelRequestFields: this.options.additionalModelRequestFields as never } : {}),
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);
    try {
      return ok(toResponse(await this.sender.send(new ConverseCommand(input), { abortSignal: controller.signal })));
    } catch (cause) {
      // Our own timer firing is a timeout, whatever the SDK calls the error it throws.
      return err(controller.signal.aborted ? { code: "model_timeout", message: "Bedrock: timed out" } : toClientError(cause, this.options.includeErrorMessages === true));
    } finally {
      clearTimeout(timer);
    }
  }
}
