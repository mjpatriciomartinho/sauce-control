import { NextResponse, type NextRequest } from "next/server";
import { createSandboxId, readSandboxCookie, serializeSandboxCookie, withSandboxCookie } from "./app/services/sandbox-cookie";

/**
 * Every visitor gets a private copy of the demo, found by a random id in a cookie. This gives a first-time visitor
 * that id before the page renders, and renews it on every visit. It cannot put the demo in the sandbox itself: the
 * middleware runs apart from the pages, in a restricted runtime, so the pages do that on demand. That is also why it only
 * imports `sandbox-cookie.ts`, which has no heavy dependencies.
 */
export function middleware(request: NextRequest) {
  const cookie = request.headers.get("cookie");
  const id = readSandboxCookie(cookie) ?? createSandboxId();

  const headers = new Headers(request.headers);
  headers.set("cookie", withSandboxCookie(cookie, id));
  const response = NextResponse.next({ request: { headers } });

  const secure = process.env["COOKIE_SECURE"] ? process.env["COOKIE_SECURE"] === "true" : process.env["NODE_ENV"] === "production";
  response.headers.append("Set-Cookie", serializeSandboxCookie(id, { secure }));
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
