/**
 * One real request through the whole AI path: prompt, model, validation by the engine, plain-English preview. Saves
 * nothing. Uses the same settings as the app (see src/ai/provider.ts), read from .env.local if there is one:
 *
 *   pnpm smoke:ai                                  whatever AI_PROVIDER says
 *   SMOKE_PROMPT="make it vegan" pnpm smoke:ai
 *   AWS_PROFILE=<your-profile> AI_PROVIDER=bedrock pnpm smoke:ai
 */
import { chooseModel, propose } from "../src/ai";
import { SEED } from "../src/store";

const prompt = process.env["SMOKE_PROMPT"] ?? "make it healthier";
const choice = chooseModel(process.env, { includeErrorMessages: true }); // full error text: this is a developer tool
if (choice.warning) console.log(`warning: ${choice.warning}`);

const first = SEED[0];
if (first?.kind !== "create") throw new Error("seed changed shape");
let counter = 0;

console.log(`model ${choice.modelId}`);
console.log(`request: "${prompt}" on "${first.version.snapshot.title}"`);
const started = Date.now();
const result = await propose({ client: choice.model, snapshot: first.version.snapshot, prompt, newId: () => `smoke${++counter}` });
const seconds = ((Date.now() - started) / 1000).toFixed(1);

if (result.ok) {
  const { stats, descriptions, note } = result.value;
  console.log(`\nOK in ${seconds}s. ${stats.calls} call(s), ${stats.inputTokens} tokens in, ${stats.outputTokens} out.`);
  descriptions.forEach((line, i) => console.log(`  ${i + 1}. ${line}`));
  if (note) console.log(`note: ${note}`);
} else {
  const e = result.error;
  console.log(`\nFAILED in ${seconds}s: ${e.code}. ${e.message}`);
  if (e.detail) console.log(`detail: ${e.detail}`);
  console.log(`${e.stats.calls} call(s), ${e.stats.inputTokens} tokens in, ${e.stats.outputTokens} out.`);
  process.exitCode = 1;
}
