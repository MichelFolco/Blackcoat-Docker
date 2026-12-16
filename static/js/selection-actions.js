// The Genre Manager's selection line: the standard play / shuffle / add-to-queue set acting on the selected TRACKS, and the
// keyboard toggles for the selection (select page / select all matches).
(function(){
  const { ui } = window.GM;
  const tools = document.querySelector('#bulkBar .results-tools');
  if(!tools) return;

  // The standard play / shuffle / add-to-queue set (GM.controls.playActions), same as every other page.
  const playSet = GM.controls.playActions({ onPlay: () => playSelected(false), onShuffle: () => playSelected(true), onQueue: () => queueSelected(), disabled: true });
  tools.append(playSet);

  // Add the selection to a regular playlist, or make a new one from it (the picker's first row). Icon only on phones.
  const plBtn = GM.h('button', {type: 'button', class: 'ui-btn ui-btn--tint bulk-playlist-btn', id: 'bulkPlaylistBtn',
    title: 'Add the selected tracks to a playlist, or create a new playlist from them', 'aria-label': 'Add selected tracks to a playlist'});
  plBtn.innerHTML = `<span class="toolbar-btn-icon" aria-hidden="true">${ui.icons.playlistAdd}</span><span class="toolbar-btn-label">Playlist</span>`;
  plBtn.addEventListener('click', e => { e.stopPropagation(); GM.playlistPicker.open({anchor: plBtn, getTrackIds: () => [...selected]}); });
  tools.append(plBtn);

  const plural = n => `${n.toLocaleString()} track${n === 1 ? '' : 's'}`;

  // The play set is only live while something is selected.
  function sync(){
    playSet.setDisabled(selected.size === 0);
    plBtn.disabled = selected.size === 0;
  }
  window.syncSelectionActions = sync;   // table.js::updateSelectionUI calls this after every selection/match-count change

  // Every track in the current filter, across pages (same filters and sort as the table).
  async function selectAllMatches(){
    if(!totalMatching) return;
    try{
      for(let p = 1; p <= Math.ceil(totalMatching / 500); p++){
        const data = await apiPost('/api/criteria/tracks', GM.libCriteria.requestBody({ page: p, page_size: 500 }));
        data.tracks.forEach(t => { trackCache.set(t.id, t); selected.add(t.id); });
      }
      render();
    }catch(err){
      console.warn('Could not select all matches:', err);
      ui.toast("Couldn't select every match.", { kind: 'error' });
    }
  }

  // Keyboard toggles (init.js routes ui.selectPage / ui.selectAllMatches here): each one alternates between
  // "select" and "select none" for its scope, judged from the current selection.
  window.selectAllFilterMatches = selectAllMatches;
  window.toggleSelectPage = function(){
    const allOnPage = currentPageIds.length > 0 && currentPageIds.every(id => selected.has(id));
    if(allOnPage) currentPageIds.forEach(id => selected.delete(id));
    else currentPageIds.forEach(id => selected.add(id));
    render();
  };
  window.clearLibrarySelection = function(){ if(selected.size){ selected.clear(); render(); } };   // the router calls it when the Library tab is left
  window.toggleSelectAllMatches = function(){
    if(totalMatching > 0 && selected.size >= totalMatching){ selected.clear(); render(); }
    else selectAllMatches();
  };

  async function queueSelected(){
    const ids = [...selected];
    if(!ids.length) return;
    // `selected` is in click order; queue in the table's order instead (album sort = albums in order, tracks 1..N).
    const order = { source: 'selection', sort: sortKey, sortDir: sortDir === 1 ? 'asc' : 'desc', ...(sortKey === 'random' && randomSeed ? { random_seed: randomSeed } : {}) };
    if(GM.queue.tooMany(ids.length)) return;
    if(totalMatching > 1 && ids.length >= totalMatching) order.element = GM.libCriteria.queueElement();   // every match = the filter
    // Appending asks first (clear and add, or append).
    try{
      await GM.queue.add(ids, order);
      ui.toast(`Added ${plural(ids.length)} to the queue.`);
    }catch(err){
      console.warn('Queue update failed:', err);
      ui.toast("Couldn't update the queue.", { kind: 'error' });
    }
  }

  // Clear the queue and play the selection: in the table's order (or shuffled), starting at once.
  async function playSelected(shuffle){
    const ids = [...selected];
    if(!ids.length || GM.queue.tooMany(ids.length)) return;
    playSet.setDisabled(true);
    try{
      const res = await GM.queue.playIds(ids, { element: totalMatching > 1 && ids.length >= totalMatching ? GM.libCriteria.queueElement() : null, source: 'selection', shuffle, sort: sortKey, sortDir: sortDir === 1 ? 'asc' : 'desc', randomSeed: sortKey === 'random' ? randomSeed : '' });
      if(res && res.started_track) GM.player.startTrack(res.started_track);
    }catch(err){
      console.warn('Could not play the selection:', err);
      ui.toast("Couldn't play the selection.", { kind: 'error' });
    }finally{
      playSet.setDisabled(selected.size === 0);
    }
  }

  sync();
})();
