import type { ServiceErrorCode } from "./services/errors";

/**
 * Every message the person can see for a failure, in one place, so the wording stays the same everywhere
 * (web-ui design: State and errors). The UI never says commit, merge, diff or conflict: it says version, update
 * from parent, what changed, clash.
 */
export const ERROR_MESSAGES: Readonly<Record<ServiceErrorCode, string>> = {
  invalid_input: "Something in that request was not right. Please check it and try again.",
  forbidden: "That request did not come from this site.",
  prompt_invalid: "Describe the change in 1 to 500 characters.",
  version_not_found: "That recipe version was not found.",
  stale_version: "This recipe has changed since you asked. Please try again on the latest version.",
  proposal_expired: "That suggestion has expired or was already used. Please ask again.",
  rate_limited: "You have used your AI requests for this hour. Please try again a little later.",
  ai_unavailable: "The AI helper has reached its limit for today. The rest of the app still works.",
  limit_reached: "You have reached the limit for this demo. Reset the demo to start fresh.",
  model_timeout: "The assistant took too long to answer. Please try again.",
  model_unavailable: "The assistant is not available right now. Please try again in a moment.",
  model_refused: "The assistant can't help with that request.",
  proposal_invalid: "I couldn't make that change. Try describing it in a different way.",
  no_changes: "That would not change anything in the recipe.",
  internal: "Something went wrong on our side. Please try again.",
};

export const GENERIC_ERROR = ERROR_MESSAGES.internal;
export const NOT_FOUND = "We couldn't find that page. Maybe the recipe was part of a demo that was reset.";

export const NETWORK_ERROR = "Could not reach the server. Check your connection and try again.";
