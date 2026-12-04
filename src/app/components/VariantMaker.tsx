"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Snapshot } from "../../engine";
import type { ChangeItem, PreviewView, ProposalView, SavedView } from "../services";
import { GENERIC_ERROR, NETWORK_ERROR } from "../messages";
import { RecipeView } from "./RecipeView";

/**
 * Making a variant with the AI (web-ui R4). Ask, wait, review, save. Nothing is saved until "Save as a new variant":
 * asking and unticking changes only look. The browser never sees or sends edits, only a proposal id and the numbers of
 * the changes to keep, so it cannot change what gets saved.
 */

type ApiError = { readonly code: string; readonly message: string };
type ApiResult<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly error: ApiError };

const MAX_PROMPT = 500;
const CANCELLED = "cancelled";

async function post<T>(url: string, body: unknown, signal?: AbortSignal): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
    const data: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true, data: data as T };
    const error = (data as { error?: ApiError } | null)?.error;
    return { ok: false, error: error && typeof error.message === "string" ? error : { code: "internal", message: GENERIC_ERROR } };
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") return { ok: false, error: { code: CANCELLED, message: "" } };
    return { ok: false, error: { code: "network", message: NETWORK_ERROR } };
  }
}

/** A name to start from: the assistant's new title if it gave one, else the recipe's title with the request. */
export function suggestName(originalTitle: string, proposedTitle: string, prompt: string): string {
  if (proposedTitle !== originalTitle) return proposedTitle.slice(0, 200);
  const what = prompt.trim().replace(/\s+/g, " ").replace(/^make it /i, "");
  const short = what.length > 40 ? `${what.slice(0, 39)}…` : what;
  return `${originalTitle} (${short})`.slice(0, 200);
}

type Review = {
  readonly proposal: ProposalView;
  readonly keep: ReadonlySet<number>;
  readonly view: Pick<PreviewView, "items" | "snapshot" | "highlights">;
  readonly problem: string | null;
  readonly updating: boolean;
};

type Props = {
  readonly recipeId: string;
  readonly versionId: string;
  readonly original: Snapshot;
  readonly examples: readonly string[];
};

export function VariantMaker({ recipeId, versionId, original, examples }: Props) {
  const router = useRouter();
  const ids = useId();
  const [prompt, setPrompt] = useState("");
  const [stage, setStage] = useState<"asking" | "waiting" | "reviewing" | "saving">("asking");
  const [askError, setAskError] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [name, setName] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const previewSeq = useRef(0);
  const reviewHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (stage === "reviewing") reviewHeading.current?.focus();
  }, [stage]);
  useEffect(() => () => controller.current?.abort(), []);

  async function ask(event: FormEvent) {
    event.preventDefault();
    if (prompt.trim() === "") {
      setAskError(`Describe the change in 1 to ${MAX_PROMPT} characters.`);
      return;
    }
    setAskError(null);
    setStage("waiting");
    controller.current = new AbortController();
    const result = await post<ProposalView>("/api/variants/propose", { recipeId, versionId, prompt }, controller.current.signal);
    controller.current = null;
    if (!result.ok) {
      setStage("asking");
      if (result.error.code !== CANCELLED) setAskError(result.error.message);
      return;
    }
    const proposal = result.data;
    setReview({ proposal, keep: new Set(proposal.items.map((i) => i.index)), view: proposal, problem: null, updating: false });
    setName(suggestName(original.title, proposal.snapshot.title, prompt));
    setSaveError(null);
    setStage("reviewing");
  }

  function cancel() {
    controller.current?.abort();
  }

  async function toggle(index: number) {
    if (!review) return;
    const keep = new Set(review.keep);
    if (keep.has(index)) keep.delete(index);
    else keep.add(index);
    if (keep.size === 0) {
      setReview({ ...review, keep, problem: "Choose at least one change to save.", updating: false });
      return;
    }
    const seq = ++previewSeq.current;
    setReview({ ...review, keep, updating: true });
    const result = await post<PreviewView>("/api/variants/preview", { proposalId: review.proposal.proposalId, keep: [...keep].sort((a, b) => a - b) });
    if (seq !== previewSeq.current) return; // a newer tick is on its way
    setReview((current) =>
      current === null ? null : result.ok ? { ...current, keep, view: result.data, problem: null, updating: false } : { ...current, keep, problem: result.error.message, updating: false },
    );
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!review) return;
    setStage("saving");
    setSaveError(null);
    const result = await post<SavedView>("/api/variants/approve", { proposalId: review.proposal.proposalId, keep: [...review.keep].sort((a, b) => a - b), name });
    if (!result.ok) {
      setSaveError(result.error.message);
      setStage("reviewing");
      return;
    }
    router.push(`/recipes/${result.data.recipeId}`);
  }

  function askAgain() {
    setReview(null);
    setStage("asking");
  }

  if (stage === "asking" || stage === "waiting") {
    const waiting = stage === "waiting";
    return (
      <form className="card ask" onSubmit={ask} aria-busy={waiting}>
        <label htmlFor={`${ids}-prompt`} className="ask-label">
          What should change?
        </label>
        <textarea
          id={`${ids}-prompt`}
          rows={3}
          maxLength={MAX_PROMPT}
          value={prompt}
          disabled={waiting}
          placeholder="For example: make it healthier"
          aria-describedby={`${ids}-count`}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <p id={`${ids}-count`} className="muted count">
          {[...prompt].length} of {MAX_PROMPT} characters
        </p>
        <div className="chips" role="group" aria-label="Examples">
          {examples.map((example) => (
            <button key={example} type="button" className="chip" disabled={waiting} onClick={() => setPrompt(example)}>
              {example}
            </button>
          ))}
        </div>
        {askError ? (
          <p role="alert" className="form-error">
            {askError}
          </p>
        ) : null}
        {waiting ? (
          <div className="waiting" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>The assistant is working on it. This can take a few seconds.</span>
            <button type="button" className="button quiet small" onClick={cancel}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="submit" className="button">
            Suggest changes
          </button>
        )}
      </form>
    );
  }

  if (!review) return null;
  const { proposal, keep, view, problem, updating } = review;
  const current = new Map<number, string>(view.items.map((i: ChangeItem) => [i.index, i.description]));
  const saving = stage === "saving";
  const blocked = saving || updating || problem !== null || keep.size === 0 || name.trim() === "";

  return (
    <section aria-labelledby={`${ids}-review`} className="review">
      <h2 id={`${ids}-review`} ref={reviewHeading} tabIndex={-1}>
        Suggested changes
      </h2>
      <p className="muted">Nothing is saved yet. Untick any change you don&apos;t want.</p>

      {proposal.note ? (
        <aside className="assistant-note" aria-label="Note from the assistant">
          <p>
            <strong>Note from the assistant:</strong> {proposal.note}
          </p>
        </aside>
      ) : null}

      <fieldset className="change-list" disabled={saving}>
        <legend>Changes to keep</legend>
        {proposal.items.map((item) => (
          <label key={item.index} className={keep.has(item.index) ? "change" : "change is-off"}>
            <input type="checkbox" checked={keep.has(item.index)} onChange={() => void toggle(item.index)} />
            <span>{current.get(item.index) ?? item.description}</span>
          </label>
        ))}
      </fieldset>
      <p className="muted" aria-live="polite">
        {updating ? "Updating the preview…" : `${keep.size} of ${proposal.items.length} changes kept.`}
      </p>
      {problem ? (
        <p role="alert" className="form-error">
          {problem}
        </p>
      ) : null}

      <div className="side-by-side">
        <section aria-labelledby={`${ids}-now`} className="side">
          <h3 id={`${ids}-now`}>Now</h3>
          <RecipeView snapshot={original} highlights={view.highlights.before} headingLevel={4} idPrefix={`${ids}-before`} />
        </section>
        <section aria-labelledby={`${ids}-after`} className="side seam">
          <h3 id={`${ids}-after`}>With these changes</h3>
          <RecipeView snapshot={view.snapshot} highlights={view.highlights.after} headingLevel={4} idPrefix={`${ids}-after`} />
        </section>
      </div>

      <form className="card save-variant" onSubmit={save}>
        <label htmlFor={`${ids}-name`}>Name for the new variant</label>
        <input id={`${ids}-name`} value={name} maxLength={200} required disabled={saving} onChange={(e) => setName(e.target.value)} />
        {saveError ? (
          <p role="alert" className="form-error">
            {saveError}
          </p>
        ) : null}
        <div className="actions">
          <button type="submit" className="button" disabled={blocked}>
            {saving ? "Saving…" : "Save as a new variant"}
          </button>
          <button type="button" className="button quiet" disabled={saving} onClick={askAgain}>
            Ask for something else
          </button>
        </div>
      </form>
    </section>
  );
}
