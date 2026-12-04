import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** WCAG 2.x contrast ratio between two #rrggbb colours. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const css = readFileSync("src/app/globals.css", "utf8");
const token = (name: string): string => {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(css);
  if (!m) throw new Error(`token --${name} not found as #rrggbb`);
  return m[1]!;
};

describe("theme contrast (web-ui R7.2: WCAG AA, 4.5 to 1 for text)", () => {
  const pairs: [string, string, string][] = [
    ["ink", "paper", "body text"],
    ["ink", "card", "text on a card"],
    ["ink-soft", "paper", "quiet text"],
    ["ink-soft", "card", "quiet text on a card"],
    ["tomato-dark", "paper", "links"],
    ["tomato-dark", "card", "links on a card"],
    ["tomato", "card", "heading accents"],
    ["on-tomato", "tomato", "button text"],
    ["on-tomato", "tomato-dark", "button text on hover"],
    ["added-ink", "added-bg", "added items"],
    ["changed-ink", "changed-bg", "changed items"],
    ["removed-ink", "removed-bg", "removed items"],
    ["moved-ink", "moved-bg", "moved steps"],
    ["ink", "added-bg", "body text on an added item"],
    ["ink", "changed-bg", "body text on a changed item"],
    ["ink", "removed-bg", "body text on a removed item"],
    ["tomato-dark", "paper", "step numbers"],
  ];
  it.each(pairs)("%s on %s (%s) is at least 4.5 to 1", (fg, bg) => {
    expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it("body text is comfortably above the minimum", () => {
    expect(contrast(token("ink"), token("paper"))).toBeGreaterThanOrEqual(10);
  });

  it("the keyboard focus ring can be seen against the page and the cards", () => {
    expect(contrast(token("focus"), token("paper"))).toBeGreaterThanOrEqual(3);
    expect(contrast(token("focus"), token("card"))).toBeGreaterThanOrEqual(3);
  });

  it("the three kinds of change are told apart without colour: each has its own marker rule", () => {
    for (const cls of ["is-added", "is-changed", "is-removed"]) expect(css).toContain(`.${cls}`);
    expect(css).toMatch(/\.is-removed[^}]*line-through/);
  });
});
