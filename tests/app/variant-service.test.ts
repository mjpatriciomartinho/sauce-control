import { describe, expect, it } from "vitest";
import { failure, textOnly, toolCall } from "../../src/ai";
import { approveProposal, previewProposal, proposeVariant, type ApproveTarget } from "../../src/app/services";
import { blame, buildGraph, mergeBase, prepareUpdate, type Op, type Result } from "../../src/engine";
import { PROPOSAL_TTL_MS, STORE_LIMITS, proposalExpiry, type StoredProposal } from "../../src/store";
import { SB, SB2, T0, at, healthier, setup, type Harness } from "./harness";

const unwrap = <T, E>(r: Result<T, E>): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};
const code = <T>(r: Result<T, { code: string }>): string => (r.ok ? "ok" : r.error.code);

const ask = async (h: Harness, overrides: Parameters<Harness["input"]>[0] = {}) => proposeVariant(h.deps, h.input(overrides));
const proposed = async (h: Harness) => unwrap(await ask(h));
const approve = (h: Harness, proposalId: string, keep: number[], target: ApproveTarget, extra: { user?: string; sandbox?: string } = {}) =>
  approveProposal(h.deps, { requestId: "req2", sandbox: SB, user: "Maria", proposalId, keep, target, ...extra });
const variant: ApproveTarget = { kind: "variant", name: "Lighter lasagna" };

describe("proposeVariant", () => {
  it("returns what to show, keeps the proposal on the server, and saves nothing", async () => {
    const h = setup();
    await h.seed();
    const view = await proposed(h);

    expect(view.recipeId).toBe("r_lasagna");
    expect(view.baseVersionId).toBe("v2");
    expect(view.items).toEqual([
      { index: 0, description: "Swap butter for 3 tbsp olive oil" },
      { index: 1, description: "Change onion from 1 to ⅔" },
      { index: 2, description: "Change mozzarella from 250 g to 150 g" },
    ]);
    expect(view.note).toBe("Olive oil instead of butter, and less cheese.");
    expect(view.snapshot.ingredients.some((i) => i.id === "ing_butter")).toBe(false);
    expect(view.expiresAt).toBe(proposalExpiry(T0));

    const stored = await h.proposals.get(SB, view.proposalId, T0);
    expect(stored).toMatchObject({ recipeId: "r_lasagna", baseVersionId: "v2", createdBy: "Maria" });
    expect(stored?.ops).toHaveLength(3);

    // No side effects: the recipe is exactly as it was.
    expect(await h.recipes.getHead(SB, "r_lasagna")).toBe("v2");
    expect(await h.recipes.listVersions(SB, "r_lasagna")).toHaveLength(2);
    expect(await h.recipes.listRecipes(SB)).toHaveLength(1);
  });

  it("does not hand the client the ops, so there is nothing for it to send back", async () => {
    const h = setup();
    await h.seed();
    const view = await proposed(h);
    expect(Object.keys(view).sort()).toEqual(["baseVersionId", "expiresAt", "highlights", "items", "note", "proposalId", "recipeId", "snapshot"]);
  });

  it("refuses a version that is not the newest, without calling the model or using up an allowance (R1.3)", async () => {
    const h = setup({ limits: { perVisitorPerHour: 1, dailyCeiling: 10 } });
    await h.seed();
    expect(code(await ask(h, { versionId: "v1" }))).toBe("stale_version");
    expect(h.model.requests).toHaveLength(0);
    expect(code(await ask(h))).toBe("ok"); // the one allowance is still there
  });

  it("answers not found for an unknown recipe or version, and for a version of another recipe", async () => {
    const h = setup();
    await h.seed();
    expect(code(await ask(h, { recipeId: "nope" }))).toBe("version_not_found");
    expect(code(await ask(h, { versionId: "nope" }))).toBe("version_not_found");
    await h.recipes.createRecipe(SB, { id: "r2", name: "Other", parentRecipeId: null, parentVersionId: null, createdBy: "X", createdAt: T0 }, { ...h.story.v1, id: "w1", recipeId: "r2" });
    expect(code(await ask(h, { recipeId: "r2", versionId: "v2" }))).toBe("version_not_found");
    expect(h.model.requests).toHaveLength(0);
  });

  it("refuses a bad request before it uses an allowance or calls the model (R1.2)", async () => {
    const h = setup({ limits: { perVisitorPerHour: 1, dailyCeiling: 10 } });
    await h.seed();
    for (const prompt of ["", "   ", "x".repeat(501)]) expect(code(await ask(h, { prompt }))).toBe("prompt_invalid");
    expect(h.model.requests).toHaveLength(0);
    expect(code(await ask(h))).toBe("ok");
  });

  it("refuses a missing user and a malformed session", async () => {
    const h = setup();
    await h.seed();
    expect(code(await ask(h, { user: "  " }))).toBe("invalid_input");
    expect(code(await ask(h, { user: "x".repeat(101) }))).toBe("invalid_input");
    expect(code(await ask(h, { sandbox: "short" }))).toBe("invalid_input");
    expect(h.model.requests).toHaveLength(0);
  });

  it("limits each visitor per hour, and says when to come back", async () => {
    const h = setup({ script: [toolCall(healthier), toolCall(healthier), toolCall(healthier)], limits: { perVisitorPerHour: 2, dailyCeiling: 100 } });
    await h.seed();
    await proposed(h);
    await proposed(h);
    const third = await ask(h);
    expect(third).toMatchObject({ ok: false, error: { code: "rate_limited", retryAfterSeconds: 3600 } });
    expect(third.ok ? "" : third.error.message).toBe("You have used your AI requests for this hour. Please try again in 60 minutes.");
    expect(h.model.requests).toHaveLength(2);
    h.clock.now = at(3600_000); // the next clock hour
    expect(code(await ask(h))).toBe("ok");
  });

  it("switches the AI off for everyone when the day's budget is used (R6.3)", async () => {
    const h = setup({ script: [toolCall(healthier)], limits: { perVisitorPerHour: 10, dailyCeiling: 1 } });
    await h.seed();
    await h.seed(SB2);
    await proposed(h);
    expect(await ask(h, { sandbox: SB2 })).toMatchObject({ ok: false, error: { code: "ai_unavailable" } });
    expect(await h.limiter.aiAvailable(T0)).toBe(false);
  });

  it("counts a request even when the model fails, because the cost is spent", async () => {
    const h = setup({ script: [failure("model_timeout"), failure("model_unavailable")], limits: { perVisitorPerHour: 2, dailyCeiling: 10 } });
    await h.seed();
    expect(code(await ask(h))).toBe("model_timeout");
    expect(code(await ask(h))).toBe("model_unavailable");
    expect(code(await ask(h))).toBe("rate_limited");
  });

  it.each([
    ["the model times out", [failure("model_timeout")], "model_timeout"],
    ["the model is down", [failure("model_unavailable")], "model_unavailable"],
    ["the edits change nothing", [toolCall({ ops: [{ type: "set_title", title: "Grandma's lasagna" }] })], "no_changes"],
    ["the model keeps failing", [toolCall({}), toolCall({})], "proposal_invalid"],
  ])("when %s", async (_name, script, expected) => {
    const h = setup({ script });
    await h.seed();
    expect(code(await ask(h))).toBe(expected);
  });

  it("passes on the assistant's reason when it refuses, and never retries", async () => {
    const h = setup({ script: [toolCall({ refusal: "That is not about changing this recipe." })] });
    await h.seed();
    expect(await ask(h, { prompt: "write me a poem" })).toMatchObject({
      ok: false,
      error: { code: "model_refused", reason: "That is not about changing this recipe." },
    });
    expect(h.model.requests).toHaveLength(1);
  });

  it("stops a visitor from piling up open suggestions", async () => {
    const h = setup({ script: Array.from({ length: STORE_LIMITS.maxProposals + 1 }, () => toolCall(healthier)) });
    await h.seed();
    for (let i = 0; i < STORE_LIMITS.maxProposals; i++) unwrap(await ask(h));
    expect(code(await ask(h))).toBe("limit_reached");
  });
});

describe("previewProposal", () => {
  const preview = (h: Harness, proposalId: string, keep: number[], sandbox = SB) => previewProposal(h.deps, { requestId: "req3", sandbox, proposalId, keep });

  it("shows the recipe with only the changes that were kept, described again for what remains", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    const view = unwrap(await preview(h, proposalId, [1]));
    expect(view.items).toEqual([{ index: 1, description: "Change onion from 1 to ⅔" }]);
    expect(view.snapshot.ingredients.some((i) => i.id === "ing_butter")).toBe(true);
    expect(view.snapshot.ingredients.find((i) => i.id === "ing_onion")?.qty).toEqual({ n: 67, d: 100 });
    expect(view.snapshot.ingredients.find((i) => i.id === "ing_cheese")?.qty).toEqual({ n: 250, d: 1 });
  });

  it("keeps the changes in their original order whatever order they are asked for", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    const view = unwrap(await preview(h, proposalId, [2, 0]));
    expect(view.items.map((i) => i.index)).toEqual([0, 2]);
  });

  it.each([
    ["nothing chosen", []],
    ["a change that does not exist", [3]],
    ["a negative number", [-1]],
    ["a fraction", [0.5]],
    ["the same change twice", [1, 1]],
  ])("refuses %s", async (_name, keep) => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    expect(code(await preview(h, proposalId, keep))).toBe("invalid_input");
  });

  it("checks the remaining changes again: one that needed a removed one is refused, naming it (R5.3)", async () => {
    const h = setup();
    await h.seed();
    const ops: Op[] = [
      { type: "add_ingredient", ingredient: { id: "ing_new", name: "thyme", qty: { n: 1, d: 1 }, unit: "tsp" } },
      { type: "set_quantity", id: "ing_new", qty: { n: 2, d: 1 } },
    ];
    const stored: StoredProposal = { id: "p_dep", recipeId: "r_lasagna", baseVersionId: "v2", ops, descriptions: ["Add 1 tsp thyme", "Change thyme"], createdBy: "Maria", expiresAt: proposalExpiry(T0) };
    expect((await h.proposals.put(SB, stored, T0)).ok).toBe(true);

    expect(code(await preview(h, "p_dep", [0, 1]))).toBe("ok");
    const refused = await preview(h, "p_dep", [1]);
    expect(refused).toMatchObject({ ok: false, error: { code: "proposal_invalid" } });
    expect(refused.ok ? "" : refused.error.message).toMatch(/Change 2 cannot be saved without/);
  });

  it("treats unknown, expired and other visitors' proposals alike", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    expect(code(await preview(h, "nope", [0]))).toBe("proposal_expired");
    expect(code(await preview(h, proposalId, [0], SB2))).toBe("proposal_expired");
    h.clock.now = at(PROPOSAL_TTL_MS);
    expect(code(await preview(h, proposalId, [0]))).toBe("proposal_expired");
  });

  it("reports a stale version once the recipe has a newer one", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    unwrap(await h.recipes.saveVersion(SB, h.story.v3.snapshot ? { ...h.story.v3, id: "v3x", parents: ["v2"] } : h.story.v3, "v2"));
    expect(code(await preview(h, proposalId, [0]))).toBe("stale_version");
  });
});

describe("approveProposal", () => {
  it("saves a new variant made from the version, with the author, the time and the chosen ops (R5.1, R5.2)", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    h.clock.now = at(60_000);
    const saved = unwrap(await approve(h, proposalId, [0, 1, 2], { kind: "variant", name: "  Lighter lasagna  " }));
    expect(saved.createdRecipe).toBe(true);
    expect(saved.recipeId).not.toBe("r_lasagna");

    expect(await h.recipes.getRecipe(SB, saved.recipeId)).toEqual({
      id: saved.recipeId, name: "Lighter lasagna", parentRecipeId: "r_lasagna", parentVersionId: "v2", createdBy: "Maria", createdAt: at(60_000),
    });
    const version = (await h.recipes.getVersion(SB, saved.recipeId, saved.versionId))!;
    expect(version).toMatchObject({ parents: ["v2"], author: "Maria", createdAt: at(60_000) });
    // The three chosen changes, then the name the person gave, which becomes the recipe's title.
    expect(version.ops).toHaveLength(4);
    expect(version.ops[3]).toEqual({ type: "set_title", title: "Lighter lasagna" });
    expect(version.snapshot.title).toBe("Lighter lasagna");
    expect(version.snapshot.ingredients.find((i) => i.id === "ing_onion")?.qty).toEqual({ n: 67, d: 100 });
    expect(await h.recipes.getHead(SB, saved.recipeId)).toBe(saved.versionId);

    // The recipe it was made from is untouched.
    expect(await h.recipes.getHead(SB, "r_lasagna")).toBe("v2");
    expect(await h.recipes.listVersions(SB, "r_lasagna")).toHaveLength(2);
  });

  it("can save as the next version of the same recipe instead", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    const saved = unwrap(await approve(h, proposalId, [0, 1, 2], { kind: "version" }));
    expect(saved).toMatchObject({ recipeId: "r_lasagna", createdRecipe: false });
    expect(await h.recipes.getHead(SB, "r_lasagna")).toBe(saved.versionId);
    expect((await h.recipes.getVersion(SB, "r_lasagna", saved.versionId))?.parents).toEqual(["v2"]);
  });

  it("saves only the changes the person kept (R5.3)", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    const saved = unwrap(await approve(h, proposalId, [2], variant));
    const version = (await h.recipes.getVersion(SB, saved.recipeId, saved.versionId))!;
    expect(version.ops).toEqual([
      { type: "set_quantity", id: "ing_cheese", qty: { n: 150, d: 1 } },
      { type: "set_title", title: "Lighter lasagna" },
    ]);
    expect(version.snapshot.ingredients.some((i) => i.id === "ing_butter")).toBe(true);
    expect(version.snapshot.ingredients.find((i) => i.id === "ing_cheese")?.qty).toEqual({ n: 150, d: 1 });
  });

  it("can be used once: a second approval finds nothing", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    unwrap(await approve(h, proposalId, [0], variant));
    expect(code(await approve(h, proposalId, [0], variant))).toBe("proposal_expired");
    expect(await h.recipes.listRecipes(SB)).toHaveLength(2);
  });

  it("lets only one of several simultaneous approvals through", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    const results = await Promise.all(Array.from({ length: 5 }, () => approve(h, proposalId, [0, 1, 2], variant)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const r of results.filter((x) => !x.ok)) expect(r).toMatchObject({ error: { code: "proposal_expired" } });
    expect(await h.recipes.listRecipes(SB)).toHaveLength(2);
  });

  it("refuses when the recipe has a newer version, and keeps the proposal (R1.3)", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    unwrap(await h.recipes.saveVersion(SB, { ...h.story.v3, id: "v3x", parents: ["v2"] }, "v2"));
    expect(code(await approve(h, proposalId, [0], { kind: "version" }))).toBe("stale_version");
    expect(code(await approve(h, proposalId, [0], variant))).toBe("stale_version");
    expect(await h.proposals.get(SB, proposalId, T0)).not.toBeNull();
    expect(await h.recipes.listRecipes(SB)).toHaveLength(1);
  });

  it("only accepts proposals the server made, for this visitor, that have not expired (R5.4)", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    expect(code(await approve(h, "made_up_by_client", [0], variant))).toBe("proposal_expired");
    expect(code(await approve(h, proposalId, [0], variant, { sandbox: SB2 }))).toBe("proposal_expired");
    h.clock.now = at(PROPOSAL_TTL_MS + 1);
    expect(code(await approve(h, proposalId, [0], variant))).toBe("proposal_expired");
    expect(await h.recipes.listRecipes(SB)).toHaveLength(1);
  });

  it("ignores any ops the client tries to send along: it saves what the server stored", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    const sneaky = { requestId: "r", sandbox: SB, user: "Maria", proposalId, keep: [0], target: variant, ops: [{ type: "set_title", title: "HACKED" }], snapshot: { title: "HACKED" } };
    const saved = unwrap(await approveProposal(h.deps, sneaky as never));
    const version = (await h.recipes.getVersion(SB, saved.recipeId, saved.versionId))!;
    expect(version.snapshot.title).toBe("Lighter lasagna"); // the name it was saved under, not what the client sneaked in
    expect(JSON.stringify(version)).not.toContain("HACKED");
  });

  it("refuses a bad choice of changes, a missing name or user, and keeps the proposal each time", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    expect(code(await approve(h, proposalId, [], variant))).toBe("invalid_input");
    expect(code(await approve(h, proposalId, [9], variant))).toBe("invalid_input");
    expect(code(await approve(h, proposalId, [0], { kind: "variant", name: "   " }))).toBe("invalid_input");
    expect(code(await approve(h, proposalId, [0], { kind: "variant", name: "x".repeat(201) }))).toBe("invalid_input");
    expect(code(await approve(h, proposalId, [0], variant, { user: "" }))).toBe("invalid_input");
    expect(await h.proposals.get(SB, proposalId, T0)).not.toBeNull();
    expect(await h.recipes.listRecipes(SB)).toHaveLength(1);
  });

  it("gives the proposal back when saving fails, so the person need not ask the AI again", async () => {
    const h = setup();
    await h.seed();
    for (let i = 0; i < STORE_LIMITS.maxRecipes - 1; i++) {
      const made = await h.recipes.createRecipe(SB, { id: `filler${i}`, name: "Filler", parentRecipeId: null, parentVersionId: null, createdBy: "X", createdAt: T0 }, { ...h.story.v1, id: `fv${i}`, recipeId: `filler${i}` });
      if (!made.ok) throw new Error(made.error.message);
    }
    const { proposalId } = await proposed(h);
    expect(code(await approve(h, proposalId, [0], variant))).toBe("limit_reached");
    expect(await h.proposals.get(SB, proposalId, T0)).not.toBeNull();
    expect(await h.recipes.listRecipes(SB)).toHaveLength(STORE_LIMITS.maxRecipes);
  });

  it("makes a variant the engine can work with: blame credits the author, and the parent can be pulled later", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    const saved = unwrap(await approve(h, proposalId, [0, 1, 2], variant, { user: "Maria" }));

    // Nonna improves the original afterwards.
    unwrap(await h.recipes.saveVersion(SB, { ...h.story.v3, id: "v3", parents: ["v2"] }, "v2"));

    const versions = [...(await h.recipes.listVersions(SB, "r_lasagna")), ...(await h.recipes.listVersions(SB, saved.recipeId))];
    const graph = unwrap(buildGraph(versions));
    const oil = (await h.recipes.getVersion(SB, saved.recipeId, saved.versionId))!.snapshot.ingredients.find((i) => i.name === "olive oil")!;
    expect(unwrap(blame(graph, saved.versionId, oil.id))).toMatchObject({ author: "Maria", recipeId: saved.recipeId });
    expect(unwrap(blame(graph, saved.versionId, "ing_flour"))).toMatchObject({ author: "Nonna", versionId: "v1" });
    expect(unwrap(mergeBase(graph, saved.versionId, "v3"))).toBe("v2");
    const plan = unwrap(prepareUpdate(graph, saved.versionId, "v3"));
    expect(plan.upToDate).toBe(false);
    expect(plan.result.kind).toBe("clean"); // Maria did not touch the flour or salt that Nonna changed
  });
});

describe("before-and-after highlights", () => {
  it("marks what the proposal removes, changes and adds, on the right side", async () => {
    const h = setup();
    await h.seed();
    const view = await proposed(h);
    expect(view.highlights).toEqual({
      before: { ing_butter: "removed", ing_onion: "changed", ing_cheese: "changed" },
      after: { id1: "added", ing_onion: "changed", ing_cheese: "changed" },
    });
  });

  it("follows the changes that are kept", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    const view = unwrap(await previewProposal(h.deps, { requestId: "r", sandbox: SB, proposalId, keep: [2] }));
    expect(view.highlights).toEqual({ before: { ing_cheese: "changed" }, after: { ing_cheese: "changed" } });
  });
});

describe("the variant's name", () => {
  it("is not added as an edit when it already is the title", async () => {
    const h = setup({ script: [toolCall({ ops: [{ type: "set_title", title: "Lighter lasagna" }, ...healthier.ops] })] });
    await h.seed();
    const { proposalId } = await proposed(h);
    const saved = unwrap(await approve(h, proposalId, [0, 1, 2, 3], { kind: "variant", name: "Lighter lasagna" }));
    const version = (await h.recipes.getVersion(SB, saved.recipeId, saved.versionId))!;
    expect(version.ops.filter((o) => o.type === "set_title")).toHaveLength(1);
    expect(version.snapshot.title).toBe("Lighter lasagna");
  });

  it("does not rename the recipe when saving as its next version", async () => {
    const h = setup();
    await h.seed();
    const { proposalId } = await proposed(h);
    const saved = unwrap(await approve(h, proposalId, [0], { kind: "version" }));
    const version = (await h.recipes.getVersion(SB, "r_lasagna", saved.versionId))!;
    expect(version.snapshot.title).toBe("Grandma's lasagna");
    expect(version.ops.some((o) => o.type === "set_title")).toBe(false);
  });
});

describe("logging (R6.4)", () => {
  const SECRETS = ["SECRET-PROMPT-xyzzy", "UNIQUE-INGREDIENT-plugh", "UNIQUE-STEP-TEXT-frobnicate", "REFUSAL-REASON-quux", "NOTE-FROM-MODEL-corge"];

  it("writes one event per call with how it ended, and none of the text", async () => {
    const h = setup({
      script: [
        toolCall({ ...healthier, note: SECRETS[4] }, { usage: { inputTokens: 900, outputTokens: 120 } }),
        toolCall({ refusal: SECRETS[3] }),
      ],
    });
    await h.seed();
    // Put distinctive text into the recipe, so any leak shows up.
    const noisy = {
      ...h.story.v2,
      id: "v2n",
      parents: ["v2"],
      snapshot: {
        ...h.story.v2.snapshot,
        ingredients: [...h.story.v2.snapshot.ingredients, { id: "ing_secret", name: SECRETS[1]!, qty: { n: 1, d: 1 }, unit: "g" }],
        steps: [...h.story.v2.snapshot.steps, { id: "step_secret", text: SECRETS[2]! }],
      },
      ops: [],
    };
    unwrap(await h.recipes.saveVersion(SB, noisy, "v2"));

    const view = unwrap(await proposeVariant(h.deps, h.input({ versionId: "v2n", prompt: `${SECRETS[0]} make it healthier`, requestId: "req_ok" })));
    await previewProposal(h.deps, { requestId: "req_prev", sandbox: SB, proposalId: view.proposalId, keep: [0] });
    await approveProposal(h.deps, { requestId: "req_app", sandbox: SB, user: "Maria", proposalId: view.proposalId, keep: [0, 1], target: variant });
    await proposeVariant(h.deps, h.input({ versionId: "v2n", prompt: `${SECRETS[0]} write a poem`, requestId: "req_ref" }));

    expect(h.events.map((e) => [e.event, e.requestId, e.outcome])).toEqual([
      ["propose", "req_ok", "ok"],
      ["preview", "req_prev", "ok"],
      ["approve", "req_app", "ok"],
      ["propose", "req_ref", "model_refused"],
    ]);
    expect(h.events[0]).toMatchObject({ modelId: "test-model", calls: 1, inputTokens: 900, outputTokens: 120, opCount: 3 });
    for (const e of h.events) expect(e.latencyMs).toBeGreaterThan(0);

    const text = JSON.stringify(h.events);
    for (const secret of SECRETS) expect(text, secret).not.toContain(secret);
    for (const e of h.events) {
      expect(Object.keys(e).every((k) => ["event", "requestId", "outcome", "latencyMs", "modelId", "calls", "inputTokens", "outputTokens", "opCount"].includes(k))).toBe(true);
    }
  });

  it("logs failures with their code, and cleans a hostile request id", async () => {
    const h = setup({ script: [failure("model_timeout")] });
    await h.seed();
    await proposeVariant(h.deps, h.input({ requestId: 'x"\n{"level":"fatal"}' }));
    await proposeVariant(h.deps, h.input({ versionId: "v1", requestId: "req_stale" }));
    expect(h.events.map((e) => [e.requestId, e.outcome])).toEqual([["invalid", "model_timeout"], ["req_stale", "stale_version"]]);
    expect(h.events[0]).toMatchObject({ calls: 1 });
  });

  it("logs every request that is refused early too", async () => {
    const h = setup();
    await h.seed();
    await proposeVariant(h.deps, h.input({ prompt: "" }));
    await proposeVariant(h.deps, h.input({ user: "" }));
    expect(h.events.map((e) => e.outcome)).toEqual(["prompt_invalid", "invalid_input"]);
  });

  it("does not log the text of a refusal or an error detail", async () => {
    const h = setup({ script: [textOnly(SECRETS[3]!), textOnly(SECRETS[3]!)] });
    await h.seed();
    await proposeVariant(h.deps, h.input());
    expect(JSON.stringify(h.events)).not.toContain(SECRETS[3]);
  });
});
