import { z } from "zod";
import { LIMITS, err, idSchema, ok, opListSchema, parseWith, type Result } from "../engine";
import { STORE_LIMITS, assertSandboxId, type SandboxId } from "./types";

/** How long a proposal can be approved after it was made (ai-variant-generation design: proposal storage). */
export const PROPOSAL_TTL_MS = 60 * 60 * 1000;

const isoTime = z.iso.datetime({ offset: true });

/**
 * An AI proposal kept on the server, so the client approves by id and can never send edits of its own.
 * It records the version it was made for: approving fails if the recipe has moved on.
 */
export const storedProposalSchema = z.strictObject({
  id: idSchema,
  recipeId: idSchema,
  baseVersionId: idSchema,
  ops: opListSchema,
  descriptions: z.array(z.string().max(1000)).max(LIMITS.maxOps),
  note: z.string().min(1).max(300).optional(),
  createdBy: z.string().min(1).max(LIMITS.maxAuthorLength),
  expiresAt: isoTime,
});
export type StoredProposal = z.infer<typeof storedProposalSchema>;

/** When a proposal made at `createdAt` stops being valid. */
export const proposalExpiry = (createdAt: string): string => new Date(Date.parse(createdAt) + PROPOSAL_TTL_MS).toISOString();

export type ProposalStoreError =
  | { readonly code: "duplicate"; readonly message: string }
  | { readonly code: "invalid"; readonly message: string }
  | { readonly code: "limit_reached"; readonly message: string };

/**
 * `now` is passed in (an ISO time) so expiry is testable and nothing reads a clock. A proposal is expired
 * when `now` is at or after its `expiresAt`: it then behaves as if it did not exist.
 */
export interface ProposalStore {
  put(sandbox: SandboxId, proposal: StoredProposal, now: string): Promise<Result<void, ProposalStoreError>>;
  get(sandbox: SandboxId, proposalId: string, now: string): Promise<StoredProposal | null>;
  /**
   * Take a proposal out of the store. True if a live proposal was removed, false if it was missing or expired.
   * Atomic: when two callers delete the same proposal at once, exactly one gets true. Approving uses this to claim
   * a proposal, so it cannot be approved twice.
   */
  delete(sandbox: SandboxId, proposalId: string, now: string): Promise<boolean>;
}

const instant = (now: string): number => {
  const t = Date.parse(now);
  if (Number.isNaN(t)) throw new Error("`now` must be an ISO time.");
  return t;
};

export class InMemoryProposalStore implements ProposalStore {
  private readonly sandboxes = new Map<SandboxId, Map<string, StoredProposal>>();

  async put(sandboxId: SandboxId, proposal: StoredProposal, now: string): Promise<Result<void, ProposalStoreError>> {
    assertSandboxId(sandboxId);
    const time = instant(now);
    const parsed = parseWith(storedProposalSchema, proposal);
    if (!parsed.ok) return err({ code: "invalid", message: "The proposal is not valid." });
    const p = parsed.value;
    if (Date.parse(p.expiresAt) <= time) return err({ code: "invalid", message: "The proposal has already expired." });

    let box = this.sandboxes.get(sandboxId);
    if (!box) this.sandboxes.set(sandboxId, (box = new Map()));
    for (const [id, existing] of box) if (Date.parse(existing.expiresAt) <= time) box.delete(id);

    if (box.has(p.id)) return err({ code: "duplicate", message: `Proposal "${p.id}" already exists.` });
    if (box.size >= STORE_LIMITS.maxProposals) return err({ code: "limit_reached", message: "There are too many open proposals." });
    box.set(p.id, structuredClone(p));
    return ok(undefined);
  }

  async get(sandboxId: SandboxId, proposalId: string, now: string): Promise<StoredProposal | null> {
    assertSandboxId(sandboxId);
    const time = instant(now);
    const p = this.sandboxes.get(sandboxId)?.get(proposalId);
    return p && Date.parse(p.expiresAt) > time ? structuredClone(p) : null;
  }

  async delete(sandboxId: SandboxId, proposalId: string, now: string): Promise<boolean> {
    assertSandboxId(sandboxId);
    const time = instant(now);
    const box = this.sandboxes.get(sandboxId);
    const p = box?.get(proposalId);
    if (!box || !p) return false;
    box.delete(proposalId);
    return Date.parse(p.expiresAt) > time;
  }
}
