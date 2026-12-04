/**
 * Everything that can go wrong in a service call, as one small set of codes (ai-variant-generation, design: Errors).
 * `message` is plain words for the person. Nothing else about a failure ever reaches the client: not the model's
 * output, not ids, not details.
 */
export type ServiceErrorCode =
  | "invalid_input"
  | "forbidden"
  | "prompt_invalid"
  | "version_not_found"
  | "stale_version"
  | "proposal_expired"
  | "rate_limited"
  | "ai_unavailable"
  | "limit_reached"
  | "model_timeout"
  | "model_unavailable"
  | "model_refused"
  | "proposal_invalid"
  | "no_changes"
  | "internal";

export type ServiceError = {
  readonly code: ServiceErrorCode;
  readonly message: string;
  /** For `model_refused`: the assistant's own words. Untrusted: show as text, never as markup. */
  readonly reason?: string;
  /** For `rate_limited`: seconds until the visitor may try again. */
  readonly retryAfterSeconds?: number;
};

export const HTTP_STATUS: Readonly<Record<ServiceErrorCode, number>> = {
  invalid_input: 400,
  forbidden: 403,
  prompt_invalid: 400,
  version_not_found: 404,
  stale_version: 409,
  limit_reached: 409,
  proposal_expired: 410,
  model_refused: 422,
  proposal_invalid: 422,
  no_changes: 422,
  rate_limited: 429,
  internal: 500,
  model_unavailable: 503,
  ai_unavailable: 503,
  model_timeout: 504,
};

export const MESSAGES = {
  stale_version: "This recipe has changed since you asked. Please try again on the latest version.",
  proposal_expired: "That suggestion has expired or was already used. Please ask again.",
  ai_unavailable: "The AI helper has reached its limit for today. The rest of the app still works.",
  limit_reached: "You have reached the limit for this demo. Reset the demo to start fresh.",
  version_not_found: "That recipe version was not found.",
  internal: "Something went wrong on our side. Please try again.",
  forbidden: "That request did not come from this site.",
} as const;

export const rateLimitedMessage = (retryAfterSeconds: number): string => {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `You have used your AI requests for this hour. Please try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
};

export type HttpErrorResponse = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: { readonly error: ServiceError };
};

/** What a route handler sends back for a failed call. */
export function toHttpError(error: ServiceError): HttpErrorResponse {
  return {
    status: HTTP_STATUS[error.code],
    headers: error.retryAfterSeconds === undefined ? {} : { "Retry-After": String(error.retryAfterSeconds) },
    body: {
      error: {
        code: error.code,
        message: error.message,
        ...(error.reason === undefined ? {} : { reason: error.reason }),
        ...(error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds }),
      },
    },
  };
}
