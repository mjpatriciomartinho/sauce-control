import fc from "fast-check";

// 100 runs locally for speed. CI sets FC_RUNS=1000 (engine spec: done criteria).
// fast-check prints the failing seed and path; replay with fc.assert(..., { seed, path }).
fc.configureGlobal({
  numRuns: Number(process.env["FC_RUNS"] ?? 100),
  verbose: 1,
});
