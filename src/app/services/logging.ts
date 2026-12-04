import type { ServiceErrorCode } from "./errors";

/**
 * What gets logged about a request (ai-variant-generation R6.4): which call, how it ended, how long, how many
 * tokens. The type allows numbers and a few fixed words only, so a prompt, a recipe, an op or a model reply cannot
 * be logged by accident: it would not compile.
 */
export type LogEvent = {
  readonly event: "propose" | "preview" | "approve";
  /** Made by the route. Cleaned by `safeRequestId` before it gets here. */
  readonly requestId: string;
  readonly outcome: "ok" | ServiceErrorCode;
  readonly latencyMs: number;
  readonly modelId?: string;
  readonly calls?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly opCount?: number;
};

export type Logger = (event: LogEvent) => void;

/** One JSON object per line, for CloudWatch. */
export const consoleLogger: Logger = (event) => {
  console.log(JSON.stringify({ level: "info", ...event }));
};

/** A request id that is safe to write to a log: letters, digits, `_` and `-`, at most 64. Anything else becomes "invalid". */
export const safeRequestId = (value: string): string => (/^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : "invalid");
