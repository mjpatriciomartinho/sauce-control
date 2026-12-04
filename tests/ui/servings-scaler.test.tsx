// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ServingsScaler, type SaveServingsAction } from "../../src/app/components/ServingsScaler";
import { LIMITS } from "../../src/engine";
import { lasagna } from "../engine/fixtures";
import { render, screen } from "./dom";

const amountOf = (id: string) => document.querySelector(`[data-id="${id}"] .amount`)?.textContent?.replace(/\s*\(about;.*\)/, "");
const exactOf = (id: string) => document.querySelector(`[data-id="${id}"] .qty`)?.getAttribute("title");
const input = () => screen.getByLabelText("Servings") as HTMLInputElement;
const more = () => screen.getByRole("button", { name: "More servings" });
const fewer = () => screen.getByRole("button", { name: "Fewer servings" });
const setup = (saveAction?: SaveServingsAction) =>
  render(<ServingsScaler snapshot={lasagna} recipeId="r_lasagna" headId="v_lasagna_4" {...(saveAction ? { saveAction } : {})} />);

describe("ServingsScaler: viewing at another size (R2.2)", () => {
  it("starts at the recipe's own size, with quantities as written and nothing to save", () => {
    setup(async () => ({}));
    expect(input().value).toBe("6");
    expect(screen.getByText("As written, for 6 servings.")).toBeTruthy();
    expect(amountOf("ing_beef")).toBe("500 g");
    expect(amountOf("ing_flour")).toBe("⅓ cup");
    expect(screen.queryByRole("button", { name: /Save this size/ })).toBeNull();
    expect(screen.queryByText(/^Serves/)).toBeNull(); // the control takes the place of the plain line
  });

  it("rescales every quantity exactly with each step, and rounds only what is shown", () => {
    setup();
    fireEvent.click(more());
    expect(input().value).toBe("7");
    expect(amountOf("ing_flour")).toBe("⅜ cup");
    expect(exactOf("ing_flour")).toBe("exactly 7/18");
    expect(amountOf("ing_onion")).toBe("1.17"); // 7/6: no culinary fraction is within 0.03
    expect(exactOf("ing_onion")).toBe("exactly 7/6");
    expect(screen.getByText("Showing quantities for 7 servings. The recipe is written for 6.")).toBeTruthy();
  });

  it("takes a typed number", () => {
    setup();
    fireEvent.change(input(), { target: { value: "12" } });
    expect(amountOf("ing_beef")).toBe("1000 g");
    expect(amountOf("ing_flour")).toBe("⅔ cup");
    expect(amountOf("ing_pasta")).toBe("24");
  });

  it("goes back to the recipe's size", () => {
    setup();
    fireEvent.change(input(), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Back to 6" }));
    expect(input().value).toBe("6");
    expect(amountOf("ing_beef")).toBe("500 g");
    expect(screen.queryByRole("button", { name: "Back to 6" })).toBeNull();
  });

  it("ignores what is not a whole number from 1 to the limit, and puts the last good one back on leaving the field", () => {
    setup();
    fireEvent.change(input(), { target: { value: "8" } });
    for (const bad of ["", "0", "-2", "2.5", "abc", String(LIMITS.maxServings + 1)]) {
      fireEvent.change(input(), { target: { value: bad } });
      expect(amountOf("ing_beef"), bad).toBe("666⅔ g"); // 500 g x 8/6, exactly
    }
    fireEvent.blur(input());
    expect(input().value).toBe("8");
  });

  it("does not go below 1 or above the limit", () => {
    setup();
    fireEvent.change(input(), { target: { value: "1" } });
    expect((fewer() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(fewer());
    expect(input().value).toBe("1");
    fireEvent.change(input(), { target: { value: String(LIMITS.maxServings) } });
    expect((more() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(more());
    expect(input().value).toBe(String(LIMITS.maxServings));
  });

  it("is labelled for screen readers and announces each change", () => {
    setup();
    // One name, once: the field is "Servings" and the buttons say what they do.
    expect(screen.getByRole("spinbutton", { name: "Servings" })).toBe(input());
    expect(screen.getAllByLabelText("Servings")).toHaveLength(1);
    const status = document.querySelector(".servings-status")!;
    expect(status.getAttribute("aria-live")).toBe("polite");
    fireEvent.click(more());
    expect(status.textContent).toBe("Showing quantities for 7 servings. The recipe is written for 6.");
  });

  it("says so instead of rounding when a size cannot be worked out exactly", () => {
    const huge = { ...lasagna, servings: 1, ingredients: [{ id: "x", name: "x", qty: { n: Number.MAX_SAFE_INTEGER, d: 1 }, unit: "" }] };
    render(<ServingsScaler snapshot={huge} recipeId="r" headId="h" saveAction={async () => ({})} />);
    fireEvent.change(input(), { target: { value: "1000" } });
    expect(screen.getByRole("alert").textContent).toBe("That size is too large to work out exactly.");
    expect(amountOf("x")).toBe(String(Number.MAX_SAFE_INTEGER));
    expect(screen.queryByRole("button", { name: /Save this size/ })).toBeNull();
  });
});

describe("ServingsScaler: saving a size (R2.3)", () => {
  it("offers to save only once the size is different", () => {
    setup(async () => ({}));
    expect(screen.queryByRole("button", { name: /Save this size/ })).toBeNull();
    fireEvent.click(more());
    expect(screen.getByRole("button", { name: "Save this size (7) as a new version" })).toBeTruthy();
  });

  it("sends the recipe, the version it was looking at and the size, and nothing else", async () => {
    const action = vi.fn<SaveServingsAction>(async () => ({}));
    setup(action);
    fireEvent.change(input(), { target: { value: "12" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Save this size/ }));
    });
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const form = action.mock.calls[0]![1];
    expect(Object.fromEntries(form.entries())).toEqual({ recipeId: "r_lasagna", expectedHeadId: "v_lasagna_4", servings: "12" });
  });

  it("shows the reason when saving fails", async () => {
    setup(async () => ({ error: "This recipe has changed since you asked. Please try again on the latest version." }));
    fireEvent.click(more());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Save this size/ }));
    });
    expect((await screen.findByRole("alert")).textContent).toBe("This recipe has changed since you asked. Please try again on the latest version.");
  });

  it("is look-only without a save action", () => {
    setup();
    fireEvent.click(more());
    expect(screen.queryByRole("button", { name: /Save this size/ })).toBeNull();
  });
});

describe("ServingsScaler with who-added-this", () => {
  it("keeps the notes on the rescaled recipe", () => {
    render(<ServingsScaler snapshot={lasagna} recipeId="r" headId="h" blame={{ ing_flour: "Nonna added this on 2 Mar 2019 (version 1)." }} />);
    fireEvent.click(more());
    const flour = document.querySelector('[data-id="ing_flour"]')!;
    expect(amountOf("ing_flour")).toBe("⅜ cup");
    expect(flour.querySelector("summary .qty")?.getAttribute("title")).toBe("exactly 7/18");
    expect(flour.querySelector(".who-note")?.textContent).toBe("Nonna added this on 2 Mar 2019 (version 1).");
  });
});
