import { defineConfig } from "vitest/config";

export default defineConfig({
  // Next.js 15 needs "jsx": "preserve" in tsconfig and rewrites it on every build, so tests transform JSX themselves.
  oxc: { jsx: { runtime: "automatic", importSource: "react" } },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/setup.ts"],
    // Property tests at FC_RUNS=5000 (pnpm test:stress) take several seconds each.
    testTimeout: 60_000,
  },
});
