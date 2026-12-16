// Fanart.tv picker for the artist screen: GM.artistFanart(artist, onSaved).
(function(){
  const GM = window.GM, h = GM.h;
  const GROUPS = [['portrait', 'Portraits'], ['background', 'Backgrounds'], ['logo', 'Logos'], ['banner', 'Banners']];

  GM.artistFanart = function(artist, onSaved){
    const picked = new Set();
    const body = h('div', {class: 'fa-body'});
    const go = h('button', {type: 'button', class: 'fa-btn fa-btn--go', text: 'Download'});
    const shut = h('button', {type: 'button', class: 'fa-btn', text: 'Close'});
    const root = h('div', {class: 'fa-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Fanart.tv pictures'},
      h('div', {class: 'fa-panel'}, h('div', {class: 'fa-head'}, h('strong', {text: `Fanart.tv: ${artist}`}), shut), body, h('div', {class: 'fa-foot'}, go)));
    const sync = () => { go.disabled = !picked.size; go.textContent = picked.size ? `Download (${picked.size})` : 'Download'; };
    const say = text => body.replaceChildren(h('p', {text}));
    const close = () => { window.removeEventListener('keydown', onKey, true); root.remove(); };
    function onKey(e){
      if(e.key !== 'Escape' || GM.imageViewer.isOpen()) return;
      e.preventDefault(); e.stopImmediatePropagation(); close();
    }

    function tile(img){
      const pick = h('button', {type: 'button', class: 'fa-pick', 'aria-pressed': 'false', title: img.in_folder ? 'Already in folder' : 'Select'},
        h('img', {src: img.preview, alt: '', loading: 'lazy'}));
      pick.disabled = img.in_folder;
      pick.addEventListener('click', () => {
        const on = !picked.has(img.id);
        picked[on ? 'add' : 'delete'](img.id);
        pick.setAttribute('aria-pressed', String(on));
        sync();
      });
      const zoom = h('button', {type: 'button', class: 'fa-btn', text: 'View'});
      zoom.addEventListener('click', () => GM.imageViewer.open({images: [{src: img.url, alt: artist}], index: 0, title: artist}));
      const info = [img.in_folder ? 'In folder' : '', img.width && img.height ? `${img.width}×${img.height}` : '', Number(img.likes) ? `♥ ${img.likes}` : ''].filter(Boolean).join('  ');
      return h('div', {class: 'fa-tile'}, pick, h('div', {class: 'fa-meta'}, h('span', {text: info}), zoom));
    }

    function askId(){
      const input = h('input', {type: 'text', placeholder: 'MusicBrainz artist ID'});
      const find = h('button', {type: 'button', class: 'fa-btn', text: 'Find pictures'});
      find.addEventListener('click', () => load(input.value));
      say('No valid MusicBrainz ID for this artist. Paste one below.');
      body.append(input, find);
    }

    async function load(mbid){
      picked.clear(); sync(); say('Loading…');
      try{
        const d = await GM.api.get(`/api/fanart?artist=${encodeURIComponent(artist)}${mbid ? `&mbid=${encodeURIComponent(mbid)}` : ''}`);
        if(!d.mbid) return askId();
        if(!d.images.length) return say('Fanart.tv has no pictures for this artist.');
        body.replaceChildren();
        GROUPS.forEach(([key, label]) => {
          const list = d.images.filter(i => i.group === key);
          if(list.length) body.append(h('h4', {text: `${label} (${list.length})`}), h('div', {class: `fa-grid fa-grid--${key}`}, ...list.map(tile)));
        });
      }catch(e){ say(e.message || 'Could not load pictures.'); }
    }

    go.addEventListener('click', async () => {
      go.disabled = true; go.textContent = 'Downloading…';
      try{
        const r = await GM.api.post('/api/fanart/download', {artist, ids: [...picked]});
        GM.ui.toast(`${r.saved} saved${r.failed.length ? `, ${r.failed.length} failed` : ''}.`, r.failed.length ? {kind: 'error'} : {});
        close(); onSaved();
      }catch(e){ GM.ui.toast(e.message || 'Download failed.', {kind: 'error'}); sync(); }
    });
    shut.addEventListener('click', close);
    window.addEventListener('keydown', onKey, true);
    document.body.append(root);
    load();
  };
})();
