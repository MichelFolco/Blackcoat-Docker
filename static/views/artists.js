// Artists view: grid of artist cards (one per album artist), with the same toolbar as the Albums tab.
// The toolbar (search box, pill ribbon, View button, selection line) is GM.ui.filterToolbar / GM.ui.selectionBar,
// driven by _shared.js::createFilterField with scope "artists": pills are Artist, Genre, Country and Area.
// Data source: GET /api/artists. Country and Area come from MusicBrainz (app/artist_origin.py), looked up in the
// background, so the list fills in while the first pass runs; while lookups are pending this view re-reads itself.
//
// Visual/session state (search, pills, sort, page size) is restored from the view-state store on mount and written
// back on every change. The page number is never persisted.
import { createFilterField, cardSizeMenuHTML, bindCardSize, applyCardSize, clampCardSize } from "./_shared.js";

const { escapeHtml, api, ui } = window.GM;
const { favoriteButtonHTML, ratingHTML, ratingSummaryHTML, playPauseButtonHTML, setFavoriteState, setRatingState } = window.GM.controls;

let root = null;
let renderToken = 0;
let filterField = null;
let pagination = null;
let currentPage = 1;
let artistTotal = 0;
let toolbar = null;
let selBarUI = null;
let queueAllRow = null;
let originTimer = null;
let mode = "library";       // "library" or "discover" (the Library | Discover switch)
let pageEl = null;          // the page's elements, for the switch
let discoverEl = null;
let discoverMod = null;
let lastSig = "";           // the last page drawn, as JSON: an identical re-read draws nothing
let countries = null;       // [{code, name}] for the origin dialog, fetched on first use

let pageSize = 50;
let cardSize = 160;   // the grid's minimum card width (px), set by the View menu slider
let sortKey = "name";
let sortDir = "asc";
let randomSeed = "";

const SORTS = [["name", "Name"], ["albums", "Albums"], ["tracks", "Tracks"], ["rating", "Rating"], ["added", "Added"], ["plays", "Play count"], ["country", "Country"], ["random", "Random"]];
const DEFAULT_DIR = { name: "asc", albums: "desc", tracks: "desc", rating: "desc", added: "desc", plays: "desc", country: "asc", random: "asc" };
let sortMenu = null;

// key (lower-case artist name) -> {key, artist, artist_id}, in the order picked. Survives paging; not persisted.
const selection = new Map();
// What each listed artist currently shows as its origin (country code, area), by lowercase name: the Set country dialog opens with it.
const originOf = new Map();
const noteOrigin = (a) => originOf.set(a.artist.toLowerCase(), { code: a.country_code || "", area: (a.area || a.begin_area || "").trim() });
let selPlayBtn = null;
const isTouch = !!(window.matchMedia && window.matchMedia("(hover: none)").matches);
let revealedCard = null;

function revealCard(card) {
  if (revealedCard === card) return;
  collapseRevealed();
  card.dataset.revealed = "true";
  revealedCard = card;
}

function collapseRevealed() {
  if (revealedCard) {
    delete revealedCard.dataset.revealed;
    revealedCard = null;
  }
}

function persistArtistsState() {
  if (!window.GM || !window.GM.viewState || !filterField) return;
  window.GM.viewState.set("artists", { search: filterField.getSearch(), pills: filterField.getPills(), sortKey, sortDir, randomSeed, pageSize, cardSize, mode });
}

export function mount(mountRoot) {
  root = mountRoot;
  const saved = (window.GM && window.GM.viewState) ? window.GM.viewState.get("artists") : {};
  pageSize = saved.pageSize ?? 50;
  cardSize = clampCardSize(saved.cardSize);
  sortKey = saved.sortKey ?? "name";
  sortDir = saved.sortDir ?? "asc";
  randomSeed = saved.randomSeed ?? "";
  currentPage = 1;
  lastSig = "";

  const page = ui.page(root, {});
  toolbar = ui.filterToolbar({ placeholder: "Search or filter…", viewTitle: "Sort and view options" });
  page.page.insertBefore(toolbar.el, page.body);

  filterField = createFilterField({
    toolbar,
    scope: "artists",
    initialPills: Array.isArray(saved.pills) ? saved.pills.filter((p) => p.type !== "field" && p.type !== "album") : [],
    initialSearch: saved.search || "",
    onChange: () => { currentPage = 1; persistArtistsState(); syncSaveBtn(); loadAndRender(); },
  });
  // "Save as playlist" shows while there is a search or a filter to save.
  function syncSaveBtn() { if (!filterField) return; toolbar.saveBtn.hidden = !(filterField.getSearch() || filterField.getConditions().length); }
  syncSaveBtn();
  toolbar.saveBtn.addEventListener("click", () => window.GM.smartPlaylist.saveFilter({ scope: "artists", search: filterField.getSearch(), conditions: filterField.getConditions() }));

  sortMenu = ui.popover({ anchor: toolbar.viewBtn, content: sortMenuHTML() });
  sortMenu.el.addEventListener("click", onSortMenuClick);
  applyCardSize(page.body, cardSize);
  bindCardSize(sortMenu.el, page.body, (size) => { cardSize = size; persistArtistsState(); });
  queueAllRow = sortMenu.el.querySelector('[data-act="queue-all"]');
  syncSortUI();
  syncQueueAllRow();
  buildSelectionBar();

  page.body.innerHTML = `<div class="artists-origin" id="artistsOrigin" hidden></div><div class="album-grid artist-grid" id="artistGrid"></div>`;
  page.body.classList.remove("has-selection");

  // Library | Discover: Discover is its own screen inside this tab (artists-discover.js), loaded on first use.
  mode = saved.mode === "discover" ? "discover" : "library";
  pageEl = page;
  const modeBar = window.GM.h("div", { class: "artists-modes", role: "group", "aria-label": "Artists mode" });
  modeBar.innerHTML = `<button type="button" data-mode="library">Library</button><button type="button" data-mode="discover" title="Artists you do not own, suggested from your listening">Discover</button>`;
  modeBar.addEventListener("click", (ev) => { const b = ev.target.closest("[data-mode]"); if (b) setMode(b.dataset.mode); });
  page.page.insertBefore(modeBar, toolbar.el);
  discoverEl = window.GM.h("div", { class: "page-body artists-discover", style: "display:none" });
  page.page.append(discoverEl);

  pagination = window.GM.ui.pagination({
    defaultPageSize: pageSize,
    onPageChange(newPage) { currentPage = newPage; loadAndRender(); },
    onPageSizeChange(newSize) { pageSize = newSize; currentPage = 1; persistArtistsState(); loadAndRender(); },
  });
  page.body.append(pagination.el);

  page.body.addEventListener("click", onGridClick);
  page.body.addEventListener("mouseover", onGridHoverIn);
  page.body.addEventListener("mouseout", onGridHoverOut);
  page.body.addEventListener("focusin", onGridHoverIn);
  page.body.addEventListener("focusout", onGridHoverOut);
  if (isTouch) document.addEventListener("pointerdown", onDocumentPointerDown, true);

  document.addEventListener("gm:library-refreshed", onLibraryRefreshed);
  window.GM.artists = window.GM.artists || {};   // the keybinds (Shift+A, Ctrl+Shift+A) reach the tab through these
  window.GM.artists.togglePage = togglePage;
  window.GM.artists.toggleAllMatches = toggleAllMatches;
  setMode(mode, true);
}

async function setMode(next, first = false) {
  if (!pageEl || (next === mode && !first)) return;
  mode = next;
  const discover = mode === "discover";
  pageEl.page.querySelectorAll(".artists-modes button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  toolbar.el.style.display = discover ? "none" : "";
  pageEl.body.style.display = discover ? "none" : "";
  discoverEl.style.display = discover ? "" : "none";
  persistArtistsState();
  if (discover) {
    discoverEl.innerHTML = `<div class="empty-state">Loading…</div>`;
    try {
      discoverMod = discoverMod || await import("./artists-discover.js");
    } catch (e) {
      if (discoverEl) discoverEl.innerHTML = `<div class="empty-state">Discover could not be loaded (${window.GM.escapeHtml(String(e && e.message || e))}). Check that static/views/artists-discover.js is installed, then reload the page.</div>`;
      return;
    }
    if (mode === "discover" && discoverEl) discoverMod.mount(discoverEl);
  } else {
    if (discoverMod) discoverMod.unmount();
    loadAndRender();
  }
}

function onLibraryRefreshed(ev) {
  if (ev && ev.detail && ev.detail.changed === false) return;
  loadAndRender({ silent: true });
}

export function unmount() {
  document.removeEventListener("gm:library-refreshed", onLibraryRefreshed);
  clearTimeout(originTimer);
  originTimer = null;
  if (discoverMod) discoverMod.unmount();
  pageEl = discoverEl = null;
  renderToken++;
  if (window.GM && window.GM.artists) {
    delete window.GM.artists.togglePage;
    delete window.GM.artists.toggleAllMatches;
  }
  root = null;
  if (filterField) filterField.destroy();
  filterField = null;
  pagination = null;
  if (sortMenu) sortMenu.destroy();
  toolbar = selBarUI = queueAllRow = sortMenu = selPlayBtn = null;
  selection.clear();
  revealedCard = null;
  if (isTouch) document.removeEventListener("pointerdown", onDocumentPointerDown, true);
}

function listParams(p, size) {
  const params = new URLSearchParams({
    search: filterField.getSearch(), page: String(p), page_size: String(size), sort: sortKey, dir: sortDir,
    ...(sortKey === "random" && randomSeed ? { random_seed: randomSeed } : {}),
  });
  filterField.appendParams(params);
  return params;
}

async function loadAndRender({ silent = false } = {}) {
  const myToken = ++renderToken;
  const grid = document.getElementById("artistGrid");
  if (!grid) return;
  if (!silent) grid.innerHTML = `<div class="empty-state">Loading…</div>`;

  let data;
  try {
    data = await api.get("/api/artists?" + listParams(currentPage, pageSize));
  } catch (e) {
    if (myToken !== renderToken || silent) return;
    grid.innerHTML = `<div class="empty-state"><div class="glyph">${GM.ui.glyph('warning')}</div>${escapeHtml(e.message)}</div>`;
    artistTotal = 0;
    toolbar.setCount(null);
    syncQueueAllRow();
    return;
  }
  if (myToken !== renderToken || !root) return;

  const artists = data.artists || [];
  artistTotal = data.total || 0;
  toolbar.setCount(artistTotal, "artist");
  syncQueueAllRow();
  pagination.setState({ total: data.total || 0, page: data.page || currentPage, pageSize: data.page_size || pageSize });
  showOrigin(data.origin);

  // A background re-read (library change, lookups finishing) must not make the grid flash: draw nothing when the
  // page is identical, and when only the text lines changed (a country arrived) patch them in place.
  const sig = JSON.stringify([data.total, data.page, artists]);
  if (silent && sig === lastSig) return;
  const patched = silent && patchCards(artists);
  lastSig = sig;
  if (patched) return;

  if (!artists.length) {
    grid.innerHTML = `<div class="empty-state"><div class="glyph">${GM.ui.glyph('note')}</div>No artists match these filters.</div>`;
    return;
  }
  revealedCard = null;
  grid.innerHTML = artists.map(renderCard).join("");
  updateSelectionUI();
}

/* ------------------------------------------------------- country data */

// One line about the MusicBrainz lookups. While any are pending the list is re-read when one more has finished,
// so countries and places appear (and the Country sort and filters start to work) as the first pass goes.
function showOrigin(o) {
  const el = document.getElementById("artistsOrigin");
  if (!el || !o) return;
  const lookable = o.total - o.no_id;
  const unknown = o.no_id + (o.failed || 0);
  let text = "";
  if (o.pending > 0 || o.running) text = `Looking up where artists come from: ${(o.known + (o.failed || 0)).toLocaleString()} of ${lookable.toLocaleString()} done.`;
  else if (unknown > 0) {
    const parts = [];
    if (o.no_id) parts.push(`${o.no_id.toLocaleString()} of ${o.total.toLocaleString()} artist${o.total === 1 ? "" : "s"} ${o.no_id === 1 ? "has" : "have"} no MusicBrainz id`);
    if (o.failed) parts.push(`${o.failed.toLocaleString()} could not be looked up (retried automatically)`);
    text = `${parts.join(" and ")}. ${unknown === 1 ? "That artist shows" : "Those artists show"} as Unknown; select ${unknown === 1 ? "it" : "them"} and use Country in the selection bar to set one.`;
  }
  el.textContent = text;
  el.hidden = !text;

  // Re-read while lookups run (quickly) or are due (slowly); an idle worker is not polled. An identical answer
  // draws nothing, so polling costs one small request.
  clearTimeout(originTimer);
  originTimer = null;
  if (o.running) originTimer = setTimeout(() => { if (root) loadAndRender({ silent: true }); }, 3000);
  else if (o.pending > 0) originTimer = setTimeout(() => { if (root) loadAndRender({ silent: true }); }, 20000);
}

/* ------------------------------------------------------------------ card */

// Updates the text lines of the cards on screen when the page holds the same artists in the same order. Returns
// false when it does not (the caller then redraws).
function patchCards(artists) {
  const grid = document.getElementById("artistGrid");
  if (!grid) return false;
  const shown = [...grid.querySelectorAll(".artist-card")];
  if (shown.length !== artists.length || shown.some((c, i) => c.dataset.key !== artists[i].artist.toLowerCase())) return false;
  artists.forEach((a, i) => {
    const info = shown[i].querySelector(".album-card-info");
    const lines = [
      [".album-card-artist", `${plural(a.albums, "album")} · ${plural(a.track_count, "track")}`, "album-card-artist", ""],
      [".artist-card-origin", [a.place, a.country].filter(Boolean).join(", "), `artist-card-origin${a.origin_source === "manual" ? " is-manual" : ""}`, a.origin_source === "manual" ? "Set by hand" : "From MusicBrainz"],
      [".artist-card-genres", (a.genres || []).slice(0, 3).join(" · "), "artist-card-genres", ""],
    ];
    let anchor = null;
    for (const [selector, text, cls, title] of lines) {
      let el = info.querySelector(selector);
      if (text) {
        if (!el) { el = document.createElement("div"); anchor.after(el); }
        if (el.textContent !== text) el.textContent = text;
        el.className = cls;
        if (title) el.title = title; else el.removeAttribute("title");
      } else if (el) el.remove();
      anchor = el && el.isConnected ? el : anchor;
    }
  });
  return true;
}

function renderCard(a) {
  const key = a.artist.toLowerCase();
  noteOrigin(a);
  const rating = Math.max(0, Math.min(5, Math.round(Number(a.rating) || 0)));
  const fallback = `/api/tracks/${encodeURIComponent(a.cover_track_id)}/cover?size=400`;
  const src = a.image_art ? `/api/artists/image?art=${encodeURIComponent(a.image_art)}&size=400` : fallback;
  const counts = `${plural(a.albums, "album")} · ${plural(a.track_count, "track")}`;
  const origin = [a.place, a.country].filter(Boolean).join(", ");
  const genres = (a.genres || []).slice(0, 3).join(" · ");
  return `
    <div class="album-card artist-card" data-key="${escapeHtml(key)}" data-artist="${escapeHtml(a.artist)}" data-artist-id="${escapeHtml(a.artist_id || "")}">
      <div class="album-card-art">
        <img src="${src}" loading="lazy" alt="" data-fallback="${fallback}"
             onerror="if(this.dataset.fallback &amp;&amp; this.src.indexOf('/api/artists/image')&gt;-1){this.src=this.dataset.fallback;this.removeAttribute('data-fallback');}else{this.closest('.album-card-art').classList.add('no-art');this.remove();}">
        <button type="button" class="album-card-select" aria-label="Select artist" aria-pressed="false">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
        </button>
        ${ratingHTML({ rating, extraClass: "album-card-rating" })}
        ${favoriteButtonHTML({ starred: !!a.starred, extraClass: "album-card-fav" })}
        ${ratingSummaryHTML({ rating, extraClass: "album-card-rating-summary" })}
        ${playPauseButtonHTML({ extraClass: "album-card-play" })}
        ${cardTrayHTML()}
      </div>
      <div class="album-card-info">
        <div class="album-card-title"><span class="album-card-title-text">${escapeHtml(a.artist)}</span></div>
        <div class="album-card-artist">${escapeHtml(counts)}</div>
        ${origin ? `<div class="artist-card-origin${a.origin_source === "manual" ? " is-manual" : ""}" title="${a.origin_source === "manual" ? "Set by hand" : "From MusicBrainz"}">${escapeHtml(origin)}</div>` : ""}
        ${genres ? `<div class="artist-card-genres">${escapeHtml(genres)}</div>` : ""}
      </div>
    </div>`;
}

const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;

// Add to queue / play next: the small buttons to the right of the play button (the same tray as the album cards on the artist
// screen). Revealed with the card's other controls; one request, never a dialog.
const cardTrayHTML = () => `<div class="album-card-tray"><div class="album-card-tray-side">${window.GM.controls.queueButtonHTML("add")}${window.GM.controls.queueButtonHTML("next")}</div></div>`;

/* ------------------------------------------------------------- behavior */

async function onGridClick(ev) {
  const card = ev.target.closest(".artist-card");
  if (!card) {
    if (isTouch) collapseRevealed();
    return;
  }
  const artistId = card.dataset.artistId || "";

  if (ev.target.closest(".album-card-select") ||
      (selection.size > 0 && !ev.target.closest(".album-card-play, .album-card-act, .p-favorite, .p-rating"))) {
    toggleSelect(card);
    return;
  }
  if (isTouch && card.dataset.revealed !== "true") {
    revealCard(card);
    return;
  }
  if (!ev.target.closest(".album-card-play, .album-card-act, .p-favorite, .p-rating, .album-card-select")) {
    window.GM.detail.open("artist", { artist: card.dataset.artist, artistId });
    return;
  }

  // Add to queue / play next (no dialogs): every album of the artist.
  const actBtn = ev.target.closest(".album-card-act");
  if (actBtn && card.contains(actBtn)) {
    const add = actBtn.dataset.act === "add";
    try {
      await api.post("/api/queue/play-artists", { artists: [card.dataset.artist], mode: add ? "add" : "next", source: "artist" });
      ui.toast(add ? "Added the artist to the queue." : "The artist plays next.");
    } catch (err) {
      ui.toast((err && err.message) || (add ? "Couldn't add the artist to the queue." : "Couldn't queue the artist."), { kind: "error" });
    }
    return;
  }

  const playBtn = ev.target.closest(".album-card-play");
  if (playBtn && card.contains(playBtn)) {
    if (playBtn.disabled) return;
    playBtn.disabled = true;
    try {
      const res = await api.post("/api/queue/play-artists", { artists: [card.dataset.artist], mode: "replace", source: "artist" });
      if (res.started_track) window.GM.player.startTrack(res.started_track);
    } catch (err) {
      console.warn("Could not play artist:", err);
      ui.toast("Couldn't play that artist.", { kind: "error" });
    } finally {
      playBtn.disabled = false;
    }
    return;
  }

  const favBtn = ev.target.closest(".p-favorite");
  if (favBtn && card.contains(favBtn)) {
    if (!artistId) { ui.toast("This artist has no Navidrome id yet — reload the library.", { kind: "error" }); return; }
    const starred = favBtn.getAttribute("aria-pressed") !== "true";
    setFavoriteState(favBtn, starred);
    favBtn.disabled = true;
    try {
      const res = await api.post(`/api/artists/${encodeURIComponent(artistId)}/favorite`, { starred });
      if (!res.ok) throw new Error(res.error || "favorite failed");
    } catch (err) {
      setFavoriteState(favBtn, !starred);
      console.warn("Could not update favorite:", artistId, err);
      ui.toast(`Couldn't update the favourite: ${(err && err.message) || "unknown error"}`, { kind: "error" });
    } finally {
      favBtn.disabled = false;
    }
    return;
  }

  const starBtn = ev.target.closest(".p-rating button[data-rating]");
  if (starBtn) {
    if (!artistId) { ui.toast("This artist has no Navidrome id yet — reload the library.", { kind: "error" }); return; }
    const host = starBtn.closest(".p-rating");
    const clicked = Number(starBtn.dataset.rating);
    const current = Number(host.dataset.rating) || 0;
    const next = current === clicked ? 0 : clicked;
    setRatingState(host, next);
    try {
      const res = await api.post(`/api/artists/${encodeURIComponent(artistId)}/rating`, { rating: next });
      if (!res.ok) throw new Error(res.error || "rating failed");
    } catch (err) {
      setRatingState(host, current);
      console.warn("Could not update rating:", artistId, err);
      ui.toast(`Couldn't update the rating: ${(err && err.message) || "unknown error"}`, { kind: "error" });
    }
  }
}

function onDocumentPointerDown(ev) {
  if (!ev.target.closest(".artist-card")) collapseRevealed();
}

/* ------------------------------------------------------------------- sorting */

function sortMenuHTML() {
  const { selectPage: iSel, queueAll: iQ } = ui.icons;
  return `
    <div class="view-menu-title">Sort by</div>
    <div class="view-menu-seg">${SORTS.map(([k, l]) => `<button type="button" class="view-menu-opt" data-sort="${k}">${l}</button>`).join("")}</div>
    <div class="view-menu-seg">
      <button type="button" class="view-menu-opt" data-dir="desc">▼ Descending</button>
      <button type="button" class="view-menu-opt" data-dir="asc">▲ Ascending</button>
    </div>
    ${cardSizeMenuHTML(cardSize)}
    <button type="button" class="view-menu-row" data-act="select-page">${iSel}<span>Select all on this page</span></button>
    <button type="button" class="view-menu-row" data-act="queue-all" title="Add every album of every artist in this list to the queue">${iQ}<span>Queue all artists in this list</span></button>`;
}

function syncSortUI() {
  if (!toolbar || !sortMenu) return;
  const isRandom = sortKey === "random";
  const label = (SORTS.find(([k]) => k === sortKey) || SORTS[0])[1];
  toolbar.setView(label, isRandom ? "" : (sortDir === "asc" ? "▲" : "▼"),
    isRandom ? "Random order" : `Sort by ${label}, ${sortDir === "asc" ? "ascending" : "descending"}`);
  sortMenu.el.querySelectorAll("[data-sort]").forEach((b) => b.classList.toggle("is-active", b.dataset.sort === sortKey));
  sortMenu.el.querySelectorAll("[data-dir]").forEach((b) => {
    b.classList.toggle("is-active", !isRandom && b.dataset.dir === sortDir);
    b.disabled = isRandom;
  });
}

function syncQueueAllRow() {
  if (queueAllRow) queueAllRow.disabled = artistTotal === 0;
}

function onSortMenuClick(ev) {
  const s = ev.target.closest("[data-sort]");
  const d = ev.target.closest("[data-dir]");
  if (s) {
    sortKey = s.dataset.sort;
    sortDir = DEFAULT_DIR[sortKey];
    if (sortKey === "random") {
      randomSeed = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
  } else if (d) { sortDir = d.dataset.dir; }
  else if (ev.target.closest('[data-act="select-page"]')) { sortMenu.close(); selectPage(); return; }
  else if (ev.target.closest('[data-act="queue-all"]')) { sortMenu.close(); queueAll(); return; }
  else return;
  syncSortUI();
  currentPage = 1;
  persistArtistsState();
  loadAndRender();
}

/* --------------------------------------------------------- multi-selection */

const ICON_GLOBE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>';

function buildSelectionBar() {
  selPlayBtn = window.GM.controls.playActions({ onPlay: () => playSelected("replace"), onShuffle: () => playSelected("replace", true), onQueue: () => playSelected("add") });
  // Country: set the country and area of the selection by hand (it wins over MusicBrainz). Icon only on phones.
  const originBtn = window.GM.h("button", { type: "button", class: "ui-btn ui-btn--tint bulk-origin-btn", title: "Set the country and area of the selected artists", "aria-label": "Set country and area of the selected artists" });
  originBtn.innerHTML = `<span class="toolbar-btn-icon" aria-hidden="true">${ICON_GLOBE}</span><span class="toolbar-btn-label">Country</span>`;
  originBtn.addEventListener("click", openOriginDialog);
  selBarUI = ui.selectionBar({
    noun: "artists",
    onSelectPage: (checked) => (checked ? selectPage() : deselectPage()),
    onSelectAll: selectAllFiltered,
    onClear: clearSelection,
    buttons: [selPlayBtn, originBtn],
  });
  toolbar.append(selBarUI.el);
}

const refOf = (card) => ({ key: card.dataset.key, artist: card.dataset.artist, artist_id: card.dataset.artistId || "" });
const cards = () => [...document.querySelectorAll("#artistGrid .artist-card")];

function toggleSelect(card) {
  const ref = refOf(card);
  if (selection.has(ref.key)) selection.delete(ref.key); else selection.set(ref.key, ref);
  updateSelectionUI();
}

function clearSelection() { selection.clear(); updateSelectionUI(); }
function selectPage() { cards().forEach((c) => { const r = refOf(c); selection.set(r.key, r); }); updateSelectionUI(); }
function deselectPage() { cards().forEach((c) => selection.delete(c.dataset.key)); updateSelectionUI(); }

// Keyboard toggles (Shift+A / Ctrl+Shift+A): each alternates between selecting and selecting none for its scope.
function togglePage() {
  const list = cards();
  if (list.length && list.every((c) => selection.has(c.dataset.key))) deselectPage(); else selectPage();
}
function toggleAllMatches() {
  if (artistTotal > 0 && selection.size >= artistTotal) clearSelection(); else selectAllFiltered();
}

// Every artist in the current filtered list, across all pages (same filters and sort as the grid).
async function pagedArtists() {
  const out = [];
  for (let p = 1; p <= Math.ceil(artistTotal / 500); p++) {
    const data = await api.get("/api/artists?" + listParams(p, 500));
    out.push(...(data.artists || []));
  }
  return out;
}

async function selectAllFiltered() {
  if (!artistTotal || !filterField) return;
  const myToken = renderToken;
  try {
    const all = await pagedArtists();
    if (myToken !== renderToken || !root) return;
    all.forEach(noteOrigin);
    all.forEach((a) => selection.set(a.artist.toLowerCase(), { key: a.artist.toLowerCase(), artist: a.artist, artist_id: a.artist_id || "" }));
    updateSelectionUI();
  } catch (err) {
    console.warn("Could not select all artists:", err);
    ui.toast("Couldn't select every artist.", { kind: "error" });
  }
}

function updateSelectionUI() {
  const grid = document.getElementById("artistGrid");
  if (grid) {
    grid.classList.toggle("selecting", selection.size > 0);
    grid.querySelectorAll(".artist-card").forEach((c) => {
      const on = selection.has(c.dataset.key);
      c.classList.toggle("is-selected", on);
      const b = c.querySelector(".album-card-select");
      if (b) b.setAttribute("aria-pressed", String(on));
    });
  }
  if (!selBarUI) return;
  const n = selection.size;
  const list = grid ? [...grid.querySelectorAll(".artist-card")] : [];
  const onPage = list.filter((c) => selection.has(c.dataset.key)).length;
  selBarUI.update({ selected: n, total: artistTotal, pageAllSelected: list.length > 0 && onPage === list.length, pageSomeSelected: onPage > 0 });
}

const selectedRefs = () => [...selection.values()];

async function playSelected(mode, shuffle = false) {
  const names = selectedRefs().map((r) => r.artist);
  if (!names.length) return;
  selPlayBtn.setDisabled(true);
  try {
    const res = await api.post("/api/queue/play-artists", { artists: names, mode, source: "artist", shuffle });
    if (mode === "replace" && res.started_track) window.GM.player.startTrack(res.started_track);
    if (mode !== "replace") ui.toast(`${mode === "next" ? "Playing next" : "Queued"}: ${plural(res.artist_count, "artist")} (${plural(res.track_count, "track")}).`, { kind: "ok" });
  } catch (err) {
    console.warn("Could not play selection:", err);
    ui.toast("Couldn't queue the selected artists.", { kind: "error" });
  } finally {
    if (selPlayBtn) selPlayBtn.setDisabled(false);
  }
}

/* ------------------------------------------------------ queue all artists */

async function queueAll() {
  if (!artistTotal || !filterField) return;
  if (queueAllRow) queueAllRow.disabled = true;
  try {
    const names = (await pagedArtists()).map((a) => a.artist);
    const res = await api.post("/api/queue/play-artists", { artists: names, mode: "add", source: "artist" });
    ui.toast(`Queued ${res.track_count.toLocaleString()} tracks from ${plural(res.artist_count, "artist")}.`, { kind: "ok" });
  } catch (err) {
    console.warn("Could not queue artists:", err);
    ui.toast("Couldn't queue those artists.", { kind: "error" });
  } finally {
    syncQueueAllRow();
  }
}

/* ----------------------------------------------------------- set country */

// Hand-set origin for the selected artists. It wins over MusicBrainz; leaving both fields empty removes it.
async function openOriginDialog() {
  const refs = selectedRefs();
  if (!refs.length) return;
  if (!countries) {
    try { countries = (await api.get("/api/artists/origin/countries")).countries; }
    catch (err) { ui.toast(err.message, { kind: "error" }); return; }
  }
  const select = window.GM.h("select", { class: "ui-input", "aria-label": "Country" },
    window.GM.h("option", { value: "", text: "No country" }),
    ...countries.map((c) => window.GM.h("option", { value: c.code, text: c.name })));
  const area = window.GM.h("input", { class: "ui-input", type: "text", placeholder: "City or region (optional)", autocomplete: "off", "aria-label": "Area" });
  const body = window.GM.h("div", { class: "dl-review" },
    window.GM.h("p", { class: "dl-review-note", text: `Applies to ${plural(refs.length, "artist")} and replaces what MusicBrainz says. Leave both empty to go back to MusicBrainz.` }),
    window.GM.h("label", { class: "dl-review-field" }, window.GM.h("span", { class: "dl-review-label", text: "Country" }), select),
    window.GM.h("label", { class: "dl-review-field" }, window.GM.h("span", { class: "dl-review-label", text: "Area" }), area));
  let dlg = null;
  const save = async () => {
    dlg.close();
    try {
      await api.post("/api/artists/origin/override", { artists: refs.map((r) => r.artist), country_code: select.value, area: area.value.trim() });
      ui.toast(`Origin saved for ${plural(refs.length, "artist")}.`, { kind: "ok" });
      clearSelection();   // the edit is done: the selection ends with it (a failed save keeps it)
      loadAndRender({ silent: true });
    } catch (err) {
      ui.toast(err.message, { kind: "error" });
    }
  };
  dlg = ui.modal({
    title: "Set country",
    body,
    buttons: [ui.button({ label: "Cancel", onClick: () => dlg.close() }), ui.button({ label: "Save", tone: "primary", onClick: save })],
  });
  // Open with the current values: what the selected artists show now (all alike -> that value; mixed -> left empty).
  const current = refs.map((r) => originOf.get(r.key) || { code: "", area: "" });
  const same = (pick) => (current.every((c) => pick(c) === pick(current[0])) ? pick(current[0]) : "");
  const code = same((c) => c.code).toLowerCase();
  if ([...select.options].some((o) => o.value.toLowerCase() === code)) select.value = [...select.options].find((o) => o.value.toLowerCase() === code).value;
  area.value = same((c) => c.area);
  select.focus();
}

/* Hover/focus preview — mirror the player's data-hover-count mechanism. */
function onGridHoverIn(ev) {
  const starBtn = ev.target.closest('.p-rating button[data-rating]');
  if (!starBtn) return;
  starBtn.closest(".p-rating").dataset.hoverCount = starBtn.dataset.rating;
}

function onGridHoverOut(ev) {
  const host = ev.target.closest(".p-rating");
  if (!host) return;
  if (!host.contains(ev.relatedTarget)) delete host.dataset.hoverCount;
}
