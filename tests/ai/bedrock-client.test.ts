import type { ConverseCommand, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BedrockModelClient, propose, proposeEditsTool, type BedrockSender, type ModelRequest } from "../../src/ai";
import { lasagna } from "../engine/fixtures";
import { healthier } from "../app/harness";

type Reply = ConverseCommandOutput | Error | ((command: ConverseCommand, signal?: AbortSignal) => Promise<ConverseCommandOutput>);

/** Stands in for the SDK: records every command and plays back replies. */
class StubSender implements BedrockSender {
  readonly commands: ConverseCommand[] = [];
  private next = 0;
  constructor(private readonly replies: readonly Reply[]) {}
  async send(command: ConverseCommand, options?: { abortSignal?: AbortSignal }): Promise<ConverseCommandOutput> {
    this.commands.push(command);
    const reply = this.replies[this.next++];
    if (reply === undefined) throw new Error("no more replies scripted");
    if (reply instanceof Error) throw reply;
    return typeof reply === "function" ? reply(command, options?.abortSignal) : reply;
  }
}

const named = (name: string, message = name): Error => Object.assign(new Error(message), { name });
const output = (content: unknown[], extra: Record<string, unknown> = {}): ConverseCommandOutput =>
  ({ output: { message: { role: "assistant", content } }, stopReason: "end_turn", usage: { inputTokens: 900, outputTokens: 120, totalTokens: 1020 }, $metadata: {}, ...extra }) as unknown as ConverseCommandOutput;
const toolUse = (input: unknown, id = "tu_1", name = "propose_edits") => ({ toolUse: { toolUseId: id, name, input } });

const request: ModelRequest = {
  system: "SYSTEM TEXT",
  messages: [{ role: "user", content: [{ type: "text", text: "the recipe and request" }] }],
  tool: proposeEditsTool(),
  maxOutputTokens: 1500,
  timeoutMs: 15_000,
};
const client = (replies: Reply[], options: Partial<ConstructorParameters<typeof BedrockModelClient>[0]> = {}) => {
  const sender = new StubSender(replies);
  return { sender, client: new BedrockModelClient({ modelId: "global.amazon.ergo-1.0", sender, ...options }) };
};

afterEach(() => vi.useRealTimers());

describe("BedrockModelClient: the request", () => {
  it("sends the model, instructions, messages and the one tool, forced by name", async () => {
    const { client: c, sender } = client([output([toolUse({})])]);
    await c.call(request);
    const input = sender.commands[0]!.input;
    expect(input.modelId).toBe("global.amazon.ergo-1.0");
    expect(input.system).toEqual([{ text: "SYSTEM TEXT" }]);
    expect(input.messages).toEqual([{ role: "user", content: [{ text: "the recipe and request" }] }]);
    expect(input.inferenceConfig).toEqual({ maxTokens: 1500 });
    expect(input.toolConfig?.toolChoice).toEqual({ tool: { name: "propose_edits" } });
    expect(input.toolConfig?.tools).toHaveLength(1);
    const spec = input.toolConfig!.tools![0]!.toolSpec!;
    expect(spec.name).toBe("propose_edits");
    expect(spec.description).toBe(request.tool.description);
    expect(spec.inputSchema).toEqual({ json: request.tool.inputSchema });
  });

  it("can ask for any tool instead, for a model that does not take a named choice", async () => {
    const { client: c, sender } = client([output([toolUse({})])], { toolChoice: "any" });
    await c.call(request);
    expect(sender.commands[0]!.input.toolConfig?.toolChoice).toEqual({ any: {} });
  });

  it("passes model-specific settings through untouched, and leaves them out otherwise", async () => {
    const withFields = client([output([toolUse({})])], { additionalModelRequestFields: { reasoning_effort: "low" } });
    await withFields.client.call(request);
    expect(withFields.sender.commands[0]!.input.additionalModelRequestFields).toEqual({ reasoning_effort: "low" });
    const without = client([output([toolUse({})])]);
    await without.client.call(request);
    expect(without.sender.commands[0]!.input).not.toHaveProperty("additionalModelRequestFields");
  });

  it("sends a retry as the model's own tool call followed by an error result", async () => {
    const { client: c, sender } = client([output([toolUse({})])]);
    await c.call({
      ...request,
      messages: [
        request.messages[0]!,
        { role: "assistant", content: [{ type: "tool_use", id: "tu_1", name: "propose_edits", input: { ops: [] } }] },
        { role: "user", content: [{ type: "tool_result", toolUseId: "tu_1", content: "Not accepted.", isError: true }] },
      ],
    });
    const messages = sender.commands[0]!.input.messages!;
    expect(messages[1]).toEqual({ role: "assistant", content: [{ toolUse: { toolUseId: "tu_1", name: "propose_edits", input: { ops: [] } } }] });
    expect(messages[2]).toEqual({ role: "user", content: [{ toolResult: { toolUseId: "tu_1", content: [{ text: "Not accepted." }], status: "error" } }] });
  });

  it("marks a successful tool result as a success, and sends plain text back as text", async () => {
    const { client: c, sender } = client([output([toolUse({})])]);
    await c.call({
      ...request,
      messages: [
        { role: "assistant", content: [{ type: "text", text: "Sure, here it is" }] },
        { role: "user", content: [{ type: "tool_result", toolUseId: "x", content: "ok" }, { type: "text", text: "Reply only by calling the tool." }] },
      ],
    });
    const messages = sender.commands[0]!.input.messages!;
    expect(messages[0]).toEqual({ role: "assistant", content: [{ text: "Sure, here it is" }] });
    expect(messages[1]!.content![0]).toEqual({ toolResult: { toolUseId: "x", content: [{ text: "ok" }], status: "success" } });
  });
});

describe("BedrockModelClient: the reply", () => {
  it("returns the tool call, with the token counts", async () => {
    const input = { ops: [{ type: "set_title", title: "Lighter" }] };
    const r = await client([output([toolUse(input, "tu_9")])]).client.call(request);
    expect(r).toEqual({ ok: true, value: { kind: "tool_call", id: "tu_9", name: "propose_edits", input, usage: { inputTokens: 900, outputTokens: 120 } } });
  });

  it("finds the tool call among text and reasoning, and ignores the reasoning", async () => {
    const r = await client([output([{ reasoningContent: { reasoningText: { text: "thinking..." } } }, { text: "Here you go." }, toolUse({ a: 1 })])]).client.call(request);
    expect(r).toMatchObject({ ok: true, value: { kind: "tool_call", input: { a: 1 } } });
  });

  it("returns plain text when the model did not call the tool, joined, without the reasoning", async () => {
    const r = await client([output([{ reasoningContent: { reasoningText: { text: "SECRET THOUGHTS" } } }, { text: "Hello " }, { text: "there" }])]).client.call(request);
    expect(r).toEqual({ ok: true, value: { kind: "text", text: "Hello there", usage: { inputTokens: 900, outputTokens: 120 } } });
  });

  it("does not trust a reply that was cut off by the output limit, even if it holds a tool call", async () => {
    const r = await client([output([toolUse({ ops: [{ type: "set_ti" }] })], { stopReason: "max_tokens" })]).client.call(request);
    expect(r).toMatchObject({ ok: true, value: { kind: "text", usage: { outputTokens: 120 } } });
  });

  it("copes with a reply that has no content or no usage", async () => {
    const empty = { output: { message: { role: "assistant", content: [] } }, stopReason: "end_turn", $metadata: {} } as unknown as ConverseCommandOutput;
    expect(await client([empty]).client.call(request)).toEqual({ ok: true, value: { kind: "text", text: "" } });
    const none = { stopReason: "end_turn", $metadata: {} } as unknown as ConverseCommandOutput;
    expect(await client([none]).client.call(request)).toEqual({ ok: true, value: { kind: "text", text: "" } });
  });
});

describe("BedrockModelClient: failures come back as results, never as exceptions", () => {
  it.each([
    ["AbortError", "model_timeout"],
    ["TimeoutError", "model_timeout"],
    ["ModelTimeoutException", "model_timeout"],
    ["ThrottlingException", "model_unavailable"],
    ["ServiceUnavailableException", "model_unavailable"],
    ["ModelNotReadyException", "model_unavailable"],
    ["AccessDeniedException", "model_unavailable"],
    ["ValidationException", "model_unavailable"],
    ["InternalServerException", "model_unavailable"],
    ["CredentialsProviderError", "model_unavailable"],
  ])("%s becomes %s", async (name, code) => {
    const r = await client([named(name)]).client.call(request);
    expect(r).toEqual({ ok: false, error: { code, message: `Bedrock: ${name}` } });
  });

  it("keeps only the error's name: its message can echo the request", async () => {
    const r = await client([named("ValidationException", "Bad request: SECRET-RECIPE-TEXT and the prompt")]).client.call(request);
    expect(JSON.stringify(r)).not.toContain("SECRET");
  });

  it("can keep the SDK's message for development, and does not by default", async () => {
    const thrown = () => named("AccessDeniedException", "Your account is currently being verified.");
    const off = await client([thrown()]).client.call(request);
    expect(off).toEqual({ ok: false, error: { code: "model_unavailable", message: "Bedrock: AccessDeniedException" } });
    const on = await client([thrown()], { includeErrorMessages: true }).client.call(request);
    expect(on).toEqual({ ok: false, error: { code: "model_unavailable", message: "Bedrock: AccessDeniedException: Your account is currently being verified." } });
    const noText = await client([named("ThrottlingException", "")], { includeErrorMessages: true }).client.call(request);
    expect(noText).toMatchObject({ error: { message: "Bedrock: ThrottlingException" } });
  });

  it("copes with anything being thrown", async () => {
    for (const thrown of ["a string", 42, null, undefined, { weird: true }]) {
      const sender: BedrockSender = { send: () => { throw thrown; } };
      const r = await new BedrockModelClient({ modelId: "m", sender }).call(request);
      expect(r).toMatchObject({ ok: false, error: { code: "model_unavailable" } });
    }
  });

  it("gives up when the time is up, and tells the SDK to stop", async () => {
    let signal: AbortSignal | undefined;
    const waiting = (_: ConverseCommand, s?: AbortSignal) => {
      signal = s;
      return new Promise<ConverseCommandOutput>((_resolve, reject) => s?.addEventListener("abort", () => reject(named("AbortError"))));
    };
    const r = await client([waiting]).client.call({ ...request, timeoutMs: 25 });
    expect(r).toEqual({ ok: false, error: { code: "model_timeout", message: "Bedrock: timed out" } });
    expect(signal?.aborted).toBe(true);
  });

  it("reports a timeout when its own timer fired, whatever error the SDK threw", async () => {
    const odd = (_: ConverseCommand, s?: AbortSignal) => new Promise<ConverseCommandOutput>((_r, reject) => s?.addEventListener("abort", () => reject(named("SomethingElse"))));
    const r = await client([odd]).client.call({ ...request, timeoutMs: 20 });
    expect(r).toMatchObject({ ok: false, error: { code: "model_timeout" } });
  });

  it("leaves no timer running after a reply or a failure", async () => {
    vi.useFakeTimers();
    await client([output([toolUse({})])]).client.call(request);
    expect(vi.getTimerCount()).toBe(0);
    await client([named("ThrottlingException")]).client.call(request);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("BedrockModelClient with propose, end to end", () => {
  it("turns a model reply into a validated proposal", async () => {
    const { client: c, sender } = client([output([toolUse(healthier)])]);
    let n = 0;
    const result = await propose({ client: c, snapshot: lasagna, prompt: "make it healthier", newId: () => `n${++n}` });
    expect(result).toMatchObject({ ok: true, value: { descriptions: ["Swap butter for 3 tbsp olive oil", "Change onion from 1 to ⅔", "Change mozzarella from 250 g to 150 g"] } });
    expect(sender.commands).toHaveLength(1);
    expect(sender.commands[0]!.input.system?.[0]?.text).toContain("propose_edits");
  });

  it("sends the retry conversation in the shape Bedrock expects", async () => {
    const bad = output([toolUse({ ops: [{ type: "remove_ingredient", id: "ing_margarine" }] }, "tu_a")]);
    const { client: c, sender } = client([bad, output([toolUse({ ops: [{ type: "remove_ingredient", id: "ing_butter" }] }, "tu_b")])]);
    const result = await propose({ client: c, snapshot: lasagna, prompt: "no butter", newId: () => "x" });
    expect(result).toMatchObject({ ok: true, value: { descriptions: ["Remove butter"], stats: { calls: 2, inputTokens: 1800, outputTokens: 240 } } });
    const second = sender.commands[1]!.input.messages!;
    expect(second.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(second[1]!.content![0]).toHaveProperty("toolUse.toolUseId", "tu_a");
    expect(second[2]!.content![0]).toMatchObject({ toolResult: { toolUseId: "tu_a", status: "error" } });
  });

  it("reports a model that is down as a clear error", async () => {
    const { client: c } = client([named("ThrottlingException")]);
    const result = await propose({ client: c, snapshot: lasagna, prompt: "x", newId: () => "x" });
    expect(result).toMatchObject({ ok: false, error: { code: "model_unavailable" } });
  });
});
