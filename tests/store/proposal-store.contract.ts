import { describe, expect, it } from "vitest";
import { PROPOSAL_TTL_MS, STORE_LIMITS, proposalExpiry, type ProposalStore, type StoredProposal } from "../../src/store";

/** The rules every ProposalStore must keep. */

const SB1 = "sandbox-aaaaaaaaaaaaaaaa";
const SB2 = "sandbox-bbbbbbbbbbbbbbbb";
const T0 = "2024-05-01T10:00:00Z";
const at = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();

const proposal = (id: string, createdAt = T0): StoredProposal => ({
  id,
  recipeId: "r1",
  baseVersionId: "v1",
  ops: [{ type: "set_quantity", id: "ing_flour", qty: { n: 1, d: 2 } }],
  descriptions: ["Change flour from ⅓ cup to ½ cup"],
  note: "Less flour.",
  createdBy: "Maria",
  expiresAt: proposalExpiry(createdAt),
});

export function describeProposalStoreContract(name: string, create: () => ProposalStore): void {
  describe(`${name}: ProposalStore contract`, () => {
    it("keeps a proposal for an hour", async () => {
      const store = create();
      expect(proposalExpiry(T0)).toBe(at(PROPOSAL_TTL_MS));
      expect(await store.put(SB1, proposal("p1"), T0)).toEqual({ ok: true, value: undefined });
      expect(await store.get(SB1, "p1", T0)).toEqual(proposal("p1"));
      expect(await store.get(SB1, "p1", at(PROPOSAL_TTL_MS - 1))).toEqual(proposal("p1"));
    });

    it("treats a proposal as gone from the moment it expires", async () => {
      const store = create();
      await store.put(SB1, proposal("p1"), T0);
      expect(await store.get(SB1, "p1", at(PROPOSAL_TTL_MS))).toBeNull();
      expect(await store.get(SB1, "p1", at(PROPOSAL_TTL_MS + 5000))).toBeNull();
    });

    it("returns null for an unknown proposal, and one from another sandbox", async () => {
      const store = create();
      await store.put(SB1, proposal("p1"), T0);
      expect(await store.get(SB1, "nope", T0)).toBeNull();
      expect(await store.get(SB2, "p1", T0)).toBeNull();
    });

    it("keeps sandboxes apart, even with the same proposal id", async () => {
      const store = create();
      await store.put(SB1, proposal("p1"), T0);
      expect((await store.put(SB2, { ...proposal("p1"), createdBy: "Luca" }, T0)).ok).toBe(true);
      expect((await store.get(SB1, "p1", T0))?.createdBy).toBe("Maria");
      expect((await store.get(SB2, "p1", T0))?.createdBy).toBe("Luca");
    });

    it("deletes a proposal once, and says whether it did", async () => {
      const store = create();
      await store.put(SB1, proposal("p1"), T0);
      expect(await store.delete(SB1, "p1", T0)).toBe(true);
      expect(await store.get(SB1, "p1", T0)).toBeNull();
      expect(await store.delete(SB1, "p1", T0)).toBe(false);
      expect(await store.delete(SB1, "never_existed", T0)).toBe(false);
    });

    it("reports false when it deletes a proposal that had already expired", async () => {
      const store = create();
      await store.put(SB1, proposal("p1"), T0);
      expect(await store.delete(SB1, "p1", at(PROPOSAL_TTL_MS))).toBe(false);
      expect(await store.get(SB1, "p1", T0)).toBeNull();
    });

    it("lets exactly one of several simultaneous deletes win", async () => {
      const store = create();
      await store.put(SB1, proposal("p1"), T0);
      const results = await Promise.all(Array.from({ length: 5 }, () => store.delete(SB1, "p1", T0)));
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it("does not delete another sandbox's proposal", async () => {
      const store = create();
      await store.put(SB1, proposal("p1"), T0);
      expect(await store.delete(SB2, "p1", T0)).toBe(false);
      expect(await store.get(SB1, "p1", T0)).not.toBeNull();
    });

    it("refuses a second proposal with the same id", async () => {
      const store = create();
      await store.put(SB1, proposal("p1"), T0);
      expect(await store.put(SB1, { ...proposal("p1"), note: "Other" }, T0)).toMatchObject({ ok: false, error: { code: "duplicate" } });
      expect((await store.get(SB1, "p1", T0))?.note).toBe("Less flour.");
    });

    it("lets an expired proposal's id be used again", async () => {
      const store = create();
      await store.put(SB1, proposal("p1"), T0);
      const later = at(PROPOSAL_TTL_MS + 1000);
      expect((await store.put(SB1, proposal("p1", later), later)).ok).toBe(true);
    });

    it("refuses proposals that are malformed or already expired", async () => {
      const store = create();
      const bad = [
        { ...proposal("p1"), ops: [{ type: "set_quantity", id: "x", qty: 0.5 }] },
        { ...proposal("p1"), id: "has space" },
        { ...proposal("p1"), expiresAt: "tomorrow" },
        { ...proposal("p1"), extra: true },
        { ...proposal("p1"), descriptions: "not a list" },
      ] as unknown as StoredProposal[];
      for (const p of bad) expect(await store.put(SB1, p, T0)).toMatchObject({ ok: false, error: { code: "invalid" } });
      expect(await store.put(SB1, proposal("p2", at(-2 * PROPOSAL_TTL_MS)), T0)).toMatchObject({ ok: false, error: { code: "invalid" } });
      expect(await store.get(SB1, "p1", T0)).toBeNull();
    });

    it(`holds at most ${STORE_LIMITS.maxProposals} open proposals, and expired ones do not count`, async () => {
      const store = create();
      for (let i = 0; i < STORE_LIMITS.maxProposals; i++) expect((await store.put(SB1, proposal(`p${i}`), T0)).ok).toBe(true);
      expect(await store.put(SB1, proposal("extra"), T0)).toMatchObject({ ok: false, error: { code: "limit_reached" } });
      expect((await store.put(SB2, proposal("extra"), T0)).ok).toBe(true);
      const later = at(PROPOSAL_TTL_MS + 1);
      expect((await store.put(SB1, proposal("extra", later), later)).ok).toBe(true);
    });

    it("returns copies, and keeps copies", async () => {
      const store = create();
      const p = proposal("p1");
      await store.put(SB1, p, T0);
      p.descriptions.push("changed after saving");
      const got = (await store.get(SB1, "p1", T0))!;
      expect(got.descriptions).toEqual(["Change flour from ⅓ cup to ½ cup"]);
      got.ops.length = 0;
      expect((await store.get(SB1, "p1", T0))!.ops).toHaveLength(1);
    });

    it("refuses malformed sandbox ids, and a `now` that is not a time", async () => {
      const store = create();
      await expect(store.put("bad", proposal("p1"), T0)).rejects.toThrow();
      await expect(store.get("bad", "p1", T0)).rejects.toThrow();
      await expect(store.get(SB1, "p1", "not a time")).rejects.toThrow();
      await expect(store.delete("bad", "p1", T0)).rejects.toThrow();
    });
  });
}
