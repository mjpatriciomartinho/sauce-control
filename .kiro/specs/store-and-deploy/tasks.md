# Store and deploy: tasks

Do tasks 1 and 2 early. A working deploy with the table and Bedrock call removes the biggest schedule risk.

- [ ] 1. Request Bedrock model access in the chosen region. Choose model id. (R5.1)
- [x] 2. Hello-world deploy: Amplify app, table, IAM role, `/api/health`, `pnpm smoke:bedrock` (script exists, see `scripts/smoke-bedrock.ts`). (R4, R5.2, R8.1) Live at https://main.d327x4bi79zezj.amplifyapp.com with DeepSeek (Bedrock is blocked while the account is verified); `/api/health` reports `deepseek:deepseek-flash` and `dynamodb`.
- [x] 3. `RecipeStore` and `ProposalStore` interfaces, `InMemoryStore`. (R1)
- [x] 4. Store contract test suite, run against `InMemoryStore`. Includes immutability and `head_moved`. (R1.2, R1.3, R1.5)
- [x] 5. Seed data and the seed test with the one-clash story. (R2)
- [x] 6. Sandbox cookie, `seedSandbox`, `resetSandbox`, limits. (R3) The reset button is on `/how-it-works`.
- [x] 7. DynamoDB store with transactional `saveVersion`. Contract tests against DynamoDB Local. (R1, design: layout) `src/store/dynamodb-store.ts` (recipes, proposals and usage counters) passes all 72 contract tests on DynamoDB Local (`pnpm dynamodb:local`, then `pnpm test:dynamodb`), and the whole end-to-end suite passes with the app on it. DynamoDB Local never reports transaction conflicts, so the retry is covered by `tests/store/dynamodb-retry.test.ts` with a stand-in client. All 72 also pass against the real table.
- [x] 8. Counters for rate limit and daily AI ceiling, AI-disabled mode. (R6.1, R6.3) The `UsageLimiter` interface, in-memory implementation and contract tests are done; `DynamoDbUsageLimiter` passes the same contract tests.
- [x] 9. Infrastructure as code for the table, role and budget alarm. (R4.2, R4.3, R6.2) Written: `infra/sauce-control.yaml` (table, compute role on the branch, Amplify app, optional budget), passes `validate-template` and cfn-lint. The DeepSeek key is read from SSM at start-up (`src/ai/secret-parameter.ts`), and `/api/health` reports the model and storage. Deployed as stack `sauce-control` in eu-west-1.
- [x] 10. GitHub Actions: typecheck, lint, tests, store contract tests, Playwright, deploy on main. (R7) `.github/workflows/ci.yml`; DynamoDB Local runs as a service container. Amplify deploys main by itself on every push.
- [ ] 11. Logging without recipe text or prompts, with request ids. (R8.2)
- [x] 12. README section: setup, env vars, deploy, enabling Bedrock access. (R4.2, R5.1)

Done when: the public URL serves the seeded demo, a visitor's edits persist for 24 hours in their own sandbox, CI is green, and the deploy can be reproduced from the README.
