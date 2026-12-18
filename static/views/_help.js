// Shared layout of the AudioMuse help pages (views/help-*.js). Each page passes its own text; nothing here is user data.
// examples + feature: each example is a button that fills that tool's box and goes back to it (nothing is run yet).
const { ui, h } = window.GM;

async function useExample(feature, text) {
  // The same URL the router imports, so this is the tab's own module and its state.
  (await import(window.GM.assetUrl("/assets/views/audiomuse.js"))).prefill(feature, text);
  location.hash = "#audiomuse";
}

export async function helpPage(root, { title, intro, facts, examples, feature, note }) {
  const hash = location.hash;
  await ui.loadCss(window.GM.assetUrl("/assets/css/views/help.css"));
  if (location.hash !== hash) return;          // the reader has already moved on
  const back = ui.button({ label: "← Playlist Generator", tone: "soft", onClick: () => { location.hash = "#audiomuse"; } });
  const page = ui.page(root, { title, actions: [back] });
  const section = (heading, ...children) => h("section", { class: "help-section" }, h("h2", { text: heading }), ...children);
  page.body.append(h("div", { class: "help" },
    h("p", { class: "help-intro", text: intro }),
    h("dl", { class: "help-facts" }, ...facts.flatMap(([term, text]) => [h("dt", { text: term }), h("dd", { text })])),
    examples ? section("Example queries", h("p", { class: "help-hint", text: "Tap one to put it in the box." }),
      h("ul", { class: "help-examples" }, ...examples.map((text) => h("li", {},
        h("button", { type: "button", text, onclick: () => useExample(feature, text).catch(() => ui.toast("Couldn't use that example.", { kind: "error" })) }))))) : "",
    note ? h("p", { class: "help-note", text: note }) : ""));
}
