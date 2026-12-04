import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAICompatibleModelClient, chooseModel, propose, proposeEditsTool, toChatMessages, type ModelRequest } from "../../src/ai";
import { lasagna } from "../engine/fixtures";
import { healthier } from "../app/harness";

type Seen = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
const KEY = "sk-test-SECRET-key-123";

function stub(...replies: Array<Response | Error | ((signal: AbortSignal) => Promise<Response>)>) {
  const seen: Seen[] = [];
  const fetchStub = (async (url: string, init: RequestInit) => {
    seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const reply = replies.shift();
    if (!reply) throw new Error("no reply scripted");
    if (reply instanceof Error) throw reply;
    return typeof reply === "function" ? reply(init.signal!) : reply;
  }) as typeof fetch;
  return { seen, fetchStub };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const toolReply = (input: unknown, id = "call_1", extra: Record<string, unknown> = {}) =>
  json(200, {
    choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id, type: "function", function: { name: "propose_edits", arguments: typeof input === "string" ? input : JSON.stringify(input) } }] } }],
    usage: { prompt_tokens: 1200, completion_tokens: 80 },
    ...extra,
  });
const client = (f: typeof fetch, more: Record<string, unknown> = {}) =>
  new OpenAICompatibleModelClient({ baseUrl: "https://api.deepseek.com/", apiKey: KEY, model: "deepseek-flash", extraBody: { thinking: { type: "disabled" } }, fetch: f, ...more });
const request: ModelRequest = {
  system: "SYSTEM",
  messages: [{ role: "user", content: [{ type: "text", text: "recipe and request" }] }],
  tool: proposeEditsTool(),
  maxOutputTokens: 1500,
  timeoutMs: 15_000,
};

describe("OpenAICompatibleModelClient: the request", () => {
  it("posts to /chat/completions with the key only in the Authorization header, and forces the one tool", async () => {
    const { seen, fetchStub } = stub(toolReply({ ops: [] }));
    await client(fetchStub).call(request);
    expect(seen[0]!.url).toBe("https://api.deepseek.com/chat/completions");
    expect(seen[0]!.headers["Authorization"]).toBe(`Bearer ${KEY}`);
    const body = seen[0]!.body;
    expect(body).toMatchObject({
      model: "deepseek-flash",
      max_tokens: 1500,
      stream: false,
      thinking: { type: "disabled" },
      tool_choice: { type: "function", function: { name: "propose_edits" } },
      messages: [{ role: "system", content: "SYSTEM" }, { role: "user", content: "recipe and request" }],
    });
    expect(body["tools"]).toEqual([{ type: "function", function: { name: "propose_edits", description: request.tool.description, parameters: request.tool.inputSchema } }]);
    expect(JSON.stringify(body)).not.toContain(KEY);
  });

  it("sends a retry as the model's own tool call, then a tool message with the same id", () => {
    const messages = toChatMessages("S", [
      { role: "user", content: [{ type: "text", text: "first" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "call_1", name: "propose_edits", input: { ops: [1] } }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "call_1", content: "Not accepted.", isError: true }] },
    ]);
    expect(messages).toEqual([
      { role: "system", content: "S" },
      { role: "user", content: "first" },
      { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "propose_edits", arguments: '{"ops":[1]}' } }] },
      { role: "tool", tool_call_id: "call_1", content: "Not accepted." },
    ]);
  });

  it("sends a plain-text reply and the request to answer with the tool as text", () => {
    expect(toChatMessages("S", [{ role: "assistant", content: [{ type: "text", text: "Sure!" }] }, { role: "user", content: [{ type: "text", text: "Use the tool." }] }])).toEqual([
      { role: "system", content: "S" },
      { role: "assistant", content: "Sure!" },
      { role: "user", content: "Use the tool." },
    ]);
  });
});

describe("OpenAICompatibleModelClient: the reply", () => {
  it("returns the tool call with its parsed input and the token counts", async () => {
    const { fetchStub } = stub(toolReply({ ops: [{ type: "set_title", title: "x" }] }, "call_9"));
    expect(await client(fetchStub).call(request)).toEqual({
      ok: true,
      value: { kind: "tool_call", id: "call_9", name: "propose_edits", input: { ops: [{ type: "set_title", title: "x" }] }, usage: { inputTokens: 1200, outputTokens: 80 } },
    });
  });

  it("passes arguments that are not JSON on as they are, for the schema check to refuse", async () => {
    const { fetchStub } = stub(toolReply("{not json"));
    expect(await client(fetchStub).call(request)).toMatchObject({ ok: true, value: { kind: "tool_call", input: "{not json" } });
  });

  it("returns text when there is no tool call, and does not trust a reply cut off by the limit", async () => {
    const text = stub(json(200, { choices: [{ finish_reason: "stop", message: { content: "Here is a recipe" } }] }));
    expect(await client(text.fetchStub).call(request)).toEqual({ ok: true, value: { kind: "text", text: "Here is a recipe" } });
    const cut = stub(toolReply({ ops: [] }, "c", { choices: [{ finish_reason: "length", message: { tool_calls: [{ id: "c", function: { name: "propose_edits", arguments: '{"ops":[' } }] } }] }));
    expect(await client(cut.fetchStub).call(request)).toMatchObject({ ok: true, value: { kind: "text" } });
  });

  it("copes with an empty or odd reply", async () => {
    for (const body of [{}, { choices: [] }, { choices: [{ message: {} }] }]) {
      const { fetchStub } = stub(json(200, body));
      expect(await client(fetchStub).call(request)).toEqual({ ok: true, value: { kind: "text", text: "" } });
    }
    const notJson = stub(new Response("<html>", { status: 200 }));
    expect(await client(notJson.fetchStub).call(request)).toMatchObject({ ok: false, error: { code: "model_unavailable" } });
  });
});

describe("OpenAICompatibleModelClient: failures come back as results", () => {
  it.each([
    [401, "model_unavailable"], [402, "model_unavailable"], [429, "model_unavailable"], [500, "model_unavailable"], [503, "model_unavailable"], [408, "model_timeout"], [504, "model_timeout"],
  ])("HTTP %i is %s, with only the status by default", async (status, code) => {
    const { fetchStub } = stub(json(status, { error: { message: "Authentication Fails, your key sk-... is invalid" } }));
    expect(await client(fetchStub).call(request)).toEqual({ ok: false, error: { code, message: `HTTP ${status}` } });
  });

  it("keeps the provider's message when asked to, for the smoke test", async () => {
    const { fetchStub } = stub(json(402, { error: { message: "Insufficient Balance" } }));
    expect(await client(fetchStub, { includeErrorMessages: true }).call(request)).toEqual({ ok: false, error: { code: "model_unavailable", message: "HTTP 402: Insufficient Balance" } });
  });

  it("reports a network failure, and a timeout when its own timer fired", async () => {
    const net = stub(new TypeError("fetch failed"));
    expect(await client(net.fetchStub).call(request)).toEqual({ ok: false, error: { code: "model_unavailable", message: "TypeError" } });
    const slow = stub((signal) => new Promise<Response>((_r, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))));
    expect(await client(slow.fetchStub).call({ ...request, timeoutMs: 20 })).toEqual({ ok: false, error: { code: "model_timeout", message: "timed out" } });
  });

  it("never puts the key in an error", async () => {
    const { fetchStub } = stub(json(401, { error: { message: `bad key ${KEY}` } }));
    const plain = await client(fetchStub).call(request);
    expect(JSON.stringify(plain)).not.toContain(KEY);
  });
});

describe("with propose, end to end", () => {
  it("turns a reply into a validated proposal, and retries in the provider's format", async () => {
    const { seen, fetchStub } = stub(toolReply({ ops: [{ type: "remove_ingredient", id: "ing_margarine" }] }, "call_a"), toolReply(healthier, "call_b"));
    let n = 0;
    const r = await propose({ client: client(fetchStub), snapshot: lasagna, prompt: "make it healthier", newId: () => `n${++n}` });
    expect(r).toMatchObject({ ok: true, value: { descriptions: ["Swap butter for 3 tbsp olive oil", "Change onion from 1 to ⅔", "Change mozzarella from 250 g to 150 g"], stats: { calls: 2, inputTokens: 2400, outputTokens: 160 } } });
    const retry = seen[1]!.body["messages"] as { role: string; tool_call_id?: string }[];
    expect(retry.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"]);
    expect(retry[3]!.tool_call_id).toBe("call_a");
  });
});

describe("chooseModel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses DeepSeek with thinking off when asked and the key is set", () => {
    const c = chooseModel({ AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: KEY });
    expect([c.modelId, c.demoModel, c.warning]).toEqual(["deepseek:deepseek-flash", false, undefined]);
    expect(c.model).toBeInstanceOf(OpenAICompatibleModelClient);
    expect(chooseModel({ AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: KEY, DEEPSEEK_MODEL: "deepseek-v4-pro" }).modelId).toBe("deepseek:deepseek-v4-pro");
  });

  it("sets DeepSeek up to accept a forced tool: thinking off, at DeepSeek's address", async () => {
    const { seen, fetchStub } = stub(toolReply({ ops: [] }));
    vi.stubGlobal("fetch", fetchStub);
    await chooseModel({ AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: KEY }).model.call(request);
    expect(seen[0]!.url).toBe("https://api.deepseek.com/chat/completions");
    expect(seen[0]!.body).toMatchObject({ model: "deepseek-flash", thinking: { type: "disabled" }, tool_choice: { type: "function" } });
  });

  it("falls back to the demo assistant, with a warning that names no secret, when the key is missing", () => {
    for (const key of [undefined, "", "   "]) {
      const c = chooseModel({ AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: key });
      expect([c.modelId, c.demoModel]).toEqual(["demo", true]);
      expect(c.warning).toMatch(/DEEPSEEK_API_KEY is not set/);
    }
  });

  it("uses Bedrock when asked, and the demo assistant otherwise", () => {
    expect(chooseModel({ AI_PROVIDER: "bedrock" }).modelId).toBe("bedrock:global.amazon.ergo-1.0");
    expect(chooseModel({}).demoModel).toBe(true);
    expect(chooseModel({ AI_PROVIDER: "something-else" }).demoModel).toBe(true);
  });

  it("never puts the key in the model id it logs", () => {
    expect(JSON.stringify({ ...chooseModel({ AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: KEY }), model: undefined })).not.toContain(KEY);
  });
});
