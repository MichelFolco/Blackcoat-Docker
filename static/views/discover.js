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
  grid.innerHTML = emptyState("Looking for suggestions…");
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
  slider.innerHTML = `<span>Deep cuts:</span><em>Familiar</em><input type="range" min="0" max="1" step="0.5" value="${st.deep}" aria-label="Deep cuts, from familiar to obscure"><em>Obscure</em>`;
  goBtn = ui.button({ label: "Search", tone: "soft", title: "Find similar artists", onClick: () => search() });
  goBtn.classList.add("m-glyph", "m-glyph--search");   // a phone shows the glyph alone
  goBtn.setAttribute("aria-label", "Search");
  toolbar = ui.filterToolbar({ placeholder: "Set filters, then get similar music recommendations", viewTitle: "Options", buttons: [goBtn] });
  toolbar.setView("Options", "", "Options");
  page.page.insertBefore(toolbar.el, el);

  sliderEl = slider;
  sourceEl = GM.h("div", { class: "discover-source", role: "group", "aria-label": "Suggestions from" });
  sourceEl.innerHTML = [["listenbrainz", "Similar listeners", "ListenBrainz"], ["audiomuse", "Similar sound", "AudioMuse"]].map(([v, t, engine]) => `<button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" data-source="${v}">${t}<small class="discover-engine">${engine}</small></button>`).join("");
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
    <div class="discover-intro"><p class="intro-lead">Find artists you don't own yet.</p><ol class="dl-steps">
      <li><strong>Pick a starting point</strong><span>Set filters or a Based on preset. The artists behind those tracks seed the search.</span></li>
      <li><strong>Choose a source</strong><span><b class="is-lb">Similar listeners</b> (ListenBrainz) recommends from what people with similar taste play.<br><b class="is-am">Similar sound</b> (AudioMuse) finds library artists that sound like your selection, by tempo, energy and timbre, then proposes new artists from them. Limit: 25 artists.</span></li>
      <li><strong>Set Deep cuts</strong><span>Familiar favours artists linked to many of yours. Obscure favours fewer listeners and a few strong links.</span></li>
      <li><strong>Press Search</strong><span>Only Search or Enter starts a search. Deep cuts re-sorts results at once; Clear returns here.</span></li>
    </ol></div>
    <div class="discover-results" hidden></div>`;
  grid = el.querySelector(".discover-results");
  introEl = el.querySelector(".discover-intro");
  progressEl = el.querySelector("progress");
  el.addEventListener("click", onClick);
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
  if (el) { el.removeEventListener("click", onClick); }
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
  tip.innerHTML = `<div class="view-menu-title">Linked to</div>${names.map((n) => `<div>${escapeHtml(n)}</div>`).join("")}`;
  document.body.append(tip);
  const r = anchor.getBoundingClientRect(), h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
}

function onImageError(ev) {
  if (ev.target.tagName !== "IMG") return;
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
  if (btn.dataset.act === "seed") {
    window.GM.detail.open("artist", { artist: btn.dataset.seed });
  } else if (btn.dataset.act === "open") {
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
  grid.dataset.source = d.source || "";
  if (!d.enabled) { grid.innerHTML = emptyState("Turn on ListenBrainz in Settings to get artist suggestions."); return; }
  if (d.error) { grid.innerHTML = emptyState(escapeHtml(d.error)); return; }

  amReason = d.am_reason || "";
  hiddenBtn.hidden = false;
  syncUi();
  toolbar.ribbon.querySelector(".result-count").textContent = `Based on ${d.tracks.toLocaleString()} track${d.tracks === 1 ? "" : "s"} by ${d.seeds.toLocaleString()} artist${d.seeds === 1 ? "" : "s"}`;
  hiddenBtn.textContent = st.showHidden ? "Back to suggestions" : `Hidden artists (${d.hidden_count})`;

  if (st.showHidden) {
    grid.innerHTML = d.hidden.length ? `<div class="discover-list">${d.hidden.map(hiddenCard).join("")}</div>` : `<div class="empty-state">Nothing is hidden.</div>`;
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
  const max = Math.max(...d.items.map((a) => a.support));
  const top = d.items.slice(0, 3), rest = d.items.slice(3);
  const how = d.source === "audiomuse" ? "Similar sound" : "Similar listeners";
  grid.innerHTML = `<h2 class="discover-head">Top picks <span>${how}</span></h2>
    <div class="discover-spot">${top.map((a, i) => card(a, i, max)).join("")}</div>
    ${rest.length ? `<h2 class="discover-head">More to explore <span>${rest.length} artists</span></h2>
    <div class="discover-list">${rest.map((a, i) => card(a, i + 3, max)).join("")}</div>` : ""}`;
}

const BLOCK_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>`;

// One suggestion. The first three are drawn large (.discover-spot), the rest as compact rows: same markup.
// The library artists behind it are buttons that open their details; the bar compares how many there are.
function card(a, index, max) {
  const name = escapeHtml(a.name);
  const shown = index < 3 ? 3 : 2, extra = a.because.length - shown;
  const chips = a.because.slice(0, shown).map((n) => `<button type="button" class="discover-chip" data-act="seed" data-seed="${escapeHtml(n)}" title="Open ${escapeHtml(n)}">${escapeHtml(n)}</button>`).join("");
  const more = extra > 0 ? `<button type="button" class="discover-chip discover-why" data-why="${escapeHtml(JSON.stringify(a.because))}" aria-label="Show all ${a.because.length} artists">+${extra}</button>` : "";
  return `
    <article class="discover-card" data-mbid="${escapeHtml(a.mbid)}" data-name="${name}">
      <div class="discover-pic">
        <button type="button" class="discover-art" data-act="open" title="Open ${name}" aria-label="Open ${name}">
          <span aria-hidden="true">${escapeHtml([...a.name][0] || "?")}</span>
          <img src="/api/artists/discover/image?mbid=${encodeURIComponent(a.mbid)}" loading="lazy" alt="">
        </button>
        <b class="discover-rank">${index + 1}</b>
      </div>
      <div class="discover-body">
        <button type="button" class="discover-name" data-act="open">${name}</button>
        <div class="discover-facts">Linked to ${a.support} of your artist${a.support === 1 ? "" : "s"}${a.listeners != null ? `<span>${count(a.listeners)} listeners</span>` : ""}</div>
        <div class="discover-meter" aria-hidden="true"><i style="width:${Math.round(100 * a.support / max)}%"></i></div>
        <div class="discover-chips">${chips}${more}</div>
      </div>
      <button type="button" class="discover-block" data-act="hide" title="Do not suggest ${name} again" aria-label="Do not suggest ${name} again">${BLOCK_ICON}</button>
    </article>`;
}

function hiddenCard(a) {
  return `
    <div class="discover-card is-hidden" data-mbid="${escapeHtml(a.mbid)}" data-name="${escapeHtml(a.name)}">
      <span class="discover-name">${escapeHtml(a.name)}</span>
      <button type="button" class="ui-btn ui-btn--sm ui-btn--tint" data-act="restore">Restore</button>
    </div>`;
}
