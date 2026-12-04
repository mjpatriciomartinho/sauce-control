import { err, ok, type Result } from "../engine";
import type { ModelClient, ModelClientError, ModelRequest, ModelResponse } from "./model-client";

/**
 * A stand-in for a real model, for development and the demo while no model is connected. It reads the recipe the way a
 * real model would (from the ids in square brackets in the prompt) and answers with the same tool call, so everything
 * it proposes goes through the same validation. It knows only a few requests; anything else gets a polite refusal.
 * It never sees or writes ids for new items: those are added by the system, as for a real model.
 */

export const DEMO_REQUESTS = ["healthier", "vegan", "for kids", "gluten-free", "spicier", "less salt", "more salt", "double", "half", "for N people"] as const;

const UNITS = new Set(["g", "kg", "mg", "ml", "l", "dl", "cl", "cup", "cups", "tsp", "tbsp", "oz", "lb", "pinch", "clove", "cloves", "slice", "slices", "can", "cans"]);

type Line = { readonly id: string; readonly amount: number; readonly unit: string; readonly text: string };
type Step = { readonly id: string; readonly text: string };
type Parsed = { readonly servings: number; readonly ingredients: readonly Line[]; readonly steps: readonly Step[]; readonly request: string };

const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function parse(text: string): Parsed | null {
  const recipe = /<recipe>\n([\s\S]*?)\n<\/recipe>/.exec(text)?.[1];
  const request = /<request>\n([\s\S]*?)\n<\/request>/.exec(text)?.[1];
  if (recipe === undefined || request === undefined) return null;
  const lines = recipe.split("\n");
  const servings = Number(/^servings: (\d+)$/m.exec(recipe)?.[1] ?? "0");
  const ingredients: Line[] = [];
  const steps: Step[] = [];
  let section = "";
  for (const line of lines) {
    if (line === "ingredients:" || line === "steps:") {
      section = line;
      continue;
    }
    if (section === "ingredients:") {
      const m = /^\[([A-Za-z0-9_-]+)\] (\S+) (.*)$/.exec(line);
      if (!m) continue;
      const [first = "", ...rest] = m[3]!.split(" ");
      const unit = UNITS.has(first) ? first : "";
      const amount = m[2] === "<0.0001" ? 0 : Number(m[2]);
      ingredients.push({ id: m[1]!, amount, unit, text: unescape((unit ? rest.join(" ") : m[3]!).toLowerCase()) });
    } else if (section === "steps:") {
      const m = /^\d+\. \[([A-Za-z0-9_-]+)\] (.*)$/.exec(line);
      if (m) steps.push({ id: m[1]!, text: unescape(m[2]!) });
    }
  }
  return { servings, ingredients, steps, request: unescape(request).toLowerCase() };
}

/** A decimal string the tool accepts ("0.5", "150"), never a JSON number. */
const decimal = (n: number) => {
  const rounded = Math.round(n * 1000) / 1000;
  return rounded <= 0 ? "0" : String(rounded);
};

type Draft = Record<string, unknown>;

function plan(p: Parsed): { ops: Draft[]; notes: string[] } {
  const ops: Draft[] = [];
  const notes: string[] = [];
  const touched = new Set<string>();
  const has = (...words: string[]) => words.some((w) => p.request.includes(w));
  const find = (words: string[], unless: string[] = []) =>
    p.ingredients.find((i) => !touched.has(i.id) && words.some((w) => i.text.includes(w)) && !unless.some((u) => i.text.includes(u)));
  const exists = (words: string[]) => p.ingredients.some((i) => words.some((w) => i.text.includes(w)));
  const swap = (words: string[], unless: string[], name: string, amount?: (l: Line) => number, unit?: string) => {
    const line = find(words, unless);
    if (!line) return false;
    touched.add(line.id);
    ops.push({ type: "swap_ingredient", removeId: line.id, add: { name, qty: decimal(amount ? amount(line) : line.amount), unit: unit ?? line.unit } });
    return true;
  };
  const scaleBy = (words: string[], factor: number, unless: string[] = []) => {
    const line = find(words, unless);
    if (!line) return false;
    touched.add(line.id);
    ops.push({ type: "set_quantity", id: line.id, qty: decimal(line.amount * factor) });
    return true;
  };
  const remove = (words: string[]) => {
    const line = find(words);
    if (!line) return false;
    touched.add(line.id);
    ops.push({ type: "remove_ingredient", id: line.id });
    return true;
  };
  const add = (name: string, qty: string, unit: string, unless: string[]) => {
    if (exists(unless)) return false;
    ops.push({ type: "add_ingredient", ingredient: { name, qty, unit } });
    return true;
  };

  if (has("vegan", "plant-based", "plant based")) {
    if (swap(["beef", "pork", "chicken", "meat", "sausage"], [], "brown lentils, cooked", (l) => l.amount * 0.8)) notes.push("lentils instead of meat");
    if (swap(["butter"], ["peanut"], "olive oil", () => 3, "tbsp")) notes.push("olive oil instead of butter");
    if (swap(["milk"], ["oat", "soy", "almond", "coconut"], "oat milk")) notes.push("oat milk");
    if (swap(["mozzarella", "parmesan", "cheese"], ["vegan"], "vegan mozzarella")) notes.push("vegan cheese");
    if (remove(["egg"])) notes.push("no eggs");
  }
  if (has("healthier", "healthy", "lighter", "light")) {
    if (swap(["butter"], ["peanut"], "olive oil", () => 3, "tbsp")) notes.push("olive oil instead of butter");
    if (scaleBy(["mozzarella", "parmesan", "cheese"], 0.6, ["vegan"])) notes.push("less cheese");
    if (scaleBy(["salt"], 0.5)) notes.push("half the salt");
    if (add("spinach", "200", "g", ["spinach"])) notes.push("some spinach");
  }
  if (has("kid", "child", "toddler", "children")) {
    if (remove(["onion"])) notes.push("no onion");
    if (remove(["chili", "chilli", "pepper flakes"])) notes.push("no chili");
    if (scaleBy(["salt"], 0.5)) notes.push("half the salt");
    if (add("grated carrot", "100", "g", ["carrot"])) notes.push("hidden carrot");
  }
  if (has("gluten")) {
    if (swap(["sheets", "pasta", "noodles", "spaghetti"], ["gluten-free"], "gluten-free lasagna sheets")) notes.push("gluten-free pasta");
    if (swap(["flour"], ["rice", "gluten-free"], "rice flour")) notes.push("rice flour");
  }
  if (has("spicy", "spicier", "spice", "heat", "hot")) {
    if (add("chili flakes", "1", "tsp", ["chili", "chilli"])) {
      notes.push("chili flakes");
      ops.push({ type: "add_step", step: { text: "Stir in the chili flakes with the sauce." }, afterId: p.steps[0]?.id ?? null });
    }
  }
  if (has("less salt", "less salty", "too salty", "lower salt")) {
    if (scaleBy(["salt"], 0.5)) notes.push("half the salt");
  } else if (has("more salt", "saltier")) {
    if (scaleBy(["salt"], 1.5)) notes.push("a little more salt");
  }

  const people = /\bfor (\d{1,3}) (?:people|persons|servings|guests)\b/.exec(p.request);
  if (people) {
    const n = Number(people[1]);
    if (n >= 1 && n !== p.servings) {
      ops.push({ type: "set_servings", servings: n });
      notes.push(`sized for ${n}`);
    }
  } else if (has("double", "twice", "two times")) {
    ops.push({ type: "set_servings", servings: p.servings * 2 });
    notes.push(`twice as much (${p.servings * 2} servings)`);
  } else if (has("half", "halve") && p.servings % 2 === 0) {
    ops.push({ type: "set_servings", servings: p.servings / 2 });
    notes.push(`half as much (${p.servings / 2} servings)`);
  }
  return { ops, notes };
}

export type DemoModelOptions = { readonly delayMs?: number };

export class DemoModelClient implements ModelClient {
  constructor(private readonly options: DemoModelOptions = {}) {}

  async call(request: ModelRequest): Promise<Result<ModelResponse, ModelClientError>> {
    const delay = this.options.delayMs ?? 0;
    if (delay > request.timeoutMs) return err({ code: "model_timeout", message: "Demo: timed out" });
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));

    const first = request.messages[0]?.content[0];
    const parsed = first?.type === "text" ? parse(first.text) : null;
    const reply = (input: unknown): Result<ModelResponse, ModelClientError> =>
      ok({ kind: "tool_call", id: `demo_${request.messages.length}`, name: request.tool.name, input, usage: { inputTokens: 0, outputTokens: 0 } });

    if (!parsed) return reply({ refusal: "I could not read the recipe." });
    const { ops, notes } = plan(parsed);
    if (ops.length === 0) {
      return reply({
        refusal:
          "This is the demo assistant, which knows only a few kinds of change: healthier, vegan, for kids, gluten-free, spicier, less or more salt, double, half, or for a number of people. Nothing it knows applies here.",
      });
    }
    const note = `Demo assistant: ${notes.join(", ")}.`;
    return reply({ ops, note: note.length > 300 ? `${note.slice(0, 297)}...` : note });
  }
}
