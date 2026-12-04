import { describe, expect, it } from "vitest";
import { keys, ttlSeconds } from "../../src/store";

describe("DynamoDB key layout", () => {
  const k = keys();

  it("keeps a sandbox's recipes, version ids, proposals and counts in its own partition", () => {
    expect(k.sandbox("SB1")).toEqual({ pk: "SB#SB1", sk: "META" });
    expect(k.recipe("SB1", "r1")).toEqual({ pk: "SB#SB1", sk: "RECIPE#r1" });
    expect(k.versionId("SB1", "v1")).toEqual({ pk: "SB#SB1", sk: "VID#v1" });
    expect(k.proposal("SB1", "p1")).toEqual({ pk: "SB#SB1", sk: "PROPOSAL#p1" });
    expect(k.sandboxPartition("SB1")).toBe("SB#SB1");
  });

  it("gives each recipe's versions their own partition", () => {
    expect(k.version("SB1", "r1", "v1")).toEqual({ pk: "SB#SB1#R#r1", sk: "V#v1" });
    expect(k.versionsOf("SB1", "r1")).toBe("SB#SB1#R#r1");
  });

  it("keeps the counters apart from every sandbox", () => {
    expect(k.rate("SB1", 470_000)).toEqual({ pk: "RATE#SB1", sk: "H#470000" });
    expect(k.budget(19_800)).toEqual({ pk: "BUDGET#19800", sk: "COUNT" });
  });

  it("puts a prefix in front of every key, so tests can share a table", () => {
    const t = keys("test1#");
    expect(Object.values({
      a: t.sandbox("s").pk, b: t.recipe("s", "r").pk, c: t.versionId("s", "v").pk, d: t.version("s", "r", "v").pk,
      e: t.proposal("s", "p").pk, f: t.rate("s", 1).pk, g: t.budget(1).pk, h: t.sandboxPartition("s"), i: t.versionsOf("s", "r"),
    }).every((pk) => pk.startsWith("test1#"))).toBe(true);
  });

  it("cannot mix up two recipes' versions or a recipe with a version id", () => {
    expect(k.versionsOf("SB1", "r1")).not.toBe(k.versionsOf("SB1", "r10"));
    expect(k.version("SB1", "r1", "v1").pk).not.toBe(k.sandboxPartition("SB1"));
    expect(k.recipe("SB1", "x").sk).not.toBe(k.versionId("SB1", "x").sk);
  });

  it("turns milliseconds into TTL seconds, an hour later as a margin", () => {
    expect(ttlSeconds(0)).toBe(3600);
    expect(ttlSeconds(1_000)).toBe(3601);
    expect(ttlSeconds(1_001)).toBe(3602);
  });
});
