import "server-only";
import { chooseModel, loadSecrets, ssmParameterReader, type ModelClient } from "../../ai";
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
 * The model is chosen by `AI_PROVIDER` (see `src/ai/provider.ts`): `deepseek`, `bedrock`, or the demo assistant. When deployed,
 * the DeepSeek key is read from Parameter Store (`DEEPSEEK_API_KEY_PARAMETER`, see `src/ai/secret-parameter.ts`).
 *
 * Amplify does not let an app set `AWS_REGION` itself, so `SAUCE_REGION` is read when `AWS_REGION` is missing.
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
  const region = awsRegion();
  const endpoint = process.env["DYNAMODB_ENDPOINT"]; // only for DynamoDB Local in development
  const client = documentClient({ ...(region ? { region } : {}), ...(endpoint ? { endpoint } : {}) });
  return {
    recipes: new DynamoDbRecipeStore({ tableName, client }),
    proposals: new DynamoDbProposalStore({ tableName, client }),
    limiter: new DynamoDbUsageLimiter({ tableName, client, dailyCeiling }),
  };
}

function awsRegion(): string | undefined {
  return process.env["AWS_REGION"] || process.env["SAUCE_REGION"] || undefined;
}
type ModelSettings = Pick<Container, "model" | "modelId" | "demoModel">;
function warn(message: string): void {
  console.warn(JSON.stringify({ level: "warn", event: "model_setup", message }));
}
/** `retry` is set when a secret could not be read: the next request tries again instead of keeping the demo assistant. */
async function modelFromSettings(): Promise<ModelSettings & { readonly retry: boolean }> {
  const region = awsRegion();
  const secrets = await loadSecrets(process.env, ssmParameterReader(region ? { region } : {}));
  if (secrets.warning) warn(secrets.warning);
  const env = region && !secrets.env["AWS_REGION"] ? { ...secrets.env, AWS_REGION: region } : secrets.env;
  const { model, modelId, demoModel, warning } = chooseModel(env);
  if (warning) warn(warning);
  return { model, modelId, demoModel, retry: secrets.warning !== undefined };
}
const globals = globalThis as typeof globalThis & {
  __sauceStores?: Pick<Container, "recipes" | "proposals" | "limiter">;
  __sauceModel?: Promise<ModelSettings>;
};
function loadModel(): Promise<ModelSettings> {
  const loading = modelFromSettings().then(({ retry, ...settings }) => {
    if (retry && globals.__sauceModel === loading) delete globals.__sauceModel;
    return settings;
  });
  return loading;
}
export async function container(): Promise<Container> {
  globals.__sauceStores ??= storesFromSettings();
  globals.__sauceModel ??= loadModel();
  return { ...globals.__sauceStores, ...(await globals.__sauceModel) };
}
