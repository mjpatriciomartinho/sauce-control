// Only light imports: the middleware uses this file, and must not pull in the store, zod or the AWS SDK
// (tests/ui/client-imports.test.ts checks).
import { isValidSandboxId, type SandboxId } from "../../store/sandbox-id";
import { readSingleCookie, serializeCookie } from "./cookies";
import type { RandomBytes } from "./ids";

export const SANDBOX_COOKIE = "sauce_sandbox";
/** How long the cookie lasts: 24 hours, matching how long the data is kept. */
export const SANDBOX_MAX_AGE_SECONDS = 24 * 60 * 60;

const secureRandom: RandomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

/** 128 random bits as 22 URL-safe characters. */
export function createSandboxId(random: RandomBytes = secureRandom): SandboxId {
  const bytes = random(16);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The `Set-Cookie` value. `HttpOnly` keeps scripts away from it, `SameSite=Lax` stops other sites sending it.
 * `secure` is true in production (https) and can be false for plain http on a developer machine.
 */
export function serializeSandboxCookie(id: SandboxId, options: { secure: boolean }): string {
  return serializeCookie(SANDBOX_COOKIE, id, { maxAgeSeconds: SANDBOX_MAX_AGE_SECONDS, secure: options.secure });
}

/**
 * The sandbox id in a `Cookie` header, or null. The cookie is untrusted: a value of the wrong shape, or two
 * different values, count as no cookie, and the visitor gets a fresh sandbox.
 */
export function readSandboxCookie(header: string | null | undefined): SandboxId | null {
  const value = readSingleCookie(header, SANDBOX_COOKIE);
  return value !== null && isValidSandboxId(value) ? value : null;
}

/**
 * A `Cookie` header that carries exactly one sandbox cookie, `id`: any others are dropped, other cookies kept. The
 * middleware passes this on, so the page being rendered sees the id even on the visitor's very first request.
 */
export function withSandboxCookie(header: string | null | undefined, id: SandboxId): string {
  const others = (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "" && !part.startsWith(`${SANDBOX_COOKIE}=`));
  return [`${SANDBOX_COOKIE}=${id}`, ...others].join("; ");
}
