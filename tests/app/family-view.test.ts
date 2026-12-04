import { describe, expect, it } from "vitest";
import { approveProposal, loadFamilyTree, proposeVariant, saveUpdate, type TreeNode } from "../../src/app/services";
import { InMemoryRecipeStore, seedSandbox } from "../../src/store";
import { SB, setup as serviceSetup } from "./harness";
import { toolCall } from "../../src/ai";

async function seeded() {
  const store = new InMemoryRecipeStore();
  const r = await seedSandbox(store, SB);
  if (!r.ok) throw new Error(r.error.message);
  return store;
}
const shape = (n: TreeNode): unknown => ({ id: n.id, from: n.madeFromVersion, update: n.updateAvailable, versions: n.versions, children: n.children.map(shape) });

describe("loadFamilyTree (R6.1)", () => {
  it("puts Grandma's lasagna at the top and its three variants below, oldest first", async () => {
    const root = (await loadFamilyTree(await seeded(), SB, "r_lasagna"))!;
    expect(shape(root)).toEqual({
      id: "r_lasagna",
      from: null,
      update: false,
      versions: 4,
      children: [
        { id: "r_healthy", from: 3, update: true, versions: 1, children: [] },
        { id: "r_kids", from: 3, update: true, versions: 1, children: [] },
        { id: "r_vegan", from: 3, update: true, versions: 1, children: [] },
      ],
    });
    expect([root.name, root.madeBy]).toEqual(["Grandma's lasagna", "Nonna"]);
    expect(root.children.map((c) => [c.name, c.madeBy])).toEqual([
      ["Lighter lasagna", "Maria"],
      ["Lasagna for the kids", "Sofia"],
      ["Vegan lasagna", "Luca"],
    ]);
  });

  it("shows the whole family from any member of it", async () => {
    const store = await seeded();
    expect((await loadFamilyTree(store, SB, "r_kids"))?.id).toBe("r_lasagna");
    expect((await loadFamilyTree(store, SB, "r_vegan"))?.children).toHaveLength(3);
  });

  it("is nothing for a recipe that is not there", async () => {
    expect(await loadFamilyTree(await seeded(), SB, "nope")).toBeNull();
  });

  it("drops the update marker once a variant has taken the update in", async () => {
    const store = await seeded();
    const saved = await saveUpdate({ recipes: store, newId: () => "u1", now: () => "2025-01-01T00:00:00Z" }, { sandbox: SB, user: "Luca", recipeId: "r_vegan", expectedMineHead: "v_vegan_1", expectedParentHead: "v_lasagna_4", decisions: {} });
    expect(saved.ok).toBe(true);
    const vegan = (await loadFamilyTree(store, SB, "r_lasagna"))!.children.find((c) => c.id === "r_vegan")!;
    expect([vegan.updateAvailable, vegan.versions]).toEqual([false, 2]);
  });

  it("hangs a variant of a variant below the recipe it was made from", async () => {
    const h2 = serviceSetup({ script: [toolCall({ ops: [{ type: "set_quantity", id: "ing_salt", qty: "0.25" }] })] });
    expect((await seedSandbox(h2.recipes, SB)).ok).toBe(true);
    const p = await proposeVariant(h2.deps, { ...h2.input(), recipeId: "r_healthy", versionId: "v_healthy_1", prompt: "less salt" });
    if (!p.ok) throw new Error(p.error.message);
    const made = await approveProposal(h2.deps, { requestId: "r", sandbox: SB, user: "Sofia", proposalId: p.value.proposalId, keep: [0], target: { kind: "variant", name: "Lighter, less salt" } });
    if (!made.ok) throw new Error(made.error.message);

    const root = (await loadFamilyTree(h2.recipes, SB, made.value.recipeId))!;
    const lighter = root.children.find((c) => c.id === "r_healthy")!;
    expect(lighter.children.map((c) => [c.name, c.madeBy, c.madeFromVersion, c.updateAvailable])).toEqual([["Lighter, less salt", "Sofia", 1, false]]);
  });
});
