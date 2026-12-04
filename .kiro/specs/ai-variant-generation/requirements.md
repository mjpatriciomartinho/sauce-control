# AI variant generation: requirements

Depends on: `versioning-engine` (ops, apply, describe). Scope: server-side code in `src/ai` and the API route that exposes it. No UI.

## Glossary

- **Draft op**: an edit operation as the model emits it. Same shape as an engine op, except new items have no id.
- **Proposal**: the validated list of ops, the plain-English description of each, and an optional model rationale.

## R1. Request

1. WHEN a user submits a prompt for a recipe version, THE system SHALL send the model the version's snapshot (with ids) and the prompt.
2. THE system SHALL reject prompts that are empty or longer than 500 characters before calling the model.
3. THE system SHALL allow the prompt to target the current head of a recipe only (the version the user is looking at). IF the head moved since, THEN THE system SHALL return a stale-version error.

## R2. Output is ops only

1. THE system SHALL call the model with a single tool whose input schema is the draft-op list, and SHALL force the model to use it.
2. THE system SHALL NOT accept free-text recipes from the model. Any response without a valid tool call SHALL be treated as a failure.
3. THE model SHALL NOT choose ids for new items. THE system SHALL assign ids to every added ingredient and step before engine validation.
4. THE system SHALL cap a proposal at 30 ops.

## R3. Validation

1. THE system SHALL validate the draft ops against the zod schema, then against the snapshot with the engine's `apply`.
2. IF validation fails, THEN THE system SHALL retry once, sending the model the error message. IF the retry fails, THEN THE system SHALL return a clear "couldn't make that change" error and no proposal.
3. THE system SHALL drop no-op edits (for example setting a quantity to its current value) and SHALL return an error if nothing remains.
4. THE system SHALL NOT save anything. Proposal creation has no side effect on stored data.

## R4. Preview in plain English

1. THE proposal SHALL contain the engine-generated description for every op, in order.
2. THE model rationale (one or two sentences, optional) SHALL be labelled as the assistant's note, kept apart from the descriptions, and SHALL NOT be used to decide what is saved.
3. WHEN the proposal changes servings, THE descriptions SHALL say that all quantities are rescaled.

## R5. Approval and save

1. WHEN the user approves a proposal, THE system SHALL re-validate the same ops against the current head and create a new version with those ops.
2. WHEN the variant is new, THE system SHALL create a new recipe whose first version has the source version as its parent.
3. THE user MAY remove individual ops from a proposal before approving. THE system SHALL re-validate the remaining ops, since a later op may depend on an earlier one.
4. THE server SHALL accept only ids of proposals it issued (or the ops re-sent and re-validated). It SHALL NOT trust client-supplied snapshots.

## R6. Safety and cost

1. THE system SHALL treat recipe text and the user prompt as data. Instructions inside recipe fields SHALL NOT change the system prompt's behaviour.
2. IF the prompt is not about changing the recipe (for example, a request unrelated to cooking), THEN THE model SHALL return an empty op list with a reason, and THE system SHALL show that reason.
3. THE route SHALL enforce a rate limit per visitor (default 10 requests per hour) and a model timeout of 30 seconds.
4. THE system SHALL log request id, model id, token counts, latency and outcome. THE system SHALL NOT log prompts or recipe contents.

## R7. Testing

1. THE system SHALL be testable with a fake model client. No test calls Bedrock.
2. Tests SHALL cover: valid proposal, unknown id, wrong schema, no tool call, retry then success, retry then failure, over 30 ops, all no-ops, stale head, prompt injection in an ingredient name.
3. A small set of 10 to 15 recorded prompts ("make it healthier", "vegan", "for toddlers", "double it", "less salty") SHALL be kept as optional live checks, run by hand with `pnpm eval:ai`, never in CI.
