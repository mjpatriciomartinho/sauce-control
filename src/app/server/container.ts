import "server-only";
import { chooseModel, type ModelClient } from "../../ai";
import {
  DynamoDbProposalStore,
  DynamoDbRecipeStore,
  DynamoDbUsageLimiter,
  InMemoryProposalStore,
  InMemoryRecipeStore,
  InMemoryUsageLimiter,
  documentClient,
  type ProposalStore,
  type RecipeStore,
  type UsageLimiter,
} from "../../store";

/**
 * The server's long-lived pieces, made once. With `TABLE_NAME` set the stores are DynamoDB (in `AWS_REGION`, with the
 * server's role or your AWS login); without it they are in memory: fine for development, gone when the server restarts.
 * `AI_DAILY_CEILING` sets the day's AI budget (default 500). Kept on `globalThis` so a development reload keeps the data.
 *
 * The model is chosen by `AI_PROVIDER` (see `src/ai/provider.ts`): `deepseek`, `bedrock`, or the demo assistant.
 */
export type Container = {
  readonly recipes: RecipeStore;
  readonly proposals: ProposalStore;
  readonly limiter: UsageLimiter;
  readonly model: ModelClient;
  readonly modelId: string;
  /** True when the demo assistant stands in for a real model. */
  readonly demoModel: boolean;
};

function storesFromSettings(): Pick<Container, "recipes" | "proposals" | "limiter"> {
  const ceiling = Number(process.env["AI_DAILY_CEILING"] ?? "500");
  const dailyCeiling = Number.isInteger(ceiling) && ceiling >= 0 ? ceiling : 500;
  const tableName = process.env["TABLE_NAME"];
  if (!tableName) {
    return { recipes: new InMemoryRecipeStore(), proposals: new InMemoryProposalStore(), limiter: new InMemoryUsageLimiter({ dailyCeiling }) };
  }
  const region = process.env["AWS_REGION"];
  const endpoint = process.env["DYNAMODB_ENDPOINT"]; // only for DynamoDB Local in development
  const client = documentClient({ ...(region ? { region } : {}), ...(endpoint ? { endpoint } : {}) });
  return {
    recipes: new DynamoDbRecipeStore({ tableName, client }),
    proposals: new DynamoDbProposalStore({ tableName, client }),
    limiter: new DynamoDbUsageLimiter({ tableName, client, dailyCeiling }),
  };
}

function modelFromSettings(): Pick<Container, "model" | "modelId" | "demoModel"> {
  const { model, modelId, demoModel, warning } = chooseModel(process.env);
  if (warning) console.warn(JSON.stringify({ level: "warn", event: "model_setup", message: warning }));
  return { model, modelId, demoModel };
}

const globals = globalThis as typeof globalThis & { __sauceContainer?: Container };

export function container(): Container {
  globals.__sauceContainer ??= { ...storesFromSettings(), ...modelFromSettings() };
  return globals.__sauceContainer;
}
