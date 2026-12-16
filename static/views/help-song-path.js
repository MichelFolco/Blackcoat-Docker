import { helpPage } from "./_help.js";

export const mount = (root) => helpPage(root, {
  title: "Song Path help",
  intro: "Song Path fills in a gradual route from one song to another.",
  facts: [["Input", "Two different songs: a start and an end."], ["Result", "A track list in playing order. There is no Shuffle, because the order is the point."]],
});
