import { FakeModelClient, toolCall, type ScriptedStep } from "../../src/ai";
import { InMemoryProposalStore, InMemoryRecipeStore, InMemoryUsageLimiter, type SandboxId } from "../../src/store";
import type { LogEvent, VariantServiceDeps } from "../../src/app/services";
import { buildStory } from "../engine/story";

export const SB: SandboxId = "sandbox-aaaaaaaaaaaaaaaa";
export const SB2: SandboxId = "sandbox-bbbbbbbbbbbbbbbb";
export const T0 = "2024-05-01T10:00:00Z";
export const at = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();

/** What a model would send for "make it healthier". */
export const healthier = {
  ops: [
    { type: "swap_ingredient", removeId: "ing_butter", add: { name: "olive oil", qty: "3", unit: "tbsp" } },
    { type: "set_quantity", id: "ing_onion", qty: "0.67" },
    { type: "set_quantity", id: "ing_cheese", qty: { n: 150, d: 1 } },
  ],
  note: "Olive oil instead of butter, and less cheese.",
};

export type Harness = ReturnType<typeof setup>;

/** A service wired to in-memory stores and a scripted model, with Nonna's lasagna (v1, v2) saved in sandbox SB. */
export function setup(options: { script?: ScriptedStep[]; limits?: { perVisitorPerHour: number; dailyCeiling: number }; seed?: boolean } = {}) {
  const story = buildStory();
  const recipes = new InMemoryRecipeStore();
  const proposals = new InMemoryProposalStore();
  const limiter = new InMemoryUsageLimiter(options.limits ?? { perVisitorPerHour: 100, dailyCeiling: 1000 });
  const model = new FakeModelClient(options.script ?? [toolCall(healthier)]);
  const events: LogEvent[] = [];
  const clock = { now: T0, ms: 0 };
  let counter = 0;

  const deps: VariantServiceDeps = {
    recipes,
    proposals,
    limiter,
    model,
    modelId: "test-model",
    newId: () => `id${++counter}`,
    now: () => clock.now,
    nowMs: () => (clock.ms += 7),
    log: (e) => events.push(e),
  };

  const seed = async (sandbox: SandboxId = SB) => {
    const meta = { id: "r_lasagna", name: "Grandma's lasagna", parentRecipeId: null, parentVersionId: null, createdBy: "Nonna", createdAt: story.v1.createdAt };
    const made = await recipes.createRecipe(sandbox, meta, story.v1);
    if (!made.ok) throw new Error(made.error.message);
    const saved = await recipes.saveVersion(sandbox, story.v2, "v1");
    if (!saved.ok) throw new Error(saved.error.message);
  };

  const input = (overrides: Partial<{ requestId: string; sandbox: SandboxId; user: string; recipeId: string; versionId: string; prompt: string }> = {}) => ({
    requestId: "req1",
    sandbox: SB,
    user: "Maria",
    recipeId: "r_lasagna",
    versionId: "v2",
    prompt: "make it healthier",
    ...overrides,
  });

  return { deps, recipes, proposals, limiter, model, events, clock, story, seed, input };
}
