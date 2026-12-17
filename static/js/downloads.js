// Downloads store: the one place that talks to /api/downloads, so progress keeps arriving while another tab is open
// and the header pill can show activity from anywhere. Classic script; attaches GM.downloads.
//
//   const off = GM.downloads.subscribe(state => ...);   // fires on every change (batched per tick); returns unsubscribe
//   GM.downloads.get()                                  // the live state object (read-only by convention)
//   Album search (YouTube Music): searchArtists(q) / artistAlbums(artistId) / albumLink(albumId) -> {url, title, artist, year, track_count} / ownedAlbums(artist, titles) -> {title: 'exact'|'similar'}
//   await GM.downloads.previewJob(url) / enqueue(url, {artist, album}) / deleteJob(id) / clearFinished() / runImport() / saveSettings({...})
//   NO MATCH review: startReview() / startReviewFolder(folder) / answer(text) / cancelReview() / takeOver() / isOwner();
//   the live session is state.review = {id, owner, folder, startedAt, extra, model} (model: js/nomatch-model.js).
//   Library identify: identifyPlan(sel) / identifyStart(sel) / identifyCancel() / identifyDecide(opId, action);
//   state.identify = {op_id, running, step, total, label, trackIds} and state.decision = {op_id, count} while genres await a choice.
//
// Gotcha: the WebSocket is opened when this script loads, not when the Downloads tab opens, and reconnects with
// backoff. A reconnect re-fetches everything, so events missed while it was down never leave the list stale.
(function(){
  const GM = window.GM, API = '/api/downloads';
  const LOG_LINES = 12;

  const state = {
    connected: false,
    loaded: false,
    saveDir: '',
    jobs: new Map(),                 // id -> job, as the server sends it
    beets: {busy: false, kind: null, target: ''},
    nomatch: null,                   // active NO MATCH session snapshot, or null
    review: null,                    // {id, owner, folder, startedAt, extra, model} while a NO MATCH session is open
    identify: null,                  // the library identify run in progress (any device started it)
    decision: null,                  // {op_id, count}: a finished run whose changed genres wait for keep / overwrite
    nomatchCount: null,              // files in the NO MATCH folder
    importing: false,                // this page started a quiet import and is waiting for it
    lastImport: null,                // the last beet_finished payload
    log: [],                         // last output lines of the running import
    waiting: null,                   // files waiting in the download folder (count)
    settings: null,                  // GET /settings
    scanPaths: null,                 // GET /scan-paths
    skipNotes: [],                   // GET /beets/nomatch/notes: why the sweep put folders into NO MATCH
  };
  let libraryStamp = null;           // server's library version as of the last event; a different one on reconnect = missed a reload
  const subs = new Set();
  let queued = false;

  function emit(){
    if(queued) return;
    queued = true;
    Promise.resolve().then(() => {
      queued = false;
      subs.forEach(fn => { try{ fn(state); }catch(err){ console.error('[downloads] subscriber failed', err); } });
    });
  }

  // A per-tab id: a reload keeps it, so the tab keeps ownership of a NO MATCH session it started.
  const clientId = (() => {
    try{
      let id = sessionStorage.getItem('gm.downloads.clientId');
      if(!id){
        id = Array.from(crypto.getRandomValues(new Uint8Array(16))).map(b => b.toString(16).padStart(2, '0')).join('');
        sessionStorage.setItem('gm.downloads.clientId', id);
      }
      return id;
    }catch(_){ return ''; }
  })();

  // ---- derived ---------------------------------------------------------------------------
  const ACTIVE_PHASES = new Set(['pending', 'downloading']);
  const activeCount = () => { let n = 0; state.jobs.forEach(j => { if(ACTIVE_PHASES.has(j.phase)) n++; }); return n; };
  const jobTitle = j => (j.uploader ? `${j.uploader} - ${j.playlist}` : j.playlist) || j.url || '';
  const sortedJobs = () => Array.from(state.jobs.values()).sort((a, b) => (Date.parse(b.added_at) || 0) - (Date.parse(a.added_at) || 0));
  const beetsBusy = () => !!(state.beets.busy || state.importing);
  // The folder the quiet import scans: the Auto ID folder when set, else where downloads are saved.
  const importFolder = () => (state.scanPaths && state.scanPaths.auto_folder) || state.saveDir || '';
  const isOwner = () => !state.review || !state.review.owner || state.review.owner === clientId;

  // ---- NO MATCH review session ---------------------------------------------------------------
  // The model lives here, not in the panel, so output keeps being collected while the panel is closed
  // and a page that opens mid-session (or reloads) rebuilds it from the server's snapshot.
  function beginReview(session){
    if(state.review && state.review.id === session.session_id){
      state.review.owner = session.owner || '';
      return;
    }
    refreshSkipNotes();
    state.review = {
      id: session.session_id, owner: session.owner || '', folder: session.folder || session.no_match_dir || '',
      startedAt: Date.now(), extra: session.extra || {}, model: GM.nomatch.createModel(session.folder || session.no_match_dir || ''),
    };
  }
  function restoreReview(snap){
    state.review = null;
    beginReview(snap);
    (snap.output || []).forEach(line => state.review.model.pushOutput(line));
    if(snap.last_prompt) state.review.model.pushPrompt(snap.last_prompt);
  }
  const forThisSession = msg => !msg.session_id || (state.review && state.review.id === msg.session_id);

  // ---- events ------------------------------------------------------------------------------
  function handle(msg){
    switch(msg.type){
      case 'hello':
        state.nomatch = msg.nomatch && !msg.nomatch.finished ? msg.nomatch : null;
        if(state.nomatch) restoreReview(state.nomatch); else state.review = null;
        if(msg.library_stamp){
          // Reconnected after the server reloaded the library while this page was not listening: catch up.
          if(libraryStamp && libraryStamp !== msg.library_stamp) announceLibraryRefreshed({changed: true, reason: 'reconnect', library_stamp: msg.library_stamp});
          libraryStamp = msg.library_stamp;
        }
        break;
      case 'job_added': case 'job_progress': case 'job_finished':
        if(msg.job) state.jobs.set(msg.job.id, msg.job);
        if(msg.type === 'job_finished') scheduleCounts();     // a finished download leaves files in the folder
        break;
      case 'job_deleted':
        state.jobs.delete(msg.job_id);
        break;
      case 'refresh':
        state.jobs = new Map(Object.entries(msg.jobs || {}));
        break;
      case 'beet_started':
        state.beets = {busy: true, kind: 'import', target: msg.save_dir || ''};
        state.log = [];
        break;
      case 'beet_output':
        state.log = state.log.concat(msg.line).slice(-LOG_LINES);
        break;
      case 'beet_finished':
        state.beets = {busy: false, kind: null, target: ''};
        state.lastImport = msg;
        if(typeof msg.unmatched_count === 'number') state.waiting = msg.unmatched_count;
        scheduleCounts();     // files moved out of the folder, some into NO MATCH
        if(msg.swept_count) refreshSkipNotes();
        break;
      case 'beet_nomatch_started':
        state.beets = {busy: true, kind: 'nomatch', target: msg.no_match_dir || ''};
        state.nomatch = {session_id: msg.session_id, owner: msg.owner, folder: msg.no_match_dir, finished: false,
          extra: {op_id: msg.op_id, label: msg.label, step: msg.step, total: msg.total}};
        beginReview(state.nomatch);
        break;
      case 'beet_nomatch_output':
        if(state.review && forThisSession(msg)) state.review.model.pushOutput(msg.line);
        break;
      case 'beet_nomatch_prompt':
        if(state.review && forThisSession(msg)) state.review.model.pushPrompt(msg.text);
        break;
      case 'beet_nomatch_owner':
        if(state.nomatch && state.nomatch.session_id === msg.session_id) state.nomatch = Object.assign({}, state.nomatch, {owner: msg.owner});
        if(state.review && forThisSession(msg)) state.review.owner = msg.owner || '';
        break;
      case 'beet_nomatch_finished': {
        const mine = state.review && forThisSession(msg);
        // One step of a longer identify run ending is not the end of the review: the panel stays open for the next.
        const stepOfRun = !!(msg.op_id && state.identify && state.identify.running && state.identify.op_id === msg.op_id);
        if(!stepOfRun) state.beets = {busy: false, kind: null, target: ''};
        state.nomatch = null;
        state.review = null;
        if(mine && !stepOfRun && GM.nomatchPanel) GM.nomatchPanel.close();
        if(mine && !stepOfRun && GM.ui && GM.ui.toast) GM.ui.toast(msg.returncode === 0 ? 'NO MATCH review finished.' : 'NO MATCH review ended.', {kind: msg.returncode === 0 ? 'ok' : 'info', source: 'Beets', title: msg.returncode === 0 ? 'NO MATCH review finished' : 'NO MATCH review ended'});
        refreshNomatchCount();
        break;
      }
      case 'identify_started':
        state.identify = {op_id: msg.op_id, running: true, step: 0, total: msg.total, label: '', owner: msg.owner,
          trackIds: state.identify && state.identify.pendingIds || []};
        break;
      case 'identify_progress':
        if(state.identify && state.identify.op_id === msg.op_id) Object.assign(state.identify, {step: msg.step, total: msg.total, label: msg.label});
        break;
      case 'identify_finished': {
        const run = state.identify && state.identify.op_id === msg.op_id ? state.identify : null;
        if(run){
          run.running = false;
          if(window.trackCache) (run.trackIds || []).forEach(id => window.trackCache.delete(id));   // tags may have changed
        }
        state.beets = {busy: false, kind: null, target: ''};
        scheduleCounts();
        if(GM.nomatchPanel) GM.nomatchPanel.close();
        if(msg.awaiting_decision) state.decision = {op_id: msg.op_id, count: msg.genre_changes};
        announceIdentify(msg, run);
        state.identify = null;
        break;
      }
      case 'identify_decided':
        if(state.decision && state.decision.op_id === msg.op_id) state.decision = null;
        break;
      case 'library_changed':
        scheduleCounts();
        announceLibraryChange(msg.navidrome_scan, msg.source, msg.albums);
        break;
      case 'library_refreshing':
        document.dispatchEvent(new CustomEvent('gm:library-refreshing', {detail: msg}));
        return;
      case 'library_refreshed':
        libraryStamp = msg.library_stamp || libraryStamp;
        announceLibraryRefreshed(msg);
        return;
      case 'library_refresh_failed':
        document.dispatchEvent(new CustomEvent('gm:library-refresh-failed', {detail: msg}));
        return;
      default:
        return;
    }
    emit();
  }

  // The server reloaded its library cache. js/library-sync.js (and the Albums view) listen for this and re-read what
  // is on screen; `changed` is false when the reload found nothing new.
  function announceLibraryRefreshed(detail){
    document.dispatchEvent(new CustomEvent('gm:library-refreshed', {detail}));
  }

  // Beets or an identify run moved files. With auto-scan on, the server reloads the library itself once Navidrome
  // has finished scanning (library_refreshed follows); with it off nothing will happen until a scan is started.
  function announceLibraryChange(scan, source, albums){
    if(!GM.ui || !GM.ui.toast) return;
    const what = source === 'identify' ? 'Identify' : source === 'move' ? 'Move' : 'Import';
    // The albums beets imported with a match (artist, album, year): named in the toast. Their covers come with the "Library updated"
    // toast that follows once Navidrome has scanned them.
    const items = (albums || []).map(a => ({title: `${GM.albumName ? GM.albumName(a.album) : a.album}${a.year ? ` (${a.year})` : ''}`, sub: a.artist}));
    const named = items.length ? `${what} finished: ${items.length === 1 ? '1 album' : items.length + ' albums'} added` : `${what} finished`;
    if(scan && scan.triggered){
      GM.ui.toast(`${what} finished. Navidrome is scanning.`, {ms: items.length ? 8000 : 5000, source: 'Beets', title: items.length ? named : `${what} finished`, detail: 'Navidrome is scanning.', items});
      return;
    }
    // "Navidrome auto-scan", spelled out: a bare "auto-scan" reads as Auto ID (Identify automatically).
    const failed = !!(scan && scan.error);
    const why = failed ? 'the Navidrome scan request failed' : 'Navidrome auto-scan is off';
    const hint = failed ? 'Scan Navidrome to update the library.' : 'Turn on "Auto-scan after every write to files" in Settings, or scan now.';
    GM.ui.toast(`${what} finished, but ${why}. ${hint}`, {
      ms: 9000, source: 'Beets', title: `${what} finished, but ${why}`, detail: hint, items,
      action: {label: 'Scan now', onClick: () => {
        GM.api.post('/api/navidrome/scan', {})
          .catch(err => GM.ui.toast(err.message, {kind: 'error'}));
      }},
    });
  }

  function announceIdentify(msg, run){
    if(!GM.ui || !GM.ui.toast) return;
    if(msg.status === 'failed'){
      GM.ui.toast(`Identify stopped: ${msg.error || 'an error'}${msg.restored ? ' The library database was restored from the copy made before the run.' : ''}`, {kind: 'error', ms: 12000, source: 'Beets', title: 'Identify stopped', detail: `${msg.error || 'An error'}.${msg.restored ? ' The library database was restored from the copy made before the run.' : ''}`});
    } else if(msg.status === 'cancelled'){
      GM.ui.toast('Identify cancelled. Steps already applied are kept.', {kind: 'info', source: 'Beets', title: 'Identify cancelled', detail: 'Steps already applied are kept.'});
    } else if(!msg.awaiting_decision){
      GM.ui.toast('Identify finished. Genres were not changed.', {kind: 'ok', source: 'Beets', title: 'Identify finished', detail: 'Genres were not changed.'});
    }
    // A genre decision opens its dialog on the device that started the run; everywhere else the header pill offers it.
    if(msg.awaiting_decision && run && run.owner === clientId && GM.identify) GM.identify.showDecision(msg.op_id);
  }

  // ---- connection --------------------------------------------------------------------------
  let ws = null, retry = 0, retryTimer = null;

  function connect(){
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    try{ ws = new WebSocket(`${proto}//${location.host}${API}/ws?client_id=${clientId}`); }
    catch(_){ scheduleRetry(); return; }
    ws.onopen = () => { retry = 0; state.connected = true; emit(); refresh(); };
    ws.onmessage = ev => { let msg; try{ msg = JSON.parse(ev.data); }catch(_){ return; } handle(msg); };
    ws.onclose = () => { state.connected = false; emit(); scheduleRetry(); };
    ws.onerror = () => { try{ ws.close(); }catch(_){} };
  }
  function scheduleRetry(){
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, Math.min(1000 * 2 ** retry, 15000));
    retry = Math.min(retry + 1, 5);
  }

  // ---- loading -----------------------------------------------------------------------------
  async function refresh(){
    const [jobs, status, settings, paths] = await Promise.allSettled([
      GM.api.get(`${API}/jobs`),
      GM.api.get(`${API}/beets/status`),
      GM.api.get(`${API}/settings`),
      GM.api.get(`${API}/scan-paths`),
    ]);
    if(jobs.status === 'fulfilled'){
      state.saveDir = jobs.value.save_dir || state.saveDir;
      state.jobs = new Map(Object.entries(jobs.value.jobs || {}));
    }
    if(status.status === 'fulfilled'){
      const lock = status.value.lock || {};
      state.beets = {busy: !!lock.busy, kind: lock.kind || null, target: lock.target || ''};
      const nm = status.value.nomatch;
      state.nomatch = nm && !nm.finished ? nm : null;
      if(state.nomatch && !(state.review && state.review.id === state.nomatch.session_id)) restoreReview(state.nomatch);
      if(!state.nomatch) state.review = null;
    }
    try{
      const ops = (await GM.api.get(`${API}/identify/ops`)).ops || [];
      const running = ops.find(o => o.status === 'running');
      if(running && !(state.identify && state.identify.running)) state.identify = {op_id: running.id, running: true, step: running.steps_done, total: running.steps_total, label: '', trackIds: []};
      const waiting = ops.find(o => o.awaiting_decision);
      state.decision = waiting ? {op_id: waiting.id, count: (waiting.genre_changes || []).length} : null;
    }catch(_){ /* an older server: no identify */ }
    if(settings.status === 'fulfilled'){ state.settings = settings.value; state.saveDir = settings.value.save_dir || state.saveDir; }
    if(paths.status === 'fulfilled') state.scanPaths = paths.value;
    state.loaded = true;
    emit();
    refreshWaiting();
    refreshNomatchCount();
  }

  // Files waiting in the folder the import scans (the server picks the Auto ID folder when set, else the save folder).
  async function refreshWaiting(){
    try{
      state.waiting = (await GM.api.get(`${API}/beets/unmatched-count`)).count;
      emit();
    }catch(_){ /* the card shows a dash */ }
  }

  // Why each swept folder is in NO MATCH; the review panel shows it on that folder's card.
  async function refreshSkipNotes(){
    try{
      state.skipNotes = (await GM.api.get(`${API}/beets/nomatch/notes`)).notes || [];
      emit();
    }catch(_){ /* the cards just show no note */ }
  }

  // Both counters, after anything that adds or moves files. Debounced: several downloads can finish together.
  let countsTimer = null;
  function scheduleCounts(){
    clearTimeout(countsTimer);
    countsTimer = setTimeout(() => { refreshWaiting(); refreshNomatchCount(); }, 400);
  }

  async function refreshNomatchCount(){
    try{ state.nomatchCount = (await GM.api.get(`${API}/beets/nomatch-count`)).count; emit(); }
    catch(_){ /* the card shows a dash */ }
  }

  // ---- actions -----------------------------------------------------------------------------
  // What the review dialog shows before a download: the guessed artist and album, track count and titles.
  const previewJob = url => GM.api.post(`${API}/jobs/preview`, {url});
  // What the library already holds for this artist and album (or single: kind "track" and its title).
  const checkDuplicates = (artist, album, kind, tracks) => GM.api.post(`${API}/duplicates`, {artist, album, kind: kind || 'playlist', tracks: tracks || []});

  // Album search: artist name -> candidate artists -> every album of one artist -> the playlist URL to download.
  const searchArtists = q => GM.api.get(`${API}/album-search/artists?q=${encodeURIComponent(q)}`).then(r => r.artists || []);
  const artistAlbums = id => GM.api.get(`${API}/album-search/albums?artist_id=${encodeURIComponent(id)}`);
  const ownedAlbums = (artist, titles) => GM.api.post(`${API}/album-search/owned`, {artist, titles}).then(r => r.owned || {});
  const albumLink = id => GM.api.get(`${API}/album-search/link?album_id=${encodeURIComponent(id)}`);

  // `names` = {artist, album} confirmed in the dialog; empty values are worked out by the server.
  async function enqueue(url, names = {}){
    // names.replace = the duplicate matches the person chose to overwrite ("Download and overwrite")
    const r = await GM.api.post(`${API}/jobs`, {url, artist: names.artist || '', album: names.album || '', thumb: names.thumb || '', replace_matches: names.replace || []});
    if(!state.connected) await refresh();     // no event will arrive to show the new row
    return r;
  }
  async function deleteJob(id){
    await GM.api.del(`${API}/jobs/${encodeURIComponent(id)}`);
    state.jobs.delete(id);
    emit();
  }
  async function clearFinished(){
    const r = await GM.api.post(`${API}/jobs/clear`, {});
    await refresh();            // do not rely on the broadcast alone: the list must match the server when this returns
    return r;
  }

  async function runImport(){
    if(beetsBusy()) return null;
    state.importing = true;
    state.log = [];
    emit();
    try{
      const result = await GM.api.post(`${API}/beets/import`, {save_dir: importFolder()});
      state.lastImport = result;
      if(typeof result.unmatched_count === 'number') state.waiting = result.unmatched_count;
      return result;
    } finally {
      state.importing = false;
      emit();
    }
  }

  async function saveSettings(patch){
    const body = Object.assign({save_dir: state.saveDir}, patch || {});
    const saved = await GM.api.post(`${API}/settings`, body);
    state.settings = saved;
    state.saveDir = saved.save_dir || state.saveDir;
    emit();
    return saved;
  }
  async function saveScanPaths(autoFolder){
    const current = state.scanPaths || {};
    state.scanPaths = await GM.api.post(`${API}/scan-paths`, {auto_folder: autoFolder, manual_folder: current.manual_folder || '', history: current.history || []});
    emit();
    refreshWaiting();
    return state.scanPaths;
  }

  // Starting a session also opens the panel on THIS device; other devices see the pill and can open it themselves.
  async function startReview(){
    const r = await GM.api.post(`${API}/beets/nomatch/start`, {client_id: clientId});
    if(GM.nomatchPanel) GM.nomatchPanel.open();
    return r;
  }
  async function startReviewFolder(folder){
    const r = await GM.api.post(`${API}/beets/manual/start`, {folder, client_id: clientId});
    if(GM.nomatchPanel) GM.nomatchPanel.open();
    return r;
  }
  async function answer(text){
    const rv = state.review;
    if(!rv) throw new Error('No NO MATCH session is open.');
    await GM.api.post(`${API}/beets/nomatch/answer`, {text, session_id: rv.id, client_id: clientId});
    rv.model.markAnswered();
    emit();
  }
  async function cancelReview(){
    const rv = state.review;
    if(!rv) return;
    await GM.api.post(`${API}/beets/nomatch/cancel`, {session_id: rv.id, client_id: clientId});
  }
  async function takeOver(){
    const rv = state.review;
    if(!rv) return;
    await GM.api.post(`${API}/beets/nomatch/takeover`, {session_id: rv.id, client_id: clientId});
  }

  const selBody = sel => ({track_ids: sel.trackIds || [], album_ids: sel.albumIds || [], mode: sel.mode || '', client_id: clientId});
  const identifyPlan = sel => GM.api.post(`${API}/identify/plan`, selBody(sel));
  async function identifyStart(sel, trackIds){
    state.identify = {pendingIds: trackIds || sel.trackIds || []};       // picked up by identify_started, for the cache purge
    try{ return await GM.api.post(`${API}/identify/start`, selBody(sel)); }
    catch(err){ state.identify = null; throw err; }
  }
  const identifyCancel = () => state.identify && state.identify.running
    ? GM.api.post(`${API}/identify/ops/${state.identify.op_id}/cancel`, {}) : Promise.resolve(null);
  const identifyDecide = (opId, action) => GM.api.post(`${API}/identify/ops/${opId}/genres`, {action});
  const identifyOp = opId => GM.api.get(`${API}/identify/ops/${opId}`);

  GM.downloads = {
    clientId,
    get: () => state,
    subscribe(fn){ subs.add(fn); try{ fn(state); }catch(err){ console.error(err); } return () => subs.delete(fn); },
    refresh, activeCount, jobTitle, sortedJobs, beetsBusy, importFolder,
    enqueue, previewJob, checkDuplicates, searchArtists, artistAlbums, albumLink, ownedAlbums, deleteJob, clearFinished, runImport, saveSettings, saveScanPaths, refreshNomatchCount, clientId,
    startReview, startReviewFolder, answer, cancelReview, takeOver, isOwner,
    identifyPlan, identifyStart, identifyCancel, identifyDecide, identifyOp,
  };

  // ---- header pill -------------------------------------------------------------------------
  // Shows only while something is happening; click opens the Downloads tab. A busy button keeps its label and
  // gets .is-busy (a thin moving bar), like every other button that is doing work.
  function pillModel(){
    const run = state.identify && state.identify.running ? state.identify : null;
    if(state.review){
      const needsMe = isOwner() && state.review.model.state.prompt;
      if(needsMe) return {label: 'Answer needed', tone: 'primary', busy: false, title: 'beets is waiting for your answer'};
      if(run) return {label: `Identifying ${run.step}/${run.total}`, tone: 'soft', busy: true, title: run.label || 'A library identify run is in progress'};
      if(isOwner()) return {label: 'Reviewing', tone: 'soft', busy: true, title: 'A NO MATCH session is running'};
      return {label: 'Review open', tone: 'soft', busy: false, title: 'A NO MATCH session is open on another device'};
    }
    if(run) return {label: `Identifying ${run.step}/${run.total}`, tone: 'soft', busy: true, title: run.label || 'A library identify run is in progress'};
    if(state.decision) return {label: 'Genre decision', tone: 'primary', busy: false, title: 'Changed genres are waiting for your choice'};
    if(beetsBusy()) return {label: 'Identifying', tone: 'soft', busy: true, title: 'Files are being identified'};
    const n = activeCount();
    if(n) return {label: n === 1 ? '1 download' : `${n} downloads`, tone: 'soft', busy: true, title: 'Downloads in progress'};
    return null;
  }

  function bindPill(){
    const pill = document.getElementById('downloadsPill');
    if(!pill) return;
    pill.addEventListener('click', () => {
      if(state.review && GM.nomatchPanel) { GM.nomatchPanel.open(); return; }
      if(state.identify && state.identify.running && GM.nomatchPanel) { GM.nomatchPanel.open(); return; }
      if(state.decision && GM.identify) { GM.identify.showDecision(state.decision.op_id); return; }
      GM.dlOpenQueue = true;
      if(GM.router) GM.router.navigateTo('downloads'); else location.hash = '#downloads';
      window.dispatchEvent(new Event('gm:dl-queue'));
    });
    subs.add(() => {
      const m = pillModel();
      pill.hidden = !m;
      if(!m) return;
      pill.textContent = m.label;
      pill.title = m.title;
      pill.classList.toggle('ui-btn--primary', m.tone === 'primary');
      pill.classList.toggle('ui-btn--soft', m.tone !== 'primary');
      pill.classList.toggle('is-busy', m.busy);
      pill.setAttribute('aria-busy', m.busy ? 'true' : 'false');
    });
  }

  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { bindPill(); connect(); });
  else { bindPill(); connect(); }
})();
