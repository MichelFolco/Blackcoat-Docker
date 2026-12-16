// ---------------- Settings modal ----------------
const settingsOverlay = document.getElementById('settingsOverlay');
const openSettings = document.getElementById('openSettings');
const closeSettings = document.getElementById('closeSettings');
const cancelSettings = document.getElementById('cancelSettings');
const saveSettings = document.getElementById('saveSettings');
const saveStatus = document.getElementById('saveStatus');
const extChipsEl = document.getElementById('extChips');
const navidromeUrlEl = document.getElementById('navidromeUrl');
const navidromeDbPathEl = document.getElementById('navidromeDbPath');
const lastfmApiKeyEl = document.getElementById('lastfmApiKey');
const audiomuseTokenEl = document.getElementById('audiomuseToken');
const fanartApiKeyEl = document.getElementById('fanartApiKey');
const fanartClientKeyEl = document.getElementById('fanartClientKey');
const listenbrainzToggle = document.getElementById('listenbrainzToggle');
const listenbrainzTokenEl = document.getElementById('listenbrainzToken');
const listenbrainzFetchBtn = document.getElementById('listenbrainzFetchBtn');
const listenbrainzStatusEl = document.getElementById('listenbrainzStatus');
const navidromeUsernameEl = document.getElementById('navidromeUsername');
const navidromePasswordEl = document.getElementById('navidromePassword');
const navidromeAutoScanToggle = document.getElementById('navidromeAutoScanToggle');
const navidromeFullScanToggle = document.getElementById('navidromeFullScanToggle');
const statusNavidrome = document.getElementById('statusNavidrome');
const btnTestNavidrome = document.getElementById('btnTestNavidrome');
const discoveryArtistMinTracksEl = document.getElementById('discoveryArtistMinTracks');
const discoveryAlbumMinTracksEl = document.getElementById('discoveryAlbumMinTracks');
const debugDisableTransparencyEl = document.getElementById('debugDisableTransparency');
const backupInfoStat = document.getElementById('backupInfoStat');
const deleteAllBackupsBtn = document.getElementById('deleteAllBackupsBtn');
const deleteBackupsOverlay = document.getElementById('deleteBackupsOverlay');
const deleteBackupsStat = document.getElementById('deleteBackupsStat');
const deleteBackupsCancel = document.getElementById('deleteBackupsCancel');
const deleteBackupsConfirm = document.getElementById('deleteBackupsConfirm');

// Disable transparency effects (UI tab) — client-only, device-local by design: the whole point is
// comparing blur/backdrop-filter performance across devices, not syncing a single answer between them.
// Applied immediately on toggle, and on load below, independent of the Save Settings flow.
const TRANSPARENCY_KEY = 'gm.disableTransparency';
function setTransparencyDisabled(disabled, persist){
  document.documentElement.classList.toggle('no-transparency', disabled);
  if(persist){ try{ localStorage.setItem(TRANSPARENCY_KEY, disabled ? '1' : '0'); }catch(_){} }
}
debugDisableTransparencyEl.addEventListener('change', ()=>{
  setTransparencyDisabled(debugDisableTransparencyEl.checked, true);
});
{
  let disabled = false;
  try{ disabled = localStorage.getItem(TRANSPARENCY_KEY) === '1'; }catch(_){}
  setTransparencyDisabled(disabled, false);
}

// Mobile player background blur (UI tab): how blurred the cover art behind the phone dock is. Device-local, applied at once
// through --dock-art-blur (shell.css), and on load.
const DOCK_BLUR_KEY = 'gm.dockArtBlur';
const dockArtBlurEl = document.getElementById('uiDockArtBlur');
const dockArtBlurValueEl = document.getElementById('uiDockArtBlurValue');
function setDockArtBlur(px, persist){
  const v = Math.max(0, Math.min(40, Math.round(Number(px) || 0)));
  document.documentElement.style.setProperty('--dock-art-blur', v + 'px');
  if(dockArtBlurEl) dockArtBlurEl.value = String(v);
  if(dockArtBlurValueEl) dockArtBlurValueEl.textContent = v + ' px';
  if(persist){ try{ localStorage.setItem(DOCK_BLUR_KEY, String(v)); }catch(_){} }
}
if(dockArtBlurEl) dockArtBlurEl.addEventListener('input', ()=> setDockArtBlur(dockArtBlurEl.value, true));
{
  let v = 0;
  try{ v = Number(localStorage.getItem(DOCK_BLUR_KEY)) || 0; }catch(_){}
  setDockArtBlur(v, false);
}

// Mobile player auto minimize (UI tab): the drawer (queue-panel.js) owns the choice and persists it; this is only the switch.
const playerAutoMinimizeEl = document.getElementById('uiPlayerAutoMinimize');
const AUTOMIN_KEY = 'gm.playerAutoMinimize';
function syncPlayerAutoMinimize(){
  if(!playerAutoMinimizeEl) return;
  let on = true;
  try{ on = localStorage.getItem(AUTOMIN_KEY) !== '0'; }catch(_){}
  playerAutoMinimizeEl.checked = on;
}
syncPlayerAutoMinimize();
if(playerAutoMinimizeEl) playerAutoMinimizeEl.addEventListener('change', ()=>{
  if(window.GM && GM.queueTray) GM.queueTray.setAutoMinimize(playerAutoMinimizeEl.checked);
  else { try{ localStorage.setItem(AUTOMIN_KEY, playerAutoMinimizeEl.checked ? '1' : '0'); }catch(_){} }
});

// Now playing toast (UI tab): the server draws it on this PC's screen (app/now_playing_toast.py). Device-local like the switches
// above; player.js calls GM.nowPlayingToast.notify(id) when a track starts. Disabled (with the reason) where it cannot work.
const NPT_KEY = 'gm.nowPlayingToast';
const nptEl = document.getElementById('uiNowPlayingToast');
const nptTestEl = document.getElementById('uiNowPlayingTest');
const nptStatusEl = document.getElementById('uiNowPlayingStatus');
{
  let supported = false;
  const enabled = ()=>{ try{ return localStorage.getItem(NPT_KEY) === '1'; }catch(_){ return false; } };
  const paint = (reason)=>{
    if(!nptEl) return;
    nptEl.disabled = !supported; nptTestEl.disabled = !supported;
    nptEl.checked = supported && enabled();
    nptStatusEl.textContent = supported ? '' : (reason || '');
  };
  if(nptEl){
    apiGet('/api/now-playing/status').then(r=>{ supported = !!r.supported; paint(r.reason); }).catch(()=>{ supported = false; paint('Could not check whether the toast is available.'); });
    nptEl.addEventListener('change', ()=>{ try{ localStorage.setItem(NPT_KEY, nptEl.checked ? '1' : '0'); }catch(_){} });
    nptTestEl.addEventListener('click', ()=>{
      nptStatusEl.textContent = '';
      apiPost('/api/now-playing/test', {}).catch(err=>{ nptStatusEl.textContent = err && err.message ? err.message : 'The test toast failed.'; });
    });
  }
  window.GM = window.GM || {};
  GM.nowPlayingToast = {
    notify(id){
      if(!supported || !enabled()) return;
      apiPost('/api/now-playing/toast', { track_id: String(id) }).catch(()=>{ /* cosmetic */ });
    },
  };
}

// Loudness normalization (Playback tab) - device-local like the switch above. The player owns the choice
// (GM.playerPrefs, player.js); the audio element cannot be un-routed from Web Audio, so switching it off needs a reload.
const debugNormalizeLoudnessEl = document.getElementById('debugNormalizeLoudness');
const debugNormalizeHintEl = document.getElementById('debugNormalizeHint');
const NORMALIZE_HINT = debugNormalizeHintEl.textContent;
function syncNormalizeHint(){
  const reload = !debugNormalizeLoudnessEl.checked && GM.playerPrefs.graphNormalizes();
  debugNormalizeHintEl.textContent = reload ? 'Takes effect after you reload the page.' : NORMALIZE_HINT;
}
// Target loudness for the normalization: device-local like the switch, applied at once (to the playing track too).
const debugNormalizeTargetEl = document.getElementById('debugNormalizeTarget');
debugNormalizeTargetEl.value = String(GM.playerPrefs.normalizeTarget());
debugNormalizeTargetEl.addEventListener('change', ()=>{
  GM.playerPrefs.setNormalizeTarget(debugNormalizeTargetEl.value);
  debugNormalizeTargetEl.value = String(GM.playerPrefs.normalizeTarget());   // shows the value that was kept (clamped, or the default for junk)
});
// Track or album normalization: device-local, applied at once to the playing track.
const debugNormalizeModeEl = document.getElementById('debugNormalizeMode');
debugNormalizeModeEl.value = GM.playerPrefs.normalizeMode();
debugNormalizeModeEl.addEventListener('change', ()=>{ GM.playerPrefs.setNormalizeMode(debugNormalizeModeEl.value); });
// Background loudness pass over the whole library (server side, app/loudness.py): a switch, a start/stop button and the progress.
const loudScanEl = document.getElementById('debugLoudnessScan');
const loudScanBtn = document.getElementById('debugLoudnessScanNow');
const loudScanStatusEl = document.getElementById('debugLoudnessScanStatus');
{
  let info = null, timer = null;
  const fmt = n => Number(n).toLocaleString();
  const paint = ()=>{
    if(!info) return;
    loudScanEl.checked = !!info.auto;
    loudScanEl.disabled = !info.available;
    loudScanBtn.disabled = !info.available;
    loudScanBtn.textContent = info.running ? 'Stop' : 'Measure now';
    let t = '';
    if(!info.available) t = 'ffmpeg was not found on the server, so tracks cannot be measured.';
    else{
      if(info.measured !== null && info.library) t = `${fmt(info.measured)} of ${fmt(info.library)} tracks measured.`;
      if(info.running || info.total) t += ` ${info.running ? 'Measuring' : 'Last run'}: ${fmt(info.done)} of ${fmt(info.total)}${info.failed ? `, ${fmt(info.failed)} could not be measured${info.reason ? ` (${info.reason})` : ''}` : ''}.`;
    }
    loudScanStatusEl.textContent = t.trim();
  };
  const refresh = ()=> apiGet('/api/loudness/scan').then(r=>{ info = r; paint(); }).catch(()=>{});
  const tick = ()=>{
    if(!settingsOverlay.classList.contains('show')){ clearInterval(timer); timer = null; return; }
    refresh();
  };
  new MutationObserver(()=>{
    if(settingsOverlay.classList.contains('show') && !timer){ refresh(); timer = setInterval(tick, 3000); }
  }).observe(settingsOverlay, { attributes: true, attributeFilter: ['class'] });
  const send = (path, body)=> apiPost(path, body).then(r=>{ info = r; paint(); }).catch(err=>{ loudScanStatusEl.textContent = err && err.message ? err.message : 'That did not work.'; });
  loudScanEl.addEventListener('change', ()=> send('/api/loudness/scan/auto', { enabled: loudScanEl.checked }));
  loudScanBtn.addEventListener('click', ()=> send('/api/loudness/scan', { action: info && info.running ? 'stop' : 'start' }));
}

debugNormalizeLoudnessEl.checked = GM.playerPrefs.normalizeEnabled();
debugNormalizeLoudnessEl.addEventListener('change', ()=>{
  GM.playerPrefs.setNormalize(debugNormalizeLoudnessEl.checked);
  syncNormalizeHint();
});

const ALL_EXTENSIONS = ["mp3","flac","m4a","ogg","wav","aiff"];
let currentExtensions = new Set(["mp3","flac","m4a"]);

const fieldEls = {
  musicRoot: document.getElementById('musicRoot'),
  backupRoot: document.getElementById('backupRoot')
};
const statusEls = {
  musicRoot: document.getElementById('statusMusicRoot'),
  backupRoot: document.getElementById('statusBackupRoot')
};
// UI field key -> backend field name
const FIELD_MAP = { musicRoot: 'music_root', backupRoot: 'backup_root' };

function renderExtChips(){
  extChipsEl.innerHTML = ALL_EXTENSIONS.map(ext=>
    `<div class="ext-chip ${currentExtensions.has(ext)?'active':''}" data-ext="${ext}">.${ext}</div>`
  ).join('');
}
extChipsEl.addEventListener('click', e=>{
  const chip = e.target.closest('.ext-chip');
  if(!chip) return;
  const ext = chip.dataset.ext;
  if(currentExtensions.has(ext)) currentExtensions.delete(ext);
  else currentExtensions.add(ext);
  renderExtChips();
});

function setFieldStatus(key, state, message){
  const el = statusEls[key];
  el.className = 'field-status' + (state ? ' ' + state : '');
  fieldEls[key].classList.remove('valid','invalid');
  if(state === 'ok') fieldEls[key].classList.add('valid');
  if(state === 'error') fieldEls[key].classList.add('invalid');
  el.innerHTML = message ? `<span class="dot"></span>${message}` : '';
}

function currentFormValues(){
  return {
    music_root: fieldEls.musicRoot.value.trim(),
    backup_root: fieldEls.backupRoot.value.trim(),
    extensions: [...currentExtensions],
    navidrome_url: navidromeUrlEl.value.trim(),
    navidrome_db_path: navidromeDbPathEl.value.trim(),
    lastfm_api_key: lastfmApiKeyEl.value.trim(),
    audiomuse_api_token: audiomuseTokenEl.value.trim(),
    fanart_api_key: fanartApiKeyEl.value.trim(),
    fanart_client_key: fanartClientKeyEl.value.trim(),
    listenbrainz_enabled: listenbrainzToggle.checked,
    listenbrainz_token: listenbrainzTokenEl.value.trim(),
    navidrome_username: navidromeUsernameEl.value.trim(),
    navidrome_password: navidromePasswordEl.value,
    navidrome_auto_scan: navidromeAutoScanToggle.checked,
    navidrome_full_scan: navidromeFullScanToggle.checked,
    discovery_artist_min_tracks: parseInt(discoveryArtistMinTracksEl.value, 10) || 0,
    discovery_album_min_tracks: parseInt(discoveryAlbumMinTracksEl.value, 10) || 0
  };
}

// Validates all three fields together against the real backend and updates
// every field's status — used by both the per-field Test buttons and Save,
// since the fields aren't really independent (e.g. backup root writability
// matters regardless of which field you clicked Test on).
async function validateAll(){
  Object.keys(statusEls).forEach(k=> setFieldStatus(k, 'checking', 'Checking…'));
  try{
    const result = await apiPost('/api/settings/validate', currentFormValues());
    Object.entries(FIELD_MAP).forEach(([uiKey, backendKey])=>{
      const r = result[backendKey];
      setFieldStatus(uiKey, r.ok ? 'ok' : 'error', r.message);
    });
    return Object.entries(FIELD_MAP).every(([uiKey, backendKey])=> result[backendKey].ok);
  } catch(err){
    console.error('Settings validation failed:', err);
    Object.keys(statusEls).forEach(k=> setFieldStatus(k, 'error', err.message || 'Unknown error'));
    return false;
  }
}

document.querySelectorAll('.btn-validate').forEach(btn=>{
  if(btn.id === 'btnTestNavidrome') return; // Navidrome test has its own handler
  btn.addEventListener('click', validateAll);
});

function formatBytes(n){
  if(!n) return '0 B';
  const units = ['B','KB','MB','GB','TB'];
  let i = 0;
  while(n >= 1024 && i < units.length - 1){ n /= 1024; i++; }
  return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

async function refreshBackupInfo(){
  backupInfoStat.textContent = 'Checking backup folder…';
  deleteAllBackupsBtn.disabled = true;
  try{
    const info = await apiGet('/api/settings/backup-info');
    backupInfoStat.textContent = info.file_count
      ? `${formatBytes(info.size_bytes)} across ${info.file_count} file${info.file_count === 1 ? '' : 's'}`
      : 'Backup folder is empty.';
    deleteAllBackupsBtn.disabled = info.file_count === 0;
  } catch(err){
    backupInfoStat.textContent = 'No backup folder configured yet.';
    deleteAllBackupsBtn.disabled = true;
  }
}

function openDeleteBackupsModal(){
  deleteBackupsStat.textContent = backupInfoStat.textContent;
  deleteBackupsConfirm.disabled = false;
  deleteBackupsConfirm.textContent = 'Yes, delete everything';
  deleteBackupsOverlay.classList.add('show');
}
function closeDeleteBackupsModal(){ deleteBackupsOverlay.classList.remove('show'); }

deleteAllBackupsBtn.addEventListener('click', openDeleteBackupsModal);
deleteBackupsCancel.addEventListener('click', closeDeleteBackupsModal);
deleteBackupsOverlay.addEventListener('click', e=>{ if(e.target === deleteBackupsOverlay) closeDeleteBackupsModal(); });
document.addEventListener('keydown', e=>{ if(e.key === 'Escape' && deleteBackupsOverlay.classList.contains('show')) closeDeleteBackupsModal(); });

deleteBackupsConfirm.addEventListener('click', async ()=>{
  deleteBackupsConfirm.disabled = true;
  deleteBackupsConfirm.textContent = 'Deleting…';
  try{
    await apiPost('/api/settings/backup-delete-all', {});
    closeDeleteBackupsModal();
    await refreshBackupInfo();
  } catch(err){
    deleteBackupsConfirm.disabled = false;
    deleteBackupsConfirm.textContent = 'Yes, delete everything';
    alert(`Could not delete backups: ${err.message}`);
  }
});

// Setup check (General tab): the server reports what is ready and what is missing.
const btnSetupCheck = document.getElementById('btnSetupCheck');
const setupCheckList = document.getElementById('setupCheckList');
async function runSetupCheck(){
  if(!setupCheckList) return;
  setupCheckList.textContent = 'Checking…';
  try{
    const r = await apiGet('/api/settings/setup-check');
    setupCheckList.replaceChildren(...r.checks.map(c=>{
      const row = document.createElement('div');
      row.className = 'setup-check-row is-' + c.status;
      const mark = document.createElement('span');
      mark.className = 'setup-check-mark';
      mark.textContent = c.status === 'ok' ? '\u2713' : c.status === 'warn' ? '!' : '\u2717';
      const text = document.createElement('span');
      text.className = 'setup-check-text';
      const title = document.createElement('strong');
      title.textContent = c.label;
      text.append(title, document.createTextNode(c.detail ? ' \u2013 ' + c.detail : ''));
      if(c.status !== 'ok' && c.hint){
        const hint = document.createElement('div');
        hint.className = 'setup-check-hint';
        hint.textContent = c.hint;
        text.append(hint);
      }
      row.append(mark, text);
      return row;
    }));
  } catch(err){
    setupCheckList.textContent = 'Could not run the check: ' + (err && err.message ? err.message : err);
  }
}
if(btnSetupCheck) btnSetupCheck.addEventListener('click', runSetupCheck);

async function openSettingsModal(){
  settingsOverlay.classList.add('show');
  saveStatus.textContent = 'Loading current settings…';
  Object.keys(statusEls).forEach(k=> setFieldStatus(k, '', ''));
  Object.values(fieldEls).forEach(el=> el.classList.remove('valid','invalid'));
  try{
    const s = await apiGet('/api/settings');
    fieldEls.musicRoot.value = s.music_root || '';
    fieldEls.backupRoot.value = s.backup_root || '';
    currentExtensions = new Set(s.extensions && s.extensions.length ? s.extensions : ['mp3','flac','m4a']);
    navidromeUrlEl.value = s.navidrome_url || '';
    navidromeDbPathEl.value = s.navidrome_db_path || '';
    lastfmApiKeyEl.value = s.lastfm_api_key || '';
    audiomuseTokenEl.value = s.audiomuse_api_token || '';
    fanartApiKeyEl.value = s.fanart_api_key || '';
    fanartClientKeyEl.value = s.fanart_client_key || '';
    listenbrainzToggle.checked = !!s.listenbrainz_enabled;
    listenbrainzTokenEl.value = s.listenbrainz_token || '';
    refreshListenbrainzStatus();
    navidromeUsernameEl.value = s.navidrome_username || '';
    navidromePasswordEl.value = s.navidrome_password || '';
    navidromeAutoScanToggle.checked = !!s.navidrome_auto_scan;
    navidromeFullScanToggle.checked = !!s.navidrome_full_scan;
    discoveryArtistMinTracksEl.value = s.discovery_artist_min_tracks ?? 10;
    discoveryAlbumMinTracksEl.value = s.discovery_album_min_tracks ?? 3;
    statusNavidrome.className = 'field-status';
    statusNavidrome.innerHTML = '';
  } catch(err){
    // Fall back to blank fields — this is likely the very first run, before config.json exists.
    fieldEls.musicRoot.value = '';
    fieldEls.backupRoot.value = '';
    currentExtensions = new Set(['mp3','flac','m4a']);
    navidromeUrlEl.value = '';
    navidromeDbPathEl.value = '';
    lastfmApiKeyEl.value = '';
    audiomuseTokenEl.value = '';
    fanartApiKeyEl.value = '';
    fanartClientKeyEl.value = '';
    listenbrainzToggle.checked = false;
    listenbrainzTokenEl.value = '';
    navidromeUsernameEl.value = '';
    navidromePasswordEl.value = '';
    navidromeAutoScanToggle.checked = false;
    navidromeFullScanToggle.checked = false;
    discoveryArtistMinTracksEl.value = 10;
    discoveryAlbumMinTracksEl.value = 3;
  }
  renderExtChips();
  refreshBackupInfo();
  if(window.GM && GM.downloadsSettings) GM.downloadsSettings.load();
  if(window.GM && GM.beetsSettings) GM.beetsSettings.load();
  debugDisableTransparencyEl.checked = document.documentElement.classList.contains('no-transparency');
  syncPlayerAutoMinimize();
  saveStatus.textContent = '';
  runSetupCheck();
}
function closeSettingsModal(){ settingsOverlay.classList.remove('show'); }

openSettings.addEventListener('click', openSettingsModal);
// First run (nothing configured yet): open Settings on its own, with the setup check, instead of showing an empty app.
(async function firstRunPrompt(){
  try{
    const s = await apiGet('/api/settings');
    if(!s.music_root || !s.navidrome_url){
      await openSettingsModal();
      if(window.GM && GM.ui) GM.ui.toast('Fill in the General tab and press Save.', {ms: 12000});
    }
  } catch(_){}
})();
closeSettings.addEventListener('click', closeSettingsModal);
cancelSettings.addEventListener('click', closeSettingsModal);
settingsOverlay.addEventListener('click', e=>{ if(e.target === settingsOverlay) closeSettingsModal(); });

saveSettings.addEventListener('click', async ()=>{
  saveSettings.disabled = true;
  saveStatus.textContent = 'Validating…';
  saveStatus.style.color = '';
  const allOk = await validateAll();
  if(allOk){
    try{
      await apiPost('/api/settings', currentFormValues());
      // The Downloads tab saves after the main form: /api/settings keeps the `downloads` section, so order is safe.
      if(window.GM && GM.downloadsSettings) await GM.downloadsSettings.save();
      if(window.GM && GM.beetsSettings) await GM.beetsSettings.save();
      saveStatus.textContent = 'All checks passed — settings saved.';
      saveStatus.style.color = 'var(--teal)';
      // Settings changed, so refresh the table/facets against the (possibly new) library.
      await populateFilterOptions(true);
      render();
      refreshBackupInfo();
      setTimeout(closeSettingsModal, 900);
    } catch(err){
      saveStatus.textContent = `Save failed: ${err.message}`;
      saveStatus.style.color = '#e0776b';
    }
  } else {
    saveStatus.textContent = 'Fix the highlighted fields before saving.';
    saveStatus.style.color = '#e0776b';
  }
  saveSettings.disabled = false;
});

// ---------------- Library cache reload ----------------
// Two buttons run this: the one in Settings > General and the icon in the header, next to Settings.
// ListenBrainz popularity: what the cache holds, and a manual "fetch now" (the library reload also starts a fetch).
let lbPoll = null;
async function refreshListenbrainzStatus(){
  if(!listenbrainzStatusEl) return;
  try{
    const st = await apiGet('/api/listenbrainz/status');
    const n = v => Number(v || 0).toLocaleString();
    let text = '';
    if(!st.enabled) text = 'Off.';
    else if(st.tracks && !st.tracks_with_id) text = 'No track has a MusicBrainz recording id yet: reload the library once so it is read.';
    else if(st.running) text = `Fetching: ${n(st.done)} of ${n(st.total)}…`;
    else text = `${n(st.with_data)} of ${n(st.tracks_with_id)} tracks with an id have listener data.`;
    if(st.error) text += ` Last run stopped: ${st.error}`;
    listenbrainzStatusEl.textContent = text;
    listenbrainzStatusEl.className = 'field-status' + (st.error ? ' invalid' : '');
    if(st.running && !lbPoll) lbPoll = setInterval(refreshListenbrainzStatus, 2000);
    if(!st.running && lbPoll){ clearInterval(lbPoll); lbPoll = null; }
  } catch(_){ listenbrainzStatusEl.textContent = ''; }
}
if(listenbrainzFetchBtn) listenbrainzFetchBtn.addEventListener('click', async () => {
  listenbrainzFetchBtn.disabled = true;
  try{
    await apiPost('/api/listenbrainz/sync', {});
  } catch(err){
    listenbrainzStatusEl.textContent = err.message || 'Could not start the fetch. Save the settings with the switch on first.';
    listenbrainzStatusEl.className = 'field-status invalid';
    listenbrainzFetchBtn.disabled = false;
    return;
  }
  listenbrainzFetchBtn.disabled = false;
  refreshListenbrainzStatus();
});

const reloadLibraryBtns = [reloadLibraryBtn, document.getElementById('reloadLibraryHeaderBtn')].filter(Boolean);
async function reloadLibraryCache(){
  if(reloadLibraryBtns.some(b => b.disabled)) return;
  // The button keeps its glyph; a thin progress bar runs along its bottom edge while it works (.is-busy, components.css).
  reloadLibraryBtns.forEach(b => { b.disabled = true; b.classList.add('is-busy'); b.setAttribute('aria-busy', 'true'); });
  try{
    const result = await apiPost('/api/navidrome/library/reload', {});
    trackCache.clear();
    genreCounts = null;
    await render();
    reloadLibraryBtns.forEach(b => { b.title = `Library cache reloaded — ${result.count} tracks`; });
  } catch(err){
    alert(`Could not reload the library cache: ${err.message}`);
  } finally{
    reloadLibraryBtns.forEach(b => { b.classList.remove('is-busy'); b.removeAttribute('aria-busy'); b.disabled = false; });
  }
}
reloadLibraryBtns.forEach(b => b.addEventListener('click', reloadLibraryCache));

// ---------------- Navidrome scan ----------------
function setNavidromeStatus(state, message){
  statusNavidrome.className = 'field-status' + (state ? ' ' + state : '');
  statusNavidrome.innerHTML = message ? `<span class="dot"></span>${message}` : '';
}

// Tests whatever's currently typed in the Settings fields, even if unsaved —
// mirrors the per-field Test buttons above, which validate before Save too.
btnTestNavidrome.addEventListener('click', async ()=>{
  btnTestNavidrome.disabled = true;
  setNavidromeStatus('checking', 'Triggering test scan…');
  try{
    const result = await apiPost('/api/navidrome/scan', {
      url: navidromeUrlEl.value.trim(),
      username: navidromeUsernameEl.value.trim(),
      password: navidromePasswordEl.value,
      full: false
    });
    setNavidromeStatus('ok', `Connected — ${result.scan_type} scan started.`);
  } catch(err){
    setNavidromeStatus('error', err.message || 'Could not reach Navidrome');
  } finally{
    btnTestNavidrome.disabled = false;
  }
});

/* ------------------------------------------------------------------ */
/* Settings tabs + Keyboard panel bootstrap                            */
/* Keeps the General fields exactly as they were; adds a Keyboard tab  */
/* that hosts the keybind manager (GM.keybinds).                       */
/* ------------------------------------------------------------------ */

(function () {
  function bindTabs() {
    var overlay = document.getElementById('settingsOverlay');
    if (!overlay) return;

    var tabs = overlay.querySelectorAll('.settings-tab');
    var panels = {
      general: document.getElementById('settingsGeneralPanel'),
      playback: document.getElementById('settingsPlaybackPanel'),
      appearance: document.getElementById('settingsAppearancePanel'),
      keybinds: document.getElementById('settingsKeybindsPanel'),
      downloads: document.getElementById('settingsDownloadsPanel'),
      devices: document.getElementById('settingsDevicesPanel'),
      beets: document.getElementById('settingsBeetsPanel')
    };

    /* Overflow cue for the tab strip: arrows + edge fades when tabs are cut off. */
    var strip = document.getElementById('settingsTabs');
    var wrap = document.getElementById('settingsTabsWrap');
    var nudged = false;
    var ARROW_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

    function updateCue() {
      if (!strip || !wrap) return;
      var max = strip.scrollWidth - strip.clientWidth;
      wrap.classList.toggle('has-left', strip.scrollLeft > 4);
      wrap.classList.toggle('has-right', max > 4 && strip.scrollLeft < max - 4);
    }

    function addArrow(dir) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'settings-tabs-arrow settings-tabs-arrow--' + (dir < 0 ? 'left' : 'right');
      b.tabIndex = -1;
      b.setAttribute('aria-label', dir < 0 ? 'Show previous tabs' : 'Show more tabs');
      b.innerHTML = ARROW_SVG;
      b.addEventListener('click', function () {
        strip.scrollBy({ left: dir * strip.clientWidth * 0.7, behavior: 'smooth' });
      });
      wrap.appendChild(b);
    }

    function revealTab(tab) {
      if (!strip) return;
      var pad = 44; /* clear of the arrow + fade zone */
      var left = tab.offsetLeft - pad;
      var right = tab.offsetLeft + tab.offsetWidth + pad - strip.clientWidth;
      if (left < strip.scrollLeft) strip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
      else if (right > strip.scrollLeft) strip.scrollTo({ left: right, behavior: 'smooth' });
    }

    /* One small peek the first time the strip is visible and overflowing. */
    function nudgeOnce() {
      if (nudged || strip.scrollWidth - strip.clientWidth <= 4) return;
      nudged = true;
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      strip.scrollTo({ left: 48, behavior: 'smooth' });
      setTimeout(function () { strip.scrollTo({ left: 0, behavior: 'smooth' }); }, 650);
    }

    if (strip && wrap) {
      addArrow(-1);
      addArrow(1);
      strip.addEventListener('scroll', updateCue, { passive: true });
      if (window.ResizeObserver) {
        /* Fires when the modal opens (display: none to visible) and on rotate / resize. */
        new ResizeObserver(function () { updateCue(); nudgeOnce(); }).observe(strip);
      } else {
        window.addEventListener('resize', updateCue);
      }
      updateCue();
    }

    Array.prototype.forEach.call(tabs, function (tab) {
      tab.addEventListener('click', function () {
        var name = tab.dataset.tab;
        revealTab(tab);
        Array.prototype.forEach.call(tabs, function (t) {
          var on = t === tab;
          t.classList.toggle('active', on);
          t.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        Object.keys(panels).forEach(function (k) {
          if (panels[k]) panels[k].classList.toggle('active', k === name);
        });
        if (name === 'devices' && window.GM && GM.devices) GM.devices.refresh();
        if (name === 'keybinds' && window.GM && GM.keybinds) {
          GM.keybinds.refreshPanel(panels.keybinds);
        }
      });
    });

    /* Stop any in-progress capture when the modal closes. */
    ['closeSettings', 'cancelSettings'].forEach(function (id) {
      var b = document.getElementById(id);
      if (b) b.addEventListener('click', function () {
        if (window.GM && GM.keybinds) GM.keybinds.stopCapture(true);
      });
    });
  }

  function bootKeybinds() {
    if (!window.GM || !GM.keybinds) return;
    GM.keybinds.init();
    var panel = document.getElementById('settingsKeybindsPanel');
    if (panel) GM.keybinds.buildPanel(panel);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      bindTabs();
      bootKeybinds();
    });
  } else {
    bindTabs();
    bootKeybinds();
  }
})();
