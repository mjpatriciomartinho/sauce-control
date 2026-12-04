// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Qty } from "../../src/app/components/Qty";
import { RecipeView } from "../../src/app/components/RecipeView";
import { make, parseDecimal, type Rational } from "../../src/engine";
import { lasagna } from "../engine/fixtures";
import { fireEvent } from "@testing-library/react";
import { cleanup as cleanupAll, render, screen, within } from "./dom";

const q = (n: number, d: number): Rational => {
  const r = make(n, d);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

describe("Qty", () => {
  it("shows a culinary fraction and needs no extra words when it is exact", () => {
    const { container } = render(<Qty qty={q(1, 2)} />);
    expect(container.textContent).toBe("½");
    expect(container.querySelector(".sr-only")).toBeNull();
    expect(container.querySelector("[title]")).toBeNull();
  });

  it("says what the exact value is when the display is rounded, to the eye and to screen readers", () => {
    const sixtySeven = parseDecimal("0.67");
    if (!sixtySeven.ok) throw new Error("bad decimal");
    const { container } = render(<Qty qty={sixtySeven.value} />);
    expect(container.querySelector(".qty")?.getAttribute("title")).toBe("exactly 67/100");
    expect(container.querySelector(".sr-only")?.textContent).toBe(" (about; exactly 67/100)");
    expect(container.textContent).toBe("⅔ (about; exactly 67/100)");
  });

  it("shows mixed numbers and whole numbers plainly", () => {
    const { container, rerender } = render(<Qty qty={q(3, 2)} />);
    expect(container.textContent).toBe("1½");
    rerender(<Qty qty={q(500, 1)} />);
    expect(container.textContent).toBe("500");
  });
});

describe("RecipeView", () => {
  it("shows servings, every ingredient with its amount, and the steps in order", () => {
    render(<RecipeView snapshot={lasagna} />);
    expect(screen.getByText(/^Serves/).textContent).toBe("Serves 6");

    const ingredients = within(screen.getByRole("region", { name: "Ingredients" })).getAllByRole("listitem");
    expect(ingredients.map((li) => li.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "12 lasagna sheets",
      "500 g ground beef",
      "1 onion",
      "800 g crushed tomatoes",
      "50 g butter",
      "⅓ cup flour",
      "500 ml milk",
      "250 g mozzarella, grated",
      "1 tsp salt",
    ]);

    const steps = within(screen.getByRole("region", { name: "Steps" })).getAllByRole("listitem");
    expect(steps).toHaveLength(4);
    expect(steps[0]?.textContent).toBe("Brown the beef and onion, add tomatoes and simmer for 30 minutes.");
    expect(steps[3]?.textContent).toBe("Bake at 180 C for 40 minutes.");
  });

  it("uses a list for ingredients and a numbered list for steps, under headings", () => {
    render(<RecipeView snapshot={lasagna} />);
    expect(screen.getByRole("heading", { name: "Ingredients", level: 2 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Steps", level: 2 })).toBeTruthy();
    expect(document.querySelector("ol.steps")).not.toBeNull();
    expect(document.querySelector("ul.ingredients")).not.toBeNull();
  });

  it("keeps each item's id on its row, for the 'who added this' view to find it", () => {
    const { container } = render(<RecipeView snapshot={lasagna} />);
    expect(container.querySelector('[data-id="ing_flour"]')?.textContent).toContain("flour");
    expect(container.querySelector('[data-id="step_bake"]')?.textContent).toContain("Bake");
  });

  it("says so when there is nothing yet", () => {
    render(<RecipeView snapshot={{ ...lasagna, ingredients: [], steps: [] }} />);
    expect(screen.getByText("No ingredients yet.")).toBeTruthy();
    expect(screen.getByText("No steps yet.")).toBeTruthy();
  });

  it("shows an unrounded quantity as its display value, with the exact value for screen readers", () => {
    const onion = parseDecimal("0.67");
    if (!onion.ok) throw new Error("bad decimal");
    const snapshot = { ...lasagna, ingredients: lasagna.ingredients.map((i) => (i.id === "ing_onion" ? { ...i, qty: onion.value } : i)) };
    const { container } = render(<RecipeView snapshot={snapshot} />);
    const row = container.querySelector('[data-id="ing_onion"]')!;
    expect(row.textContent).toContain("⅔");
    expect(row.querySelector(".sr-only")?.textContent).toContain("exactly 67/100");
  });
});

describe("RecipeView highlights (web-ui R7.2: never colour alone)", () => {
  const highlights = { ing_flour: "changed", ing_salt: "added", ing_butter: "removed", step_bake: "changed", step_layer: "added" } as const;

  it("gives every highlighted item a symbol, a class and a word for screen readers", () => {
    const { container } = render(<RecipeView snapshot={lasagna} highlights={highlights} />);
    const row = (id: string) => container.querySelector(`[data-id="${id}"]`)!;

    expect(row("ing_flour").className).toBe("is-changed");
    expect(row("ing_flour").querySelector(".mark")?.textContent).toBe("~");
    expect(row("ing_flour").querySelector(".sr-only")?.textContent).toBe("changed: ");

    expect(row("ing_salt").className).toBe("is-added");
    expect(row("ing_salt").querySelector(".mark")?.textContent).toBe("+");
    expect(row("ing_salt").querySelector(".sr-only")?.textContent).toBe("added: ");

    expect(row("ing_butter").className).toBe("is-removed");
    expect(row("ing_butter").querySelector(".mark")?.textContent).toBe("−");
    expect(row("ing_butter").querySelector(".sr-only")?.textContent).toBe("removed: ");

    expect(row("step_bake").className).toBe("is-changed");
    expect(row("step_layer").className).toBe("is-added");
  });

  it("hides the symbol from screen readers, which hear the word instead", () => {
    const { container } = render(<RecipeView snapshot={lasagna} highlights={highlights} />);
    for (const mark of container.querySelectorAll(".mark")) expect(mark.getAttribute("aria-hidden")).toBe("true");
    // Testing Library trims the text it matches, so the trailing space is not part of the pattern.
    expect(screen.getAllByText(/^(added|changed|removed):$/)).toHaveLength(5);
  });

  it("leaves items that did not change without a class, a word or a symbol", () => {
    const { container } = render(<RecipeView snapshot={lasagna} highlights={highlights} />);
    const plain = container.querySelector('[data-id="ing_milk"]')!;
    expect(plain.className).toBe("");
    expect(plain.querySelector(".sr-only")).toBeNull();
    expect(plain.querySelector(".mark")?.textContent).toBe("");
  });

  it("ignores highlights for items that are not in the recipe", () => {
    const { container } = render(<RecipeView snapshot={lasagna} highlights={{ ghost: "added" }} />);
    expect(container.querySelectorAll(".is-added")).toHaveLength(0);
  });

  it("reads the same with highlights as without, apart from the added words", () => {
    const plain = render(<RecipeView snapshot={lasagna} />).container.textContent;
    cleanupAll();
    const marked = render(<RecipeView snapshot={lasagna} highlights={highlights} />).container.textContent ?? "";
    const stripped = marked.replace(/(added|changed|removed): /g, "").replace(/[+~−]/g, "");
    expect(stripped).toBe(plain);
  });
});


describe("RecipeView: who added this? (web-ui R3)", () => {
  const blame = {
    ing_flour: "Nonna added this to Grandma's lasagna on 2 Mar 2019 (version 1 of that recipe).",
    step_bake: "Nonna added this on 2 Mar 2019 (version 1).",
  };

  it("turns an item with a note into something that opens, showing the note", () => {
    const { container } = render(<RecipeView snapshot={lasagna} blame={blame} />);
    const flour = container.querySelector('[data-id="ing_flour"]')!;
    const details = flour.querySelector("details.who")!;
    expect(details).not.toBeNull();
    expect(details.querySelector("summary")?.textContent).toContain("⅓ cup flour");
    expect(details.querySelector(".who-note")?.textContent).toBe(blame.ing_flour);
    expect(container.querySelector('[data-id="step_bake"] .who-note')?.textContent).toBe(blame.step_bake);
  });

  it("opens and closes with a click or a tap", () => {
    const { container } = render(<RecipeView snapshot={lasagna} blame={blame} />);
    const details = container.querySelector('[data-id="ing_flour"] details') as HTMLDetailsElement;
    const summary = details.querySelector("summary")!;
    expect(details.open).toBe(false);
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    fireEvent.click(summary);
    expect(details.open).toBe(false);
  });

  it("uses the native control, which the keyboard reaches and screen readers announce, and says what it is for", () => {
    const { container } = render(<RecipeView snapshot={lasagna} blame={blame} />);
    const summary = container.querySelector('[data-id="ing_flour"] summary')!;
    expect(summary.tagName).toBe("SUMMARY");
    expect(summary.querySelector(".sr-only")?.textContent).toBe(". Who added this?");
  });

  it("leaves items without a note as plain rows", () => {
    const { container } = render(<RecipeView snapshot={lasagna} blame={blame} />);
    expect(container.querySelector('[data-id="ing_salt"] details')).toBeNull();
    expect(container.querySelector('[data-id="ing_salt"]')?.textContent?.replace(/\s+/g, " ").trim()).toBe("1 tsp salt");
  });

  it("works together with highlights", () => {
    const { container } = render(<RecipeView snapshot={lasagna} blame={blame} highlights={{ ing_flour: "changed" }} />);
    const flour = container.querySelector('[data-id="ing_flour"]')!;
    expect(flour.className).toBe("is-changed");
    expect(flour.querySelector("summary .mark")?.textContent).toBe("~");
    expect(flour.querySelector(".who-note")).not.toBeNull();
  });
});
