import { err, ok, type Result } from "../engine";
import type { ContentBlock, Message, ModelClient, ModelClientError, ModelRequest, ModelResponse } from "./model-client";

/**
 * Any model behind an OpenAI-style "chat completions" endpoint: DeepSeek, and others that speak the same format.
 * Plain `fetch`, no SDK. The API key goes only into the Authorization header: never into a message, a log or an error.
 */

export type OpenAICompatibleOptions = {
  /** For example `https://api.deepseek.com`. `/chat/completions` is added. */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  /** Extra fields for the request body, as the provider needs: DeepSeek needs `{ thinking: { type: "disabled" } }` to force a tool. */
  readonly extraBody?: Readonly<Record<string, unknown>>;
  /** For tests. */
  readonly fetch?: typeof fetch;
  /** Keep the provider's error text. For development and the smoke test only: it can echo the request. Off by default. */
  readonly includeErrorMessages?: boolean;
};

type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

/** Our conversation in the provider's shape. A tool result becomes a `tool` message; text stays a user message. */
export function toChatMessages(system: string, messages: readonly Message[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: "system", content: system }];
  for (const message of messages) {
    if (message.role === "assistant") {
      const text = message.content.filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text").map((b) => b.text).join("");
      const calls = message.content
        .filter((b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use")
        .map((b) => ({ id: b.id, type: "function" as const, function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      out.push(calls.length > 0 ? { role: "assistant", content: text === "" ? null : text, tool_calls: calls } : { role: "assistant", content: text });
      continue;
    }
    for (const block of message.content) {
      if (block.type === "tool_result") out.push({ role: "tool", tool_call_id: block.toolUseId, content: block.content });
    }
    const text = message.content.filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text").map((b) => b.text).join("\n");
    if (text !== "") out.push({ role: "user", content: text });
  }
  return out;
}

type ChatResponse = {
  choices?: { finish_reason?: string; message?: { content?: string | null; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
};

function toResponse(body: ChatResponse): ModelResponse {
  const usage =
    typeof body.usage?.prompt_tokens === "number" && typeof body.usage.completion_tokens === "number"
      ? { usage: { inputTokens: body.usage.prompt_tokens, outputTokens: body.usage.completion_tokens } }
      : {};
  const choice = body.choices?.[0];
  // A reply cut off by the token limit may hold a half-written tool call. Do not trust it.
  if (choice?.finish_reason === "length") return { kind: "text", text: "(the reply was cut off by the output limit)", ...usage };
  const call = choice?.message?.tool_calls?.find((c) => c.id && c.function?.name);
  if (call) {
    let input: unknown;
    try {
      input = JSON.parse(call.function!.arguments ?? "");
    } catch {
      input = call.function!.arguments ?? ""; // not JSON: the schema check will say so, and the model gets one retry
    }
    return { kind: "tool_call", id: call.id!, name: call.function!.name!, input, ...usage };
  }
  return { kind: "text", text: choice?.message?.content ?? "", ...usage };
}

export class OpenAICompatibleModelClient implements ModelClient {
  constructor(private readonly options: OpenAICompatibleOptions) {}

  async call(request: ModelRequest): Promise<Result<ModelResponse, ModelClientError>> {
    const body = {
      model: this.options.model,
      messages: toChatMessages(request.system, request.messages),
      tools: [{ type: "function", function: { name: request.tool.name, description: request.tool.description, parameters: request.tool.inputSchema } }],
      tool_choice: { type: "function", function: { name: request.tool.name } },
      max_tokens: request.maxOutputTokens,
      stream: false,
      ...this.options.extraBody,
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);
    const doFetch = this.options.fetch ?? fetch;
    const describe = async (prefix: string, response?: Response): Promise<string> => {
      if (!this.options.includeErrorMessages || !response) return prefix;
      const text = await response.text().catch(() => "");
      let detail = text.slice(0, 300);
      try {
        detail = (JSON.parse(text) as ChatResponse).error?.message ?? detail;
      } catch {
        // keep the raw text
      }
      return detail ? `${prefix}: ${detail}` : prefix;
    };

    try {
      const response = await doFetch(`${this.options.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.options.apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        const message = await describe(`HTTP ${response.status}`, response);
        return err({ code: response.status === 408 || response.status === 504 ? "model_timeout" : "model_unavailable", message });
      }
      const parsed = (await response.json().catch(() => null)) as ChatResponse | null;
      if (!parsed) return err({ code: "model_unavailable", message: "The reply was not JSON." });
      return ok(toResponse(parsed));
    } catch (cause) {
      if (controller.signal.aborted) return err({ code: "model_timeout", message: "timed out" });
      const name = cause instanceof Error ? cause.name : "UnknownError";
      return err({ code: "model_unavailable", message: this.options.includeErrorMessages && cause instanceof Error ? `${name}: ${cause.message}` : name });
    } finally {
      clearTimeout(timer);
    }
  }
}
