// Live library refresh. The server reloads its library cache whenever a Navidrome scan finishes (after an import,
// a tag write, or a scan started anywhere) and announces it; downloads.js turns the WebSocket events into the
// DOM events handled here:
//   gm:library-refreshing / gm:library-refreshed / gm:library-refresh-failed
// This file updates the Library tab, the header reload button and the toast. The Albums view listens for
// gm:library-refreshed itself while it is mounted.
//
// Gotcha: tracks that are selected or have staged genre edits are kept in trackCache, because staging and
// "isolate selected" read them from there; only the other entries are dropped, and the page re-fetch refills
// the visible ones.
(function(){
  const GM = window.GM;
  const btns = ['reloadLibraryBtn', 'reloadLibraryHeaderBtn'].map(id => document.getElementById(id)).filter(Boolean);

  const setBusy = on => {
    btns.forEach(btn => {
      btn.classList.toggle('is-busy', on);
      if(on) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy');
    });
  };

  function refreshLibraryView(){
    for(const id of Array.from(trackCache.keys())){
      if(!selected.has(id) && !pending.has(id)) trackCache.delete(id);
    }
    genreCounts = null;          // the genre browser re-fetches the next time it opens
    renderSilent = true;
    return render();
  }

  function summary(d){
    const parts = [];
    if(d.added_tracks) parts.push(`${d.added_tracks} new ${d.added_tracks === 1 ? 'track' : 'tracks'}`);
    if(d.added_albums) parts.push(`${d.added_albums} new ${d.added_albums === 1 ? 'album' : 'albums'}`);
    if(d.removed_tracks) parts.push(`${d.removed_tracks} removed`);
    return parts.join(', ');
  }

  document.addEventListener('gm:library-refreshing', () => setBusy(true));
  document.addEventListener('gm:library-refresh-failed', ev => {
    setBusy(false);
    if(GM.ui && GM.ui.toast) GM.ui.toast(`Could not reload the library: ${(ev.detail && ev.detail.error) || 'unknown error'}. Use the reload button to retry.`, {kind: 'error', ms: 9000, source: 'Library', title: 'Could not reload the library', detail: `${(ev.detail && ev.detail.error) || 'Unknown error'}. Use the reload button to retry.`});
  });
  document.addEventListener('gm:library-refreshed', ev => {
    const d = ev.detail || {};
    setBusy(false);
    if(d.changed === false) return;
    (d.removed_ids || []).forEach(id => { selected.delete(id); trackCache.delete(id); });   // gone from the library (moved by beets)
    refreshLibraryView();
    const text = summary(d);
    // Not for the load right after the app starts (everything would be "new") nor for one you asked for.
    if(text && d.reason !== 'manual' && d.reason !== 'startup' && GM.ui && GM.ui.toast){
      const items = (d.added_album_list || []).map(a => ({
        title: `${GM.albumName(a.album)}${a.year ? ` (${a.year})` : ''}`, sub: a.artist,
        art: a.track_id ? `/api/tracks/${encodeURIComponent(a.track_id)}/cover?size=96` : '',
      }));
      GM.ui.toast(`Library updated: ${text}.`, {
        kind: 'ok', source: 'Library', title: 'Library updated', detail: `${text}.`, items,
        action: d.added_albums ? {label: 'Albums', onClick: () => { if(GM.router) GM.router.navigateTo('albums'); else location.hash = '#albums'; }} : undefined,
      });
    }
  });
})();
