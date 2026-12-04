/**
 * ULIDs (tech.md): 48 bits of time in milliseconds, then 80 random bits, as 26 Crockford base-32 characters.
 * They sort by creation time and fit the engine's id rule (letters and digits only).
 */
const ENCODING = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const MAX_TIME = 2 ** 48 - 1;

export type RandomBytes = (length: number) => Uint8Array;
const secureRandom: RandomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

export function ulid(time: number = Date.now(), random: RandomBytes = secureRandom): string {
  if (!Number.isInteger(time) || time < 0 || time > MAX_TIME) throw new Error("ULID time must be a whole number of milliseconds from 0 to 2^48 - 1.");
  let t = time;
  let timePart = "";
  for (let i = 0; i < 10; i++) {
    timePart = ENCODING[t % 32]! + timePart;
    t = Math.floor(t / 32);
  }
  let bits = 0n;
  for (const byte of random(10)) bits = (bits << 8n) | BigInt(byte);
  let randomPart = "";
  for (let i = 0; i < 16; i++) {
    randomPart = ENCODING[Number(bits & 31n)]! + randomPart;
    bits >>= 5n;
  }
  return timePart + randomPart;
}
