"use client";

import { useActionState, useId, useState } from "react";
import type { Snapshot } from "../../engine";
// Narrow imports on purpose: the engine index would pull zod into the browser bundle (tests/ui/client-imports.test.ts).
import { LIMITS } from "../../engine/model/limits";
import { scale } from "../../engine/scale/scale";
import { RecipeView } from "./RecipeView";

export type SaveServingsState = { readonly error?: string };
export type SaveServingsAction = (state: SaveServingsState, formData: FormData) => Promise<SaveServingsState>;

const clamp = (n: number) => Math.min(LIMITS.maxServings, Math.max(1, n));

function SaveSize({ action, recipeId, headId, servings }: { action: SaveServingsAction; recipeId: string; headId: string; servings: number }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="save-size">
      <input type="hidden" name="recipeId" value={recipeId} />
      <input type="hidden" name="expectedHeadId" value={headId} />
      <input type="hidden" name="servings" value={servings} />
      <button type="submit" className="button small" disabled={pending}>
        {pending ? "Saving…" : `Save this size (${servings}) as a new version`}
      </button>
      {state.error ? (
        <p role="alert" className="form-error">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

type Props = {
  readonly snapshot: Snapshot;
  readonly recipeId: string;
  readonly headId: string;
  readonly blame?: Readonly<Record<string, string>>;
  /** The server action that saves a new size. Without it, sizes can only be looked at. */
  readonly saveAction?: SaveServingsAction;
};

/**
 * The recipe at another size (web-ui R2.2, R2.3). Changing servings only changes what is shown: every quantity is
 * multiplied by new/old exactly, with the engine's own `scale`, and rounded only for display. Nothing is saved unless the
 * person presses "Save this size".
 */
export function ServingsScaler({ snapshot, recipeId, headId, blame, saveAction }: Props) {
  const original = snapshot.servings;
  const [servings, setServings] = useState(original);
  const [draft, setDraft] = useState(String(original));
  const inputId = useId();

  const choose = (n: number) => {
    const next = clamp(n);
    setServings(next);
    setDraft(String(next));
  };
  const typed = (text: string) => {
    setDraft(text);
    if (/^\d{1,4}$/.test(text)) {
      const n = Number(text);
      if (n >= 1 && n <= LIMITS.maxServings) setServings(n);
    }
  };

  const scaled = scale(snapshot, servings);
  const changed = servings !== original;

  const control = (
    <div className="servings-block">
      <div className="servings">
        <label htmlFor={inputId}>
          Servings
        </label>
        <button type="button" className="button quiet stepper" aria-label="Fewer servings" disabled={servings <= 1} onClick={() => choose(servings - 1)}>
          −
        </button>
        <input
          id={inputId}
          type="number"
          inputMode="numeric"
          min={1}
          max={LIMITS.maxServings}
          step={1}
          value={draft}
          onChange={(e) => typed(e.target.value)}
          onBlur={() => setDraft(String(servings))}
        />
        <button type="button" className="button quiet stepper" aria-label="More servings" disabled={servings >= LIMITS.maxServings} onClick={() => choose(servings + 1)}>
          +
        </button>
        {changed ? (
          <button type="button" className="button quiet small" onClick={() => choose(original)}>
            Back to {original}
          </button>
        ) : null}
      </div>
      <p className="muted servings-status" aria-live="polite">
        {changed ? `Showing quantities for ${servings} servings. The recipe is written for ${original}.` : `As written, for ${original} servings.`}
      </p>
      {!scaled.ok ? (
        <p role="alert" className="form-error">
          That size is too large to work out exactly.
        </p>
      ) : null}
      {changed && scaled.ok && saveAction ? <SaveSize action={saveAction} recipeId={recipeId} headId={headId} servings={servings} /> : null}
    </div>
  );

  return <RecipeView snapshot={scaled.ok ? scaled.value : snapshot} {...(blame ? { blame } : {})} servings={control} />;
}
