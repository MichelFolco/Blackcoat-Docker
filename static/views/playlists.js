// The grid is split into collapsible sections (SECTIONS below): Static, Smart, AudioMuse instant (name ends in _instant)
// and AudioMuse automatic (_automatic). The suffix wins over the smart flag, and is hidden from the shown names.
// Playlists: every playlist the account can see (private ones too) as a grid of the Albums tab's cards (.album-card: hover dim,
// centred play button, touch reveal), with the selected playlist's
// header, a collapsible stats block and a tracklist laid out exactly like the Library table below it.
// Built from shared parts: GM.ui.page / iconButton / emptyState / toast, the .tracks-table + .track-index
// markup (genres.css / components.css; GM.player.refresh() keeps the play glyphs in sync), GM.entityLink
// for artist / album / genre links, GM.player + GM.queue for playback, and the queue drawer's stats classes.
// Smart playlists show a bolt badge and their rules as read-only pills (GM.criteria); playlists the account owns can be
// made public / private and deleted from the header. "Edit rules" on a smart playlist loads its rules into the Library
// (GM.libEdit); rules the builder cannot edit rule by rule (a top-level "any of") open the details dialog instead.
// Local copies (smart playlists with Country / Area rules Navidrome cannot keep, stored on the server machine) are listed
// among the tiles with a "local" badge: GET /api/playlists/local, GET/DELETE /api/playlists/local/{file}.
// Backend: GET /api/playlists, GET/PUT/DELETE /api/playlists/{id}, GET /api/playlists/{id}/cover.

const { api, ui, escapeHtml: esc, h } = window.GM;

let root = null;
let gridEl = null, detailEl = null, subtitleEl = null;
let playlists = [];
let activeId = "";
let activeTracks = [];
let loadSeq = 0;   // drops a slow response if the user has already picked another playlist
let reordering = false, hasOrder = false, reorderBtn = null, resetBtn = null, drag = null;
let revealedCard = null;   // touch: the card whose play button is showing (same rule as the Albums tab)
const isTouch = !!(window.matchMedia && window.matchMedia("(hover: none)").matches);


const SECTIONS = [
  { id: "static", label: "Static playlists" },
  { id: "smart", label: "Smart playlists" },
  { id: "instant", label: "AudioMuse instant", suffix: "_instant" },
  { id: "automatic", label: "AudioMuse automatic", suffix: "_automatic" },
];
const suffixSection = (name) => SECTIONS.find((s) => s.suffix && String(name).toLowerCase().endsWith(s.suffix));
const sectionOf = (p) => suffixSection(p.name)?.id || (p.smart || p.local ? "smart" : "static");
// The section already says where a playlist comes from, so the suffix is not repeated on every card.
const displayName = (name) => {
  const s = suffixSection(name);
  return (s && String(name).slice(0, -s.suffix.length).trim()) || String(name);
};
const collapsedSections = () => new Set(window.GM.viewState?.get("playlists").collapsed || []);

// The queue keeps which playlist was added, not a snapshot of a smart one's rules.
function playlistElement(id) {
  const p = playlists.find((x) => x.id === id);
  return { kind: "playlist", label: p ? p.name : "Playlist", spec: { id, smart: !!(p && (p.smart || p.local)) } };
}

function fmtDuration(sec) {
  sec = Math.round(Number(sec) || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h} h ${m} min` : `${Math.max(m, sec ? 1 : 0)} min`;
}
const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : (many || one + "s")}`;
const isLocal = (id) => String(id).startsWith("local:");
const localApi = (id) => "/api/playlists/local/" + encodeURIComponent(String(id).slice(6));
const coverUrl = (p, size) => window.GM.playlistImage.coverUrl(p, size);
// Rename: a line of text with a pencil under it (the other pencil, "Edit rules", edits a smart playlist's rules).
const ICON_RENAME = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h13M4 11h7"/><path d="M14.5 19.5l5.2-5.2 2 2-5.2 5.2-2.6.6z"/></svg>';
const ICON_IMAGE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-8 9"/></svg>';

export async function mount(el) {
  root = el;
  // The cards are the Albums tab's own (.album-grid / .album-card in albums.css), so both tabs look and behave alike.
  await Promise.all([
    ui.loadCss(window.GM.assetUrl("/assets/css/views/albums.css")),
    ui.loadCss(window.GM.assetUrl("/assets/css/views/playlists.css")),
  ]);
  // Header buttons: Reorder (drag the cards into your own order, remembered), and back to name order once one exists.
  reordering = false; drag = null;
  reorderBtn = ui.button({ label: "Reorder", tone: "soft", onClick: toggleReorder });
  resetBtn = ui.button({ label: "Sort by name", tone: "ghost", onClick: resetOrder });
  resetBtn.style.display = "none";
  const page = ui.page(root, { title: "Playlists", subtitle: "Playlists from Navidrome", actions: [resetBtn, reorderBtn] });
  subtitleEl = page.head && page.head.querySelector(".page-subtitle");
  page.body.innerHTML = `
    <div class="pl-sections"></div>
    <div class="pl-detail"></div>`;
  gridEl = page.body.querySelector(".pl-sections");
  detailEl = page.body.querySelector(".pl-detail");

  gridEl.addEventListener("click", onGridClick);
  gridEl.addEventListener("keydown", onGridKey);
  // A missing cover just removes the <img>; the card shows the Albums tab's ♪ placeholder.
  gridEl.addEventListener("error", (ev) => {
    if (ev.target.tagName !== "IMG") return;
    ev.target.closest(".album-card-art")?.classList.add("no-art");
    ev.target.remove();
  }, true);
  document.addEventListener("pointerdown", onDocumentPointerDown, true);
  gridEl.addEventListener("pointerdown", onReorderDown);
  gridEl.addEventListener("pointermove", onReorderMove);
  gridEl.addEventListener("pointerup", onReorderUp);
  gridEl.addEventListener("pointercancel", onReorderUp);

  detailEl.addEventListener("click", onDetailClick);
  detailEl.addEventListener("keydown", onDetailKey);
  await loadList();
}

export function unmount() {
  document.removeEventListener("pointerdown", onDocumentPointerDown, true);
  revealedCard = null;
  stopDrag();
  root = gridEl = detailEl = subtitleEl = reorderBtn = resetBtn = null;
  reordering = false;
  playlists = [];
  activeTracks = [];
  loadSeq++;
}

// Badges sit on the cover's corner: bolt = smart (kept up to date by its rules), lock = private. Public playlists
// that are not smart have none, so the common case stays quiet.
function badgesHtml(p) {
  const badges = [];
  if (p.smart) badges.push(`<span class="pl-badge pl-badge--smart" title="Smart playlist: its rules keep it up to date">${ui.icons.smart}</span>`);
  if (p.local) badges.push(`<span class="pl-badge pl-badge--local" title="Local copy: kept on the Blackcoat machine, not in Navidrome">local</span>`);
  if (!p.public && !p.local) badges.push(`<span class="pl-badge" title="Private: only you can see it">${ui.icons.lock}</span>`);
  return badges.length ? `<span class="pl-tile-badges">${badges.join("")}</span>` : "";
}

function tileLabel(p) {
  const flags = [p.local ? "local copy" : p.smart ? "smart playlist" : "", p.public || p.local ? "" : "private"].filter(Boolean);
  return `${displayName(p.name)}${flags.length ? ", " + flags.join(", ") : ""}, ${plural(p.song_count, "track")}`;
}

function tileHtml(p) {
  return `
    <div class="album-card pl-card" role="option" tabindex="0" data-id="${esc(p.id)}" aria-selected="false" aria-label="${esc(tileLabel(p))}" title="${esc(displayName(p.name))}">
      <div class="album-card-art">
        <img src="${coverUrl(p, 400)}" alt="" loading="lazy" draggable="false">
        ${badgesHtml(p)}
        ${p.mine || p.local ? `<button type="button" class="pl-card-image" title="Playlist picture" aria-label="Playlist picture">${ICON_IMAGE}</button>` : ""}
        ${window.GM.controls.playPauseButtonHTML({ extraClass: "album-card-play" })}
      </div>
      <div class="album-card-info">
        <div class="album-card-title"><span class="album-card-title-text">${esc(displayName(p.name))}</span></div>
        <div class="album-card-artist pl-card-count">${esc(plural(p.song_count, "track"))}</div>
      </div>
    </div>`;
}

// Repaint one card after its playlist changed (visibility, or a fresher track count from the detail response).
function cardOf(id) {
  return gridEl && [...gridEl.querySelectorAll(".pl-card")].find((t) => t.dataset.id === id);
}

function refreshTile(p) {
  const card = cardOf(p.id);
  if (!card) return;
  const art = card.querySelector(".album-card-art");
  art.querySelector(".pl-tile-badges")?.remove();
  art.insertAdjacentHTML("beforeend", badgesHtml(p));
  card.querySelector(".pl-card-count").textContent = plural(p.song_count, "track");
  const titleText = card.querySelector(".album-card-title-text");
  if (titleText) titleText.textContent = displayName(p.name);
  card.title = displayName(p.name);
  card.setAttribute("aria-label", tileLabel(p));
}

// A picture was set or removed: repaint that card's cover (the URL changes, so the browser fetches it again).
function refreshCover(p) {
  const art = cardOf(p.id)?.querySelector(".album-card-art");
  if (!art) return;
  art.querySelector("img")?.remove();
  art.classList.remove("no-art");
  art.insertAdjacentHTML("afterbegin", `<img src="${coverUrl(p, 400)}" alt="" loading="lazy" draggable="false">`);
}

function imageButton(playlist) {
  return ui.iconButton({ class: "pl-round", icon: ICON_IMAGE, title: "Playlist picture", onClick: () => window.GM.playlistImage.open({ playlist, onChanged: () => refreshCover(playlist) }) });
}

function syncListItem(id, patch) {
  const item = playlists.find((p) => p.id === id);
  if (!item) return;
  const before = sectionOf(item);
  Object.assign(item, patch);
  const after = sectionOf(item);
  if (after === before) { refreshTile(item); return; }
  setCollapsed(after, false);   // it moved (renamed, or found to be smart): keep it in sight
  renderGrid();
}

// ---- sections ----
// One grid per non-empty section; the order inside each follows `playlists`.
function renderGrid() {
  const closed = collapsedSections();
  revealedCard = null;
  gridEl.innerHTML = SECTIONS.map((s) => {
    const items = playlists.filter((p) => sectionOf(p) === s.id);
    if (!items.length) return "";
    const open = !closed.has(s.id);
    return `
      <section class="pl-section${open ? "" : " is-collapsed"}" data-section="${s.id}">
        <h2 class="pl-section-head">
          <button type="button" class="pl-section-toggle" aria-expanded="${open}" aria-controls="pl-section-${s.id}">
            <span class="pl-section-chevron" aria-hidden="true">▾</span>
            <span>${s.label}</span>
            <span class="pl-section-count">${items.length}</span>
          </button>
        </h2>
        <div class="album-grid pl-grid" id="pl-section-${s.id}" role="listbox" aria-label="${s.label}"${open ? "" : " hidden"}>${items.map(tileHtml).join("")}</div>
      </section>`;
  }).join("");
  const card = cardOf(activeId);
  if (card) { card.classList.add("is-active"); card.setAttribute("aria-selected", "true"); }
}

function setCollapsed(id, collapsed) {
  const closed = collapsedSections();
  if (collapsed) closed.add(id); else closed.delete(id);
  window.GM.viewState?.set("playlists", { collapsed: [...closed] });
}

function toggleSection(btn) {
  const section = btn.closest(".pl-section");
  const collapsed = !section.classList.contains("is-collapsed");
  section.classList.toggle("is-collapsed", collapsed);
  section.querySelector(".pl-grid").hidden = collapsed;
  btn.setAttribute("aria-expanded", String(!collapsed));
  setCollapsed(section.dataset.section, collapsed);
}

// Your own order first (by the saved ids); playlists it does not know yet follow, by name.
function sortByOrder(list, order) {
  const rank = new Map(order.map((id, i) => [id, i]));
  const name = (p) => p.name.toLowerCase();
  return [...list].sort((a, b) => {
    const ra = rank.has(a.id) ? rank.get(a.id) : Infinity, rb = rank.has(b.id) ? rank.get(b.id) : Infinity;
    if (ra !== rb) return ra < rb ? -1 : 1;
    return name(a).localeCompare(name(b));
  });
}

async function loadList() {
  gridEl.innerHTML = ui.emptyState("", "Loading…");
  try {
    playlists = (await api.get("/api/playlists")).playlists;
    // Local copies are an extra: a failure here must not hide the Navidrome playlists.
    const local = await api.get("/api/playlists/local").then((r) => r.playlists || []).catch(() => []);
    const order = await api.get("/api/playlists/order").then((r) => r.ids || []).catch(() => []);
    playlists = sortByOrder(playlists.concat(local), order);
    hasOrder = order.length > 0;
    if (resetBtn) resetBtn.style.display = hasOrder ? "" : "none";
  } catch (err) {
    if (!gridEl) return;
    gridEl.innerHTML = ui.emptyState("!", esc(err.message || "Could not load playlists."));
    return;
  }
  if (!gridEl) return;
  if (!playlists.length) {
    gridEl.innerHTML = ui.emptyState("♫", "No playlists yet.");
    return;
  }
  renderGrid();

  const saved = window.GM.viewState ? window.GM.viewState.get("playlists").activeId : "";
  // First visit: open the first card that is on screen.
  const first = gridEl.querySelector(".pl-section:not(.is-collapsed) .pl-card") || gridEl.querySelector(".pl-card");
  const start = playlists.some((p) => p.id === saved) ? saved : first.dataset.id;
  select(start, { scroll: true, instant: true });
}

// ---- Reorder: drag the cards (mouse or finger) into your own order; saved on drop ----
function toggleReorder() {
  reordering = !reordering;
  collapseRevealed();
  gridEl.classList.toggle("reordering", reordering);
  reorderBtn.textContent = reordering ? "Done" : "Reorder";
  if (subtitleEl) subtitleEl.textContent = reordering ? "Drag cards within their section, or focus one and use the arrow keys." : "Playlists from Navidrome";
  if (!reordering) stopDrag();
}

async function saveOrder() {
  const ids = [...gridEl.querySelectorAll(".pl-card")].map((c) => c.dataset.id);
  const byId = new Map(playlists.map((p) => [p.id, p]));
  playlists = ids.map((id) => byId.get(id)).filter(Boolean);
  try {
    await api.put("/api/playlists/order", { ids });
    hasOrder = true;
    if (resetBtn) resetBtn.style.display = "";
  } catch (err) {
    ui.toast(err.message || "Couldn't save the order.", { kind: "error" });
  }
}

async function resetOrder() {
  try {
    await api.del("/api/playlists/order");
  } catch (err) {
    ui.toast(err.message || "Couldn't reset the order.", { kind: "error" });
    return;
  }
  await loadList();
}

function scrollerOf(el) {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight) return n;
  }
  return null;                                                  // the page itself
}

function onReorderDown(ev) {
  if (!reordering || (ev.pointerType === "mouse" && ev.button !== 0)) return;
  const card = ev.target.closest(".pl-card");
  if (!card) return;
  ev.preventDefault();
  try { card.setPointerCapture(ev.pointerId); } catch (_) { /* pointer already gone */ }
  const scroller = scrollerOf(card);
  drag = { card, pointerId: ev.pointerId, y: ev.clientY, startIds: gridEl.querySelectorAll(".pl-card"), scroller, timer: null };
  drag.startIds = [...drag.startIds].map((c) => c.dataset.id).join("|");
  card.classList.add("is-dragging");
  // Near the top or bottom edge the page scrolls by itself, so a long grid can be reordered in one drag.
  drag.timer = setInterval(() => {
    if (!drag) return;
    const vh = window.innerHeight, edge = 70;
    const dy = drag.y < edge ? -((edge - drag.y) / 4 + 2) : drag.y > vh - edge ? ((drag.y - (vh - edge)) / 4 + 2) : 0;
    if (dy) (drag.scroller || window).scrollBy(0, dy);
  }, 30);
}

function onReorderMove(ev) {
  if (!drag || ev.pointerId !== drag.pointerId) return;
  drag.y = ev.clientY;
  const over = document.elementsFromPoint(ev.clientX, ev.clientY).find((e) => e.classList && e.classList.contains("pl-card") && e !== drag.card && e.parentElement === drag.card.parentElement);
  if (!over) return;
  // Moving forward puts the card after the one it is over, moving back puts it before: the grid reflows under the pointer.
  if (drag.card.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING) over.after(drag.card); else over.before(drag.card);
}

function stopDrag() {
  if (!drag) return;
  clearInterval(drag.timer);
  drag.card.classList.remove("is-dragging");
  drag = null;
}

function onReorderUp(ev) {
  if (!drag || ev.pointerId !== drag.pointerId) return;
  const changed = [...gridEl.querySelectorAll(".pl-card")].map((c) => c.dataset.id).join("|") !== drag.startIds;
  stopDrag();
  if (changed) saveOrder();
}

// Grid behaviour, the Albums tab's rules: on touch the first tap on a card reveals its play button (and selects the card);
// the play button plays the playlist; anywhere else on the card selects it and the detail opens under the grid.
function collapseRevealed() {
  if (revealedCard) { delete revealedCard.dataset.revealed; revealedCard = null; }
}

function onDocumentPointerDown(ev) {
  if (!ev.target.closest(".pl-card")) collapseRevealed();
}

async function playCard(id, btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const data = await api.get(isLocal(id) ? localApi(id) : "/api/playlists/" + encodeURIComponent(id));
    const tracks = data.tracks || [];
    if (!tracks.length) { ui.toast("That playlist has no playable tracks."); return; }
    window.GM.player.play(tracks[0], { queue: tracks.map((t) => t.id), source: "playlist", element: playlistElement(id) });
  } catch (err) {
    console.warn("Could not play playlist:", err);
    ui.toast("Couldn't play that playlist.", { kind: "error" });
  } finally {
    btn.disabled = false;
  }
}

function openPicture(card) {
  const p = playlists.find((x) => x.id === card.dataset.id);
  if (p) window.GM.playlistImage.open({ playlist: p, onChanged: () => refreshCover(p) });
}

function onGridClick(ev) {
  const toggle = ev.target.closest(".pl-section-toggle");
  if (toggle) { toggleSection(toggle); return; }               // works while reordering too
  if (reordering) return;                                       // the cards are for dragging now
  const card = ev.target.closest(".pl-card");
  if (!card) { if (isTouch) collapseRevealed(); return; }
  const picBtn = ev.target.closest(".pl-card-image");
  if (picBtn) {
    if (isTouch && card.dataset.revealed !== "true") return;    // invisible and inert until revealed (Albums rule)
    openPicture(card);
    return;
  }
  const playBtn = ev.target.closest(".album-card-play");
  if (playBtn) {
    if (isTouch && card.dataset.revealed !== "true") return;   // invisible and inert until revealed
    playCard(card.dataset.id, playBtn);
    return;
  }
  if (isTouch && card.dataset.revealed !== "true") {
    collapseRevealed();
    card.dataset.revealed = "true";
    revealedCard = card;
  }
  select(card.dataset.id, { focusDetail: true });
}

function onGridKey(ev) {
  const card = ev.target.closest && ev.target.closest(".pl-card");
  if (!card || ev.target !== card) return;
  if (reordering) {                                             // arrows move the focused card one place
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[ev.key];
    if (!step) return;
    ev.preventDefault();
    const sib = step < 0 ? card.previousElementSibling : card.nextElementSibling;
    if (!sib || !sib.classList.contains("pl-card")) return;
    if (step < 0) sib.before(card); else sib.after(card);
    card.focus();
    saveOrder();
    return;
  }
  if (ev.key !== "Enter" && ev.key !== " ") return;
  ev.preventDefault();
  select(card.dataset.id, { focusDetail: true });
}

async function select(id, { scroll = false, instant = false, focusDetail = false } = {}) {
  activeId = id;
  if (window.GM.viewState) window.GM.viewState.set("playlists", { activeId: id });
  gridEl.querySelectorAll(".pl-card").forEach((t) => {
    const on = t.dataset.id === id;
    t.classList.toggle("is-active", on);
    t.setAttribute("aria-selected", String(on));
    if (on && scroll) t.scrollIntoView({ block: "nearest", behavior: instant ? "auto" : "smooth" });
  });
  const seq = ++loadSeq;
  detailEl.innerHTML = ui.emptyState("", "Loading…");
  let data;
  try {
    data = await api.get(isLocal(id) ? localApi(id) : "/api/playlists/" + encodeURIComponent(id));
  } catch (err) {
    if (seq !== loadSeq || !detailEl) return;
    detailEl.innerHTML = ui.emptyState("!", esc(err.message || "Could not load this playlist."));
    return;
  }
  if (seq !== loadSeq || !detailEl) return;
  // The rules' labels come from the server's field catalogue; a failed fetch only means plainer labels.
  if (data.criteria) await window.GM.criteria.load().catch(() => null);
  if (data.criteria && (data.criteria.conditions || []).some((c) => c.field === "playlist")) await window.GM.criteria.loadPlaylists({ fresh: true }).catch(() => null);
  if (seq !== loadSeq || !detailEl) return;
  // The detail response is fresher than the list (a smart playlist is evaluated when opened): fix the tile.
  syncListItem(id, { song_count: data.tracks.length + data.missing, public: data.playlist.public, smart: data.playlist.smart, mine: data.playlist.mine, local: !!data.playlist.local });
  activeTracks = data.tracks;
  if (typeof trackCache !== "undefined") activeTracks.forEach((t) => trackCache.set(t.id, t));   // the ⋯ panel reads from it
  renderDetail(data);
  // The grid can fill the screen: bring the opened playlist into view when the user picked it (not on load).
  if (focusDetail) detailEl.scrollIntoView({ block: "start", behavior: "smooth" });
}

// The detail response the header buttons act on (criteria and whether its rules can be edited rule by rule).
let activeData = null;

// ---- detail: header, stats, tracklist -------------------------------------------------------

function renderDetail({ playlist, tracks, missing, criteria, rules_editable }) {
  detailEl.innerHTML = "";
  activeData = { playlist, criteria, rules_editable };

  const playActions = window.GM.controls.playActions({ onPlay: () => playAll(false), onShuffle: () => playAll(true), onQueue: addAllToQueue, disabled: !tracks.length });

  const head = h("div", { class: "pl-head" },
    h("div", { class: "pl-head-text" },
      h("h2", { class: "pl-title", text: displayName(playlist.name) }),
      h("div", { class: "pl-sub", text: [plural(tracks.length, "track"), playlist.duration ? fmtDuration(playlist.duration) : "", playlist.owner].filter(Boolean).join(" · ") }),
      playlist.comment ? h("p", { class: "pl-comment", text: playlist.comment }) : null),
    h("div", { class: "pl-actions" }, playActions));
  // Only playlists this account owns can be changed; someone else's public playlist is read-only here.
  if (playlist.mine) head.querySelector(".pl-actions").append(manageButtons(playlist));
  else if (playlist.local) head.querySelector(".pl-actions").append(localButtons(playlist));
  detailEl.append(head);
  if (playlist.local) {
    detailEl.append(h("div", { class: "pl-note", text: playlist.reason === "rejected"
      ? "Local copy: Navidrome refused these rules, so this playlist exists only on the Blackcoat machine. Tracks are matched here, Country / Area included."
      : "Local copy: it holds every rule, including Country / Area, which Navidrome cannot keep. Tracks are matched here; the Navidrome playlist of the same name has only the other rules." }));
  }

  if (playlist.smart) detailEl.append(rulesBlock(criteria));

  if (missing) {
    detailEl.append(h("div", { class: "pl-note", text:
      `${plural(missing, "track")} ${missing === 1 ? "isn't" : "aren't"} in the library cache yet and ${missing === 1 ? "was" : "were"} skipped. Reload the library to include ${missing === 1 ? "it" : "them"}.` }));
  }

  if (tracks.length) detailEl.append(renderStats(playlist, tracks));

  const host = h("div", { class: "pl-tracks-host" });
  detailEl.append(host);
  if (!tracks.length) {
    host.innerHTML = ui.emptyState(ui.glyph("note"), "This playlist has no playable tracks.");
    return;
  }
  host.innerHTML = `
    <table class="tracks-table pl-tracks">
      <thead><tr>
        <th class="play-col"></th><th>Title</th><th>Artist</th><th>Album</th><th>Year</th><th>Genres</th><th></th>
      </tr></thead>
      <tbody>${tracks.map(rowHtml).join("")}</tbody>
    </table>`;
  window.GM.player.refresh();
}

// ---- smart playlist rules, visibility, delete ------------------------------------------------

function rulesBlock(criteria) {
  const box = h("div", { class: "pl-rules" });
  if (!criteria) {
    box.append(h("div", { class: "pl-rules-meta", text: "Smart playlist. Its rules could not be read here." }));
    return box;
  }
  box.append(window.GM.criteria.pills(criteria));
  const meta = window.GM.criteria.metaText(criteria);
  if (meta) box.append(h("div", { class: "pl-rules-meta", text: meta }));
  return box;
}

const visibilityTitle = (isPublic) => (isPublic ? "Public: everyone on this server can see it. Click to make it private." : "Private: only you can see it. Click to make it public.");

function manageButtons(playlist) {
  const visBtn = ui.iconButton({ class: "pl-round", icon: playlist.public ? ui.icons.unlock : ui.icons.lock, title: visibilityTitle(playlist.public), onClick: () => toggleVisibility(playlist, visBtn) });
  const delBtn = ui.iconButton({ class: "pl-round", icon: ui.icons.trash, title: "Delete playlist", hoverDanger: true, onClick: () => deletePlaylist(playlist, delBtn) });
  const editBtn = playlist.smart
    ? ui.iconButton({ class: "pl-round pl-edit-rules", icon: ui.icons.edit, title: "Edit rules", onClick: () => editRules(playlist) })
    : null;
  const renameBtn = ui.iconButton({ class: "pl-round pl-rename", icon: ICON_RENAME, title: "Rename: title and subtitle", onClick: () => renamePlaylist(playlist) });
  return h("div", { class: "pl-manage" }, renameBtn, editBtn, imageButton(playlist), visBtn, delBtn);
}

// "Rename": the title (the playlist's name) and the subtitle (its comment, shown under the title) in one dialog. Saved to
// Navidrome; the header and the playlist's card change at once.
const TITLE_MAX = 120, SUBTITLE_MAX = 300;
function renamePlaylist(playlist) {
  const title = h("input", { class: "ui-input", type: "text", value: playlist.name || "", maxlength: String(TITLE_MAX), autocomplete: "off", spellcheck: "false", "aria-label": "Title" });
  const subtitle = h("input", { class: "ui-input", type: "text", value: playlist.comment || "", maxlength: String(SUBTITLE_MAX), placeholder: "Optional", autocomplete: "off", spellcheck: "false", "aria-label": "Subtitle" });
  const field = (label, input) => h("div", { class: "pl-rename-field" }, h("label", { class: "danger-lead", text: label }), input);
  const cancel = ui.button({ label: "Cancel", onClick: () => m.close() });
  const save = ui.button({ label: "Save", tone: "primary", onClick: submit });
  const sync = () => { save.disabled = !title.value.trim(); };
  title.addEventListener("input", sync);
  for (const input of [title, subtitle]) {
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && title.value.trim()) { e.preventDefault(); submit(); } });
  }
  const m = ui.modal({ title: "Rename playlist", body: h("div", { class: "pl-rename-form" }, field("Title", title), field("Subtitle", subtitle)), buttons: [cancel, save] });
  sync();
  title.focus();
  title.select();

  async function submit() {
    const name = title.value.trim(), comment = subtitle.value.trim();
    if (!name) return;
    if (name === (playlist.name || "") && comment === (playlist.comment || "")) { m.close(); return; }
    save.disabled = true;
    try {
      await api.put(`/api/playlists/${encodeURIComponent(playlist.id)}`, { name, comment });
    } catch (err) {
      ui.toast(err.message, { kind: "error" });
      sync();
      return;
    }
    m.close();
    applyRename(playlist, name, comment);
  }
}

// The new title and subtitle everywhere this playlist is shown: the detail header, and its card in the grid.
function applyRename(playlist, name, comment) {
  playlist.name = name;
  playlist.comment = comment;
  if (detailEl && activeData && activeData.playlist.id === playlist.id) {
    const text = detailEl.querySelector(".pl-head-text");
    const titleEl = text && text.querySelector(".pl-title");
    if (titleEl) titleEl.textContent = displayName(name);
    let commentEl = text && text.querySelector(".pl-comment");
    if (comment && !commentEl && text) { commentEl = h("p", { class: "pl-comment" }); text.append(commentEl); }
    if (commentEl) { if (comment) commentEl.textContent = comment; else commentEl.remove(); }
  }
  syncListItem(playlist.id, { name, comment });
  ui.toast(`Renamed to \u201c${name}\u201d.`, { kind: "ok", source: "Playlists", title: "Playlist renamed", detail: name + (comment ? ` \u2014 ${comment}` : "") });
}

// Local copies: edit the full rules in the Library (saving updates the Navidrome playlist and this copy) or delete the copy.
function localButtons(playlist) {
  const editBtn = activeData && activeData.rules_editable
    ? ui.iconButton({ class: "pl-round pl-edit-rules", icon: ui.icons.edit, title: "Edit rules (saves to the Navidrome playlist and to this copy)", onClick: () => editLocalRules(playlist) })
    : null;
  const delBtn = ui.iconButton({ class: "pl-round", icon: ui.icons.trash, title: "Delete local copy", hoverDanger: true, onClick: () => deleteLocal(playlist, delBtn) });
  return h("div", { class: "pl-manage" }, editBtn, imageButton(playlist), delBtn);
}

async function editLocalRules(playlist) {
  const d = activeData && activeData.playlist.id === playlist.id ? activeData : null;
  if (!d || !d.criteria || !playlist.navidrome_id) return;
  if (await window.GM.libEdit.begin({ id: playlist.navidrome_id, name: playlist.name, criteria: d.criteria })) location.hash = "#genres";
}

async function deleteLocal(playlist, btn) {
  const ok = await ui.confirm({
    title: "Delete local copy?",
    message: `Delete the local copy of <strong>${esc(playlist.name)}</strong>? ${playlist.navidrome_id ? "The Navidrome playlist stays, without its Country / Area rules." : "This can't be undone."}`,
    confirmLabel: "Delete", danger: true,
  });
  if (!ok || !gridEl) return;
  setBusy(btn, true);
  try {
    await api.del(localApi(playlist.id));
  } catch (err) {
    setBusy(btn, false);
    ui.toast(err.message || "Couldn't delete the local copy.", { kind: "error" });
    return;
  }
  ui.toast("Local copy deleted.");
  dropTile(playlist.id);
}

// "Edit rules": the Library becomes the editor. Rules this app cannot edit rule by rule only get the details dialog.
async function editRules(playlist) {
  const d = activeData && activeData.playlist.id === playlist.id ? activeData : null;
  if (!d) return;
  if (!d.criteria || !d.rules_editable) {
    window.GM.smartPlaylist.openDetails({
      playlist, criteria: d.criteria,
      note: d.criteria ? "These rules start with an “any of” group, which can't be edited rule by rule here. Change them in Navidrome."
        : "These rules could not be read here, so they can't be edited. Change them in Navidrome.",
      onSaved: () => select(playlist.id),
    });
    return;
  }
  if (await window.GM.libEdit.begin({ id: playlist.id, name: playlist.name, criteria: d.criteria })) location.hash = "#genres";
}

function setBusy(btn, busy) {
  btn.classList.toggle("is-busy", busy);
  btn.disabled = busy;
  if (busy) btn.setAttribute("aria-busy", "true"); else btn.removeAttribute("aria-busy");
}

// Optimistic: the lock flips at once and flips back with a message if the server says no.
async function toggleVisibility(playlist, btn) {
  const next = !playlist.public;
  const paint = (isPublic) => {
    btn.innerHTML = isPublic ? ui.icons.unlock : ui.icons.lock;
    btn.title = visibilityTitle(isPublic);
    btn.setAttribute("aria-label", btn.title);
  };
  playlist.public = next;
  paint(next);
  syncListItem(playlist.id, { public: next });
  setBusy(btn, true);
  try {
    await api.put("/api/playlists/" + encodeURIComponent(playlist.id), { public: next });
    ui.toast(next ? "Playlist is now public." : "Playlist is now private.");
  } catch (err) {
    playlist.public = !next;
    paint(!next);
    syncListItem(playlist.id, { public: !next });
    ui.toast(err.message || "Couldn't change the playlist's visibility.", { kind: "error" });
  } finally {
    setBusy(btn, false);
  }
}

async function deletePlaylist(playlist, btn) {
  const ok = await ui.confirm({
    title: "Delete playlist?",
    message: `Delete <strong>${esc(playlist.name)}</strong>? This can't be undone.`,
    confirmLabel: "Delete", danger: true,
  });
  if (!ok || !gridEl) return;
  setBusy(btn, true);
  try {
    await api.del("/api/playlists/" + encodeURIComponent(playlist.id));
  } catch (err) {
    setBusy(btn, false);
    ui.toast(err.message || "Couldn't delete the playlist.", { kind: "error" });
    return;
  }
  ui.toast("Playlist deleted.");
  if (window.GM.libEdit.active() && window.GM.libEdit.target().id === playlist.id) window.GM.libEdit.exit({ restore: true });
  dropTile(playlist.id);
}

// Take a deleted playlist's tile out and open its neighbour.
function dropTile(id) {
  if (!gridEl) return;
  const i = playlists.findIndex((p) => p.id === id);
  if (i >= 0) playlists.splice(i, 1);
  const shown = [...gridEl.querySelectorAll(".pl-card")].map((c) => c.dataset.id);   // on-screen order
  const at = shown.indexOf(id);
  const next = shown[at + 1] || shown[at - 1];
  if (!playlists.length) {
    gridEl.innerHTML = ui.emptyState("♫", "No playlists yet.");
    detailEl.innerHTML = "";
    activeId = "";
    activeTracks = [];
    if (window.GM.viewState) window.GM.viewState.set("playlists", { activeId: "" });
    return;
  }
  renderGrid();                                                  // counts change; an emptied section goes
  select(next || playlists[0].id, { scroll: true });
}

// Same cells, in the same order, as the Library table (table.js), so genres.css lays it out identically on
// desktop and phone. The Genres cell (6th) is hidden on the phone by playlists.css.
function rowHtml(t, i) {
  const E = window.GM.entityLink;
  const sub = [E.trackArtist(t), t.album ? E.trackAlbum(t, window.GM.albumLabel(t)) : ""].filter(Boolean).join(" — ");
  const removable = !!(activeData && activeData.playlist.mine && !activeData.playlist.smart && Number.isInteger(t.playlist_position));
  return `
    <tr data-id="${esc(t.id)}" data-pos="${esc(t.playlist_position ?? "")}">
      <td class="play-col">
        ${window.GM.controls.trackIndexHTML({ id: t.id, title: t.track, number: i + 1 })}
      </td>
      <td class="track-name">${esc(window.GM.trackTitle(t))}<div class="track-meta-mobile">${sub}</div></td>
      <td class="meta">${E.trackArtist(t)}</td>
      <td class="meta">${E.trackAlbum(t)}</td>
      <td class="meta">${esc(t.year ?? "")}</td>
      <td>${ui.chips(t.genres, "", true)}</td>
      <td><div class="row-actions">${removable ? `<button type="button" class="row-remove-btn" title="Remove from this playlist" aria-label="Remove from this playlist">${ui.icons.trash}</button>` : ""}<button type="button" class="row-menu-btn" title="More" aria-label="More">${ui.icon("more")}</button></div></td>
    </tr>`;
}

// Stats: same collapsible block as the queue drawer (its classes live in components.css). The fold state is
// remembered per device. Genre and artist pills are links, like everywhere else.
function renderStats(playlist, tracks) {
  const genres = new Map(), artists = new Map(), artistIds = new Map(), albums = new Set();
  let minYear = 0, maxYear = 0;
  for (const t of tracks) {
    (t.genres || []).forEach((g) => genres.set(g, (genres.get(g) || 0) + 1));
    if (t.artist) { artists.set(t.artist, (artists.get(t.artist) || 0) + 1); if (t.artist_id) artistIds.set(t.artist, t.artist_id); }
    if (t.album) albums.add((t.album_artist || "") + "\u0000" + t.album);
    const y = Number(t.year) || 0;
    if (y) { minYear = minYear ? Math.min(minYear, y) : y; maxYear = Math.max(maxYear, y); }
  }
  const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

  const line = (label, value) => h("div", { class: "queue-stat-line" },
    h("span", { class: "queue-stat-label", text: label }),
    typeof value === "string" ? h("span", { class: "queue-stat-value", text: value }) : value);
  const pills = (kind, pairs) => h("div", { class: "queue-stat-pills" }, ...pairs.map(([name, count]) => h("span", {
    class: `filter-pill filter-pill--${kind} stat-pill entity-link`, role: "link", tabindex: "0",
    "data-link": kind, "data-name": name, "data-id": kind === "artist" ? (artistIds.get(name) || "") : "",
    title: kind === "genre" ? `Show albums in ${name}` : `Open ${name}`,
  }, h("span", { class: "filter-pill-value", text: name }), h("span", { class: "stat-pill-count", text: String(count) }))));

  const years = minYear ? (minYear === maxYear ? String(minYear) : `${minYear} – ${maxYear}`) : "";
  const vs = window.GM.viewState;
  let collapsed = !!(vs && vs.get("playlists").statsCollapsed);

  const toggle = h("button", { class: "queue-stats-toggle", type: "button" },
    h("span", { class: "queue-stats-chevron", "aria-hidden": "true", text: "▾" }),
    h("span", { class: "queue-stats-title", text: "Stats" }),
    h("span", { class: "queue-stats-summary", text: [plural(tracks.length, "track"), playlist.duration ? fmtDuration(playlist.duration) : ""].filter(Boolean).join(" · ") }));
  const body = h("div", { class: "queue-stats-body" },
    line("Tracks", String(tracks.length)),
    playlist.duration ? line("Length", fmtDuration(playlist.duration)) : null,
    line("Albums", String(albums.size)),
    line("Artists", String(artists.size)),
    years ? line("Years", years) : null,
    genres.size ? line("Top genres", pills("genre", top(genres, 5))) : null,
    artists.size ? line("Top artists", pills("artist", top(artists, 5))) : null);
  const el = h("div", { class: "queue-stats pl-stats" }, toggle, body);

  const paint = () => {
    el.classList.toggle("is-collapsed", collapsed);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.title = collapsed ? "Show playlist stats" : "Hide playlist stats";
    body.hidden = collapsed;
  };
  toggle.addEventListener("click", () => {
    collapsed = !collapsed;
    if (vs) vs.set("playlists", { statsCollapsed: collapsed });
    paint();
  });
  paint();
  return el;
}

// ---- interaction ----------------------------------------------------------------------------

function onDetailClick(ev) {
  const rm = ev.target.closest(".row-remove-btn");
  if (rm) { removeTrack(rm); return; }
  if (ev.target.closest(".row-menu-btn")) {
    const tr = ev.target.closest("tr");
    if (tr && typeof window.openDetailPanel === "function") window.openDetailPanel(tr.dataset.id);
    return;
  }
  const idx = ev.target.closest(".track-index");
  if (idx) playFrom(idx.dataset.id);
}

// Take one track out of the playlist on screen (own regular playlists only; the button is not drawn otherwise).
async function removeTrack(btn) {
  const tr = btn.closest("tr");
  const t = tr && activeTracks.find((x) => x.id === tr.dataset.id && String(x.playlist_position) === tr.dataset.pos);
  const playlist = activeData && activeData.playlist;
  if (!t || !playlist) return;
  const ok = await ui.confirm({
    title: "Remove from playlist?",
    message: `Remove <strong>${esc(window.GM.trackTitle(t))}</strong> from <strong>${esc(playlist.name)}</strong>? The track stays in your library.`,
    confirmLabel: "Remove", danger: true,
  });
  if (!ok || !detailEl) return;
  setBusy(btn, true);
  try {
    await api.post(`/api/playlists/${encodeURIComponent(playlist.id)}/tracks/remove`, { items: [{ position: t.playlist_position, track_id: t.id }] });
  } catch (err) {
    setBusy(btn, false);
    ui.toast(err.message || "Couldn't remove the track.", { kind: "error" });
    if (/changed since/i.test(err.message || "") && activeId === playlist.id) select(playlist.id);   // show what it holds now
    return;
  }
  ui.toast("Removed from the playlist.");
  if (activeId === playlist.id) select(playlist.id);
}

function onDetailKey(ev) {
  if (ev.key !== "Enter" && ev.key !== " ") return;
  const idx = ev.target.closest && ev.target.closest(".track-index");
  if (!idx) return;
  ev.preventDefault();
  playFrom(idx.dataset.id);
}

function playFrom(id) {
  // The row that is already current just toggles play / pause instead of rebuilding the queue.
  if (window.GM.player.currentId() === id) { document.getElementById("pPlayPause").click(); return; }
  const t = activeTracks.find((x) => x.id === id);
  if (!t) return;
  window.GM.player.play(t, { queue: activeTracks.map((x) => x.id), source: "playlist", element: playlistElement(activeId) });
}

function playAll(shuffle) {
  if (!activeTracks.length) return;
  const order = activeTracks.slice();
  if (shuffle) {
    // Fisher–Yates; playing the first of the shuffled order and queueing the rest keeps the shared queue honest.
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
  }
  window.GM.player.play(order[0], { queue: order.map((t) => t.id), source: "playlist", element: playlistElement(activeId) });
}

async function addAllToQueue() {
  if (!activeTracks.length) return;
  try {
    await window.GM.queue.add(activeTracks.map((t) => t.id), { source: "playlist", element: playlistElement(activeId) });
    ui.toast(`Added ${plural(activeTracks.length, "track")} to the queue.`);
  } catch (err) {
    console.warn("Could not add playlist to queue:", err);
    ui.toast("Couldn't add the playlist to the queue.", { kind: "error" });
  }
}
