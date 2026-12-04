import type { z } from "zod";
import { err, ok, type Result } from "../result";

export type ModelIssue = { readonly path: string; readonly message: string };
export type ModelError = { readonly code: "invalid_model"; readonly issues: readonly ModelIssue[] };

/** `ingredients[2].qty.d`, or `(root)` for the top level. */
export function formatPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "(root)";
  return path.reduce<string>((acc, key) => {
    if (typeof key === "number") return `${acc}[${key}]`;
    const s = String(key);
    return acc === "" ? s : `${acc}.${s}`;
  }, "");
}

/** Run a zod schema over untrusted input and return every issue with its path. */
export function parseWith<T>(schema: z.ZodType<T>, input: unknown): Result<T, ModelError> {
  const result = schema.safeParse(input);
  if (result.success) return ok(result.data);
  return err({
    code: "invalid_model",
    issues: result.error.issues.map((issue) => ({ path: formatPath(issue.path), message: issue.message })),
  });
}
