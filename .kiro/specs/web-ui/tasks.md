# Web UI: tasks

- [x] 1. Next.js app shell, layout, theme, `messages.ts`. Depends on engine task 1.
- [x] 2. Identity picker and session cookie. (R1)
- [x] 3. `Qty` and `RecipeView` with highlights. (R2.1, R7.2)
  - [x] 3.1 Component tests.
- [x] 4. Recipe list page and recipe page with versions list and old-version view. (R1.1, R2.4, R2.5)
- [x] 5. Servings control and "save this size". (R2.2, R2.3)
- [x] 6. Blame popover. (R3)
- [x] 7. Variant flow: prompt form, progress and cancel, change list with checkboxes, side by side, save with name. Uses `FakeClient` until `ai-variant-generation` task 13. (R4)
- [x] 8. Update-from-parent flow: banner, auto changes, clash cards, save. (R5)
- [x] 9. Family tree, starting as a nested list. (R6)
- [x] 10. First-visit "How this works" panel. (R7.5)
- [x] 11. Responsive pass at 360 px and keyboard pass. (R7.1, R7.2)
- [x] 12. Playwright flows and axe checks. (R7.6)
- [x] 14. Compare ("what changed" between any two versions of a family, drawn on the recipe): `/recipes/[id]/compare`, from the recipe page, every version in History, and two pickers. Words that changed inside a step or name are marked one by one; the older version is rescaled first; moves come from the saved edits when there are any. `src/app/services/compare-view.ts`, unit, property and Playwright tests.
- [ ] 13. SVG tree, Frankenstein styling (stitched borders, bolt logo). Optional polish.

Done when: the four Playwright flows pass, axe reports no serious violations, and a first-time visitor can reach "update with one clash" in under 60 seconds from the home page.
