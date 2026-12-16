import { helpPage } from "./_help.js";

export const mount = (root) => helpPage(root, {
  title: "Instant Playlist help",
  intro: "Instant Playlist has an AI model interpret your request, then builds a playlist from it.",
  facts: [
    ["What to type", "A plain-language request, with context or constraints."],
    ["How it matches", "The model turns your request into database queries."],
    ["AI provider", "Required, set in AudioMuse (hosted or local)."],
    ["Results", "Less predictable: they depend on the model. A song count in your request overrides the menu setting."],
  ],
  feature: "instant",
  examples: ["An upbeat playlist for a Sunday morning road trip", "Relaxed music for working late, mostly instrumental",
    "A workout mix that starts moderate and gets more intense", "Rock from the 1990s, nothing too heavy", "Songs similar to Radiohead, but calmer",
    "30 tracks for a dinner with friends, jazz and soul", "My highest-rated electronic tracks"],
});
