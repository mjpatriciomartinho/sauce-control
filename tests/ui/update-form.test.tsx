// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { UpdateForm, type ClashCard, type SaveUpdateAction } from "../../src/app/components/UpdateForm";
import { render, screen } from "./dom";

const flour: ClashCard = { id: "ing_flour:amount", kind: "field", description: "flour: you use ¼ cup, the parent uses ½ cup.", mine: "¼ cup", theirs: "½ cup" };
const order: ClashCard = {
  id: "steps:order",
  kind: "step_order",
  description: "You and the parent both changed the order of the steps, in different ways.",
  mine: "Bake | Mix | Rest",
  theirs: "Mix | Rest | Bake",
};
const setup = (clashes: ClashCard[], action: SaveUpdateAction = async () => ({})) =>
  render(<UpdateForm recipeId="r_healthy" mineHeadId="v_healthy_1" parentHeadId="v_lasagna_4" parentName="Grandma's lasagna" clashes={clashes} action={action} />);
const save = () => screen.getByRole("button", { name: /Save the update/ }) as HTMLButtonElement;

describe("UpdateForm (R5.3, R5.4)", () => {
  it("shows each clash with both values, and the two choices", () => {
    setup([flour]);
    expect(screen.getByRole("group", { name: "Clash 1 of 1" })).toBeTruthy();
    expect(screen.getByText("flour: you use ¼ cup, the parent uses ½ cup.")).toBeTruthy();
    const mine = screen.getByRole("radio", { name: /Keep mine/ }) as HTMLInputElement;
    const theirs = screen.getByRole("radio", { name: /Take Grandma's lasagna's/ }) as HTMLInputElement;
    expect(mine.closest("label")?.textContent).toBe("Keep mine¼ cup");
    expect(theirs.closest("label")?.textContent).toBe("Take Grandma's lasagna's½ cup");
    expect(mine.required && theirs.required).toBe(true);
    expect(mine.name).toBe("clash:ing_flour:amount");
  });

  it("keeps Save off until every clash has a choice", () => {
    setup([flour, order]);
    expect(save().disabled).toBe(true);
    expect(screen.getByText("0 of 2 clashes have a choice.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("radio", { name: /Keep mine/ })[0]!);
    expect(save().disabled).toBe(true);
    expect(screen.getByText("1 of 2 clashes have a choice.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("radio", { name: /Take Grandma/ })[1]!);
    expect(save().disabled).toBe(false);
    expect(screen.getByText("Every clash has a choice.")).toBeTruthy();
  });

  it("allows one answer per clash, and marks the chosen one in words as well as looks", () => {
    setup([flour]);
    const [mine, theirs] = screen.getAllByRole("radio") as HTMLInputElement[];
    fireEvent.click(mine!);
    fireEvent.click(theirs!);
    expect([mine!.checked, theirs!.checked]).toEqual([false, true]);
    expect(theirs!.closest("label")?.className).toBe("choice is-chosen");
    expect(mine!.closest("label")?.className).toBe("choice");
  });

  it("shows the two step orders as lists", () => {
    setup([order]);
    const lists = document.querySelectorAll(".clash-order");
    expect([...lists].map((l) => [...l.querySelectorAll("li")].map((li) => li.textContent))).toEqual([
      ["Bake", "Mix", "Rest"],
      ["Mix", "Rest", "Bake"],
    ]);
  });

  it("can be saved straight away when nothing clashes", () => {
    setup([]);
    expect(save().disabled).toBe(false);
    expect(screen.queryByText(/clash/)).toBeNull();
  });

  it("sends the two versions it was shown and a choice per clash", async () => {
    const action = vi.fn<SaveUpdateAction>(async () => ({}));
    setup([flour, order], action);
    fireEvent.click(screen.getAllByRole("radio", { name: /Take Grandma/ })[0]!);
    fireEvent.click(screen.getAllByRole("radio", { name: /Keep mine/ })[1]!);
    await act(async () => {
      fireEvent.click(save());
    });
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(Object.fromEntries(action.mock.calls[0]![1].entries())).toEqual({
      recipeId: "r_healthy",
      expectedMineHead: "v_healthy_1",
      expectedParentHead: "v_lasagna_4",
      "clash:ing_flour:amount": "take_parents",
      "clash:steps:order": "keep_mine",
    });
  });

  it("shows why saving failed", async () => {
    setup([flour], async () => ({ error: "The recipes changed while you were choosing. Please look at the update again." }));
    fireEvent.click(screen.getByRole("radio", { name: /Keep mine/ }));
    await act(async () => {
      fireEvent.click(save());
    });
    expect((await screen.findByRole("alert")).textContent).toBe("The recipes changed while you were choosing. Please look at the update again.");
  });
});
