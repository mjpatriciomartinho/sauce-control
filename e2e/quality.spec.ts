import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, expectNoSidewaysScroll, start } from "./helpers";

/** Every kind of page, in the states a visitor sees. */
const PAGES: { name: string; open: (page: Page) => Promise<void> }[] = [
  { name: "recipe list", open: async (p) => void (await p.goto("/")) },
  { name: "recipe", open: async (p) => void (await p.goto("/recipes/r_healthy")) },
  { name: "recipe with who-added-this open", open: async (p) => { await p.goto("/recipes/r_lasagna"); await p.locator('[data-id="ing_flour"] summary').click(); } },
  { name: "older version", open: async (p) => void (await p.goto("/recipes/r_lasagna/versions/v_lasagna_2")) },
  { name: "make a variant", open: async (p) => void (await p.goto("/recipes/r_lasagna/variant")) },
  {
    name: "variant review",
    open: async (p) => {
      await p.goto("/recipes/r_lasagna/variant");
      await p.getByRole("button", { name: "make it vegan" }).click();
      await p.getByRole("button", { name: "Suggest changes" }).click();
      await expect(p.getByRole("heading", { name: "Suggested changes" })).toBeVisible();
    },
  },
  { name: "update with a clash", open: async (p) => { await p.goto("/recipes/r_healthy/update"); await p.getByText("Keep mine").click(); } },
  { name: "compare a variant with its parent", open: async (p) => void (await p.goto("/recipes/r_healthy/compare")) },
  { name: "compare with a moved and an edited step", open: async (p) => void (await p.goto("/recipes/r_lasagna/compare?from=v_lasagna_1&to=v_lasagna_3")) },
  { name: "family tree", open: async (p) => void (await p.goto("/recipes/r_kids/tree")) },
  { name: "how this works", open: async (p) => void (await p.goto("/how-it-works")) },
  { name: "not found", open: async (p) => void (await p.goto("/recipes/nope")) },
];

test("the family member picker is accessible and fits", async ({ page }) => {
  await page.goto("/");
  await expectAccessible(page, "picker");
  await expectNoSidewaysScroll(page, "picker");
});

for (const { name, open } of PAGES) {
  test(`${name}: accessible and fits the screen`, async ({ page }) => {
    await start(page);
    await open(page);
    await expectAccessible(page, name);
    await expectNoSidewaysScroll(page, name);
  });
}

test("the first-visit panel is accessible and fits", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Maria", exact: true }).click();
  await expect(page.getByRole("heading", { name: "How this works" })).toBeVisible();
  await expectAccessible(page, "first visit");
  await expectNoSidewaysScroll(page, "first visit");
});

test("buttons and links are big enough to tap (WCAG 2.2: at least 24 by 24)", async ({ page }) => {
  await start(page);
  for (const path of ["/recipes/r_lasagna", "/recipes/r_healthy/update", "/recipes/r_lasagna/variant"]) {
    await page.goto(path);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll("main button, main summary, main .button, main .chip, main .choice")]
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => ({ el: `${el.tagName.toLowerCase()}: ${(el.textContent ?? "").trim().slice(0, 30)}`, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width < 24 || box.height < 24)
        .map(({ el, box }) => `${el} (${Math.round(box.width)}x${Math.round(box.height)})`),
    );
    expect(small, path).toEqual([]);
  }
});

test("the skip link jumps to the content, and focus is always visible", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "keyboard checks run on desktop");
  await start(page);
  await page.goto("/recipes/r_lasagna");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to the recipe" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);

  // Walk the page with Tab: every stop must show a focus ring.
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    const style = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const target = el.tagName === "INPUT" && (el as HTMLInputElement).type === "radio" ? el.closest("label")! : el;
      const t = getComputedStyle(target);
      return { what: `${el.tagName} ${(el.textContent ?? "").trim().slice(0, 20)}`, outline: t.outlineStyle !== "none" && parseFloat(t.outlineWidth) > 0, own: s.outlineStyle };
    });
    if (style) expect(style.outline, `no visible focus on ${style.what}`).toBe(true);
  }
});

test("ingredient amounts and step texts line up, even when a long line wraps", async ({ page }) => {
  await start(page);
  await page.goto("/recipes/r_healthy");
  const lefts = await page.locator(".ingredients .amount").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  expect(new Set(lefts).size, `amounts start at ${[...new Set(lefts)].join(", ")}`).toBe(1);
  const names = await page.locator(".ingredients .row-text").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  expect(new Set(names).size).toBe(1);
  const steps = await page.locator(".steps .row-text").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  expect(new Set(steps).size, `steps start at ${[...new Set(steps)].join(", ")}`).toBe(1);
});
