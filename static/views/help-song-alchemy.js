import { helpPage } from "./_help.js";

export const mount = (root) => helpPage(root, {
  title: "Song Alchemy help",
  intro: "Song Alchemy mixes songs and artists: it looks for tracks close to what you add and away from what you subtract.",
  facts: [["Input", "Up to 20 songs and artists, at least one of them under More like."]],
  note: "Start with two or three “More like” entries. Add “Less like” only to steer away from something you hear in the result.",
});
