/**
 * The value of one cookie in a `Cookie` header, or null if it is missing or appears more than once. Two cookies with the
 * same name count as none, so one cannot be used to override the other. Callers still check the value's shape.
 */
export function readSingleCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  const values = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1));
  return values.length === 1 ? values[0]! : null;
}

/** A `Set-Cookie` value with the settings every cookie here uses: HttpOnly, SameSite=Lax, the whole site. */
export function serializeCookie(name: string, value: string, options: { maxAgeSeconds: number; secure: boolean }): string {
  return [`${name}=${value}`, `Max-Age=${options.maxAgeSeconds}`, "Path=/", "HttpOnly", "SameSite=Lax", ...(options.secure ? ["Secure"] : [])].join("; ");
}
