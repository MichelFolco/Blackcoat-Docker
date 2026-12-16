// Albums view — grid of album cards with rating / favorite / play overlays.
// Overlays come from the shared controls module (exposed on window.GM.controls
// by js/shared/controls.js), so the same markup is used here as in the player
// bar. Layout (position, reveal-on-hover) lives in the view stylesheet.
// The toolbar (search box, pill ribbon, View button, selection line) is the shared GM.ui.filterToolbar /
// GM.ui.selectionBar — the same components and markup as the Genres tab — driven by _shared.js::createFilterField.
// Data source: GET /api/albums (one row per album+artist).
//
// Visual/session state (search, pills, sort, page size) is restored from the
// unified view-state store on mount and written back on every change. Page
// number is deliberately never persisted — it always starts at 1.
import { createFilterField, cardSizeMenuHTML, bindCardSize, applyCardSize, clampCardSize } from "./_shared.js";

const { escapeHtml, api, ui } = window.GM;
const {
  favoriteButtonHTML,
  ratingHTML,
  ratingSummaryHTML,
  playPauseButtonHTML,
  setFavoriteState,
  setRatingState,
} = window.GM.controls;

let root = null;
let renderToken = 0;
let filterField = null;
let pagination = null;
let currentPage = 1;
let albumTotal = 0;          // albums in the current filtered list (all pages), for the Queue all button
let toolbar = null;
let selBarUI = null;
let queueAllRow = null;     // the "Queue all" row in the View menu; disabled while the list is empty

// Seeded from the view-state store on mount (see mount()). The literals here
// are the fallback if the store isn't available — same values as the store's
// schema defaults, so behaviour is identical either way.
let pageSize = 50;
let cardSize = 160;   // the grid's minimum card width (px), set by the View menu slider
let sortKey = "album";
let sortDir = "asc";
let randomSeed = "";

const SORTS = [["album", "Album"], ["artist", "Artist"], ["year", "Year"], ["tracks", "Track count"], ["rating", "Rating"], ["added", "Added"], ["plays", "Play count"], ["country", "Country"], ["random", "Random"]];
const DEFAULT_DIR = { album: "asc", artist: "asc", year: "desc", tracks: "desc", rating: "desc", added: "desc", plays: "desc", country: "asc", random: "asc" };
let sortMenu = null;

// Multi-selection: key -> {key, album_id, album, artist}, in the order the albums were picked. Survives paging.
// Not persisted — selection only makes sense against the tracks that produced it.
const selection = new Map();
let selPlayBtn = null;
let editGenresBtn = null;   // selection line: stage genre edits for the selected albums
let pendingBar = null;      // banner under the selection line while edits wait to be written (shared with the Library)
let pendingSync = null;
let pendingObserver = null;
// No real hover on touch devices (phones/tablets): the overlay controls
// (favorite/rating/play) need an explicit reveal step instead, since a
// hover-only reveal is otherwise invisible there. See onGridClick and the
// `(hover: none)` rules in albums.css.
const isTouch = !!(window.matchMedia && window.matchMedia('(hover: none)').matches);
let revealedCard = null;

function revealCard(card) {
  if (revealedCard === card) return;
  collapseRevealed();
  card.dataset.revealed = 'true';
  revealedCard = card;
}

function collapseRevealed() {
  if (revealedCard) {
    delete revealedCard.dataset.revealed;
    revealedCard = null;
  }
}

// Write the current filter/sort/pageSize back to the store. Called on every
// mutating action; page number is intentionally omitted (see module header).
function persistAlbumsState() {
  if (!window.GM || !window.GM.viewState || !filterField) return;
  window.GM.viewState.set("albums", {
    search: filterField.getSearch(),
    pills: filterField.getPills(),
    sortKey,
    sortDir,
    randomSeed,
    pageSize,
    cardSize,
  });
}

export function mount(mountRoot) {
  root = mountRoot;
  window.GM.albums = window.GM.albums || {};
  window.GM.albums.selectPage = selectPage;
  window.GM.albums.togglePage = togglePage;
  window.GM.albums.toggleAllMatches = toggleAllMatches;
  window.GM.albums.setFilter = (s) => { if (filterField) filterField.setState(s); };

  // Seed module state and the filter field from the store before anything
  // renders, so the first loadAndRender() reflects the restored state.
  const saved = (window.GM && window.GM.viewState) ? window.GM.viewState.get("albums") : {};
  pageSize = saved.pageSize ?? 50;
  cardSize = clampCardSize(saved.cardSize);
  sortKey  = saved.sortKey  ?? "album";
  sortDir  = saved.sortDir  ?? "asc";
  randomSeed = saved.randomSeed ?? "";
  currentPage = 1;

  // No page header: the tab bar already says where you are, and the space belongs to the grid.
  const page = ui.page(root, {});

  // Same toolbar the Genres tab uses. Search + pills live in it; the View button carries sort, "select page"
  // and "queue all" (Genres puts its equivalents in the same menu).
  toolbar = ui.filterToolbar({ placeholder: "Search or filter…", viewTitle: "Sort and view options" });
  page.page.insertBefore(toolbar.el, page.body);

  filterField = createFilterField({
    toolbar,
    scope: "albums",
    initialPills: Array.isArray(saved.pills) ? saved.pills : [],
    initialSearch: saved.search || "",
    onChange: () => { currentPage = 1; persistAlbumsState(); syncSaveBtn(); loadAndRender(); },
  });
  // "Save as playlist" shows while there is a search or a filter to save.
  function syncSaveBtn() { if (!filterField) return; toolbar.saveBtn.hidden = !(filterField.getSearch() || filterField.getConditions().length); }
  syncSaveBtn();
  toolbar.saveBtn.addEventListener("click", () => window.GM.smartPlaylist.saveFilter({ scope: "albums", search: filterField.getSearch(), conditions: filterField.getConditions() }));

  sortMenu = ui.popover({ anchor: toolbar.viewBtn, content: sortMenuHTML() });
  sortMenu.el.addEventListener("click", onSortMenuClick);
  applyCardSize(page.body, cardSize);
  bindCardSize(sortMenu.el, page.body, (size) => { cardSize = size; persistAlbumsState(); });
  queueAllRow = sortMenu.el.querySelector('[data-act="queue-all"]');
  syncSortUI();
  syncQueueAllRow();

  // Selection line: same component and position (under the pill ribbon, inside the toolbar card) as Genres.
  buildSelectionBar();
  buildPendingBar();

  page.body.innerHTML = `<div class="album-grid" id="albumGrid"></div>`;
  page.body.classList.remove("has-selection");

  // #3: shared pagination control. Views own the current page; the control
  // just reports clicks back through onPageChange / onPageSizeChange.
  pagination = window.GM.ui.pagination({
    defaultPageSize: pageSize,
    onPageChange(newPage){
      currentPage = newPage;
      // Page number is not persisted — reload restarts at 1.
      loadAndRender();
    },
    onPageSizeChange(newSize){
      pageSize = newSize;
      currentPage = 1;
      persistAlbumsState();
      loadAndRender();
    },
  });
  page.body.append(pagination.el);

  // Delegated handlers for every card overlay.
  page.body.addEventListener("click", onGridClick);
  page.body.addEventListener("mouseover", onGridHoverIn);
  page.body.addEventListener("mouseout", onGridHoverOut);
  page.body.addEventListener("focusin", onGridHoverIn);
  page.body.addEventListener("focusout", onGridHoverOut);
  if (isTouch) document.addEventListener("pointerdown", onDocumentPointerDown, true);

  document.addEventListener("gm:library-refreshed", onLibraryRefreshed);
  loadAndRender();
}

// The server reloaded the library (a download was imported, a scan finished): re-read the page in place.
function onLibraryRefreshed(ev) {
  if (ev && ev.detail && ev.detail.changed === false) return;
  loadAndRender({ silent: true });
}

export function unmount() {
  document.removeEventListener("gm:library-refreshed", onLibraryRefreshed);
  renderToken++;
  if (window.GM && window.GM.albums) {
    delete window.GM.albums.selectPage;
    delete window.GM.albums.togglePage;
    delete window.GM.albums.toggleAllMatches;
    delete window.GM.albums.setFilter;
  }
  root = null;
  if (filterField) filterField.destroy();
  filterField = null;
  pagination = null;
  if (sortMenu) sortMenu.destroy();
  if (pendingSync && window.GM.pendingListeners) window.GM.pendingListeners.delete(pendingSync);
  if (pendingObserver) pendingObserver.disconnect();
  pendingSync = pendingObserver = pendingBar = editGenresBtn = null;
  toolbar = selBarUI = queueAllRow = sortMenu = selPlayBtn = null;
  selection.clear();
  revealedCard = null;
  if (isTouch) document.removeEventListener("pointerdown", onDocumentPointerDown, true);
}

async function loadAndRender({ silent = false } = {}) {
  const myToken = ++renderToken;
  const grid = document.getElementById("albumGrid");
  if (!grid) return;
  if (!silent) grid.innerHTML = `<div class="empty-state">Loading…</div>`;

  const params = new URLSearchParams({
    search: filterField.getSearch(),
    page: String(currentPage),
    page_size: String(pageSize),
    sort: sortKey,
    dir: sortDir,
    ...(sortKey === "random" && randomSeed ? { random_seed: randomSeed } : {}),
  });
  filterField.appendParams(params);

  let data;
  try {
    data = await api.get("/api/albums?" + params);
  } catch (e) {
    if (myToken !== renderToken || silent) return;   // a failed background refresh keeps what is on screen
    grid.innerHTML = `<div class="empty-state"><div class="glyph">${GM.ui.glyph('warning')}</div>${escapeHtml(e.message)}</div>`;
    albumTotal = 0;
    toolbar.setCount(null);
    syncQueueAllRow();
    return;
  }
  if (myToken !== renderToken || !root) return;

  const albums = data.albums || [];
  albumTotal = data.total || 0;
  toolbar.setCount(albumTotal, "album");
  syncQueueAllRow();
  pagination.setState({
    total: data.total || 0,
    page: data.page || currentPage,
    pageSize: data.page_size || pageSize,
  });

  if (!albums.length) {
    grid.innerHTML = `<div class="empty-state"><div class="glyph">${GM.ui.glyph('note')}</div>No albums match these filters.</div>`;
    return;
  }

  revealedCard = null; // old nodes are about to be discarded
  grid.innerHTML = albums.map(renderCard).join("");
  updateSelectionUI();
}

/* ------------------------------------------------------------------ card */

function renderCard(a) {
  const key = `${a.artist}\u0000${a.album}`;   // stable id for this (album, artist) row
  const rating = Math.max(0, Math.min(5, Math.round(Number(a.rating) || 0)));
  const starred = !!a.starred;
  const trackId = a.cover_track_id;

  // Identity for every overlay action: the Navidrome album id for favorite / rating (the album's OWN
  // state), album + album artist for play (the queue resolves the tracks itself, in disc/track order).
  // Overlay order (top to bottom, left to right):
  //   row 1: select tick (left) · stars (right, revealed on hover)
  //   row 2: heart (right, revealed on hover or always when favorited)
  //   rating summary (single star + number) occupies the stars' slot while not hovered.
  //   play is centered over the art.
  return `
    <div class="album-card" data-key="${escapeHtml(key)}" data-cover-track-id="${escapeHtml(String(trackId))}"
         data-album-id="${escapeHtml(a.album_id || "")}" data-album="${escapeHtml(a.album)}" data-artist="${escapeHtml(a.artist || "")}">
      <div class="album-card-art">
        <img src="/api/tracks/${encodeURIComponent(trackId)}/cover?size=400" loading="lazy"
             alt=""
             onerror="this.closest('.album-card-art').classList.add('no-art'); this.remove();">

        <button type="button" class="album-card-select" aria-label="Select album" aria-pressed="false">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
        </button>
        ${ratingHTML({ rating, extraClass: "album-card-rating" })}
        ${favoriteButtonHTML({ starred, extraClass: "album-card-fav" })}
        ${ratingSummaryHTML({ rating, extraClass: "album-card-rating-summary" })}
        ${playPauseButtonHTML({ extraClass: "album-card-play" })}
        ${cardTrayHTML()}
      </div>

      <div class="album-card-info">
        <div class="album-card-title">
          <span class="album-card-title-text">${escapeHtml(window.GM.albumName(a.album))}</span>
          ${a.year ? `<span class="album-card-year">(${a.year})</span>` : ""}
        </div>
        <div class="album-card-artist">${window.GM.entityLink.artist(a.artist)}</div>
      </div>
    </div>`;
}

// Add to queue / play next: the small buttons to the right of the play button (the same tray as the album cards on the artist
// screen). Revealed with the card's other controls; one request, never a dialog.
const cardTrayHTML = () => `<div class="album-card-tray"><div class="album-card-tray-side">${window.GM.controls.queueButtonHTML("add")}${window.GM.controls.queueButtonHTML("next")}</div></div>`;

/* ------------------------------------------------------------- behavior */

async function onGridClick(ev) {
  const card = ev.target.closest(".album-card");
  if (!card) {
    if (isTouch) collapseRevealed(); // tapped the grid background
    return;
  }
  const albumId = card.dataset.albumId || "";

  // Selection comes first: the tick always toggles, and once anything is selected a tap on the card body
  // toggles too (fast multi-select) while the play / favorite / rating controls keep their own actions.
  if (ev.target.closest(".album-card-select") ||
      (selection.size > 0 && !ev.target.closest(".album-card-play, .album-card-act, .p-favorite, .p-rating"))) {
    toggleSelect(card);
    return;
  }

  // Touch: the overlay controls are invisible (and inert — see the
  // `(hover: none)` rules in albums.css) until the card has been tapped
  // once. That first tap only reveals them; it never also performs the
  // control's action, so a mis-tap can't favorite/rate/play blind.
  if (isTouch && card.dataset.revealed !== 'true') {
    revealCard(card);
    return;
  }

  // Anywhere else on the card: open the album's detail screen (GM.detail, static/js/details/album.js).
  // "Show in Library" — what a card click used to do — is now a button on that screen.
  if (!ev.target.closest(".album-card-play, .album-card-act, .p-favorite, .p-rating, .album-card-select")) {
    window.GM.detail.open("album", {
      album: card.dataset.album,
      artist: card.dataset.artist,
      albumId: card.dataset.albumId,
      coverTrackId: card.dataset.coverTrackId,
    });
    return;
  }

  // Add to queue / play next (no dialogs): the album's tracks, in disc/track order.
  const actBtn = ev.target.closest(".album-card-act");
  if (actBtn && card.contains(actBtn)) {
    const add = actBtn.dataset.act === "add";
    try {
      await api.post("/api/queue/play-albums", { albums: [{ album: card.dataset.album, artist: card.dataset.artist }], mode: add ? "add" : "next", source: "album" });
      ui.toast(add ? "Added the album to the queue." : "The album plays next.");
    } catch (err) {
      ui.toast((err && err.message) || (add ? "Couldn't add the album to the queue." : "Couldn't queue the album."), { kind: "error" });
    }
    return;
  }

  // Play — clear the queue, load the whole album in disc/track order and start it. One backend call
  // makes the first track current and queues the rest; the player then starts that track locally.
  const playBtn = ev.target.closest('.album-card-play');
  if (playBtn && card.contains(playBtn)) {
    if (playBtn.disabled) return;
    playBtn.disabled = true;
    try {
      const res = await api.post("/api/queue/play-album", {
        album: card.dataset.album,
        artist: card.dataset.artist,
        source: "album",
      });
      if (res.started_track) window.GM.player.startTrack(res.started_track);
    } catch (err) {
      console.warn("Could not play album:", err);
      ui.toast("Couldn't play that album.", { kind: "error" });
    } finally {
      playBtn.disabled = false;
    }
    return;
  }

  // Favorite — glyph visibility is CSS-driven; JS only flips state.
  const favBtn = ev.target.closest(".p-favorite");
  if (favBtn && card.contains(favBtn)) {
    if (!albumId) { ui.toast("This album has no Navidrome id yet — reload the library.", { kind: "error" }); return; }
    const starred = favBtn.getAttribute("aria-pressed") !== "true";
    setFavoriteState(favBtn, starred);
    favBtn.disabled = true;
    try {
      const res = await api.post(`/api/albums/${encodeURIComponent(albumId)}/favorite`, { starred });
      if (!res.ok) throw new Error(res.error || "favorite failed");
    } catch (err) {
      setFavoriteState(favBtn, !starred); // roll back
      console.warn("Could not update favorite:", albumId, err);
      // Say why: Navidrome refused (an album id that changed after a rescan, a timeout while it is busy, bad credentials ...).
      ui.toast(`Couldn't update the favourite: ${(err && err.message) || "unknown error"}`, { kind: "error" });
    } finally {
      favBtn.disabled = false;
    }
    return;
  }

  // Rating — same toggle-off-if-same-star rule player.js uses.
  const starBtn = ev.target.closest('.p-rating button[data-rating]');
  if (starBtn) {
    if (!albumId) { ui.toast("This album has no Navidrome id yet — reload the library.", { kind: "error" }); return; }
    const host = starBtn.closest(".p-rating");
    const clicked = Number(starBtn.dataset.rating);
    const current = Number(host.dataset.rating) || 0;
    const next = current === clicked ? 0 : clicked;
    setRatingState(host, next);
    try {
      const res = await api.post(`/api/albums/${encodeURIComponent(albumId)}/rating`, { rating: next });
      if (!res.ok) throw new Error(res.error || "rating failed");
    } catch (err) {
      setRatingState(host, current); // roll back
      console.warn("Could not update rating:", albumId, err);
      ui.toast(`Couldn't update the rating: ${(err && err.message) || "unknown error"}`, { kind: "error" });
    }
  }
}

/* Touch only: a tap anywhere outside a card (toolbar, nav, elsewhere on the
   page) collapses whatever card is currently revealed. Capture phase so it
   runs before a same-tap reveal inside onGridClick when the tap is on a
   *different* card — collapsing the old one is already handled there via
   revealCard(), so this only needs to act when the tap isn't on a card at all. */
function onDocumentPointerDown(ev) {
  if (!ev.target.closest('.album-card')) collapseRevealed();
}

/* ------------------------------------------------------------------- sorting */

// Same vocabulary and order as the Genres View menu: sort field, direction (descending first), then icon rows.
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
    <button type="button" class="view-menu-row" data-act="queue-all" title="Add every album in this list to the queue">${iQ}<span>Queue all albums in this list</span></button>`;
}

function syncSortUI() {
  if (!toolbar || !sortMenu) return;
  const isRandom = sortKey === "random";
  const label = (SORTS.find(([k]) => k === sortKey) || SORTS[0])[1];
  toolbar.setView(
    label,
    isRandom ? "" : (sortDir === "asc" ? "▲" : "▼"),
    isRandom ? "Random order" : `Sort by ${label}, ${sortDir === "asc" ? "ascending" : "descending"}`
  );
  sortMenu.el.querySelectorAll("[data-sort]").forEach((b) => b.classList.toggle("is-active", b.dataset.sort === sortKey));
  sortMenu.el.querySelectorAll("[data-dir]").forEach((b) => {
    b.classList.toggle("is-active", !isRandom && b.dataset.dir === sortDir);
    b.disabled = isRandom;
  });
}

function syncQueueAllRow() {
  if (queueAllRow) queueAllRow.disabled = albumTotal === 0;
}

function onSortMenuClick(ev) {
  const s = ev.target.closest("[data-sort]");
  const d = ev.target.closest("[data-dir]");
  if (s) {
    sortKey = s.dataset.sort;
    sortDir = DEFAULT_DIR[sortKey];
    if (sortKey === "random") {
      randomSeed = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
  }
  else if (d) { sortDir = d.dataset.dir; }
  else if (ev.target.closest('[data-act="select-page"]')) { sortMenu.close(); selectPage(); return; }
  else if (ev.target.closest('[data-act="queue-all"]')) { sortMenu.close(); queueAll(); return; }
  else return;
  syncSortUI();
  currentPage = 1;
  persistAlbumsState();
  loadAndRender();
}

/* --------------------------------------------------------- multi-selection */

function buildSelectionBar() {
  // The standard play / shuffle / add-to-queue set (GM.controls.playActions), same as every other page.
  selPlayBtn = window.GM.controls.playActions({ onPlay: () => playSelected("replace"), onShuffle: () => playSelected("replace", true), onQueue: () => playSelected("add") });
  editGenresBtn = ui.toolbarButton({ tone: "tint", icon: TAG_ICON, label: "Edit genres", title: "Edit the genres of the selected albums", onClick: editSelectedGenres });
  selBarUI = ui.selectionBar({
    noun: "albums",
    onSelectPage: (checked) => (checked ? selectPage() : deselectPage()),
    onSelectAll: selectAllFiltered,
    onClear: clearSelection,
    buttons: [selPlayBtn, editGenresBtn],
  });
  toolbar.append(selBarUI.el);
}

// Genres of the selected albums: the same drawer as the Tracks tab's Edit tags (genre-edit.js), fed with every track of
// the chosen albums. Edits are staged in the shared `pending`; Write to files is the Library's commit.
const TAG_ICON = '<svg class="toolbar-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.6" fill="currentColor" stroke="none"/></svg>';

async function editSelectedGenres() {
  const refs = selectedRefs();
  if (!refs.length || !window.GM.genreEdit) return;
  editGenresBtn.disabled = true;
  try {
    const data = await api.post("/api/albums/tracks", { albums: refs.map((r) => ({ album: r.album, artist: r.artist })) });
    const tracks = data.tracks || [];
    if (!tracks.length) { ui.toast("No tracks found for the selected albums.", { kind: "error" }); return; }
    const n = data.album_count || refs.length;
    window.GM.genreEdit.openForTracks(tracks, `${n.toLocaleString()} album${n === 1 ? "" : "s"} · ${tracks.length.toLocaleString()} track${tracks.length === 1 ? "" : "s"}`);
  } catch (err) {
    console.warn("Could not open the genre editor:", err);
    ui.toast("Couldn't load the tracks of the selected albums.", { kind: "error" });
  } finally {
    if (editGenresBtn) editGenresBtn.disabled = selection.size === 0;
  }
}

// "N changes pending" with Discard / Write to files: the Library's banner, driven by the same state and buttons.
function buildPendingBar() {
  const h = window.GM.h;
  const msg = h("span", { class: "msg" });
  const discard = h("button", { type: "button", class: "ui-btn ui-btn--sm ui-btn--ghost ui-btn--hover-danger" }, "Discard");
  const write = h("button", { type: "button", class: "ui-btn ui-btn--sm ui-btn--primary" });
  write.innerHTML = '<span class="lbl-long">Write to files</span><span class="lbl-short">Write</span>';
  pendingBar = h("div", { class: "commit-banner" }, h("div", { class: "commit-banner-inner" }, msg, discard, write));
  const libDiscard = document.getElementById("discardBtn");
  const libCommit = document.getElementById("commitBtn");
  discard.addEventListener("click", () => libDiscard && libDiscard.click());
  write.addEventListener("click", () => libCommit && libCommit.click());
  pendingSync = (n) => {
    msg.textContent = `${n} change${n === 1 ? "" : "s"} pending`;
    pendingBar.classList.toggle("show", n > 0);
  };
  window.GM.pendingListeners.add(pendingSync);
  if (libCommit) {
    // The Library disables Write while a save runs; mirror that here.
    pendingObserver = new MutationObserver(() => { write.disabled = libCommit.disabled; discard.disabled = libCommit.disabled; });
    pendingObserver.observe(libCommit, { attributes: true, attributeFilter: ["disabled"] });
  }
  toolbar.append(pendingBar);
  pendingSync(window.GM.pendingCount());
}

function refOf(card) {
  return { key: card.dataset.key, album_id: card.dataset.albumId || "", album: card.dataset.album, artist: card.dataset.artist || "" };
}

function toggleSelect(card) {
  const ref = refOf(card);
  if (selection.has(ref.key)) selection.delete(ref.key); else selection.set(ref.key, ref);
  updateSelectionUI();
}

function clearSelection() { selection.clear(); updateSelectionUI(); }

function selectPage() {
  document.querySelectorAll("#albumGrid .album-card").forEach((c) => { const r = refOf(c); selection.set(r.key, r); });
  updateSelectionUI();
}

// Keyboard toggles (Shift+A / Ctrl+Shift+A): each alternates between selecting and selecting none for its scope.
function togglePage() {
  const cards = [...document.querySelectorAll("#albumGrid .album-card")];
  if (cards.length && cards.every((c) => selection.has(c.dataset.key))) deselectPage(); else selectPage();
}

function toggleAllMatches() {
  if (albumTotal > 0 && selection.size >= albumTotal) clearSelection(); else selectAllFiltered();
}

function deselectPage() {
  document.querySelectorAll("#albumGrid .album-card").forEach((c) => selection.delete(c.dataset.key));
  updateSelectionUI();
}

// Every album in the current filtered list, across all pages (same filters and sort as the grid).
async function selectAllFiltered() {
  if (!albumTotal || !filterField) return;
  const myToken = renderToken;
  try {
    for (let p = 1; p <= Math.ceil(albumTotal / 500); p++) {
      const params = new URLSearchParams({ search: filterField.getSearch(), page: String(p), page_size: "500", sort: sortKey, dir: sortDir, ...(sortKey === "random" && randomSeed ? { random_seed: randomSeed } : {}) });
      filterField.appendParams(params);
      const data = await api.get("/api/albums?" + params);
      if (myToken !== renderToken || !root) return;
      (data.albums || []).forEach((a) => {
        const key = `${a.artist}\u0000${a.album}`;
        selection.set(key, { key, album_id: a.album_id || "", album: a.album, artist: a.artist || "" });
      });
    }
    updateSelectionUI();
  } catch (err) {
    console.warn("Could not select all albums:", err);
    ui.toast("Couldn't select every album.", { kind: "error" });
  }
}

function updateSelectionUI() {
  const grid = document.getElementById("albumGrid");
  if (grid) {
    grid.classList.toggle("selecting", selection.size > 0);
    grid.querySelectorAll(".album-card").forEach((c) => {
      const on = selection.has(c.dataset.key);
      c.classList.toggle("is-selected", on);
      const b = c.querySelector(".album-card-select");
      if (b) b.setAttribute("aria-pressed", String(on));
    });
  }
  if (!selBarUI) return;
  const n = selection.size;
  const cards = grid ? [...grid.querySelectorAll(".album-card")] : [];
  const onPage = cards.filter((c) => selection.has(c.dataset.key)).length;
  selBarUI.update({ selected: n, total: albumTotal, pageAllSelected: cards.length > 0 && onPage === cards.length, pageSomeSelected: onPage > 0 });
}

function selectedRefs() { return [...selection.values()]; }
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;

async function playSelected(mode, shuffle = false) {
  const albums = selectedRefs().map(({ album, artist }) => ({ album, artist }));
  if (!albums.length) return;
  // Appending asks first (clear and add, or append); "play next" and "play" (which replaces) do not.
  selPlayBtn.setDisabled(true);
  try {
    const res = await api.post("/api/queue/play-albums", { albums, mode, source: "album", shuffle });
    if (mode === "replace" && res.started_track) window.GM.player.startTrack(res.started_track);
    if (mode !== "replace") ui.toast(`${mode === "next" ? "Playing next" : "Queued"}: ${plural(res.album_count, "album")} (${plural(res.track_count, "track")}).`, { kind: "ok" });
  } catch (err) {
    console.warn("Could not play selection:", err);
    ui.toast("Couldn't queue the selected albums.", { kind: "error" });
  } finally {
    if (selPlayBtn) selPlayBtn.setDisabled(false);
  }
}

/* --------------------------------------------------------- queue all albums */

// Queue every album in the current filtered list, not just the visible page. The filters are sent to the
// backend, which resolves the albums (grid order) and their tracks (disc/track order) in one go.
async function queueAll() {
  if (!albumTotal || !filterField) return;
  if (queueAllRow) queueAllRow.disabled = true;
  try {
    const res = await api.post("/api/queue/add-albums", {
      search: filterField.getSearch(),
      conds: filterField.getConditions(),
      sort: sortKey,
      dir: sortDir,
      random_seed: randomSeed,
      replace: false,
      source: "album",
    });
    ui.toast(`Queued ${res.track_count.toLocaleString()} tracks from ${res.album_count.toLocaleString()} album${res.album_count === 1 ? "" : "s"}.`, { kind: "ok" });
  } catch (err) {
    console.warn("Could not queue albums:", err);
    ui.toast("Couldn't queue those albums.", { kind: "error" });
  } finally {
    syncQueueAllRow();
  }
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
  // Only clear when the pointer/focus genuinely leaves the strip.
  if (!host.contains(ev.relatedTarget)) delete host.dataset.hoverCount;
}
