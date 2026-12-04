import { BedrockModelClient } from "./bedrock-client";
import { DemoModelClient } from "./demo-client";
import type { ModelClient } from "./model-client";
import { OpenAICompatibleModelClient } from "./openai-compatible-client";

/**
 * Which model answers, from settings (environment variables). Used by the server and by `pnpm smoke:ai`, so both pick
 * the same way.
 *
 *   AI_PROVIDER=deepseek   DEEPSEEK_API_KEY (required), DEEPSEEK_MODEL (default deepseek-flash)
 *   AI_PROVIDER=bedrock    BEDROCK_MODEL_ID (default global.amazon.ergo-1.0), AWS_REGION, BEDROCK_TOOL_CHOICE=any
 *   anything else          the demo assistant, which needs nothing
 *
 * A provider that is asked for but not set up falls back to the demo assistant, with a warning: the site keeps working
 * and says it is a demo, instead of failing on every page.
 */
export type ModelChoice = {
  readonly model: ModelClient;
  /** For logs. Never contains a key. */
  readonly modelId: string;
  readonly demoModel: boolean;
  /** Set when the requested provider could not be used. Safe to log: it names settings, never their values. */
  readonly warning?: string;
};

type Env = Readonly<Record<string, string | undefined>>;

export function chooseModel(env: Env, options: { includeErrorMessages?: boolean } = {}): ModelChoice {
  const demo = (warning?: string): ModelChoice => {
    const delay = Number(env["DEMO_MODEL_DELAY_MS"] ?? "700");
    return {
      model: new DemoModelClient({ delayMs: Number.isFinite(delay) && delay >= 0 ? delay : 700 }),
      modelId: "demo",
      demoModel: true,
      ...(warning ? { warning } : {}),
    };
  };
  const extra = options.includeErrorMessages ? { includeErrorMessages: true } : {};

  switch (env["AI_PROVIDER"]) {
    case "deepseek": {
      const apiKey = env["DEEPSEEK_API_KEY"]?.trim();
      if (!apiKey) return demo("AI_PROVIDER is deepseek but DEEPSEEK_API_KEY is not set, so the demo assistant is answering.");
      const model = env["DEEPSEEK_MODEL"] ?? "deepseek-flash";
      return {
        // Forcing one named tool only works with DeepSeek's thinking mode off.
        model: new OpenAICompatibleModelClient({ baseUrl: "https://api.deepseek.com", apiKey, model, extraBody: { thinking: { type: "disabled" } }, ...extra }),
        modelId: `deepseek:${model}`,
        demoModel: false,
      };
    }
    case "bedrock": {
      const modelId = env["BEDROCK_MODEL_ID"] ?? "global.amazon.ergo-1.0";
      const region = env["AWS_REGION"];
      const model = new BedrockModelClient({ modelId, ...(region ? { region } : {}), toolChoice: env["BEDROCK_TOOL_CHOICE"] === "any" ? "any" : "tool", ...extra });
      return { model, modelId: `bedrock:${modelId}`, demoModel: false };
    }
    default:
      return demo();
  }
}
