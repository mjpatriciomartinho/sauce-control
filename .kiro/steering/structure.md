---
inclusion: always
---

# Sauce Control: repository structure

```
src/
  engine/     Pure TypeScript. No I/O, no clock, no randomness, no imports from next/aws/ai/store.
    model/    Recipe, Ingredient, Step, Version types and zod schemas
    rational/ exact fractions and display formatting
    ops/      edit operations: schema, apply, validate, describe (plain English)
    scale/    servings rescaling
    diff/     recipe -> ops between two recipes at the same scale
    merge/    three-way merge, conflict model, resolution
    history/  merge base (common ancestor), blame
  ai/         Bedrock client, prompt, converts model output to ops
  store/      RecipeStore interface + implementations
  app/        Next.js routes and UI
    services/ Plain functions the route handlers call (propose, preview, approve). No framework, no AWS.
tests/
  engine/     unit + property tests mirroring src/engine
.kiro/
  steering/
  specs/
```

## Dependency rule

`app -> ai, store, engine`. `ai -> engine`. `store -> engine` (types and parsers: stored JSON is validated with the engine's schemas). `engine -> nothing`.
Enforce with an ESLint import-boundary rule.

## Conventions

- Files kebab-case, types PascalCase, functions camelCase.
- Engine functions are pure and return new values. No mutation of inputs.
- Engine errors are returned as typed results (`{ ok: false, error }`) for expected failures, such as an op that references an unknown id. Throw only for programmer errors.
