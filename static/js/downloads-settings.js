// Settings > Downloads tab: where downloads go. (Beets options are in Settings > Beets.)
// Saved together with the rest of Settings (settings.js calls GM.downloadsSettings.save() after the main save).
// Classic script; attaches GM.downloadsSettings. The fields mirror the `downloads` section of config.json.
(function(){
  const GM = window.GM, h = GM.h, ui = GM.ui;
  let fields = null;
  let loadedScan = null;   // the identify folder as loaded: it is saved only when changed
  let login = null;       // the YouTube login block: {render, load}

  // The beets options (command, config files, NO MATCH folder, Auto ID delay) live in Settings > Beets.
  const SPEC = [
    {key: 'save_dir', label: 'Save downloads to', folder: true,
      hint: 'Where finished downloads land before they are identified.'},
    {key: 'scan_folder', label: 'Folder to identify', folder: true,
      hint: 'Identify now scans this folder. Leave empty to use the save folder.'},
  ];

  function build(panel){
    fields = {};
    for(const spec of SPEC){
      const input = h('input', {type: 'text', id: 'dlSet_' + spec.key, autocomplete: 'off', spellcheck: 'false'});
      fields[spec.key] = input;
      const row = h('div', {class: 'field-row'}, input);
      if(spec.folder){
        row.append(ui.button({label: 'Browse', tone: 'soft', title: 'Browse folders on the server', onClick: async () => {
          const folder = await ui.folderPicker({title: spec.label, start: input.value.trim()});
          if(folder) input.value = folder;
        }}));
      }
      panel.append(h('div', {class: 'field-group'},
        h('label', {class: 'field-label', for: input.id, text: spec.label}),
        h('div', {class: 'field-hint', text: spec.hint}), row));
    }
    login = buildLogin(panel);
  }

  // YouTube login for age-restricted tracks. Unlike the fields above these apply at once (each change is saved as
  // it is made), because Detect and Test act on what is set. Server side: app/downloads/cookies.py.
  function buildLogin(panel){
    const api = GM.api, base = '/api/downloads/cookies';
    let data = null;
    const mode = h('select', {class: 'ui-input', id: 'dlLoginMode', 'aria-label': 'YouTube login source'},
      h('option', {value: 'auto', text: 'Automatic: a browser signed in to YouTube'}),
      h('option', {value: 'browser', text: 'A specific browser'}),
      h('option', {value: 'file', text: 'A cookies.txt file'}),
      h('option', {value: 'off', text: 'Off'}));
    const status = h('div', {class: 'field-hint dl-login-status'});
    const found = h('div', {class: 'field-hint dl-login-found'});
    const browser = h('select', {class: 'ui-input', 'aria-label': 'Browser'});
    const detected = h('select', {class: 'ui-input', 'aria-label': 'Detected profiles'});
    const profile = h('input', {type: 'text', class: 'ui-input', placeholder: 'Profile folder (empty: the most recent profile)', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Profile folder'});
    const warn = h('div', {class: 'field-hint dl-login-warn', hidden: ''});
    const fileInfo = h('div', {class: 'field-hint'});
    const picker = h('input', {type: 'file', accept: '.txt,text/plain', hidden: ''});
    const result = h('div', {class: 'field-hint dl-login-result'});

    const browserBlock = h('div', {class: 'dl-login-block'},
      h('div', {class: 'field-row'}, browser, detected),
      h('div', {class: 'field-row'}, profile, ui.button({label: 'Browse', tone: 'soft', title: 'Browse folders on the server', onClick: async () => {
        const folder = await ui.folderPicker({title: 'Browser profile folder', start: profile.value.trim()});
        if(folder){ profile.value = folder; push(); }
      }})), warn);
    const fileBlock = h('div', {class: 'dl-login-block'},
      h('div', {class: 'field-row'},
        ui.button({label: 'Choose cookies.txt…', tone: 'soft', title: 'Export it from your browser with a cookies.txt extension, while on youtube.com', onClick: () => picker.click()}),
        ui.button({label: 'Remove', tone: 'soft', title: 'Delete the saved cookies.txt', onClick: () => call('DELETE', '/file')})), fileInfo, picker);

    async function call(method, path, body){
      try{
        data = method === 'GET' ? await api.get(base + path) : method === 'DELETE' ? await api.del(base + path) : await api.post(base + path, body);
        render();
      }catch(err){ ui.toast(err.message, {kind: 'error'}); }
    }
    const push = () => call('POST', '/settings', {cookie_mode: mode.value, cookie_browser: browser.value, cookie_profile: profile.value.trim()});

    mode.addEventListener('change', push);
    browser.addEventListener('change', () => { profile.value = ''; push(); });
    profile.addEventListener('change', push);
    detected.addEventListener('change', () => { profile.value = detected.value; push(); });
    picker.addEventListener('change', async () => {
      const f = picker.files && picker.files[0];
      picker.value = '';
      if(!f) return;
      try{ await call('POST', '/file', {text: await f.text()}); ui.toast('cookies.txt saved.', {kind: 'ok'}); }
      catch(err){ ui.toast(err.message, {kind: 'error'}); }
    });

    const detect = ui.button({label: 'Detect browsers', tone: 'soft', title: 'Look for browsers signed in to YouTube again', onClick: () => call('GET', '?refresh=true')});
    const test = ui.button({label: 'Test', tone: 'soft', title: 'Load the cookies as a download would and check for a YouTube login', onClick: async () => {
      result.textContent = 'Testing…';
      try{
        const r = await api.post(base + '/test', {});
        result.textContent = r.ok ? `Works: ${r.cookies} YouTube cookies from ${r.source}, including a login.` : (r.error || 'No YouTube login found.');
        result.classList.toggle('is-bad', !r.ok);
      }catch(err){ result.textContent = err.message; result.classList.add('is-bad'); }
    }});

    function render(){
      if(!data) return;
      mode.value = data.cookie_mode;
      browser.replaceChildren(...data.browsers.map(b => h('option', {value: b.id, text: b.label})));
      browser.value = data.cookie_browser;
      const mine = data.profiles.filter(p => p.browser === browser.value);
      detected.replaceChildren(h('option', {value: '', text: mine.length ? 'Detected profiles…' : 'No profile detected'}),
        ...mine.map(p => h('option', {value: p.path, text: `${p.name}: ${p.logged_in === true ? 'signed in to YouTube' : p.logged_in === false ? 'not signed in' : 'unreadable'}`})));
      profile.value = data.cookie_profile;
      browserBlock.hidden = data.cookie_mode !== 'browser';
      fileBlock.hidden = data.cookie_mode !== 'file';
      const chromium = data.browsers.find(b => b.id === browser.value && !b.firefox_family);
      warn.hidden = !(chromium && data.platform === 'windows');
      warn.textContent = 'Chrome-based browsers encrypt cookies on Windows. Use Firefox, Waterfox or a cookies.txt.';
      const f = data.file;
      fileInfo.textContent = f.present
        ? `Saved cookies.txt: ${f.youtube} YouTube cookies${f.login ? ', including a login' : ', but no login'}${f.updated ? ` (updated ${f.updated.replace('T', ' ').replace('+00:00', ' UTC')})` : ''}.`
        : (f.legacy ? 'No saved cookies.txt. The cookies.txt in the app folder is used.' : 'No cookies.txt saved yet.');
      status.textContent = data.cookie_mode === 'off' ? 'YouTube login is off: age-restricted tracks will fail.'
        : data.active.kind === 'none' ? 'No login in use: age-restricted tracks will fail. Sign in to YouTube in Firefox or Waterfox, or add a cookies.txt.'
        : `In use: ${data.active.label}.`;
      const signed = data.profiles.filter(p => p.logged_in);
      found.textContent = data.profiles.length
        ? `Found ${data.profiles.length} browser profile${data.profiles.length === 1 ? '' : 's'}, ${signed.length} signed in to YouTube${signed.length ? ': ' + signed.map(p => `${p.label} (${p.name})`).join(', ') : ''}.`
        : 'No Firefox, Waterfox, LibreWolf, Floorp or Zen profile found.';
    }

    panel.append(h('div', {class: 'field-group dl-login'},
      h('label', {class: 'field-label', for: 'dlLoginMode', text: 'YouTube login (age-restricted tracks)'}),
      h('div', {class: 'field-hint', text: 'Used only to retry age-restricted tracks; other downloads run without it. Borrows the login from a browser where you are signed in to YouTube (Firefox, Waterfox, LibreWolf, Floorp or Zen work best).'}),
      h('div', {class: 'field-row'}, mode), browserBlock, fileBlock, status, found,
      h('div', {class: 'field-row'}, detect, test), result));
    return {render, load: () => call('GET', '')};
  }

  async function load(){
    if(!fields) return;
    try{
      const s = await GM.api.get('/api/downloads/settings');
      for(const spec of SPEC) fields[spec.key].value = s[spec.key] || '';
    }catch(err){
      for(const spec of SPEC) fields[spec.key].value = '';
    }
    try{
      loadedScan = (await GM.api.get('/api/downloads/scan-paths')).auto_folder || '';
      fields.scan_folder.value = loadedScan;
    }catch(err){ loadedScan = null; }
    if(login) login.load();
  }

  // Throws on failure so the caller can report it next to the main save.
  async function save(){
    if(!fields || !GM.downloads) return;
    const saveDir = fields.save_dir.value.trim() || GM.downloads.get().saveDir;
    await GM.downloads.saveSettings({save_dir: saveDir});
    const scan = fields.scan_folder.value.trim();
    if(loadedScan !== null && scan !== loadedScan){ await GM.downloads.saveScanPaths(scan); loadedScan = scan; }
  }

  function boot(){
    const panel = document.getElementById('settingsDownloadsPanel');
    if(panel) build(panel);
  }
  GM.downloadsSettings = {load, save};
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
