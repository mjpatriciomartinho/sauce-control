import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as engine from "../../src/engine";

// Proves the toolchain is wired (vitest, fast-check, path to src/engine).
// Remove once real engine tests exist.
describe("toolchain", () => {
  it("imports the engine entry point", () => {
    expect(engine).toBeDefined();
  });

  it("runs a property test", () => {
    fc.assert(fc.property(fc.integer(), (n) => n + 0 === n));
  });
});
