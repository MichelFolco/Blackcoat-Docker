// Explore > For you. Shelves built from the user's own library (see docs/FORYOU.md, app/foryou/).
// The server owns what each shelf shows and the user's layout; this file draws it:
//   GET  /api/foryou/page             every enabled shelf; AudioMuse shelves come back "pending"
//   GET  /api/foryou/shelf/{id}       one shelf built now (?refresh=true picks again); pending ones are filled in one by one,
//                                     in page order, so each shelf sees what the ones above it show
//   POST /api/foryou/station          start a DJ station
//   GET  /api/foryou/catalog, /layout, PUT /layout, POST /layout/reset      the Customize drawer
// A shelf is drawn by its `template` (albums | artists | mixes | tracks | stations); nothing here is per shelf type.
import { albumCardControlsHTML, albumCardAction } from "./_album_card.js";
const { escapeHtml: esc, api, ui, h } = window.GM;

let wantY = 0;        // desktop: scroll position still to be restored (shelves fill in after the first paint, so the page is short at first)
let lastY = 0;        // desktop: the page scroll when the page was left
let lastShelf = "";   // the shelf on screen when the page was left (phone); kept for the next visit
let body = null, rail = null, sizer = null, railRaf = 0, token = 0, shelves = new Map(), settings = { hide_empty: true, preview: 5 }, drawer = null, cust = null, saveTimer = 0, countTimer = 0;
const expanded = new Set();   // shelf ids showing every item instead of the preview
const runs = new Map();   // shelf id -> a clustering run being followed: { timer, startedAt, sawRunning, errors, state, parts }

const hour = () => new Date().getHours();
const coverUrl = (id, size = 400) => `/api/tracks/${encodeURIComponent(id)}/cover?size=${size}`;
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const ROT = { D: "Changes when you refresh", S: "Follows your library and plays", E: "Follows what you play", F: "New mix on each play", C: "Follows AudioMuse's schedule" };
const MIX_GLYPH = { stations: "waves" };

export function mount(root) {
  unmount();
  const my = ++token;
  // A phone shows the glyph alone, on the title's line; the subtitle is hidden there (CSS).
  const customize = ui.button({ label: "Customize", icon: ui.glyph("settings"), title: "Customize", onClick: () => openCustomize() });
  customize.classList.add("m-glyph", "m-glyph--sliders");
  customize.setAttribute("aria-label", "Customize");
  const page = ui.page(root, { title: "For you", subtitle: "Music you own, picked for you.", actions: [customize] });
  body = page.body;
  page.page.classList.add("fy-view", "page--captioned");
  // Desktop: Customize sits in the app header and the page strip is hidden (CSS).
  const top = ui.button({ label: "Customize", icon: ui.glyph("settings"), title: "Customize For you", onClick: () => openCustomize() });
  top.classList.add("ui-btn--sm", "fy-top-customize");
  document.querySelector("header .header-actions")?.prepend(top);
  body.classList.add("fy-page");
  body.addEventListener("click", onClick);
  body.addEventListener("keydown", onKey);
  // Phone: one shelf per screen, between the app header and the player. The page itself stops scrolling (body.fy-snap, CSS)
  // and .fy-page snaps shelf by shelf. --fy-h is that scroller's height; shelves and cards size from it.
  document.body.classList.add("fy-snap");
  window.scrollTo(0, 0);
  rail = h("nav", { class: "fy-rail", "aria-label": "Shelves" });
  page.page.append(rail);
  body.addEventListener("scroll", onSnapScroll, { passive: true });
  for (const ev of ["wheel", "touchmove", "keydown"]) window.addEventListener(ev, stopRestore, { passive: true });
  window.addEventListener("wheel", onWheel, { passive: false });
  if (window.ResizeObserver) {
    sizer = new ResizeObserver(() => { if (body) { body.style.setProperty("--fy-h", body.clientHeight + "px"); markRail(); } });
    sizer.observe(body);
  }
  load(my);
}

export function unmount() {
  token++;
  closeMenu();
  document.querySelector(".fy-top-customize")?.remove();
  if (body && !matchMedia("(max-width: 700px)").matches) lastY = window.scrollY;   // still mounted here: the next view has not replaced the page yet
  clearTimeout(saveTimer);
  clearTimeout(countTimer);
  expanded.clear();
  for (const r of runs.values()) clearTimeout(r.timer);
  runs.clear();
  if (drawer) { drawer.overlay.remove(); drawer = null; }
  if (sizer) { sizer.disconnect(); sizer = null; }
  for (const ev of ["wheel", "touchmove", "keydown"]) window.removeEventListener(ev, stopRestore);
  window.removeEventListener("wheel", onWheel);
  wantY = 0;
  cancelAnimationFrame(railRaf);
  document.body.classList.remove("fy-snap");
  cust = null; body = null; rail = null; shelves = new Map();
}

// ---- page ------------------------------------------------------------------------------------------

async function load(my) {
  const keepY = body.querySelector(".fy-shelf") ? window.scrollY : lastY;   // a reload (Customize) keeps where you are; a fresh visit uses the saved spot
  const keep = lastShelf;               // a reload (after Customize) or a return visit comes back to the same shelf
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
  paintTint(settings.tint);
  shelves = new Map(data.shelves.map((s) => [s.id, s]));
  body.innerHTML = "";
  for (const s of data.shelves) { const el = sectionEl(s); if (el) body.append(el); }
  checkEmpty();
  addHints(data);
  const at = shelfEls().findIndex((el) => el.dataset.shelf === keep);
  if (matchMedia("(max-width: 700px)").matches) { if (at > 0) body.scrollTop = at * body.clientHeight; }
  else { wantY = keepY; restoreY(); }
  buildRail();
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

// Put the page back where it was. Called after the first paint and after each late shelf lands, until the spot is reached, no shelf is
// pending any more, or the person scrolls (wheel, touch, keys); after that it never moves the page again.
function restoreY() {
  if (!wantY) return;
  window.scrollTo(0, wantY);
  if (Math.abs(window.scrollY - wantY) < 2 || ![...shelves.values()].some((s) => s.status === "pending")) wantY = 0;
}
const stopRestore = () => { wantY = 0; };

function apply(s) {
  shelves.set(s.id, s);
  const old = body && body.querySelector(`[data-shelf="${CSS.escape(s.id)}"]`);
  const el = sectionEl(s);
  if (old && el) old.replaceWith(el);
  else if (old) old.remove();
  checkEmpty();
  buildRail();
  restoreY();
  window.GM.player && window.GM.player.refresh();
}

// ---- desktop: one wheel step per shelf ----------------------------------------------------------------------
let stepAt = 0, wheelAt = 0;
function onWheel(ev) {
  if (!body || matchMedia("(max-width: 700px)").matches) return;
  if (ev.ctrlKey || ev.shiftKey || !ev.deltaY || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return;   // zoom and sideways scrolling
  const t = ev.target;
  if (t !== document.body && t !== document.documentElement && !t.closest("#view-root, body > header")) return;   // panels, drawers, detail screens
  const list = shelfEls();
  if (!list.length) return;
  ev.preventDefault();
  const now = performance.now(), tail = now - wheelAt < 120 && Math.abs(ev.deltaY) < 50;   // trackpad momentum
  wheelAt = now;
  if (tail || now - stepAt < 450) return;
  const down = ev.deltaY > 0, y = window.scrollY;
  const top = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 0) + 12;
  const tops = list.map((el) => Math.round(el.getBoundingClientRect().top + y - top));
  const view = window.innerHeight - top;
  const at = tops.reduce((n, v, i) => (v <= y + 4 ? i : n), -1);
  let to = down ? tops.find((v) => v > y + 4) : [...tops].reverse().find((v) => v < y - 4) ?? 0;
  // A shelf taller than the window is read through before the page moves on.
  if (at >= 0) {
    const end = tops[at] + list[at].offsetHeight - view;
    if (down && end > y + 4) to = Math.min(end, y + view * 0.8);
    else if (!down && y > tops[at] + 4) to = Math.max(tops[at], y - view * 0.8);
  }
  if (to === undefined) {   // past the last shelf: the hint lines at the foot of the page
    const foot = document.documentElement.scrollHeight - window.innerHeight;
    if (!down || foot <= y + 4) return;
    to = foot;
  }
  stepAt = now;
  window.scrollTo({ top: to, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

// ---- phone: the shelf rail ---------------------------------------------------------------------------------
// One dot per shelf on the right edge, the current one stretched; tapping a dot goes to that shelf.

const shelfEls = () => (body ? [...body.querySelectorAll(":scope > .fy-shelf")] : []);
const currentShelf = () => (body && body.clientHeight ? Math.round(body.scrollTop / body.clientHeight) : 0);

function buildRail() {
  if (!rail || !body) return;
  const list = shelfEls();
  rail.replaceChildren();
  rail.hidden = list.length < 2;
  list.forEach((el, i) => rail.append(h("button", { class: "fy-dot", type: "button", "data-type": el.dataset.type, title: el.querySelector(".fy-shelf-title")?.textContent || "",
    "aria-label": `Shelf ${i + 1} of ${list.length}`, onclick: () => body.scrollTo({ top: i * body.clientHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }) })));
  markRail();
}

function markRail() {
  if (!rail || !body) return;
  const at = currentShelf(), list = shelfEls();
  if (list.length && body.clientHeight && list[at]) lastShelf = list[at].dataset.shelf;
  [...rail.children].forEach((d, i) => { d.classList.toggle("is-on", i === at); if (i === at) d.setAttribute("aria-current", "true"); else d.removeAttribute("aria-current"); });
}

function onSnapScroll() {
  cancelAnimationFrame(railRaf);
  railRaf = requestAnimationFrame(markRail);
}

// What would unlock more shelves, in one line each at the foot of the page.
function addHints(data) {
  const lines = [];
  if (data.unrated && data.shelves.some((s) => (s.type === "forgotten_gems" || s.type === "hearted_albums") && s.status === "empty"))
    lines.push("Rate or heart some music to unlock more shelves.");
  if (!data.audiomuse) lines.push("Connect AudioMuse in Settings for shelves based on sonic similarities.");
  if (lines.length) body.append(h("div", { class: "fy-hints" }, ...lines.map((text) => h("p", { text }))));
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

const PLAYABLE = new Set(["tracks", "albums", "artists", "mixes"]);   // templates whose header carries Play, Shuffle and Queue

// What the header says about the whole shelf, not just the preview: "12 albums · 118 tracks".
function totals(s) {
  const tracks = plural(shelfIds(s).length, "track"), n = s.items.length;
  if (s.template === "tracks") return tracks;
  if (s.template === "albums") return `${plural(n, "album")} · ${tracks}`;
  if (s.template === "artists") return `${plural(n, "artist")} · ${tracks}`;
  if (s.template === "mixes") return `${n.toLocaleString()} ${n === 1 ? "mix" : "mixes"} · ${tracks}`;
  return "";
}

function sectionEl(s) {
  if (s.status === "unavailable" && s.quiet) return null;                    // an optional service is off: Customize explains
  if (s.status === "empty" && settings.hide_empty && !s.refresh) return null;   // a shelf with an action stays: its button is how it gets content
  const sec = h("section", { class: "fy-shelf", "data-shelf": s.id, "data-cat": s.category, "data-tpl": s.template });
  sec.dataset.type = s.type;
  const actions = h("div", { class: "fy-shelf-actions" });
  const ready = s.status === "ready";
  const playable = ready && PLAYABLE.has(s.template) && !!window.GM.controls;
  if (playable) {
    const all = window.GM.controls.playActions({ onPlay: () => playShelf(s, false), onShuffle: () => playShelf(s, true), onQueue: () => queueIds(shelfIds(s), s.title) });
    actions.append(all.querySelector(".play-actions-play"));   // Shuffle and Queue live in the shelf menu
  }
  // A fixed shelf gets the button only when a card names a random genre or artist.
  if ((s.rotation !== "F" || s.items.some((it) => it.random)) && s.rotation !== "E" && s.status !== "pending") {
    actions.append(ui.iconButton({ icon: ui.icons.refresh, size: "sm", class: "fy-refresh", disabled: runs.has(s.id),
      title: s.refresh ? "Have AudioMuse make new playlists (takes a while)" : "Pick again",
      onClick: () => (s.refresh ? startRun(s) : refreshShelf(s.id)) }));
  }
  const more_ = h("button", { class: "ui-icon-btn ui-icon-btn--sm fy-shelf-more", type: "button", title: "More", "aria-label": `More for ${s.title}`, "aria-haspopup": "menu", text: "⋯" });
  more_.addEventListener("click", (ev) => { ev.stopPropagation(); openMenu(more_, s, playable); });
  actions.append(more_);
  // "Because you love <song · artist>": the song goes on its own small line, not in the display-size title.
  const love = s.type === "because_you_love" ? /^(Because you love) (.+)$/.exec(s.title) : null;
  const reason = ready && !love ? sharedReason(s) : "";
  const count = [ready && PLAYABLE.has(s.template) ? totals(s) : "", reason.toLowerCase() === s.title.toLowerCase() ? "" : reason].filter(Boolean).join(" · ");
  sec.append(h("div", { class: "fy-shelf-head" },
    h("div", { class: "fy-shelf-titles" }, h("h2", { class: "fy-shelf-title", text: love ? love[1] : s.title }), love ? h("div", { class: "fy-shelf-seed", text: love[2], title: love[2] }) : null, count ? h("div", { class: "fy-shelf-count", text: count }) : null), actions));
  if (runs.has(s.id)) sec.append(runPanel(s.id));
  if (s.status === "pending") { sec.setAttribute("aria-busy", "true"); sec.append(skeleton(`Loading ${s.title}`)); }
  else if (ready) {
    // Track lists show a preview; Play, Shuffle and Queue in the header use every item of the shelf.
    const limit = Math.max(3, settings.preview || 5), open = expanded.has(s.id), more = s.template === "tracks" && s.items.length > limit;   // card and tile shelves always show everything
    const shown = open || !more ? s.items : s.items.slice(0, limit);
    sec.append(TEMPLATES[s.template] ? TEMPLATES[s.template]({ ...s, items: shown }) : h("div"));
    if (more) sec.append(h("div", { class: "fy-more" }, ui.button({ label: open ? "Show less" : `Show all ${s.items.length.toLocaleString()}`, tone: "ghost", size: "sm",
      onClick: () => { if (open) expanded.delete(s.id); else expanded.add(s.id); redraw(s.id); } })));
  } else {
    sec.append(h("div", { class: "fy-note" + (s.status === "error" ? " fy-note--error" : "") }, h("div", { text: s.message || "Nothing to show right now." }),
      s.status === "error" ? ui.button({ label: "Try again", onClick: () => refreshShelf(s.id) }) : null));
  }
  return sec;
}

// A reason every item shares is shown once, in the shelf header.
const sharedReason = (s) => (s.items.length > 1 && s.items[0].reason && s.items.every((it) => it.reason === s.items[0].reason) ? s.items[0].reason : "");

// ---- the shelf menu ----------------------------------------------------------------------------------------
let menu = null;
function closeMenu() {
  if (!menu) return;
  const { el, anchor, off } = menu;
  menu = null; off(); el.remove();
  anchor.setAttribute("aria-expanded", "false");
}

function openMenu(anchor, s, playable) {
  const again = menu && menu.anchor === anchor;
  closeMenu();
  if (again) return;
  const item = (label, fn) => h("button", { class: "fy-menu-item", type: "button", role: "menuitem", text: label, onclick: () => { closeMenu(); fn(); } });
  const el = h("div", { class: "fy-menu", role: "menu" }, s.description ? h("div", { class: "fy-menu-about", text: s.description }) : null,
    playable ? item("Shuffle", () => playShelf(s, true)) : null,
    playable ? item("Add to queue", () => queueIds(shelfIds(s), s.title)) : null,
    playable && window.GM.playlistPicker ? item("Add to playlist…", () => window.GM.playlistPicker.open({ anchor, getTrackIds: () => shelfIds(s), hideSuffixes: [] })) : null,
    item("Shelf settings", () => openCustomize(s.id)));
  document.body.append(el);
  const a = anchor.getBoundingClientRect(), m = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(a.right - m.width, window.innerWidth - m.width - 8)) + "px";
  el.style.top = (a.bottom + m.height + 8 > window.innerHeight ? Math.max(8, a.top - m.height - 4) : a.bottom + 4) + "px";
  const outside = (ev) => { if (!el.contains(ev.target) && ev.target !== anchor) closeMenu(); };
  const key = (ev) => { if (ev.key === "Escape") { closeMenu(); anchor.focus(); } };
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", key, true);
  window.addEventListener("scroll", closeMenu, true);
  menu = { el, anchor, off: () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", key, true); window.removeEventListener("scroll", closeMenu, true); } };
  anchor.setAttribute("aria-expanded", "true");
  el.querySelector(".fy-menu-item").focus({ preventScroll: true });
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

// Album captions end with the year, "Name (2019)". The year is its own box, so a long name is cut before it.
function cardTitle(it) {
  const year = it.kind === "album" && String(it.year || "").match(/\d{4}/);
  if (!year) return h("div", { class: "fy-card-title", text: it.title });
  return h("div", { class: "fy-card-title has-year" }, h("span", { text: it.title }), h("span", { text: `(${year[0]})` }));
}

function cardRow(s) {
  const row = h("div", { class: "fy-row" });
  const same = sharedReason(s);
  s.items.forEach((it, i) => {
    const portrait = it.kind === "artist" && it.image_art ? `/api/artists/image?art=${encodeURIComponent(it.image_art)}&size=400` : "";
    const art = h("div", { class: "fy-card-art" }, img(it.cover_track_id, 400, portrait));
    const album = it.kind === "album";
    if (album) {
      art.classList.add("album-card-art");
      art.insertAdjacentHTML("beforeend", albumCardControlsHTML(it));
    }
    if (it.saveable) art.append(h("button", { class: "fy-card-save", type: "button", title: "Save as an AudioMuse instant playlist", "aria-label": `Save ${it.title} as a playlist`, html: ui.icons.playlist }));
    row.append(h("div", { class: `fy-card fy-card--${it.kind}${album ? " album-card" : ""}`, "data-i": i, "data-cover-track-id": String(it.cover_track_id), tabindex: "0", role: "button", "aria-label": `${album ? "Open" : "Play"} ${it.title}` }, art,
      h("div", { class: "fy-card-info" }, cardTitle(it),
        it.sub ? h("div", { class: "fy-card-sub", text: it.sub }) : null, same ? null : h("div", { class: "fy-card-reason", text: it.reason }))));
  });
  return row;
}

function trackRows(s) {
  const list = h("div", { class: "fy-tracks" });
  // A reason every row shares ("Matches your listening profile") is the shelf's description again: shown only when rows differ.
  const same = sharedReason(s);
  s.items.forEach((it, i) => {
    list.append(h("div", { class: "fy-track", "data-i": i, tabindex: "0", role: "button", "aria-label": `Play ${it.title}` },
      h("div", { class: "fy-track-art" }, img(it.cover_track_id, 96)),
      h("div", { class: "fy-track-main" }, h("div", { class: "fy-track-title", text: it.title }),
        h("div", { class: "fy-track-sub", text: [it.sub, it.album].filter(Boolean).join(" · ") }), same ? null : h("div", { class: "fy-track-reason", text: it.reason }))));
  });
  return list;
}

function tiles(s) {
  const wrap = h("div", { class: "fy-tiles" });
  s.items.forEach((it, i) => wrap.append(h("button", { class: "fy-tile", type: "button", "data-i": i, title: it.sub },
    h("span", { class: "fy-tile-glyph", html: ui.glyph(MIX_GLYPH[s.template] || "sparkle") }),
    h("span", { class: "fy-tile-text" }, h("span", { class: "fy-tile-title", text: it.title })))));
  return wrap;
}

const TEMPLATES = { albums: cardRow, artists: cardRow, mixes: cardRow, tracks: trackRows, stations: tiles };

// ---- actions ---------------------------------------------------------------------------------------------

function onClick(ev) {
  const sec = ev.target.closest(".fy-shelf");
  if (!sec) return;
  const s = shelves.get(sec.dataset.shelf);
  const node = ev.target.closest("[data-i]");
  if (!s || !node || !sec.contains(node)) return;
  const it = s.items[Number(node.dataset.i)];
  if (!it) return;
  if (ev.target.closest(".fy-card-save")) return saveMix(it);
  if (it.kind === "station") return startStation(s, it, node);
  if (it.kind === "album") return onAlbumClick(ev, s, it, node);
  // The item is the play target (the queue is replaced). On album and artist cards the text under the art opens the screen instead.
  if (!ev.target.closest(".fy-card-info") || (it.kind !== "album" && it.kind !== "artist")) return playItem(s, it);
  const lead = it.lead || {};
  if (it.kind === "artist") window.GM.detail.open("artist", { artist: it.title, artistId: lead.album_artist_id || lead.artist_id });
}

// The same controls, endpoints and touch behaviour as the cards in the Albums tab; anywhere else opens the album.
function onAlbumClick(ev, s, it, card) {
  const albumId = (it.lead || {}).album_id || "";
  if (matchMedia("(hover: none)").matches && ev.target.closest(".album-card-art") && card.dataset.revealed !== "true") {
    body.querySelectorAll("[data-revealed]").forEach((el) => delete el.dataset.revealed);
    card.dataset.revealed = "true";   // first tap only shows the controls
    return;
  }
  const handled = albumCardAction(ev, card, { album: it.title, artist: it.sub, albumId,
    onPlay: () => playItem(s, it),   // the shelf's tracks, which may be the unplayed ones only
    onStarred: (on) => { it.starred = on; }, onRated: (n) => { it.rating = n; } });
  if (!handled) window.GM.detail.open("album", { album: it.title, artist: it.sub, albumId, coverTrackId: it.cover_track_id });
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
  if (s.template === "tracks") {
    const ids = shelfIds(s);
    if (window.GM.player.currentId() === it.lead.id) { const b = document.getElementById("pPlayPause"); if (b) { b.click(); return; } }
    return play(it.lead, ids.slice(ids.indexOf(it.lead.id)).concat(ids.slice(0, ids.indexOf(it.lead.id))), s.title);
  }
  play(it.lead, it.track_ids, it.title);
}

// Play turns the queue's shuffle off and plays the shelf in order; Shuffle turns it on (the queue shuffles what follows) and starts
// from a random track. Both act on every item of the shelf, not just the preview.
async function playShelf(s, shuffle) {
  const ids = [...new Set(shelfIds(s))];
  if (!ids.length) return;
  window.shuffleEnabled = shuffle;
  window.GM.player.refresh();
  try {
    await window.GM.queue.setShuffle(shuffle);
  } catch { /* the queue keeps its own state: playback below still starts */ }
  const at = shuffle ? Math.floor(Math.random() * ids.length) : 0;
  const order = ids.slice(at).concat(ids.slice(0, at));
  try {
    const first = s.items[0] && s.items[0].lead;
    const lead = first && first.id === order[0] ? first : (await api.get(`/api/tracks/by-ids?id=${encodeURIComponent(order[0])}`))[0];
    if (lead) play(lead, order, s.title);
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

// A generated mix becomes a Navidrome playlist ending in _instant (the Playlists tab files it under "AudioMuse instant"); the query goes
// in the description so the mix can be made again.
async function saveMix(it) {
  const day = new Date().toISOString().slice(0, 10);
  const name = await ui.prompt({ title: "Save as AudioMuse instant playlist", label: `Name (${plural(it.track_ids.length, "track")}; “_instant” is added)`, value: `${it.title} ${day}`.slice(0, 100), confirmLabel: "Save" });
  if (!name) return;
  try {
    const full = /_instant$/i.test(name) ? name : `${name}_instant`;
    const r = await api.post("/api/playlists", { name: full, comment: it.query || "", public: false, track_ids: it.track_ids });
    ui.toast(`Saved “${r.playlist.name}”.`, { kind: "ok", action: { label: "Open", onClick: () => { window.GM.viewState.set("playlists", { activeId: r.playlist.id }); location.hash = "#playlists"; } } });
  } catch (err) {
    ui.toast(err.message || "Couldn't save the playlist.", { kind: "error" });
  }
}

async function startStation(s, it, node) {      // a DJ set: the server builds a new one on every start
  if (node.disabled) return;
  node.disabled = true;
  try {
    const r = await api.post("/api/foryou/set", { shelf: s.id, set: it.set });
    window.GM.player.play(r.lead, { queue: r.track_ids, source: "foryou", element: { kind: "selection", label: `DJ set · ${it.title}`, spec: { track_ids: r.track_ids } } });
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
    // Never swap in the server's objects: the open form's inputs still write to these, and later typing would be lost.
    if (cust) res.layout.forEach((row, i) => { if (cust.layout[i] && !cust.layout[i].id) cust.layout[i].id = row.id; });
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

const isFav = (p) => p.key.startsWith("fav_");

function renderCust() {
  const root = drawer.body.querySelector(".fy-cust");
  root.innerHTML = "";
  root.append(h("h3", { class: "fy-cust-h", text: "Global favorite definition" }),
    h("div", { class: "fy-cust-meta", text: "Any one of these makes a track a favorite. Tracks rated 1 or 2 never count. An album qualifies when it is rated at or above the minimum, or when 30% of its tracks (2 at least) qualify; an artist, with 2 qualifying tracks." }),
    favSettings(), pageSettings(), h("h3", { class: "fy-cust-h", text: "Your shelves" }));
  const list = h("div", { class: "fy-cust-list" });
  cust.layout.forEach((inst, i) => list.append(instRow(inst, i)));
  if (!cust.layout.length) list.append(h("div", { class: "fy-note", text: "No shelves yet. Add some below." }));
  root.append(list, h("h3", { class: "fy-cust-h", text: "Add a shelf" }), storeList(), resetButton());
}

// A count under a control that says what the setting selects right now ("312 of 1,480 artists qualify").
function liveCount(el, payload, text) {
  clearTimeout(el._t);
  el._t = setTimeout(async () => {
    try {
      const r = await api.post("/api/foryou/counts", payload);
      if (el.isConnected) el.textContent = text(r);
    } catch { if (el.isConnected) el.textContent = ""; }
  }, 250);
}

function favSettings() {
  const wrap = h("div", { class: "fy-cust-form fy-cust-form--page" });
  const note = h("div", { class: "fy-cust-count" });
  const refresh = () => liveCount(note, { fav_hearted: !!cust.settings.fav_hearted, fav_rating: Number(cust.settings.fav_rating) || 0, fav_top: Number(cust.settings.fav_top) || 0 },
    (r) => `${r.tracks_qualify.toLocaleString()} of ${r.tracks_total.toLocaleString()} tracks qualify`);
  for (const p of cust.params.filter(isFav)) wrap.append(control(p, cust.settings[p.key], (v) => { cust.settings[p.key] = v; save(); refresh(); }));
  wrap.append(note);
  refresh();
  return wrap;
}

// Shelf bands mix this much of their accent into the background (CSS --fy-tint).
const paintTint = (n) => body && body.style.setProperty("--fy-tint", `${n ?? 13}%`);

function control(p, value, onSet) {
  let input;
  if (p.key === "tint") {
    const out = h("output", { text: `${value}%` });
    input = h("input", { type: "range", min: p.min, max: p.max, step: 1, value });
    input.addEventListener("input", () => { out.textContent = `${input.value}%`; paintTint(input.value); });
    input.addEventListener("change", () => onSet(Number(input.value)));
    return h("label", { class: "fy-field fy-field--range" }, h("span", { text: "Tint strength" }), input, out);
  }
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
  // A checkbox sits at the left edge, in front of its label.
  const label = h("label", { class: "fy-field" + (p.kind === "bool" ? " fy-field--bool" : "") }, ...(p.kind === "bool" ? [input, h("span", { text: p.label })] : [h("span", { text: p.label }), input]));
  if (!p.live) return label;
  const note = h("div", { class: "fy-cust-count" });
  const show = (v) => liveCount(note, { min_tracks: Math.max(1, Number(v) || 1) }, (r) => `${r.artists_qualify.toLocaleString()} of ${r.artists_total.toLocaleString()} artists qualify`);
  input.addEventListener("change", () => show(input.value));
  show(value);
  return h("div", { class: "fy-field-wrap" }, label, note);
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
  const row = h("div", { class: "fy-cust-row" + (inst.enabled ? "" : " is-off"), "data-id": inst.id, "data-type": inst.type },
    h("div", { class: "fy-cust-line" }, grip, on,
      h("div", { class: "fy-cust-name" }, h("div", { text: inst.title ? `${inst.title} (${t.name})` : t.name }),
        h("div", { class: "fy-cust-meta", text: t.available ? `${t.algorithm || t.category} · ${ROT[t.rotation]}` : `${t.reason} This shelf stays hidden until then.` })),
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
    if (t.editor === "sets") form.append(setsEditor(inst, t));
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

// The DJ Sets editor: up to 5 sets, each a name, a base, a twist, "one twist track in N" and a length. Prefab sets can be deleted and brought back.
function setsEditor(inst, t) {
  const o = t.editor_options, wrap = h("div", { class: "fy-sets" });
  const select = (label, options, value, onSet) => {
    const el = h("select", {}, ...options.map((c) => h("option", { value: String(c.value), text: c.label })));
    el.value = String(value);
    el.addEventListener("change", () => onSet((options.find((c) => String(c.value) === el.value) || {}).value));
    return h("label", { class: "fy-set-field" }, h("span", { text: label }), el);
  };
  const row = (st, i) => {
    const name = h("input", { type: "text", maxlength: 40, placeholder: "Set name", value: st.name, "aria-label": "Set name" });
    name.addEventListener("input", () => { st.name = name.value; save(); });
    const len = h("input", { type: "number", min: o.length[0], max: o.length[1], step: 1, value: st.length, "aria-label": "Tracks" });
    len.addEventListener("change", () => { const n = Math.max(o.length[0], Math.min(o.length[1], Math.round(Number(len.value)) || o.length[2])); len.value = n; st.length = n; save(); });
    return h("div", { class: "fy-set" },
      h("div", { class: "fy-set-top" }, name, ui.iconButton({ icon: ui.icons.trash, size: "sm", title: "Delete this set", onClick: () => change(() => { inst.data.splice(i, 1); }) })),
      h("div", { class: "fy-set-grid" },
        select("Base", o.bases, st.base, (v) => { st.base = v; save(); }), select("Twist", o.twists, st.twist, (v) => { st.twist = v; save(); }),
        select("Mix in", o.ratios, st.ratio, (v) => { st.ratio = v; save(); }), h("label", { class: "fy-set-field" }, h("span", { text: "Tracks" }), len)));
  };
  wrap.append(h("div", { class: "fy-cust-meta", text: `Sets (${inst.data.length} of ${o.max}). A set takes most of its tracks from the base and mixes in a twist track every few (“1 in 3”). Favorites follow the Global favorite definition.` }));
  inst.data.forEach((st, i) => wrap.append(row(st, i)));
  const have = new Set(inst.data.map((x) => x.preset).filter(Boolean));
  const missing = o.presets.filter((p) => !have.has(p.preset));
  wrap.append(h("div", { class: "fy-set-btns" },
    ui.button({ label: "Add a set", disabled: inst.data.length >= o.max, title: inst.data.length >= o.max ? `A shelf holds ${o.max} sets. Delete one first.` : "",
      onClick: () => change(() => { inst.data.push({ id: "s" + Date.now().toString(36), name: "", base: "favorites", twist: "never_played", ratio: 3, length: o.length[2] }); }) }),
    ui.button({ label: "Restore default sets", disabled: !missing.length || inst.data.length >= o.max, title: missing.length ? "Bring back the default sets that are missing, as far as there is room" : "All default sets are here",
      onClick: () => change(() => { for (const p of missing) if (inst.data.length < o.max) inst.data.push({ ...p }); }) })));
  return wrap;
}

function storeList() {
  const wrap = h("div", { class: "fy-store" });
  const order = ["Algorithm", "Collection"];
  for (const cat of order) {
    const types = cust.list.filter((t) => t.category === cat);
    if (!types.length) continue;
    wrap.append(h("div", { class: "fy-store-cat", "data-cat": cat, text: cat }));
    for (const t of types) {
      const count = cust.layout.filter((r) => r.type === t.id).length;
      wrap.append(h("div", { class: "fy-store-item" + (count ? " is-added" : "") },
        h("div", { class: "fy-store-text" }, h("div", { class: "fy-store-name" }, h("span", { text: t.name }), count ? h("span", { class: "fy-store-count", title: `On your page ${count} ${count === 1 ? "time" : "times"}`, text: `×${count}` }) : null), h("div", { class: "fy-store-desc", text: t.description }),
          h("div", { class: "fy-cust-meta", text: [t.algorithm, ROT[t.rotation], t.available ? "" : t.reason].filter(Boolean).join(" · ") })),
        ui.button({ label: "Add", disabled: !t.available, title: t.available ? "" : t.reason,
          onClick: () => change(() => { const id = ""; cust.layout.push({ id, type: t.id, enabled: true, title: "", subtitle: "", params: Object.fromEntries(t.params.map((p) => [p.key, p.default])), data: null }); }) })));
    }
  }
  return wrap;
}

function pageSettings() {
  const wrap = h("div", { class: "fy-cust-form fy-cust-form--page" });
  for (const p of cust.params.filter((q) => !isFav(q))) wrap.append(control(p, cust.settings[p.key], (v) => { cust.settings[p.key] = v; save(); }));
  return wrap;
}

function resetButton() {
  return h("div", { class: "fy-cust-form fy-cust-form--page" }, ui.button({ label: "Reset to the default layout", onClick: async () => {
    if (!(await ui.confirm({ title: "Reset For you?", message: "Your shelves go back to the starting set. Added shelves and their settings are lost.", confirmLabel: "Reset", danger: true }))) return;
    try {
      const res = await api.post("/api/foryou/layout/reset", {});
      cust.layout = res.layout; cust.settings = res.settings; cust.open = new Set(); cust.dirty = true;
      renderCust();
    } catch (err) { ui.toast(err.message || "Could not reset.", { kind: "error" }); }
  } }));
}
