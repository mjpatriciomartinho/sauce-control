import { describe, expect, it } from "vitest";
import { HTTP_STATUS, MESSAGES, rateLimitedMessage, toHttpError, type ServiceErrorCode } from "../../src/app/services";

const ALL = Object.keys(HTTP_STATUS) as ServiceErrorCode[];

describe("toHttpError", () => {
  it("gives every error code an HTTP status in the 4xx or 5xx range", () => {
    expect(ALL.length).toBeGreaterThanOrEqual(14);
    for (const code of ALL) {
      const { status } = toHttpError({ code, message: "m" });
      expect(status, code).toBe(HTTP_STATUS[code]);
      expect(status, code).toBeGreaterThanOrEqual(400);
      expect(status, code).toBeLessThan(600);
    }
  });

  it.each([
    ["invalid_input", 400], ["prompt_invalid", 400], ["version_not_found", 404], ["stale_version", 409], ["limit_reached", 409],
    ["proposal_expired", 410], ["model_refused", 422], ["proposal_invalid", 422], ["no_changes", 422], ["rate_limited", 429],
    ["internal", 500], ["model_unavailable", 503], ["ai_unavailable", 503], ["model_timeout", 504],
  ] as const)("%s is %i", (code, status) => {
    expect(toHttpError({ code, message: "m" }).status).toBe(status);
  });

  it("tells the browser when to retry a rate-limited call", () => {
    const r = toHttpError({ code: "rate_limited", message: rateLimitedMessage(600), retryAfterSeconds: 600 });
    expect(r.headers).toEqual({ "Retry-After": "600" });
    expect(r.body.error).toEqual({ code: "rate_limited", message: "You have used your AI requests for this hour. Please try again in 10 minutes.", retryAfterSeconds: 600 });
    expect(toHttpError({ code: "stale_version", message: "m" }).headers).toEqual({});
  });

  it("sends the assistant's reason on a refusal, and nothing else beyond code and message", () => {
    const r = toHttpError({ code: "model_refused", message: "m", reason: "Not about this recipe." });
    expect(r.body).toEqual({ error: { code: "model_refused", message: "m", reason: "Not about this recipe." } });
    const extra = toHttpError({ code: "proposal_invalid", message: "m", detail: "secret model output" } as never);
    expect(JSON.stringify(extra)).not.toContain("secret model output");
  });

  it("has plain, non-empty messages for the fixed errors", () => {
    for (const [code, message] of Object.entries(MESSAGES)) {
      expect(message.length, code).toBeGreaterThan(10);
      expect(message, code).not.toMatch(/undefined|\[object/);
    }
  });
});

describe("rateLimitedMessage", () => {
  it.each([[1, "1 minute"], [59, "1 minute"], [60, "1 minute"], [61, "2 minutes"], [3600, "60 minutes"]])("%i seconds says %s", (seconds, text) => {
    expect(rateLimitedMessage(seconds)).toContain(`in ${text}.`);
  });
});
