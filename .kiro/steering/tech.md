---
inclusion: always
---

# Sauce Control: tech

Status: PROPOSED defaults. Items marked (confirm) are open decisions.

## Stack

- TypeScript (strict) everywhere. Node 20+.
- Next.js (App Router) for UI and API routes. (confirm hosting: AWS Amplify Hosting, since it gives a public URL with little setup and sits next to Bedrock.)
- AI provider is chosen by `AI_PROVIDER` (`src/ai/provider.ts`), so the app and `pnpm smoke:ai` pick the same way:
  - `deepseek`: DeepSeek's OpenAI-style API (`src/ai/openai-compatible-client.ts`, plain `fetch`, no SDK). Model `deepseek-flash` by default (`DEEPSEEK_MODEL`). Thinking mode is switched off, because DeepSeek only accepts a forced, named tool without it. The key is `DEEPSEEK_API_KEY`, kept in `.env.local` locally; when deployed, read at start-up from the SSM SecureString parameter named by `DEEPSEEK_API_KEY_PARAMETER` (`src/ai/secret-parameter.ts`), used only in the Authorization header and never logged. Costs about $0.15 to $0.30 per million input tokens and $0.60 to $1.20 per million output tokens: under a tenth of a cent per request. A missing key falls back to the demo assistant with a warning.
  - `bedrock`: see below. (Bedrock is blocked on the owner's account for now, pending AWS verification.)
  - anything else: the demo assistant.
- AI: Amazon Bedrock through the Converse API, called only from server routes (`src/ai/bedrock-client.ts`; in the AI layer only it and `src/ai/secret-parameter.ts` import the AWS SDK). The model returns edit operations through a forced tool call, validated by a zod schema.
  - Model: Amazon Ergo-1.0, id `global.amazon.ergo-1.0` (Global cross-Region profile; in-Region is not offered). $1 per million input tokens and $3 per million output tokens, about $0.002 per request.
  - Region: `eu-west-1` (the profile's region). Set by `AWS_REGION`. The model id is set by `BEDROCK_MODEL_ID`. Neither comes from a request.
  - Ergo is a reasoning model: reasoning tokens count against the output limit, so the output cap may need raising (check with `pnpm smoke:bedrock`). Forced tool choice by name is not documented for it: `toolChoice: "any"` is the fallback (`BEDROCK_TOOL_CHOICE=any`).
  - The model is swappable by configuration: only `bedrock-client.ts` knows about Bedrock.
  - `AI_PROVIDER=bedrock` turns Bedrock on. Without it, the rule-based demo assistant (`src/ai/demo-client.ts`) answers, so the app runs with no AWS account. The page says when the demo assistant is answering. `DEMO_MODEL_DELAY_MS` sets its pretend thinking time (default 700).
- Validation: zod at every trust boundary (API input, AI output, stored JSON).
- Tests: Vitest, plus fast-check for property-based tests.
- Package manager: pnpm.

## Persistence (confirm)

All persistence goes through a `RecipeStore` interface. The engine never sees a database.

- Versions are immutable JSON documents, which maps cleanly to DynamoDB (single table, partition key = recipeId).
- SQLite is not recommended on Amplify/Lambda: the file system does not persist between invocations. If we host on a single container instead, SQLite is fine.
- Implementations: `InMemoryStore` (tests, seed data) first, then one real store.
- Default for the MVP: seed demo data at startup, keep user-created versions in the real store.

## Data format decisions

- Canonical format is JSON. Cooklang is a possible import/export later, not a storage format: it has no stable ids, and ids are the foundation of diff, merge and blame.
- Quantities are exact rationals `{ n, d }` (integers, `d > 0`, reduced). No floats in the engine. Rounding happens only in a display function.
- Units: store the unit as entered. For comparison, convert within one dimension (volume, mass, count) to a canonical unit. Never convert across dimensions.
- Ids: ULIDs, generated outside the engine and passed in, so the engine stays deterministic.

## Security

- No secrets in code or logs. AWS credentials come from the environment/IAM role.
- Rate-limit and size-limit the AI route (prompt length cap, one request at a time per session) to control Bedrock cost on a public demo.
- Treat prompts and AI output as untrusted: validate ops against the actual recipe (ids must exist) before showing them.
