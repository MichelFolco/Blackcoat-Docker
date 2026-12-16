// static/js/shared/playlist-picker.js
// "Add to playlist": a small popover listing the account's own regular (static) playlists. Smart playlists fill
// themselves and other users' playlists are read-only, so neither is listed.
// A "New playlist…" row on top creates a regular playlist holding the tracks being added (this is the app's only way to make one).
// Order: playlists you added to most recently first (newest use on top), then the rest A to Z. The recency list is
// per device (localStorage) like the app's other view state.
//
//   GM.playlistPicker.open({anchor, getTrackIds})   open the picker under `anchor`; getTrackIds() returns the ids to add
//   GM.playlistPicker.button({getTrackIds, size, class, disabled})   a glyph-only icon button that opens it
(function(){
  window.GM = window.GM || {};
  const ui = GM.ui, h = GM.h;
  const RECENT_KEY = 'gm.playlistRecent';
  const RECENT_MAX = 50;
  const CACHE_MS = 20000;
  let cache = null;      // {at, lists}

  // Playlist glyph: list lines + a music note. (The queue's "add" glyph is lines + a plus; the two must not look alike.)
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h11M3 11h7M3 16h5"/><circle cx="16" cy="18" r="2.5"/><path d="M18.5 18V8l3 1.5"/></svg>';
  ui.icons = Object.assign(ui.icons || {}, { playlistAdd: ICON });

  function recent(){
    try{ const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(v) ? v : []; }catch(_){ return []; }
  }
  function remember(id){
    try{ localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recent().filter(x => x !== id)].slice(0, RECENT_MAX))); }catch(_){}
  }
  function sorted(lists){
    const rank = new Map(recent().map((id, n) => [id, n]));
    const used = lists.filter(p => rank.has(p.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
    const rest = lists.filter(p => !rank.has(p.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, {sensitivity: 'base'}));
    return used.concat(rest);
  }
  async function load(force){
    if(!force && cache && Date.now() - cache.at < CACHE_MS) return cache.lists;
    const data = await GM.api.get('/api/playlists');
    const lists = (data.playlists || []).filter(p => p.mine && !p.smart);
    cache = {at: Date.now(), lists};
    return lists;
  }

  function open({anchor, getTrackIds}){
    const body = h('div', {class: 'playlist-pick'}, h('div', {class: 'view-menu-title', text: 'Add to playlist'}));
    const list = h('div', {class: 'playlist-pick-list'}, h('div', {class: 'playlist-pick-note', text: 'Loading…'}));
    body.append(list);
    const pop = ui.popover({anchor, content: body, toggle: false, align: 'right',
      onClose: () => setTimeout(() => pop.destroy(), 0)});
    pop.el.classList.add('playlist-picker');
    pop.open();

    async function add(p, row){
      const ids = (getTrackIds() || []).filter(Boolean);
      if(!ids.length){ ui.toast('Nothing is playing.', {kind: 'error'}); return; }
      row.disabled = true;
      try{
        const r = await GM.api.post(`/api/playlists/${encodeURIComponent(p.id)}/tracks`, {track_ids: ids});
        const added = r && typeof r.added === 'number' ? r.added : ids.length, skipped = (r && r.skipped) || 0;   // duplicates are refused by the server
        remember(p.id);
        if(cache){ const hit = cache.lists.find(x => x.id === p.id); if(hit) hit.song_count = (hit.song_count || 0) + added; }
        ui.toast(skipped ? `Added ${added} to “${p.name}”; ${skipped} already in it.` : `Added to “${p.name}”.`, {kind: 'ok'});
        pop.close();
      }catch(err){
        row.disabled = false;
        ui.toast(err.message || "Couldn't add to the playlist.", {kind: 'error'});
      }
    }

    async function create(row){
      const ids = (getTrackIds() || []).filter(Boolean);
      if(!ids.length){ ui.toast('Nothing is selected.', {kind: 'error'}); return; }
      pop.close();                                   // the name prompt is a modal; the popover would sit under it
      const name = await ui.prompt({title: 'New playlist', label: ids.length === 1 ? 'Name (1 track)' : `Name (${ids.length.toLocaleString()} tracks)`,
        placeholder: 'Playlist name', confirmLabel: 'Create'});
      if(!name) return;
      try{
        const r = await GM.api.post('/api/playlists', {name, public: false, track_ids: ids});
        remember(r.playlist.id);
        cache = null;                                // the new playlist must show in the next picker
        const n = r.track_count || 0, skipped = r.skipped || 0;
        ui.toast(`Created “${r.playlist.name}” with ${n.toLocaleString()} ${n === 1 ? 'track' : 'tracks'}${skipped ? ` (${skipped} repeated ${skipped === 1 ? 'track' : 'tracks'} left out)` : ''}.`, {
          kind: 'ok',
          action: {label: 'Open', onClick: () => { if(GM.viewState) GM.viewState.set('playlists', {activeId: r.playlist.id}); location.hash = '#playlists'; }},
        });
      }catch(err){
        ui.toast(err.message || "Couldn't create the playlist.", {kind: 'error'});
      }
    }

    const newRow = h('button', {type: 'button', class: 'playlist-pick-row playlist-pick-new', title: 'Create a regular playlist with these tracks'},
      h('span', {class: 'playlist-pick-name', text: '+ New playlist…'}));
    newRow.addEventListener('click', () => create(newRow));
    body.insertBefore(newRow, list);

    load(true).then(lists => {
      list.innerHTML = '';
      if(!lists.length){
        list.append(h('div', {class: 'playlist-pick-note', text: 'No regular playlists yet.'}));
      } else {
        sorted(lists).forEach(p => {
          const row = h('button', {type: 'button', class: 'playlist-pick-row', title: p.name},
            h('span', {class: 'playlist-pick-name', text: p.name}),
            h('span', {class: 'playlist-pick-count', text: String(p.song_count || 0)}));
          row.addEventListener('click', () => add(p, row));
          list.append(row);
        });
      }
      pop.reposition();
    }).catch(err => {
      list.innerHTML = '';
      list.append(h('div', {class: 'playlist-pick-note', text: err.message || "Couldn't load the playlists."}));
      pop.reposition();
    });
    return pop;
  }

  function button({getTrackIds, size = 'sm', class: cls = '', disabled = false} = {}){
    const btn = ui.iconButton({icon: ICON, size, class: ('playlist-add-btn ' + cls).trim(), title: 'Add to playlist', disabled});
    btn.addEventListener('click', e => { e.stopPropagation(); open({anchor: btn, getTrackIds}); });
    return btn;
  }

  GM.playlistPicker = { open, button };
})();
