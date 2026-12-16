import { helpPage } from "./_help.js";

export const mount = (root) => helpPage(root, {
  title: "Similar Artists help",
  intro: "Similar Artists finds the artists in your library that sound closest to one artist.",
  facts: [["Input", "One artist from your library."], ["Result", "Artist cards, closest first. “Artists to find” sets how many. Play and Add to queue pick random songs from the seed artist and the artists listed."]],
});
