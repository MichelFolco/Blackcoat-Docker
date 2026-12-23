// AudioMuse-AI tab: the Tracks-style toolbar (input for the chosen feature, settings menu), one results list. Only reachable when the server
// found AudioMuse (see app/audiomuse/service.py). Built so far: Sonic Fingerprint, Similar Songs, Text Search, Song Path,
// Similar Artists, Song Alchemy.
const { ui, h } = window.GM;
const esc = window.GM.escapeHtml;
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const LENGTHS = [25, 50, 100];
const MAX_MIX = 20;
const HISTORY_KEY = "gm.audiomuseHistory";   // per device: { tool: [newest, ...] }
const HISTORY_MAX = 20;                      // per tool, oldest dropped first
const SEARCH_MAX = 50;
const ARTIST_COUNTS = [12, 24, 48];
const isTouch = !!(window.matchMedia && window.matchMedia("(hover: none)").matches);
const HELP = { fingerprint: "fingerprint", similar: "similar-songs", text: "text-search", instant: "instant-playlist", path: "song-path", artists: "similar-artists", alchemy: "song-alchemy" };   // page: #help-<value>
const FEATURES = [{ id: "similar", label: "Similar Songs" }, { id: "artists", label: "Similar Artists" }, { id: "text", label: "Text Search" }, { id: "instant", label: "Instant Playlist" }, { id: "path", label: "Song Path" }, { id: "alchemy", label: "Song Alchemy" }, { id: "fingerprint", label: "Sonic Fingerprint" }];

// Module level, so the lists and the choices survive switching tabs.
const blank = () => ({ tracks: null, missing: 0, error: "", busy: false });
const state = { feature: "similar", length: 50, artistCount: 24, picks: { seed: null, start: null, end: null, artist: null, mixSong: null, mixArtist: null }, mix: [], mixOp: "ADD", mixKind: "song", query: "", ask: "", fingerprint: blank(), instant: blank(), similar: blank(), text: blank(), path: blank(), artists: blank(), alchemy: blank() };
const current = () => state[state.feature];
let root = null, toolbar = null, slotEl = null, menu = null, menuEl = null, goBtn = null, playingBtn = null, ideasBtn = null, resultsEl = null, pickers = null, queryEl = null;

export async function mount(el) {
  root = el;
  await Promise.all(["playlists", "audiomuse"].map((v) => ui.loadCss(window.GM.assetUrl(`/assets/css/views/${v}.css`))));
  const page = ui.page(root, {});   // no header, as on the Tracks tab
  toolbar = ui.filterToolbar({ viewTitle: "AudioMuse settings" });
  page.page.insertBefore(toolbar.el, page.body);
  slotEl = h("div", { class: "am-slot" });
  toolbar.searchBox.replaceWith(slotEl);
  playingBtn = ui.button({ label: "Use playing", tone: "soft", onClick: usePlayingHere });
  goBtn = ui.button({ label: "", tone: "primary", onClick: run });
  const goGlyph = h("span", { class: "am-go-glyph", "aria-hidden": "true", text: "↵" });
  goBtn.replaceChildren(goGlyph);
  ideasBtn = ui.button({ label: "Ideas", tone: "soft", title: "Show ideas", onClick: showIdeas });
  ideasBtn.classList.add('m-glyph', 'm-glyph--dice');
  ideasBtn.setAttribute('aria-label', ideasBtn.title);
  playingBtn.classList.add('m-glyph', 'm-glyph--note');
  playingBtn.title = 'Use the playing track';
  playingBtn.setAttribute('aria-label', playingBtn.title);
  toolbar.viewBtn.before(playingBtn, ideasBtn, goBtn);
  menuEl = h("div", { class: "am-menu" });
  menu = ui.popover({ anchor: toolbar.viewBtn, content: menuEl });
  toolbar.saveBtn.title = "Save these tracks as a playlist";
  toolbar.saveBtn.setAttribute("aria-label", toolbar.saveBtn.title);
  toolbar.saveBtn.addEventListener("click", savePlaylist);
  toolbar.clearAllBtn.addEventListener("click", () => { state.mix = []; render(); });
  resultsEl = h("div", { class: "am-results" });
  pickers = { seed: songPicker("seed", "Search a song", run), start: songPicker("start", "Start song", render), end: songPicker("end", "End song", render), artist: picker("artist", "Search an artist", run, ARTIST_KIND),
    mixSong: songPicker("mixSong", "Song to mix", addToMix), mixArtist: picker("mixArtist", "Artist to mix", addToMix, ARTIST_KIND) };
  pickers.text = textBox("text", "query", "e.g. calm piano, late night", run);
  pickers.fingerprint = textBox("fingerprint", null, "Based on your listening history");
  queryEl = pickers.text.el;
  pickers.instant = textBox("instant", "ask", "e.g. upbeat songs for a road trip", run);
  page.body.append(resultsEl);
  resultsEl.addEventListener("click", onClick);
  resultsEl.addEventListener("keydown", onKey);
  render();
}

// Used by the help pages: selects a text tool and fills its box. The next mount shows it.
export function prefill(feature, text) {
  state.feature = feature;
  state[feature === "instant" ? "ask" : "query"] = text;
}

export function unmount() {
  if (pickers) Object.values(pickers).forEach((p) => p.destroy());
  if (menu) menu.destroy();
  root = toolbar = slotEl = menu = menuEl = goBtn = playingBtn = ideasBtn = resultsEl = pickers = queryEl = null;
}

function render() {
  if (!resultsEl) return;
  renderToolbar();
  renderMenu();
  renderResults();
}

const mixKey = () => (state.mixKind === "song" ? "mixSong" : "mixArtist");

function renderToolbar() {
  const view = current(), feature = state.feature;
  const show = (key, placeholder) => {
    const p = pickers[key];
    p.show(state.picks[key] || null);
    if (placeholder) p.input.placeholder = placeholder;
    return p.el;
  };
  let inputs;
  if (feature === "similar") inputs = [show("seed")];
  else if (feature === "artists") inputs = [show("artist")];
  else if (feature === "path") inputs = [show("start"), show("end")];
  else if (feature === "alchemy") inputs = [show(mixKey(), `${state.mixOp === "ADD" ? "More" : "Less"} like: add ${state.mixKind === "song" ? "a song" : "an artist"}`)];
  else if (feature === "text") inputs = [queryEl];
  else if (feature === "instant") inputs = [pickers.instant.el];
  else inputs = [pickers.fingerprint.el];
  if (inputs.length !== slotEl.children.length || inputs.some((n, i) => slotEl.children[i] !== n)) slotEl.replaceChildren(...inputs);

  Object.values(pickers).forEach((p) => p.sync());
  playingBtn.hidden = !["similar", "artists", "alchemy", "path"].includes(feature);
  ideasBtn.hidden = !IDEA_TOOLS.includes(feature);
  ideasBtn.title = ideasShown(view) ? "Show 20 new ideas" : "Show ideas";
  ideasBtn.setAttribute("aria-label", ideasBtn.title);
  ideasBtn.disabled = view.busy;
  playingBtn.disabled = view.busy;
  playingBtn.textContent = feature !== "path" ? "Use playing" : state.picks.start ? "Playing as end" : "Playing as start";
  const idle = feature === "path" ? "Find path" : feature === "similar" || feature === "artists" ? "Find similar" : feature === "text" ? "Search" : feature === "instant" ? "Create" : feature === "alchemy" ? "Mix" : view.tracks ? "Regenerate" : "Generate";
  goBtn.firstElementChild.textContent = view.busy ? "…" : "↵";   // the words live in the tooltip
  goBtn.title = view.busy ? "Working…" : idle;
  goBtn.setAttribute("aria-label", goBtn.title);
  goBtn.disabled = view.busy || !ready(feature);
  goBtn.classList.toggle("is-busy", view.busy);
  toolbar.setView(FEATURES.find((f) => f.id === feature).label, String(feature === "artists" ? state.artistCount : state.length), "AudioMuse settings");

  const mix = feature === "alchemy" ? state.mix : [];
  toolbar.clearAllBtn.hidden = !mix.length;
  toolbar.ribbonScroll.replaceChildren(...mix.map((m) => {
    const text = `${m.op === "ADD" ? "More" : "Less"}: ${m.label}`;
    const b = h("button", { type: "button", class: "view-menu-opt is-active am-chip", text: `${text}  ✕`, title: `Remove ${m.label}`,
      onclick: () => { state.mix = state.mix.filter((x) => x !== m); render(); } });
    b.setAttribute("aria-label", `Remove ${text}`);
    return b;
  }));
  const found = view.tracks ? view.tracks.length : 0;
  toolbar.ribbon.querySelector(".result-count").textContent = found ? plural(found, feature === "artists" ? "artist" : "track") + (view.missing ? ` · ${view.missing} not in the library` : "") : "";
  toolbar.saveBtn.hidden = !found || feature === "artists" || view.busy;
}

// Every setting lives in the menu to the right of the input.
function renderMenu() {
  const feature = state.feature, artists = feature === "artists";
  const group = (title, options, value, pick) => [
    h("div", { class: "view-menu-title", text: title }),
    h("div", { class: "view-menu-seg", role: "group", "aria-label": title }, ...options.map(([v, text]) => {
      const b = h("button", { type: "button", class: "view-menu-opt" + (v === value ? " is-active" : ""), text, onclick: () => { pick(v); render(); menu.reposition(); } });
      b.setAttribute("aria-pressed", String(v === value));
      return b;
    })),
  ];
  const chosen = artists ? "artistCount" : "length";
  const parts = [
    ...group("Feature", FEATURES.map((f) => [f.id, f.label]), feature, (v) => { state.feature = v; Object.values(pickers).forEach((p) => p.close()); }),
    ...group(artists ? "Artists to find" : "Tracks to generate", (artists ? ARTIST_COUNTS : LENGTHS).map((n) => [n, String(n)]), state[chosen], (v) => { state[chosen] = v; }),
  ];
  if (artists) parts.push(...group("Songs to play or queue", LENGTHS.map((n) => [n, String(n)]), state.length, (v) => { state.length = v; }));
  if (feature === "alchemy") parts.push(
    ...group("Add as", [["ADD", "More like"], ["SUBTRACT", "Less like"]], state.mixOp, (v) => { state.mixOp = v; }),
    ...group("Pick", [["song", "Song"], ["artist", "Artist"]], state.mixKind, (v) => { state.mixKind = v; }));
  if (feature === "path") parts.push(ui.button({ label: "Swap start and end", tone: "ghost", size: "sm", disabled: !(state.picks.start || state.picks.end),
    onClick: () => { const { start, end } = state.picks; state.picks.start = end; state.picks.end = start; render(); } }));
  menuEl.replaceChildren(...parts);
}

function usePlayingHere() {
  const feature = state.feature;
  if (feature === "alchemy") usePlaying(mixKey(), addToMix);
  else if (feature === "path") usePlaying(state.picks.start ? "end" : "start", render);
  else usePlaying(feature === "artists" ? "artist" : "seed", run);
}

async function savePlaylist() {
  const view = current(), ids = (view.tracks || []).map((t) => t.id);
  if (!ids.length) return;
  const name = await ui.prompt({ title: "Save as playlist", label: `Name (${plural(ids.length, "track")})`, value: TEXTS[state.feature].title(view).slice(0, 120), confirmLabel: "Save" });
  if (!name) return;
  try {
    const r = await window.GM.api.post("/api/playlists", { name, public: false, track_ids: ids });
    ui.toast(`Saved “${r.playlist.name}”.`, { kind: "ok", action: { label: "Open", onClick: () => { window.GM.viewState.set("playlists", { activeId: r.playlist.id }); location.hash = "#playlists"; } } });
  } catch (err) {
    ui.toast(err.message || "Couldn't save the playlist.", { kind: "error" });
  }
}

function addToMix() {
  const type = state.mixKind, key = type === "song" ? "mixSong" : "mixArtist", item = state.picks[key];
  state.picks[key] = null;
  if (!item) return;
  const id = type === "song" ? item.id : item.name;
  if (!id) { ui.toast("That track has no artist."); return; }
  const rest = state.mix.filter((m) => !(m.type === type && m.id === id));   // picking it again moves it
  if (rest.length >= MAX_MIX) { ui.toast(`A mix holds up to ${MAX_MIX} songs and artists.`); return; }
  state.mix = [...rest, { id, type, op: state.mixOp, label: type === "song" ? window.GM.trackTitle(item) : item.name }];
  render();
}

// Whether the feature has what it needs to run.
function ready(feature) {
  const { seed, start, end, artist } = state.picks;
  if (feature === "artists") return !!artist;
  if (feature === "alchemy") return state.mix.some((m) => m.op === "ADD");
  if (feature === "similar") return !!seed;
  if (feature === "path") return !!start && !!end && start.id !== end.id;
  if (feature === "text") return !!state.query.trim();
  if (feature === "instant") return !!state.ask.trim();
  return true;
}

// What each feature says around its results.
const TEXTS = {
  instant: {
    idle: "Describe the playlist you want, then press ↵. A song count in your request overrides the menu setting.",
    busy: "AudioMuse's AI is building the playlist. This can take a few minutes…",
    none: "No tracks matched. Try naming a genre or artist from your library, or loosen the request.",
    title: (v) => v.query,
  },
  alchemy: {
    idle: "Add at least one song or artist under “More like”, subtract any you want to steer away from, then press ↵.",
    busy: "Mixing…",
    none: "AudioMuse found nothing for this mix. Try removing something from “Less like”.",
    title: () => "Your mix",
  },
  artists: {
    idle: "Pick an artist to find the ones that sound like them.",
    busy: "Looking for similar artists…",
    none: "AudioMuse found no similar artists.",
    title: (view) => `Artists like ${view.artist.name}`,
  },
  path: {
    idle: "Pick two different songs. AudioMuse fills in a gradual route from the first to the second.",
    busy: "Finding a path…",
    none: "AudioMuse found no path between these songs.",
    title: (view) => `From ${window.GM.trackTitle(view.ends.start)} to ${window.GM.trackTitle(view.ends.end)}`,
  },
  fingerprint: {
    idle: "A playlist of tracks that sound like what you play most.",
    busy: "AudioMuse is building your fingerprint. This can take a minute.",
    none: "AudioMuse returned nothing. It needs some listening history in Navidrome first.",
    title: () => "Your fingerprint",
  },
  similar: {
    idle: "Pick a song to find the tracks that sound like it.",
    busy: "Looking for similar songs…",
    none: "AudioMuse found no similar songs.",
    title: (view) => `Similar to ${window.GM.trackTitle(view.seed)}`,
  },
  text: {
    idle: "Describe a mood, instruments or a genre, in English for the best matches.",
    busy: "Searching by sound…",
    none: "AudioMuse found nothing for that description.",
    title: (view) => `Results for “${view.query}”`,
  },
};

// Ideas for the two text boxes (Instant Playlist: prompts; Text Search: queries). The list is kept per tool: Ideas shows it (fetching 20 the first
// time), Ideas again while it is on screen replaces it with 20 new ones. Running a search hides it, Ideas brings the same list back.
// Picking one fills the box (state.ask / state.query) so it can be edited before it is sent.
const IDEA_TOOLS = ["instant", "text"];
const ideasShown = (view) => !!(view.prompts && view.open && !view.tracks && !view.busy && !view.error);

async function showIdeas() {
  const tool = state.feature, view = state[tool];
  if (!IDEA_TOOLS.includes(tool) || view.busy) return;
  if (view.prompts && !ideasShown(view)) {       // hidden by a search or an error: bring the list back as it was
    view.tracks = null; view.missing = 0; view.error = ""; view.open = true;
    render();
    return;
  }
  try {
    const data = await window.GM.api.get(`/api/audiomuse/prompts?kind=${tool}&count=20`);
    if (state[tool] !== view || view.busy) return;
    view.tracks = null; view.missing = 0; view.error = ""; view.prompts = data.prompts; view.pick = -1; view.open = true;
    render();
  } catch (err) {
    ui.toast(err.message || "Could not get ideas.", { kind: "error" });
  }
}

function pickIdea(tool, view, i) {
  const input = pickers[tool].el.querySelector("input");
  const key = tool === "instant" ? "ask" : "query";
  state[key] = view.prompts[i]; view.pick = i;
  input.value = state[key];
  pickers[tool].sync();
  goBtn.disabled = view.busy || !ready(tool);
  resultsEl.querySelectorAll(".am-idea").forEach((b, n) => { b.classList.toggle("is-picked", n === i); b.setAttribute("aria-pressed", String(n === i)); });
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function renderIdeas(tool, view) {
  const list = h("div", { class: "am-ideas-list" }, ...view.prompts.map((text, i) => h("button", { type: "button", class: "am-idea" + (i === view.pick ? " is-picked" : ""), "aria-pressed": String(i === view.pick), text, onclick: () => pickIdea(tool, view, i) })));
  resultsEl.replaceChildren(h("div", { class: "am-ideas" },
    h("div", { class: "am-ideas-head" }, h("h2", { class: "pl-title", text: tool === "instant" ? "Prompt ideas" : "Search ideas" }),
      h("div", { class: "am-ideas-hint", text: "Pick one to put it in the box, edit it if you like, then press ↵. Press Ideas again for 20 new ones." })),
    list));
}

function renderResults() {
  const view = current();
  const texts = TEXTS[state.feature];
  if (view.error) {
    resultsEl.innerHTML = ui.emptyState("!", esc(view.error));
    resultsEl.firstElementChild.append(h("div", {}, ui.button({ label: "Check AudioMuse again", tone: "soft", size: "sm", onClick: redetect })));
    return;
  }
  if (IDEA_TOOLS.includes(state.feature) && ideasShown(view)) { renderIdeas(state.feature, view); return; }
  const tracks = view.tracks;
  if (!tracks || !tracks.length) {
    const text = view.busy ? texts.busy : !tracks ? texts.idle
      : view.missing ? `None of AudioMuse's ${plural(view.missing, state.feature === "artists" ? "artist" : "track")} are in the library. Reload the library; if that does not help, AudioMuse is analysing a different Navidrome.`
      : texts.none;
    resultsEl.innerHTML = ui.emptyState(ui.glyph("note"), esc(text));
    return;
  }
  if (state.feature === "artists") { renderArtists(view); return; }
  const actions = window.GM.controls.playActions({ onPlay: () => playAll(false), onShuffle: () => playAll(true), onQueue: addToQueue });
  if (state.feature === "path") actions.querySelector(".play-actions-shuffle").remove();   // the order is the point of a path
  actions.append(window.GM.playlistPicker.button({ getTrackIds: () => tracks.map((t) => t.id) }));
  const head = h("div", { class: "pl-head" },
    h("div", { class: "pl-head-text" },
      h("h2", { class: "pl-title", text: texts.title(view) })),
    h("div", { class: "pl-actions" }, actions));
  const host = h("div", { class: "pl-tracks-host", html: `
    <table class="tracks-table pl-tracks">
      <thead><tr><th class="play-col"></th><th>Title</th><th>Artist</th><th>Album</th><th>Year</th><th>Genres</th><th></th></tr></thead>
      <tbody>${tracks.map(rowHtml).join("")}</tbody>
    </table>` });
  resultsEl.replaceChildren(head, host);
  if (typeof trackCache !== "undefined") tracks.forEach((t) => trackCache.set(t.id, t));   // the ⋯ panel reads from it
  window.GM.player.refresh();
}

function history() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || "{}") || {}; } catch (_) { return {}; }
}

// An AudioMuse addition is kept with the settings that made it, not only its tracks.
function savedElement() {
  const feature = state.feature, view = current();
  const name = FEATURES.find((f) => f.id === feature).label;
  const picks = {};
  for (const k of ["seed", "start", "end", "artist"]) picks[k] = state.picks[k];
  return { kind: "audiomuse", label: view.tracks ? `${name}: ${TEXTS[feature].title(view)}` : name,
    spec: { feature, picks, mix: state.mix, query: state.query, ask: state.ask, length: state.length, artistCount: state.artistCount } };
}

function remember(tool, view) {
  if (!view.tracks || !view.tracks.length) return;
  const picks = {};
  for (const k of ["seed", "start", "end", "artist"]) picks[k] = state.picks[k];
  const mix = tool === "alchemy" ? state.mix : [];
  const entry = { at: Date.now(), title: mix.length ? mix.map((m) => `${m.op === "ADD" ? "+" : "−"} ${m.label}`).join(", ") : TEXTS[tool].title(view),
    picks, mix, query: view.query, missing: view.missing,
    ...(tool === "artists" ? { artists: view.tracks } : { ids: view.tracks.map((t) => t.id) }) };
  const all = history();
  all[tool] = [entry, ...(all[tool] || [])].slice(0, HISTORY_MAX);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(all)); } catch (_) {}
}

function forget(tool, at) {
  const all = history();
  all[tool] = (all[tool] || []).filter((e) => e.at !== at);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(all)); } catch (_) {}
}

// The dropdown shown while a focused box is empty. Picking a row brings that result back without asking AudioMuse again.
function showHistory(sp, tool) {
  const list = history()[tool] || [];
  if (!list.length) { sp.close(); return; }
  sp.open = true;
  sp.nextSeq();
  sp.reset();
  sp.show(`<div class="suggest-title">History</div>` + list.map((e) => {
    const i = sp.add({ history: e, tool });
    const n = (e.ids || e.artists).length;
    return `<div class="suggest-item" role="option" id="am-hs-${tool}-${i}" data-idx="${i}">
      <span class="suggest-name">${esc(e.title)}</span>
      <span class="suggest-sub">${esc(`${plural(n, e.ids ? "track" : "artist")} · ${new Date(e.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`)}</span>
      <button type="button" class="am-del" tabindex="-1" title="Remove from history (Delete)" aria-label="Remove ${esc(e.title)} from history">×</button></div>`;
  }).join(""));
}

async function restore({ history: e, tool }) {
  try {
    let tracks = e.artists;
    if (e.ids) {
      const found = await window.GM.api.get(`/api/tracks/by-ids?${e.ids.map((id) => `id=${encodeURIComponent(id)}`).join("&")}`);
      const byId = new Map(found.map((t) => [t.id, t]));
      tracks = e.ids.map((id) => byId.get(id)).filter(Boolean);
    }
    if (!root) return;
    Object.assign(state.picks, e.picks);
    if (tool === "alchemy") state.mix = e.mix;
    if (tool === "text") state.query = e.query;
    if (tool === "instant") { state.ask = e.query; pickers.instant.el.querySelector("input").value = e.query; }
    if (queryEl && tool === "text") queryEl.querySelector("input").value = e.query;
    Object.assign(state[tool], { tracks, missing: e.missing, error: "", seed: e.picks.seed, artist: e.picks.artist, ends: { start: e.picks.start, end: e.picks.end }, query: e.query });
    render();
  } catch (err) {
    ui.toast(err.message || "Couldn't reopen that result.", { kind: "error" });
  }
}

// A suggestion popup under `input`. search() fills it; history rows are handled here.
function dropdown(input, { search, pick, enter }) {
  const popup = h("div", { class: "suggest-popup", role: "listbox" });
  document.body.append(popup);   // position:fixed, placed under the box
  const sp = window.GM.suggestPopup.create({ input, popup, place: (p) => window.GM.suggestPopup.placeFixed(p, input) });
  // Left/right move the text cursor, not the highlight. Must be added before sp.bind's own key handler.
  input.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.stopImmediatePropagation(); });
  // Removing a row must not also open it, so these run before sp.bind's handlers.
  const drop = (item) => { forget(item.tool, item.history.at); showHistory(sp, item.tool); };
  popup.addEventListener("click", (e) => {
    const x = e.target.closest(".am-del");
    if (!x) return;
    e.stopImmediatePropagation();
    drop(sp.entryAt(x.closest(".suggest-item")));
  });
  input.addEventListener("keydown", (e) => {
    const item = sp.open && sp.index >= 0 && sp.flat[sp.index];
    if (e.key === "Delete" && !input.value && item && item.history) { e.preventDefault(); drop(item); }
  });
  sp.bind({ open: search, back() {}, expand() {}, enterIdle: enter, close: () => sp.close(),
    pick: (item) => { if (!item) return; sp.close(); input.blur(); if (item.history) restore(item); else pick(item); } });
  input.addEventListener("focus", () => { input.select(); if (!input.value) search(); });
  input.addEventListener("click", () => { if (!input.value && !sp.open) search(); });
  // A tap outside closes the list. Blur alone is not enough: phones often keep the focus when plain page is tapped.
  const outside = (e) => {
    if (popup.contains(e.target) || input.closest(".am-box").contains(e.target)) return;
    sp.close();
    if (document.activeElement === input) input.blur();
  };
  document.addEventListener("pointerdown", outside, true);
  const move = () => sp.reposition();
  window.addEventListener("resize", move);
  window.addEventListener("scroll", move, true);
  return { sp, destroy() { sp.close(); popup.remove(); document.removeEventListener("pointerdown", outside, true); window.removeEventListener("resize", move); window.removeEventListener("scroll", move, true); } };
}

// Whether a tool's results area has anything for the box's × to clear.
const hasResults = (tool) => !!(state[tool].tracks || state[tool].busy || state[tool].error);

// Empties a tool's results (never the playback queue). A fresh object, so an answer still on its way is dropped.
function clearResults(tool) { state[tool] = blank(); }

// The "?" and "×" at the right end of an input box.
function boxButtons(name, onClear) {
  const make = (cls, text, label, onclick) => {
    const b = h("button", { type: "button", class: cls, title: label, "aria-label": label, text, onclick });
    b.addEventListener("mousedown", (e) => e.preventDefault());   // the input keeps the focus
    return b;
  };
  return {
    help: make("am-help", "?", "Help for this tool", () => { location.hash = `#help-${HELP[state.feature]}`; }),
    clear: make("clear-x", "×", `Clear ${name}`, onClear),
  };
}

// A free-text box (or a read-only one, for tools that take no input) with that tool's history under it.
function textBox(tool, key, placeholder, onEnter) {
  const input = h("input", { type: "text", placeholder, "aria-label": placeholder, maxlength: "300", autocomplete: "off", enterkeyhint: "search", role: "combobox" });
  input.readOnly = !key;
  if (key) input.value = state[key];
  const d = dropdown(input, { search: () => (input.value ? d.sp.close() : showHistory(d.sp, tool)), pick() {}, enter: () => { d.sp.close(); if (onEnter) { input.blur(); onEnter(); } } });
  const { help, clear } = boxButtons("the box and results", () => {
    if (key) { state[key] = ""; input.value = ""; }
    clearResults(tool);
    d.sp.close();
    render();
    if (key) input.focus();
  });
  const sync = () => clear.classList.toggle("show", !!input.value || hasResults(tool));
  if (key) input.addEventListener("input", () => {
    state[key] = input.value;
    sync();
    goBtn.disabled = current().busy || !ready(state.feature);
    if (input.value) d.sp.close(); else showHistory(d.sp, tool);
  });
  return { el: h("div", { class: "search-box am-box" }, input, help, clear), sync, destroy: d.destroy, close: () => d.sp.close() };
}

// What a picker searches, and how it shows a row and the chosen item.
const SONG_KIND = {
  placeholder: "Search a song",
  empty: "No matching songs.",
  fetch: async (q) => (await window.GM.api.get(`/api/tracks?search=${encodeURIComponent(q)}&page_size=${SEARCH_MAX}`)).tracks,
  label: (t) => [window.GM.trackTitle(t), t.artist].filter(Boolean).join(" — "),
  name: (t) => window.GM.trackTitle(t),
  sub: (t) => [t.artist, t.album].filter(Boolean).join(" — "),
};
const ARTIST_KIND = {
  placeholder: "Search an artist",
  empty: "No matching artists.",
  fetch: async (q) => (await window.GM.api.get(`/api/artists/suggest?q=${encodeURIComponent(q)}&limit=${SEARCH_MAX}`)).artists.items,
  label: (a) => a.name,
  name: (a) => a.name,
  sub: (a) => (a.count ? plural(a.count, "album") : ""),
};
const songPicker = (key, name, onPick) => picker(key, name, onPick, SONG_KIND);

// The search box of the other features: the app's suggestion popup over the library's own search.
function picker(key, name, onPick, kind) {
  const label = (t) => (t ? kind.label(t) : "");
  const input = h("input", { type: "text", placeholder: name, "aria-label": name, autocomplete: "off", spellcheck: "false", role: "combobox" });
  const tool = key.startsWith("mix") ? "alchemy" : key === "start" || key === "end" ? "path" : key === "seed" ? "similar" : "artists";
  const { help, clear } = boxButtons(`${name} and results`, () => {
    state.picks[key] = null; input.value = ""; shown = null; clearResults(tool); sp.close(); render(); input.focus(); search();
  });
  const el = h("div", { class: "search-box am-box" }, input, help, clear);
  let shown = null;
  const sync = () => clear.classList.toggle("show", !!shown || !!input.value || hasResults(tool));

  async function search() {
    const q = input.value.trim();
    if (!q) { showHistory(sp, tool); return; }
    sp.open = true;
    const seq = sp.nextSeq();
    let rows = [];
    try { rows = await kind.fetch(q); }
    catch (err) { console.warn("AudioMuse tab search failed:", err); }
    if (sp.stale(seq)) return;
    sp.reset();
    const html = rows.map((t) => {
      const i = sp.add(t);
      return `<div class="suggest-item" role="option" id="am-sg-${key}-${i}" data-idx="${i}">
        <span class="suggest-name">${window.GM.suggestPopup.highlight(kind.name(t), q)}</span>
        <span class="suggest-sub">${esc(kind.sub(t))}</span></div>`;
    }).join("");
    sp.show(html || `<div class="suggest-empty">${kind.empty}</div>`);
  }

  const d = dropdown(input, { search, pick: (t) => { state.picks[key] = t; onPick(); }, enter() {} });
  const sp = d.sp;
  input.addEventListener("input", () => { sync(); sp.schedule(search, 200); });
  input.addEventListener("blur", () => { sp.close(); input.value = label(shown); });

  return {
    el, input, sync,
    show(t) { shown = t; if (document.activeElement !== input) input.value = label(t); sync(); },
    close: () => sp.close(),
    destroy: d.destroy,
  };
}

async function usePlaying(key, then) {
  const id = window.GM.player.currentId();
  if (!id) { return; }
  try {
    const [t] = await window.GM.api.get(`/api/tracks/by-ids?id=${encodeURIComponent(id)}`);
    if (!t) { ui.toast("The playing track is not in the library cache."); return; }
    state.picks[key] = /artist$/i.test(key) ? { name: t.artist || t.album_artist } : t;
    then();
  } catch (err) {
    ui.toast(err.message || "Couldn't read the playing track.", { kind: "error" });
  }
}

// The Artists tab's card (same classes, so it looks and behaves the same), with play and queue only.
function renderArtists(view) {
  const actions = window.GM.controls.playActions({ onPlay: () => useArtistSongs(view, actions, playList), onQueue: () => useArtistSongs(view, actions, queueList) });
  actions.querySelector(".play-actions-shuffle").remove();   // the songs are already picked at random
  const head = h("div", { class: "pl-head am-artists-head" }, h("div", { class: "pl-head-text" },
    h("h2", { class: "pl-title", text: TEXTS.artists.title(view) })),
    h("div", { class: "pl-actions" }, actions));
  const grid = h("div", { class: "album-grid artist-grid", html: view.tracks.map(artistCard).join("") });
  resultsEl.replaceChildren(head, h("div", { class: "am-grid-host" }, grid));
}

// A fresh random pick on every press, from the seed artist and the ones listed.
async function useArtistSongs(view, actions, then) {
  actions.setDisabled(true);
  try {
    const artists = [view.artist.name, ...view.tracks.map((a) => a.artist)];
    const { track_ids: ids } = await window.GM.api.post(`/api/audiomuse/artist-songs?count=${state.length}`, { artists });
    if (!ids.length) ui.toast("No songs found for these artists.");
    else await then(ids);
  } catch (err) {
    ui.toast(err.message || "Couldn't pick songs from these artists.", { kind: "error" });
  } finally {
    actions.setDisabled(false);
  }
}

function artistCard(a) {
  const fallback = `/api/tracks/${encodeURIComponent(a.cover_track_id)}/cover?size=400`;
  const src = a.image_art ? `/api/artists/image?art=${encodeURIComponent(a.image_art)}&size=400` : fallback;
  const q = window.GM.controls.queueButtonHTML;
  return `
    <div class="album-card artist-card" data-artist="${esc(a.artist)}" data-artist-id="${esc(a.artist_id || "")}">
      <div class="album-card-art">
        <img src="${src}" loading="lazy" alt="">
        ${window.GM.controls.playPauseButtonHTML({ extraClass: "album-card-play" })}
        <div class="album-card-tray"><div class="album-card-tray-side">${q("add")}${q("next")}</div></div>
      </div>
      <div class="album-card-info">
        <div class="album-card-title"><span class="album-card-title-text">${esc(a.artist)}</span></div>
        <div class="album-card-artist">${esc(`${plural(a.albums, "album")} · ${plural(a.track_count, "track")}`)}</div>
        <div class="artist-card-genres">${esc((a.genres || []).slice(0, 3).join(" · "))}</div>
      </div>
    </div>`;
}

async function onArtistClick(ev, card) {
  const name = card.dataset.artist;
  const act = ev.target.closest(".album-card-act");
  const play = ev.target.closest(".album-card-play");
  if (isTouch && card.dataset.revealed !== "true") {     // first tap shows the card's buttons, as on the Artists tab
    resultsEl.querySelectorAll(".artist-card[data-revealed]").forEach((c) => delete c.dataset.revealed);
    card.dataset.revealed = "true";
    return;
  }
  if (!act && !play) { window.GM.detail.open("artist", { artist: name, artistId: card.dataset.artistId }); return; }
  const mode = play ? "replace" : act.dataset.act === "add" ? "add" : "next";
  try {
    const res = await window.GM.api.post("/api/queue/play-artists", { artists: [name], mode, source: "artist" });
    if (play && res.started_track) window.GM.player.startTrack(res.started_track);
  } catch (err) {
    ui.toast(err.message || "Couldn't play or queue that artist.", { kind: "error" });
  }
}

// AudioMuse answers with names; the cards come from the library's artist list, in AudioMuse's order.
async function findArtists(name, count) {
  const { artists: names } = await window.GM.api.get(`/api/audiomuse/similar-artists?artist=${encodeURIComponent(name)}&count=${count}`);
  if (!names.length) return { tracks: [], missing: 0 };
  const data = await window.GM.api.get(`/api/artists?page_size=500&${names.map((n) => `artist=${encodeURIComponent(n)}`).join("&")}`);
  const byName = new Map(data.artists.map((a) => [a.artist.toLowerCase(), a]));
  const rows = names.map((n) => byName.get(n.toLowerCase())).filter(Boolean);
  return { tracks: rows, missing: names.length - rows.length };
}

// Same cells as the Playlists tracklist, so genres.css lays it out the same way on desktop and phone.
function rowHtml(t, i) {
  const E = window.GM.entityLink;
  const sub = [E.trackArtist(t), t.album ? E.trackAlbum(t, window.GM.albumLabel(t)) : ""].filter(Boolean).join(" — ");
  return `
    <tr data-id="${esc(t.id)}">
      <td class="play-col">${window.GM.controls.trackIndexHTML({ id: t.id, title: t.track, number: i + 1 })}</td>
      <td class="track-name">${esc(window.GM.trackTitle(t))}<div class="track-meta-mobile">${sub}</div></td>
      <td class="meta">${E.trackArtist(t)}</td>
      <td class="meta">${E.trackAlbum(t)}</td>
      <td class="meta">${esc(t.year ?? "")}</td>
      <td>${ui.chips(t.genres, "", true)}</td>
      <td><div class="row-actions"><button type="button" class="row-menu-btn" title="More" aria-label="More">${ui.icon("more")}</button></div></td>
    </tr>`;
}

async function run() {
  const feature = state.feature, view = state[feature], { seed, start, end, artist } = state.picks, query = (feature === "instant" ? state.ask : state.query).trim(), length = state.length;
  if (view.busy || !ready(feature)) return;
  view.busy = true; view.error = "";
  render();
  try {
    const data = feature === "alchemy" ? await window.GM.api.post(`/api/audiomuse/alchemy?count=${length}`, { items: state.mix.map(({ id, type, op }) => ({ id, type, op })) })
      : feature === "artists" ? await findArtists(artist.name, state.artistCount)
      : feature === "path" ? await window.GM.api.get(`/api/audiomuse/path?start_id=${encodeURIComponent(start.id)}&end_id=${encodeURIComponent(end.id)}&count=${length}`)
      : feature === "similar" ? await window.GM.api.get(`/api/audiomuse/similar?track_id=${encodeURIComponent(seed.id)}&count=${length}`)
      : feature === "text" ? await window.GM.api.post(`/api/audiomuse/text-search?count=${length}`, { query })
      : feature === "instant" ? await window.GM.api.post(`/api/audiomuse/instant?count=${length}`, { query })
      : await window.GM.api.post(`/api/audiomuse/fingerprint?count=${length}`);
    if (state[feature] !== view) return;   // cleared while waiting
    view.open = false;
    view.tracks = data.tracks; view.missing = data.missing; view.seed = seed; view.query = query; view.ends = { start, end }; view.artist = artist;
    remember(feature, view);
  } catch (err) {
    console.warn(`AudioMuse ${feature} failed:`, err);
    if (state[feature] !== view) return;
    if (view.tracks) ui.toast(err.message || "AudioMuse is not answering.", { kind: "error", ms: 7000 });   // keep the old list
    else view.error = err.message || "AudioMuse is not answering.";
  }
  view.busy = false;
  render();
}

async function redetect() {
  try {
    await window.GM.api.post("/api/audiomuse/redetect", {});
    current().error = "";
  } catch (err) {
    ui.toast("AudioMuse is still not answering.", { kind: "error" });
  }
  render();
}

function onClick(ev) {
  const card = ev.target.closest(".artist-card");
  if (card) { onArtistClick(ev, card); return; }
  const menu = ev.target.closest(".row-menu-btn");
  if (menu) { window.openDetailPanel(menu.closest("tr").dataset.id); return; }
  const idx = ev.target.closest(".track-index");
  if (idx) playFrom(idx.dataset.id);
}

function onKey(ev) {
  const idx = (ev.key === "Enter" || ev.key === " ") && ev.target.closest(".track-index");
  if (idx) { ev.preventDefault(); playFrom(idx.dataset.id); }
}

function playFrom(id) {
  if (window.GM.player.currentId() === id) { document.getElementById("pPlayPause").click(); return; }
  const list = current().tracks;
  const t = list.find((x) => x.id === id);
  if (t) window.GM.player.play(t, { queue: list.map((x) => x.id), source: "audiomuse", element: savedElement() });
}

async function playAll(shuffle) {
  const order = current().tracks.map((t) => t.id);
  if (shuffle) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
  }
  await playList(order);
}

const addToQueue = () => queueList(current().tracks.map((t) => t.id));

async function playList(ids) {
  try {
    const [first] = await window.GM.api.get(`/api/tracks/by-ids?id=${encodeURIComponent(ids[0])}`);
    if (first) window.GM.player.play(first, { queue: ids, source: "audiomuse", element: savedElement() });
  } catch (err) {
    ui.toast(err.message || "Couldn't start playback.", { kind: "error" });
  }
}

async function queueList(ids) {
  try {
    await window.GM.queue.add(ids, { source: "audiomuse", element: savedElement() });
  } catch (err) {
    ui.toast(err.message || "Couldn't add to the queue.", { kind: "error" });
  }
}
