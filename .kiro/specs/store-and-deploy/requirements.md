# Store and deploy: requirements

Depends on: `versioning-engine` types. Scope: `RecipeStore` and `ProposalStore`, seed data, AWS deployment, CI. Open decisions from `tech.md` are resolved here, and remain "confirm" until the owner agrees.

## R1. Store interface

1. THE `RecipeStore` SHALL expose: `getRecipe`, `listRecipes`, `getVersion`, `listVersions(recipeId)`, `getHead(recipeId)`, `saveVersion(version, expectedHeadId)`, `createRecipe(recipe, firstVersion)`.
2. THE store SHALL never update or delete a saved version.
3. WHEN `saveVersion` is called and the head is not `expectedHeadId`, THE store SHALL fail with `head_moved` and change nothing.
4. THE store SHALL be scoped to a sandbox id (see R3). Every call takes it.
5. THE `InMemoryStore` and the production store SHALL pass the same contract test suite.

## R2. Seed data

1. THE seed SHALL contain: Grandma's lasagna (base, 3 to 4 versions), a "Healthier" variant, a "Kids" variant, and a "Vegan" variant.
2. THE seed SHALL include a parent change made after the "Healthier" variant forked, such that updating the variant gives both automatic changes and exactly one clash.
3. THE seed SHALL include a step that was reordered, and one ingredient added in a variant that the base never had, so blame and tree views have content.
4. THE seed SHALL be deterministic: fixed ids and timestamps.
5. THE seed SHALL pass schema validation and the engine's own checks in a test.

## R3. Visitor sandboxes

1. WHEN a visitor first arrives, THE app SHALL create a sandbox id and copy the seed into it.
2. THE visitor's edits SHALL only affect their own sandbox.
3. THE sandbox SHALL expire after 24 hours of storage time (TTL). THE visitor SHALL be able to reset to the seed with one button.
4. THE app SHALL cap a sandbox at 50 recipes and 500 versions.

## R4. Hosting

1. THE app SHALL be reachable at a public HTTPS URL with no login.
2. THE deployment SHALL be reproducible from the repository by documented commands, with infrastructure defined as code (AWS CDK or Amplify Gen 2 backend definition).
3. THE server runtime SHALL have an IAM role that allows only: `bedrock:InvokeModel` on the one chosen model, and read/write on the one table.
4. NO secret SHALL be in the repository, the build logs or client bundles. Configuration comes from environment variables.

## R5. Bedrock readiness

1. THE project SHALL document how to enable model access in the chosen region.
2. A smoke test SHALL call the model once with a trivial prompt and report success or the exact failure.

## R6. Cost and abuse guard

1. THE system SHALL enforce the rate limit and daily AI-call ceiling from `ai-variant-generation`, with counters stored in the table.
2. A budget alarm SHALL notify the owner at a set monthly amount.
3. WHEN the daily ceiling is reached, THE app SHALL keep working with AI disabled and say so on the variant page.

## R7. CI

1. ON every push, CI SHALL run type check, lint (including the engine import boundary), unit tests, and property tests.
2. Property tests in CI SHALL run at least 1000 cases each. THE seed value SHALL be printed on failure.
3. ON the main branch, CI SHALL run Playwright and deploy only when everything passes.

## R8. Operations

1. THE app SHALL expose `/api/health` that checks the store, and does not call Bedrock.
2. THE logs SHALL contain request ids and error codes, and no recipe text or prompts.
