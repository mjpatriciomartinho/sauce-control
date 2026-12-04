---
inclusion: always
---

# Sauce Control: product

"Source control for your family recipes." Git ideas applied to cooking, for people who have never heard of git.

Hackathon: Kiroween, Frankenstein category (two unlike things stitched into one: version control and the kitchen).

## Vocabulary (use these words in UI, docs and code names)

| Cooking term (UI) | Git analogue (code may mention in comments) |
|---|---|
| Recipe | repository |
| Version | commit (immutable) |
| Variant | fork/branch |
| Family tree | commit graph |
| Update from parent | merge (three-way) |
| Who added this? | blame |

UI never says "commit", "merge", "diff" or "conflict". Say "save version", "update from parent", "what changed", "clash".

## Core user flows

1. Start from a base recipe (demo: Grandma's lasagna).
2. Make a variant from a prompt ("make it healthier"). The AI proposes edits. The user sees them in plain English and approves before anything is saved.
3. Parent improves. The variant pulls the changes. Untouched parts update automatically. Clashes ask "keep mine / take parent's".
4. Tap any ingredient or step to see who added it and when, even if it came from an ancestor.
5. Browse the family tree of a recipe.

## MVP scope

In: demo data, pick-a-family-member identity (no passwords), flows 1 to 5, deployed public URL.
Out (post-MVP): real accounts and sharing, photos, Cooklang import/export, unit conversion across dimensions (cups of flour to grams).

## Principles

- Trust over magic: AI never saves anything by itself. Every change is previewed.
- Judges must be able to use the app in under 60 seconds with no sign-up.
- The versioning engine is the product. UI and AI are thin layers on top of it.
