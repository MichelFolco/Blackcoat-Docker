// ---------------- Genre edit panel: pill-based Add / Remove ----------------
// Two independent token-input fields let you stage several genre additions
// and removals for the current selection in one session. Each field commits
// straight into `pending` the moment a value becomes a pill (same staging
// model the old single-value inputs used); a pill's × unstages it again.
// Popups: Add offers every genre in the library (+ typing a new one).
// Remove only ever offers genres actually present on the selected tracks.

const GENRE_EDIT_FIELDS = {
  add: {
    box: addGenreBox, input: addGenreInput, btn: addGenreBtn, popup: addGenrePopup,
    pillSet: addGenrePillsSet, pillClass: 'genre-edit-pill--add',
  },
  remove: {
    box: removeGenreBox, input: removeGenreInput, btn: removeGenreBtn, popup: removeGenrePopup,
    pillSet: removeGenrePillsSet, pillClass: 'genre-edit-pill--remove',
  },
};

let genrePopupOpenField = null;

const tagEditOverlay = document.getElementById('tagEditOverlay');
const closeTagEdit = document.getElementById('closeTagEdit');
const tagEditSubtitle = document.getElementById('tagEditSubtitle');

// Which tracks the drawer edits. The Library's selection by default; while the Albums tab drives it, the tracks of the
// selected albums (a Set of ids, already in trackCache). Metadata fields are Library-only: one value for every track of an album is rarely wanted.
let genreEditScope = null;
const editIds = () => genreEditScope || selected;
const tagEditMetaSection = document.getElementById('tagEditMetaSection');

// scope (Albums): {ids: [...], label: '3 albums · 41 tracks'}; without it the drawer edits the Library's selection.
function openTagEditPanel(scope){
  const was = genreEditScope;
  genreEditScope = scope ? new Set(scope.ids) : null;
  if(scope || was) resetGenreEditFields();   // pills belong to one session; staged edits stay in `pending`
  if(editIds().size === 0){ genreEditScope = null; return; }
  if(tagEditMetaSection) tagEditMetaSection.hidden = !!genreEditScope;
  tagEditOverlay?.classList.add('show');
  genreEditPanel?.classList.add('show');
  if(tagEditSubtitle){
    const n = editIds().size;
    tagEditSubtitle.textContent = `${scope ? scope.label : `${n} selected track${n === 1 ? '' : 's'}`}`;
  }
  GM.ui.scrollLock.on('tag-edit');
}

function closeTagEditPanel(){
  tagEditOverlay?.classList.remove('show');
  genreEditPanel?.classList.remove('show');
  GM.ui.scrollLock.off('tag-edit');
  ['add', 'remove'].forEach(closeGenrePopup);
  if(genreEditScope){ genreEditScope = null; resetGenreEditFields(); }
}

// After a genre is staged or unstaged. The Library repaints its table; for Albums only the pending banner needs to follow.
function refreshAfterGenreStage(){
  if(genreEditScope){ updateCommitBanner(); return; }
  render();
  updateSaveEditAsRuleVisibility();
  updateCommitBanner();
}

closeTagEdit?.addEventListener('click', closeTagEditPanel);
tagEditOverlay?.addEventListener('click', e=>{
  if(e.target === tagEditOverlay) closeTagEditPanel();
});
tagEditOverlay?.addEventListener('touchmove', e=>{
  if(e.target === tagEditOverlay) e.preventDefault();
}, {passive:false});

document.addEventListener('keydown', e=>{
  if(e.key === 'Escape' && tagEditOverlay?.classList.contains('show') && !genrePopupOpenField && !document.querySelector('.modal-overlay.show')){
    closeTagEditPanel();
  }
});

// All single-value metadata fields supported by the existing tag writer.
// Genre stays on its dedicated Add / Remove controls because it is multi-valued.
const TAG_EDIT_FIELDS = [
  ['title', 'Title'],
  ['artist', 'Artist'],
  ['albumartist', 'Album artist'],
  ['album', 'Album'],
  ['date', 'Year'],
  ['tracknumber', 'Track'],
  ['discnumber', 'Disc'],
  ['composer', 'Composer'],
  ['organization', 'Label'],
  ['catalognumber', 'Catalog #'],
];

const tagEditInputs = new Map();

function renderTagEditFields(){
  if(!tagEditFields) return;
  tagEditFields.innerHTML = TAG_EDIT_FIELDS.map(([key, label]) => `
    <div class="tag-edit-row" data-tag-row="${key}">
      <label class="tag-edit-label" for="tagEdit-${key}">${escapeHtml(label)}</label>
      <div class="tag-edit-control">
        <input type="text" id="tagEdit-${key}" data-tag-key="${key}" placeholder="Leave unchanged" autocomplete="off" spellcheck="false">
        <label class="tag-edit-apply" title="Apply this field to every selected track">
          <input type="checkbox" data-tag-apply="${key}"> Apply
        </label>
      </div>
    </div>
  `).join('');
  tagEditInputs.clear();
  TAG_EDIT_FIELDS.forEach(([key])=>{
    const input = document.getElementById(`tagEdit-${key}`);
    const apply = tagEditFields.querySelector(`[data-tag-apply="${key}"]`);
    tagEditInputs.set(key, {input, apply});
    input.addEventListener('input', ()=>{ apply.checked = true; updateTagEditSaveState(); });
    apply.addEventListener('change', updateTagEditSaveState);
  });
}

function updateTagEditSaveState(){
  if(!stageTagEditsBtn) return;
  let metadataDirty = false;
  tagEditInputs.forEach(({apply})=>{
    if(apply.checked) metadataDirty = true;
  });
  const genreDirty = addGenrePillsSet.size > 0 || removeGenrePillsSet.size > 0;
  stageTagEditsBtn.disabled = !(metadataDirty || genreDirty);
  stageTagEditsBtn.classList.toggle('is-active', metadataDirty || genreDirty);
}

function stageTagEdits(){
  if(editIds().size === 0) return;
  let count = 0;
  tagEditInputs.forEach(({input, apply}, key)=>{
    if(!apply.checked) return;
    editIds().forEach(tid=>{
      getPending(tid).tags.set(key, input.value);
    });
    count++;
  });
  if(count){
    render();
    updateSaveEditAsRuleVisibility();
    GM.ui.toast(`Staged ${count} field${count===1?'':'s'} for ${editIds().size} track${editIds().size===1?'':'s'}`);
  }
  updateTagEditSaveState();
  // Genre pills are staged as they're added, so a genre-only save has nothing left to do but close.
  closeTagEditPanel();
}

function resetTagEditFields(){
  tagEditInputs.forEach(({input, apply})=>{
    input.value = '';
    apply.checked = false;
  });
  updateTagEditSaveState();
}

renderTagEditFields();
updateTagEditSaveState();
stageTagEditsBtn?.addEventListener('click', stageTagEdits);

// ---- genre state helpers ----

function effectiveTrackGenres(tid){
  const t = trackCache.get(tid);
  if(!t) return [];
  const p = pending.get(tid);
  let genres = t.genres.slice();
  if(p){
    genres = genres.filter(g => !p.remove.has(g));
    p.add.forEach(g => { if(!ciIncludes(genres, g)) genres.push(g); });
  }
  return genres;
}

// Genres actually on the selected tracks right now (pending edits included),
// one entry per distinct name, de-duplicated case-insensitively.
function selectionGenreUnion(){
  const seen = new Map(); // lowercase -> display casing (first occurrence wins)
  editIds().forEach(tid=>{
    effectiveTrackGenres(tid).forEach(g=>{
      const key = g.toLowerCase();
      if(!seen.has(key)) seen.set(key, g);
    });
  });
  return [...seen.values()].sort((a, b)=> a.localeCompare(b));
}

// ---- staging (mirrors the old addGenreBtn / removeGenreBtn handlers) ----

function stageAddGenre(val){
  editIds().forEach(tid=>{
    const p = getPending(tid);
    const t = trackCache.get(tid);
    if(!t) return;
    [...p.remove].forEach(g=>{ if(g.toLowerCase() === val.toLowerCase()) p.remove.delete(g); });
    if(!ciIncludes(t.genres, val) && !ciIncludes([...p.add], val)) p.add.add(val);
  });
}
function unstageAddGenre(val){
  editIds().forEach(tid=>{
    const p = pending.get(tid);
    if(!p) return;
    [...p.add].forEach(g=>{ if(g.toLowerCase() === val.toLowerCase()) p.add.delete(g); });
  });
}
function stageRemoveGenre(val){
  editIds().forEach(tid=>{
    const p = getPending(tid);
    const t = trackCache.get(tid);
    if(!t) return;
    [...p.add].forEach(g=>{ if(g.toLowerCase() === val.toLowerCase()) p.add.delete(g); });
    const actual = ciFind(t.genres, val);
    if(actual) p.remove.add(actual);
  });
}
function unstageRemoveGenre(val){
  editIds().forEach(tid=>{
    const p = pending.get(tid);
    if(!p) return;
    [...p.remove].forEach(g=>{ if(g.toLowerCase() === val.toLowerCase()) p.remove.delete(g); });
  });
}

// ---- pills ----

function renderFieldPills(fieldKey){
  const field = GENRE_EDIT_FIELDS[fieldKey];
  field.box.querySelectorAll('.genre-edit-pill').forEach(el => el.remove());
  const frag = document.createDocumentFragment();
  [...field.pillSet].forEach(val=>{
    const pill = document.createElement('span');
    pill.className = `genre-edit-pill ${field.pillClass}`;
    pill.innerHTML = `<span class="genre-edit-pill-label">${escapeHtml(val)}</span>` +
      `<button type="button" class="genre-edit-pill-x" data-val="${escapeHtml(val)}" aria-label="Remove ${escapeHtml(val)}">×</button>`;
    frag.appendChild(pill);
  });
  field.box.insertBefore(frag, field.input);
}

function commitFieldValue(fieldKey, rawVal){
  const field = GENRE_EDIT_FIELDS[fieldKey];
  const val = (rawVal || '').trim();
  if(!val || editIds().size === 0) return;
  if(!ciIncludes([...field.pillSet], val)){
    (fieldKey === 'add' ? stageAddGenre : stageRemoveGenre)(val);
    field.pillSet.add(val);
    renderFieldPills(fieldKey);
  }
  field.input.value = '';
  closeGenrePopup(fieldKey);
  refreshAfterGenreStage();
  updateTagEditSaveState();
}

function commitAllValues(fieldKey, values){
  const field = GENRE_EDIT_FIELDS[fieldKey];
  values.forEach(val=>{
    if(!ciIncludes([...field.pillSet], val)){
      (fieldKey === 'add' ? stageAddGenre : stageRemoveGenre)(val);
      field.pillSet.add(val);
    }
  });
  renderFieldPills(fieldKey);
  field.input.value = '';
  closeGenrePopup(fieldKey);
  refreshAfterGenreStage();
  updateTagEditSaveState();
}

function removePillFromField(fieldKey, val){
  const field = GENRE_EDIT_FIELDS[fieldKey];
  (fieldKey === 'add' ? unstageAddGenre : unstageRemoveGenre)(val);
  [...field.pillSet].forEach(g=>{ if(g.toLowerCase() === val.toLowerCase()) field.pillSet.delete(g); });
  renderFieldPills(fieldKey);
  refreshAfterGenreStage();
  updateTagEditSaveState();
}

// Called when the selection empties — the edit session is over.
function resetGenreEditFields(){
  resetTagEditFields();
  ['add', 'remove'].forEach(fieldKey=>{
    const field = GENRE_EDIT_FIELDS[fieldKey];
    field.pillSet.clear();
    field.input.value = '';
    renderFieldPills(fieldKey);
    closeGenrePopup(fieldKey);
  });
}

// ---- popup ----

function openGenrePopup(fieldKey){
  genrePopupOpenField = fieldKey;
  const field = GENRE_EDIT_FIELDS[fieldKey];
  field.input.setAttribute('aria-expanded', 'true');
  renderGenrePopup(fieldKey);
  positionGenrePopup(fieldKey);
  field.popup.classList.add('show');
}
function closeGenrePopup(fieldKey){
  const field = GENRE_EDIT_FIELDS[fieldKey];
  field.popup.classList.remove('show');
  field.input.setAttribute('aria-expanded', 'false');
  if(genrePopupOpenField === fieldKey) genrePopupOpenField = null;
}

// position:fixed, anchored to the field's own box — keeps the popup clear of
// the sticky toolbar's overflow clipping on mobile, same approach as the
// search suggest popup in filter-bar.js.
function positionGenrePopup(fieldKey){
  const field = GENRE_EDIT_FIELDS[fieldKey];
  const r = field.box.getBoundingClientRect();
  const vv = window.visualViewport;
  const bottomEdge = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const isMobile = window.matchMedia('(max-width: 700px)').matches;
  const reserve = isMobile ? 64 : 16; // phone: keep clear of the bottom tab bar
  field.popup.style.left = r.left + 'px';
  field.popup.style.width = Math.min(Math.max(r.width, 220), 420) + 'px';
  field.popup.style.top = (r.bottom + 6) + 'px';
  field.popup.style.maxHeight = Math.max(140, bottomEdge - r.bottom - 6 - reserve) + 'px';
}
function repositionOpenPopup(){
  if(genrePopupOpenField) positionGenrePopup(genrePopupOpenField);
}
window.addEventListener('resize', repositionOpenPopup);
window.addEventListener('scroll', repositionOpenPopup, { passive: true });
if(window.visualViewport){
  window.visualViewport.addEventListener('resize', repositionOpenPopup);
  window.visualViewport.addEventListener('scroll', repositionOpenPopup);
}

function renderGenrePopup(fieldKey){
  const field = GENRE_EDIT_FIELDS[fieldKey];
  const q = field.input.value.trim();
  const ql = q.toLowerCase();
  const already = new Set([...field.pillSet].map(v => v.toLowerCase()));

  const source = fieldKey === 'add' ? libraryGenreNames : selectionGenreUnion();
  const bulkValues = fieldKey === 'add' ? selectionGenreUnion() : source;
  const bulkNew = bulkValues.filter(v => !already.has(v.toLowerCase()));

  let items = source.filter(g => !already.has(g.toLowerCase()));
  if(ql) items = items.filter(g => GM.fold(g).includes(GM.fold(ql)));
  items = items.slice(0, 40);

  const parts = [];
  if(bulkNew.length){
    const label = fieldKey === 'add'
      ? `Add all genres in selection (${bulkNew.length})`
      : `Remove all (${bulkNew.length})`;
    parts.push(`<div class="genre-edit-popup-action genre-edit-popup-action--${fieldKey}" data-bulk="1">${label}</div>`);
  }
  if(fieldKey === 'add' && q && !already.has(ql) && !libraryGenreNames.some(g => g.toLowerCase() === ql)){
    parts.push(`<div class="genre-edit-popup-create" data-create="1">+ Create "${escapeHtml(q)}"</div>`);
  }
  if(items.length){
    parts.push(items.map(g =>
      `<div class="genre-edit-popup-item" data-val="${escapeHtml(g)}">${escapeHtml(g)}</div>`
    ).join(''));
  } else if(!parts.length){
    parts.push(`<div class="genre-edit-popup-empty">${
      fieldKey === 'add' ? 'No genres match.' : (source.length ? 'No genres match.' : 'Selected tracks have no genres.')
    }</div>`);
  }
  field.popup.innerHTML = parts.join('');
  field.nav.reset(); // re-rendered: drop the old highlight
}

// ---- wiring ----

// Runs one popup row's action — the same thing a click on it does.
function activateGenrePopupRow(fieldKey, el){
  const field = GENRE_EDIT_FIELDS[fieldKey];
  if(el.matches('[data-bulk]')) commitAllValues(fieldKey, selectionGenreUnion());
  else if(el.matches('[data-create]')) commitFieldValue(fieldKey, field.input.value);
  else commitFieldValue(fieldKey, el.dataset.val);
}

['add', 'remove'].forEach(fieldKey=>{
  const field = GENRE_EDIT_FIELDS[fieldKey];

  // Arrow keys / Enter over the popup rows (bulk action, "Create", genres), like the search box's popup.
  field.nav = GM.ui.listNav({
    input: field.input, popup: field.popup,
    rows: '.genre-edit-popup-action, .genre-edit-popup-create, .genre-edit-popup-item',
    activate: el => activateGenrePopupRow(fieldKey, el),
  });

  field.input.addEventListener('focus', ()=> openGenrePopup(fieldKey));
  field.input.addEventListener('input', ()=>{
    if(genrePopupOpenField !== fieldKey) openGenrePopup(fieldKey);
    else renderGenrePopup(fieldKey);
  });
  field.input.addEventListener('keydown', e=>{
    if(field.nav.key(e)) return;
    if(e.key === 'ArrowDown' && genrePopupOpenField !== fieldKey){ e.preventDefault(); openGenrePopup(fieldKey); }
    else if(e.key === 'Enter'){
      e.preventDefault();
      commitFieldValue(fieldKey, field.input.value);
    } else if(e.key === 'Escape'){
      closeGenrePopup(fieldKey);
    } else if(e.key === 'Backspace' && !field.input.value && field.pillSet.size){
      removePillFromField(fieldKey, [...field.pillSet].pop());
    }
  });
  // mousedown on the popup fires before blur, so a popup click still lands.
  field.input.addEventListener('blur', ()=>{
    setTimeout(()=>{ if(genrePopupOpenField === fieldKey) closeGenrePopup(fieldKey); }, 150);
  });

  field.btn.addEventListener('click', ()=> commitFieldValue(fieldKey, field.input.value));

  field.box.addEventListener('click', e=>{
    const x = e.target.closest('.genre-edit-pill-x');
    if(x) removePillFromField(fieldKey, x.dataset.val);
  });

  field.popup.addEventListener('mousedown', e => e.preventDefault()); // keep focus in the input
  field.popup.addEventListener('click', e=>{
    const row = e.target.closest('.genre-edit-popup-action, .genre-edit-popup-create, .genre-edit-popup-item');
    if(row) activateGenrePopupRow(fieldKey, row);
  });
});

document.addEventListener('keydown', e=>{
  if(e.key === 'Escape' && genrePopupOpenField) closeGenrePopup(genrePopupOpenField);
});

// Entry for other tabs: stage genre edits against an explicit set of tracks (Albums).
GM.genreEdit = {
  openForTracks(tracks, label){
    tracks.forEach(t => trackCache.set(t.id, t));
    openTagEditPanel({ids: tracks.map(t => t.id), label});
  },
};
