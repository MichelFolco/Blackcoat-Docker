// NO MATCH folder browser. Classic script; attaches GM.nomatchBrowser {open, close}.
//
// Browse the NO MATCH folder one level at a time. A folder row offers:
//   Move   -> into <music folder>/<Artist>/<Album> (names editable), then added to beets in place without matching;
//             a destination that already exists asks: Merge, Overwrite, Rename or Cancel, with its files listed
//   Match  -> the manual beets review for that folder only (the review panel opens)
//   Delete -> removes the folder for good (confirmed, with its file count and size)
// One folder at a time, no bulk actions. Backend: /api/downloads/nomatch/*. Replaces the old "Review unmatched" button.
(function(){
  const GM = window.GM, h = GM.h, ui = GM.ui;
  const API = '/api/downloads';
  const enc = encodeURIComponent;
  let modal = null;

  const fmtSize = n => {
    if(!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB']; let i = 0, v = n;
    while(v >= 1024 && i < u.length - 1){ v /= 1024; i++; }
    return (i ? v.toFixed(v >= 100 ? 0 : 1) : v) + ' ' + u[i];
  };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
  const ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

  function fileList(files, total, limit = 8){
    const box = h('div', {class: 'nmb-files'});
    files.slice(0, limit).forEach(f => box.append(h('div', {class: 'nmb-file'}, h('span', {class: 'nmb-file-name', text: f.name}), h('span', {class: 'nmb-file-size', text: fmtSize(f.size)}))));
    if(total > limit) box.append(h('div', {class: 'nmb-file nmb-file--more', text: `+ ${(total - limit).toLocaleString()} more`}));
    return box;
  }

  function close(){ if(modal){ const m = modal; modal = null; m.close(); } }

  function open(){
    if(modal) return;
    let path = '';
    let busy = false;

    const crumbs = h('nav', {class: 'plimg-crumbs nmb-crumbs', 'aria-label': 'Folder'});
    const banner = h('div', {class: 'nmb-banner'});
    const list = h('div', {class: 'nmb-list', role: 'list'});
    const loose = h('div', {class: 'nmb-loose'});
    const note = h('p', {class: 'sp-hint', text: 'Folders beets could not match.'});
    const body = h('div', {class: 'nmb'}, banner, crumbs, note, list, loose);
    const closeBtn = ui.button({label: 'Close', onClick: close});
    const m = ui.modal({title: 'No match', body, buttons: [closeBtn], wide: true, onClose: () => { modal = null; }});
    modal = m;

    const dl = () => GM.downloads;
    const reload = () => load(path);
    const touchCounts = () => { if(dl() && dl().refreshNomatchCount) dl().refreshNomatchCount(); };

    function paintBanner(){
      banner.innerHTML = '';
      const st = dl() && dl().get();
      if(st && st.review){
        banner.append(h('span', {text: 'A beets review is open, so moving, matching and deleting wait until it is finished.'}),
          ui.button({label: 'Open review', tone: 'soft', size: 'sm', onClick: () => { close(); if(GM.nomatchPanel) GM.nomatchPanel.open(); }}));
      }
      banner.hidden = !banner.childElementCount;
    }

    async function load(p){
      list.innerHTML = ''; loose.innerHTML = '';
      list.append(h('div', {class: 'nmb-empty', text: 'Loading…'}));
      let data;
      try{ data = await GM.api.get(`${API}/nomatch/browse?path=${enc(p)}`); }
      catch(err){ list.innerHTML = ''; list.append(h('div', {class: 'nmb-empty', text: err.message || 'Could not read the folder.'})); return; }
      if(!modal) return;
      path = data.path;
      paintBanner();
      paintCrumbs(data);
      list.innerHTML = '';
      if(!data.folders.length && !data.files.length){
        list.append(h('div', {class: 'nmb-empty', text: path ? 'This folder is empty.' : 'Nothing here. Everything beets could not match will show up in this list.'}));
      }
      data.folders.forEach(f => list.append(row(f)));
      if(data.files.length){
        loose.append(h('div', {class: 'nmb-loose-title', text: `${plural(data.files.length, 'loose audio file')} in this folder`}), fileList(data.files, data.files.length, 6));
      }
    }

    function paintCrumbs(data){
      crumbs.innerHTML = '';
      const parts = data.path ? data.path.split('/') : [];
      const crumb = (label, p, last) => {
        const b = h('button', {type: 'button', class: 'plimg-crumb' + (last ? ' is-current' : ''), text: label});
        if(last) b.disabled = true; else b.addEventListener('click', () => load(p));
        crumbs.append(b);
      };
      crumb('No match', '', !parts.length);
      parts.forEach((part, i) => { crumbs.append(h('span', {class: 'plimg-crumb-sep', 'aria-hidden': 'true', text: '›'})); crumb(part, parts.slice(0, i + 1).join('/'), i === parts.length - 1); });
    }

    function row(f){
      const name = f.has_subfolders
        ? h('button', {type: 'button', class: 'nmb-name nmb-name--link', title: 'Open', text: f.name})
        : h('span', {class: 'nmb-name', text: f.name});
      if(f.has_subfolders) name.addEventListener('click', () => load(f.path));
      const meta = [f.audio ? `${plural(f.audio, 'file')} · ${fmtSize(f.size)}` : 'no audio files'];
      if(f.has_subfolders) meta.push('contains folders');
      const info = h('div', {class: 'nmb-info'}, name, h('div', {class: 'nmb-meta', text: meta.join(' · ')}),
        f.note ? h('div', {class: 'nmb-note', text: f.note}) : null);
      const icon = h('span', {class: 'nmb-icon', 'aria-hidden': 'true'}); icon.innerHTML = ICON_FOLDER;
      const actions = h('div', {class: 'nmb-actions'});
      if(f.direct) actions.append(ui.button({label: 'Move…', tone: 'soft', size: 'sm', title: 'Move into the library', onClick: () => moveDialog(f)}));
      if(f.audio) actions.append(ui.button({label: 'Match', tone: 'soft', size: 'sm', title: 'Run the manual beets match for this folder', onClick: () => match(f)}));
      actions.append(ui.iconButton({icon: ui.icons.trash, tone: 'ghost', size: 'sm', hoverDanger: true, title: 'Delete this folder', 'aria-label': 'Delete ' + f.name, onClick: () => del(f)}));
      return h('div', {class: 'nmb-row', role: 'listitem'}, icon, info, actions);
    }

    async function match(f){
      try{
        await GM.api.post(`${API}/nomatch/match`, {path: f.path, client_id: dl().clientId || ''});
        close();
        if(GM.nomatchPanel) GM.nomatchPanel.open();
      }catch(err){ ui.toast(err.message || 'Could not start the review.', {kind: 'error'}); }
    }

    async function del(f){
      const ok = await ui.confirm({title: 'Delete this folder?',
        message: `Delete <strong>${esc(f.name)}</strong> with ${plural(f.audio, 'audio file')} (${fmtSize(f.size)})? It is removed for good, not sent to the recycle bin.`,
        confirmLabel: 'Delete', danger: true});
      if(!ok) return;
      try{
        const r = await GM.api.post(`${API}/nomatch/delete`, {path: f.path});
        ui.toast(`Deleted ${plural(r.files, 'file')}.`, {kind: 'ok'});
        touchCounts(); reload();
      }catch(err){ ui.toast(err.message || 'Could not delete the folder.', {kind: 'error'}); }
    }

    async function moveDialog(f, preset){
      let info;
      try{ info = await GM.api.get(`${API}/nomatch/describe?path=${enc(f.path)}`); }
      catch(err){ ui.toast(err.message || 'Could not read the folder.', {kind: 'error'}); return; }
      const field = (label, value) => {
        const input = h('input', {class: 'ui-input', type: 'text', value, autocomplete: 'off', spellcheck: 'false', 'aria-label': label});
        return {input, row: h('label', {class: 'dl-review-field'}, h('span', {class: 'dl-review-label', text: label}), input)};
      };
      const artist = field('Artist', (preset && preset.artist) || info.artist), album = field('Album', (preset && preset.album) || info.album);
      const dest = h('p', {class: 'sp-hint nmb-dest'});
      const paintDest = () => { dest.textContent = `Goes to: ${info.library.replace(/[\\/]+$/, '')}${info.library.includes('\\') ? '\\' : '/'}${artist.input.value.trim() || '…'}${info.library.includes('\\') ? '\\' : '/'}${album.input.value.trim() || '…'}`; };
      artist.input.addEventListener('input', paintDest); album.input.addEventListener('input', paintDest); paintDest();
      const form = h('div', {class: 'dl-review'}, artist.row, album.row, dest,
        h('p', {class: 'dl-review-note', text: `Names from the ${info.source}. The folder is moved as it is and added to beets without matching; the tags in the files are not changed.`}),
        h('div', {class: 'dl-review-label', text: `${plural(info.file_count, 'file')} · ${fmtSize(info.size)}`}), fileList(info.files, info.file_count));
      let sent = false;
      const cancel = ui.button({label: 'Cancel', onClick: () => mm.close()});
      const go = ui.button({label: 'Move', tone: 'primary', onClick: () => submit('')});
      const mm = ui.modal({title: 'Move into the library', body: form, buttons: [cancel, go]});
      artist.input.focus(); artist.input.select();
      [artist.input, album.input].forEach(i => i.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); submit(''); } }));

      async function submit(conflict){
        if(sent) return;
        const a = artist.input.value.trim(), b = album.input.value.trim();
        if(!a || !b){ ui.toast('Artist and Album are both needed.', {kind: 'error'}); return; }
        sent = true; go.disabled = true;
        try{
          const r = await GM.api.post(`${API}/nomatch/move`, {path: f.path, artist: a, album: b, conflict, client_id: dl().clientId || ''});
          if(r.status === 'conflict'){
            sent = false; go.disabled = false;
            const choice = await conflictDialog(r, a, b);
            if(choice === 'merge' || choice === 'overwrite') return submit(choice);
            if(choice === 'rename'){ album.input.value = r.suggested_album; paintDest(); album.input.focus(); album.input.select(); }
            return;
          }
          mm.close();
          const n = r.files || 0;
          if(r.beets && !r.beets.ok) ui.toast(`Moved ${plural(n, 'file')}, but beets could not add them: ${r.beets.note}`, {kind: 'error', ms: 12000});
          else ui.toast(`Moved ${plural(n, 'file')} to ${a} / ${b}.`, {kind: 'ok'});
          touchCounts(); reload();
        }catch(err){
          sent = false; go.disabled = false;
          ui.toast(err.message || 'Could not move the folder.', {kind: 'error'});
        }
      }
    }

    // The destination exists: show what is in it and let the person choose.
    function conflictDialog(r, a, b){
      return new Promise(resolve => {
        let done = false;
        const finish = v => { if(done) return; done = true; resolve(v); cm.close(); };
        const body = h('div', {class: 'dl-review'},
          h('p', {class: 'dl-review-note', text: `${a} / ${b} is already in the library with ${plural(r.existing.file_count, 'file')} (${fmtSize(r.existing.size)}):`}),
          fileList(r.existing.files, r.existing.file_count, 12),
          h('p', {class: 'dl-review-note', text: 'Merge adds files (name clashes get “(2)”). Overwrite deletes the existing folder permanently. Rename uses another album name.'}));
        const cancel = ui.button({label: 'Cancel', onClick: () => finish('cancel')});
        const rename = ui.button({label: 'Rename', onClick: () => finish('rename')});
        const merge = ui.button({label: 'Merge', tone: 'soft', onClick: () => finish('merge')});
        const over = ui.button({label: 'Overwrite', tone: 'danger-solid', onClick: () => finish('overwrite')});
        const cm = ui.modal({title: 'Already in the library', body, buttons: [cancel, rename, merge, over], onClose: () => { if(!done){ done = true; resolve('cancel'); } }});
        merge.focus();
      });
    }

    load('');
  }

  GM.nomatchBrowser = {open, close};
})();
