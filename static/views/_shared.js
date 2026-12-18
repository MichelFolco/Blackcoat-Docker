// Shared helper for stub views (Downloads, Node network, Albums, Artists).
// Each real view module should replace its use of this helper with its own content, but keep the
// mount(root)/unmount() contract so the router doesn't need to change when a stub becomes a real view.
// Real views build their layout with GM.ui.page() (see js/shared/ui.js) so every section shares one scaffold.

export function renderPlaceholder(root, { icon, title, description, note }) {
  const page = window.GM.ui.page(root, { title, subtitle: note });
  page.body.innerHTML = window.GM.ui.emptyState(icon, description);
}

// ---- Card size slider (Albums and Artists tabs) ----
// A range row in the tab's View menu: the grid's minimum card width, 130-280 px, saved per tab in the view state (cardSize).
// Dragging resizes the grid live through the --card-min custom property on the page body (css/views/albums.css reads it);
// double-click the slider for the default.
export const CARD_SIZE = { min: 130, max: 280, step: 10, def: 160 };

export function clampCardSize(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return CARD_SIZE.def;
  return Math.max(CARD_SIZE.min, Math.min(CARD_SIZE.max, Math.round(n / CARD_SIZE.step) * CARD_SIZE.step));
}

export function applyCardSize(host, size) {
  if (host) host.style.setProperty("--card-min", `${size}px`);
}

export function cardSizeMenuHTML(size) {
  return `<div class="view-menu-title">Card size</div>
    <div class="view-menu-slider">
      <input type="range" class="view-menu-range" data-card-size min="${CARD_SIZE.min}" max="${CARD_SIZE.max}" step="${CARD_SIZE.step}" value="${size}" aria-label="Card size" title="Double-click for the default size">
      <output class="view-menu-range-val">${size}px</output>
    </div>`;
}

// menuEl: the popover's element; host: the element carrying --card-min; onChange(size) saves the value.
export function bindCardSize(menuEl, host, onChange) {
  const input = menuEl.querySelector("[data-card-size]");
  if (!input) return;
  const out = menuEl.querySelector(".view-menu-range-val");
  const set = (v) => {
    const size = clampCardSize(v);
    input.value = String(size);
    if (out) out.textContent = `${size}px`;
    applyCardSize(host, size);
    onChange(size);
  };
  input.addEventListener("input", () => set(input.value));
  input.addEventListener("dblclick", () => set(CARD_SIZE.def));
}

// ---- Reusable search + pill filter field ----
// Two layouts:
//   * toolbar mode (Albums / Artists tabs): pass `toolbar` from GM.ui.filterToolbar(). The field drives that toolbar's
//     search box, clear button and pill ribbon, so it looks and behaves like the Library and Genres tabs. A pill IS a
//     criteria condition, {type: "field", cond: {field, op, values, negate}}, with the Library's rules:
//       - pills are ANDed; the values inside one pill are ANY-of (Exclude: none of them);
//       - the pill's "+" (or Shift+Enter / Shift+click on a suggestion) adds another value to a pill instead of a new pill;
//       - clicking a pill opens the condition editor (is / contains / starts with / exclude ...), the "Filters" row of
//         the popup starts a new one on any field of the tab.
//     Albums: Artist, Album, Genre, Country, Area plus Year, Label, Date added, Rating, Loved, Track count, Play count,
//     counted in albums. Artists: Artist, Genre, Country, Area, counted in artists. Pills saved by older versions
//     ({type: artist|album|genre|country|area, value}) are converted on load.
//   * inline mode (Rule List editor): no `toolbar`. Builds its own pills-above-input field (.rl-token-field) with the
//     older plain {type, value} pills, backed by the same /api/suggest endpoint and self-contained against its own
//     draft state rather than the page-global `filters` object.
//
// `scope` ("tracks" | "albums" | "artists") is passed through to every suggest call (artists: its own endpoints).
// In the album scope the pool is the album list and counts are albums, and items with no `count` (album suggestions —
// always 1) render without the count chip. The popup markup matches filter-bar.js's: colored section dots, clickable
// headers that expand a category via /api/suggest/category.
const PILL_LABEL = { artist: "Artist", album: "Album", genre: "Genre", country: "Country", area: "Area" };
const SECTIONS = {
  tracks: [["genres", "genre", "Genres"], ["artists", "artist", "Artists"], ["albums", "album", "Albums"]],
  // Countries and Areas come from the artist origin data (MusicBrainz, or set by hand in the Artists tab).
  albums: [["genres", "genre", "Genres"], ["artists", "artist", "Artists"], ["albums", "album", "Albums"], ["countries", "country", "Countries"], ["areas", "area", "Areas"]],
  artists: [["genres", "genre", "Genres"], ["artists", "artist", "Artists"], ["countries", "country", "Countries"], ["areas", "area", "Areas"]],
};
// Pill type <-> catalogue field. An artist pill has always matched the ALBUM artist.
const TYPE_FIELD = { artist: "albumartist", album: "album", genre: "genre", country: "country", area: "area" };
const FIELD_TYPE = Object.fromEntries(Object.entries(TYPE_FIELD).map(([t, f]) => [f, t]));
// The fields the "Filters" row of each tab offers; the server evaluates them against the album / artist rows.
const FILTER_FIELDS = {
  albums: ["albumartist", "album", "genre", "country", "area", "year", "recordlabel", "dateadded", "albumrating", "albumloved", "albumsongcount", "albumplaycount"],
  artists: ["albumartist", "genre", "country", "area"],
};
const TYPE_HINT = { text: "text", tags: "tags", number: "number", decimal: "number", date: "date", bool: "yes / no" };

export function createFilterField({ initialPills = [], initialSearch = "", onChange, placeholder, scope = "tracks", toolbar = null } = {}) {
  const { escapeHtml, api } = window.GM;
  const ribbonMode = !!toolbar;
  const trackScope = ribbonMode && scope === "tracks";   // Discover: every Tracks pill, served by /api/criteria
  const sections = SECTIONS[scope] || SECTIONS.tracks;
  const normText = (v) => String(v == null ? "" : v).trim();
  const sameCond = (a, b) => a.field === b.field && a.op === b.op && !!a.negate === !!b.negate
    && a.values.length === b.values.length && a.values.every((v, i) => String(v).toLowerCase() === String(b.values[i]).toLowerCase());
  const condFor = (type, value) => {
    const field = TYPE_FIELD[type], v = normText(value);
    return field && v ? { field, op: "is", values: [v], negate: false } : null;
  };

  // Toolbar mode: every pill is {type: "field", cond}. Pills of an older version ({type, value}) are converted. The old
  // Artists tab matched ANY of several artist / country / area pills, so those merge into one any-of pill; genre pills
  // stayed ANDed, as did every pill of the old Albums tab.
  function normalize(list) {
    const out = [];
    for (const p of list || []) {
      if (!p) continue;
      if (p.type === "field") {
        const c = p.cond;
        if (c && c.field && c.op && Array.isArray(c.values)) out.push({ type: "field", cond: { field: c.field, op: c.op, values: c.values.slice(), negate: !!c.negate } });
        continue;
      }
      const c = condFor(p.type, p.value);
      if (!c) continue;
      if (scope === "artists" && p.type !== "genre") {
        const j = out.findIndex((q) => q.cond.field === c.field && q.cond.op === "is" && !q.cond.negate);
        if (j >= 0) {
          if (!out[j].cond.values.some((v) => String(v).toLowerCase() === c.values[0].toLowerCase())) out[j].cond.values.push(c.values[0]);
          continue;
        }
      }
      if (!out.some((q) => sameCond(q.cond, c))) out.push({ type: "field", cond: c });
    }
    return out;
  }

  const pills = ribbonMode ? normalize(initialPills) : initialPills.map((p) => ({ ...p }));
  const valuePills = () => pills.filter((p) => p.type !== "field");   // inline mode only
  let editingIndex = -1;          // pill whose condition editor is open
  let suggestScope = null;        // {index, type}: the popup is adding values to pill `index`

  let wrap = null, pillsHost = null, input, popup, anchorEl, clearX = null;
  if (ribbonMode) {
    input = toolbar.input;
    anchorEl = toolbar.searchBox;
    clearX = toolbar.clearBtn;
    input.value = initialSearch;
    if (placeholder) input.placeholder = placeholder;
    popup = document.createElement("div");
    popup.className = "suggest-popup";
    // The toolbar card clips its children (overflow:hidden for the glass rim), so the popup lives on <body>
    // and is placed with position:fixed — exactly what the Genres popup does.
    document.body.append(popup);
  } else {
    wrap = document.createElement("div");
    wrap.className = "rl-token-field";
    pillsHost = document.createElement("div");
    pillsHost.className = "rl-token-pills";
    input = document.createElement("input");
    input.type = "text";
    input.className = "rl-token-input";
    input.placeholder = placeholder || "Search artist, album, genre…";
    input.value = initialSearch;
    popup = document.createElement("div");
    popup.className = "suggest-popup";   // reuse the main filter-bar popup styles
    wrap.append(pillsHost, input, popup);
    wrap.style.position = "relative";
    anchorEl = wrap;
  }

  // Row bookkeeping, aria, open / close, sequencing, keys and placement: the shared popup mechanics.
  // Ribbon mode is placed under the search box / ribbon (fixed); inline mode hangs under its own field.
  const sp = GM.suggestPopup.create({
    input, popup,
    place: (el) => {
      if (ribbonMode) { GM.suggestPopup.placeFixed(el, anchorEl, toolbar.ribbon); return; }
      el.style.position = "absolute";
      el.style.left = "0";
      el.style.right = "0";
      el.style.top = "calc(100% + 4px)";
    },
  });
  let debounceTimer = null;
  const isCoarse = () => window.matchMedia("(pointer: coarse)").matches;
  const isPhone = () => window.matchMedia("(max-width: 700px)").matches;

  function notify(immediate) {
    if (!onChange) return;
    onChange({ search: input.value.trim(), pills: pills.map((p) => ({ ...p })) }, immediate);
  }

  function syncClearX() {
    if (clearX) clearX.classList.toggle("show", input.value.length > 0);
  }

  // A condition pill takes more than one value when it is an "is" / "contains" on a text or tag field.
  function isMulti(cond) {
    if (cond.op !== "is" && cond.op !== "contains") return false;
    const f = GM.criteria.field(cond.field);
    return f ? (f.type === "text" || f.type === "tags") : !!FIELD_TYPE[cond.field];
  }
  // The popup section a field's values come from (fields with a suggestion list), or null.
  const scopedType = (field) => { const t = FIELD_TYPE[field]; return t && sections.some((s) => s[1] === t) ? t : null; };

  function renderPills() {
    if (ribbonMode) {
      toolbar.renderPills(pills, { addable: isMulti, editingIndex, scopedIndex: suggestScope ? suggestScope.index : -1 });
      positionPopup(); // the ribbon appearing/disappearing moves the popup's anchor
      return;
    }
    pillsHost.innerHTML = "";
    pills.forEach((p, i) => {
      const pill = document.createElement("span");
      pill.className = `filter-pill filter-pill--${p.type}`;
      pill.innerHTML =
        `<span class="filter-pill-type">${PILL_LABEL[p.type]}</span>` +
        `<span class="filter-pill-value">${escapeHtml(p.value)}</span>` +
        `<button type="button" class="filter-pill-x" data-i="${i}" aria-label="Remove">×</button>`;
      pillsHost.appendChild(pill);
    });
  }

  const skipConds = (skipIndex) => pills.filter((p, j) => p.type === "field" && j !== skipIndex).map((p) => p.cond);
  const condParams = (params, skipIndex = -1) => { skipConds(skipIndex).forEach((c) => params.append("cond", JSON.stringify(c))); return params; };

  // ---- conditions (toolbar mode) ----
  function addCondition(cond) {
    if (pills.some((p) => sameCond(p.cond, cond))) return;
    pills.push({ type: "field", cond });
    input.value = "";
    syncClearX();
    renderPills();
    toolbar.ribbonScroll.scrollLeft = toolbar.ribbonScroll.scrollWidth;
    closePopup();
    notify(true);
  }

  // One more value for an existing pill (a case-insensitive duplicate is ignored). Returns true if the pill changed.
  function appendToPill(i, value) {
    const p = pills[i];
    value = normText(value);
    if (!p || !value || p.cond.values.some((v) => String(v).toLowerCase() === value.toLowerCase())) return false;
    pills[i] = { type: "field", cond: { ...p.cond, values: [...p.cond.values, value] } };
    const dup = pills.findIndex((q, j) => j !== i && sameCond(q.cond, pills[i].cond));
    if (dup >= 0) { pills.splice(i, 1); suggestScope = null; }   // the widened pill now equals another one: keep a single copy
    input.value = "";
    syncClearX();
    renderPills();
    notify(true);
    return true;
  }

  // The editor's value list (Artist, Album, Genre, Country, Area, Label): values among the rows the OTHER pills leave.
  function valuesFor(fieldKey, skipIndex = -1) {
    if (trackScope) return (q) => api.post("/api/criteria/values", { field: fieldKey, q, limit: 40, scope: "tracks", criteria: { conditions: skipConds(skipIndex) } });
    if (scope === "artists") {
      return (q) => api.get("/api/artists/values?" + condParams(new URLSearchParams({ field: fieldKey, q, limit: "40" }), skipIndex));
    }
    return (q) => api.post("/api/criteria/values", { field: fieldKey, q, limit: 40, scope: "albums", conds: skipConds(skipIndex) });
  }

  function startCondition(fieldKey) {
    closePopup();
    GM.conditionEditor.close();
    GM.conditionEditor.open({
      field: fieldKey,
      anchor: toolbar ? toolbar.ribbon : anchorEl,
      applyLabel: "Add filter",
      values: valuesFor(fieldKey),
      onApply: addCondition,
      onCancel: () => {},
    });
  }

  function editCondition(i, { addMode = false } = {}) {
    const p = pills[i];
    if (!p || p.type !== "field") return;
    GM.conditionEditor.close();
    editingIndex = i;
    renderPills();
    GM.conditionEditor.open({
      field: p.cond.field,
      condition: p.cond,
      addMode,
      values: valuesFor(p.cond.field, i),
      anchor: toolbar.ribbonScroll.querySelector(`.filter-pill[data-i="${i}"]`),
      onRemove: () => { editingIndex = -1; pills.splice(i, 1); renderPills(); notify(true); },
      onApply: (cond) => {
        editingIndex = -1;
        if (pills.some((q, j) => j !== i && sameCond(q.cond, cond))) pills.splice(i, 1);   // now a duplicate: merge
        else pills[i] = { type: "field", cond };
        renderPills();
        notify(true);
      },
      onCancel: () => { editingIndex = -1; renderPills(); },
    });
  }

  // The pill's "+": fields with a suggestion list take their next value from the popup (scoped to that pill); any other
  // text or tag field has no list there, so the condition editor opens ready for one more value.
  function startAddValue(i) {
    const p = pills[i];
    if (!p) return;
    const type = scopedType(p.cond.field);
    if (!type) { editCondition(i, { addMode: true }); return; }
    GM.conditionEditor.close();
    const hadText = !!input.value.trim();
    input.value = "";
    syncClearX();
    if (hadText) notify(true);
    suggestScope = { index: i, type };
    renderPills();
    if (document.activeElement === input) search(); else input.focus();   // focus opens the popup
  }

  function removePill(i) {
    if (ribbonMode) { GM.conditionEditor.close(); suggestScope = null; editingIndex = -1; }   // an open editor refers to pill positions
    pills.splice(i, 1);
    renderPills();
    notify(true);
  }

  // The "Filters" row of the popup: every field a pill can be made for on this tab. Collapsed it is a header with the
  // number of fields; typing shows up to three whose label contains the text; the header expands the whole list.
  function filterFields() {
    if (!ribbonMode || !GM.criteria.catalogue()) return [];
    return (trackScope ? GM.criteria.catalogue().fields.map((f) => f.key) : FILTER_FIELDS[scope] || []).map((k) => GM.criteria.field(k)).filter((f) => f && f.enabled);
  }

  function filterFieldRow(f, q) {
    const idx = sp.add({ kind: "field", field: f.key });
    return `<div class="suggest-item" role="option" id="ff-sg-${idx}" data-idx="${idx}">
      <span class="suggest-name">${highlightMatch(f.label, q)}</span>
      <span class="suggest-sub">${escapeHtml(f.group)}</span>
    </div>`;
  }

  function filtersSection(q) {
    const fields = filterFields();
    if (!fields.length) return "";
    const ql = GM.fold(q || "");
    let hits = [];
    if (ql) {
      hits = fields.filter((f) => GM.fold(f.label).includes(ql) || f.key.includes(ql));
      if (!hits.length) return "";
      hits.sort((a, b) => (GM.fold(b.label).startsWith(ql) - GM.fold(a.label).startsWith(ql)) || a.label.localeCompare(b.label));
    }
    const shown = hits.slice(0, 3);
    const total = ql ? (hits.length > shown.length ? `${shown.length} of ${hits.length}` : `${hits.length}`) : `${fields.length}`;
    const idx = sp.add({ kind: "category", type: "filters" });
    return `<div class="suggest-section" role="group" aria-label="Filters">
      <button type="button" class="suggest-title suggest-title--field" id="ff-sg-${idx}" data-idx="${idx}" data-expand="filters" title="Add a filter on any field">Filters<span class="suggest-total">${total}</span></button>
      ${shown.map((f) => filterFieldRow(f, q)).join("")}
    </div>`;
  }

  function renderExpandedFilters() {
    const fields = filterFields();
    sp.reset();
    const backIdx = sp.add({ kind: "back" });
    let html = `<div class="suggest-expanded-head">
      <button type="button" class="suggest-back" id="ff-sg-${backIdx}" data-idx="${backIdx}" data-back title="Back">← Filters</button>
      <span class="suggest-total">${fields.length}</span>
    </div>`;
    const groups = (GM.criteria.catalogue() || {}).groups || [];
    for (const g of groups) {
      const inGroup = fields.filter((f) => f.group === g);
      if (!inGroup.length) continue;
      html += `<div class="suggest-group" role="presentation">${escapeHtml(g)}</div>`;
      for (const f of inGroup) {
        const idx = sp.add({ kind: "field", field: f.key });
        html += `<div class="suggest-item" role="option" id="ff-sg-${idx}" data-idx="${idx}">
          <span class="suggest-name">${escapeHtml(f.label)}</span>
          <span class="suggest-sub">${escapeHtml(TYPE_HINT[f.type] || "")}</span>
        </div>`;
      }
    }
    showPopup(html);
  }

  // ---- values ----
  // Picking a value makes a pill. `merge` (Shift) adds it to the first plain "is" pill of that field when there is one.
  function addPill(type, value, { merge = false } = {}) {
    value = (value || "").trim();
    if (!value) return;
    if (ribbonMode) {
      const cond = condFor(type, value);
      if (!cond) return;
      if (merge) {
        const i = pills.findIndex((p) => p.cond.field === cond.field && p.cond.op === "is" && !p.cond.negate);
        if (i >= 0) { appendToPill(i, value); return; }
      }
      addCondition(cond);
      return;
    }
    if (pills.some((p) => p.type === type && p.value && p.value.toLowerCase() === value.toLowerCase())) return;
    pills.push({ type, value });
    // The typed text was only a way to FIND the value; the pill replaces it (same rule as the Genres tab).
    input.value = "";
    syncClearX();
    renderPills();
    closePopup();
    notify(true);
  }

  function clearAll() {
    if (ribbonMode) { GM.conditionEditor.close(); suggestScope = null; editingIndex = -1; }
    input.value = "";
    pills.length = 0;
    syncClearX();
    renderPills();
    notify(true);
  }

  function closePopup() {
    const wasScoped = !!suggestScope;
    suggestScope = null;
    if (wasScoped) renderPills();
    sp.close();
  }

  // Leaves "Add to ..." for the normal popup.
  function backToTypeahead() {
    if (suggestScope) { suggestScope = null; renderPills(); }
    search();
  }

  async function search() {
    const mySeq = sp.nextSeq();
    const q = input.value.trim();
    const scoped = suggestScope && pills[suggestScope.index] ? suggestScope : null;
    if (suggestScope && !scoped) suggestScope = null;
    const pill = scoped ? pills[scoped.index] : null;
    let params;
    if (ribbonMode) {
      // The typed text is `q`; the conditions are the committed pills. Scoped to a pill, the pool is narrowed by every
      // OTHER pill, since a value added to this one widens it.
      params = new URLSearchParams({ q, limit: pill ? String(12 + pill.cond.values.length) : "5", ...(pill ? { browse: "true" } : {}), ...(scope === "artists" ? {} : { scope }) });
      condParams(params, scoped ? scoped.index : -1);
      if (!GM.criteria.catalogue()) await GM.criteria.load().catch(() => null);   // the Filters section is built from it
    } else {
      params = new URLSearchParams({ q, limit: "8", ...(scope === "artists" ? {} : { scope }) });
      valuePills().forEach((p) => params.append(p.type, p.value));
    }
    let data;
    try {
      data = trackScope
        ? await api.post("/api/criteria/suggest", { criteria: { conditions: skipConds(scoped ? scoped.index : -1) }, q, limit: pill ? Math.min(40, 12 + pill.cond.values.length) : 5, browse: !!pill })
        : await api.get((scope === "artists" ? "/api/artists/suggest?" : "/api/suggest?") + params);
    } catch (_) { return; }
    if (mySeq !== sp.seq) return;
    if (pill && suggestScope === scoped) renderScoped(data, q, scoped, pill);
    else renderSuggest(data, q);
  }

  async function expandCategory(type) {
    if (type === "filters") { sp.nextSeq(); renderExpandedFilters(); return; }   // built from the catalogue; no request
    const mySeq = sp.nextSeq();
    const params = new URLSearchParams({ category: type, ...(scope === "artists" ? {} : { scope }) });
    if (ribbonMode) condParams(params);
    else valuePills().forEach((p) => params.append(p.type, p.value));
    let data;
    try {
      data = trackScope
        ? await api.post("/api/criteria/suggest/category", { criteria: { conditions: skipConds(-1) }, category: type })
        : await api.get((scope === "artists" ? "/api/artists/suggest/category?" : "/api/suggest/category?") + params);
    } catch (_) { return; }
    if (mySeq !== sp.seq) return;
    renderExpanded(type, data);
  }

  const positionPopup = () => sp.reposition();
  const highlightMatch = GM.suggestPopup.highlight;

  function itemHTML(idx, it, q) {
    const count = (it.count === undefined) ? "" : `<span class="suggest-count">${it.count}</span>`;
    return `<div class="suggest-item" role="option" id="ff-sg-${idx}" data-idx="${idx}">
      <span class="suggest-name">${highlightMatch(it.name, q)}</span>
      ${it.sub ? `<span class="suggest-sub">${escapeHtml(it.sub)}</span>` : ""}
      ${count}
    </div>`;
  }

  const showPopup = (html) => sp.show(html);

  function renderSuggest(data, q) {
    sp.reset();
    let html = "";
    // Same discovery action as the Genres tab: only when the backend offers a pick (empty search, no pills).
    if (!q && pills.length === 0 && data.random_pick) {
      sp.add({ type: "random", name: "Generate Random Filter", randomPick: data.random_pick });
      html += `<div class="suggest-item suggest-item--random" role="option" id="ff-sg-0" data-idx="0"><span class="suggest-name">${GM.ui.icon('shuffle', 14)}<span>Generate random filter</span></span></div>`;
    }
    html += filtersSection(q);   // first, like the Library's popup
    for (const [key, type, label] of sections) {
      const sec = data[key];
      if (!sec || !sec.items.length) continue;
      const shown = sec.items.length === sec.total ? `${sec.total}` : `${sec.items.length} of ${sec.total}`;
      html += `<div class="suggest-section" role="group" aria-label="${label}">
        <button type="button" class="suggest-title suggest-title--${type}" id="ff-sg-${sp.add({ kind: "category", type })}" data-idx="${sp.flat.length - 1}" data-expand="${type}" title="Show all ${label.toLowerCase()} in the current filter">${label}<span class="suggest-total">${shown}</span></button>`;
      for (const it of sec.items) {
        const idx = sp.add({ type, name: it.name });
        html += itemHTML(idx, it, q);
      }
      html += `</div>`;
    }
    if (!sp.flat.length) html = `<div class="suggest-empty">${q ? "No matches within the current filters." : "Nothing more to add."}</div>`;
    showPopup(html);
  }

  function renderExpanded(type, data) {
    sp.reset();
    const label = sections.find((s) => s[1] === type)[2];
    // The Back button is a keyboard stop too (Enter returns to the typeahead view).
    const backIdx = sp.add({ kind: "back" });
    let html = `<div class="suggest-expanded-head">
      <button type="button" class="suggest-back" id="ff-sg-${backIdx}" data-idx="${backIdx}" data-back title="Back">← ${label}</button>
      <span class="suggest-total">${data.total}</span>
    </div>`;
    for (const it of data.items) {
      const idx = sp.add({ type, name: it.name });
      html += itemHTML(idx, it, "");
    }
    if (!data.items.length) html += `<div class="suggest-empty">Nothing available.</div>`;
    showPopup(html);
  }

  // The popup while adding values to a pill: only that field's values, minus the ones the pill already holds.
  function renderScoped(data, q, sc, pill) {
    sp.reset();
    const have = new Set(pill.cond.values.map((v) => String(v).toLowerCase()));
    const sec = data[sections.find((s) => s[1] === sc.type)[0]] || { items: [] };
    const items = sec.items.filter((it) => !have.has(it.name.toLowerCase())).slice(0, 12);
    const d = GM.criteria.describe(pill.cond);
    const title = `Add to ${(d.negate ? "not " : "") + d.label}: ${d.text}`;
    const backIdx = sp.add({ kind: "back" });   // Enter leaves the scope and returns to the normal popup
    let html = `<div class="suggest-expanded-head">
      <button type="button" class="suggest-back" id="ff-sg-${backIdx}" data-idx="${backIdx}" data-back title="Back">← ${escapeHtml(title)}</button>
    </div>`;
    for (const it of items) {
      const idx = sp.add({ type: sc.type, name: it.name });
      html += itemHTML(idx, it, q);
    }
    if (!items.length) html += `<div class="suggest-empty">${q ? "No matches within the other filters." : "Nothing more to add."}</div>`;
    showPopup(html);
  }

  function pick(entry, e) {
    if (!entry) return;
    // Headers and the Back button are keyboard stops, not values: Enter drills in / out instead of adding a pill.
    if (entry.kind === "category") { expandCategory(entry.type); return; }
    if (entry.kind === "back") { backToTypeahead(); return; }
    if (entry.kind === "field") {
      // The typed text only found the field, so it goes; the condition editor takes over.
      const hadText = !!input.value.trim();
      input.value = "";
      syncClearX();
      if (hadText) notify(true);
      startCondition(entry.field);
      return;
    }
    // Scoped ("Add to ..."): the value joins that pill and the popup stays open for the next one.
    if (suggestScope && entry.type && entry.type !== "random") {
      appendToPill(suggestScope.index, entry.name);
      if (isCoarse()) { input.blur(); closePopup(); }
      else if (suggestScope) search();
      return;
    }
    if (entry.type === "random") {
      if (!entry.randomPick) return;
      addPill(entry.randomPick.type, entry.randomPick.name);
    } else {
      addPill(entry.type, entry.name, { merge: !!(e && e.shiftKey) });
    }
    if (isCoarse()) { input.blur(); closePopup(); } // phone: drop the keyboard so the filtered list is visible
  }

  input.addEventListener("input", () => {
    syncClearX();
    search();
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => notify(false), 280);
  });
  input.addEventListener("focus", search);
  // The pill's "+" focuses the box right after the click, so a blur that finds the box focused again is not a close.
  input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== input) closePopup(); }, 150));
  // Clicks in the popup and the keys in the field: the shared handlers, with this field's actions.
  sp.bind({
    open: search,
    pick,
    back: backToTypeahead,
    expand: expandCategory,
    enterIdle: closePopup,                          // the text filter is already applied live
    close: closePopup,
    key: (e) => {
      if (e.key === "Backspace" && !input.value && pills.length && !suggestScope) {   // token-input convention
        removePill(pills.length - 1);
      }
    },
  });

  const onPillClick = (e) => {
    if (ribbonMode) {
      const add = e.target.closest(".filter-pill-add");
      if (add) { startAddValue(Number(add.dataset.i)); return; }
      const body = e.target.closest("button.filter-pill-body");
      if (body) { editCondition(Number(body.dataset.i)); return; }
    }
    const x = e.target.closest(".filter-pill-x");
    if (!x) return;
    removePill(Number(x.dataset.i));
  };
  (ribbonMode ? toolbar.ribbonScroll : pillsHost).addEventListener("click", onPillClick);

  if (ribbonMode) {
    clearX.addEventListener("click", () => {
      input.value = "";
      syncClearX();
      notify(true);
      input.focus();
    });
    toolbar.clearAllBtn.addEventListener("click", clearAll);
  }

  // Window listeners exist only in ribbon mode (the popup is on <body>); destroy() must remove them.
  const reposition = () => positionPopup();
  if (ribbonMode) {
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", reposition);
      window.visualViewport.addEventListener("scroll", reposition);
    }
  }

  syncClearX();
  renderPills();
  // Condition pills are labelled from the catalogue: fetch it once, then redraw (restored pills first show the field key).
  if (ribbonMode && !GM.criteria.catalogue()) GM.criteria.load().then(renderPills).catch(() => {});
  return {
    el: wrap,
    getPills: () => pills.map((p) => ({ ...p })),
    // Adds every pill to a URLSearchParams: toolbar mode sends one JSON `cond` per pill; inline mode artist/album/genre.
    appendParams: (params) => pills.forEach((p) => (p.type === "field" ? params.append("cond", JSON.stringify(p.cond)) : params.append(p.type, p.value))),
    getConditions: () => pills.filter((p) => p.type === "field").map((p) => p.cond),
    getSearch: () => input.value.trim(),
    // Replace search text and pills in one step (used when another screen sends the user here with a filter).
    setState({ search = "", pills: next = [] } = {}) {
      if (ribbonMode) { GM.conditionEditor.close(); suggestScope = null; editingIndex = -1; }
      input.value = search;
      pills.length = 0;
      (ribbonMode ? normalize(next) : next).forEach((p) => pills.push({ ...p }));
      syncClearX();
      renderPills();
      notify(true);
    },
    clearAll,
    destroy() {
      clearTimeout(debounceTimer);
      sp.seq++;
      if (ribbonMode) {
        GM.conditionEditor.close();
        window.removeEventListener("resize", reposition);
        window.removeEventListener("scroll", reposition);
        if (window.visualViewport) {
          window.visualViewport.removeEventListener("resize", reposition);
          window.visualViewport.removeEventListener("scroll", reposition);
        }
        popup.remove();
      }
    },
  };
}
