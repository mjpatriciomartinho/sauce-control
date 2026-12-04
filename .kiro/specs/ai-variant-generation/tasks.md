# AI variant generation: tasks

- [x] 1. `ModelClient` interface and `FakeClient`. (R7.1)
- [x] 2. Draft-op zod schema, JSON Schema export, decimal-string qty parsing, rejection of JSON number qty. (R2.1, R2.3)
  - [x] 2.1 Unit tests, including `"0.67"` becoming `67/100`.
- [x] 3. Id assignment from injected generator. (R2.3)
- [x] 4. Prompt builder and snapshot renderer, with golden tests. (R6.1)
- [x] 5. `propose`: call, validate with engine, drop no-ops, cap 30 ops. (R2, R3.1, R3.3)
- [x] 6. Retry once with error feedback. (R3.2)
- [x] 7. Refusal handling and empty-op rule. (R6.2)
- [x] 8. Proposal store with expiry, `approve` with stale-head check and per-op removal. (R1.3, R5)
- [x] 9. Error types and mapping to HTTP statuses. (design: Errors)
- [x] 10. Rate limiter and daily budget guard. (R6.3) In-memory limiter done; the DynamoDB counters are `store-and-deploy` task 8.
- [x] 11. Structured logging without prompt or recipe content. (R6.4)
- [x] 12. Test matrix from R7.2, including the prompt-injection case. (`tests/ai/propose.test.ts` and `tests/app/variant-service.test.ts`.)
- [ ] 13. Bedrock client (Converse, forced tool choice, timeout, output cap). Manual check against the real model. Client and its tests (stubbed SDK) are done. The manual check is `AI_PROVIDER=bedrock AWS_PROFILE=<your-profile> pnpm smoke:ai`. Blocked for now: Bedrock is not yet available on the owner's AWS account. DeepSeek (`src/ai/openai-compatible-client.ts`) is used instead and was checked with `pnpm smoke:ai`.
- [ ] 14. `pnpm eval:ai` script with recorded prompts. (R7.3)

Done when: tests pass using only the fake client, and the 10 to 15 eval prompts produce valid, sensible proposals on the real model.
