import { describe, expect, it } from "vitest";
import { FakeModelClient, failure, textOnly, toolCall, type ModelRequest } from "../../src/ai";

const request: ModelRequest = {
  system: "s",
  messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
  tool: { name: "propose_edits", description: "d", inputSchema: { type: "object" } },
  maxOutputTokens: 100,
  timeoutMs: 1000,
};

describe("FakeModelClient", () => {
  it("plays the script in order and records each request", async () => {
    const client = new FakeModelClient([toolCall({ a: 1 }), textOnly("sorry")]);
    expect(client.remaining).toBe(2);
    expect(await client.call(request)).toEqual({ ok: true, value: { kind: "tool_call", id: "toolu_fake", name: "propose_edits", input: { a: 1 } } });
    expect(await client.call({ ...request, system: "second" })).toEqual({ ok: true, value: { kind: "text", text: "sorry" } });
    expect(client.requests.map((r) => r.system)).toEqual(["s", "second"]);
    expect(client.remaining).toBe(0);
  });

  it("returns scripted failures as errors, not exceptions", async () => {
    const client = new FakeModelClient([failure("model_timeout", "too slow"), failure("model_unavailable")]);
    expect(await client.call(request)).toEqual({ ok: false, error: { code: "model_timeout", message: "too slow" } });
    expect(await client.call(request)).toEqual({ ok: false, error: { code: "model_unavailable", message: "model_unavailable" } });
  });

  it("lets a step decide from the request", async () => {
    const client = new FakeModelClient([(r) => toolCall({ saw: r.messages.length })]);
    expect(await client.call(request)).toMatchObject({ ok: true, value: { input: { saw: 1 } } });
  });

  it("carries usage and custom ids through", async () => {
    const client = new FakeModelClient([toolCall({}, { id: "t1", name: "other", usage: { inputTokens: 10, outputTokens: 5 } })]);
    expect(await client.call(request)).toMatchObject({ value: { id: "t1", name: "other", usage: { inputTokens: 10, outputTokens: 5 } } });
  });

  it("throws when the test asks for more calls than it scripted", async () => {
    const client = new FakeModelClient([]);
    await expect(client.call(request)).rejects.toThrow(/no scripted response/);
  });
});
