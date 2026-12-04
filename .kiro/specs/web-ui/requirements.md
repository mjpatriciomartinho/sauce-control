# Web UI: requirements

Depends on: `versioning-engine`, `ai-variant-generation`. Scope: Next.js pages and components in `src/app`. Vocabulary follows `product.md`: the UI never shows the words commit, merge, diff or conflict.

## R1. Entry and identity

1. WHEN a visitor opens the site, THE app SHALL show the demo recipes with no sign-in.
2. THE app SHALL ask the visitor to pick a family member (Nonna, Maria, Luca, and so on) and remember the choice in the session. The choice sets the author of new versions.
3. THE app SHALL let the visitor switch family member at any time.

## R2. Recipe page

1. THE page SHALL show title, servings, ingredients with quantities in display format, and numbered steps.
2. WHEN the visitor changes servings, THE page SHALL rescale all quantities for viewing. This does not save anything.
3. THE page SHALL offer "Save this size as a new version" when servings were changed.
4. THE page SHALL show the recipe's variant name, its parent, and a list of saved versions with author and date.
5. THE visitor SHALL be able to open any older version read-only.

## R3. Who added this?

1. WHEN the visitor taps an ingredient or step, THE app SHALL show who added it, when, and in which version and recipe.
2. WHEN the item came from an ancestor recipe, THE message SHALL say so ("Nonna added this in Grandma's lasagna, 2019").
3. THE interaction SHALL work by touch, mouse and keyboard.

## R4. Make a variant

1. THE visitor SHALL start from "Make a variant" on a recipe and type a request, with example chips ("make it healthier", "vegan", "for kids").
2. WHILE the AI works, THE app SHALL show a progress state and a cancel button.
3. WHEN a proposal arrives, THE app SHALL show each change as a plain-English line, with a checkbox per line, plus the assistant's note labelled as such.
4. THE visitor SHALL see the resulting recipe next to the original, with changed lines highlighted.
5. WHEN the visitor saves, THE app SHALL ask for a variant name (pre-filled), create the variant, and open it.
6. IF the AI fails or refuses, THEN THE app SHALL show the reason in plain words and keep the prompt for editing.
7. THE app SHALL NOT save anything before the visitor presses Save.

## R5. Update from parent

1. WHEN the parent has versions newer than the last one the variant took in, THE variant page SHALL show an "Update available" banner with a count of changes.
2. WHEN the visitor opens it, THE app SHALL show: changes taken automatically, then clashes (if any).
3. FOR each clash, THE app SHALL show both values side by side with two buttons: "Keep mine" and "Take parent's".
4. THE Save button SHALL stay disabled until every clash has a choice.
5. WHEN saved, THE app SHALL create the new version and clear the banner.
6. IF there are no clashes, THEN THE app SHALL still show a summary before saving.

## R6. Family tree

1. THE app SHALL show a tree of a recipe and all its variants, with names, authors and a marker on variants that have an update available.
2. Selecting a node SHALL open that recipe.

## R7. Quality

1. THE UI SHALL work on a phone (360 px wide) and desktop.
2. THE UI SHALL meet WCAG AA contrast and be fully usable by keyboard. Quantity changes and highlights SHALL NOT rely on colour alone.
3. THE first screen SHALL load in under 3 seconds on a normal connection.
4. EVERY async action SHALL show loading, success and error states.
5. THE app SHALL show a short "How this works" panel on first visit, reachable again from the header.
6. Key flows SHALL have Playwright end-to-end tests: view and blame, make a variant (fake AI), update with one clash, family tree.
