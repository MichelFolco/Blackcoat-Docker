// Folder picker: a modal that browses the SERVER's disk through /api/downloads/fs/dirs.
// Works from any device (the native dialog behind /browse-folder only opens on the server's own screen).
// Classic script; attaches GM.ui.folderPicker.
//
//   const folder = await GM.ui.folderPicker({title: 'Save downloads to', start: currentPath});
//   // -> the chosen absolute path, or null when cancelled
(function(){
  const GM = window.GM, ui = GM.ui, h = GM.h;

  ui.folderPicker = ({title = 'Choose a folder', start = ''} = {}) => new Promise(resolve => {
    let current = '';          // '' = the drive / root list
    let parent = null;
    let done = false;

    const pathInput = h('input', {class: 'ui-input', type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Folder path', placeholder: 'Type a path and press Enter'});
    const upBtn = ui.button({label: 'Up', tone: 'soft', size: 'sm', title: 'Parent folder', onClick: () => { if(parent != null) load(parent); }});
    const list = h('div', {class: 'folder-picker-list', role: 'listbox', 'aria-label': 'Folders'});
    const error = h('div', {class: 'folder-picker-error', 'aria-live': 'polite'});
    const body = h('div', {class: 'folder-picker'}, h('div', {class: 'folder-picker-path'}, upBtn, pathInput), list, error);

    const chooseBtn = ui.button({label: 'Choose this folder', tone: 'primary', disabled: true, onClick: () => finish(current)});
    const cancelBtn = ui.button({label: 'Cancel', onClick: () => finish(null)});
    const dlg = ui.modal({title, body, buttons: [cancelBtn, chooseBtn], onClose: () => finish(null)});

    function finish(value){
      if(done) return;
      done = true;
      dlg.close();
      resolve(value);
    }

    async function load(path){
      error.textContent = '';
      try{
        const data = await GM.api.get('/api/downloads/fs/dirs?path=' + encodeURIComponent(path || ''));
        current = data.path || '';
        parent = data.parent;
        pathInput.value = current;
        upBtn.disabled = parent == null;
        chooseBtn.disabled = !current;
        list.innerHTML = '';
        if(!data.dirs.length) list.append(h('div', {class: 'folder-picker-empty', text: current ? 'No sub-folders here.' : 'No drives found.'}));
        for(const d of data.dirs){
          list.append(h('button', {class: 'ui-btn ui-btn--ghost folder-picker-row', type: 'button', role: 'option', title: d.path, onclick: () => load(d.path)}, d.name));
        }
      } catch(err){
        error.textContent = err.message;
      }
    }

    pathInput.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); load(pathInput.value.trim()); } });
    load(start).then(() => { if(start && error.textContent) load(''); });   // a stale start path falls back to the root list
  });
})();
