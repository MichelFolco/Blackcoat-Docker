import { helpPage } from "./_help.js";

export const mount = (root) => helpPage(root, {
  title: "Text Search help",
  intro: "Text Search matches a short description against the sound of your tracks.",
  facts: [
    ["What to type", "Mood, instruments and genre, in a few words. English is the safest choice."],
    ["How it matches", "It compares your words with the audio itself."],
    ["AI provider", "Not needed. It runs locally."],
    ["Results", "More predictable: a direct similarity ranking."],
  ],
  feature: "text",
  examples: ["calm piano songs", "mellow acoustic guitar", "aggressive distorted guitars, fast drums", "dreamy synth pad with female vocals",
    "melancholic solo cello", "funky slap bass groove", "upbeat brass band"],
  note: "Dates and exclusions are not applied as filters. “90s rock but no ballads” is unreliable here; use Instant Playlist.",
});
