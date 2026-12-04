import { describe, expect, it } from "vitest";
import { formatDay } from "../../src/app/format/date";

describe("formatDay", () => {
  it("writes a day the way a person would", () => {
    expect(formatDay("2019-03-02T10:00:00Z")).toBe("2 Mar 2019");
    expect(formatDay("2024-12-25T23:59:59Z")).toBe("25 Dec 2024");
  });

  it("uses UTC, so a late-evening time does not slip into the next day", () => {
    expect(formatDay("2024-02-14T23:30:00-05:00")).toBe("15 Feb 2024");
    expect(formatDay("2024-02-14T00:30:00+05:00")).toBe("13 Feb 2024");
  });
});
