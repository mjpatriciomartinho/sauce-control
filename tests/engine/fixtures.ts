import type { Snapshot } from "../../src/engine";

/** Grandma's lasagna: the base recipe used across tests and (later) the demo seed. */
export const lasagna: Snapshot = {
  title: "Grandma's lasagna",
  servings: 6,
  ingredients: [
    { id: "ing_pasta", name: "lasagna sheets", qty: { n: 12, d: 1 }, unit: "" },
    { id: "ing_beef", name: "ground beef", qty: { n: 500, d: 1 }, unit: "g" },
    { id: "ing_onion", name: "onion", qty: { n: 1, d: 1 }, unit: "" },
    { id: "ing_tomato", name: "crushed tomatoes", qty: { n: 800, d: 1 }, unit: "g" },
    { id: "ing_butter", name: "butter", qty: { n: 50, d: 1 }, unit: "g" },
    { id: "ing_flour", name: "flour", qty: { n: 1, d: 3 }, unit: "cup" },
    { id: "ing_milk", name: "milk", qty: { n: 500, d: 1 }, unit: "ml" },
    { id: "ing_cheese", name: "mozzarella", qty: { n: 250, d: 1 }, unit: "g", note: "grated" },
    { id: "ing_salt", name: "salt", qty: { n: 1, d: 1 }, unit: "tsp" },
  ],
  steps: [
    { id: "step_sauce", text: "Brown the beef and onion, add tomatoes and simmer for 30 minutes." },
    { id: "step_bechamel", text: "Melt the butter, whisk in the flour, then the milk, until thick." },
    { id: "step_layer", text: "Layer sauce, sheets, bechamel and cheese. Repeat." },
    { id: "step_bake", text: "Bake at 180 C for 40 minutes." },
  ],
};
