// Artist screen: "Not in your library". YouTube Music discography minus the albums already owned, each with Download.
(function(){
  const GM = window.GM;
  const PAGE = 12;
  const norm = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, 'and').replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');

  const note = (el, text) => el.replaceChildren(GM.h('p', {class: 'missing-note', text}));

  // Only an exact name match is trusted: a near match would list another artist's albums.
  async function find(artist){
    const dl = GM.downloads;
    const hit = (await dl.searchArtists(artist)).find(a => norm(a.name) === norm(artist));
    if(!hit) return null;
    const list = ((await dl.artistAlbums(hit.id)).albums || []);
    if(!list.length) return [];
    const owned = await dl.ownedAlbums(artist, list.map(a => a.title));
    return list.filter(a => !owned[a.title]);
  }

  async function download(btn, artist, album){
    btn.disabled = true;
    btn.classList.add('is-busy');
    try{
      const link = await GM.downloads.albumLink(album.id);
      const facts = [link.year || album.year, link.track_count ? `${link.track_count} tracks` : ''].filter(Boolean).join(', ');
      const ok = await GM.ui.confirm({title: 'Download this album?', confirmLabel: 'Download',
        message: GM.escapeHtml(`${link.artist || artist}: ${link.title || album.title}${facts ? ` (${facts})` : ''}`)});
      if(ok){
        await GM.downloads.enqueue(link.url, {artist, album: album.title});
        btn.classList.remove('is-busy');
        btn.classList.add('is-queued');
        btn.textContent = '✓';
        btn.title = 'Queued';
        btn.setAttribute('aria-label', 'Queued');
        GM.ui.toast('Added to Downloads.');
        return;
      }
    }catch(err){
      GM.ui.toast(`Couldn't download: ${(err && err.message) || 'unknown error'}`, {kind: 'error'});
    }
    btn.disabled = false;
    btn.classList.remove('is-busy');
  }

  function card(artist, a){
    const btn = GM.h('button', {type: 'button', class: 'missing-download', html: GM.ui.icons.download,
      title: `Download ${a.title}`, 'aria-label': `Download ${a.title}`});
    btn.addEventListener('click', () => download(btn, artist, a));
    const caption = GM.h('div', {class: 'album-card-title', title: a.title},
      GM.h('span', {class: 'album-card-title-text', text: a.title}),
      a.year ? GM.h('span', {class: 'album-card-year', text: `(${a.year})`}) : null);
    return GM.h('div', {class: 'missing-card'},
      GM.h('div', {class: 'missing-cover'},
        GM.h('img', {class: 'missing-art', src: a.thumb || '', alt: '', loading: 'lazy', referrerpolicy: 'no-referrer'}), btn),
      GM.h('div', {class: 'album-card-info'}, caption));
  }

  GM.artistMissing = async function(el, artist){
    note(el, 'Looking up the discography…');
    try{
      const rows = await find(artist);
      if(rows === null) return note(el, 'No exact artist match on YouTube Music. Try the album search in Downloads.');
      if(!rows.length) return note(el, 'No missing albums found.');
      const grid = GM.h('div', {class: 'missing-grid'});
      grid.append(...rows.slice(0, PAGE).map(a => card(artist, a)));
      el.replaceChildren(grid);
      if(rows.length > PAGE){
        const more = GM.h('button', {type: 'button', class: 'chip', text: `Show all ${rows.length}`});
        more.addEventListener('click', () => { grid.append(...rows.slice(PAGE).map(a => card(artist, a))); more.remove(); });
        el.append(more);
      }
    }catch(err){
      note(el, `Couldn't load the discography: ${(err && err.message) || 'unknown error'}`);
    }
  };
})();
