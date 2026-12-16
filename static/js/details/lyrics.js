// Lyrics screen: a detail screen (GM.detail kind "lyrics") like the album and artist ones. Classic script; GM.lyrics {open, close, isOpen}.
//
// Same header (back arrow, "Lyrics: <track>") and the app's own player at the bottom. Desktop: the cover in the left column
// with the glyph buttons under it; title and "artist · album" (mono, white) on the right over a timing row and the lyrics, which
// scroll in their own frame, so the cover never moves. Phone: no cover; the buttons sit on a ribbon right under the header.
// With time codes the current line is highlighted from the audio clock and the frame follows it until you scroll by hand;
// tapping a line seeks. The screen always shows the PLAYING track: a track change (gm:trackchange, player.js) loads the new
// lyrics from the top. Key: "l" (player.lyrics in keybinds.js) opens and closes the screen.
// Source order (server, app/lyrics.py): sidecar file, Navidrome, cache, LRCLIB (when "look up automatically" is on, or on
// "Find lyrics again"). Buttons: edit (paste, or tap-to-sync), find again, save to a file, library coverage + bulk fetch, remove.
(function(){
  const GM = window.GM, h = GM.h, ui = GM.ui;
  const API = '/api/lyrics';
  const enc = encodeURIComponent;
  const AUTO_KEY = 'gm.lyrics.auto';
  const TAP_LATENCY = 0.15;                 // seconds a tap lags behind the line start, taken off each stamp
  const SVG = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON_REFRESH = SVG('<path d="M20 11a8 8 0 0 0-14.5-4.2L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.5 4.2L20 15.5M20 20v-4.5h-4.5"/>');
  const ICON_SAVE = SVG('<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>');
  const ICON_CHART = SVG('<path d="M5 20V10M12 20V4M19 20v-7"/>');

  const audio = () => document.getElementById('playerAudio');
  const autoFetch = () => localStorage.getItem(AUTO_KEY) !== '0';
  const stampOf = t => { const cs = Math.round(Math.max(0, t) * 100); return `[${String(Math.floor(cs / 6000)).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}]`; };
  const toLrc = lines => lines.map(l => (l.t == null ? '' : stampOf(l.t)) + l.text).join('\n');
  const STAMPS_RE = /^(\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+/;

  // Index of the line playing at time t: the last line whose start is <= t, -1 before the first. `times` is ascending.
  function activeIndex(times, t){
    let lo = 0, hi = times.length - 1, ans = -1;
    while(lo <= hi){
      const mid = (lo + hi) >> 1;
      if(times[mid] <= t){ ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  let nextRefresh = false;                   // the next load asks the server to look again (Find lyrics again)
  let nextFetch = null;                      // null = follow the "look up automatically" setting; false = do not look it up
  let shownId = null;                        // the track the screen is showing (or loading)

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const CSS_URL = () => GM.assetUrl('/assets/css/lyrics.css');

  // On a page load the screen can be rebuilt from history before the player has restored its track: wait for it.
  async function playingId(maxMs){
    const t0 = Date.now();
    while(window.currentTrackId == null && Date.now() - t0 < maxMs) await sleep(120);
    return window.currentTrackId;
  }

  async function trackFor(id){
    let t = typeof trackCache !== 'undefined' ? trackCache.get(id) : null;     // trackCache is the app's shared track cache (state.js)
    if(!t){ try{ t = await GM.api.get(`/api/tracks/${enc(id)}`); if(typeof trackCache !== 'undefined') trackCache.set(id, t); }catch(_){ t = {}; } }
    return t;
  }

  // The lyrics request, tried up to three times: the first one after a start can meet a server that is still busy.
  async function fetchLyrics(id, q){
    let last = null;
    for(let i = 0; i < 3; i++){
      try{ return await GM.api.get(`${API}/${enc(id)}${q}`); }
      catch(err){ last = err; if(i === 2 || window.currentTrackId !== id) break; await sleep(500 * (i + 1)); }
    }
    throw last || new Error("Couldn't load the lyrics.");
  }

  // ---- the screen ----------------------------------------------------------------------------------------
  GM.detail.register('lyrics', {
    label: 'Lyrics',

    // Never throws: a failure becomes a message with a "Try again" button inside the screen (d.error).
    async load(){
      await ui.loadCss(CSS_URL());                       // a screen rebuilt from history (reload, Back) skips open(), so load it here
      const id = await playingId(8000);
      if(id == null){ shownId = null; return {id: null, track: {}, error: 'Nothing is playing.', retry: false}; }
      shownId = id;
      const fetchOk = nextFetch === null ? autoFetch() : nextFetch;
      const q = `?fetch=${fetchOk || nextRefresh ? 1 : 0}${nextRefresh ? '&refresh=1' : ''}`;
      nextRefresh = false; nextFetch = null;
      const track = await trackFor(id);
      try{ return {id, track, lyr: await fetchLyrics(id, q)}; }
      catch(err){ return {id, track, error: (err && err.message) || "Couldn't load the lyrics.", retry: true}; }
    },

    model(d, ctx){
      const t = d.track || {};
      if(d.error || !d.lyr){
        return {
          art: d.id != null ? {src: `/api/tracks/${enc(d.id)}/cover?size=1200`, alt: `${t.album || 'Track'} cover`} : undefined,
          title: d.id != null ? (GM.trackTitle(t) || '(untitled)') : 'Lyrics',
          titleTone: 'lyrics',
          subtitleHTML: d.id != null ? [GM.entityLink.trackArtist(t, GM.displayArtist(t)), GM.entityLink.trackAlbum(t)].filter(Boolean).join(' · ') : '',
          sections: [{className: 'lyr-section', render: el => el.append(status(d.error, d.retry ? [['Try again', () => ctx.refresh(), 'primary']] : []))}],
        };
      }
      const l = d.lyr;
      const again = () => { nextRefresh = true; ctx.refresh(); };
      const actions = [
        {title: 'Edit lyrics', icon: ui.icons.edit, onClick: () => openEditor(d.id, l, () => ctx.refresh())},
        {title: 'Find lyrics again', icon: ICON_REFRESH, onClick: again},
      ];
      if(l.can_save) actions.push({title: 'Save to a file next to the audio', icon: ICON_SAVE, onClick: () => saveCached(d.id, ctx)});
      actions.push({title: 'Lyrics in your library', icon: ICON_CHART, onClick: () => openCoverage()});
      if(l.saved && ['sidecar', 'lrclib', 'cache'].includes(l.source)) actions.push({title: 'Remove these lyrics', icon: ui.icons.trash, onClick: () => removeLyrics(d.id, () => { nextFetch = false; ctx.refresh(); })});
      return {
        art: {src: `/api/tracks/${enc(d.id)}/cover?size=1200`, alt: `${t.album || 'Track'} cover`},      // hidden on the phone (lyrics.css)
        title: GM.trackTitle(t) || '(untitled)',
        titleTone: 'lyrics',                                                                              // detail-hero--lyrics: the lyrics layout
        subtitleHTML: [GM.entityLink.trackArtist(t, GM.displayArtist(t)), GM.entityLink.trackAlbum(t)].filter(Boolean).join(' · '),
        // The buttons are a left-column section, not the shell's hover overlay: under the cover on desktop, a ribbon on the phone.
        sections: [
          {className: 'lyr-actions-section', side: true, render: el => el.append(actionBar(actions, ctx))},
          {className: 'lyr-section', render: el => renderLyrics(el, d, ctx, again)},
        ],
      };
    },
  });

  function actionBar(actions, ctx){
    const bar = h('div', {class: 'lyr-actions', role: 'toolbar', 'aria-label': 'Lyrics actions'});
    actions.forEach(a => {
      const b = ui.iconButton({icon: a.icon, size: 'sm', title: a.title, class: 'player-control detail-action', onClick: () => a.onClick(ctx)});
      b.setAttribute('aria-label', a.title);
      bar.append(b);
    });
    return bar;
  }

  // ---- the lyrics section ---------------------------------------------------------------------------------
  function renderLyrics(el, d, ctx, again){
    const l = d.lyr;
    const lines = l.lines || [];
    const synced = !!(l.found && l.synced && lines.length);
    let offsetMs = l.offset_ms || 0;
    let userScrollAt = 0, active = -2, raf = 0, offsetTimer = 0;

    if(l.instrumental){ el.append(status('♫  Instrumental')); return; }
    if(!l.found || !lines.length){
      const msg = l.reason === 'not_fetched' ? 'No lyrics found locally. Automatic lookup is off.' : l.reason === 'no_match' ? 'No matching lyrics were found.' : 'No lyrics for this track.';
      el.append(status(msg, [['Find lyrics', again, 'primary'], ['Add lyrics…', () => openEditor(d.id, l, () => ctx.refresh())]]));
      return;
    }

    // timing row (only for timed lyrics): fixed above the lyrics frame
    let offVal = null;
    if(synced){
      offVal = h('span', {class: 'lyr-off-val'});
      const minus = ui.iconButton({icon: '−', size: 'sm', title: 'Lyrics earlier by 0.5 s', 'aria-label': 'Lyrics earlier', onClick: () => setOffset(offsetMs - 500)});
      const plus = ui.iconButton({icon: '+', size: 'sm', title: 'Lyrics later by 0.5 s', 'aria-label': 'Lyrics later', onClick: () => setOffset(offsetMs + 500)});
      const reset = ui.button({label: 'Reset', tone: 'ghost', size: 'sm', onClick: () => setOffset(0)});
      el.append(h('div', {class: 'lyr-controls', title: 'Timing: shift the lyrics earlier or later against the music'}, h('span', {class: 'lyr-controls-label', text: 'Timing'}), minus, offVal, plus, reset));
      paintOffset();
    }

    // The lyrics scroll in this frame, never the page: the cover and the buttons stay where they are.
    const frame = h('div', {class: 'lyr-scroll'});
    const list = h('div', {class: 'lyr-lines' + (synced ? ' is-synced' : '')});
    const rows = lines.map((ln, i) => {
      const row = h('div', {class: 'lyr-line' + (ln.text ? '' : ' is-gap'), 'data-i': String(i), text: ln.text || '· · ·'});
      list.append(row);
      return row;
    });
    frame.append(list);
    el.append(frame);
    const times = synced ? lines.map(x => x.t) : [];
    if(synced) list.addEventListener('click', e => { const r = e.target.closest('.lyr-line'); if(r) seekTo(+r.dataset.i); });
    const mark = () => { userScrollAt = Date.now(); };                 // a hand on the frame pauses the automatic follow for a moment
    ['wheel', 'touchmove', 'pointerdown'].forEach(t => frame.addEventListener(t, mark, {passive: true}));

    function paintOffset(){ offVal.textContent = `${offsetMs > 0 ? '+' : ''}${(offsetMs / 1000).toFixed(1)} s`; }
    function setOffset(ms){
      offsetMs = Math.max(-60000, Math.min(60000, ms));
      paintOffset();
      active = -2;                                         // repaint the highlight against the new timing
      clearTimeout(offsetTimer);
      offsetTimer = setTimeout(() => GM.api.put(`${API}/${enc(d.id)}/offset`, {offset_ms: offsetMs}).catch(() => ui.toast("Couldn't save the timing.", {kind: 'error'})), 400);
    }
    function seekTo(i){
      const a = audio();
      if(!a || times[i] == null) return;
      a.currentTime = Math.max(0, times[i] + offsetMs / 1000 + 0.01);
      userScrollAt = 0;
      if(a.paused) document.getElementById('pPlayPause').click();
    }
    // Scrolls the FRAME only (scrollIntoView would also move the hidden page behind it and push the cover away).
    function centerRow(i, smooth){
      const r = rows[i];
      if(!r) return;
      frame.scrollTo({top: Math.max(0, r.offsetTop - (frame.clientHeight - r.offsetHeight) / 2), behavior: smooth ? 'smooth' : 'auto'});
    }
    function tick(force){
      const a = audio();
      if(!a || !synced) return;
      const idx = activeIndex(times, (a.currentTime || 0) - offsetMs / 1000);
      if(idx === active && !force) return;
      const old = active;
      active = idx;
      const all = old < 0 || Math.abs(idx - old) > 40;
      const from = all ? 0 : Math.max(0, Math.min(old, idx)), to = all ? rows.length - 1 : Math.min(rows.length - 1, Math.max(old, idx));
      for(let i = from; i <= to; i++){
        rows[i].classList.toggle('is-active', i === idx);
        rows[i].classList.toggle('is-past', i < idx);
      }
      // A song still at its first line stays at the top of the frame; otherwise the frame follows the line.
      if(idx >= 0 && !(force && idx === 0) && Date.now() - userScrollAt > 3500) centerRow(idx, !force);
    }

    // The highlight follows the audio clock for as long as this screen is the one showing; it stops with the element.
    // (A new track is handled by gm:trackchange below; the check here is a safety net for any other way the track changes.)
    let sawConnected = false, frames = 0;
    function loop(){
      if(el.isConnected){
        if(!sawConnected){ sawConnected = true; tick(true); }
      } else if(sawConnected || ++frames > 120) return;
      if(sawConnected){
        const cur = GM.detail.current();
        if(!cur || cur.kind !== 'lyrics') return;
        if(window.currentTrackId != null && window.currentTrackId !== d.id){ follow(); return; }
        tick(false);
      }
      raf = requestAnimationFrame(loop);
    }
    raf = requestAnimationFrame(loop);
  }

  function status(text, actions){
    const box = h('div', {class: 'lyr-status'}, h('div', {class: 'lyr-status-text', text}));
    (actions || []).forEach(([label, fn, tone]) => box.append(ui.button({label, tone: tone || 'soft', onClick: fn})));
    return box;
  }

  async function saveCached(id, ctx){
    try{ await GM.api.post(`${API}/${enc(id)}/save`, {}); ui.toast('Lyrics saved next to the audio file.', {kind: 'ok'}); ctx.refresh(); }
    catch(err){ ui.toast(err.message || "Couldn't save the lyrics.", {kind: 'error'}); }
  }

  async function removeLyrics(id, onRemoved){
    const ok = await ui.confirm({title: 'Remove these lyrics?', message: 'The lyrics file next to the audio file is deleted for good. They are not looked up again for a week unless you ask.', confirmLabel: 'Remove', danger: true});
    if(!ok) return;
    try{ await GM.api.del(`${API}/${enc(id)}`); ui.toast('Lyrics removed.'); onRemoved(); }
    catch(err){ ui.toast(err.message || "Couldn't remove the lyrics.", {kind: 'error'}); }
  }

  // ---- editor with tap-to-sync ---------------------------------------------------------------------------
  function openEditor(id, d, onSaved){
    const area = h('textarea', {class: 'ui-input lyr-edit', spellcheck: 'false', rows: '14', 'aria-label': 'Lyrics',
      placeholder: 'Paste lyrics here: plain text, or LRC with time codes like [01:23.45] Line.'});
    area.value = d && d.found && !d.instrumental ? (d.synced ? toLrc(d.lines) : d.lines.map(l => l.text).join('\n')) : '';
    const hint = h('p', {class: 'sp-hint', text: 'Sync by tapping times plain text while the song plays. Saved next to the audio file as .lrc (timed) or .txt (plain).'});
    const view = h('div', {class: 'lyr-editor'}, area, hint);
    const cancel = ui.button({label: 'Cancel', onClick: () => m.close()});
    const sync = ui.button({label: 'Sync by tapping…', tone: 'soft', onClick: () => startTap()});
    const save = ui.button({label: 'Save', tone: 'primary', onClick: async () => {
      if(!area.value.trim()){ ui.toast('There is nothing to save.'); return; }
      save.disabled = true;
      try{
        const res = await GM.api.put(`${API}/${enc(id)}`, {text: area.value});
        m.close();
        onSaved(res);
        ui.toast('Lyrics saved.', {kind: 'ok'});
      }catch(err){ save.disabled = false; ui.toast(err.message || "Couldn't save the lyrics.", {kind: 'error'}); }
    }});
    const m = ui.modal({title: 'Edit lyrics', body: view, buttons: [cancel, sync, save], wide: true});
    area.focus();

    function startTap(){
      const lines = area.value.split(/\r?\n/).map(l => l.replace(STAMPS_RE, '').replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim()).filter(Boolean);
      if(!lines.length){ ui.toast('Paste the lyrics first.'); return; }
      const stamps = [];
      const cur = h('div', {class: 'lyr-tap-cur'}), upcoming = h('div', {class: 'lyr-tap-next'}), count = h('div', {class: 'lyr-tap-count'});
      const tapBtn = ui.button({label: 'Tap: this line starts now', tone: 'primary', onClick: () => tap()});
      tapBtn.classList.add('lyr-tap-btn');
      const undo = ui.button({label: 'Undo', tone: 'ghost', onClick: () => back()});
      const tapView = h('div', {class: 'lyr-tapview'}, count, cur, upcoming, h('div', {class: 'lyr-tap-actions'}, tapBtn, undo),
        h('p', {class: 'sp-hint', text: 'Press Space or Enter as each line starts. Playback restarts from the beginning.'}));
      const backBtn = ui.button({label: 'Back to text', onClick: () => leave()});
      const paint = () => {
        const i = stamps.length;
        count.textContent = `Line ${Math.min(i + 1, lines.length)} of ${lines.length}`;
        cur.textContent = lines[i] || '';
        upcoming.innerHTML = '';
        lines.slice(i + 1, i + 4).forEach(l => upcoming.append(h('div', {text: l})));
        undo.disabled = !stamps.length;
      };
      const tap = () => {
        const a = audio();
        if(!a) return;
        stamps.push(Math.max(0, a.currentTime - TAP_LATENCY));
        if(stamps.length >= lines.length){ done(); return; }
        paint();
      };
      const back = () => { if(stamps.length) { stamps.pop(); paint(); } };
      const onKey = e => {
        if((e.key === ' ' || e.key === 'Enter') && !e.target.closest('button, textarea, input')){ e.preventDefault(); e.stopPropagation(); tap(); }
      };
      const leave = () => { document.removeEventListener('keydown', onKey, true); view.replaceChildren(area, hint); cancel.style.display = sync.style.display = save.style.display = ''; backBtn.style.display = 'none'; };
      const done = () => {
        area.value = lines.map((l, i) => stampOf(stamps[i]) + l).join('\n');
        leave();
        ui.toast('Synced. Check the text, then Save.', {kind: 'ok'});
      };
      document.removeEventListener('keydown', onKey, true);
      document.addEventListener('keydown', onKey, true);
      view.replaceChildren(tapView);
      cancel.style.display = sync.style.display = save.style.display = 'none';
      if(!backBtn.isConnected) cancel.parentNode.prepend(backBtn);
      backBtn.style.display = '';
      paint();
      const a = audio();
      if(a){ a.currentTime = 0; if(a.paused) document.getElementById('pPlayPause').click(); }
      tapBtn.focus();
    }
  }

  // ---- library coverage and bulk fetch ------------------------------------------------------------------
  async function openCoverage(){
    const num = (label, id) => h('div', {class: 'lyr-cov-cell'}, h('div', {class: 'lyr-cov-num', id}), h('div', {class: 'lyr-cov-label', text: label}));
    const grid = h('div', {class: 'lyr-cov'}, num('Synced', 'lcSynced'), num('Plain', 'lcPlain'), num('Missing', 'lcMissing'), num('Known no match', 'lcMiss'));
    const progress = h('div', {class: 'lyr-cov-progress'});
    const note = h('p', {class: 'sp-hint', text: 'Fetch missing looks up each track without lyrics on lrclib.net, one per second. Artist, title, album and duration are sent. Matches within 2 s of your file are saved as .lrc.'});
    const autoBox = h('input', {type: 'checkbox', id: 'lycAuto'});
    autoBox.checked = autoFetch();
    autoBox.addEventListener('change', () => { localStorage.setItem(AUTO_KEY, autoBox.checked ? '1' : '0'); });
    const autoRow = h('label', {class: 'sp-check', for: 'lycAuto'}, autoBox, h('span', {text: 'Look up lyrics automatically when I open them (sends artist, title, album and duration to lrclib.net)'}));
    const body = h('div', {class: 'lyr-cov-body'}, grid, progress, autoRow, note);
    const closeB = ui.button({label: 'Close', onClick: () => m.close()});
    const startB = ui.button({label: 'Fetch missing', tone: 'primary', onClick: start});
    const stopB = ui.button({label: 'Stop', tone: 'soft', onClick: () => GM.api.post(`${API}/bulk/stop`, {}).then(paint)});
    const m = ui.modal({title: 'Lyrics in your library', body, buttons: [closeB, stopB, startB], onClose: () => clearInterval(timer)});
    let timer = null;
    const q = id => body.querySelector('#' + id);
    const loadCov = async (force) => {
      try{
        const c = await GM.api.get(`${API}/coverage${force ? '?force=true' : ''}`);
        q('lcSynced').textContent = c.synced.toLocaleString(); q('lcPlain').textContent = c.plain.toLocaleString();
        q('lcMissing').textContent = c.missing.toLocaleString(); q('lcMiss').textContent = c.known_misses.toLocaleString();
        startB.disabled = c.missing - c.known_misses <= 0;
      }catch(err){ progress.textContent = err.message || 'Could not read the library.'; }
    };
    const paint = async () => {
      let s;
      try{ s = await GM.api.get(`${API}/bulk/status`); }catch(_){ return; }
      startB.style.display = s.running ? 'none' : ''; stopB.style.display = s.running ? '' : 'none';
      if(s.running) progress.textContent = `Fetching ${s.done} of ${s.total}: ${s.current}  ·  saved ${s.saved}, from Navidrome ${s.already}, no match ${s.missed}${s.errors ? `, errors ${s.errors}` : ''}`;
      else if(s.finished){
        progress.textContent = s.error ? `Stopped: ${s.error}` : `Finished: ${s.done} of ${s.total} checked, saved ${s.saved}, plain only ${s.plain}, no match ${s.missed}.`;
        clearInterval(timer); timer = null; loadCov(true);
      }
    };
    async function start(){
      try{ await GM.api.post(`${API}/bulk/start`, {}); }catch(err){ ui.toast(err.message, {kind: 'error'}); return; }
      await paint();
      clearInterval(timer); timer = setInterval(paint, 1500);
    }
    stopB.style.display = 'none';
    await loadCov(true);
    await paint();
    if(stopB.style.display !== 'none') timer = setInterval(paint, 1500);
  }


  // ---- entry points ---------------------------------------------------------------------------------------
  function open(){
    if(window.currentTrackId == null){ ui.toast('Nothing is playing.'); return; }
    const cur = GM.detail.current();
    if(cur && cur.kind === 'lyrics'){ GM.detail.close(); return; }      // the button and the key toggle, like the other detail buttons
    ui.loadCss(CSS_URL()).then(() => GM.detail.open('lyrics', {}));
  }
  const isOpen = () => { const c = GM.detail.current(); return !!(c && c.kind === 'lyrics'); };
  const close = () => { if(isOpen()) GM.detail.close(); };

  // ---- the lyrics layer (the visualizer's overlay) ----------------------------------------------------------
  // The lyrics block without the screen's chrome (no timing row, no buttons). Lines are read only: a click does nothing.
  // host = the element it fills; the owner calls load(id) for a track and tick() a few times a second.
  function layer(host){
    const frame = h('div', {class: 'vzl-frame'});
    host.append(frame);
    let seq = 0, times = [], rows = [], synced = false, offsetMs = 0, active = -2, userScrollAt = 0;
    const mark = () => { userScrollAt = Date.now(); };                 // a hand on the frame pauses the automatic follow for a moment
    ['wheel', 'touchmove', 'pointerdown'].forEach(t => frame.addEventListener(t, mark, {passive: true}));

    function clear(){ seq++; times = []; rows = []; synced = false; active = -2; frame.replaceChildren(); frame.scrollTop = 0; }

    async function load(id){
      clear();
      if(id == null) return;
      const mine = seq;
      let l;
      try{ l = await fetchLyrics(id, `?fetch=${autoFetch() ? 1 : 0}`); }
      catch(_){ if(mine === seq) frame.replaceChildren(h('div', {class: 'vzl-status', text: "Couldn't load the lyrics."})); return; }
      if(mine !== seq) return;                                           // another track (or a close) came in meanwhile
      const lines = l.lines || [];
      if(l.instrumental || !l.found || !lines.length){
        frame.replaceChildren(h('div', {class: 'vzl-status', text: l.instrumental ? '♫  Instrumental' : 'No lyrics for this track.'}));
        return;
      }
      synced = !!l.synced;
      offsetMs = l.offset_ms || 0;
      times = synced ? lines.map(x => x.t) : [];
      const list = h('div', {class: 'vzl-lines' + (synced ? ' is-synced' : '')});
      rows = lines.map(ln => {
        const r = h('div', {class: 'vzl-line' + (ln.text ? '' : ' is-gap'), text: ln.text || '· · ·'});
        list.append(r);
        return r;
      });
      frame.replaceChildren(list);
      tick(true);
    }

    // Highlights the line at the audio clock and keeps it centred (unless a hand moved the frame in the last moments).
    function tick(force){
      const a = audio();
      if(!a || !synced) return;
      const idx = activeIndex(times, (a.currentTime || 0) - offsetMs / 1000);
      if(idx === active && !force) return;
      const old = active;
      active = idx;
      const all = old < 0 || Math.abs(idx - old) > 40;
      const from = all ? 0 : Math.max(0, Math.min(old, idx)), to = all ? rows.length - 1 : Math.min(rows.length - 1, Math.max(old, idx));
      for(let i = from; i <= to; i++){
        rows[i].classList.toggle('is-active', i === idx);
        rows[i].classList.toggle('is-past', i < idx);
        if(i === idx) rows[i].setAttribute('aria-current', 'true'); else rows[i].removeAttribute('aria-current');
      }
      if(idx >= 0 && Date.now() - userScrollAt > 3500){
        const r = rows[idx];
        frame.scrollTo({top: Math.max(0, r.offsetTop - (frame.clientHeight - r.offsetHeight) / 2), behavior: force ? 'auto' : 'smooth'});
      }
    }

    return {load, clear, tick};
  }

  // The screen belongs to the playing track: when it changes (or a track starts after "Nothing is playing"), the screen is
  // rebuilt in place for the new track (no history entry) and its lyrics start at the top.
  function follow(){
    if(!isOpen()) return;
    const id = window.currentTrackId;
    if(id == null || id === shownId) return;
    shownId = id;                                                       // the guard against being called twice for one change
    GM.detail.open('lyrics', {}, {replace: true});
  }
  document.addEventListener('gm:trackchange', follow);

  // Key (default "l", Settings -> Keyboard): opens the screen for the playing track, or closes it.
  document.addEventListener('gm:keybind', e => {
    if(e.detail && e.detail.id === 'player.lyrics' && !(GM.visualizer && GM.visualizer.isOpen())) open();   // inside the Visualizer the key toggles its lyrics layer
  });

  GM.lyrics = {open, close, isOpen, activeIndex, layer};
})();
