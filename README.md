# Sauce Control

Source control for your family recipes. Git ideas, stitched onto the kitchen: every recipe keeps its versions, variants stay linked to the recipe they were made from, and you can always see who added what.

Built for Kiroween (Frankenstein category).

## What it does

- **Versions.** Every save is a new version. Older ones stay readable.
- **Variants.** Make your own take on a recipe (lighter, vegan, for the kids). Ask the assistant for a change: it answers with edits, never a rewritten recipe, and you see each edit in plain words and keep only what you want.
- **Update from parent.** When the original improves, a variant takes in the changes. Whatever it did not touch comes in by itself. Where both changed the same thing, you choose: keep mine or take the parent's.
- **Who added this?** Tap any ingredient or step to see who added it and when, even if it came from the original recipe.
- **Exact quantities.** Amounts are stored as exact fractions and only rounded for display, so ⅔ of an onion stays ⅔ however often you rescale.

Every visitor gets a private copy of the demo (Grandma's lasagna and three variants), kept for 24 hours. No sign-up.

## Run it

Needs Node.js 20 or newer and pnpm.

```
pnpm install
pnpm dev            # http://localhost:3000
```

With no settings it keeps data in memory and uses a built-in demo assistant, so it works with no accounts. To use a real model, copy `.env.example` to `.env.local` (never committed) and set `AI_PROVIDER=deepseek` with `DEEPSEEK_API_KEY`. See `.env.example` for every setting.

## Tests

```
pnpm check          # typecheck, lint and all unit tests (property tests at 1000 runs)
pnpm e2e            # end-to-end and accessibility tests (Playwright), desktop and phone
pnpm smoke:ai       # one real request to the configured model
pnpm dynamodb:local # DynamoDB Local; then pnpm test:dynamodb runs the store tests against it
```

## How it is built

- `src/engine`: the versioning engine. Pure TypeScript, no I/O: exact fractions, edit operations, diff, three-way merge, blame, family tree. Property-tested with fast-check.
- `src/ai`: turns a request into validated edit operations (DeepSeek, Amazon Bedrock, or the demo assistant).
- `src/store`: recipes, versions, proposals and usage limits, in memory or in DynamoDB, behind one interface with shared contract tests.
- `src/app`: the Next.js app.
- `.kiro/`: the steering documents and specs the project was built from.

## License

MIT. See [LICENSE](LICENSE).
