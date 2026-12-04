# Versioning engine: tasks

Order is test-first where it matters. Each task lists the requirements it covers.

- [x] 1. Project setup: TypeScript strict, Vitest, fast-check, ESLint import-boundary rule for `src/engine`. (structure.md)
- [x] 2. Rational type: create, reduce, add, multiply, compare, parse decimal string exactly, overflow error. (R1.2, R3)
  - [x] 2.1 Property tests for rational arithmetic.
- [x] 3. Model and zod schemas for Snapshot and Version. (R1)
- [x] 4. Display formatter `formatQty`, with golden tests (`67/100` gives `⅔`, `3/2` gives `1½`). (R4, P13)
- [x] 5. Scaling: `scale(snapshot, servings)`. (R3, P6)
- [x] 6. Ops: schema, `apply`, id validation with no partial application. (R2.1, R2.2, R2.3, R2.5)
  - [x] 6.1 `describe` per op, golden tests. (R2.4)
- [x] 7. Test generators: `arbRational`, `arbSnapshot`, `arbOps`. (R9)
- [x] 8. Diff by id, with step moves via longest common subsequence. (R5, P4, P5)
- [x] 9. Three-way merge without step order: fields, adds, removes, clashes, servings. (R6.1 to R6.5, R6.7, R6.8, P1 to P3, P7 to P10)
- [x] 10. Step order merge. (R6.6, P11)
  - Decided: neighbour-based placement for additions, and one clash when both sides reorder differently (see design.md).
- [x] 11. Clash resolution and merge version creation with two parents. (R7, P12)
- [x] 12. History: version graph, `mergeBase`, `blame`, `familyTree`. (R8, P14)
- [x] 13. Demo story test: lasagna, healthier variant, parent change, update with one clash. (all)
- [x] 14. Public API surface `src/engine/index.ts`, with docs for the AI and UI layers to build on.

Done when: all properties pass with at least 1000 runs each in CI, and the demo story test passes.

Next specs (not started): `ai-variant-generation`, `web-ui`, `store-and-deploy`.
