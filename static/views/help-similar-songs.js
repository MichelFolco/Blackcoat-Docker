import { helpPage } from "./_help.js";

export const mount = (root) => helpPage(root, {
  title: "Similar Songs help",
  intro: "Similar Songs finds the tracks that sound closest to one song.",
  facts: [["Input", "One song from your library."]],
});
