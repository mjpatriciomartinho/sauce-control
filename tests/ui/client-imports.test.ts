import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Code that runs in the browser ("use client" files, and everything they import) must stay small and must never
 * reach server-only things. This follows the imports and fails on the first forbidden one. Type-only imports are
 * erased by the compiler, so they do not count. A "use server" file is where the client stops: the browser only
 * gets a reference to its actions.
 */

const SRC = resolve("src");
const FORBIDDEN = [
  { test: (s: string) => s === "zod", why: "zod is big; the browser only needs the engine's arithmetic" },
  { test: (s: string) => s === "server-only", why: "server-only code" },
  { test: (s: string) => s === "next/headers", why: "server-only code" },
  { test: (s: string) => s.startsWith("@aws-sdk/") || s.startsWith("@smithy/"), why: "the AWS SDK" },
  { test: (s: string) => s.startsWith("node:"), why: "Node built-ins" },
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const directive = (code: string, word: string) => new RegExp(`^(?:\\s|//[^\\n]*\\n|/\\*[\\s\\S]*?\\*/)*["']use ${word}["']`).test(code);

/** Specifiers this file imports at run time. Clauses may span lines but never contain ( ) = or ;. */
function runtimeImports(code: string): string[] {
  const specs: string[] = [];
  for (const m of code.matchAll(/^\s*(?:import|export)\s+(?!type\s)[^;()=]*?\sfrom\s+["']([^"']+)["']/gm)) specs.push(m[1]!);
  for (const m of code.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) specs.push(m[1]!);
  return specs;
}

function resolveLocal(spec: string, from: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx"), base]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function violations(entry: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const queue: { file: string; via: string[] }[] = [{ file: entry, via: [] }];
  while (queue.length > 0) {
    const { file, via } = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const code = readFileSync(file, "utf8");
    if (file !== entry && directive(code, "server")) continue;
    const chain = [...via, relative(SRC, file)];
    for (const spec of runtimeImports(code)) {
      if (spec.startsWith(".")) {
        const next = resolveLocal(spec, file);
        if (next) queue.push({ file: next, via: chain });
        else found.push(`${chain.join(" -> ")}: cannot resolve "${spec}"`);
        continue;
      }
      const rule = FORBIDDEN.find((r) => r.test(spec));
      if (rule) found.push(`${chain.join(" -> ")} imports "${spec}" (${rule.why})`);
    }
  }
  return found;
}

const clientEntries = sourceFiles(SRC).filter((f) => directive(readFileSync(f, "utf8"), "client"));

describe("browser code stays small and away from the server", () => {
  it("finds the client components", () => {
    expect(clientEntries.map((f) => relative(SRC, f)).sort()).toEqual(expect.arrayContaining(["app/components/ServingsScaler.tsx", "app/error.tsx"]));
  });

  it.each(clientEntries.map((f) => [relative(SRC, f), f] as const))("%s imports nothing it should not, directly or through other files", (_name, file) => {
    expect(violations(file)).toEqual([]);
  });

  it("the middleware imports nothing heavy either: it runs in a restricted runtime", () => {
    expect(violations(join(SRC, "middleware.ts"))).toEqual([]);
  });

  it("would notice an import of the engine index (which pulls in zod)", () => {
    const probe = join(SRC, "app", "components", "__probe__.tsx");
    try {
      // Written next to the real components, so it resolves exactly as they do.
      writeFileSync(probe, '"use client";\nimport { scale } from "../../engine";\nexport const x = scale;\n');
      expect(violations(probe).some((v) => v.includes('imports "zod"'))).toBe(true);
    } finally {
      rmSync(probe, { force: true });
    }
  });
});
