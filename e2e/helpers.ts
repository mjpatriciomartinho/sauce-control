import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** A first visit: pick a family member and read past the "How this works" panel. */
export async function start(page: Page, member = "Maria"): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Who is cooking?" })).toBeVisible();
  await page.getByRole("button", { name: member, exact: true }).click();
  await expect(page.getByRole("heading", { name: "How this works" })).toBeVisible();
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByRole("heading", { name: "Family recipes" })).toBeVisible();
}

export async function openRecipe(page: Page, name: string): Promise<void> {
  await page.getByRole("link", { name: new RegExp(`^${name}`) }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
}

/** No serious or critical accessibility problems (web-ui done criteria). The full list is printed when there are. */
export async function expectAccessible(page: Page, what: string): Promise<void> {
  // Check the page once it has settled: after a redirect React may still be swapping content in.
  await page.waitForLoadState("networkidle");
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const report = serious.map((v) => `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.map((n) => n.target.join(" ")).join("\n  ")}`).join("\n");
  expect(serious, `${what}\n${report}`).toEqual([]);
}

/** Nothing sticks out sideways: the page never needs scrolling left and right (web-ui R7.1). */
export async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  await page.waitForLoadState("networkidle");
  const { scroll, client, culprits } = await page.evaluate(() => {
    const root = document.scrollingElement!;
    const width = root.clientWidth;
    const culprits = [...document.querySelectorAll("body *")]
      .filter((el) => el.getBoundingClientRect().right > width + 1)
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${(el as HTMLElement).className}`);
    return { scroll: root.scrollWidth, client: width, culprits };
  });
  expect(scroll, `${what} is wider than the screen: ${culprits.join(", ")}`).toBeLessThanOrEqual(client);
}
