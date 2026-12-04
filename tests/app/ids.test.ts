import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ulid } from "../../src/app/services";
import { idSchema } from "../../src/engine";

const CROCKFORD = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const zeros = () => new Uint8Array(10);

describe("ulid", () => {
  it("is 26 Crockford base-32 characters that the engine accepts as an id", () => {
    const id = ulid();
    expect(id).toMatch(CROCKFORD);
    expect(idSchema.safeParse(id).success).toBe(true);
  });

  it("encodes the time as the spec's example does", () => {
    expect(ulid(1469918176385, zeros).slice(0, 10)).toBe("01ARYZ6S41");
    expect(ulid(0, zeros)).toBe("00000000000000000000000000");
    expect(ulid(2 ** 48 - 1, () => new Uint8Array(10).fill(255))).toBe("7ZZZZZZZZZZZZZZZZZZZZZZZZZ");
  });

  it("puts all 80 random bits in the last 16 characters", () => {
    expect(ulid(0, () => new Uint8Array(10).fill(255)).slice(10)).toBe("ZZZZZZZZZZZZZZZZ");
    expect(ulid(0, () => Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 1])).slice(10)).toBe("0000000000000001");
    expect(ulid(0, () => Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 32])).slice(10)).toBe("0000000000000010");
  });

  it("sorts in time order, whatever the random part", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 48 - 2 }), fc.integer({ min: 1, max: 10 ** 9 }), fc.uint8Array({ minLength: 10, maxLength: 10 }), fc.uint8Array({ minLength: 10, maxLength: 10 }), (t, gap, a, b) => {
        const later = Math.min(2 ** 48 - 1, t + gap);
        expect(ulid(t, () => a) < ulid(later, () => b)).toBe(true);
      }),
    );
  });

  it("is different each time with the real random source", () => {
    const ids = new Set(Array.from({ length: 500 }, () => ulid(1_700_000_000_000)));
    expect(ids.size).toBe(500);
  });

  it("refuses a time that does not fit", () => {
    for (const t of [-1, 2 ** 48, 1.5, Number.NaN]) expect(() => ulid(t, zeros), String(t)).toThrow();
  });
});
