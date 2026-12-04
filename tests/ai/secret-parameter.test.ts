import { describe, expect, it, vi } from "vitest";
import { loadSecrets } from "../../src/ai";

const base = { AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY_PARAMETER: "/sauce-control/deepseek-api-key" };

describe("loadSecrets", () => {
  it("fills the DeepSeek key from its parameter", async () => {
    const read = vi.fn(async () => "sk-from-ssm");
    const loaded = await loadSecrets(base, read);
    expect(read).toHaveBeenCalledWith("/sauce-control/deepseek-api-key");
    expect(loaded.env["DEEPSEEK_API_KEY"]).toBe("sk-from-ssm");
    expect(loaded.warning).toBeUndefined();
  });

  it("does not change its input", async () => {
    const env = { ...base };
    await loadSecrets(env, async () => "sk-from-ssm");
    expect(env).toEqual(base);
  });

  it("keeps a key that is already set and does not read the parameter", async () => {
    const read = vi.fn(async () => "sk-from-ssm");
    const loaded = await loadSecrets({ ...base, DEEPSEEK_API_KEY: "sk-local" }, read);
    expect(read).not.toHaveBeenCalled();
    expect(loaded.env["DEEPSEEK_API_KEY"]).toBe("sk-local");
  });

  it("reads nothing for other providers or without a parameter name", async () => {
    const read = vi.fn(async () => "sk-from-ssm");
    await loadSecrets({ ...base, AI_PROVIDER: "demo" }, read);
    await loadSecrets({ AI_PROVIDER: "deepseek" }, read);
    expect(read).not.toHaveBeenCalled();
  });

  it("on failure returns the settings unchanged with a warning that names the parameter and error, not a value", async () => {
    const failure = Object.assign(new Error("secret detail sk-should-not-leak"), { name: "AccessDeniedException" });
    const loaded = await loadSecrets(base, async () => Promise.reject(failure));
    expect(loaded.env).toEqual(base);
    expect(loaded.warning).toBe("Could not read the parameter /sauce-control/deepseek-api-key (AccessDeniedException).");
    expect(loaded.warning).not.toContain("sk-");
  });
});
