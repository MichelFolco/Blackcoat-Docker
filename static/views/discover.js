// Explore > Discover. Artists you do not own. The toolbar is the shared filter header with the Tracks pills; the filtered
// tracks choose the seed artists (see app/routes/discover.py). Data: POST /api/artists/discover, re-read while the
// server is still fetching. Nothing is searched until the Search button (or Enter) is used: filters and settings only
// change the pending request, `applied` is the request the results on screen came from.
import { createFilterField } from "./_shared.js";

const { escapeHtml, api, ui } = window.GM;

const PRESETS = [["", "Whole library"], ["listening", "My listening"], ["starred", "Starred and top rated"], ["top", "50 most played"]];
let el = null, grid = null, progressEl = null, toolbar = null, field = null, menu = null, presetSel = null, presetPill = null, sliderEl = null, sourceEl = null, tip = null, hiddenBtn = null, phone = null, place = null;
let goBtn = null, introEl = null, pillsRow = null, amReason = "", applied = null;
let timer = null, token = 0, lastSig = "";
let st = { preset: "", deep: 0, showHidden: false };

const count = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n);
const persist = () => window.GM.viewState && window.GM.viewState.set("artistsDiscover", { preset: st.preset, source: st.source, deep: st.deep, search: field.getSearch(), pills: field.getPills() });
const params = () => ({ criteria: { search: field.getSearch(), conditions: field.getConditions() }, preset: st.preset, source: st.source, deep: st.deep });

// The pending request changed: remember it, tell the person whether the results on screen are out of date.
function pending() {
  persist();
  syncUi();
}

function syncUi() {
  if (!goBtn) return;
  const stale = !applied || JSON.stringify(params()) !== JSON.stringify({ criteria: applied.criteria, preset: applied.preset, source: applied.source, deep: applied.deep });
  goBtn.classList.toggle("ui-btn--primary", stale);
  goBtn.classList.toggle("ui-btn--soft", !stale);
  goBtn.title = !applied ? "Find similar artists" : stale ? "Filters changed: search again" : "Refresh the suggestions";
  // Clear removes the search text, the filter pills and the Based on preset: shown while any of them is set.
  toolbar.clearAllBtn.hidden = !(st.preset || field.getSearch() || field.getPills().length);
  for (const b of sourceEl.children) {
    b.disabled = b.dataset.source === "audiomuse" && !!amReason;
    b.title = b.disabled ? amReason : b.dataset.source === "audiomuse" ? "Artists you do not own, found through the artists AudioMuse hears as similar" : "Artists you do not own";
    b.setAttribute("aria-pressed", String(b.dataset.source === st.source));
  }
}

// Back to the instructions: no request applied, no results, no count.
function resetResults() {
  clearTimeout(timer);
  token++;
  applied = null;
  amReason = "";
  lastSig = "";
  st.showHidden = false;
  grid.hidden = true;
  grid.innerHTML = "";
  introEl.hidden = false;
  progressEl.hidden = true;
  hiddenBtn.hidden = true;
  toolbar.ribbon.querySelector(".result-count").textContent = "";
}

// Take the pending request and run it.
function search() {
  persist();
  applied = params();
  st.showHidden = false;
  lastSig = "";
  introEl.hidden = true;
  grid.hidden = false;
  syncUi();
  load();
}

export function mount(root) {
  unmount();
  const page = ui.page(root, {});
  el = page.body;
  el.classList.add("artists-discover");
  const saved = (window.GM.viewState && window.GM.viewState.get("artistsDiscover")) || {};
  st = { preset: saved.preset || "", source: saved.source || "listenbrainz", deep: Math.round((Number(saved.deep) || 0) * 2) / 2, showHidden: false };

  presetSel = GM.h("select", { class: "discover-preset", "aria-label": "Based on", title: "Based on" });
  presetSel.innerHTML = PRESETS.map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
  const slider = GM.h("label", { class: "discover-deep", title: "Right: fewer listeners and stronger links count for more" });
  slider.innerHTML = `<span>Deep cuts:</span><input type="range" min="0" max="1" step="0.5" value="${st.deep}" aria-label="Deep cuts">`;
  goBtn = ui.button({ label: "Search", tone: "soft", title: "Find similar artists", onClick: () => search() });
  goBtn.classList.add("m-glyph", "m-glyph--search");   // a phone shows the glyph alone
  goBtn.setAttribute("aria-label", "Search");
  toolbar = ui.filterToolbar({ placeholder: "Set filters, then get similar music recommendations", viewTitle: "Options", buttons: [goBtn] });
  toolbar.setView("Options", "", "Options");
  page.page.insertBefore(toolbar.el, el);

  sliderEl = slider;
  sourceEl = GM.h("div", { class: "discover-source", role: "group", "aria-label": "Suggestions from" });
  sourceEl.innerHTML = [["listenbrainz", "ListenBrainz"], ["audiomuse", "AudioMuse AI"]].map(([v, t]) => `<button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" data-source="${v}">${t}</button>`).join("");
  sourceEl.addEventListener("click", (e) => { const b = e.target.closest("button:not([disabled])"); if (b) { st.source = b.dataset.source; pending(); } });
  // The preset has its own removable pill: a ranking such as "50 most played" is not a filter condition.
  presetPill = GM.h("span", { class: "filter-pill" });
  // The pills sit on their own row, so the "Based on" count and Clear below them read as one line.
  pillsRow = GM.h("div", { class: "discover-pills" });
  pillsRow.append(presetPill, toolbar.ribbonScroll);
  toolbar.ribbon.prepend(pillsRow);
  const setPreset = (v) => {
    st.preset = presetSel.value = v;
    presetPill.hidden = !v;
    presetPill.innerHTML = v ? `<span class="filter-pill-type">Based on</span><span class="filter-pill-value">${PRESETS.find((p) => p[0] === v)[1]}</span><button type="button" class="filter-pill-x" aria-label="Remove preset">×</button>` : "";
  };
  setPreset(st.preset);
  presetSel.addEventListener("change", () => { setPreset(presetSel.value); pending(); });
  presetPill.addEventListener("click", (e) => { if (e.target.closest("button")) { setPreset(""); pending(); } });
  const range = slider.querySelector("input");
  // Deep cuts only re-ranks what the server already fetched, so it applies to the results on screen without a new search.
  range.addEventListener("change", () => {
    st.deep = Number(range.value);
    if (applied) { applied = { ...applied, deep: st.deep }; lastSig = ""; load(); }
    pending();
  });

  field = createFilterField({ toolbar, scope: "tracks", initialPills: saved.pills || [], initialSearch: saved.search || "", onChange: pending });
  // Clear (right of the "Based on" line) also drops the preset; the field's own handler clears the text and the pills.
  toolbar.clearAllBtn.addEventListener("click", () => { setPreset(""); resetResults(); pending(); });
  // Enter in the search box searches, unless it just picked a suggestion.
  toolbar.input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.defaultPrevented) search(); });

  toolbar.el.classList.add("discover-tools");
  hiddenBtn = GM.h("button", { type: "button", class: "ui-btn ui-btn--sm ui-btn--ghost" }, "Hidden artists");
  hiddenBtn.hidden = true;   // until a search has run
  hiddenBtn.addEventListener("click", () => { st.showHidden = !st.showHidden; lastSig = ""; load(); });
  menu = ui.popover({ anchor: toolbar.viewBtn, content: `<div class="discover-menu"></div>` });
  const menuBody = menu.el.querySelector(".discover-menu");
  const row = GM.h("div", { class: "discover-row" });
  toolbar.append(row);
  // One set of controls: in a row under the filters on desktop, in the Options menu on a phone.
  phone = window.matchMedia("(max-width: 700px)");
  place = () => {
    menu.el.classList.remove("show");
    (phone.matches ? menuBody : row).append(presetSel, sourceEl, sliderEl, hiddenBtn);
  };
  phone.addEventListener("change", place);
  place();

  el.innerHTML = `<progress class="discover-progress" max="1" hidden aria-label="Fetching ListenBrainz data"></progress>
    <ol class="dl-steps discover-intro">
      <li><strong>Set filters</strong><span>Filter your tracks, or pick a Based on preset. The artists behind those tracks are the starting point.</span></li>
      <li><strong>Choose a source</strong><span>ListenBrainz uses collaborative filtering, based on patterns of what you and similar listeners play, to generate recommendations. AudioMuse uses sonic analysis, based on tempo, energy, timbre and audio embeddings, to find artists in your library that sound similar and propose new artists based on those. It works on 25 artists or fewer: narrow the filters or pick a Based on preset until the selection fits.</span></li>
      <li><strong>Set Deep cuts</strong><span>Left favours artists similar to many of your artists: familiar, safe picks. Right favours artists with a few strong links and fewer listeners: lesser-known finds.</span></li>
      <li><strong>Search</strong><span>Press Search or Enter. Changing a filter, preset or source does not search by itself; Deep cuts re-sorts the suggestions at once. Clear returns to these instructions.</span></li>
    </ol>
    <div class="album-grid artist-grid discover-grid" hidden></div>`;
  grid = el.querySelector(".discover-grid");
  introEl = el.querySelector(".discover-intro");
  progressEl = el.querySelector("progress");
  el.addEventListener("click", onClick);
  el.addEventListener("keydown", onKey);
  grid.addEventListener("error", onImageError, true);
  document.addEventListener("click", closeTipOutside);
  document.addEventListener("keydown", closeTipKey);
  window.addEventListener("scroll", closeTip, true);
  syncUi();
}

export function unmount() {
  clearTimeout(timer);
  token++;
  closeTip();
  document.removeEventListener("click", closeTipOutside);
  document.removeEventListener("keydown", closeTipKey);
  window.removeEventListener("scroll", closeTip, true);
  if (field) field.destroy();
  if (menu) menu.destroy();
  if (phone) phone.removeEventListener("change", place);
  if (toolbar) toolbar.el.remove();
  if (el) { el.removeEventListener("click", onClick); el.removeEventListener("keydown", onKey); }
  el = grid = progressEl = toolbar = field = menu = goBtn = introEl = pillsRow = null;
  applied = null;
  amReason = "";
  lastSig = "";
}

function closeTip() { if (tip) tip.remove(); tip = null; }
const closeTipOutside = (e) => { if (tip && !tip.contains(e.target) && !e.target.closest(".discover-why")) closeTip(); };
const closeTipKey = (e) => { if (e.key === "Escape") closeTip(); };

// Every artist behind a suggestion, shown under (or above) its caption.
function showTip(anchor) {
  const names = JSON.parse(anchor.dataset.why);
  closeTip();
  tip = GM.h("div", { class: "discover-tip", role: "tooltip" });
  tip.innerHTML = `<div class="view-menu-title">Sounds like</div>${names.map((n) => `<div>${escapeHtml(n)}</div>`).join("")}`;
  document.body.append(tip);
  const r = anchor.getBoundingClientRect(), h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
}

function onKey(ev) {
  if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches('.album-card-art[data-act="open"]')) { ev.preventDefault(); ev.target.click(); }
}

function onImageError(ev) {
  if (ev.target.tagName !== "IMG") return;
  ev.target.closest(".album-card-art").classList.add("no-art");
  ev.target.remove();
}

async function onClick(ev) {
  const why = ev.target.closest(".discover-why");
  if (why) { showTip(why); return; }
  if (ev.target.closest('[data-act="retry"]')) { lastSig = ""; load(true); return; }
  const btn = ev.target.closest("[data-act]");
  const card = btn && btn.closest("[data-mbid]");
  if (!card) return;
  const { mbid, name } = card.dataset;
  if (btn.dataset.act === "open") {
    window.GM.detail.open("artist", mbid ? { artist: name, mbid } : { artist: name });
  } else if (btn.dataset.act === "hide") {
    await api.post("/api/artists/discover/hide", { mbid, name });
    ui.toast(`${name} will not be suggested again.`, { action: { label: "Undo", onClick: () => restore(mbid, name) } });
    lastSig = "";
    load();
  } else if (btn.dataset.act === "restore") {
    await restore(mbid, name);
  }
}

async function restore(mbid, name) {
  await api.post("/api/artists/discover/unhide", { mbid, name });
  lastSig = "";
  if (el) load();
}

// Always reads the applied request, never the controls: hiding an artist or polling must not pick up unsearched changes.
async function load(retry = false) {
  if (!applied) return;
  const my = ++token;
  clearTimeout(timer);
  let data;
  try {
    data = await api.post("/api/artists/discover", { criteria: applied.criteria,
      preset: applied.preset, source: applied.source, deep: applied.deep, hidden: st.showHidden, retry });
  } catch (e) {
    data = { enabled: true, error: `Could not load Discover: ${e.message}` };
  }
  if (my !== token || !grid) return;
  const sig = JSON.stringify(data);
  if (sig !== lastSig) { lastSig = sig; render(data); }
  const s = data.status;
  if (s && (s.running || s.pop_running || s.am_running)) timer = setTimeout(load, 4000);
}

const emptyState = (text) => `<div class="empty-state">${text}</div>`;

function render(d) {
  const s = d.status || {};
  toolbar.el.hidden = d.enabled === false;
  progressEl.hidden = !(s.running || s.pop_running || s.am_running);
  if (s.running && s.total) progressEl.value = s.done / s.total; else progressEl.removeAttribute("value");
  if (!d.enabled) { grid.innerHTML = emptyState("Turn on ListenBrainz in Settings to get artist suggestions."); return; }
  if (d.error) { grid.innerHTML = emptyState(escapeHtml(d.error)); return; }

  amReason = d.am_reason || "";
  hiddenBtn.hidden = false;
  syncUi();
  toolbar.ribbon.querySelector(".result-count").textContent = `Based on ${d.tracks.toLocaleString()} track${d.tracks === 1 ? "" : "s"} by ${d.seeds.toLocaleString()} artist${d.seeds === 1 ? "" : "s"}`;
  hiddenBtn.textContent = st.showHidden ? "Back to suggestions" : `Hidden artists (${d.hidden_count})`;

  if (st.showHidden) {
    grid.innerHTML = d.hidden.length ? d.hidden.map(hiddenCard).join("") : `<div class="empty-state">Nothing is hidden.</div>`;
    return;
  }
  if (!d.items.length) {
    grid.innerHTML = emptyState(
      s.running || s.am_running ? "Looking for suggestions…"
        : !d.seeds ? "No artists match this filter."
        : d.source === "audiomuse" ? "AudioMuse found no similar artists with a MusicBrainz id."
          : s.failed ? `ListenBrainz data could not be fetched. ${escapeHtml(s.error || "")} <button type="button" class="ui-btn ui-btn--tint" data-act="retry">Retry now</button>`
            : "No suggestions for this filter. Widen it or move the slider towards Deep cuts.");
    return;
  }
  grid.innerHTML = d.items.map(card).join("");
}

const BLOCK_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>`;

// The picture (and the name) open the artist's details; the block glyph on the picture's top right hides the artist.
function card(a) {
  const extra = a.because.length - 3;
  const because = `Sounds like ${a.because.slice(0, 3).join(", ")}${extra > 0 ? ` +${extra}` : ""}`;
  const name = escapeHtml(a.name);
  const fallback = a.owned ? `/api/tracks/${encodeURIComponent(a.cover_track_id)}/cover?size=400` : "";
  const src = !a.owned ? `/api/artists/discover/image?mbid=${encodeURIComponent(a.mbid)}`
    : a.image_art ? `/api/artists/image?art=${encodeURIComponent(a.image_art)}&size=400` : fallback;
  return `
    <div class="album-card artist-card discover-card" data-mbid="${escapeHtml(a.mbid || "")}" data-name="${name}">
      <div class="album-card-art" data-act="open" role="button" tabindex="0" title="Open ${name}">
        <img src="${src}" loading="lazy" alt="">
        ${a.owned ? "" : `<button type="button" class="discover-block" data-act="hide" title="Do not suggest ${name} again" aria-label="Do not suggest ${name} again">${BLOCK_ICON}</button>`}
      </div>
      <div class="album-card-info">
        <div class="album-card-title" data-act="open"><span class="album-card-title-text">${name}</span></div>
        <button type="button" class="album-card-artist discover-why" data-why="${escapeHtml(JSON.stringify(a.because))}">${escapeHtml(because)}</button>
        ${a.listeners != null ? `<div class="artist-card-origin">${count(a.listeners)} listeners</div>` : ""}
      </div>
    </div>`;
}

function hiddenCard(a) {
  return `
    <div class="album-card artist-card discover-card" data-mbid="${escapeHtml(a.mbid)}" data-name="${escapeHtml(a.name)}">
      <div class="album-card-art no-art"></div>
      <div class="album-card-info">
        <div class="album-card-title"><span class="album-card-title-text">${escapeHtml(a.name)}</span></div>
        <div class="discover-actions"><button type="button" class="ui-btn ui-btn--tint" data-act="restore">Restore</button></div>
      </div>
    </div>`;
}
