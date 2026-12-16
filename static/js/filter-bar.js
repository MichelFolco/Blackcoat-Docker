// ---------------- Filter bar ----------------
// One search box. Typing filters the list by text AND opens a popup with matching
// artists, albums and genres. Picking one adds a pill to the ribbon below the box.
// Pills are ANDed together. The popup only offers values that still match every
// current pill, so a suggestion can never lead to an empty list.
//
// A pill is a criteria condition {field, op, values, negate} (see library-criteria.js). The fourth suggest section,
// "Filters", lists every field a pill can be made for; choosing one opens the condition editor
// (shared/condition-editor.js) on a draft pill, which joins the filter only when a valid value is applied.
// Clicking a pill edits it; its x removes it.
//
// Multi-value: an "is" / "contains" pill on a text or tag field holds any number of values (any one matches; excluded:
// none of them). The pill's "+" opens the suggestion popup scoped to that field ("Add to ..."); on a field with no
// suggestion list it opens the condition editor ready for one more value. Shift+Enter (or Shift+click) on a
// suggestion adds it to the existing plain "is" pill of that field instead of making a new pill.

// Countries and Areas come from the artist origin data (MusicBrainz, or set by hand in the Artists tab).
const SUGGEST_SECTIONS = [['genres', 'genre', 'Genres'], ['artists', 'artist', 'Artists'], ['albums', 'album', 'Albums'], ['countries', 'country', 'Countries'], ['areas', 'area', 'Areas']];

const isCoarsePointer = () => window.matchMedia('(pointer: coarse)').matches;
const isPhone = () => window.matchMedia('(max-width: 700px)').matches;

// ---- filter state helpers (used by table.js, genre-panel.js, init.js) ----
function hasActiveFilter(){ return !!filters.search || filters.pills.length > 0; }
function pillValues(type){ return GM.libCriteria.pillValues(type); }

// Bug 4: the typed text is only a way to FIND a value; once a value is
// committed (as a pill or as a genre-chip filter) it must not linger as a
// hidden AND-ed filter. One shared helper so every caller clears the same
// three pieces of state and they can't drift apart.
function clearSearchText(){
  filters.search = '';
  searchInput.value = '';
  clearSearch.classList.remove('show');
}

const sameCondition = (a, b) => !a.opaque && !b.opaque && a.field === b.field && a.op === b.op && !!a.negate === !!b.negate
  && a.values.length === b.values.length && a.values.every((v, i) => String(v).toLowerCase() === String(b.values[i]).toLowerCase());

// Adds a finished condition as a pill (an exact duplicate is ignored) and filters at once.
function addCondition(cond){
  if(filters.pills.some(p => sameCondition(p, cond))) return;
  filters.pills.push(cond);
  onFiltersChanged(true);
  pillRibbonScroll.scrollLeft = pillRibbonScroll.scrollWidth; // show the newest pill
}

// Appends one value to an existing pill (a case-insensitive duplicate is ignored). Returns true if the pill changed.
function appendToPill(i, value){
  const p = filters.pills[i];
  value = String(value == null ? '' : value).trim();
  if(!p || !value || p.values.some(v => String(v).toLowerCase() === value.toLowerCase())) return false;
  filters.pills[i] = { ...p, values: [...p.values, value] };
  const dup = filters.pills.findIndex((q, j) => j !== i && sameCondition(q, filters.pills[i]));
  if(dup >= 0) filters.pills.splice(i, 1);   // the widened pill now equals another one: keep a single copy
  onFiltersChanged(true);
  return true;
}

// Older callers (suggestions, genre chips, Genre Browser) add a plain "is" pill of a Library kind.
// `merge` (Shift+Enter in the popup) adds the value to the first plain "is" pill on that field when there is one.
function addPill(type, value, { merge = false } = {}){
  const pill = GM.libCriteria.legacyPill(type, value);
  if(!pill) return;
  if(merge){
    const i = filters.pills.findIndex(p => p.field === pill.field && p.op === 'is' && !p.negate);
    if(i >= 0){ appendToPill(i, pill.values[0]); return; }
  }
  addCondition(pill);
}

// Public entry point for other views (Albums card click): replace every filter with a single album pill.
// The album name alone is what the pill matches on, exactly as if it had been picked from the suggest popup.
window.GM = window.GM || {};
window.GM.filters = {
  showArtist(artist){
    artist = (artist || '').trim();
    if(!artist) return;
    if(GM.libEdit.active()){ addPill('artist', artist); return; }   // editing a playlist: one more rule, never a replaced filter
    clearSearchText();
    GM.conditionEditor.close();
    filters.pills = [GM.libCriteria.legacyPill('artist', artist)];
    onFiltersChanged(true);
    pillRibbonScroll.scrollLeft = 0;
  },
  // Albums tab with exactly one genre pill. If Albums is already showing, its filter is swapped in place
  // (a hash change would be a no-op); otherwise the saved Albums view state is seeded before the view mounts.
  showGenreInAlbums(genre){
    genre = (genre || '').trim();
    if(!genre) return;
    const pills = [{ type: 'genre', value: genre }];
    if(GM.router.getCurrentView() === 'albums' && GM.albums && GM.albums.setFilter){
      GM.albums.setFilter({ search: '', pills });
      return;
    }
    GM.viewState.set('albums', { search: '', pills });
    location.hash = '#albums';
  },
  showAlbum(album){
    album = (album || '').trim();
    if(!album) return;
    if(GM.libEdit.active()){ addPill('album', album); return; }
    clearSearchText();
    GM.conditionEditor.close();
    filters.pills = [GM.libCriteria.legacyPill('album', album)];
    onFiltersChanged(true);
    pillRibbonScroll.scrollLeft = 0;
  },
};

function removePill(i){
  GM.conditionEditor.close();   // an open editor refers to pill positions
  suggestScope = null;          // so does a scoped "Add to" popup
  filters.pills.splice(i, 1);
  onFiltersChanged(true);
}

// Clearing filters also clears what's persisted (search and pills), otherwise reloading brings the pills straight back.
// Only those two are written: the rest of the Library's saved view (sort, page size, "Show genre tags", group by album)
// is the user's setting and a clear must not touch it. (It used to reset the whole schema, which un-did the genre-tags
// switch every time the filters were cleared.)
function clearAllFilters(){
  GM.conditionEditor.close();
  suggestScope = null;
  clearSearchText();
  filters.pills = [];
  onFiltersChanged(true);   // persists the now-empty search and pills
}

// Called whenever search text or pills change. `immediate` skips the typing debounce.
function onFiltersChanged(immediate){
  currentPage = 1;
  persistGenresState();
  refreshFilterUI();
  if(immediate){
    debouncedRender.cancel();
    render();
  } else {
    debouncedRender();
  }
  if(sp.open) scheduleSuggest();
}

function refreshFilterUI(){
  renderPills();
  positionSuggest(); // the ribbon appearing/disappearing moves the popup's anchor
  updateSaveEditAsRuleVisibility();
  updateSaveSmartPlaylist();
  GM.libEdit.refresh();
}

// "Save as playlist" (ribbon) and its twin in the view menu exist only while there is something to save: a playlist
// with no rules is refused by the server, so the button simply isn't offered.
const saveSmartBtn = document.getElementById('saveSmartPlaylistBtn');
const saveSmartMenuBtn = document.getElementById('saveSmartPlaylistMenuBtn');
function updateSaveSmartPlaylist(){
  const can = !!(window.GM && GM.libCriteria && GM.libCriteria.canSave());
  saveSmartBtn.hidden = !can || GM.libEdit.active();   // while editing, the banner's "Save as new" does this job
  saveSmartMenuBtn.disabled = !can;
}
saveSmartBtn.addEventListener('click', () => GM.libCriteria.openSave());

let draftField = null;     // catalogue key of the pill being added (not yet in filters.pills), or null
let editingIndex = -1;     // index of the pill the editor is open on, or -1

// Only text and tag fields with "is" / "contains" take more than one value.
const SCOPED_TYPE = { albumartist: 'artist', album: 'album', genre: 'genre', country: 'country', area: 'area' };   // fields with a suggestion list
function isMultiPill(p){
  if(p.op !== 'is' && p.op !== 'contains') return false;
  const f = GM.criteria.field(p.field);
  return f ? (f.type === 'text' || f.type === 'tags') : !!SCOPED_TYPE[p.field];
}

function renderPills(){
  pillClearAll.hidden = filters.pills.length === 0; // the ribbon itself stays: it carries the result counter
  pillExpand.hidden = filters.pills.length === 0;   // phone: nothing to open up when there are no filters
  if(filters.pills.length === 0 && pillRibbon.classList.contains('is-expanded')) setPillsExpanded(false);
  let html = filters.pills.map((p, i) => {
    if(p.opaque){   // a rule the builder cannot edit (from a playlist made elsewhere): removable, never editable
      const key = Object.keys(p.rule || {})[0] || 'rule', raw = JSON.stringify(p.rule || {});
      return `
    <span class="filter-pill filter-pill--field filter-pill--opaque is-preview-off" data-i="${i}" title="${escapeHtml('Kept as written: ' + (raw.length > 400 ? raw.slice(0, 400) + '…' : raw) + '. ' + GM.criteria.PREVIEW_OFF)}">
      <span class="filter-pill-body"><span class="filter-pill-mark" aria-hidden="true">${GM.ui.icons.smart}</span><span class="filter-pill-type">Custom rule</span><span class="filter-pill-value">${escapeHtml(key)}</span><span class="sr-only">. Not previewed here.</span></span>
      <button type="button" class="filter-pill-x" data-i="${i}" aria-label="Remove custom rule ${escapeHtml(key)}">×</button>
    </span>`;
    }
    const d = GM.criteria.describe(p), type = (d.negate ? 'not ' : '') + d.label;
    const off = d.local === false;   // Navidrome evaluates it; the Library list cannot, so it ignores it (dashed pill)
    const mark = off ? `<span class="filter-pill-mark" aria-hidden="true">${GM.ui.icons.smart}</span>` : '';
    const offNote = off ? `. ${GM.criteria.PREVIEW_OFF}` : '';
    const add = isMultiPill(p)
      ? `<button type="button" class="filter-pill-add" data-i="${i}" aria-label="Add another value to ${escapeHtml(type)} filter ${escapeHtml(d.text)}" title="Add another value">+</button>`
      : '';
    return `
    <span class="filter-pill filter-pill--${d.kind}${i === editingIndex ? ' is-editing' : ''}${i === (suggestScope && suggestScope.index) ? ' is-scoped' : ''}${off ? ' is-preview-off' : ''}" data-i="${i}">
      <button type="button" class="filter-pill-body" data-i="${i}" aria-haspopup="dialog" title="Edit: ${escapeHtml(type)} ${escapeHtml(d.text)}${escapeHtml(offNote)}">
        ${mark}<span class="filter-pill-type">${escapeHtml(type)}</span>
        <span class="filter-pill-value">${escapeHtml(d.text)}</span>${off ? '<span class="sr-only">. Not previewed here.</span>' : ''}
      </button>${add}
      <button type="button" class="filter-pill-x" data-i="${i}" aria-label="Remove filter ${escapeHtml(type)} ${escapeHtml(d.text)}">×</button>
    </span>`;
  }).join('');
  if(draftField){
    const f = GM.criteria.field(draftField), label = f ? f.label : draftField;
    html += `
    <span class="filter-pill filter-pill--${GM.criteria.kind(draftField)} is-editing is-draft" data-draft>
      <span class="filter-pill-body" aria-hidden="true"><span class="filter-pill-type">${escapeHtml(label)}</span><span class="filter-pill-value">…</span></span>
      <button type="button" class="filter-pill-x" data-draft aria-label="Discard new ${escapeHtml(label)} filter">×</button>
    </span>`;
  }
  pillRibbonScroll.innerHTML = html;
}

// Esc returns focus to where the person was; any other way out leaves focus alone.
function focusPillBody(i){
  const el = pillRibbonScroll.querySelector(`.filter-pill-body[data-i="${i}"]`);
  if(el) el.focus();
}

// The editor's value list (Artist, Genre, Album, Label): values among the tracks the OTHER filters leave. `skip` is the
// pill being edited, whose own values must not narrow its own list.
function valuesFor(fieldKey, skip){
  return q => apiPost('/api/criteria/values', {
    field: fieldKey, q, limit: 40, scope: 'tracks',
    criteria: GM.libCriteria.criteria({ search: false, skip }),
  });
}

function startDraft(fieldKey){
  GM.conditionEditor.close();           // discards another open draft or edit first
  draftField = fieldKey;
  editingIndex = -1;
  renderPills();
  pillRibbonScroll.scrollLeft = pillRibbonScroll.scrollWidth;
  GM.conditionEditor.open({
    field: fieldKey,
    anchor: pillRibbonScroll.querySelector('[data-draft]'),
    applyLabel: 'Add filter',
    values: valuesFor(fieldKey, -1),
    onApply: cond => { draftField = null; addCondition(cond); },
    onCancel: info => { draftField = null; renderPills(); if(info && info.escape) searchInput.focus(); },
  });
}

function editPill(i, { addMode = false } = {}){
  const p = filters.pills[i];
  if(!p) return;
  GM.conditionEditor.close();
  editingIndex = i;
  renderPills();
  GM.conditionEditor.open({
    field: p.field,
    condition: p,
    addMode,
    values: valuesFor(p.field, i),
    anchor: pillRibbonScroll.querySelector(`.filter-pill[data-i="${i}"]`),
    onRemove: () => { editingIndex = -1; filters.pills.splice(i, 1); onFiltersChanged(true); },
    onApply: cond => {
      editingIndex = -1;
      if(filters.pills.some((q, j) => j !== i && sameCondition(q, cond))) filters.pills.splice(i, 1);   // now a duplicate: merge
      else filters.pills[i] = cond;
      onFiltersChanged(true);
    },
    onCancel: info => { editingIndex = -1; renderPills(); if(info && info.escape) focusPillBody(i); },
  });
}

pillRibbonScroll.addEventListener('click', e => {
  const add = e.target.closest('.filter-pill-add');
  if(add){ startAddValue(Number(add.dataset.i)); return; }
  const x = e.target.closest('.filter-pill-x');
  if(x){
    if(x.hasAttribute('data-draft')) GM.conditionEditor.close();   // cancel discards the draft
    else removePill(Number(x.dataset.i));
    return;
  }
  const body = e.target.closest('button.filter-pill-body');
  if(body) editPill(Number(body.dataset.i));
});
pillClearAll.addEventListener('click', clearAllFilters);

// Phone: the ribbon is one scrolling line; ▾ opens it up so every condition is visible at once (wrapped), ▴ folds it back.
const pillExpand = document.getElementById('pillExpand');
function setPillsExpanded(on){
  pillRibbon.classList.toggle('is-expanded', on);
  pillExpand.setAttribute('aria-expanded', on ? 'true' : 'false');
  pillExpand.textContent = on ? '▴' : '▾';
  const label = on ? 'Show filters on one line' : 'Show all filters';
  pillExpand.title = label; pillExpand.setAttribute('aria-label', label);
  if(!on) pillRibbonScroll.scrollLeft = pillRibbonScroll.scrollWidth;
  window.dispatchEvent(new Event('resize'));   // the sticky toolbar changed height
}
pillExpand.addEventListener('click', () => setPillsExpanded(!pillRibbon.classList.contains('is-expanded')));

// Genre chips in the list and the Genre Browser "Apply" both add a genre pill.
// Bug 4 fix: clear the typed search text first — otherwise "corridos" typed
// to find the genre stayed live as search=corridos AND genre=Corridos,
// returning a tiny intersection instead of the genre's full track list.
function applyGenreFilter(name){
  clearSearchText();
  addPill('genre', name);
}

// ---- data that feeds the Add genre popup ----
// The "Remove" field doesn't need a library-wide fetch — it only ever offers
// genres already present on the selected tracks (see genre-edit.js).
// The library's genre names (the Add popup's source) change only when the library does: a reload, a commit or a
// settings change. Until one of those marks them stale, render() reuses the list instead of asking the server.
let genreNamesStale = true;
function invalidateGenreNames(){ genreNamesStale = true; }
document.addEventListener('gm:library-refreshed', invalidateGenreNames);

async function populateFilterOptions(force = false){
  if(force || genreNamesStale){
    try{
      const allGenres = await apiGet('/api/genres');
      libraryGenreNames = allGenres.map(g => g.name);
      genreNamesStale = false;
    } catch(err){
      // Settings likely aren't configured yet — render() already shows the error state. Stays stale: retried next time.
      libraryGenreNames = [];
    }
  }

  refreshFilterUI();
}

// ---------------- Search box ----------------
searchInput.addEventListener('input', e => {
  filters.search = e.target.value;
  clearSearch.classList.toggle('show', e.target.value.length > 0);
  openSuggest();
  onFiltersChanged(false);
});

clearSearch.addEventListener('click', () => {
  clearSearchText();
  onFiltersChanged(true);
  searchInput.focus();
});


// ---------------- Suggestion popup ----------------
let suggestScope = null; // {index, type}: the popup is adding values to pill `index` (a Library kind), or null
// Row bookkeeping, aria, open / close, sequencing, keys and placement are the shared popup mechanics (shared/suggest-popup.js).
const sp = GM.suggestPopup.create({ input: searchInput, popup: suggestPopup, place: p => GM.suggestPopup.placeFixed(p, searchBox, pillRibbon) });

// The pill's "+": Artist / Album / Genre pills take their next value from the suggestion popup (scoped to that field);
// any other text or tag field has no value list, so the condition editor opens ready for one more value.
function startAddValue(i){
  const p = filters.pills[i];
  if(!p) return;
  const type = SCOPED_TYPE[p.field];
  if(!type){ editPill(i, { addMode: true }); return; }
  GM.conditionEditor.close();
  const hadText = !!filters.search;
  clearSearchText();
  if(hadText) onFiltersChanged(true);
  suggestScope = { index: i, type };
  renderPills();
  if(document.activeElement === searchInput) openSuggest(); else searchInput.focus();   // focus opens the popup
}

function scheduleSuggest(delay = 120){ sp.schedule(fetchSuggest, delay); }

function openSuggest(){
  sp.open = true;
  scheduleSuggest(0);
}

function closeSuggest(){
  const wasScoped = !!suggestScope;
  suggestScope = null;
  if(wasScoped) renderPills();
  sp.close();
}

async function fetchSuggest(){
  const seq = sp.nextSeq();
  try{
    if(!GM.criteria.catalogue()) await GM.criteria.load().catch(() => null);   // the Filters section is built from it
    // The typed text is `q`; the criteria carries only the committed pills (it would narrow the pool twice otherwise).
    // Scoped to a pill: the pool is narrowed by every OTHER pill, since a value added to this one widens it.
    const scope = suggestScope;
    const pill = scope && filters.pills[scope.index];
    if(scope && !pill){ suggestScope = null; }
    const data = await apiPost('/api/criteria/suggest', {
      criteria: GM.libCriteria.criteria({ search: false, skip: pill ? scope.index : -1 }),
      q: searchInput.value.trim(),
      limit: pill ? 12 + pill.values.length : 5,
      browse: !!pill,             // most common values, never the random discovery picks
    });
    if(sp.stale(seq)) return;
    if(pill && suggestScope === scope) renderScoped(data, searchInput.value.trim(), scope, pill);
    else renderSuggest(data, searchInput.value.trim());
  } catch(err){
    if(seq === sp.seq) closeSuggest(); // e.g. settings not configured yet; the list already shows why
  }
}

// Clicking a section header ("Genres"/"Artists"/"Albums") expands it to every
// value available in the current pill-filtered pool, ignoring any typed text
// — "all available items in that category of the filtered pool", not a
// text-narrowed subset of it. Typing, closing, or picking a value returns to
// the normal typeahead view.
async function expandSuggestCategory(type){
  const seq = sp.nextSeq();
  if(type === 'filters'){ renderExpandedFilters(); return; }   // built from the catalogue; no request
  try{
    const data = await apiPost('/api/criteria/suggest/category', { criteria: GM.libCriteria.criteria({ search: false }), category: type });
    if(sp.stale(seq)) return;
    renderExpanded(type, data);
  } catch(err){
    if(seq === sp.seq) closeSuggest();
  }
}

function renderExpanded(type, data){
  sp.reset();
  const label = SUGGEST_SECTIONS.find(s => s[1] === type)[2];
  // The Back button is a keyboard stop too (Enter returns to the typeahead view).
  const backIdx = sp.add({ kind: 'back' });
  let html = `<div class="suggest-expanded-head">
    <button type="button" class="suggest-back" id="sg-${backIdx}" data-idx="${backIdx}" data-back title="Back">← ${label}</button>
    <span class="suggest-total">${data.total}</span>
  </div>`;
  for(const it of data.items){
    const idx = sp.add({ type, name: it.name });
    html += `<div class="suggest-item" role="option" id="sg-${idx}" data-idx="${idx}">
      <span class="suggest-name">${escapeHtml(it.name)}</span>
      ${it.sub ? `<span class="suggest-sub">${escapeHtml(it.sub)}</span>` : ''}
      <span class="suggest-count">${it.count}</span>
    </div>`;
  }
  if(!data.items.length){
    html += `<div class="suggest-empty">Nothing available.</div>`;
  }
  sp.show(html);
}

// ---- "Filters" section: every field a pill can be made for, built from the catalogue (no request) ----
const TYPE_HINT = { text: 'text', tags: 'tags', number: 'number', decimal: 'number', date: 'date', bool: 'yes / no', playlist: 'playlist' };

function filterFieldRow(f, q){
  const idx = sp.add({ kind: 'field', field: f.key });
  return `<div class="suggest-item" role="option" id="sg-${idx}" data-idx="${idx}">
    <span class="suggest-name">${highlightMatch(f.label, q)}</span>
    <span class="suggest-sub">${escapeHtml(f.group)}</span>
  </div>`;
}

// The "Custom tag…" entry: a tag the catalogue does not list (mood, composer…). Evaluated by Navidrome only.
const CUSTOM_ROW_LABEL = 'Custom tag…';
function customTagRow(q){
  const idx = sp.add({ kind: 'custom' });
  return `<div class="suggest-item" role="option" id="sg-${idx}" data-idx="${idx}">
    <span class="suggest-name">${highlightMatch(CUSTOM_ROW_LABEL, q)}</span>
    <span class="suggest-sub">Advanced</span>
  </div>`;
}

// Collapsed: a header with the number of fields. Typing: up to three fields whose label contains the text.
function filtersSectionHtml(q){
  const addable = GM.libCriteria.addable();
  if(!addable.length) return '';
  const ql = GM.fold(q);
  let hits = [];
  const wantCustom = !!ql && GM.fold(CUSTOM_ROW_LABEL).includes(ql);
  if(ql){
    hits = addable.filter(f => GM.fold(f.label).includes(ql) || f.key.includes(ql));
    if(!hits.length && !wantCustom) return '';
    hits.sort((a, b) => (GM.fold(b.label).startsWith(ql) - GM.fold(a.label).startsWith(ql)) || a.label.localeCompare(b.label));
  }
  const shown = hits.slice(0, 3);
  const count = hits.length + (wantCustom ? 1 : 0);
  const total = ql ? (hits.length > shown.length ? `${shown.length + (wantCustom ? 1 : 0)} of ${count}` : `${count}`) : `${addable.length + 1}`;
  const idx = sp.add({ kind: 'category', type: 'filters' });
  return `<div class="suggest-section" role="group" aria-label="Filters">
    <button type="button" class="suggest-title suggest-title--field" id="sg-${idx}" data-idx="${idx}" data-expand="filters" title="Add a filter on any field">Filters<span class="suggest-total">${total}</span></button>
    ${shown.map(f => filterFieldRow(f, q)).join('')}${wantCustom ? customTagRow(q) : ''}
  </div>`;
}

function renderExpandedFilters(){
  const addable = GM.libCriteria.addable();
  sp.reset();
  const backIdx = sp.add({ kind: 'back' });
  let html = `<div class="suggest-expanded-head">
    <button type="button" class="suggest-back" id="sg-${backIdx}" data-idx="${backIdx}" data-back title="Back">← Filters</button>
    <span class="suggest-total">${addable.length + 1}</span>
  </div>`;
  const groups = (GM.criteria.catalogue() || {}).groups || [];
  for(const g of groups){
    const fields = addable.filter(f => f.group === g);
    const withCustom = g === 'Advanced';
    if(!fields.length && !withCustom) continue;
    html += `<div class="suggest-group" role="presentation">${escapeHtml(g)}</div>`;
    for(const f of fields){
      const idx = sp.add({ kind: 'field', field: f.key });
      html += `<div class="suggest-item${f.local ? '' : ' is-server-only'}" role="option" id="sg-${idx}" data-idx="${idx}"${f.local ? '' : ` title="${escapeHtml(GM.criteria.PREVIEW_OFF)}"`}>
        <span class="suggest-name">${escapeHtml(f.label)}</span>
        <span class="suggest-sub">${escapeHtml(TYPE_HINT[f.type] || '')}</span>
      </div>`;
    }
    if(withCustom) html += customTagRow('');
  }
  sp.show(html);
}

// The popup while adding values to a pill: only that field's values, minus the ones the pill already holds.
function renderScoped(data, q, scope, pill){
  sp.reset();
  const have = new Set(pill.values.map(v => String(v).toLowerCase()));
  const sec = data[SUGGEST_SECTIONS.find(s => s[1] === scope.type)[0]] || { items: [] };
  const items = sec.items.filter(it => !have.has(it.name.toLowerCase())).slice(0, 12);
  const d = GM.criteria.describe(pill);
  const title = `Add to ${(d.negate ? 'not ' : '') + d.label}: ${d.text}`;
  const backIdx = sp.add({ kind: 'back' });   // Enter leaves the scope and returns to the normal popup
  let html = `<div class="suggest-expanded-head">
    <button type="button" class="suggest-back" id="sg-${backIdx}" data-idx="${backIdx}" data-back title="Back">← ${escapeHtml(title)}</button>
  </div>`;
  for(const it of items){
    const idx = sp.add({ type: scope.type, name: it.name });
    html += `<div class="suggest-item" role="option" id="sg-${idx}" data-idx="${idx}">
      <span class="suggest-name">${highlightMatch(it.name, q)}</span>
      ${it.sub ? `<span class="suggest-sub">${escapeHtml(it.sub)}</span>` : ''}
      <span class="suggest-count">${it.count}</span>
    </div>`;
  }
  if(!items.length) html += `<div class="suggest-empty">${q ? 'No matches within the other filters.' : 'Nothing more to add.'}</div>`;
  sp.show(html);
}

const highlightMatch = GM.suggestPopup.highlight;

function renderSuggest(data, q){
  sp.reset();
  let html = '';

  // Empty search AND no active pill gets the discovery view: a random-filter
  // action followed by three random suggestions per category. Any pill
  // active, or typed search, uses the normal count-sorted typeahead instead
  // (a narrowed pool should show what's most common in it, not randomness).
  if(!q && filters.pills.length === 0){
    sp.add({ type: 'random', name: 'Generate Random Filter', randomPick: data.random_pick || null });
    html += `<div class="suggest-item suggest-item--random" role="option" id="sg-0" data-idx="0">
      <span class="suggest-name">${GM.ui.icon('shuffle', 14)}<span>Generate random filter</span></span>
    </div>`;
  }

  // The Filters section (every field a pill can be made for) comes first, then the value sections.
  html += filtersSectionHtml(q);

  for(const [key, type, label] of SUGGEST_SECTIONS){
    const sec = data[key];
    if(!sec || !sec.items.length) continue;
    const shown = sec.items.length === sec.total ? `${sec.total}` : `${sec.items.length} of ${sec.total}`;
    html += `<div class="suggest-section" role="group" aria-label="${label}">
      <button type="button" class="suggest-title suggest-title--${type}" id="sg-${sp.add({ kind: 'category', type })}" data-idx="${sp.flat.length - 1}" data-expand="${type}" title="Show all ${label.toLowerCase()} in the current filter">${label}<span class="suggest-total">${shown}</span></button>`;
    for(const it of sec.items){
      const idx = sp.add({ type, name: it.name });
      html += `<div class="suggest-item" role="option" id="sg-${idx}" data-idx="${idx}">
        <span class="suggest-name">${highlightMatch(it.name, q)}</span>
        ${it.sub ? `<span class="suggest-sub">${escapeHtml(it.sub)}</span>` : ''}
        <span class="suggest-count">${it.count}</span>
      </div>`;
    }
    html += '</div>';
  }
  if(!sp.flat.length){
    html = `<div class="suggest-empty">${q ? 'No matches within the current filters.' : 'Nothing more to add.'}</div>`;
  }
  sp.show(html);
}

// The popup is position:fixed (so the sticky toolbar's scroll container can't clip it),
// so it is placed from the search box's rectangle and the space left above the keyboard.
function positionSuggest(){ sp.reposition(); }
window.addEventListener('resize', positionSuggest);
window.addEventListener('scroll', positionSuggest, { passive: true });
if(window.visualViewport){
  window.visualViewport.addEventListener('resize', positionSuggest);
  window.visualViewport.addEventListener('scroll', positionSuggest);
}

function setSuggestIndex(i){ sp.setIndex(i); }

function pickSuggestion(item, { merge = false } = {}){
  if(!item) return;

  // Headers and the Back button are keyboard stops, not values: Enter drills in / out instead of adding a pill.
  if(item.kind === 'category'){ expandSuggestCategory(item.type); return; }
  if(item.kind === 'back'){
    if(suggestScope){ suggestScope = null; renderPills(); }   // leave "Add to ..." for the normal popup
    scheduleSuggest(0);
    return;
  }

  // "Custom tag…": ask for the tag's name first, then it is an ordinary draft pill.
  if(item.kind === 'custom'){
    const hadText = !!filters.search;
    clearSearchText();
    closeSuggest();
    if(hadText) onFiltersChanged(true);
    GM.conditionEditor.promptCustomTag().then(name => { if(name) startDraft(name); else searchInput.focus(); });
    return;
  }

  // A field row: the typed text only found the field, so it goes; the condition editor takes over on a draft pill.
  if(item.kind === 'field'){
    const hadText = !!filters.search;
    clearSearchText();
    closeSuggest();
    if(hadText) onFiltersChanged(true);
    startDraft(item.field);
    return;
  }

  // Bug 4: clear the typed text BEFORE adding the pill. addPill triggers an
  // immediate render; if the search text were still set at that moment the
  // render would send search=<text> AND <type>=<value> and paint the tiny
  // intersection instead of the picked value's full result.
  clearSearchText();

  // Scoped ("Add to ..."): the value joins that pill and the popup stays open for the next one.
  if(suggestScope && item.type && item.type !== 'random'){
    appendToPill(suggestScope.index, item.name);
    if(isCoarsePointer()){ searchInput.blur(); closeSuggest(); }
    return;
  }

  // The discovery action chooses exactly one eligible filter server-side.
  if(item.type === 'random'){
    if(!item.randomPick) return;
    addPill(item.randomPick.type, item.randomPick.name);
  } else {
    // The typed text was only a way to find the value; the pill replaces it.
    addPill(item.type, item.name, { merge });
  }

  sp.index = -1;
  if(isCoarsePointer()){
    // On a phone, drop the keyboard so the filtered list is visible.
    searchInput.blur();
    closeSuggest();
  }
}

// Clicks in the popup and the keys in the search box: the shared handlers, with this view's actions.
sp.bind({
  open: openSuggest,
  pick: (item, e) => pickSuggestion(item, { merge: e.shiftKey }),
  back: () => scheduleSuggest(0),                       // re-fetch the normal typeahead view
  expand: expandSuggestCategory,
  enterIdle: closeSuggest,                              // the text filter is already applied live
  close: closeSuggest,
  key: e => {
    if(e.key === 'Backspace' && !searchInput.value && filters.pills.length && !suggestScope){
      removePill(filters.pills.length - 1);             // token-input convention
    }
  },
});

searchInput.addEventListener('focus', openSuggest);
searchInput.addEventListener('blur', closeSuggest);

// Restore the search box and pill ribbon from persisted state on boot.
// Deliberately at the bottom of the file: refreshFilterUI() → positionSuggest()
// reads `sp.open`, which is a top-level `let` and would be in the TDZ if
// this ran before those declarations.
if(filters.search){
  searchInput.value = filters.search;
  clearSearch.classList.add('show');
}
// (Not refreshFilterUI(): it reaches into table.js, which loads after this file. init.js runs the full refresh.)
if(filters.pills.length){
  renderPills();
}
updateSaveSmartPlaylist(); // a persisted search with no pills still earns the button
