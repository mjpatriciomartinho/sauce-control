// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { FamilyTree } from "../../src/app/components/FamilyTree";
import { HowItWorks } from "../../src/app/components/HowItWorks";
import type { TreeNode } from "../../src/app/services";
import { render, screen, within } from "./dom";

const leaf = (id: string, name: string, extra: Partial<TreeNode> = {}): TreeNode => ({
  id, name, madeBy: "Maria", createdAt: "2023-10-01T18:30:00Z", versions: 1, madeFromVersion: 3, updateAvailable: false, children: [], ...extra,
});
const root: TreeNode = {
  ...leaf("r_lasagna", "Grandma's lasagna", { madeBy: "Nonna", createdAt: "2019-03-02T10:00:00Z", versions: 4, madeFromVersion: null }),
  children: [
    leaf("r_healthy", "Lighter lasagna", { updateAvailable: true, children: [leaf("r_less", "Lighter, less salt", { madeBy: "Sofia", madeFromVersion: 1 })] }),
    leaf("r_kids", "Lasagna for the kids", { madeBy: "Sofia" }),
  ],
};

describe("FamilyTree (R6)", () => {
  it("nests each variant under the recipe it was made from, as lists", () => {
    const { container } = render(<FamilyTree root={root} currentId="r_kids" />);
    const top = container.querySelector("ul.tree")!;
    expect(top.children).toHaveLength(1);
    const firstLevel = top.querySelector(":scope > li > ul")!;
    expect([...firstLevel.children].map((li) => li.querySelector("a")?.textContent)).toEqual(["Lighter lasagna", "Lasagna for the kids"]);
    const secondLevel = firstLevel.querySelector(":scope > li > ul")!;
    expect(secondLevel.querySelector("a")?.textContent).toBe("Lighter, less salt");
  });

  it("links every recipe to its page (R6.2)", () => {
    render(<FamilyTree root={root} currentId="r_kids" />);
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/recipes/r_lasagna", "/recipes/r_healthy", "/recipes/r_less", "/recipes/r_kids"]);
  });

  it("says who started each recipe, how many versions it has and what it was made from", () => {
    render(<FamilyTree root={root} currentId="r_kids" />);
    const node = (name: string) => screen.getByRole("link", { name }).closest(".tree-node")!;
    expect(node("Grandma's lasagna").querySelector(".tree-meta")?.textContent).toBe("Started by Nonna on 2 Mar 2019 · 4 versions");
    expect(node("Lighter, less salt").querySelector(".tree-meta")?.textContent).toBe("Started by Sofia on 1 Oct 2023 · 1 version · made from version 1");
  });

  it("marks variants with an update waiting, and the recipe the visitor came from", () => {
    render(<FamilyTree root={root} currentId="r_kids" />);
    const node = (name: string) => screen.getByRole("link", { name }).closest(".tree-node")!;
    expect(within(node("Lighter lasagna") as HTMLElement).getByText("Update available")).toBeTruthy();
    expect(within(node("Lasagna for the kids") as HTMLElement).queryByText("Update available")).toBeNull();
    const here = screen.getByRole("link", { name: "Lasagna for the kids" });
    expect(here.getAttribute("aria-current")).toBe("true");
    expect(here.closest(".tree-node")?.className).toBe("tree-node is-here");
    expect(within(here.closest(".tree-node") as HTMLElement).getByText("this recipe")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Grandma's lasagna" }).getAttribute("aria-current")).toBeNull();
  });
});

describe("HowItWorks (R7.5)", () => {
  it("explains the four ideas in kitchen words, never in programmers' ones", () => {
    const { container } = render(<HowItWorks />);
    expect(screen.getByRole("heading", { name: "How this works", level: 2 })).toBeTruthy();
    expect([...container.querySelectorAll(".intro-steps strong")].map((s) => s.textContent)).toEqual(["Versions.", "Variants.", "Update from parent.", "Who added this?"]);
    expect(container.textContent).not.toMatch(/\b(commit|merge|diff|conflict|branch|fork|repository)\b/i);
  });

  it("points to a variant with an update waiting, when there is one", () => {
    render(<HowItWorks tryIt={{ id: "r_healthy", name: "Lighter lasagna" }} />);
    expect(screen.getByRole("link", { name: "Lighter lasagna" }).getAttribute("href")).toBe("/recipes/r_healthy");
  });

  it("can be the page's own heading, and carries whatever goes under it", () => {
    render(<HowItWorks headingLevel={1} action={<button type="button">Got it</button>} />);
    expect(screen.getByRole("heading", { name: "How this works", level: 1 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Got it" })).toBeTruthy();
  });
});
