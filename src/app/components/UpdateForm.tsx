"use client";

import { useActionState, useEffect, useId, useState } from "react";
import type { ClashKind } from "../../engine";

export type SaveUpdateState = { readonly error?: string };
export type SaveUpdateAction = (state: SaveUpdateState, formData: FormData) => Promise<SaveUpdateState>;

/** A clash as the page shows it: what it is about, and what each side has. */
export type ClashCard = { readonly id: string; readonly kind: ClashKind; readonly description: string; readonly mine: string; readonly theirs: string };

type Choice = "keep_mine" | "take_parents";

function Value({ kind, text }: { kind: ClashKind; text: string }) {
  if (kind !== "step_order") return <span className="clash-value">{text}</span>;
  return (
    <ol className="clash-order">
      {text.split(" | ").map((step, i) => (
        <li key={i}>{step}</li>
      ))}
    </ol>
  );
}

type Props = {
  readonly recipeId: string;
  readonly mineHeadId: string;
  readonly parentHeadId: string;
  readonly parentName: string;
  readonly clashes: readonly ClashCard[];
  readonly action: SaveUpdateAction;
};

/**
 * The clashes, each with "Keep mine" and "Take parent's" (web-ui R5.3, R5.4). They are radio buttons that look like two
 * buttons, so each clash has exactly one answer. Save stays off until every clash has one. Without JavaScript the browser
 * still insists on an answer for each, because every choice is required.
 */
export function UpdateForm({ recipeId, mineHeadId, parentHeadId, parentName, clashes, action }: Props) {
  const ids = useId();
  const [state, formAction, pending] = useActionState(action, {});
  const [choices, setChoices] = useState<Readonly<Record<string, Choice>>>({});
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const decided = clashes.filter((c) => choices[c.id] !== undefined).length;
  const ready = decided === clashes.length;

  return (
    <form action={formAction} className="update-form">
      <input type="hidden" name="recipeId" value={recipeId} />
      <input type="hidden" name="expectedMineHead" value={mineHeadId} />
      <input type="hidden" name="expectedParentHead" value={parentHeadId} />

      {clashes.map((clash, n) => (
        <fieldset key={clash.id} className="card clash" disabled={pending}>
          <legend>
            Clash {n + 1} of {clashes.length}
          </legend>
          <p className="clash-description">{clash.description}</p>
          <div className="clash-choices">
            {(
              [
                ["keep_mine", "Keep mine", clash.mine],
                ["take_parents", `Take ${parentName}'s`, clash.theirs],
              ] as const
            ).map(([value, label, shown]) => (
              <label key={value} className={choices[clash.id] === value ? "choice is-chosen" : "choice"}>
                <input
                  type="radio"
                  name={`clash:${clash.id}`}
                  value={value}
                  required
                  checked={choices[clash.id] === value}
                  onChange={() => setChoices((current) => ({ ...current, [clash.id]: value }))}
                />
                <span className="choice-label">{label}</span>
                <Value kind={clash.kind} text={shown} />
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      {clashes.length > 0 ? (
        <p className="muted" aria-live="polite" id={`${ids}-progress`}>
          {ready ? "Every clash has a choice." : `${decided} of ${clashes.length} ${clashes.length === 1 ? "clash has" : "clashes have"} a choice.`}
        </p>
      ) : null}
      {state.error ? (
        <p role="alert" className="form-error">
          {state.error}
        </p>
      ) : null}
      <button type="submit" className="button" disabled={pending || (hydrated && !ready)} aria-describedby={clashes.length > 0 ? `${ids}-progress` : undefined}>
        {pending ? "Saving…" : "Save the update"}
      </button>
    </form>
  );
}
