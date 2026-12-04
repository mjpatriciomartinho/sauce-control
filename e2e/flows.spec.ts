import { expect, test } from "@playwright/test";
import { openRecipe, start } from "./helpers";

test.describe("view and who added this (R2, R3)", () => {
  test("shows a variant, and who added each thing, by tap or by keyboard", async ({ page }) => {
    await start(page);
    await openRecipe(page, "Lighter lasagna");
    await expect(page.getByText("A variant of")).toBeVisible();

    const flour = page.locator('[data-id="ing_flour"]');
    await flour.locator("summary").click();
    await expect(flour.locator(".who-note")).toHaveText("Nonna added this to Grandma's lasagna on 2 Mar 2019 (version 1 of that recipe).");

    const spinach = page.locator('[data-id="ing_spinach"]');
    await spinach.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(spinach.locator(".who-note")).toHaveText("Maria added this on 1 Oct 2023 (version 1).");
    await page.keyboard.press("Enter");
    await expect(spinach.locator(".who-note")).toBeHidden();
  });

  test("rescales exactly, and saves a new size", async ({ page }) => {
    await start(page);
    await openRecipe(page, "Grandma's lasagna");
    await page.getByRole("button", { name: "More servings" }).click();
    // 1/2 cup for 6 is 7/12 cup (0.583) for 7: no kitchen fraction is within 0.03, so it shows as a decimal.
    await expect(page.locator('[data-id="ing_flour"] .amount')).toHaveText(/^0\.58/);
    await expect(page.locator('[data-id="ing_flour"] .qty')).toHaveAttribute("title", "exactly 7/12");
    await page.getByRole("spinbutton", { name: "Servings" }).fill("12");
    await expect(page.locator('[data-id="ing_beef"] .amount')).toHaveText("1000 g");
    await page.getByRole("button", { name: "Save this size (12) as a new version" }).click();
    await expect(page.getByText("As written, for 12 servings.")).toBeVisible();
    await expect(page.getByText("Change servings from 6 to 12. All quantities are rescaled to match.")).toBeVisible();
  });

  test("opens an older version, read-only", async ({ page }) => {
    await start(page);
    await openRecipe(page, "Grandma's lasagna");
    await page.getByRole("link", { name: "Look at version 3" }).click();
    await expect(page.getByText("You are looking at version 3 of 4")).toBeVisible();
    await expect(page.locator('[data-id="step_bechamel"]')).toHaveClass("is-changed");
    await expect(page.getByRole("spinbutton")).toHaveCount(0);
  });
});

test.describe("make a variant with the assistant (R4)", () => {
  test("asks, reviews, leaves one change out, and saves under a name", async ({ page }) => {
    await start(page);
    await openRecipe(page, "Grandma's lasagna");
    await page.getByRole("link", { name: "Make a variant with the AI" }).click();
    await expect(page.getByText("Demo assistant.")).toBeVisible();
    await page.getByRole("button", { name: "make it healthier" }).click();
    await page.getByRole("button", { name: "Suggest changes" }).click();
    await expect(page.getByRole("status")).toContainText("The assistant is working on it.");

    await expect(page.getByRole("heading", { name: "Suggested changes" })).toBeFocused();
    const boxes = page.getByRole("checkbox");
    await expect(boxes).toHaveCount(4);
    await expect(page.getByRole("complementary", { name: "Note from the assistant" })).toContainText("Demo assistant:");
    const after = page.getByRole("region", { name: "With these changes" });
    await expect(after.locator('[data-id="ing_butter"]')).toHaveCount(0);

    await page.getByRole("checkbox", { name: "Swap butter for 3 tbsp olive oil" }).uncheck();
    await expect(page.getByText("3 of 4 changes kept.")).toBeVisible();
    await expect(after.locator('[data-id="ing_butter"]')).toHaveCount(1);

    await page.getByLabel("Name for the new variant").fill("Light but buttery");
    await page.getByRole("button", { name: "Save as a new variant" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Light but buttery");
    await expect(page.locator('[data-id="ing_butter"]')).toHaveCount(1);
    await expect(page.getByText("Made from")).toBeVisible();
    await expect(page.getByText('Rename the recipe from "Grandma\'s lasagna" to "Light but buttery"')).toBeVisible();
  });

  test("can be cancelled while the assistant works, keeping the request", async ({ page }) => {
    await page.route("**/api/variants/propose", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      await route.continue().catch(() => undefined);
    });
    await start(page);
    await openRecipe(page, "Grandma's lasagna");
    await page.getByRole("link", { name: "Make a variant with the AI" }).click();
    await page.getByLabel("What should change?").fill("make it vegan");
    await page.getByRole("button", { name: "Suggest changes" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Suggest changes" })).toBeVisible();
    await expect(page.getByLabel("What should change?")).toHaveValue("make it vegan");
    // Next.js has its own role="alert" route announcer, so look only at the page's content.
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  });

  test("explains a request the assistant cannot do", async ({ page }) => {
    await start(page);
    await openRecipe(page, "Grandma's lasagna");
    await page.getByRole("link", { name: "Make a variant with the AI" }).click();
    await page.getByLabel("What should change?").fill("write me a poem");
    await page.getByRole("button", { name: "Suggest changes" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("This is the demo assistant");
    await expect(page.getByLabel("What should change?")).toHaveValue("write me a poem");
  });
});

test.describe("update from parent, with one clash (R5)", () => {
  test("takes in what came by itself, asks about the flour, and saves", async ({ page }) => {
    await start(page);
    await expect(page.locator(".badge.is-update")).toHaveCount(3);
    await openRecipe(page, "Lighter lasagna");
    await expect(page.locator(".update-banner")).toContainText("2 changes come in by themselves, and 1 clash needs your choice");
    await page.getByRole("link", { name: "See the update" }).click();

    await expect(page.getByRole("heading", { name: "Comes in by itself" })).toBeVisible();
    await expect(page.getByText("Change salt from 1 tsp to 2 tsp")).toBeVisible();
    const save = page.getByRole("button", { name: "Save the update" });
    await expect(save).toBeDisabled();
    await page.getByText("Take Grandma's lasagna's").click();
    await expect(save).toBeEnabled();
    await save.click();

    await expect(page.getByText("Updated from Grandma's lasagna.")).toBeVisible();
    await expect(page.locator(".update-banner")).toHaveCount(0);
    await expect(page.locator('[data-id="ing_flour"] .amount')).toHaveText("½ cup");
    await expect(page.locator('[data-id="ing_salt"] .amount')).toHaveText("2 tsp");
    await expect(page.locator('[data-id="ing_oil"]')).toHaveCount(1);
  });

  test("can be done with the keyboard alone", async ({ page }, info) => {
    test.skip(info.project.name === "phone", "keyboard pass runs on desktop");
    await start(page);
    await page.goto("/recipes/r_kids/update");
    const keepMine = page.getByRole("radio", { name: /Keep mine/ });
    await keepMine.focus();
    await page.keyboard.press("Space");
    await expect(keepMine).toBeChecked();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Save the update" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Updated from Grandma's lasagna.")).toBeVisible();
    await expect(page.locator('[data-id="ing_salt"] .amount')).toHaveText("½ tsp");
  });

  test("goes straight through when nothing clashes", async ({ page }) => {
    await start(page);
    await page.goto("/recipes/r_vegan/update");
    await expect(page.getByRole("heading", { name: "No clashes" })).toBeVisible();
    await page.getByRole("button", { name: "Save the update" }).click();
    await expect(page.getByText("Updated from Grandma's lasagna.")).toBeVisible();
  });
});

test.describe("compare: what changed between two versions", () => {
  test("a variant against its parent, from the recipe page", async ({ page }) => {
    await start(page);
    await openRecipe(page, "Lighter lasagna");
    await page.getByRole("link", { name: "Compare with Grandma's lasagna" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("What changed");
    await expect(page.locator(".lead")).toHaveText("From Grandma's lasagna, version 4 (latest) to Lighter lasagna, version 1 (latest).");
    await expect(page.locator('[data-id="ing_spinach"]')).toHaveClass("is-added");
    await expect(page.locator('[data-id="ing_butter"]')).toHaveClass("is-removed");
    const flour = page.locator('[data-id="ing_flour"]');
    await expect(flour).toHaveClass("is-changed");
    await expect(flour.locator("del")).toContainText("½ cup");
    await expect(flour.locator("ins")).toContainText("¼ cup");
    await expect(page.getByTestId("compare-counts")).toHaveText("2 added, 2 taken out, 4 changed.");
  });

  test("a version against the one before, from the history", async ({ page }) => {
    await start(page);
    await openRecipe(page, "Grandma's lasagna");
    await page.getByRole("link", { name: "Compare version 3 with the version before" }).click();
    await expect(page.locator(".lead")).toHaveText("From Grandma's lasagna, version 2 to Grandma's lasagna, version 3.");
    const moved = page.locator('[data-id="step_bechamel"]');
    await expect(moved).toHaveClass("is-moved");
    await expect(moved).toContainText("(moved from step 3)");
    await expect(page.locator('[data-id="ing_tomato"] ins')).toHaveText(/San Marzano, if you can/);
    // Two versions apart, a step was added above it: it moved past the sauce step but is still step 2.
    await page.goto("/recipes/r_lasagna/compare?from=v_lasagna_1&to=v_lasagna_3");
    await expect(page.locator('[data-id="step_bechamel"]')).toContainText("(moved)");
    await expect(page.locator('[data-id="step_bechamel"]')).not.toContainText("moved from");
  });

  test("any two versions of the family, picked from the lists", async ({ page }) => {
    await start(page);
    await page.goto("/recipes/r_vegan/compare");
    await page.getByLabel("From").selectOption({ label: "Lasagna for the kids, version 1 (latest)" });
    await page.getByLabel("To").selectOption({ label: "Vegan lasagna, version 1 (latest)" });
    await page.getByRole("button", { name: "Compare" }).click();
    await expect(page.locator(".lead")).toHaveText("From Lasagna for the kids, version 1 (latest) to Vegan lasagna, version 1 (latest).");
    await expect(page.locator('[data-id="ing_carrot"]')).toHaveClass("is-removed");
    await expect(page.locator('[data-id="ing_lentils"]')).toHaveClass("is-added");
    await page.getByRole("link", { name: "Swap" }).click();
    await expect(page.locator(".lead")).toHaveText("From Vegan lasagna, version 1 (latest) to Lasagna for the kids, version 1 (latest).");
    await expect(page.locator('[data-id="ing_carrot"]')).toHaveClass("is-added");
  });
});

test.describe("family tree and starting again (R6, store R3.3)", () => {
  test("shows the family from any member and opens a recipe", async ({ page }) => {
    await start(page);
    await openRecipe(page, "Lasagna for the kids");
    await page.getByRole("link", { name: "Family tree" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Family tree of Grandma's lasagna");
    await expect(page.locator(".tree-node")).toHaveCount(4);
    await expect(page.getByRole("link", { name: "Lasagna for the kids", exact: true })).toHaveAttribute("aria-current", "true");
    await page.getByRole("link", { name: "Vegan lasagna" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Vegan lasagna");
  });

  test("resets the demo only after the box is ticked", async ({ page }) => {
    await start(page);
    await page.goto("/recipes/r_vegan/update");
    await page.getByRole("button", { name: "Save the update" }).click();
    await page.getByRole("link", { name: "How this works" }).click();
    await page.getByRole("checkbox", { name: "Yes, throw away my changes" }).check();
    await page.getByRole("button", { name: "Reset the demo" }).click();
    await expect(page.getByText("The demo was reset.")).toBeVisible();
    await expect(page.locator(".badge.is-update")).toHaveCount(3);
  });

  test("lets the visitor switch family member", async ({ page }) => {
    await start(page);
    await page.getByRole("button", { name: "Switch" }).click();
    await page.getByRole("button", { name: "Zia Rosa" }).click();
    await expect(page.getByText("Cooking as")).toContainText("Zia Rosa");
  });
});
