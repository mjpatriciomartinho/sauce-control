import "server-only";

/** Cookies are `Secure` in production (https). `COOKIE_SECURE=false` allows plain http for a local `next start`. */
export function cookiesSecure(): boolean {
  const override = process.env["COOKIE_SECURE"];
  if (override === "true") return true;
  if (override === "false") return false;
  return process.env["NODE_ENV"] === "production";
}
