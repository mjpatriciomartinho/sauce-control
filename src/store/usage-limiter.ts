import { assertSandboxId, type SandboxId } from "./types";

/** Defaults for the public demo (ai-variant-generation R6.3, design: cost and abuse controls). */
export const USAGE_DEFAULTS = { perVisitorPerHour: 10, dailyCeiling: 500 } as const;

export type LimitDecision =
  | { readonly allowed: true }
  /** This visitor has used their requests for the current hour. */
  | { readonly allowed: false; readonly reason: "visitor_limit"; readonly retryAfterSeconds: number }
  /** Everyone together has used the day's budget: AI is off until the next UTC day. */
  | { readonly allowed: false; readonly reason: "daily_ceiling" };

/**
 * Counts AI requests so a public demo cannot run up the Bedrock bill. Windows are fixed and in UTC: one per clock
 * hour for each visitor, one per day for everybody. A request that is refused is not counted.
 * `now` is passed in (an ISO time), so nothing reads a clock.
 */
export interface UsageLimiter {
  /** Count one AI request for this visitor, if the limits allow it. Atomic. */
  consume(visitor: SandboxId, now: string): Promise<LimitDecision>;
  /** False once the daily ceiling is reached. The app then keeps working with AI switched off. */
  aiAvailable(now: string): Promise<boolean>;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const instant = (now: string): number => {
  const t = Date.parse(now);
  if (Number.isNaN(t)) throw new Error("`now` must be an ISO time.");
  return t;
};

export class InMemoryUsageLimiter implements UsageLimiter {
  private readonly perVisitorPerHour: number;
  private readonly dailyCeiling: number;
  private readonly visitors = new Map<SandboxId, { hour: number; count: number }>();
  private day = { index: -1, count: 0 };

  constructor(options: { perVisitorPerHour?: number; dailyCeiling?: number } = {}) {
    this.perVisitorPerHour = options.perVisitorPerHour ?? USAGE_DEFAULTS.perVisitorPerHour;
    this.dailyCeiling = options.dailyCeiling ?? USAGE_DEFAULTS.dailyCeiling;
  }

  private today(t: number): { index: number; count: number } {
    const index = Math.floor(t / DAY_MS);
    if (this.day.index !== index) this.day = { index, count: 0 };
    return this.day;
  }

  async consume(visitor: SandboxId, now: string): Promise<LimitDecision> {
    assertSandboxId(visitor);
    const t = instant(now);
    const day = this.today(t);
    if (day.count >= this.dailyCeiling) return { allowed: false, reason: "daily_ceiling" };

    const hour = Math.floor(t / HOUR_MS);
    let usage = this.visitors.get(visitor);
    if (!usage || usage.hour !== hour) this.visitors.set(visitor, (usage = { hour, count: 0 }));
    if (usage.count >= this.perVisitorPerHour) {
      return { allowed: false, reason: "visitor_limit", retryAfterSeconds: Math.max(1, Math.ceil(((hour + 1) * HOUR_MS - t) / 1000)) };
    }
    usage.count++;
    day.count++;
    return { allowed: true };
  }

  async aiAvailable(now: string): Promise<boolean> {
    return this.today(instant(now)).count < this.dailyCeiling;
  }
}
