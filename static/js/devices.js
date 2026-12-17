// Settings > Devices: this device's name, the other devices that have a queue, and moving a queue between them.
// Every device has its own queue (app/queue_store.py); nothing here controls another device's playback: a device that
// receives a queue keeps playing its own current track. Classic script; attaches GM.devices.
(function(){
  const GM = window.GM, h = GM.h, ui = GM.ui;
  const API = '/api/queue';
  let panel = null, listEl = null, modeEl = null, selfId = '';

  // "Firefox on Android": a readable first name so the list is not a column of ids. Renamable.
  function guessName(){
    const ua = navigator.userAgent || '';
    const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
      : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    const os = /Android/.test(ua) ? 'Android' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad'
      : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
    return os ? `${browser} on ${os}` : browser;
  }

  const shortId = id => id.slice(0, 6);
  const labelOf = d => d.name || `Device ${shortId(d.id)}`;

  function ago(epoch){
    const s = Math.max(0, Date.now() / 1000 - epoch);
    if(s < 90) return 'just now';
    if(s < 3600) return `${Math.round(s / 60)} min ago`;
    if(s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} d ago`;
  }

  async function fetchDevices(){
    const res = await GM.api.get(`${API}/devices`);
    selfId = res.self;
    return res.devices;
  }

  // First run on a device: give it a name (once; later renames are the user's).
  async function ensureName(){
    try{
      const me = (await fetchDevices()).find(d => d.self);
      if(!me || !me.name) await GM.api.put(`${API}/device`, {name: guessName()});
    }catch(err){ console.warn('Could not name this device:', err); }
  }

  async function rename(d){
    const name = await ui.prompt({title: 'Name this device', label: 'Shown in the device list on your other devices.', value: d.name || guessName(), maxLength: 40});
    if(!name) return;
    try{ await GM.api.put(`${API}/device`, {name}); }
    catch(err){ ui.toast(err.message || "Couldn't rename this device.", {kind: 'error'}); }
    refresh();
  }

  const MODE_TEXT = {replace: 'replaced', next: 'queued next', add: 'added to the end'};

  async function transfer(d, direction){
    const mode = modeEl.value;
    const from = direction === 'send' ? selfId : d.id, to = direction === 'send' ? d.id : selfId;
    try{
      const res = await GM.api.post(`${API}/transfer`, {source: from, target: to, mode});
      ui.toast(`${GM.fmt.plural(res.sent, 'track')} ${MODE_TEXT[mode]}.`);
      if(res.state && GM.queue && GM.queue.refresh) GM.queue.refresh().catch(() => {});
    }catch(err){ ui.toast(err.message || "Couldn't move the queue.", {kind: 'error'}); }
    refresh();
  }

  async function forget(d){
    const ok = await ui.confirm({title: 'Remove device?', message: `Deletes the queue of ${GM.escapeHtml(labelOf(d))}. If that device opens the app again it starts with an empty queue.`, confirmLabel: 'Remove', danger: true});
    if(!ok) return;
    try{ await GM.api.del(`${API}/devices/${encodeURIComponent(d.id)}`); }
    catch(err){ ui.toast(err.message || "Couldn't remove it.", {kind: 'error'}); }
    refresh();
  }

  function row(d){
    const status = d.self ? 'This device' : d.online ? 'Online' : `Last used ${ago(d.updated)}`;
    const detail = [GM.fmt.plural(d.count, 'track') + ' upcoming', d.now_playing ? `playing: ${d.now_playing}` : ''].filter(Boolean).join(' · ');
    const actions = d.self
      ? [ui.button({label: 'Rename', tone: 'soft', size: 'sm', onClick: () => rename(d)})]
      : [ui.button({label: 'Send mine here', class: 'm-glyph m-glyph--send', tone: 'soft', size: 'sm', title: 'Copy this device\'s queue to that device', onClick: () => transfer(d, 'send')}),
         ui.button({label: 'Bring theirs here', class: 'm-glyph m-glyph--pull', tone: 'soft', size: 'sm', title: 'Copy that device\'s queue to this device', onClick: () => transfer(d, 'pull')}),
         ui.button({label: 'Remove', class: 'm-glyph m-glyph--trash', tone: 'ghost', size: 'sm', hoverDanger: true, disabled: d.online, title: d.online ? 'Connected right now' : 'Delete this device\'s queue', onClick: () => forget(d)})];
    return h('div', {class: 'dev-row' + (d.self ? ' is-self' : '')},
      h('div', {class: 'dev-main'},
        h('div', {class: 'dev-name'}, labelOf(d), h('span', {class: 'dev-status' + (d.self || d.online ? ' on' : ''), text: status})),
        h('div', {class: 'dev-detail', text: detail})),
      h('div', {class: 'dev-actions'}, actions));
  }

  async function refresh(){
    if(!listEl) return;
    try{
      const devices = await fetchDevices();
      devices.sort((a, b) => (b.self - a.self) || (b.online - a.online) || (b.updated - a.updated));
      listEl.replaceChildren(...devices.map(row));
      const others = devices.filter(d => !d.self).length;
      if(!others) listEl.append(h('div', {class: 'field-hint', text: 'No other devices yet.'}));
    }catch(err){
      listEl.replaceChildren(h('div', {class: 'field-hint', text: `Couldn't load the devices: ${err.message}`}));
    }
  }

  function build(el){
    panel = el;
    modeEl = h('select', {class: 'ui-input', id: 'devTransferMode', 'aria-label': 'When moving a queue'},
      h('option', {value: 'replace', text: 'Replace its upcoming queue'}),
      h('option', {value: 'next', text: 'Play next, after its current track'}),
      h('option', {value: 'add', text: 'Add to the end'}));
    listEl = h('div', {class: 'dev-list'});
    panel.append(
      h('div', {class: 'field-group'},
        h('div', {class: 'field-label', text: 'Devices'}),
        h('div', {class: 'field-hint', text: 'Each device has its own queue, Auto DJ and shuffle. A device is a browser: an installed app and a tab on the same phone count separately, and clearing site data creates a new one.'}),
        listEl),
      h('div', {class: 'field-group'},
        h('label', {class: 'field-label', for: 'devTransferMode', text: 'When moving a queue'}),
        modeEl));
  }

  function init(){
    const el = document.getElementById('settingsDevicesPanel');
    if(el) build(el);
    ensureName();
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  GM.devices = {refresh};
})();
