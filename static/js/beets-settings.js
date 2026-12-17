// Settings > Beets: runtime options, then the beets config files themselves (Auto ID, NO MATCH review, library
// re-identify) as labelled controls, with a raw YAML editor for everything else. Classic script; attaches
// GM.beetsSettings {load, save, hasUnsaved}. Controls come from GM.beetsSchema (js/beets-schema.js); the server side is
// app/beets_config_store.py, which does the actual writing (backups, comments kept, refused while beets runs).
//
// How saving works: only fields you changed are sent. Fields in "shared" sections (plugins, paths, plugin options) can
// go to every profile; the rest stay in the profile on screen. Plugin toggles are sent as add/remove, never as a whole
// list, so enabling a plugin never overwrites another profile's plugin list.
(function(){
  const GM = window.GM, ui = GM.ui, h = GM.h, SCHEMA = GM.beetsSchema;
  const API = '/api/beets', MASK = '********';

  const RUNTIME = [
    {key: 'beet_command', label: 'Beets command', hint: 'The beet executable: "beet" when it is on PATH, otherwise the full path.'},
    {key: 'main_beet_config', label: 'Auto ID config file', hint: 'The config for the quiet import. Empty uses beets\' own default config.'},
    {key: 'no_match_beet_config', label: 'NO MATCH config file', hint: 'The config for the interactive review (same library, quiet off, incremental off).'},
    {key: 'reid_beet_config', label: 'Re-identify config file', hint: 'The config for re-identifying files already in the library. Create it below.'},
    {key: 'no_match_dir', label: 'NO MATCH folder', folder: true, hint: 'Where files wait for a manual review.'},
  ];

  let panel = null, runtimeInputs = null, autoBox = null, body = null, bar = null, info = null;
  let runtime = {}, profiles = [], drift = {}, current = 'intake', loaded = null, controls = [], pluginBoxes = null, applyAll = null;
  let rawArea = null, backupSelect = null;

  // ---- values ---------------------------------------------------------------------------------
  const getIn = (data, path) => path.reduce((n, k) => (n && typeof n === 'object') ? n[k] : undefined, data);
  const asBool = v => {
    if(typeof v === 'boolean') return v;
    if(typeof v === 'string'){
      const s = v.toLowerCase();
      if(['yes', 'on', 'true', 'y'].includes(s)) return true;
      if(['no', 'off', 'false', 'n'].includes(s)) return false;
    }
    return undefined;
  };
  const strList = v => Array.isArray(v) ? v.map(String) : (typeof v === 'string' && v ? [v] : []);

  // YAML 1.1 words (yes/no) arrive as text; this reads each field by its type.
  function fromData(field, raw){
    switch(field.type){
      case 'bool': return asBool(raw) === true;
      case 'int': case 'float': return typeof raw === 'number' ? raw : null;
      case 'enum': {
        if(field.boolEnum && typeof asBool(raw) === 'boolean') return asBool(raw) ? 'yes' : 'no';
        return raw == null ? '' : String(raw).toLowerCase();
      }
      case 'list': return strList(raw);
      case 'kv': return raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v)])) : {};
      case 'listmap': return raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, strList(v)])) : {};
      default: return raw == null ? '' : String(raw);
    }
  }

  const parseKv = text => Object.fromEntries(text.split('\n').map(l => l.trim()).filter(l => l.includes('=>'))
    .map(l => { const i = l.indexOf('=>'); return [l.slice(0, i).trim(), l.slice(i + 2).trim()]; }).filter(([k]) => k));
  const parseListMap = text => Object.fromEntries(Object.entries(parseKv(text)).map(([k, v]) => [k, v.split(';').map(s => s.trim()).filter(Boolean)]));
  const fmtKv = o => Object.entries(o).map(([k, v]) => `${k} => ${v}`).join('\n');
  const fmtListMap = o => Object.entries(o).map(([k, v]) => `${k} => ${v.join('; ')}`).join('\n');

  // ---- one control per field -------------------------------------------------------------------
  function makeControl(field, data){
    const orig = fromData(field, getIn(data, field.path));
    let input, read;
    const hint = field.hint ? h('div', {class: 'field-hint', text: field.hint}) : null;

    if(field.type === 'bool'){
      input = h('input', {type: 'checkbox', id: 'beetsF_' + field.path.join('_')});
      input.checked = orig;
      read = () => input.checked;
      const el = h('div', {class: 'field-group'}, h('label', {class: 'auto-update-toggle', for: input.id}, input, h('span', {text: field.label})), hint);
      return {field, orig, read, el};
    }
    if(field.type === 'enum'){
      input = h('select', {});
      for(const o of [''].concat(field.options)) input.append(h('option', {value: o, text: o || '(not set)'}));
      input.value = field.options.includes(orig) ? orig : '';
      read = () => input.value;
    } else if(field.type === 'int' || field.type === 'float'){
      input = h('input', {type: 'number', step: field.step || (field.type === 'int' ? '1' : 'any')});
      if(field.min != null) input.min = String(field.min);
      if(field.max != null) input.max = String(field.max);
      input.value = orig == null ? '' : String(orig);
      read = () => input.value === '' ? null : (field.type === 'int' ? parseInt(input.value, 10) : parseFloat(input.value));
    } else if(field.type === 'list' || field.type === 'kv' || field.type === 'listmap'){
      input = h('textarea', {class: 'beets-textarea', rows: '4', spellcheck: 'false'});
      input.value = field.type === 'list' ? orig.join('\n') : field.type === 'kv' ? fmtKv(orig) : fmtListMap(orig);
      read = () => field.type === 'list' ? input.value.split('\n').map(s => s.trim()).filter(Boolean)
        : field.type === 'kv' ? parseKv(input.value) : parseListMap(input.value);
    } else if(field.type === 'secret'){
      input = h('input', {type: 'password', autocomplete: 'new-password'});
      input.value = orig;
      read = () => input.value;
    } else {
      input = h('input', {type: 'text', autocomplete: 'off', spellcheck: 'false'});
      input.value = orig;
      read = () => input.value;
    }
    const id = 'beetsF_' + field.path.join('_');
    input.id = id;
    const el = h('div', {class: 'field-group'}, h('label', {class: 'field-label', for: id, text: field.label}), hint,
      field.type === 'list' || field.type === 'kv' || field.type === 'listmap' ? input : h('div', {class: 'field-row'}, input));
    return {field, orig, read, el};
  }

  // The change to send for one control, or null when it was not touched.
  function changeFor(c){
    const now = c.read();
    if(JSON.stringify(now) === JSON.stringify(c.orig)) return null;
    const f = c.field, path = f.path;
    if(f.type === 'bool') return {path, value: now};
    if(f.type === 'int' || f.type === 'float') return now == null || Number.isNaN(now) ? {path, delete: true} : {path, value: now};
    if(f.type === 'enum'){
      if(now === '') return {path, delete: true};
      return {path, value: f.boolEnum && now !== 'ask' ? now === 'yes' : now};
    }
    if(f.type === 'secret'){
      if(now === MASK) return null;
      return now === '' ? {path, delete: true} : {path, value: now};
    }
    const empty = Array.isArray(now) ? now.length === 0 : (typeof now === 'object' ? Object.keys(now).length === 0 : now === '');
    return empty ? {path, delete: true} : {path, value: now};
  }

  // ---- the profile on screen ---------------------------------------------------------------------
  function sectionEl(section, data, enabled){
    const open = !section.plugin;
    const summary = h('summary', {}, h('span', {text: section.title}),
      section.shared ? h('span', {class: 'chip', title: 'Normally the same in every profile', text: 'shared'}) : null,
      section.plugin && !enabled ? h('span', {class: 'beets-off', text: 'plugin off in this profile'}) : null);
    const box = h('details', {class: 'beets-section'}, summary);
    if(open) box.open = true;
    if(section.hint) box.append(h('div', {class: 'field-hint', text: section.hint}));

    if(section.special === 'plugins'){
      const enabledList = strList(data.plugins);
      const names = Array.from(new Set(SCHEMA.knownPlugins.concat(enabledList)));
      pluginBoxes = new Map();
      const wrap = h('div', {class: 'beets-plugins'});
      const addBox = name => {
        const cb = h('input', {type: 'checkbox'});
        cb.checked = enabledList.includes(name);
        pluginBoxes.set(name, {cb, was: enabledList.includes(name)});
        wrap.append(h('label', {class: 'auto-update-toggle'}, cb, h('span', {text: name})));
      };
      names.forEach(addBox);
      const extra = h('input', {type: 'text', placeholder: 'Another plugin name, then Enter', autocomplete: 'off', spellcheck: 'false'});
      extra.addEventListener('keydown', e => {
        if(e.key !== 'Enter') return;
        e.preventDefault();
        const name = extra.value.trim();
        if(name && !pluginBoxes.has(name)){ addBox(name); pluginBoxes.get(name).cb.checked = true; }
        extra.value = '';
      });
      box.append(wrap, h('div', {class: 'field-row'}, extra));
      return box;
    }
    const grid = h('div', {class: 'beets-grid'});
    for(const field of section.fields){
      const c = makeControl(field, data);
      c.shared = section.shared;
      controls.push(c);
      grid.append(c.el);
    }
    box.append(grid);
    return box;
  }

  function renderProfile(){
    controls = [];
    pluginBoxes = null;
    body.replaceChildren();
    bar.replaceChildren();
    for(const p of profiles){
      bar.append(ui.button({label: p.label + (p.exists ? '' : ' (no file)'), tone: p.key === current ? 'primary' : 'soft', size: 'sm', onClick: () => switchTo(p.key)}));
    }
    const meta = profiles.find(p => p.key === current) || {};
    const differs = (drift[current] || []).map(n => n.replace(/^plugin:/, '') + (n.startsWith('plugin:') ? ' options' : ''));
    info.replaceChildren(
      h('div', {class: 'beets-path', text: meta.path || 'No file set for this profile.'}),
      differs.length ? h('div', {class: 'field-hint', text: 'Differs from the Auto ID config in: ' + differs.join(', ') + '. That can be on purpose.'}) : null);

    if(!loaded || !loaded.exists){
      body.append(h('div', {class: 'field-hint', text: current === 'reid'
        ? 'There is no re-identify config yet. It starts as a copy of the Auto ID config, set to retag files where they are, prompt instead of importing as-is, and leave genres alone.'
        : 'This profile has no file yet. Set its path above and save.'}));
      if(current === 'reid') body.append(ui.button({label: 'Create from the Auto ID config', tone: 'primary', onClick: createReid}));
      return;
    }
    const data = loaded.data || {};
    const enabled = strList(data.plugins);
    for(const section of SCHEMA.sections) body.append(sectionEl(section, data, !section.plugin || enabled.includes(section.plugin)));

    const others = profiles.filter(p => p.key !== current && p.exists);
    if(others.length){
      applyAll = h('input', {type: 'checkbox', id: 'beetsApplyAll'});
      applyAll.checked = true;
      body.prepend(h('div', {class: 'field-group'}, h('label', {class: 'auto-update-toggle', for: 'beetsApplyAll'}, applyAll,
        h('span', {text: 'Also apply changes in "shared" sections to ' + others.map(p => p.label).join(' and ')}))));
    } else applyAll = null;

    rawArea = h('textarea', {class: 'beets-textarea beets-raw', spellcheck: 'false', 'aria-label': 'Config file as YAML'});
    rawArea.value = loaded.text || '';
    backupSelect = h('select', {'aria-label': 'Backups'});
    const adv = h('details', {class: 'beets-section'}, h('summary', {text: 'Advanced: the YAML file'}),
      h('div', {class: 'field-hint', text: 'Everything in the file, comments included. Passwords show as ' + MASK + '; leave them to keep the saved value. Saving here replaces the whole file and is separate from the Save button below.'}),
      rawArea,
      h('div', {class: 'beets-actions'}, ui.button({label: 'Save this file', tone: 'soft', size: 'sm', onClick: saveRaw}),
        backupSelect, ui.button({label: 'Restore', tone: 'ghost', size: 'sm', onClick: restore})));
    body.append(adv);
    loadBackups();
  }

  async function loadBackups(){
    try{
      const r = await GM.api.get(`${API}/profiles/${current}/backups`);
      backupSelect.replaceChildren(h('option', {value: '', text: r.backups.length ? 'Choose a backup…' : 'No backups yet'}),
        ...r.backups.map(b => h('option', {value: b.name, text: new Date(b.mtime * 1000).toLocaleString()})));
    }catch(_){ /* the list stays empty */ }
  }

  // ---- actions ---------------------------------------------------------------------------------------
  function collect(){
    const own = [], shared = [];
    for(const c of controls){
      const ch = changeFor(c);
      if(ch) (c.shared ? shared : own).push(ch);
    }
    if(pluginBoxes){
      const add = [], remove = [];
      pluginBoxes.forEach((v, name) => { if(v.cb.checked && !v.was) add.push(name); if(!v.cb.checked && v.was) remove.push(name); });
      if(add.length || remove.length) shared.push({path: ['plugins'], add, remove});
    }
    return {own, shared};
  }
  const hasUnsaved = () => { const c = collect(); return c.own.length + c.shared.length > 0; };

  async function refreshProfiles(){
    const r = await GM.api.get(`${API}/profiles`);
    profiles = r.profiles;
    drift = r.drift || {};
  }
  async function readCurrent(){
    loaded = await GM.api.get(`${API}/profiles/${current}`);
  }
  async function switchTo(key){
    if(key === current) return;
    if(hasUnsaved() && !(await ui.confirm({title: 'Discard unsaved changes?', message: 'You changed settings in this profile and have not saved them.', confirmLabel: 'Discard', danger: true}))) return;
    current = key;
    try{ await readCurrent(); }catch(err){ loaded = null; ui.toast(err.message, {kind: 'error'}); }
    renderProfile();
  }
  async function createReid(){
    try{
      await GM.api.post(`${API}/profiles/reid/create`, {});
      await GM.downloads.refresh();
      await load();
      ui.toast('Re-identify config created.', {kind: 'ok'});
    }catch(err){ ui.toast(err.message, {kind: 'error'}); }
  }
  async function saveRaw(){
    try{
      const r = await GM.api.post(`${API}/profiles/${current}/raw`, {text: rawArea.value});
      ui.toast(r.changed ? 'File saved. A backup of the old one was kept.' : 'No changes.', {kind: 'ok'});
      await refreshProfiles(); await readCurrent(); renderProfile();
    }catch(err){ ui.toast(err.message, {kind: 'error'}); }
  }
  async function restore(){
    const name = backupSelect.value;
    if(!name) return;
    if(!(await ui.confirm({title: 'Restore this backup?', message: 'The file is replaced by the backup. The current file is backed up first.', confirmLabel: 'Restore'}))) return;
    try{
      await GM.api.post(`${API}/profiles/${current}/restore`, {name});
      await refreshProfiles(); await readCurrent(); renderProfile();
      ui.toast('Backup restored.', {kind: 'ok'});
    }catch(err){ ui.toast(err.message, {kind: 'error'}); }
  }

  // ---- runtime section ---------------------------------------------------------------------------------
  function buildRuntime(){
    runtimeInputs = {};
    for(const spec of RUNTIME){
      const input = h('input', {type: 'text', id: 'beetsRt_' + spec.key, autocomplete: 'off', spellcheck: 'false'});
      runtimeInputs[spec.key] = input;
      const row = h('div', {class: 'field-row'}, input);
      if(spec.folder){
        row.append(ui.button({label: 'Browse', tone: 'soft', title: 'Browse folders on the server', onClick: async () => {
          const folder = await ui.folderPicker({title: spec.label, start: input.value.trim()});
          if(folder) input.value = folder;
        }}));
      }
      panel.append(h('div', {class: 'field-group'}, h('label', {class: 'field-label', for: input.id, text: spec.label}), h('div', {class: 'field-hint', text: spec.hint}), row));
    }
    autoBox = h('input', {type: 'checkbox', id: 'beetsRtAuto'});
    panel.append(h('div', {class: 'field-group'},
      h('label', {class: 'auto-update-toggle', for: 'beetsRtAuto'}, autoBox, h('span', {text: 'Identify each download as soon as it finishes'})),
      h('div', {class: 'field-hint', text: 'Sends each finished download to beets automatically. Off: use Identify now in the download queue.'})));
    panel.append(buildCleanup(), buildCollection());
  }

  function buildCollection(){
    const result = h('div', {class: 'field-hint', hidden: '', role: 'status'});
    result.style.whiteSpace = 'pre-wrap';
    const show = text => { result.hidden = false; result.textContent = text; };
    const run = ui.button({label: 'Update collection', tone: 'soft', onClick: async () => {
      run.disabled = true;
      show('Updating… this can take a few minutes for a large library.');
      try{
        const r = await GM.api.post('/api/beets/mbupdate', {});
        show((r.ok ? 'Done.' : 'Failed.') + (r.output ? `\n${r.output}` : ''));
      }catch(err){ show(err.message); }
      run.disabled = false;
    }});
    return h('div', {class: 'field-group'},
      h('div', {class: 'field-label', text: 'MusicBrainz collection'}),
      h('div', {class: 'field-hint', text: 'Adds the albums in the beets library to your collection (beet mbupdate). Nothing is removed. Needs the mbcollection plugin and your MusicBrainz login in the Auto ID config.'}),
      h('div', {class: 'field-row'}, run), result);
  }

  // Library entries whose files were deleted by hand make a re-downloaded album look like a duplicate: beets then
  // skips it and writes nothing. They are also removed automatically before every import, review and re-identify.
  function buildCleanup(){
    const status = h('div', {class: 'field-hint'});
    const sample = h('div', {class: 'field-hint', hidden: ''});
    const clean = ui.button({label: 'Clean up', tone: 'soft', disabled: true, onClick: async () => {
      try{
        const r = await GM.api.post('/api/downloads/beets/stale/prune', {});
        ui.toast(r.error || r.note || 'Nothing to clean up.', {kind: r.error ? 'error' : 'ok'});
      }catch(err){ ui.toast(err.message, {kind: 'error'}); }
      check();
    }});
    async function check(){
      status.textContent = 'Checking the library...';
      sample.hidden = true;
      try{
        const r = await GM.api.get('/api/downloads/beets/stale');
        clean.disabled = !r.available || !r.stale;
        status.textContent = r.note || (r.stale
          ? `${r.stale} of ${r.total} library entries point to files that no longer exist.`
          : `All ${r.total} library entries have their files.`);
        if(r.stale){ sample.textContent = 'For example: ' + r.sample.join(' | '); sample.hidden = false; }
      }catch(err){ status.textContent = 'Could not check the library: ' + err.message; clean.disabled = true; }
    }
    return h('div', {class: 'field-group'},
      h('label', {class: 'field-label', text: 'Library clean-up'}),
      h('div', {class: 'field-hint', text: 'Removes database entries for files deleted by hand, which make a downloaded album look like a duplicate. Runs automatically before each import. A database copy is made first; no files change.'}),
      h('div', {class: 'field-row'}, ui.button({label: 'Check', tone: 'soft', onClick: check}), clean), status, sample);
  }

  function runtimePatch(){
    const patch = {};
    for(const spec of RUNTIME){
      const v = runtimeInputs[spec.key].value.trim();
      if(v !== (runtime[spec.key] || '')) patch[spec.key] = v;
    }
    if(autoBox.checked !== !!runtime.auto_beet_start) patch.auto_beet_start = autoBox.checked;
    return patch;
  }

  // ---- load / save ---------------------------------------------------------------------------------------
  async function load(){
    if(!panel) return;
    try{
      runtime = await GM.api.get('/api/downloads/settings');
      for(const spec of RUNTIME) runtimeInputs[spec.key].value = runtime[spec.key] || '';
      autoBox.checked = !!runtime.auto_beet_start;
      await refreshProfiles();
      await readCurrent();
    }catch(err){
      loaded = null;
      info.replaceChildren(h('div', {class: 'field-hint', text: 'Could not load the beets settings: ' + err.message}));
    }
    renderProfile();
  }

  // Saved together with the rest of Settings. Throws on failure so settings.js reports it next to the main save.
  async function save(){
    if(!panel || !runtimeInputs) return;
    const patch = runtimePatch();
    const pathBefore = (profiles.find(p => p.key === current) || {}).path;
    if(Object.keys(patch).length){
      runtime = Object.assign({}, runtime, await GM.downloads.saveSettings(patch));
      await refreshProfiles();
      if((profiles.find(p => p.key === current) || {}).path !== pathBefore){   // the file itself changed: reload it, drop edits made against the old one
        await readCurrent(); renderProfile();
        return;
      }
    }
    const {own, shared} = collect();
    if(!own.length && !shared.length) return;
    const others = applyAll && applyAll.checked ? profiles.filter(p => p.key !== current && p.exists).map(p => p.key) : [];
    if(own.length) await GM.api.post(`${API}/profiles/${current}/changes`, {changes: own, apply_to: []});
    if(shared.length) await GM.api.post(`${API}/profiles/${current}/changes`, {changes: shared, apply_to: others});
    await refreshProfiles(); await readCurrent(); renderProfile();
  }

  function boot(){
    panel = document.getElementById('settingsBeetsPanel');
    if(!panel) return;
    buildRuntime();
    bar = h('div', {class: 'beets-bar'});
    info = h('div', {});
    body = h('div', {class: 'beets-sections'});
    panel.append(h('h3', {class: 'beets-heading', text: 'Config files'}),
      h('div', {class: 'field-hint', text: 'Each profile is a real beets config file. Changes keep your comments, make a backup first, and are refused while beets is running.'}),
      bar, info, body);
  }

  GM.beetsSettings = {load, save, hasUnsaved};
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
