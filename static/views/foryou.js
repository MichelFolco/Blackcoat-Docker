// Explore > For you. Shelves built from the user's own library (see docs/FORYOU.md, app/foryou/).
// The server owns what each shelf shows and the user's layout; this file draws it:
//   GET  /api/foryou/page             every enabled shelf; AudioMuse shelves come back "pending"
//   GET  /api/foryou/shelf/{id}       one shelf built now (?refresh=true picks again); pending ones are filled in one by one,
//                                     in page order, so each shelf sees what the ones above it show
//   POST /api/foryou/station          start a DJ station
//   GET  /api/foryou/catalog, /layout, PUT /layout, POST /layout/reset      the Customize drawer
// A shelf is drawn by its `template` (albums | artists | mixes | tracks | stations | links); nothing here is per shelf type.
const { escapeHtml: esc, api, ui, h } = window.GM;

let body = null, token = 0, shelves = new Map(), settings = { hide_empty: true }, drawer = null, cust = null, saveTimer = 0;
const runs = new Map();   // shelf id -> a clustering run being followed: { timer, startedAt, sawRunning, errors, state, parts }

const hour = () => new Date().getHours();
const coverUrl = (id, size = 400) => `/api/tracks/${encodeURIComponent(id)}/cover?size=${size}`;
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const ROT = { D: "Changes daily", S: "Changes as you play", E: "Follows what you play", F: "Always the same", C: "Made by AudioMuse" };
const MIX_GLYPH = { stations: "waves", links: "compass" };

export function mount(root) {
  unmount();
  const my = ++token;
  const customize = ui.button({ label: "Customize", icon: ui.glyph("settings"), onClick: () => openCustomize() });
  const page = ui.page(root, { title: "For you", subtitle: "Picked from your own library. Most shelves change daily.", actions: [customize] });
  body = page.body;
  body.classList.add("fy-page");
  body.addEventListener("click", onClick);
  body.addEventListener("keydown", onKey);
  load(my);
}

export function unmount() {
  token++;
  clearTimeout(saveTimer);
  for (const r of runs.values()) clearTimeout(r.timer);
  runs.clear();
  if (drawer) { drawer.overlay.remove(); drawer = null; }
  cust = null; body = null; shelves = new Map();
}

// ---- page ------------------------------------------------------------------------------------------

async function load(my) {
  body.innerHTML = "";
  body.append(skeleton("Loading…"));
  let data;
  try {
    data = await api.get(`/api/foryou/page?hour=${hour()}`);
  } catch (err) {
    if (my !== token) return;
    body.innerHTML = "";
    body.append(h("div", { class: "fy-note fy-note--error" }, h("div", { text: err.message || "Could not load the page." }),
      ui.button({ label: "Try again", onClick: () => load(my) })));
    return;
  }
  if (my !== token) return;
  settings = data.settings || settings;
  shelves = new Map(data.shelves.map((s) => [s.id, s]));
  body.innerHTML = "";
  for (const s of data.shelves) { const el = sectionEl(s); if (el) body.append(el); }
  checkEmpty();
  window.GM.player && window.GM.player.refresh();
  fillPending(my);
  resumeRun(my);
}

async function fillPending(my) {
  for (const s of [...shelves.values()]) {
    if (s.status !== "pending") continue;
    if (my !== token) return;
    let next;
    try {
      next = await api.get(`/api/foryou/shelf/${encodeURIComponent(s.id)}?hour=${hour()}`);
    } catch (err) {
      next = { ...s, status: "error", message: err.message || "This shelf could not be built." };
    }
    if (my !== token) return;
    apply(next);
  }
}

function apply(s) {
  shelves.set(s.id, s);
  const old = body && body.querySelector(`[data-shelf="${CSS.escape(s.id)}"]`);
  const el = sectionEl(s);
  if (old && el) old.replaceWith(el);
  else if (old) old.remove();
  checkEmpty();
  window.GM.player && window.GM.player.refresh();
}

function checkEmpty() {
  if (!body) return;
  const had = body.querySelector(".fy-empty");
  if (body.querySelector(".fy-shelf")) { if (had) had.remove(); return; }
  if (!had) body.append(h("div", { class: "fy-empty", html: ui.emptyState(ui.glyph("sparkle"), "Nothing to show yet. Open Customize to add shelves, or play some music and come back.") }));
}

async function refreshShelf(id) {
  const old = body.querySelector(`[data-shelf="${CSS.escape(id)}"]`);
  if (old) old.setAttribute("aria-busy", "true");
  try {
    apply(await api.get(`/api/foryou/shelf/${encodeURIComponent(id)}?hour=${hour()}&refresh=true`));
  } catch (err) {
    if (old) old.removeAttribute("aria-busy");
    ui.toast(err.message || "Could not refresh this shelf.", { kind: "error" });
  }
}

// ---- AudioMuse clustering (the refresh of the AudioMuse playlists shelf) ----------------------------------------
// The refresh button starts AudioMuse's clustering and follows it every 3 s: a progress bar and AudioMuse's own status line
// replace nothing, they sit above the shelf. AudioMuse does the work, so leaving the page is fine: load() finds a run in
// progress again. A run counts as finished when AudioMuse is idle after it was seen running (or 20 s after the start).

const RUN_POLL_MS = 3000, RUN_GRACE_MS = 20000;

function runPanel(id) {
  const run = runs.get(id);
  const bar = ui.progress({ value: null });
  const parts = {
    title: h("span", { class: "fy-run-title", text: "AudioMuse is clustering your library" }),
    pct: h("span", { class: "fy-run-pct" }),
    bar,
    msg: h("div", { class: "fy-run-msg", text: "Starting…" }),
  };
  const el = h("div", { class: "fy-run", "data-run": id, role: "status", "aria-live": "polite" },
    h("div", { class: "fy-run-top" }, parts.title, parts.pct), bar, parts.msg,
    h("div", { class: "fy-run-wait", text: "This takes a while, from several minutes to much longer on a large library. Please be patient. AudioMuse does the work, so you can leave this page; the playlists update when it is done." }));
  run.parts = parts;
  paintRun(id);
  return el;
}

function paintRun(id) {
  const run = runs.get(id);
  if (!run || !run.parts) return;
  const st = run.state || {};
  const known = st.progress != null && st.state === "running";
  run.parts.bar.setValue(known ? st.progress / 100 : null);
  run.parts.pct.textContent = known ? `${st.progress}%` : "";
  run.parts.msg.textContent = st.message || (st.state === "running" ? "Working…" : "Starting…");
}

function redraw(id) {
  const s = shelves.get(id);
  const old = body && body.querySelector(`[data-shelf="${CSS.escape(id)}"]`);
  if (!s || !old) return;
  const el = sectionEl(s);
  if (el) old.replaceWith(el); else old.remove();
}

function followRun(id, state) {
  runs.set(id, { timer: 0, startedAt: Date.now(), sawRunning: !!state, errors: 0, state: state || { state: "starting" }, parts: null });
  redraw(id);
  const my = token;
  runs.get(id).timer = setTimeout(() => pollRun(id, my), RUN_POLL_MS);
}

async function startRun(s) {
  if (runs.has(s.id)) return;
  const ok = await ui.confirm({ title: "Make new AudioMuse playlists?",
    message: "AudioMuse will cluster your whole library by sound and write new automatic playlists. This takes a while, from several minutes to much longer on a large library. You can leave this page while it works.",
    confirmLabel: "Start" });
  if (!ok || runs.has(s.id)) return;
  try {
    await api.post("/api/foryou/clustering/start", {});
  } catch (err) {
    ui.toast(err.message || "Could not start AudioMuse's clustering.", { kind: "error" });
    return;
  }
  followRun(s.id, null);     // an already running clustering (409) is followed the same way
}

async function resumeRun(my) {
  const s = [...shelves.values()].find((x) => x.refresh && x.status !== "unavailable");
  if (!s) return;
  try {
    const st = await api.get("/api/foryou/clustering");
    if (my === token && st.state === "running" && !runs.has(s.id)) followRun(s.id, st);
  } catch { /* AudioMuse not answering: the shelf simply shows no progress */ }
}

async function pollRun(id, my) {
  const run = runs.get(id);
  if (!run || my !== token) return;
  const again = () => { const r = runs.get(id); if (r && my === token) r.timer = setTimeout(() => pollRun(id, my), RUN_POLL_MS); };
  const expectEnd = run.sawRunning || Date.now() - run.startedAt > RUN_GRACE_MS;
  let st;
  try {
    st = await api.get(`/api/foryou/clustering?final=${expectEnd}`);
  } catch (err) {
    if (my !== token || !runs.has(id)) return;
    if (++run.errors >= 5) return endRun(id, "failed", err.message || "AudioMuse stopped answering.");
    return again();
  }
  if (my !== token || !runs.has(id)) return;
  run.errors = 0;
  if (st.state === "running") { run.sawRunning = true; run.state = st; paintRun(id); return again(); }
  if (st.state === "busy") return endRun(id, "failed", `AudioMuse is busy with ${st.busy_with}. Try again when it has finished.`);
  if (st.state === "failed") return endRun(id, "failed", st.message);
  if (st.state === "done" || (st.state === "idle" && expectEnd)) return endRun(id, "done");
  run.state = st; paintRun(id); again();       // idle, not yet seen running: AudioMuse is still picking the job up
}

async function endRun(id, outcome, message) {
  const my = token;
  runs.delete(id);
  if (outcome === "failed") ui.toast(message || "AudioMuse's clustering failed.", { kind: "error" });
  try {
    const next = await api.get(`/api/foryou/shelf/${encodeURIComponent(id)}?hour=${hour()}`);
    if (my === token) { apply(next); if (outcome === "done") ui.toast("AudioMuse made new playlists."); }
  } catch {
    if (my === token) redraw(id);
  }
}

// ---- drawing a shelf -----------------------------------------------------------------------------------

function skeleton(label) {
  return h("div", { class: "fy-skel", "aria-label": label }, ...[0, 1, 2, 3, 4].map(() => h("div", { class: "fy-skel-card" })));
}

function sectionEl(s) {
  if (s.status === "unavailable" && s.quiet) return null;                    // an optional service is off: Customize explains
  if (s.status === "empty" && settings.hide_empty && !s.refresh) return null;   // a shelf with an action stays: its button is how it gets content
  const sec = h("section", { class: "fy-shelf", "data-shelf": s.id, "data-cat": s.category, "data-tpl": s.template });
  const actions = h("div", { class: "fy-shelf-actions" });
  if (s.status === "ready" && (s.template === "tracks" || s.template === "albums") && window.GM.controls) {
    actions.append(window.GM.controls.playActions({ onPlay: () => playShelf(s, false), onShuffle: () => playShelf(s, true), onQueue: () => queueIds(shelfIds(s), s.title) }));
    if (window.GM.playlistPicker) actions.append(window.GM.playlistPicker.button({ getTrackIds: () => shelfIds(s), size: "sm" }));
  }
  if (s.rotation !== "F" && s.rotation !== "E" && s.status !== "pending") {
    actions.append(ui.iconButton({ icon: ui.icons.refresh, size: "sm", class: "fy-refresh", disabled: runs.has(s.id),
      title: s.refresh ? "Have AudioMuse make new playlists (takes a while)" : "Pick again",
      onClick: () => (s.refresh ? startRun(s) : refreshShelf(s.id)) }));
  }
  sec.append(h("header", { class: "fy-shelf-head" },
    h("div", { class: "fy-shelf-titles" },
      h("div", { class: "fy-shelf-eyebrow" }, h("span", { class: "fy-shelf-dot", "aria-hidden": "true" }), h("span", { text: s.category }), h("span", { class: "fy-shelf-when", text: ROT[s.rotation] || "" })),
      h("h2", { class: "fy-shelf-title", text: s.title }), h("div", { class: "fy-shelf-sub", text: s.description })), actions,
    ui.iconButton({ icon: ui.icons.settings, size: "sm", tone: "ghost", class: "fy-shelf-cfg", title: "Shelf settings", onClick: () => openCustomize(s.id) })));
  if (runs.has(s.id)) sec.append(runPanel(s.id));
  if (s.status === "pending") { sec.setAttribute("aria-busy", "true"); sec.append(skeleton(`Loading ${s.title}`)); }
  else if (s.status === "ready") sec.append(TEMPLATES[s.template] ? TEMPLATES[s.template](s) : h("div"));
  else {
    sec.append(h("div", { class: "fy-note" + (s.status === "error" ? " fy-note--error" : "") }, h("div", { text: s.message || "Nothing to show right now." }),
      s.status === "error" ? ui.button({ label: "Try again", onClick: () => refreshShelf(s.id) }) : null));
  }
  return sec;
}

// `portrait`: an artist's picture URL; when it fails to load the album cover is tried, and when that fails the card shows a note glyph.
function img(id, size, portrait) {
  const el = h("img", { src: portrait || coverUrl(id, size), loading: "lazy", alt: "" });
  const gone = () => { el.parentElement && el.parentElement.classList.add("is-empty"); el.remove(); };
  el.addEventListener("error", () => {
    if (portrait && el.src.indexOf("/api/artists/image") > -1) { el.addEventListener("error", gone, { once: true }); el.src = coverUrl(id, size); }
    else gone();
  }, { once: true });
  return el;
}

function cardRow(s) {
  const row = h("div", { class: "fy-row" });
  s.items.forEach((it, i) => {
    const portrait = it.kind === "artist" && it.image_art ? `/api/artists/image?art=${encodeURIComponent(it.image_art)}&size=400` : "";
    const art = h("div", { class: "fy-card-art" }, img(it.cover_track_id, 400, portrait));
    row.append(h("div", { class: `fy-card fy-card--${it.kind}`, "data-i": i, tabindex: "0", role: "button", "aria-label": `Play ${it.title}` }, art,
      h("div", { class: "fy-card-info" }, h("div", { class: "fy-card-title", text: it.title }),
        it.sub ? h("div", { class: "fy-card-sub", text: it.sub }) : null, h("div", { class: "fy-card-reason", text: it.reason }))));
  });
  return row;
}

function trackRows(s) {
  const list = h("div", { class: "fy-tracks" });
  // A reason every row shares ("Matches your listening profile") is the shelf's description again: shown only when rows differ.
  const same = s.items.length > 1 && s.items.every((it) => it.reason === s.items[0].reason);
  s.items.forEach((it, i) => {
    list.append(h("div", { class: "fy-track", "data-i": i, tabindex: "0", role: "button", "aria-label": `Play ${it.title}` },
      h("div", { class: "fy-track-art" }, img(it.cover_track_id, 96)),
      h("div", { class: "fy-track-main" }, h("div", { class: "fy-track-title", text: it.title }),
        h("div", { class: "fy-track-sub", text: [it.sub, it.album].filter(Boolean).join(" · ") }), same ? null : h("div", { class: "fy-track-reason", text: it.reason }))));
  });
  return list;
}

function resumeRow(s) {
  const row = h("div", { class: "fy-resumes" });
  s.items.forEach((it, i) => row.append(h("div", { class: `fy-resume fy-resume--${it.kind}`, "data-i": i, tabindex: "0", role: "button", "aria-label": `Play ${it.title}` },
    h("div", { class: "fy-track-art" }, img(it.cover_track_id, 96)),
    h("div", { class: "fy-track-main" }, h("div", { class: "fy-track-title", text: it.title }),
      h("div", { class: "fy-track-sub", text: it.sub }), h("div", { class: "fy-track-reason", text: it.reason })))));
  return row;
}

function tiles(s) {
  const wrap = h("div", { class: "fy-tiles" });
  s.items.forEach((it, i) => wrap.append(h("button", { class: "fy-tile", type: "button", "data-i": i },
    h("span", { class: "fy-tile-glyph", html: ui.glyph(MIX_GLYPH[s.template] || "sparkle") }),
    h("span", { class: "fy-tile-text" }, h("span", { class: "fy-tile-title", text: it.title }), h("span", { class: "fy-tile-sub", text: it.sub })))));
  return wrap;
}

const TEMPLATES = { albums: cardRow, artists: cardRow, mixes: cardRow, tracks: trackRows, resume: resumeRow, stations: tiles, links: tiles };

// ---- actions ---------------------------------------------------------------------------------------------

function onClick(ev) {
  const sec = ev.target.closest(".fy-shelf");
  if (!sec) return;
  const s = shelves.get(sec.dataset.shelf);
  const node = ev.target.closest("[data-i]");
  if (!s || !node || !sec.contains(node)) return;
  const it = s.items[Number(node.dataset.i)];
  if (!it) return;
  if (it.kind === "station") return startStation(s, it, node);
  if (it.kind === "link") { location.hash = it.href; return; }
  // The item is the play target (the queue is replaced). On album and artist cards the text under the art opens the screen instead.
  if (!ev.target.closest(".fy-card-info") || (it.kind !== "album" && it.kind !== "artist")) return playItem(s, it);
  const lead = it.lead || {};
  if (it.kind === "album") window.GM.detail.open("album", { album: it.title, artist: it.sub, albumId: lead.album_id, coverTrackId: it.cover_track_id });
  else if (it.kind === "artist") window.GM.detail.open("artist", { artist: it.title, artistId: lead.album_artist_id || lead.artist_id });
}

function onKey(ev) {       // cards and rows are not buttons: Enter and Space play them
  if (ev.key !== "Enter" && ev.key !== " ") return;
  const node = ev.target.closest && ev.target.closest("[data-i]");
  if (!node || node !== ev.target || node.tagName === "BUTTON") return;
  ev.preventDefault();
  node.click();
}

const element = (label, ids) => ({ kind: "selection", label: `For you · ${label}`, spec: { track_ids: ids } });
const shelfIds = (s) => s.items.flatMap((it) => it.track_ids);

function play(lead, ids, label) {
  window.GM.player.play(lead, { queue: ids, source: "foryou", element: element(label, ids) });
}

function playItem(s, it) {
  if (it.kind === "queue") {
    if (window.GM.player.currentId() === it.lead.id) { const b = document.getElementById("pPlayPause"); if (b) { b.click(); return; } }
    return window.GM.player.startTrack(it.lead);   // the server queue already holds it as current
  }
  if (s.template === "tracks") {
    const ids = shelfIds(s);
    if (window.GM.player.currentId() === it.lead.id) { const b = document.getElementById("pPlayPause"); if (b) { b.click(); return; } }
    return play(it.lead, ids.slice(ids.indexOf(it.lead.id)).concat(ids.slice(0, ids.indexOf(it.lead.id))), s.title);
  }
  play(it.lead, it.track_ids, it.title);
}

async function playShelf(s, shuffle) {
  const ids = shelfIds(s);
  if (!ids.length) return;
  if (shuffle) for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  try {
    const lead = !shuffle ? s.items[0].lead : (await api.get(`/api/tracks/by-ids?id=${encodeURIComponent(ids[0])}`))[0];
    if (lead) play(lead, ids, s.title);
  } catch (err) {
    ui.toast(err.message || "Couldn't start playback.", { kind: "error" });
  }
}

async function queueIds(ids, label) {
  if (!ids.length || window.GM.queue.tooMany(ids.length)) return;
  try {
    await window.GM.queue.add(ids, { source: "foryou", element: element(label, ids) });
    ui.toast(`Added ${plural(ids.length, "track")} to the queue.`);
  } catch (err) {
    ui.toast(err.message || "Couldn't add to the queue.", { kind: "error" });
  }
}

async function startStation(s, it, node) {
  if (node.disabled) return;
  node.disabled = true;
  try {
    const r = await api.post("/api/foryou/station", { preset: it.preset, size: (s.params || {}).size || 30 });
    window.GM.player.play(r.lead, { queue: r.track_ids, source: "foryou", element: { kind: "selection", label: `DJ station · ${it.title}`, spec: { track_ids: r.track_ids } } });
  } catch (err) {
    ui.toast(err.message || "The station could not be started.", { kind: "error" });
  } finally {
    node.disabled = false;
  }
}

// ---- Customize: the shelf store and the arrangement -----------------------------------------------------

async function openCustomize(focusId) {
  try {
    const [catalog, lay] = await Promise.all([api.get("/api/foryou/catalog"), api.get("/api/foryou/layout")]);
    cust = { types: new Map(catalog.types.map((t) => [t.id, t])), list: catalog.types, params: catalog.settings, layout: lay.layout, settings: lay.settings, open: cust ? cust.open : new Set(), dirty: false };
  } catch (err) {
    ui.toast(err.message || "Could not open Customize.", { kind: "error" });
    return;
  }
  if (!drawer) {
    drawer = ui.drawer({ title: "Customize For you", subtitle: "Choose, order and tune your shelves.", wide: true, body: h("div", { class: "fy-cust" }) });
    new MutationObserver(() => {
      if (!drawer.overlay.classList.contains("show") && cust && cust.dirty) { cust.dirty = false; flushSave().then(() => load(token)); }
    }).observe(drawer.overlay, { attributes: true, attributeFilter: ["class"] });
  }
  if (focusId) cust.open.add(focusId);          // from a shelf's glyph: that shelf's settings open and scroll into view
  renderCust();
  drawer.open();
  if (focusId) requestAnimationFrame(() => {
    const row = drawer.body.querySelector(`.fy-cust-row[data-id="${CSS.escape(focusId)}"]`);
    if (row) row.scrollIntoView({ block: "center" });
  });
}

function save(now) {
  cust.dirty = true;
  clearTimeout(saveTimer);
  if (now) return flushSave();
  saveTimer = setTimeout(flushSave, 300);
}

async function flushSave() {
  clearTimeout(saveTimer);
  if (!cust) return;
  try {
    const res = await api.put("/api/foryou/layout", { layout: cust.layout, settings: cust.settings });
    cust.layout = res.layout; cust.settings = res.settings;
    if (res.notice) ui.toast(res.notice, { kind: "error" });
  } catch (err) {
    ui.toast(err.message || "Could not save the layout.", { kind: "error" });
  }
}

async function change(fn) {          // a structural change: save at once and redraw
  fn();
  await save(true);
  renderCust();
}

function renderCust() {
  const root = drawer.body.querySelector(".fy-cust");
  root.innerHTML = "";
  root.append(h("h3", { class: "fy-cust-h", text: "Your shelves" }));
  const list = h("div", { class: "fy-cust-list" });
  cust.layout.forEach((inst, i) => list.append(instRow(inst, i)));
  if (!cust.layout.length) list.append(h("div", { class: "fy-note", text: "No shelves yet. Add some below." }));
  root.append(list, h("h3", { class: "fy-cust-h", text: "Add a shelf" }), storeList(), h("h3", { class: "fy-cust-h", text: "Page" }), pageSettings());
}

function control(p, value, onSet) {
  let input;
  if (p.kind === "bool") {
    input = h("input", { type: "checkbox" }); input.checked = !!value;
    input.addEventListener("change", () => onSet(input.checked));
  } else if (p.kind === "int") {
    input = h("input", { type: "number", min: p.min, max: p.max, step: 1, value });
    input.addEventListener("change", () => { const n = Math.max(p.min, Math.min(p.max, Math.round(Number(input.value)))); input.value = n; onSet(n); });
  } else {
    input = h("select", {}, ...p.choices.map((c) => h("option", { value: String(c.value), text: c.label })));
    input.value = String(value);
    input.addEventListener("change", () => onSet((p.choices.find((c) => String(c.value) === input.value) || {}).value));
  }
  return h("label", { class: "fy-field" + (p.kind === "bool" ? " fy-field--bool" : "") }, h("span", { text: p.label }), input);
}

function instRow(inst, i) {
  const t = cust.types.get(inst.type);
  const last = cust.layout.length - 1;
  const open = cust.open.has(inst.id);
  const on = h("input", { type: "checkbox", title: "Show on the page", "aria-label": `Show ${t.name}` });
  on.checked = inst.enabled;
  on.addEventListener("change", () => { inst.enabled = on.checked; save(); });
  const move = (d) => change(() => { const [x] = cust.layout.splice(i, 1); cust.layout.splice(i + d, 0, x); });
  const gear = ui.iconButton({ icon: ui.icons.settings, size: "sm", title: "Settings", class: open ? "is-on" : "", onClick: () => { open ? cust.open.delete(inst.id) : cust.open.add(inst.id); renderCust(); } });
  const del = ui.iconButton({ icon: ui.icons.trash, size: "sm", title: "Remove", onClick: () => change(() => { cust.layout.splice(i, 1); cust.open.delete(inst.id); }) });
  const up = ui.iconButton({ icon: ui.icons.chevronUp, size: "sm", title: "Move up", disabled: i === 0, onClick: () => move(-1) });
  const down = ui.iconButton({ icon: ui.icons.chevronUp, size: "sm", title: "Move down", class: "fy-flip", disabled: i === last, onClick: () => move(1) });
  const grip = ui.iconButton({ icon: ui.icons.grip, size: "sm", title: "Drag to reorder", class: "fy-grip" });
  const row = h("div", { class: "fy-cust-row" + (inst.enabled ? "" : " is-off"), "data-id": inst.id, "data-cat": t.category },
    h("div", { class: "fy-cust-line" }, grip, on,
      h("div", { class: "fy-cust-name" }, h("div", { text: inst.title ? `${inst.title} (${t.name})` : t.name }),
        h("div", { class: "fy-cust-meta", text: t.available ? `${t.category} · ${ROT[t.rotation]}` : `${t.reason} This shelf stays hidden until then.` })),
      h("div", { class: "fy-cust-btns" }, up, down, gear, del)));
  grip.addEventListener("pointerdown", (ev) => startDrag(ev, row));
  if (open) {
    const form = h("div", { class: "fy-cust-form" });
    const title = h("input", { type: "text", maxlength: 60, placeholder: t.name, value: inst.title });
    title.addEventListener("input", () => { inst.title = title.value; save(); });
    form.append(h("label", { class: "fy-field" }, h("span", { text: "Title" }), title));
    const sub = h("input", { type: "text", maxlength: 160, placeholder: t.description, value: inst.subtitle || "", title: "The line under the shelf title. Empty uses the default shown here." });
    sub.addEventListener("input", () => { inst.subtitle = sub.value; save(); });
    form.append(h("label", { class: "fy-field" }, h("span", { text: "Subtitle" }), sub));
    for (const p of t.params) form.append(control(p, inst.params[p.key], (v) => { inst.params[p.key] = v; save(); }));
    row.append(form);
  }
  return row;
}

// Drag a row by its grip (mouse, touch or pen). The row moves in the list while the pointer moves; letting go saves the new
// order, Escape or a cancelled touch puts everything back. The buttons beside it stay for keyboard use.
function dropBefore(rows, y) {            // the row the dragged one goes in front of (null = the end), given the pointer's y
  for (const r of rows) { const b = r.getBoundingClientRect(); if (y < b.top + b.height / 2) return r; }
  return null;
}

function startDrag(ev, row) {
  if (ev.button > 0) return;
  ev.preventDefault();
  const list = row.parentElement, scroller = drawer.body, doc = row.ownerDocument;
  const rowsNow = () => [...list.children].filter((e) => e.classList.contains("fy-cust-row"));
  let y = ev.clientY, raf = 0;
  row.classList.add("is-dragging");
  const place = () => {
    const before = dropBefore(rowsNow().filter((r) => r !== row), y);
    if (before) { if (row.nextElementSibling !== before) list.insertBefore(row, before); }
    else if (list.lastElementChild !== row) list.append(row);
  };
  const scrollTick = () => {
    const b = scroller.getBoundingClientRect();
    if (b.height && (y < b.top + 48 || y > b.bottom - 48)) { scroller.scrollTop += y < b.top + 48 ? -10 : 10; place(); }
    raf = requestAnimationFrame(scrollTick);
  };
  const move = (e) => { y = e.clientY; place(); };
  const finish = (commit) => {
    cancelAnimationFrame(raf);
    for (const [name, fn] of [["pointermove", move], ["pointerup", up], ["pointercancel", cancel], ["keydown", key]]) doc.removeEventListener(name, fn);
    row.classList.remove("is-dragging");
    const byId = new Map(cust.layout.map((r) => [r.id, r]));
    const next = rowsNow().map((r) => byId.get(r.dataset.id)).filter(Boolean);
    if (commit && next.length === cust.layout.length && next.some((r, i) => r !== cust.layout[i])) change(() => { cust.layout = next; });
    else renderCust();
  };
  const up = () => finish(true), cancel = () => finish(false), key = (e) => { if (e.key === "Escape") { e.stopPropagation(); finish(false); } };
  doc.addEventListener("pointermove", move);
  doc.addEventListener("pointerup", up);
  doc.addEventListener("pointercancel", cancel);
  doc.addEventListener("keydown", key, true);
  raf = requestAnimationFrame(scrollTick);
}

function storeList() {
  const wrap = h("div", { class: "fy-store" });
  const order = ["Start", "Mood", "Rediscovery", "Sonic", "Bridge"];
  for (const cat of order) {
    const types = cust.list.filter((t) => t.category === cat);
    if (!types.length) continue;
    wrap.append(h("div", { class: "fy-store-cat", "data-cat": cat, text: cat }));
    for (const t of types) {
      const count = cust.layout.filter((r) => r.type === t.id).length;
      wrap.append(h("div", { class: "fy-store-item" + (count ? " is-added" : "") },
        h("div", { class: "fy-store-text" }, h("div", { class: "fy-store-name" }, h("span", { text: t.name }), count ? h("span", { class: "fy-store-count", title: `On your page ${count} ${count === 1 ? "time" : "times"}`, text: `×${count}` }) : null), h("div", { class: "fy-store-desc", text: t.description }),
          h("div", { class: "fy-cust-meta", text: [ROT[t.rotation], t.available ? "" : t.reason, ""].filter(Boolean).join(" · ") })),
        ui.button({ label: "Add", disabled: !t.available, title: t.available ? "" : t.reason,
          onClick: () => change(() => { const id = ""; cust.layout.push({ id, type: t.id, enabled: true, title: "", subtitle: "", params: Object.fromEntries(t.params.map((p) => [p.key, p.default])) }); }) })));
    }
  }
  return wrap;
}

function pageSettings() {
  const wrap = h("div", { class: "fy-cust-form fy-cust-form--page" });
  for (const p of cust.params) wrap.append(control(p, cust.settings[p.key], (v) => { cust.settings[p.key] = v; save(); }));
  wrap.append(ui.button({ label: "Reset to the default layout", onClick: async () => {
    if (!(await ui.confirm({ title: "Reset For you?", message: "Your shelves go back to the starting set. Added shelves and their settings are lost.", confirmLabel: "Reset", danger: true }))) return;
    try {
      const res = await api.post("/api/foryou/layout/reset", {});
      cust.layout = res.layout; cust.settings = res.settings; cust.open = new Set(); cust.dirty = true;
      renderCust();
    } catch (err) { ui.toast(err.message || "Could not reset.", { kind: "error" }); }
  } }));
  return wrap;
}
