// Playlist picture dialog. Classic script; attaches to window.GM.playlistImage. Needs ui.js and core.js.
//
//   GM.playlistImage.open({playlist, onChanged?})   playlist = {id, name}; onChanged(res) runs after a picture was set or removed
//   GM.playlistImage.coverUrl(playlist, size)       the cover URL of a playlist, cache-busted after a change made here
//
// Three ways to choose: paste an address (the image is downloaded into the image folder), browse a file on this device
// (it is copied into the image folder), or click a picture already in the folder. The folder's subfolders can be opened
// (breadcrumb on top, folder tiles first); pictures saved from an address or a device go into the folder being viewed. The
// folder itself can be changed here (it lives on the machine running Blackcoat). Backend: /api/playlists/images*, /api/playlists/{id}/image*.
(function(){
  const GM = window.GM, h = GM.h, ui = GM.ui;
  const PI = GM.playlistImage = {};
  const enc = encodeURIComponent;
  const fileUrl = path => '/api/playlists/images/file/' + path.split('/').map(enc).join('/');
  const bust = new Map();                        // playlist id -> time of the last change made here

  PI.coverUrl = (p, size) => `/api/playlists/${enc(p.id)}/cover?size=${size}&v=${enc((p.changed || '') + '|' + (bust.get(p.id) || ''))}`;
  PI.touch = id => bust.set(id, Date.now());

  PI.open = function open({playlist, onChanged = null}){
    const id = playlist.id;
    const preview = h('div', {class: 'plimg-preview'});
    const paintPreview = () => {
      preview.innerHTML = '';
      const img = h('img', {src: PI.coverUrl(playlist, 300), alt: '', draggable: 'false'});
      img.addEventListener('error', () => img.remove());
      preview.append(h('span', {class: 'plimg-fallback', 'aria-hidden': 'true', text: '♫'}), img);
    };

    const error = h('div', {class: 'sp-error', role: 'alert'});
    error.hidden = true;
    const showError = msg => { error.textContent = msg || ''; error.hidden = !msg; };

    // ---- apply ----
    let sub = '';                                 // the folder being viewed (relative to the image folder); saves go there
    let busy = false;
    const done = async (res, what) => {
      PI.touch(id);
      const note = res && res.navidrome_uploaded === false && !String(id).startsWith('local:') ? ' (Navidrome did not take it; it shows here only)' : '';
      ui.toast(what + note, {kind: 'ok', ms: note ? 7000 : 4000});
      modal.close();
      if(onChanged) onChanged(res);
    };
    const run = async (fn, what) => {
      if(busy) return;
      busy = true; showError('');
      modal.modal.classList.add('is-busy');
      try{ await done(await fn(), what); }
      catch(err){ showError(err.message || 'Could not change the picture.'); }
      finally{ busy = false; modal.modal.classList.remove('is-busy'); }
    };

    // ---- address ----
    const urlInput = h('input', {class: 'ui-input', type: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: 'Paste an image address (https://…)', 'aria-label': 'Image address'});
    const useUrl = () => {
      const url = urlInput.value.trim();
      if(!url){ showError('Paste an image address first.'); urlInput.focus(); return; }
      run(() => GM.api.post(`/api/playlists/${enc(id)}/image`, {url, subfolder: sub}), 'Picture saved to the image folder and set.');
    };
    urlInput.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); useUrl(); } });
    const urlBtn = ui.button({label: 'Use', tone: 'primary', onClick: useUrl});

    // ---- file on this device ----
    const fileInput = h('input', {type: 'file', accept: 'image/jpeg,image/png,image/gif,image/webp', hidden: ''});
    fileInput.addEventListener('change', () => {
      const f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if(!f) return;
      run(async () => {
        const res = await fetch(`/api/playlists/${enc(id)}/image/upload?filename=${enc(f.name)}&subfolder=${enc(sub)}`, {method: 'POST', headers: {'Content-Type': 'application/octet-stream'}, body: f});
        const body = await res.json().catch(() => ({}));
        if(!res.ok) throw new Error(body.detail || `Upload failed (${res.status})`);
        return body;
      }, 'Picture copied to the image folder and set.');
    });
    const browseBtn = ui.button({label: 'Browse…', tone: 'soft', onClick: () => fileInput.click()});
    const removeBtn = ui.button({label: 'Remove picture', tone: 'ghost', onClick: () => run(() => GM.api.del(`/api/playlists/${enc(id)}/image`), 'Picture removed.')});

    // ---- the folder ----
    const folderPath = h('div', {class: 'sp-path'});
    const crumbs = h('nav', {class: 'plimg-crumbs', 'aria-label': 'Folder'});
    const folderNote = h('p', {class: 'sp-hint'});
    const gallery = h('div', {class: 'plimg-grid', role: 'list', 'aria-label': 'Folders and pictures'});
    const ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
    const paintFolder = data => {
      sub = data.sub || '';
      folderPath.textContent = data.folder + (data.is_default ? '  (default)' : '');
      crumbs.innerHTML = '';
      const parts = sub ? sub.split('/') : [];
      const crumb = (label, path, last) => {
        const b = h('button', {type: 'button', class: 'plimg-crumb' + (last ? ' is-current' : ''), text: label});
        if(last) b.disabled = true; else b.addEventListener('click', () => loadFolder(path));
        crumbs.append(b);
      };
      crumb('Image folder', '', !parts.length);
      parts.forEach((part, i) => { crumbs.append(h('span', {class: 'plimg-crumb-sep', 'aria-hidden': 'true', text: '›'})); crumb(part, parts.slice(0, i + 1).join('/'), i === parts.length - 1); });
      folderNote.textContent = (data.folders.length || data.images.length)
        ? 'Click a picture to use it, or a folder to open it. Pictures you add here are saved in ' + (sub ? '“' + sub + '”.' : 'the image folder.')
        : 'Nothing here yet. Pictures saved from an address or chosen from this device are kept in ' + (sub ? '“' + sub + '”.' : 'this folder.');
      gallery.innerHTML = '';
      data.folders.forEach(f => {
        const b = h('button', {type: 'button', class: 'plimg-thumb plimg-folder', title: f.name, 'aria-label': 'Open folder ' + f.name});
        const inner = h('span', {class: 'plimg-folder-in'});
        inner.innerHTML = ICON_FOLDER;
        inner.append(h('span', {class: 'plimg-folder-name', text: f.name}));
        b.append(inner);
        b.addEventListener('click', () => loadFolder(f.path));
        gallery.append(b);
      });
      data.images.forEach(im => {
        const b = h('button', {type: 'button', class: 'plimg-thumb', title: im.name, 'aria-label': 'Use ' + im.name},
          h('img', {src: fileUrl(im.path), alt: '', loading: 'lazy', draggable: 'false'}));
        b.addEventListener('click', () => run(() => GM.api.post(`/api/playlists/${enc(id)}/image`, {file: im.path}), 'Picture set.'));
        gallery.append(b);
      });
    };
    const loadFolder = (path = '') => GM.api.get('/api/playlists/images?sub=' + enc(path)).then(paintFolder).catch(err => { folderNote.textContent = err.message || 'Could not read the image folder.'; });
    const folderBtn = ui.button({label: 'Change folder…', tone: 'soft', size: 'sm', onClick: async () => {
      const cur = folderPath.textContent.replace(/\s+\(default\)$/, '');
      const picked = await ui.folderPicker({title: 'Playlist image folder', start: cur});
      if(!picked) return;
      showError('');
      try{ await GM.api.put('/api/playlists/images/folder', {path: picked}); await loadFolder(''); }
      catch(err){ showError(err.message || 'That folder cannot be used.'); }
    }});

    const body = h('div', {class: 'sp-form plimg'},
      h('div', {class: 'plimg-top'}, preview, h('div', {class: 'plimg-top-fields'},
        h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'From an address'}), h('div', {class: 'sp-row'}, urlInput, urlBtn)),
        h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'From this device'}), h('div', {class: 'sp-row'}, browseBtn, removeBtn, fileInput)))),
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Image folder'}), folderPath, h('div', {class: 'sp-row'}, folderBtn), crumbs, folderNote, gallery),
      error);

    const closeBtn = ui.button({label: 'Close', onClick: () => modal.close()});
    const modal = ui.modal({title: `Picture for “${playlist.name}”`, body, buttons: [closeBtn], wide: true});
    paintPreview(); loadFolder('');
    urlInput.focus();
  };
})();
