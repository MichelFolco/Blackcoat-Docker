// #3: one shared pagination control for the track table. Mounted into
// #paginationHost, which replaced the old static markup in index.html.
// Top-level so there is exactly one instance for the whole view — putting
// this inside render() created a fresh control on every render (and left
// renderPagination unable to see it).
const pagination = GM.ui.pagination({
  defaultPageSize: PAGE_SIZE,
  onPageChange(newPage){
    currentPage = newPage;
    // Page number is not persisted (see view-state.js) — reload restarts at 1.
    render();
  },
  onPageSizeChange(newSize){
    PAGE_SIZE = newSize;
    currentPage = 1;
    persistGenresState();
    render();
  },
});
document.getElementById('paginationHost')?.append(pagination.el);

// Set by library-sync.js before a background refresh: the rows stay (and the scroll position with them) until the
// new page arrives, instead of flashing "Loading…".
let renderSilent = false;

// While the next page loads the old rows stay on screen. They are dimmed (and made inert) only if the answer takes
// longer than LOADING_DIM_DELAY_MS, so a fast answer never flickers. "Loading…" is for a table with no rows yet.
const LOADING_DIM_DELAY_MS = 150;
const LIBRARY_LOADING_RETRY_MS = 3000;
let loadingTimer = 0;
function markListBusy(){
  if(tbody.classList.contains('is-loading')) return;
  clearTimeout(loadingTimer);
  loadingTimer = setTimeout(()=>{
    tbody.classList.add('is-loading');
    tbody.setAttribute('aria-busy', 'true');
  }, LOADING_DIM_DELAY_MS);
}
function clearListBusy(){
  clearTimeout(loadingTimer);
  tbody.classList.remove('is-loading');
  tbody.removeAttribute('aria-busy');
}
// A new page, sort or filter starts at its first row: the old rows were as tall as the new ones, so the browser no
// longer shrinks the page back to the top by itself.
function revealListTop(){
  const first = tbody.firstElementChild;
  if(first && first.getBoundingClientRect().top < 0) first.scrollIntoView({block:'start'});
}

// One set of listeners for the whole table (rows are rebuilt on every render, so per-row listeners were re-attached
// every time: ~7 per row, thousands at 500 rows). Each action calls stopPropagation exactly as the per-element
// listeners did, so nothing above the table sees these clicks.
tbody.addEventListener('click', e=>{
  const target = e.target;
  if(!(target instanceof Element)) return;
  const tr = target.closest('tr[data-id]');
  if(!tr || !tbody.contains(tr)) return;
  if(target.closest('.row-menu-btn')){
    e.stopPropagation();
    openDetailPanel(tr.dataset.id);
    return;
  }
  const index = target.closest('.track-index');
  if(index){
    e.stopPropagation();
    startFromFilteredList(index.dataset.id);
    return;
  }
  const chip = target.closest('.chip-clickable');
  if(chip){
    e.stopPropagation();
    applyGenreFilter(chip.dataset.genre);
    return;
  }
  // Tap/click anywhere else on the card toggles its selection (no tick box).
  const tid = tr.dataset.id;
  if(selected.has(tid)) selected.delete(tid); else selected.add(tid);
  updateSelectionUI(tr);
});
tbody.addEventListener('keydown', e=>{
  if(e.key !== 'Enter' && e.key !== ' ') return;
  const index = e.target instanceof Element ? e.target.closest('.track-index') : null;
  if(!index || !tbody.contains(index)) return;
  e.preventDefault();
  e.stopPropagation();
  startFromFilteredList(index.dataset.id);
});

async function render(){
  const myToken = ++renderToken;
  const silent = renderSilent;
  renderSilent = false;
  const keepRows = !silent && !!tbody.querySelector('tr[data-id]');
  if(keepRows) markListBusy();
  else if(!silent){
    clearListBusy();
    tbody.innerHTML = `<tr class="state-row"><td class="state-cell" colspan="7"><div class="empty-state">Loading…</div></td></tr>`;
  }

  let data;
  if(isolateSelected){
    // No fetch needed — every selected track is already in trackCache (you
    // can only select a row you've already seen rendered). Ignores paging:
    // isolate mode always shows every selected track on one page.
    const iso = [...selected].map(id => trackCache.get(id)).filter(Boolean);
    data = { tracks: iso, total: iso.length };
    await populateFilterOptions();
  } else {
    try{
      [data] = await Promise.all([
        apiPost('/api/criteria/tracks', GM.libCriteria.requestBody()),
        populateFilterOptions(),
      ]);
    } catch(err){
      if(myToken !== renderToken) return; // a newer request superseded this one
      clearListBusy();
      currentPageIds = [];
      pagination.setState({ total: 0, page: 1, pageSize: PAGE_SIZE });
      if(/not been loaded yet/i.test(err.message || '')){
        // Right after the app starts the library is still being read from Navidrome: not an error. Say so, and try
        // again until it is there (the "library refreshed" event does the same, but only a connected page hears it).
        tbody.innerHTML = '<tr class="state-row"><td class="state-cell" colspan="7"><div class="empty-state">Loading the library… your tracks appear here as soon as it is ready.</div></td></tr>';
        setTimeout(() => { if(myToken === renderToken) render(); }, LIBRARY_LOADING_RETRY_MS);
        return;
      }
      tbody.innerHTML = `<tr class="state-row"><td class="state-cell" colspan="7"><div class="empty-state">
        <div class="glyph">${GM.ui.glyph('warning')}</div>${escapeHtml(err.message)}
        <div style="margin-top:12px;"><button class="ui-btn" id="errOpenSettings">Open Settings</button></div>
      </div></td></tr>`;
      document.getElementById('errOpenSettings')?.addEventListener('click', openSettingsModal);
      return;
    }
  }
  if(myToken !== renderToken) return; // a newer request superseded this one while we were waiting

  tracks = data.tracks;
  totalMatching = data.total;
  // Rules Navidrome evaluates and the Library cannot (dashed pills) are not in this count; say so, never imply otherwise.
  const applyOnSave = (data.skipped ? data.skipped.length : 0) + (data.skipped_preserved || 0);
  resultCount.textContent = `${totalMatching.toLocaleString()} ${totalMatching === 1 ? 'track' : 'tracks'}`
    + (applyOnSave ? ` · ${applyOnSave} ${applyOnSave === 1 ? 'rule applies' : 'rules apply'} on save` : '');
  resultCount.title = applyOnSave ? 'The dashed filters are evaluated by Navidrome when the playlist is saved. This list does not apply them.' : '';
  tracks.forEach(t=>trackCache.set(t.id, t));
  if(!isolateSelected){
    const totalPages = Math.max(1, Math.ceil(totalMatching / PAGE_SIZE));
    if(currentPage > totalPages){
      currentPage = totalPages;
      return render(); // re-fetch with the corrected page number
    }
  }
  currentPageIds = tracks.map(t=>t.id);

  if(tracks.length === 0){
    tbody.innerHTML = `<tr class="state-row"><td class="state-cell" colspan="7"><div class="empty-state"><div class="glyph">${GM.ui.glyph('note')}</div>No tracks match these filters. Try clearing a filter or adjusting your search.</div></td></tr>`;
  } else {
    tbody.innerHTML = tracks.map((t, i)=>{
      const rowNumber = (currentPage - 1) * PAGE_SIZE + i + 1;
      const p = pending.get(t.id);
      const chips = t.genres.map(g=>{
        if(p && p.remove.has(g)) return `<span class="chip pending-remove">${escapeHtml(g)}</span>`;
        return `<span class="chip chip-clickable" data-genre="${escapeHtml(g)}" title="Filter by ${escapeHtml(g)}">${escapeHtml(g)}</span>`;
      });
      if(p) p.add.forEach(g=>{ if(!ciIncludes(t.genres, g)) chips.push(`<span class="chip pending-add chip-clickable" data-genre="${escapeHtml(g)}" title="Filter by ${escapeHtml(g)}">${escapeHtml(g)}</span>`); });
      const isCurrent = currentTrackId === t.id;
      const isActive = isCurrent && isPlaying;
      return `
      <tr class="${selected.has(t.id)?'selected':''} ${isCurrent?'playing-row':''}" data-id="${t.id}">
        <td class="play-col">
          ${GM.controls.trackIndexHTML({id: t.id, title: t.track, number: rowNumber, active: isActive})}
        </td>
        <td class="track-name">${escapeHtml(GM.trackTitle(t))}<div class="track-meta-mobile">${[GM.entityLink.trackArtist(t), t.album ? GM.entityLink.trackAlbum(t, GM.albumLabel(t)) : ''].filter(Boolean).join(' — ')}</div></td>
        <td class="meta">${GM.entityLink.trackArtist(t)}</td>
        <td class="meta">${GM.entityLink.trackAlbum(t)}</td>
        <td class="meta">${t.year ?? ''}</td>
        <td><div class="genre-chips">${chips.length ? chips.join('') : '<span class="chip empty">no genre</span>'}</div></td>
        <td><button class="row-menu-btn" title="More" aria-label="More">${GM.ui.icon('more')}</button></td>
      </tr>
    `;
    }).join('');
  }

  clearListBusy();
  if(keepRows) revealListTop();

  renderPagination(totalMatching);
  updateSelectionUI();
  updateCommitBanner();
  syncPlayingUI();
}

function renderPagination(totalMatching){
  pagination.setState({ total: totalMatching, page: currentPage, pageSize: PAGE_SIZE });
}

function debounce(fn, wait){
  let t;
  const wrapped = (...args)=>{
    clearTimeout(t);
    t = setTimeout(()=> fn(...args), wait);
  };
  wrapped.cancel = ()=> clearTimeout(t);
  return wrapped;
}
const debouncedRender = debounce(render, 280); // typing shouldn't fire a request per keystroke

// Tracks with staged edits. GM.pendingListeners are told the count on every change (the Albums tab's own banner).
function pendingChangeCount(){
  return [...pending.values()].filter(p => p.add.size>0 || p.remove.size>0 || (p.tags && p.tags.size>0)).length;
}
GM.pendingCount = pendingChangeCount;
GM.pendingListeners = GM.pendingListeners || new Set();

function updateCommitBanner(){
  const n = pendingChangeCount();
  // One entry per track with staged edits, so N is a count of tracks changed, worded as "changes".
  commitMsg.textContent = `${n} change${n===1?'':'s'} pending`;
  commitBanner.classList.toggle('show', n>0);
  GM.pendingListeners.forEach(fn => fn(n));
}

function scrollCurrentTrackIntoView(id){
  if(!id) return;
  const row = tbody.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
  if(!row) return;
  requestAnimationFrame(()=>{
    requestAnimationFrame(()=>{
      row.scrollIntoView({block:'start', behavior:'smooth'});
    });
  });
}

function updateSaveEditAsRuleVisibility(){
  if(!saveEditAsRule) return;
  if(genreEditScope){ saveEditAsRule.style.display = 'none'; return; }   // Albums session: Genre Rules are a Library filter feature
  const hasFilter = hasActiveFilter();
  const hasAdd = addGenrePillsSet.size > 0;
  const hasRemove = removeGenrePillsSet.size > 0;
  saveEditAsRule.style.display = (hasFilter && (hasAdd || hasRemove)) ? 'flex' : 'none';
  // A Genre Rule filters by Artist, Album and Genre pills (plain "is") and search text only.
  const editing = GM.libEdit.active();
  const ok = !editing && !!GM.libCriteria.toLegacyPills();
  saveEditAsRule.disabled = !ok;
  const tip = editing ? 'Not available while editing a playlist.'
    : ok ? 'Save as Genre Rule' : 'Genre Rules can only use Artist, Album and Genre filters that match a value exactly. Remove the other filters to save this as a rule.';
  saveEditAsRule.title = tip;
  saveEditAsRule.setAttribute('aria-label', tip);
}

function updateGenreEditPanelVisibility(){
  // Tag editing is now a dedicated drawer. Keep the launcher available only
  // when there is a selection; never insert the editor into the track list.
  if(pillToggleBtn){
    pillToggleBtn.disabled = selected.size === 0;
    pillToggleBtn.title = selected.size ? 'Edit tags of the selected tracks' : 'Select tracks to edit tags';
    pillToggleBtn.setAttribute('aria-label', pillToggleBtn.title);
  }
  if(selected.size === 0 && !genreEditScope){
    if(typeof closeTagEditPanel === 'function') closeTagEditPanel();
    resetGenreEditFields();
  }
}


// onlyRow: the one <tr> whose selection just changed; without it every row on the page is brought in line.
function updateSelectionUI(onlyRow){
  if(selected.size === 0 && isolateSelected){
    isolateSelected = false;
    render();
    return; // render() calls updateSelectionUI-equivalent work itself via the next full pass
  }
  if(onlyRow) onlyRow.classList.toggle('selected', selected.has(onlyRow.dataset.id));
  else for(const tr of tbody.children) tr.classList.toggle('selected', selected.has(tr.dataset.id));
  const selectedClickable = selected.size > 0 ? ' clickable-text' : '';
  const selectedTitle = selected.size > 0 ? ` title="${isolateSelected ? 'Show all matches' : 'Show only selected'}"` : '';
  // Only the selected pill: the match total is already in the ribbon's result counter.
  bulkInfoText.innerHTML = `<span class="bulk-count bulk-count--selected${selectedClickable}${isolateSelected ? ' is-active' : ''}"${selectedTitle} role="button" tabindex="0">${selected.size} selected</span>`;
  clearSelectionInline.classList.toggle('show', selected.size > 0);

  updateGenreEditPanelVisibility();

  bulkBar.classList.toggle('show', selected.size > 0); // the selection line only exists while something is selected
  const selectedOnPage = currentPageIds.filter(i=>selected.has(i)).length;
  // Four-state box: none · some · page · all matches (GM.ui.selectionBox in shared/ui.js).
  GM.ui.selectionBox.apply(selectAllMobile, GM.ui.selectionBox.state({
    selected: selected.size,
    total: totalMatching,
    pageAll: currentPageIds.length > 0 && selectedOnPage === currentPageIds.length,
    pageSome: selectedOnPage > 0,
  }), 'tracks');
  if(window.syncSelectionActions) window.syncSelectionActions(); // Actions menu (selection-actions.js)
}

function toggleIsolateSelected(){
  if(selected.size === 0) return;
  isolateSelected = !isolateSelected;
  render();
}

bulkInfoText.addEventListener('click', e=>{
  if(e.target.closest('.bulk-count--selected')) toggleIsolateSelected();
});
bulkInfoText.addEventListener('keydown', e=>{
  if((e.key === 'Enter' || e.key === ' ') && e.target.closest('.bulk-count--selected')){
    e.preventDefault();
    toggleIsolateSelected();
  }
});
// Starting a track from the filtered list wipes the queue and loads the
// filter's matches (first 500, current sort order) as what's up next — a
// pause/resume click on the already-playing track skips all that and just
// toggles playback, matching the old behavior for that case.
async function startFromFilteredList(id){
  if(id === currentTrackId){ togglePlayTrack(id); return; }
  try{
    const pageSize = Math.min(500, totalMatching) || 1;
    const data = await apiPost('/api/criteria/tracks', GM.libCriteria.requestBody({page: 1, page_size: pageSize}));
    data.tracks.forEach(t => trackCache.set(t.id, t));
    const upcoming = data.tracks.map(t => t.id).filter(tid => tid !== id);
    const element = {...(GM.libCriteria.queueElement() || {kind: 'filter', label: 'All tracks', spec: {}}), key: `${Date.now()}-${id}`};
    await GM.queue.replace(upcoming, {source: 'browse', history: true, element});   // a fresh list: the old played history goes too
    await GM.queue.playNow(id, {source: 'browse', element});
  }catch(err){
    console.warn('Could not load filter matches into the queue:', err);
  }
  togglePlayTrack(id);
}

// ---------------- Queue all filter matches ----------------
// Fetches every track id matching the current filter/search/sort (not just the
// loaded page) in one request and adds them to the backend Queue.
const queueAllMatchesBtn = document.getElementById('queueAllMatches');
const queueAllMatchesOverlay = document.getElementById('queueAllMatchesOverlay');
const queueAllMatchesMessage = document.getElementById('queueAllMatchesMessage');
const queueAllMatchesCancel = document.getElementById('queueAllMatchesCancel');
const queueAllMatchesAdd = document.getElementById('queueAllMatchesAdd');
const queueAllMatchesReplace = document.getElementById('queueAllMatchesReplace');
let queueAllMatchesPendingIds = null;

async function fetchAllFilteredTrackIds(){
  const res = await apiPost('/api/criteria/track-ids', GM.libCriteria.requestBody({paged: false}));
  return res.ids;
}

function closeQueueAllMatchesPopup(){
  queueAllMatchesOverlay?.classList.remove('show');
}

function openQueueAllMatchesPopup(matchCount){
  if(!queueAllMatchesOverlay) return;
  queueAllMatchesMessage.textContent =
    `Add ${matchCount.toLocaleString()} filtered track${matchCount === 1 ? '' : 's'} to the queue.`;
  queueAllMatchesOverlay.classList.add('show');
}

async function queueAllFilteredTracks(clearFirst){
  queueAllMatchesBtn.disabled = true;
  queueAllMatchesAdd.disabled = true;
  queueAllMatchesReplace.disabled = true;
  const originalTitle = queueAllMatchesBtn.title;
  queueAllMatchesBtn.title = 'Adding…';
  closeQueueAllMatchesPopup();

  try{
    const ids = queueAllMatchesPendingIds || await fetchAllFilteredTrackIds();
    queueAllMatchesPendingIds = null;
    if(!ids.length) return;
    if(clearFirst) await GM.queue.clear({history: true});   // "Clear queue & add" starts over, played history included
    await GM.queue.add(ids, {source: 'browse', element: GM.libCriteria.queueElement() || {kind: 'filter', label: 'All tracks'}});
  } catch(err){
    console.warn('Could not queue filter matches:', err);
  } finally {
    queueAllMatchesPendingIds = null;
    queueAllMatchesBtn.disabled = false;
    queueAllMatchesAdd.disabled = false;
    queueAllMatchesReplace.disabled = false;
    queueAllMatchesBtn.title = originalTitle;
  }
}

queueAllMatchesBtn?.addEventListener('click', async ()=>{
  queueAllMatchesBtn.disabled = true;
  try{
    queueAllMatchesPendingIds = await fetchAllFilteredTrackIds();
    openQueueAllMatchesPopup(queueAllMatchesPendingIds.length);
  } catch(err){
    console.warn('Could not load filter matches:', err);
  } finally {
    queueAllMatchesPendingIds = null;
    queueAllMatchesBtn.disabled = false;
  }
});

queueAllMatchesCancel?.addEventListener('click', ()=>{
  queueAllMatchesPendingIds = null;
  closeQueueAllMatchesPopup();
});
queueAllMatchesOverlay?.addEventListener('click', e=>{
  if(e.target === queueAllMatchesOverlay) closeQueueAllMatchesPopup();
});
queueAllMatchesAdd?.addEventListener('click', ()=>queueAllFilteredTracks(false));
queueAllMatchesReplace?.addEventListener('click', ()=>queueAllFilteredTracks(true));
document.addEventListener('keydown', e=>{
  if(e.key === 'Escape' && queueAllMatchesOverlay?.classList.contains('show')) closeQueueAllMatchesPopup();
});
