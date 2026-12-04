# Store and deploy: design

## Decisions (confirm)

| Question | Choice | Why |
|---|---|---|
| Hosting | AWS Amplify Hosting (Next.js SSR), backend resources in CDK or Amplify Gen 2 | Public URL fast, same cloud as Bedrock. |
| Database | DynamoDB, on-demand | Immutable JSON versions fit. No file system needed. TTL gives sandbox expiry. |
| Region | One region where the chosen Bedrock model is available | Avoid cross-region latency and config. |
| Auth | None. Anonymous sandbox cookie | Judges need zero friction. |

If you prefer SQLite, host on a single container (App Runner or Fargate with a volume). That is more setup for no benefit at this scale, so I do not recommend it.

## Interface

```ts
interface RecipeStore {
  createRecipe(sb, recipe: RecipeMeta, first: Version): Promise<Result<void, StoreError>>;
  getRecipe(sb, id): Promise<RecipeMeta | null>;
  listRecipes(sb): Promise<RecipeMeta[]>;                  // oldest first, ties by id
  getVersion(sb, recipeId, versionId): Promise<Version | null>;
  listVersions(sb, recipeId): Promise<Version[]>;          // oldest first by time, ties by id
  getHead(sb, recipeId): Promise<string | null>;
  saveVersion(sb, version, expectedHeadId): Promise<Result<void, StoreError>>;
  resetSandbox(sb): Promise<void>;
}

interface ProposalStore {
  put(sb, proposal, now): Promise<Result<void, ProposalStoreError>>;   // duplicate | invalid | limit_reached
  get(sb, id, now): Promise<StoredProposal | null>;                    // null when missing or expired
  delete(sb, id, now): Promise<boolean>;                               // atomic: true for exactly one of several simultaneous callers
}

interface UsageLimiter {
  consume(visitor, now): Promise<LimitDecision>;   // counts one AI request if the hourly (10) and daily (500) limits allow
  aiAvailable(now): Promise<boolean>;              // false once the daily ceiling is reached
}
```

`RecipeMeta` = `id`, `name`, `parentRecipeId`, `parentVersionId` (both null for an original, both set for a variant), `createdBy`, `createdAt`. A variant records its parent **recipe** as well as the version, so the history of every ancestor can be loaded without searching. The head id is stored with the recipe.

`StoreError` codes: `head_moved` (with the current `headId`), `limit_reached`, `recipe_not_found`, `duplicate_recipe`, `duplicate_version`, `invalid`.

Rules every implementation keeps, enforced by `tests/store/*.contract.ts` (the in-memory and DynamoDB stores both run them):

- There is no call that changes or deletes a version. `resetSandbox` removes a visitor's whole copy and nothing smaller.
- `saveVersion` is a compare-and-set on the head. Two saves at the same moment: exactly one wins, the other gets `head_moved`.
- A new version must descend from the head it was based on (`parents[0] === expectedHeadId`). Any other parent (the parent recipe's version in an update) must already exist in the sandbox.
- Version ids are unique across the whole sandbox, because history is one graph across recipes. A variant's first version must have its source version, which must exist and belong to the named parent recipe, as its only parent. An original's first version has no parents.
- Everything is validated with the engine's parsers before it is stored.
- What comes back is a copy. What was passed in is copied too.
- A sandbox id is `[A-Za-z0-9_-]{16,64}`. Anything else throws: it is a programmer error, because the cookie must be validated first, and it keeps `#` out of database keys.
- Limits per sandbox: 50 recipes, 500 versions, 20 open proposals (expired ones do not count).

The engine's `VersionGraph` for blame and merge is built from `listVersions` of the recipe and of each ancestor recipe, following `parentRecipeId` upward. For the family tree, load every recipe of the sandbox (at most 500 versions).

Proposals expire one hour after they were made (`PROPOSAL_TTL_MS`). `now` is always passed in, so nothing reads a clock. A proposal is gone from the moment `now >= expiresAt`.

## DynamoDB layout (single table `sauce-control`)

| PK | SK | Content |
|---|---|---|
| `SB#<sandbox>` | `RECIPE#<recipeId>` | RecipeMeta, `headVersionId`, `ttl` |
| `SB#<sandbox>#R#<recipeId>` | `V#<versionId>` | Version JSON, `ttl` |
| `SB#<sandbox>` | `PROPOSAL#<id>` | Proposal JSON, `ttl` (1 hour) |
| `RATE#<visitor>` | `H#<hour>` | Counter, `ttl` |
| `BUDGET#<day>` | `COUNT` | Daily AI calls |

- `saveVersion` uses `TransactWriteItems`: put the version with `attribute_not_exists(SK)`, and update the recipe record with `ConditionExpression headVersionId = :expected`. Either both happen or neither. A failed condition maps to `head_moved`.
- Version item size stays far below the 400 KB limit because schema limits cap snapshots.
- Version ids are ULIDs, so listing by SK gives oldest first.
- A sandbox expires 24 hours after its first write, all at once: its META item records `expiresAt`, and every item in it gets the same `ttl` (plus an hour). The app asks `isExpired` at the start of each request and, if so, resets and reseeds the sandbox before showing anything, so a visitor never sees a history that TTL has half cleared. Counters and proposals carry their own `ttl`.
- Concurrent transactions that DynamoDB cancels with `TransactionConflict` are retried with backoff until each has a real answer.
- The 20-open-proposals cap counts and then writes, so two at once could make 21. That is acceptable for its purpose.
- Limits (50 recipes, 500 versions) are checked on write using a count field on the sandbox record.

## Seeding

`src/store/seed.ts` holds the demo as an ordered list of steps with fixed ids and times: Grandma's lasagna (`v_lasagna_1` to `v_lasagna_4`, by Nonna and Zia Rosa), and three variants made from `v_lasagna_3`: Lighter lasagna (Maria), Lasagna for the kids (Sofia) and Vegan lasagna (Luca). The parent's `v_lasagna_4` is written after the variants, so each has an update waiting:

| Variant | Comes in by itself | Clashes |
|---|---|---|
| Lighter | salt, the resting step | flour (Maria ¼ cup, Nonna ½ cup) |
| Kids | flour, the resting step | salt (Sofia ½ tsp, Nonna 2 tsp) |
| Vegan | everything | nothing |

`v_lasagna_3` moves a step. Each variant adds an ingredient the original never had. Maria's onion is stored as `67/100` and shows as `⅔`.

`seedSandbox(store, sandbox)` writes the steps through the normal store calls. It is safe to repeat and safe to run from several requests at once: a step whose version already exists is skipped, and a "failed" write is fine if the version exists afterwards. A seeding that stopped half way is finished by the next run. `isSeeded` is one read of the last version (`SEED_MARKER`). `tests/store/seed.contract.ts` checks all of this and the story above, and the DynamoDB store must pass it too.

## Sandbox cookie

`src/app/services/sandbox.ts`. The cookie `sauce_sandbox` holds 128 random bits as 22 URL-safe characters, with `HttpOnly`, `SameSite=Lax`, `Max-Age=86400` and `Secure` in production. It only names the visitor's copy: no login, no personal data. The family member picker keeps a display name in a separate cookie.

`ensureSandbox(deps, cookieHeader)` runs at the start of every request. A usable cookie keeps its sandbox. No cookie, a malformed one, or two different ones means a new sandbox. If the sandbox has no demo in it (new, or its data expired) the demo is copied in under the same id. It returns the `Set-Cookie` value to send every time, so the 24 hours slide with use. `resetDemo` is the reset button: remove the visitor's data, copy the demo in again.

The 24-hour expiry of the data itself is the DynamoDB TTL (task 7). The in-memory store does not expire anything.

## Infrastructure

- DynamoDB table with TTL attribute `ttl`.
- Amplify app connected to the repository's main branch, environment variables: `TABLE_NAME`, `BEDROCK_MODEL_ID`, `AWS_REGION`, `AI_DAILY_CEILING`.
- Compute role policy: `dynamodb:GetItem/PutItem/UpdateItem/Query/TransactWriteItems` on the table ARN, and `bedrock:InvokeModel` on the model ARN. No wildcards.
- AWS Budgets alarm to an email.

## CI (GitHub Actions)

1. Install, typecheck, lint.
2. Vitest: unit and property tests (1000 runs per property, `FC_SEED` printed on failure).
3. Store contract tests against `InMemoryStore`. Against DynamoDB Local in a service container for the DynamoDB implementation.
4. Playwright on a production build with `FakeClient` and `InMemoryStore`.
5. Main branch only: deploy.

## Health and smoke

- `/api/health`: reads a known key from the table. Returns `{ok:true}` or 503.
- `pnpm smoke:bedrock`: one tiny call, prints model id, region, latency, or the SDK error.

## Risks

| Risk | Mitigation |
|---|---|
| Bedrock model access not approved in time | Request access on day one. `FakeClient` mode keeps the demo working with canned proposals if needed. |
| Public AI endpoint abused | Rate limit, daily ceiling, budget alarm, output cap. |
| DynamoDB transaction logic wrong | Contract tests including concurrent `saveVersion` calls against DynamoDB Local. |
| Amplify SSR quirks with env vars or IAM | Do a "hello world" deploy with table and Bedrock calls early, before the UI is built. |
