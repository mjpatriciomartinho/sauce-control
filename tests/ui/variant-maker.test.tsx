// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { suggestName, VariantMaker } from "../../src/app/components/VariantMaker";
import { applyOps } from "../../src/engine";
import { lasagna } from "../engine/fixtures";
import { render, screen } from "./dom";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const ops = [
  { type: "swap_ingredient" as const, removeId: "ing_butter", add: { id: "n1", name: "olive oil", qty: { n: 3, d: 1 }, unit: "tbsp" } },
  { type: "set_quantity" as const, id: "ing_cheese", qty: { n: 150, d: 1 } },
];
const after = (() => {
  const r = applyOps(lasagna, ops);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
})();
const proposal = {
  proposalId: "p1",
  recipeId: "r_lasagna",
  baseVersionId: "v4",
  items: [
    { index: 0, description: "Swap butter for 3 tbsp olive oil" },
    { index: 1, description: "Change mozzarella from 250 g to 150 g" },
  ],
  note: "Olive oil instead of butter. <b>bold?</b>",
  snapshot: after,
  highlights: { before: { ing_butter: "removed", ing_cheese: "changed" }, after: { n1: "added", ing_cheese: "changed" } },
  expiresAt: "2030-01-01T00:00:00Z",
};
const onlyCheese = (() => {
  const r = applyOps(lasagna, [ops[1]!]);
  if (!r.ok) throw new Error(r.error.message);
  return { proposalId: "p1", items: [{ index: 1, description: "Change mozzarella from 250 g to 150 g" }], snapshot: r.value, highlights: { before: { ing_cheese: "changed" }, after: { ing_cheese: "changed" } } };
})();

type Call = { url: string; body: unknown; signal: AbortSignal | undefined };
let calls: Call[] = [];
let replies: Array<(call: Call) => Promise<Response>> = [];
const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  calls = [];
  replies = [];
  push.mockReset();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const call = { url, body: JSON.parse(String(init.body)), signal: init.signal ?? undefined };
    calls.push(call);
    const reply = replies.shift();
    if (!reply) throw new Error(`unexpected request to ${url}`);
    return reply(call);
  });
});
afterEach(() => vi.unstubAllGlobals());

const setup = () => render(<VariantMaker recipeId="r_lasagna" versionId="v4" original={lasagna} examples={["make it healthier", "make it vegan"]} />);
const prompt = () => screen.getByLabelText("What should change?") as HTMLTextAreaElement;
const submit = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Suggest changes" }));
  });
};
const review = async () => {
  replies.push(json(200, proposal));
  setup();
  fireEvent.change(prompt(), { target: { value: "make it healthier" } });
  await submit();
  await screen.findByRole("heading", { name: "Suggested changes" });
};

describe("VariantMaker: asking (R4.1)", () => {
  it("asks what should change, with example chips that fill the box", () => {
    setup();
    expect(prompt().value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "make it vegan" }));
    expect(prompt().value).toBe("make it vegan");
    expect(screen.getByRole("group", { name: "Examples" })).toBeTruthy();
    expect(screen.getByText("13 of 500 characters")).toBeTruthy();
  });

  it("does not send an empty request", async () => {
    setup();
    await submit();
    expect(calls).toEqual([]);
    expect(screen.getByRole("alert").textContent).toBe("Describe the change in 1 to 500 characters.");
  });

  it("sends the recipe, the version and the request, and nothing else", async () => {
    await review();
    expect(calls[0]).toMatchObject({ url: "/api/variants/propose", body: { recipeId: "r_lasagna", versionId: "v4", prompt: "make it healthier" } });
  });
});

describe("VariantMaker: waiting (R4.2)", () => {
  it("shows that the assistant is working, and can be cancelled without an error", async () => {
    replies.push((call) => new Promise((_resolve, reject) => call.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))));
    setup();
    fireEvent.change(prompt(), { target: { value: "make it healthier" } });
    await submit();
    expect(screen.getByRole("status").textContent).toContain("The assistant is working on it.");
    expect(prompt().disabled).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Suggest changes" })).toBeTruthy());
    expect(calls[0]!.signal?.aborted).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(prompt().value).toBe("make it healthier");
  });
});

describe("VariantMaker: when the assistant cannot help (R4.6)", () => {
  it("says why in plain words and keeps the request for editing", async () => {
    replies.push(json(422, { error: { code: "model_refused", message: "The assistant can't do that: That is not about this recipe.", reason: "That is not about this recipe." } }));
    setup();
    fireEvent.change(prompt(), { target: { value: "write a poem" } });
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe("The assistant can't do that: That is not about this recipe.");
    expect(prompt().value).toBe("write a poem");
  });

  it("says so when the server cannot be reached, or answers with nonsense", async () => {
    replies.push(async () => {
      throw new TypeError("Failed to fetch");
    });
    setup();
    fireEvent.change(prompt(), { target: { value: "vegan" } });
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe("Could not reach the server. Check your connection and try again.");
    replies.push(async () => new Response("<html>oops</html>", { status: 502 }));
    await submit();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Something went wrong on our side. Please try again."));
  });
});

describe("VariantMaker: reviewing (R4.3, R4.4)", () => {
  it("lists each change with a ticked box, and the assistant's note labelled as its own", async () => {
    await review();
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((b) => [b.checked, b.parentElement?.textContent])).toEqual([
      [true, "Swap butter for 3 tbsp olive oil"],
      [true, "Change mozzarella from 250 g to 150 g"],
    ]);
    const note = screen.getByRole("complementary", { name: "Note from the assistant" });
    expect(note.textContent).toBe("Note from the assistant: Olive oil instead of butter. <b>bold?</b>");
    expect(note.querySelector("b")).toBeNull(); // shown as text, never as markup
    expect(screen.getByText("Nothing is saved yet. Untick any change you don't want.")).toBeTruthy();
  });

  it("shows the recipe now and with the changes, marked on each side", async () => {
    await review();
    const now = screen.getByRole("region", { name: "Now" });
    const next = screen.getByRole("region", { name: "With these changes" });
    expect(now.querySelector('[data-id="ing_butter"]')?.className).toBe("is-removed");
    expect(next.querySelector('[data-id="ing_butter"]')).toBeNull();
    expect(next.querySelector('[data-id="n1"]')?.className).toBe("is-added");
    expect(next.querySelector('[data-id="ing_cheese"]')?.className).toBe("is-changed");
    expect(next.querySelector('[data-id="ing_cheese"] .amount')?.textContent).toBe("150 g");
  });

  it("gives each side its own headings, with ids that do not clash", async () => {
    await review();
    const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(screen.getAllByRole("heading", { name: "Ingredients", level: 4 })).toHaveLength(2);
  });

  it("moves focus to the suggestions, so a screen reader hears that they arrived", async () => {
    await review();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Suggested changes" }));
  });

  it("re-checks the recipe when a change is unticked, and shows only the kept ones", async () => {
    await review();
    replies.push(json(200, onlyCheese));
    await act(async () => {
      fireEvent.click(screen.getAllByRole("checkbox")[0]!);
    });
    expect(calls[1]).toMatchObject({ url: "/api/variants/preview", body: { proposalId: "p1", keep: [1] } });
    await waitFor(() => expect(screen.getByText("1 of 2 changes kept.")).toBeTruthy());
    const next = screen.getByRole("region", { name: "With these changes" });
    expect(next.querySelector('[data-id="ing_butter"]')).not.toBeNull();
    expect(next.querySelector('[data-id="n1"]')).toBeNull();
  });

  it("explains when a kept change needs one that was unticked, and will not save until it is fixed", async () => {
    await review();
    replies.push(json(422, { error: { code: "proposal_invalid", message: "Change 2 cannot be saved without the changes you left out. Include them, or ask again." } }));
    await act(async () => {
      fireEvent.click(screen.getAllByRole("checkbox")[0]!);
    });
    expect((await screen.findByRole("alert")).textContent).toContain("Change 2 cannot be saved");
    expect((screen.getByRole("button", { name: "Save as a new variant" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("will not save with nothing ticked", async () => {
    await review();
    replies.push(json(200, onlyCheese));
    await act(async () => {
      fireEvent.click(screen.getAllByRole("checkbox")[0]!);
    });
    await act(async () => {
      fireEvent.click(screen.getAllByRole("checkbox")[1]!);
    });
    expect(screen.getByRole("alert").textContent).toBe("Choose at least one change to save.");
    expect((screen.getByRole("button", { name: "Save as a new variant" }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls).toHaveLength(2); // no preview for an empty choice
  });

  it("goes back to asking, keeping the request", async () => {
    await review();
    fireEvent.click(screen.getByRole("button", { name: "Ask for something else" }));
    expect(prompt().value).toBe("make it healthier");
    expect(calls).toHaveLength(1);
  });
});

describe("VariantMaker: saving (R4.5, R4.7)", () => {
  it("offers a name to start from, and saves only when asked", async () => {
    await review();
    const name = screen.getByLabelText("Name for the new variant") as HTMLInputElement;
    expect(name.value).toBe("Grandma's lasagna (healthier)");
    expect(calls).toHaveLength(1); // nothing saved by asking or looking
  });

  it("sends the proposal, the kept changes and the name, then opens the new variant", async () => {
    await review();
    fireEvent.change(screen.getByLabelText("Name for the new variant"), { target: { value: "Lighter lasagna" } });
    replies.push(json(200, { recipeId: "r_new", versionId: "v_new", createdRecipe: true }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save as a new variant" }));
    });
    expect(calls[1]).toMatchObject({ url: "/api/variants/approve", body: { proposalId: "p1", keep: [0, 1], name: "Lighter lasagna" } });
    expect(Object.keys(calls[1]!.body as object).sort()).toEqual(["keep", "name", "proposalId"]);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/recipes/r_new"));
  });

  it("saves only the changes still ticked (R5.3)", async () => {
    await review();
    replies.push(json(200, onlyCheese));
    await act(async () => {
      fireEvent.click(screen.getAllByRole("checkbox")[0]!);
    });
    await waitFor(() => expect(screen.getByText("1 of 2 changes kept.")).toBeTruthy());
    replies.push(json(200, { recipeId: "r_new", versionId: "v_new", createdRecipe: true }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save as a new variant" }));
    });
    expect(calls[2]).toMatchObject({ url: "/api/variants/approve", body: { keep: [1] } });
  });

  it("shows why saving failed and lets the person try again", async () => {
    await review();
    replies.push(json(409, { error: { code: "stale_version", message: "This recipe has changed since you asked. Please try again on the latest version." } }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save as a new variant" }));
    });
    expect((await screen.findByRole("alert")).textContent).toBe("This recipe has changed since you asked. Please try again on the latest version.");
    expect((screen.getByRole("button", { name: "Save as a new variant" }) as HTMLButtonElement).disabled).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });

  it("will not save without a name", async () => {
    await review();
    fireEvent.change(screen.getByLabelText("Name for the new variant"), { target: { value: "   " } });
    expect((screen.getByRole("button", { name: "Save as a new variant" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("suggestName", () => {
  it("uses the assistant's new title when it gave one", () => {
    expect(suggestName("Grandma's lasagna", "Lighter lasagna", "make it healthier")).toBe("Lighter lasagna");
  });

  it("otherwise names it after the request, short", () => {
    expect(suggestName("Grandma's lasagna", "Grandma's lasagna", "Make it vegan")).toBe("Grandma's lasagna (vegan)");
    expect(suggestName("Soup", "Soup", "  for   the   kids ")).toBe("Soup (for the kids)");
    expect(suggestName("Soup", "Soup", "x".repeat(100))).toBe(`Soup (${"x".repeat(39)}…)`);
    expect(suggestName("t".repeat(199), "t".repeat(199), "vegan").length).toBe(200);
  });
});
