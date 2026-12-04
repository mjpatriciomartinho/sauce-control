import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { USAGE_DEFAULTS, type LimitDecision, type UsageLimiter } from "../../src/store";

/** The rules every UsageLimiter must keep. `create` receives the limits to use. */

const V1 = "visitor-aaaaaaaaaaaaaaaa";
const V2 = "visitor-bbbbbbbbbbbbbbbb";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIDNIGHT = Date.parse("2024-05-01T00:00:00Z");
const at = (ms: number) => new Date(MIDNIGHT + ms).toISOString();

export function describeUsageLimiterContract(
  name: string,
  create: (limits: { perVisitorPerHour: number; dailyCeiling: number }) => UsageLimiter,
): void {
  describe(`${name}: UsageLimiter contract`, () => {
    const allowedCount = async (limiter: UsageLimiter, visitor: string, times: number, now: string) => {
      let allowed = 0;
      for (let i = 0; i < times; i++) if ((await limiter.consume(visitor, now)).allowed) allowed++;
      return allowed;
    };

    it("uses 10 requests an hour per visitor and 500 a day by default", () => {
      expect(USAGE_DEFAULTS).toEqual({ perVisitorPerHour: 10, dailyCeiling: 500 });
    });

    it("lets a visitor make their hourly requests, then says when to come back", async () => {
      const limiter = create({ perVisitorPerHour: 3, dailyCeiling: 100 });
      const now = at(10 * 60_000); // 00:10
      expect(await allowedCount(limiter, V1, 3, now)).toBe(3);
      expect(await limiter.consume(V1, now)).toEqual({ allowed: false, reason: "visitor_limit", retryAfterSeconds: 50 * 60 });
    });

    it("starts a new count at the top of the hour, exactly", async () => {
      const limiter = create({ perVisitorPerHour: 2, dailyCeiling: 100 });
      await allowedCount(limiter, V1, 2, at(HOUR - 1000));
      expect(await limiter.consume(V1, at(HOUR - 1))).toMatchObject({ allowed: false, retryAfterSeconds: 1 });
      expect(await limiter.consume(V1, at(HOUR))).toEqual({ allowed: true });
    });

    it("counts each visitor on their own", async () => {
      const limiter = create({ perVisitorPerHour: 2, dailyCeiling: 100 });
      expect(await allowedCount(limiter, V1, 5, at(0))).toBe(2);
      expect(await allowedCount(limiter, V2, 5, at(0))).toBe(2);
    });

    it("does not count a refused request, so waiting is enough", async () => {
      const limiter = create({ perVisitorPerHour: 1, dailyCeiling: 2 });
      expect((await limiter.consume(V1, at(0))).allowed).toBe(true);
      for (let i = 0; i < 20; i++) expect((await limiter.consume(V1, at(1000))).allowed).toBe(false);
      // The 20 refusals did not use the day's budget: one request is still left today.
      expect((await limiter.consume(V2, at(2000))).allowed).toBe(true);
      expect(await limiter.consume("visitor-cccccccccccccccc", at(3000))).toEqual({ allowed: false, reason: "daily_ceiling" });
    });

    it("switches AI off for everyone when the day's budget is used, until the next UTC day", async () => {
      const limiter = create({ perVisitorPerHour: 10, dailyCeiling: 3 });
      expect(await limiter.aiAvailable(at(0))).toBe(true);
      await limiter.consume(V1, at(0));
      await limiter.consume(V2, at(1000));
      expect(await limiter.aiAvailable(at(2000))).toBe(true);
      await limiter.consume(V1, at(2000));
      expect(await limiter.aiAvailable(at(3000))).toBe(false);
      expect(await limiter.consume(V2, at(3000))).toEqual({ allowed: false, reason: "daily_ceiling" });
      expect(await limiter.aiAvailable(at(DAY - 1))).toBe(false);
      expect(await limiter.aiAvailable(at(DAY))).toBe(true);
      expect(await limiter.consume(V2, at(DAY))).toEqual({ allowed: true });
    });

    it("reports the daily ceiling, not the hourly limit, when both apply", async () => {
      const limiter = create({ perVisitorPerHour: 1, dailyCeiling: 1 });
      await limiter.consume(V1, at(0));
      expect(await limiter.consume(V1, at(1000))).toEqual({ allowed: false, reason: "daily_ceiling" });
    });

    it("lets simultaneous requests through only up to the limits", async () => {
      const limiter = create({ perVisitorPerHour: 4, dailyCeiling: 100 });
      const results = await Promise.all(Array.from({ length: 12 }, () => limiter.consume(V1, at(0))));
      expect(results.filter((r) => r.allowed)).toHaveLength(4);
      const day = create({ perVisitorPerHour: 100, dailyCeiling: 5 });
      const many = await Promise.all(Array.from({ length: 12 }, (_, i) => day.consume(i % 2 ? V1 : V2, at(0))));
      expect(many.filter((r) => r.allowed)).toHaveLength(5);
    });

    it("never allows more than the limits, whatever the timing (property)", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.tuple(fc.constantFrom(V1, V2, "visitor-cccccccccccccccc"), fc.integer({ min: 0, max: 3 * DAY })), { maxLength: 80 }),
          fc.integer({ min: 1, max: 4 }),
          fc.integer({ min: 1, max: 12 }),
          async (calls, perHour, perDay) => {
            const limiter = create({ perVisitorPerHour: perHour, dailyCeiling: perDay });
            const sorted = [...calls].sort((a, b) => a[1] - b[1]);
            const perVisitorHour = new Map<string, number>();
            const perDayCount = new Map<number, number>();
            for (const [visitor, ms] of sorted) {
              const d: LimitDecision = await limiter.consume(visitor, at(ms));
              if (!d.allowed) continue;
              const hk = `${visitor}:${Math.floor((MIDNIGHT + ms) / HOUR)}`;
              const dk = Math.floor((MIDNIGHT + ms) / DAY);
              perVisitorHour.set(hk, (perVisitorHour.get(hk) ?? 0) + 1);
              perDayCount.set(dk, (perDayCount.get(dk) ?? 0) + 1);
            }
            for (const n of perVisitorHour.values()) expect(n).toBeLessThanOrEqual(perHour);
            for (const n of perDayCount.values()) expect(n).toBeLessThanOrEqual(perDay);
          },
        ),
      );
    });

    it("refuses a malformed visitor key or time", async () => {
      const limiter = create({ perVisitorPerHour: 1, dailyCeiling: 1 });
      await expect(limiter.consume("bad", at(0))).rejects.toThrow();
      await expect(limiter.consume(V1, "not a time")).rejects.toThrow();
      await expect(limiter.aiAvailable("not a time")).rejects.toThrow();
    });
  });
}
