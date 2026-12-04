import "server-only";
import type { z } from "zod";
import type { Result } from "../../engine";
import { checkRequest, consoleLogger, parseJsonBody, toHttpError, ulid, type ServiceError, type VariantServiceDeps } from "../services";
import { container } from "./container";
import { openSession, type Session } from "./session";

export async function variantDeps(): Promise<VariantServiceDeps> {
  const c = await container();
  return {
    recipes: c.recipes,
    proposals: c.proposals,
    limiter: c.limiter,
    model: c.model,
    modelId: c.modelId,
    newId: () => ulid(),
    now: () => new Date().toISOString(),
    nowMs: () => performance.now(),
    log: consoleLogger,
  };
}

type Work<B, T> = (context: { readonly session: Session; readonly body: B; readonly requestId: string }) => Promise<Result<T, ServiceError>>;

/**
 * One JSON endpoint: check the request (same site, JSON, not too big), parse the body, open the visitor's session, do the
 * work, and answer with the result or an error with its HTTP status. Nothing but a code and a plain message ever goes back
 * for a failure.
 */
export async function handleJson<B, T>(request: Request, schema: z.ZodType<B>, work: Work<B, T>): Promise<Response> {
  const requestId = ulid();
  const headers = { "X-Request-Id": requestId, "Cache-Control": "no-store" };
  const fail = (error: ServiceError) => {
    const http = toHttpError(error);
    return Response.json(http.body, { status: http.status, headers: { ...headers, ...http.headers } });
  };

  const problem = checkRequest({
    contentType: request.headers.get("content-type"),
    contentLength: request.headers.get("content-length"),
    origin: request.headers.get("origin"),
    host: request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
  });
  if (problem) return fail(problem);

  const body = parseJsonBody(await request.text(), schema);
  if (!body.ok) return fail(body.error);

  const session = await openSession();
  const result = await work({ session, body: body.value, requestId });
  return result.ok ? Response.json(result.value, { headers }) : fail(result.error);
}
