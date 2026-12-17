// Explore > Discover. Artists you do not own, ranked across the artists you listen to
// (ListenBrainz similar artists, see app/discover.py). Data: GET /api/artists/discover; while the server is still
// fetching the seeds' lists this view re-reads itself, so suggestions appear and improve as the first pass goes.
const { escapeHtml, api, ui } = window.GM;

const BASED = [["listening", "My listening"], ["starred", "Starred and top rated"], ["top", "50 most played"], ["library", "Whole library"]];
let el = null, grid = null, statusEl = null, progressEl = null, hiddenBtn = null, genreSel = null;
let timer = null, token = 0, lastSig = "";
let st = { based: "listening", genre: "", deep: 0, showHidden: false };

const count = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n);
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
const persist = () => window.GM.viewState && window.GM.viewState.set("artistsDiscover", { based: st.based, genre: st.genre, deep: st.deep });

export function mount(root) {
  unmount();
  el = window.GM.ui.page(root, {}).body;   // no header, as on the Tracks tab
  el.classList.add("artists-discover");
  const saved = (window.GM.viewState && window.GM.viewState.get("artistsDiscover")) || {};
  st = { based: saved.based || "listening", genre: saved.genre || "", deep: Number(saved.deep) || 0, showHidden: false };
  el.innerHTML = `
    <div class="discover-bar">
      <label class="discover-field"><span>Based on</span>
        <select data-k="based">${BASED.map(([v, t]) => `<option value="${v}"${v === st.based ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="discover-field"><span>Genre</span><select data-k="genre"><option value="">Any</option></select></label>
      <label class="discover-field discover-deep"><span>Familiar</span>
        <input type="range" min="0" max="1" step="0.25" value="${st.deep}" data-k="deep" aria-label="Familiar to deep cuts" title="Towards Deep cuts: fewer listeners and stronger links count for more"><span>Deep cuts</span></label>
      <button type="button" class="ui-btn ui-btn--tint discover-hidden-btn" hidden></button>
    </div>
    <div class="discover-status field-hint"></div>
    <progress class="discover-progress" max="1" style="display:none" aria-label="Fetching ListenBrainz data"></progress>
    <div class="album-grid artist-grid discover-grid"></div>`;
  grid = el.querySelector(".discover-grid");
  grid.innerHTML = `<div class="empty-state">Loading…</div>`;
  statusEl = el.querySelector(".discover-status");
  progressEl = el.querySelector(".discover-progress");
  hiddenBtn = el.querySelector(".discover-hidden-btn");
  genreSel = el.querySelector('[data-k="genre"]');
  el.addEventListener("change", onChange);
  el.addEventListener("click", onClick);
  el.addEventListener("keydown", onKey);
  grid.addEventListener("error", onImageError, true);
  load();
}

export function unmount() {
  clearTimeout(timer);
  timer = null;
  token++;
  if (el) { el.removeEventListener("change", onChange); el.removeEventListener("click", onClick); el.removeEventListener("keydown", onKey); }
  el = grid = statusEl = progressEl = hiddenBtn = genreSel = null;
  lastSig = "";
}

function onChange(ev) {
  const k = ev.target.dataset && ev.target.dataset.k;
  if (!k) return;
  st[k] = k === "deep" ? Number(ev.target.value) : ev.target.value;
  persist();
  lastSig = "";
  load();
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
  if (ev.target.closest(".discover-hidden-btn")) {
    st.showHidden = !st.showHidden;
    lastSig = "";
    load();
    return;
  }
  if (ev.target.closest('[data-act="retry"]')) {
    await api.post("/api/artists/discover/refresh", {});
    lastSig = "";
    load();
    return;
  }
  const btn = ev.target.closest("[data-act]");
  const card = btn && btn.closest("[data-mbid]");
  if (!card) return;
  const { mbid, name } = card.dataset;
  if (btn.dataset.act === "open") {
    window.GM.detail.open("artist", { artist: name, mbid });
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

async function load() {
  const my = ++token;
  clearTimeout(timer);
  const slow = setTimeout(() => { if (my === token && statusEl && !lastSig) statusEl.textContent = "Still waiting for the server…"; }, 8000);
  let data;
  try {
    const q = { based: st.based, genre: st.genre, deep: String(st.deep) };
    if (st.showHidden) q.hidden = "1";
    data = await api.get("/api/artists/discover?" + new URLSearchParams(q));
  } catch (e) {
    clearTimeout(slow);
    if (my === token && grid) { statusEl.textContent = ""; grid.innerHTML = `<div class="empty-state">Could not load Discover: ${escapeHtml(e.message)}</div>`; }
    return;
  }
  clearTimeout(slow);
  if (my !== token || !grid) return;
  const sig = JSON.stringify(data);
  if (sig !== lastSig) { lastSig = sig; render(data); }
  if (data.status && (data.status.running || data.status.pop_running)) timer = setTimeout(() => { if (el) load(); }, 4000);
}

function render(d) {
  const bar = el.querySelector(".discover-bar");
  bar.hidden = !d.enabled;
  if (!d.enabled) {
    statusEl.textContent = "";
    progressEl.style.display = "none";
    grid.innerHTML = `<div class="empty-state"><div class="glyph">${ui.glyph("note")}</div>Turn on ListenBrainz in Settings to get artist suggestions.</div>`;
    return;
  }
  if (d.error) { statusEl.textContent = ""; grid.innerHTML = `<div class="empty-state">${escapeHtml(d.error)}</div>`; return; }

  const genres = d.genres || [];
  if (genreSel.options.length - 1 !== genres.length || st.genre && genreSel.value !== st.genre) {
    genreSel.innerHTML = `<option value="">Any</option>` + genres.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");
    genreSel.value = genres.includes(st.genre) ? st.genre : "";
  }
  hiddenBtn.hidden = !d.hidden_count;
  hiddenBtn.textContent = st.showHidden ? "Back to suggestions" : `Hidden (${d.hidden_count})`;

  const s = d.status;
  const parts = [];
  if (s.running) parts.push(`Fetching ListenBrainz data for your artists: ${s.done.toLocaleString()} of ${s.total.toLocaleString()}. Suggestions improve as this goes.`);
  else parts.push(`Based on ${s.analysed.toLocaleString()} of ${plural(s.seeds, "artist")}.`);
  if (s.fallback) parts.push(`Only ${plural(s.heard, "artist")} of ${s.artists.toLocaleString()} have plays, stars or ratings, so your whole library is used.`);
  if (s.with_id < s.artists) parts.push(`${s.with_id.toLocaleString()} of ${plural(s.artists, "artist")} have a MusicBrainz id; the others are skipped.`);
  if (!s.running && s.failed) parts.push(`${s.failed.toLocaleString()} could not be fetched${s.error ? `: ${s.error.replace(/\.$/, "")}` : ""}.`);
  if (st.deep && s.pop_denied) parts.push("Listener counts need a ListenBrainz user token (Settings); Deep cuts now uses link strength only.");
  else if (s.pop_running) parts.push("Looking up listener counts…");
  statusEl.textContent = parts.join(" ");
  if (!s.running && s.failed) {
    const retry = document.createElement("button");
    retry.type = "button"; retry.className = "ui-btn ui-btn--tint discover-retry"; retry.dataset.act = "retry"; retry.textContent = "Retry now";
    statusEl.append(" ", retry);
  }
  // A bar while the seeds' lists are fetched (done / total); an unfilled one while only listener counts are looked up.
  const busy = s.running || s.pop_running;
  progressEl.style.display = busy ? "" : "none";
  if (s.running && s.total) progressEl.value = s.done / s.total; else progressEl.removeAttribute("value");

  if (st.showHidden) {
    grid.innerHTML = d.hidden.length ? d.hidden.map(hiddenCard).join("") : `<div class="empty-state">Nothing is hidden.</div>`;
    return;
  }
  if (!d.items.length) {
    grid.innerHTML = `<div class="empty-state"><div class="glyph">${ui.glyph("note")}</div>${
      s.running ? "Looking for suggestions…"
        : !s.with_id ? "None of your artists has a MusicBrainz id yet. Blackcoat reads ids from Navidrome and from your files' tags (for example tagged with MusicBrainz Picard); once they exist, Discover picks them up."
          : !s.seeds ? "No artists match this selection. Choose another source, such as Whole library."
            : s.failed ? "ListenBrainz data could not be fetched yet. See the message above."
              : "No suggestions for this selection. Try another source or move the slider towards Deep cuts."}</div>`;
    return;
  }
  grid.innerHTML = d.items.map(card).join("");
}

const BLOCK_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>`;

// The picture (and the name) open the artist's details; the block glyph on the picture's top right hides the artist.
function card(a) {
  const because = `Like ${a.because.join(", ")}${a.more ? ` +${a.more}` : ""}`;
  const name = escapeHtml(a.name);
  return `
    <div class="album-card artist-card discover-card" data-mbid="${escapeHtml(a.mbid)}" data-name="${name}">
      <div class="album-card-art" data-act="open" role="button" tabindex="0" title="Open ${name}">
        <img src="/api/artists/discover/image?mbid=${encodeURIComponent(a.mbid)}" loading="lazy" alt="">
        <button type="button" class="discover-block" data-act="hide" title="Do not suggest ${name} again" aria-label="Do not suggest ${name} again">${BLOCK_ICON}</button>
      </div>
      <div class="album-card-info">
        <div class="album-card-title" data-act="open"><span class="album-card-title-text">${name}</span></div>
        <div class="album-card-artist" title="${escapeHtml(because)}">${escapeHtml(because)}</div>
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
