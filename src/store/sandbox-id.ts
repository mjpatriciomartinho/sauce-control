/**
 * The shape of a sandbox id. No imports on purpose: the middleware runs in a restricted runtime and must stay small.
 * A visitor's private copy of the data (store-and-deploy R3). It only namespaces keys, it is not an identity.
 * It comes from a cookie, so it is untrusted: stores refuse anything that does not match this shape, which also keeps
 * `#` and other key separators out of database keys.
 */
export type SandboxId = string;
const SANDBOX_ID = /^[A-Za-z0-9_-]{16,64}$/;
export const isValidSandboxId = (value: string): boolean => SANDBOX_ID.test(value);
