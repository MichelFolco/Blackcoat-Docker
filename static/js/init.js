// ---------------- Events ----------------
// Search, suggestions and filter pills live in filter-bar.js.

saveEditAsRule.addEventListener('click', async ()=>{
  // The Rule List stores Artist / Album / Genre "is" pills only; the button is disabled for any other filter.
  const legacyPills = GM.libCriteria.toLegacyPills();
  if(!legacyPills) return;
  if(!hasActiveFilter()){
    if(!confirm('No filter is currently set — this rule would match every track. Save it anyway?')) return;
  }
  // Ask for the name up front; cancelling aborts, so no rule is created.
  const name = await GM.ui.prompt({
    title: 'Save as Genre Rule',
    label: 'Rule name',
    placeholder: 'e.g. Tag ambient releases',
    confirmLabel: 'Save rule',
  });
  if(!name) return;
  await openRuleListPanel();
  if(!ruleListModule) return;
  await ruleListModule.createFromFilter(
    { search: filters.search, pills: legacyPills },
    [...addGenrePillsSet],
    [...removeGenrePillsSet],
    name
  );
});

// One click moves the four-state box forward: none/some -> whole page -> every filter match -> nothing.
// The current state is read from the box itself (data-state, kept by updateSelectionUI) BEFORE the native
// toggle is repainted, so the browser's own checked/unchecked flip never decides anything.
selectAllMobile.addEventListener('change', ()=>{
  const step = GM.ui.selectionBox.next(selectAllMobile.dataset.state);
  if(step === 'page'){
    currentPageIds.forEach(i=>selected.add(i));
    render();
  } else if(step === 'all'){
    updateSelectionUI();            // undo the native flip while the fetch runs
    window.selectAllFilterMatches();
  } else {
    selected.clear();
    render();
  }
});

clearSelectionInline.addEventListener('click', ()=>{
  selected.clear(); render();
});

function newRandomSeed(){
  if(window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function applySort(key, dir){
  const wasRandom = sortKey === 'random';
  sortKey = key;
  sortDir = dir;
  if(key === 'random' && !wasRandom) randomSeed = newRandomSeed();
  GM.libEdit.onSortPicked(key, dir);   // editing a playlist: the Library key replaces the playlist's first sort key
  syncViewMenu();
  currentPage = 1;
  persistGenresState();
  render();
}

// ---------------- View menu (sort · genre-tag visibility · queue all) ----------------
// One toolbar button opens a fixed popover. The button's own label shows the active sort, so the state stays
// visible while the menu is closed. The popover is fixed (not absolute) because the sticky toolbar scrolls.
const SORT_LABELS = { added:'Added', track:'Title', track_no:'Track #', artist:'Artist', album:'Album', year:'Year', rating:'Rating', plays:'Play count', popularity:'Popularity', album_added:'Album added', random:'Random' };
const NEWEST_FIRST = new Set(['added', 'album_added', 'rating', 'plays', 'popularity']); // these start descending (newest / best / most played first); the rest ascending
const sortMoreBtn = document.getElementById('sortMoreBtn');
const sortMoreSeg = document.getElementById('sortMoreSeg');
function setSortMoreOpen(open){
  sortMoreSeg.hidden = !open;
  sortMoreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  sortMoreBtn.classList.toggle('is-open', open);
  positionViewMenu();
}
sortMoreBtn.addEventListener('click', () => setSortMoreOpen(sortMoreSeg.hidden));

function syncViewMenu(){
  // Editing a playlist whose first sort key is not a Library key (play count, say): say so until a Library key is picked.
  const foreign = GM.libEdit.sortLabel();
  const isRandom = !foreign && sortKey === 'random';
  viewBtnLabel.textContent = foreign || SORT_LABELS[sortKey] || sortKey;
  viewBtnDir.textContent = foreign ? (GM.libEdit.sortDirLabel() || '') : isRandom ? '' : (sortDir === 1 ? '▲' : '▼');
  viewMenuBtn.title = foreign ? `${foreign}. Pick a sort below to replace it.`
    : isRandom ? 'Random order'
    : `Sort by ${viewBtnLabel.textContent}, ${sortDir === 1 ? 'ascending' : 'descending'}`;
  viewMenu.querySelectorAll('[data-sort]').forEach(b => b.classList.toggle('is-active', !foreign && b.dataset.sort === sortKey));
  if(sortMoreSeg.querySelector(`[data-sort="${sortKey}"]`) && sortMoreSeg.hidden) setSortMoreOpen(true); // an extra key is active: show it
  viewMenu.querySelectorAll('[data-dir]').forEach(b => {
    b.classList.toggle('is-active', !foreign && !isRandom && Number(b.dataset.dir) === sortDir);
    b.disabled = isRandom || !!foreign;
  });
  // Group by album is independent of the sort key; it is off-limits only while a saved playlist's rules are loaded.
  groupAlbumsBtn.setAttribute('aria-checked', groupAlbums ? 'true' : 'false');
  groupAlbumsBtn.disabled = GM.libEdit.active();
}

function positionViewMenu(){
  if(!viewMenu.classList.contains('show')) return;
  const r = viewMenuBtn.getBoundingClientRect();
  const w = viewMenu.offsetWidth;
  const left = Math.max(12, Math.min(r.right - w, window.innerWidth - w - 12));
  viewMenu.style.left = left + 'px';
  viewMenu.style.top = (r.bottom + 6) + 'px';
}

function setViewMenuOpen(open){
  viewMenu.classList.toggle('show', open);
  viewMenuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if(open) positionViewMenu();
}

viewMenuBtn.addEventListener('click', e=>{
  e.stopPropagation();
  setViewMenuOpen(!viewMenu.classList.contains('show'));
});
viewMenu.addEventListener('click', e=>{
  if(e.target.closest('#selectPageMenuBtn')){
    setViewMenuOpen(false);
    window.selectAllFilterMatches(); // every match across all pages, not just the visible page
    return;
  }
  const sortBtn = e.target.closest('[data-sort]');
  if(sortBtn){
    const key = sortBtn.dataset.sort;
    if(key === 'random') randomSeed = newRandomSeed();
    applySort(key, NEWEST_FIRST.has(key) ? -1 : 1);
    return;
  }
  const dirBtn = e.target.closest('[data-dir]');
  if(dirBtn){ applySort(sortKey, Number(dirBtn.dataset.dir)); return; }
  if(e.target.closest('#groupAlbumsBtn')){
    groupAlbums = !groupAlbums;
    syncViewMenu();
    currentPage = 1;
    persistGenresState();
    render();
    return;
  }
  if(e.target.closest('#saveSmartPlaylistMenuBtn')){ setViewMenuOpen(false); GM.libCriteria.openSave(); return; }
  if(e.target.closest('#queueAllMatches')) setViewMenuOpen(false); // table.js opens its own dialog
});
document.addEventListener('click', e=>{
  if(!viewMenu.classList.contains('show')) return;
  if(!viewMenu.contains(e.target) && !viewMenuBtn.contains(e.target)) setViewMenuOpen(false);
});
document.addEventListener('keydown', e=>{
  if(e.key === 'Escape' && viewMenu.classList.contains('show')){ setViewMenuOpen(false); viewMenuBtn.focus(); }
});
window.addEventListener('resize', positionViewMenu);
window.addEventListener('scroll', positionViewMenu, { passive:true });

// ---------------- Genre-tag visibility (phone layout) ----------------
// Now stored in the unified view-state store. A one-time migration reads the
// legacy `gm.hideGenrePills` key (which used the opposite polarity: "1" meant
// hidden) into `viewState.genres.hideGenrePills`, then removes the old key
// so it can't drift out of sync. Runs before the initial setGenreTagsVisible()
// call below, so the restored value is what the UI reflects on boot.
(function migrateGenreTagsPersistence(){
  const LEGACY_KEY = 'gm.hideGenrePills';
  if(!window.GM || !window.GM.viewState) return;
  let legacy = null;
  try{ legacy = localStorage.getItem(LEGACY_KEY); }catch(_){ legacy = null; }
  if(legacy === null) return; // nothing to migrate (fresh install or already migrated)
  const hidden = legacy === '1';
  window.GM.viewState.set('genres', { hideGenrePills: hidden });
  try{ localStorage.removeItem(LEGACY_KEY); }catch(_){}
})();

function setGenreTagsVisible(visible, persist){
  document.body.classList.toggle('hide-genre-pills', !visible);
  toggleGenreTagsBtn.setAttribute('aria-checked', visible ? 'true' : 'false');
  if(persist && window.GM && window.GM.viewState){
    window.GM.viewState.set('genres', { hideGenrePills: !visible });
  }
}
toggleGenreTagsBtn.addEventListener('click', ()=>{
  setGenreTagsVisible(document.body.classList.contains('hide-genre-pills'), true);
});
{
  let hidden = false;
  if(window.GM && window.GM.viewState){
    hidden = !!window.GM.viewState.get('genres').hideGenrePills;
  }
  setGenreTagsVisible(!hidden, false);
}

// Toolbar height → --sticky-tools-h (phone scroll offset for "scroll current track into view"). It changes with
// the filter ribbon and the pending strip, so it is measured rather than hard-coded.
if(window.ResizeObserver){
  new ResizeObserver(()=>{
    document.documentElement.style.setProperty('--sticky-tools-h', stickyTools.offsetHeight + 'px');
  }).observe(stickyTools);
}

// App header height → --header-h. On desktop the header is pinned and the filter toolbar pins right under it.
const appHeader = document.querySelector('body > header');
if(appHeader && window.ResizeObserver){
  new ResizeObserver(()=>{
    document.documentElement.style.setProperty('--header-h', appHeader.offsetHeight + 'px');
  }).observe(appHeader);
}

// Only the main Genre Manager track table owns the page-level sort state.
// The Genre Browser has its own independent column sorting.
document.querySelectorAll('.tracks-table th.sortable').forEach(th=>{
  th.addEventListener('click', ()=>{
    const key = th.dataset.key;
    applySort(key, sortKey === key ? sortDir * -1 : 1);
  });
});

// Sync the View button and menu with the (possibly restored) sort on load.
syncViewMenu();

// Add / Remove genre pill fields: static/js/genre-edit.js

commitBtn.addEventListener('click', async ()=>{
  const changes = [...pending.entries()]
    .filter(([id,p]) => p.add.size>0 || p.remove.size>0 || p.tags?.size>0)
    .map(([id,p]) => ({
      track_id: id,
      add: [...p.add],
      remove: [...p.remove],
      tags: Object.fromEntries(p.tags || [])
    }));
  if(changes.length === 0) return;

  commitBtn.disabled = true;
  // The label stays put; a thin progress bar runs along the button's bottom edge while it works (.is-busy).
  commitBtn.classList.add('is-busy');
  commitBtn.setAttribute('aria-busy', 'true');

  // The selection is the set that was edited: a save that went through completely ends it; a partial save narrows it to the
  // tracks that failed (so a retry needs no reselecting); a save that threw leaves it alone.
  let committed = null;      // null = nothing was saved, otherwise the failed track ids ([] = everything went through)
  try{
    const { results, navidrome_scan } = await apiPost('/api/tracks/commit', { changes });
    const failures = results.filter(r=>!r.success);
    results.filter(r=>r.success).forEach(r=> pending.delete(r.id));
    committed = failures.map(f=>f.id);

    if(failures.length > 0){
      const lines = failures.slice(0,5).map(f=>`Track ${f.id}: ${f.error}`).join('\n');
      const more = failures.length > 5 ? `\n…and ${failures.length-5} more` : '';
      alert(`${results.length - failures.length} of ${results.length} written.\n\nFailed:\n${lines}${more}`);
    }
    if(navidrome_scan && navidrome_scan.triggered === false){
      // Auto-scan is on but the trigger itself failed — don't let this look
      // like the commit failed, just let them know the file edits are safe
      // and the scan needs to happen manually.
      alert(`Files were updated, but the Navidrome auto-scan couldn't be triggered: ${navidrome_scan.error}`);
    }
  } catch(err){
    alert(`Writing to the files failed: ${err.message}`);
  } finally{
    commitBtn.disabled = false;
    commitBtn.classList.remove('is-busy');
    commitBtn.removeAttribute('aria-busy');
  }

  await populateFilterOptions(true);
  genreCounts = null; // library changed — force a fresh fetch next time the genre panel opens
  resetGenreEditFields(); // committed pills no longer reflect any staged state
  if(committed){
    selected.clear();
    committed.forEach(id=>selected.add(id));
  }
  render();
});

discardBtn.addEventListener('click', ()=>{
  pending.clear();
  resetGenreEditFields();
  render();
});

// ---------------- Mass tag editor launcher ----------------
const pillToggleBtn = document.getElementById('pillToggleBtn');
pillToggleBtn.addEventListener('click', ()=>{
  if(selected.size === 0) return;
  openTagEditPanel();
});

// ---------------- Keyboard shortcuts: Navigation actions ----------------
// GM.keybinds (static/js/keybinds.js) dispatches a "gm:keybind" DOM event
// for every action in its catalogue; player.js only listens for player.*
// ids, so the Navigation group needs its own bridge here. Routing itself
// is just location.hash (see router.js) — no need to reach into it.
document.addEventListener('gm:keybind', e=>{
  const id = e.detail && e.detail.id;
  if(!id) return;
  // Phone: the Queue key is the player drawer's toggle (same as its tab on the player's top edge); there is no Queue page.
  if(id === 'ui.queue' && window.matchMedia('(max-width: 700px)').matches && window.GM.queueTray){
    window.GM.queueTray.toggle();
    return;
  }
  if(id === 'ui.audiomuse' && !window.GM.capabilities?.has('audiomuse')) return;
  // Going to a tab (or back to the last screen) must not leave the Now Playing sheet covering it.
  if(/^ui\.(albums|artists|genres|queue|downloads|playlists|audiomuse|foryou|discover|cycleExplore|cycleLibrary|cyclePlaylists|lastView)$/.test(id)){
    if(typeof window.collapseNowPlaying === 'function') window.collapseNowPlaying();
    if(window.GM.detail) window.GM.detail.closeAll();   // all the way out, not one step back
    if(window.GM.visualizer) window.GM.visualizer.close();
  }
  switch(id){
    case 'ui.genres':
    case 'ui.queue':
    case 'ui.downloads':
    case 'ui.playlists':
    case 'ui.albums':
    case 'ui.artists':
    case 'ui.audiomuse':
    case 'ui.foryou':
    case 'ui.discover':
      location.hash = '#' + id.slice(3);
      break;
    case 'ui.cycleExplore':
    case 'ui.cycleLibrary':
    case 'ui.cyclePlaylists':
      if(window.GM.router) window.GM.router.cycleGroup(id.slice(8).toLowerCase());
      break;
    case 'nav.panel':
      if(window.GM.router) window.GM.router.toggleNav();
      break;
    case 'ui.lastView':
      if(window.GM && window.GM.router) window.GM.router.navigateLastView();
      break;
    case 'ui.selectPage':
    case 'ui.selectAllMatches': {
      // Both are toggles: Shift+A alternates page / none, Ctrl+Shift+A alternates every match / none.
      const all = id === 'ui.selectAllMatches';
      const view = window.GM && window.GM.router ? window.GM.router.getCurrentView() : null;
      if(view === 'genres'){
        (all ? window.toggleSelectAllMatches : window.toggleSelectPage)();
      } else if(view === 'albums' && window.GM.albums){
        const fn = all ? window.GM.albums.toggleAllMatches : window.GM.albums.togglePage;
        if(typeof fn === 'function') fn();
      } else if(view === 'artists' && window.GM.artists){
        const fn = all ? window.GM.artists.toggleAllMatches : window.GM.artists.togglePage;
        if(typeof fn === 'function') fn();
      }
      break;
    }
    case 'ui.settings':
      openSettingsModal();
      break;
    case 'library.saveSmartPlaylist':
      if(window.GM.router && window.GM.router.getCurrentView() === 'genres') GM.libCriteria.openSave();
      break;
    case 'ui.focusSearch': {
      // Albums / Artists have their own search box in their toolbar; everywhere else goes to the Library's.
      const view = window.GM && window.GM.router ? window.GM.router.getCurrentView() : null;
      const own = (view === 'albums' || view === 'artists') ? document.querySelector('#view-root .search-box input') : null;
      if(own){ own.focus(); own.select(); break; }
      if(location.hash && location.hash !== '#genres') location.hash = '#genres';
      requestAnimationFrame(()=> searchInput.focus());
      break;
    }
    // ui.closeOverlay is handled directly inside keybinds.js — it needs to
    // win over a user rebind, so it never goes through this dispatch.
  }
});

// ---------------- Init ----------------

loadAppVersion();
GM.libEdit.restore();   // a reload during an edit brings the banner back before the first list request
syncViewMenu();
GM.libEdit.verify();    // and ends the edit if the playlist was deleted meanwhile
populateFilterOptions();
// The field catalogue is checked against the saved pills before the first list request, so a pill the server would
// refuse is dropped instead of failing every request. Without a catalogue (settings not configured) the list's own
// error state explains what is missing.
GM.criteria.load().catch(() => null).then(async () => {
  if(GM.libCriteria.pruneUnknown()) persistGenresState();
  if(GM.libCriteria.usesPlaylists()) await GM.criteria.loadPlaylists().catch(() => null);   // "in playlist" pills show names
  refreshFilterUI();
  render();
});
