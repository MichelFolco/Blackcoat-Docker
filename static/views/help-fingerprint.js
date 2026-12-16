import { helpPage } from "./_help.js";

export const mount = (root) => helpPage(root, {
  title: "Sonic Fingerprint help",
  intro: "Sonic Fingerprint builds a playlist of tracks that sound like what you play most.",
  facts: [["Input", "None. It uses your Navidrome listening history."]],
});
