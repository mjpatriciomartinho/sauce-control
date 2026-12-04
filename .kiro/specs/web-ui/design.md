# Web UI: design

## Routes

| Route | Purpose |
|---|---|
| `/` | Recipe list, grouped by family of recipes. Identity picker on first visit. |
| `/recipes/[id]` | Recipe page with versions, blame and servings control. |
| `/recipes/[id]/variant` | Make a variant: prompt, preview, save. |
| `/recipes/[id]/update` | Update from parent: auto changes, clashes, save. |
| `/recipes/[id]/tree` | Family tree. `[id]` may be any recipe in the family. |

## Request flow

- `src/middleware.ts` runs before every page (Next.js 15.5: Amplify Hosting supports Next.js only up to 15). It imports only `services/sandbox-cookie.ts`, which has no heavy dependencies, because middleware runs in a restricted runtime; a test checks its imports. It gives a first-time visitor a sandbox id, renews the cookie on every visit, and passes the id on to the page in the request's `Cookie` header, so even the very first render knows it. It does not touch the store.
- `openSession()` (in `src/app/server/session.ts`, server-only) reads the sandbox and the family member from the cookies and copies the demo into the sandbox if it is not there yet. `requireMember()` sends a visitor who has not picked anyone back to the picker.
- `src/app/server/container.ts` makes the stores once. They are in memory for now, kept on `globalThis` so a development reload does not wipe them. The DynamoDB stores plug in there.
- The picker and "Switch" are server actions on plain forms, so they work without JavaScript. The member name is checked against the list. Next.js checks the `Origin` of every server action, so another site cannot set it.

## Rendering approach

- Server components load data through the store and call engine functions (`blame`, `mergeBase`, `merge`) on the server. The client receives plain data, so the engine's logic is not duplicated or bundled twice.
- Client components handle: servings stepper, blame popover, prompt form, proposal checklist, clash chooser.
- Mutations are Next.js route handlers or server actions that call `ai`, `engine` and `store`. The client never builds a snapshot to save.

## Key components

| Component | Notes |
|---|---|
| `RecipeView` | Renders a snapshot. Takes an optional `highlights` map (id -> added/changed/removed) and an optional `scale`. |
| `Qty` | Calls `formatQty`. Adds an accessible full value (`aria-label` with the exact fraction) and a tooltip. |
| `WhoAdded` (inside `RecipeView`) | The browser's own `<details>`/`<summary>`: opens on tap, click, Enter or Space, with no JavaScript, and screen readers announce it as expandable. Opens inline under the row, which also works on a phone. The sentence comes from `blameNotes` on the server and names the ancestor recipe when the item came from one. |
| `ChangeList` | Lines from `describe(op)`, each with a checkbox. |
| `SideBySide` | Original and proposed `RecipeView`, highlights on changed items. Stacks vertically on phones. |
| `ClashCard` | Two radio-style buttons, "Keep mine" and "Take parent's". Shows both values. |
| `FamilyTree` | SVG tree built from `familyTree`. Nodes are links. Falls back to a nested list on small screens. |
| `IdentityPicker` | Avatar buttons. Stores the choice in a cookie. |

## Highlights without colour alone

Added: `+` marker and green tint. Changed: `~` marker and amber tint. Removed: strike-through and `-` marker. Each marker has a text label for screen readers ("added", "changed", "removed").

## Servings control

`ServingsScaler` is a client component. It keeps the chosen size in state and calls the engine's own `scale` on the exact snapshot the server passed in, so quantities change instantly and stay exact. Only the display is rounded. The −/+ buttons and a number field are named for screen readers, and a polite live region says what size is shown. "Save this size" appears once the size differs and posts the recipe id, the head the page was showing, and the size to a server action (`saveServingsAction`, passed in as a prop so the component can be tested with a fake). The action calls `saveServings`, which saves one `set_servings` version if the head has not moved (else `stale_version`) and then redirects back to the recipe page. The component is keyed on the head id, so it starts fresh after a save.

Browser code imports only the engine's arithmetic (`engine/rational`, `engine/scale/scale`, `engine/model/limits`), never the engine index, which would bring zod. `tests/ui/client-imports.test.ts` follows the imports of every `"use client"` file and fails on zod, `server-only`, `next/headers`, the AWS SDK or Node built-ins.

## History

`src/app/services/history-view.ts` works it out on the server. `loadFamilyHistory` loads the recipe and every recipe it descends from (and falls back to the whole sandbox if a version points elsewhere), and numbers each version within its own recipe. `versionSummaries` lists a recipe's versions newest first, each with where it came from (first version, made from another recipe's version, updated from the parent, or a plain edit) and its recorded edits in plain English. `highlightsFor` marks what a version added or changed from the recorded edits, because only they say which of two neighbouring steps was moved, and falls back to comparing the recipes when nothing was recorded. Older versions open read-only at `/recipes/[id]/versions/[versionId]`. The newest one redirects to the recipe page.

New ids are ULIDs (`ulid()` in `services/ids.ts`): 26 characters that sort by time and fit the engine's id rule.

## Make a variant

`/recipes/[id]/variant` shows `VariantMaker` (a client component), which goes through three stages: ask, wait, review.

- **Ask:** a text box (1 to 500 characters, with a counter) and example chips that fill it in.
- **Wait:** the request goes to `POST /api/variants/propose`. A status line says the assistant is working, and Cancel aborts the request. Cancelling shows no error and keeps the request. The server may still finish the proposal, which then expires unused after an hour.
- **Review:** one checkbox per change, with the engine's description. The assistant's note is shown as text, labelled "Note from the assistant". Two recipes sit side by side, "Now" and "With these changes", with a dashed seam between them. Removed and changed items are marked on the left, added and changed on the right. Unticking a change asks `POST /api/variants/preview` for the recipe with only the kept changes. If a kept change needs one that was left out, the server says which, and Save stays disabled until it is fixed. Focus moves to the "Suggested changes" heading when the proposal arrives.
- **Save:** a name, pre-filled from the assistant's new title or from the request, then `POST /api/variants/approve`. The name also becomes the recipe's title, recorded as a rename in the history. Then the new variant opens.

The browser sends only ids, the numbers of the kept changes and the name. It never receives or sends edits.

The three endpoints share `handleJson` (`src/app/server/api.ts`). It refuses a request whose `Origin` is another site (403), anything that is not JSON (400, so a plain form from another site cannot reach them), and bodies over 16 KB. Extra fields are refused too. Errors carry only a code and a plain message, every response has an `X-Request-Id`, and nothing is cached.

The model comes from the container. `AI_PROVIDER=bedrock` uses Bedrock (`BEDROCK_MODEL_ID`, default Amazon Ergo). Anything else uses `DemoModelClient`, a rule-based stand-in that knows a few requests (healthier, vegan, for kids, gluten-free, spicier, salt, servings), answers through the same tool, and is validated like a real model. The page says when the demo assistant is answering. When the day's AI budget is used up, the page says so instead of showing the form.

## Update from parent

`loadUpdate` (in `services/update-service.ts`) works out what updating a variant would do: the common ancestor, the merge, how many parent versions are waiting, what comes in by itself in plain English (the edits from the variant to the provisional result, which keeps the variant's side wherever there is a clash), and the clashes.

- The recipe list marks variants with "Update available". The variant's page shows a banner: how many newer versions the parent has, how many changes come in by themselves, how many clashes need a choice, and a link to the update page.
- `/recipes/[id]/update` lists "Comes in by itself", then one card per clash. Each card shows the clash's description and two choices, "Keep mine" and "Take {parent}'s", each with its value. A step-order clash shows both orders as lists. The choices are radio buttons styled as two buttons, so each clash has exactly one answer, and the chosen one gets a ✓ as well as a border. Save stays off until every clash has an answer. Without JavaScript the choices are `required`, so the browser insists instead. With no clashes, the page still shows the summary and waits for Save.
- Saving posts the two versions the page was shown and a `clash:<id>` choice per clash to `saveUpdateAction`. `saveUpdate` refuses if either recipe has moved on since (`stale_version`), so a choice is never applied to a different merge. Then it runs `finishUpdate` (merge again, check every clash has exactly one choice) and saves with a compare-and-set on the variant's head. Afterwards the recipe page says it was updated, and the banner is gone.

## Family tree

`/recipes/[id]/tree` shows the whole family of any recipe, from its original down, as nested lists: screen readers announce each level, and a dashed seam joins each generation to the one above. `loadFamilyTree` builds it from the version history with the engine's `familyTree`, so it cannot disagree with blame or updates. Variants are listed oldest first. Each recipe is a link and shows who started it, when, how many versions it has, and which version of its parent it was made from. Variants with an update waiting get "Update available". The recipe the visitor came from is marked "this recipe" (`aria-current`). An SVG drawing stays optional (task 13).

## How this works, and starting again

The first time a visitor reaches the recipe list after picking a family member, a "How this works" panel explains versions, variants, update from parent and who added this, in kitchen words. It links to a variant with an update waiting. "Got it" sets a cookie (`sauce_intro=seen`, 30 days) and the panel goes. The header always links to `/how-it-works`, which shows the same text and the "Reset the demo" form (store-and-deploy R3.3). The reset needs a "Yes, throw away my changes" tick, which the browser requires and the server checks again. It clears only this visitor's sandbox and copies the demo back.

All cookies are read through `readSingleCookie`: a cookie that appears twice counts as missing, so one cannot override another.

## State and errors

- Data fetching in server components. Mutations return typed results. Error messages come from a single `messages.ts` map keyed by error code, so wording stays consistent.
- Optimistic UI is not used. Saves are quick and correctness matters more.

## Look and feel

Warm, paper-recipe-card style: serif headings, off-white background, handwritten accent for the family member names. A small Frankenstein touch: stitched-seam borders between the original and the variant, and a bolt in the logo. Keep contrast AA.

## Testing

- Component tests (Vitest and Testing Library, in jsdom) for every component, with the network and the router faked.
- End-to-end tests (Playwright, `pnpm e2e`, in `e2e/`) against a production build with the demo assistant. Every test gets a fresh browser context, so a fresh sandbox, and runs twice: on a 1280 px desktop and on a 360 px phone with touch.
  - Flows: view and who added this (by tap and by keyboard), servings and save a size, an older version, make a variant (ask, untick, name, save), cancel while waiting, a refused request, update with one clash, a keyboard-only update, an update with no clash, the family tree, reset, switching member.
  - Quality on every page and state: axe-core with the WCAG 2.2 AA rules (no serious or critical findings), nothing wider than the screen, tap targets of at least 24 by 24, a visible focus ring at every Tab stop, a working skip link, and ingredient amounts and step texts that line up when a long line wraps.
- Checks wait for the page to settle (`networkidle`) after a redirect, before measuring.
- Next.js adds its own `role="alert"` route announcer, so tests look for the app's alerts inside `main`.
- Phone-size screenshots were reviewed by eye too. That found what the automated checks did not: shrinking marker columns, which are now a test, and doubled spacing.

## Risks

| Risk | Mitigation |
|---|---|
| Visitor does not understand the idea in 60 seconds | First-visit panel and a seeded "update available" variant so the best feature is one click away. |
| Large engine bundle on the client | Engine runs on the server for blame and merge. Client only needs `formatQty` and `scale`. |
| Tree view too complex | Start with a nested list. Add the SVG later if time allows. |
