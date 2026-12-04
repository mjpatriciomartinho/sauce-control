import { z } from "zod";
import { err, ok, parseWith, type Result } from "../../engine";
import { MESSAGES, type ServiceError } from "./errors";

/**
 * The checks every JSON endpoint makes before it looks at the body. Plain functions, so they are tested without a server.
 *
 * Cross-site requests: the cookies are SameSite=Lax, which already stops another site's form from sending them. On top,
 * a request must be JSON (another site can only send that after the browser asks permission, which we never give), and a
 * browser's Origin header must name this site.
 */

export const MAX_BODY_BYTES = 16_384;

export type RequestFacts = {
  readonly contentType: string | null;
  readonly contentLength: string | null;
  readonly origin: string | null;
  /** The host the visitor used: `x-forwarded-host` behind a CDN, else `host`. */
  readonly host: string | null;
};

const bad = (message: string): ServiceError => ({ code: "invalid_input", message });

export function checkRequest(facts: RequestFacts): ServiceError | null {
  if (facts.origin !== null) {
    let originHost: string | null = null;
    try {
      originHost = new URL(facts.origin).host;
    } catch {
      originHost = null;
    }
    if (originHost === null || facts.host === null || originHost !== facts.host) return { code: "forbidden", message: MESSAGES.forbidden };
  }
  if (!/^application\/json(\s*;|$)/i.test(facts.contentType ?? "")) return bad("Send the request as JSON.");
  if (facts.contentLength !== null && !(Number(facts.contentLength) <= MAX_BODY_BYTES)) return bad("That request is too large.");
  return null;
}

/** Parse a JSON body against a schema. Every failure is the same plain message: the details are not for the person. */
export function parseJsonBody<T>(text: string, schema: z.ZodType<T>): Result<T, ServiceError> {
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return err(bad("That request is too large."));
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return err(bad("That request was not valid JSON."));
  }
  const parsed = parseWith(schema, value);
  return parsed.ok ? ok(parsed.value) : err(bad("That request was not complete. Please reload the page."));
}

const id = z.string().min(1).max(64);
/** Room for the service to give the real message ("1 to 500 characters"), but nothing absurd. */
const prompt = z.string().max(2000);
const keep = z.array(z.number()).max(100);

export const proposeBodySchema = z.strictObject({ recipeId: id, versionId: id, prompt });
export const previewBodySchema = z.strictObject({ proposalId: id, keep });
export const approveBodySchema = z.strictObject({ proposalId: id, keep, name: z.string().max(500) });
