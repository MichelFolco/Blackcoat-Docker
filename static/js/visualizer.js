// Visualizer: the full-screen Now Playing view. Classic script; GM.visualizer {open, close, toggle, isOpen}.
//
// Phase 1: the shell. Backdrop (the cover, blurred and drifting), cover,
// then four lines: track title, artist, Album (yyyy), the ALBUM artist's flag + country + area; transport + seek, an optional
// lyrics layer (GM.lyrics.layer, js/details/lyrics.js: synced highlight, no timing controls), browser full screen with a
// windowed toggle, screen wake lock, idle auto-hide of the controls. Entry points: the player's Visualizer buttons and the key
// "v" (player.visualizer in keybinds.js); inside the screen "l" toggles the lyrics layer instead of opening the Lyrics screen.
// Esc closes it through keybinds.js (.viz-screen.show / .viz-close); the phone's Back closes it too (one history entry).
// The screen always shows the PLAYING track (gm:trackchange) and closes when playback is closed.
// Phase 2: visuals. "Spectrum" (log-spaced bars on a canvas, coloured from the cover, bass pulse on cover and backdrop) reads
// GM.audioTap (player.js); "Ambient" is the drifting backdrop alone, and the only visual where the tap is not available (Android).
// Button and "shift+v" (player.visualizerNext) cycle the visuals; the choice is kept per device. Frame cap 30 on touch devices,
// with reduced motion or with transparency effects off, otherwise 60 (gm.viz.fps = 30 | 60 overrides).
// Artist pictures: the backdrop is a slideshow of the pictures in the artist's folder (GET /api/artists/pictures: everything but
// logo.png and banner.png; the same set as the Queue tab's frame), cross-fading with a slow zoom; logo.png sits top left. The
// artist is the ALBUM artist; the show goes on across that artist's tracks. Without pictures the blurred cover stays.
// Phase 4: Settings > Appearance > Visualizer (device-local, applied at once; wired at the bottom of this file) holds the visual, the
// preset interval, the frame rate, pictures, logo, lyrics and "Reduce flashing and motion" (stored choice, else the system setting).
// Focus moves into the screen and returns to where it came from; Tab stays inside; track changes are announced.
// Phase 3: "Milkdrop" (Butterchurn, vendored in static/vendor/butterchurn, loaded on first use). WebGL2 and the audio tap are
// required, so not on Android; not offered with reduced motion (presets can flash). A new preset on every track change and
// every N seconds (a setting), blended; the button and "b" (player.visualizerPreset) pick the next one. It covers the backdrop, so the
// slideshow rests while it runs.
(function(){
  const GM = window.GM, h = GM.h, ui = GM.ui;
  const enc = encodeURIComponent;
  const LYR_KEY = 'gm.viz.lyrics';
  const MODE_KEY = 'gm.viz.mode';
  const FPS_KEY = 'gm.viz.fps';              // '30' | '60' | anything else: automatic
  const PRESET_KEY = 'gm.viz.presetSec';     // seconds between Milkdrop presets; '0': only on a track change; default 40
  const CALM_KEY = 'gm.viz.calm';            // '1' | '0' | unset: follow the system's reduced-motion setting
  const PICS_KEY = 'gm.viz.pictures';        // '0': no artist pictures
  const LOGO_KEY = 'gm.viz.logo';            // '0': no artist logo
  const IDLE_MS = 3500;
  const SLIDE_MS = 14000;          // one artist picture
  const BC_FILES = ['butterchurn.min.js', 'butterchurnPresets.min.js'];
  const CSS_URL = () => GM.assetUrl('/assets/css/visualizer.css');

  const SVG = (d, s = 22) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    close: SVG('<path d="M6 6l12 12M18 6L6 18"/>'),
    lyrics: SVG('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 10.5h7M8.5 13.5h4"/>'),
    lyricsGear: SVG('<path d="M10.5 17.4a8 8 0 0 1-2.2-.6L3 18l1.1-4.1A7.5 7.5 0 1 1 18.5 10"/><path d="M7.5 8.5h7M7.5 11.5h3.5"/><circle cx="18" cy="18" r="2.4"/><path d="M18 13.6v2M18 20.4v2M13.6 18h2M20.4 18h2M14.9 14.9l1.4 1.4M19.7 19.7l1.4 1.4M21.1 14.9l-1.4 1.4M16.3 19.7l-1.4 1.4"/>'),
    prev: SVG('<path d="M6 5v14"/><path d="M19 5l-9 7 9 7z"/>'),
    next: SVG('<path d="M18 5v14"/><path d="M5 5l9 7-9 7z"/>'),
    expand: SVG('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
    visual: SVG('<path d="M4 14v4M8 8v10M12 4v14M16 10v8M20 14v4"/>'),
    shuffle: SVG('<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>'),
    preset: SVG('<rect x="3" y="7" width="14" height="13" rx="2"/><path d="M7 3.5h12a2 2 0 0 1 2 2V16M8.5 10.5l3.5 3-3.5 3"/>'),
    shrink: SVG('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'),
  };

  const store = {
    get: k => { try{ return localStorage.getItem(k); }catch(_){ return null; } },
    set: (k, v) => { try{ localStorage.setItem(k, v); }catch(_){ /* private mode: the choice just is not kept */ } },
  };
  const audio = () => document.getElementById('playerAudio');
  const press = id => { const b = document.getElementById(id); if(b) b.click(); };
  const fmt = s => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const touchUi = () => !!(window.matchMedia && matchMedia('(hover: none)').matches);
  const flagSrc = code => /^[A-Za-z]{2}(-[A-Za-z]{2,3})?$/.test(code || '') ? `/assets/flags/${code.toLowerCase()}.svg` : '';

  let root = null, lyr = null;
  const el = {};
  let openState = false, cur = null, timer = 0, idleT = 0, fsMode = false, pushed = false, wl = null;
  let mode = null, analyser = null, raf = 0, modeToken = 0;
  const show = {artist: '', urls: [], i: 0, fails: 0, token: 0, timer: 0, paused: false, front: 0, layers: []};
  const milk = {viz: null, presets: null, names: [], order: [], pi: 0, raf: 0, last: 0, cycle: 0, running: false, pr: 1};
  let prevFocus = null, lastSec = -1, frameCap = 60;
  let dragging = false, lastPlaying = null, lyricsOn = store.get(LYR_KEY) === '1';

  // Where an artist comes from, asked once per name (local data on the server; a miss is not remembered).
  const origins = new Map();
  function originOf(name){
    const key = (name || '').trim().toLowerCase();
    if(!key) return Promise.resolve(null);
    if(!origins.has(key)) origins.set(key, GM.api.get(`/api/artists/origin?artist=${enc(name)}`).catch(() => { origins.delete(key); return null; }));
    return origins.get(key);
  }

  async function trackOf(id){
    let t = typeof trackCache !== 'undefined' ? trackCache.get(id) : null;
    if(!t){
      try{ t = await GM.api.get(`/api/tracks/${enc(id)}`); if(typeof trackCache !== 'undefined') trackCache.set(id, t); }
      catch(_){ t = {}; }
    }
    return t;
  }

  // ---- DOM -----------------------------------------------------------------------------------------------
  function btn(cls, label, icon, onClick){
    const b = h('button', {type: 'button', class: `viz-btn ${cls}`.trim(), title: label, 'aria-label': label});
    b.innerHTML = icon;
    b.addEventListener('click', onClick);
    return b;
  }

  function build(){
    el.art = h('div', {class: 'viz-bg-art'});
    el.canvas = h('canvas', {class: 'viz-canvas', 'aria-hidden': 'true'});
    el.gl = h('canvas', {class: 'viz-gl', 'aria-hidden': 'true'});
    show.layers = [h('div', {class: 'viz-slide'}), h('div', {class: 'viz-slide'})];
    el.slides = h('div', {class: 'viz-slides', 'aria-hidden': 'true'}, ...show.layers);
    el.logo = h('img', {class: 'viz-logo', alt: '', draggable: 'false'});
    el.logo.hidden = true;
    el.logo.addEventListener('error', () => { el.logo.hidden = true; });
    el.cover = h('img', {class: 'viz-cover', alt: '', draggable: 'false'});
    el.title = h('div', {class: 'viz-title'});
    el.flag = h('img', {class: 'viz-flag', alt: '', draggable: 'false'});
    el.flag.hidden = true;
    el.flag.addEventListener('error', () => { el.flag.hidden = true; });
    el.artist = h('div', {class: 'viz-artist'});
    el.placeText = h('span', {class: 'viz-place-text'});
    el.place = h('div', {class: 'viz-place'}, el.flag, el.placeText);
    el.place.hidden = true;
    el.albumLine = h('div', {class: 'viz-albumline'});
    // Play count, stars and heart: the stars and the heart press the player's own controls (same rate / clear / favorite
    // logic and saving), and everything repaints from the player's 'gm:track-extras' event.
    el.plays = h('span', {class: 'viz-plays'});
    const ratingHost = h('div');
    ratingHost.innerHTML = GM.controls.ratingHTML({rating: 0, extraClass: 'viz-rating'});
    el.rating = ratingHost.firstElementChild;
    el.rating.addEventListener('click', e => {
      const b = e.target.closest('button[data-rating]');
      const src = b && document.querySelector(`#pRating button[data-rating="${b.dataset.rating}"]`);
      if(src) src.click();
    });
    const favHost = h('div');
    favHost.innerHTML = GM.controls.favoriteButtonHTML({extraClass: 'viz-favorite'});
    el.favorite = favHost.firstElementChild;
    el.favorite.addEventListener('click', () => press('pFavorite'));
    el.meta = h('div', {class: 'viz-meta'}, el.plays, el.rating, el.favorite);
    document.addEventListener('gm:track-extras', e => {
      const t = e.detail && e.detail.track;
      if(openState && t && cur !== null && String(t.id) === String(cur)) paintExtras(t);
    });
    el.text = h('div', {class: 'viz-text'}, el.title, el.artist, el.albumLine, el.place, el.meta);
    el.info = h('div', {class: 'viz-info'}, el.cover, el.text);
    el.lyrics = h('div', {class: 'viz-lyrics'});
    lyr = GM.lyrics.layer(el.lyrics);
    if(window.ResizeObserver) new ResizeObserver(fitCover).observe(el.text);
    window.addEventListener('resize', () => { fitPasses = 0; });

    el.elapsed = h('span', {class: 'viz-time', text: '0:00'});
    el.dur = h('span', {class: 'viz-time', text: '0:00'});
    el.seek = h('input', {type: 'range', class: 'viz-seek', min: '0', max: '1000', step: '1', value: '0', 'aria-label': 'Seek'});
    el.seek.addEventListener('input', () => {
      const a = audio();
      if(a && a.duration > 0) a.currentTime = el.seek.value / 1000 * a.duration;
      paintSeek();
    });
    ['pointerdown', 'touchstart'].forEach(ev => el.seek.addEventListener(ev, () => { dragging = true; }, {passive: true}));
    ['pointerup', 'touchend', 'pointercancel'].forEach(ev => window.addEventListener(ev, () => { dragging = false; }, {passive: true}));

    el.lyrBtn = btn('viz-lyrbtn', 'Lyrics', ICON.lyrics, () => setLyrics(!lyricsOn));
    el.lyrSetBtn = btn('viz-lyrsetbtn', 'Lyrics settings', ICON.lyricsGear, openLyricsScreen);
    el.modeBtn = btn('viz-modebtn', 'Visual', ICON.visual, () => nextMode());
    el.presetBtn = btn('viz-presetbtn', 'Next preset', ICON.preset, () => nextPreset(2.7));
    el.presetBtn.hidden = true;
    el.play = h('button', {type: 'button', class: 'ui-icon-btn p-playpause viz-play', title: 'Play', 'aria-label': 'Play'});
    GM.controls.setPlayPauseState(el.play, false);        // the app's standard play/pause button (square, amber while playing)
    el.play.addEventListener('click', () => press('pPlayPause'));
    el.fsBtn = btn('viz-fsbtn', 'Full screen', ICON.expand, toggleFs);
    if(!fsSupported()) el.fsBtn.hidden = true;
    const controls = h('div', {class: 'viz-controls'},
      h('div', {class: 'viz-seek-row'}, el.elapsed, el.seek, el.dur),
      h('div', {class: 'viz-btns'},
        h('div', {class: 'viz-btns-l'}, el.lyrBtn, el.lyrSetBtn, el.modeBtn, el.presetBtn),
        h('div', {class: 'viz-btns-m'}, btn('', 'Previous track', ICON.prev, () => press('pPrev')), el.play, btn('', 'Next track', ICON.next, () => press('pNext'))),
        h('div', {class: 'viz-btns-r'}, el.fsBtn)));
    el.controls = controls;
    const closeBtn = btn('viz-close', 'Close visualizer', ICON.close, close);

    el.live = h('div', {class: 'sr-only', role: 'status', 'aria-live': 'polite'});
    root = h('div', {class: 'viz-screen', id: 'vizScreen', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Visualizer', tabindex: '-1'},
      h('div', {class: 'viz-bg'}, el.art, el.slides, el.canvas, el.gl, h('div', {class: 'viz-dim'})),
      el.logo,
      closeBtn,
      h('div', {class: 'viz-main'}, el.lyrics, el.info),
      controls,
      el.live);
    root.hidden = true;
    // The dim reaches just above the track info; follow it as the track or the controls change size.
    const fitDim = new ResizeObserver(() => {
      const top = el.info.getBoundingClientRect().top;
      if(top > 0) root.style.setProperty('--viz-dim-h', Math.round(root.getBoundingClientRect().bottom - top + 16) + 'px');
    });
    [el.info, controls, el.info.parentElement].forEach(n => fitDim.observe(n));

    // Mouse: movement shows the controls. Touch: a tap on the picture shows or hides them (taps on controls and lyrics are theirs).
    root.addEventListener('pointermove', e => { if(e.pointerType !== 'touch') wake(); });
    root.addEventListener('keydown', e => { wake(); if(e.key === 'Tab') trapTab(e); });
    root.addEventListener('click', e => {
      if(!touchUi() || e.target.closest('.viz-controls, .viz-close, .vzl-line')) return;
      if(root.classList.contains('is-idle')) wake(); else root.classList.add('is-idle');
    });
    document.body.append(root);
  }

  // Tab stays inside the screen (it is modal); Shift+Tab from the screen itself goes to the last control.
  function trapTab(e){
    const items = [...root.querySelectorAll('button, input')].filter(n => !n.hidden && !n.disabled && n.getClientRects().length);
    if(!items.length) return;
    const first = items[0], last = items[items.length - 1], on = document.activeElement;
    if(e.shiftKey && (on === first || on === root)){ e.preventDefault(); last.focus(); }
    else if(!e.shiftKey && on === last){ e.preventDefault(); first.focus(); }
  }
  function paintSeek(){ el.seek.style.setProperty('--fill', `${el.seek.value / 10}%`); }
  function paintLyricsBtn(){
    root.classList.toggle('has-lyrics', lyricsOn);
    el.lyrBtn.classList.toggle('is-active', lyricsOn);
    el.lyrBtn.setAttribute('aria-pressed', String(lyricsOn));
  }
  function setLyrics(on){
    lyricsOn = !!on;
    store.set(LYR_KEY, lyricsOn ? '1' : '0');
    if(!root) return;
    paintLyricsBtn();
    if(lyricsOn && openState) lyr.load(cur); else lyr.clear();
  }

  // Controls and cursor hide after a few idle seconds, except while the music is paused.
  function wake(){
    if(!root) return;
    root.classList.remove('is-idle');
    clearTimeout(idleT);
    idleT = setTimeout(() => {
      if(!openState) return;
      const a = audio();
      if(dragging || (a && a.paused)) wake(); else root.classList.add('is-idle');
    }, IDLE_MS);
  }

  // ---- the playing track ---------------------------------------------------------------------------------
  // The cover is a square as tall as the text block beside it (title, artist, album, country). The text block's height depends on
  // its width, which the cover takes from, so the fit is capped at a few passes per track and ignores sub-pixel changes.
  let fitPasses = 0, fitPx = 0;
  function fitCover(){
    const hgt = Math.round(el.text.getBoundingClientRect().height);
    if(!hgt || Math.abs(hgt - fitPx) < 2 || fitPasses >= 6) return;
    fitPasses++; fitPx = hgt;
    root.style.setProperty('--viz-cover', hgt + 'px');
  }

  function paintExtras(t){
    const n = t && Number.isFinite(Number(t.play_count)) ? Math.max(0, Number(t.play_count)) : null;
    el.plays.hidden = n === null;
    if(n !== null) el.plays.textContent = `${n.toLocaleString()} ${n === 1 ? 'play' : 'plays'}`;
    GM.controls.setFavoriteState(el.favorite, !!(t && t.starred));
    GM.controls.setRatingState(el.rating, Math.max(0, Math.min(5, Math.round(Number(t && t.rating) || 0))));
  }

  async function showTrack(id){
    cur = id;
    const t = await trackOf(id);
    if(cur !== id || !openState) return;
    el.title.textContent = GM.trackTitle(t) || '(untitled)';
    // Artist and album open their detail screens. The link keeps the library name; the text may be the display name.
    el.artist.innerHTML = t.artist ? GM.entityLink.trackArtist(t) : '';
    (el.artist.firstElementChild || el.artist).textContent = GM.displayArtist(t) || '';
    el.live.textContent = `Now playing: ${el.title.textContent}${el.artist.textContent ? ', ' + el.artist.textContent : ''}`;
    const yr = String(t.year || '').match(/\d{4}/);
    el.albumLine.innerHTML = t.album ? GM.entityLink.trackAlbum(t) : '';
    if(yr) el.albumLine.append(`${t.album ? ' ' : ''}(${yr[0]})`);
    el.albumLine.hidden = !el.albumLine.textContent;
    paintExtras(t);

    const cover = `/api/tracks/${enc(id)}/cover`;
    const img = new Image();
    img.onload = img.onerror = () => {
      if(cur !== id) return;
      el.cover.src = `${cover}?size=1200`;
      el.art.style.backgroundImage = `url("${cover}?size=600")`;
      spec.target = (img.naturalWidth && paletteFrom(img)) || FALLBACK_PAL;
    };
    img.src = `${cover}?size=1200`;

    // The flag, country and area are the ALBUM artist's, always (also when the track artist differs).
    el.flag.hidden = true;
    el.place.hidden = true;
    el.placeText.textContent = '';
    originOf((t.album_artist || t.artist || '').trim()).then(o => {
      if(cur !== id || !o) return;
      const src = flagSrc(o.country_code);
      if(src){ el.flag.src = src; el.flag.alt = o.country || ''; el.flag.title = o.country || ''; el.flag.hidden = false; }
      const vals = [o.country, o.place].filter((v, i, a) => v && a.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
      el.placeText.textContent = vals.join(' · ');
      el.place.hidden = !(src || vals.length);
    });

    setArtistArt((t.album_artist || t.artist || '').trim());
    if(mode === 'milkdrop' && milk.running) nextPreset(2.7);
    fitPasses = 0;
    el.info.classList.remove('is-in');
    void el.info.offsetWidth;                     // restart the fade-in
    el.info.classList.add('is-in');
    fitCover();
    if(lyricsOn) lyr.load(id); else lyr.clear();
  }
  document.addEventListener('gm:trackchange', e => { if(openState && e.detail) showTrack(e.detail.id); });

  function pulse(){
    if(!openState) return;
    if(window.currentTrackId == null){ close(); return; }
    const a = audio();
    if(!a) return;
    const dur = Number(a.duration) > 0 ? a.duration : 0;
    el.elapsed.textContent = fmt(a.currentTime);
    el.dur.textContent = fmt(dur);
    const sec = Math.floor(a.currentTime || 0);
    if(sec !== lastSec){ lastSec = sec; el.seek.setAttribute('aria-valuetext', `${fmt(a.currentTime)} of ${fmt(dur)}`); }
    if(!dragging){ el.seek.value = dur ? String(Math.round(a.currentTime / dur * 1000)) : '0'; paintSeek(); }
    const playing = !a.paused;
    if(playing !== lastPlaying){
      lastPlaying = playing;
      GM.controls.setPlayPauseState(el.play, playing);
      el.play.title = playing ? 'Pause' : 'Play';
    }
    if(lyricsOn) lyr.tick(false);
  }

  // ---- visuals (phase 2) --------------------------------------------------------------------------------
  const MODE_LABEL = {spectrum: 'Spectrum', milkdrop: 'Milkdrop', ambient: 'Ambient'};
  // "Reduce flashing and motion": the stored choice, else the system's setting. On: no Milkdrop, no beat pulse, no zoom.
  const reducedMotion = () => {
    const v = store.get(CALM_KEY);
    return v === '1' ? true : v === '0' ? false : !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  };
  const presetMs = () => { const v = store.get(PRESET_KEY); const n = v === null ? 40 : Number(v); return n === 0 ? 0 : (n >= 10 ? n * 1000 : 40000); };
  const webgl2 = (() => { let v; return () => { if(v === undefined){ try{ v = !!document.createElement('canvas').getContext('webgl2'); }catch(_){ v = false; } } return v; }; })();
  const modes = () => (GM.audioTap && GM.audioTap.canEnable()
    ? ['spectrum', ...(webgl2() && !reducedMotion() ? ['milkdrop'] : []), 'ambient']
    : ['ambient']);
  const FALLBACK_PAL = [[232, 163, 61], [95, 168, 160]];
  const spec = {ctx: null, freq: null, bands: [], level: new Float32Array(0), peak: new Float32Array(0), pulse: 0, dpr: 1, w: 0, h: 0, last: 0, cleared: false, ro: null,
    pal: [FALLBACK_PAL[0].slice(), FALLBACK_PAL[1].slice()], target: FALLBACK_PAL};

  function fpsCap(){
    const v = Number(store.get(FPS_KEY));
    if(v === 30 || v === 60) return v;
    return (touchUi() || reducedMotion() || document.documentElement.classList.contains('no-transparency')) ? 30 : 60;
  }

  // Two colours from the cover: the strongest hue (weighted by saturation and brightness) and a second hue at least 60 degrees away,
  // lifted so they read on a dark backdrop. A grey cover gives neutral bars.
  const lift = c => { const m = Math.max(...c) || 1; const k = m < 190 ? 190 / m : 1; return c.map(v => Math.min(255, Math.round(v * k))); };
  function paletteFrom(img){
    try{
      const S = 24, c = document.createElement('canvas');
      c.width = c.height = S;
      const x = c.getContext('2d', {willReadFrequently: true});
      x.drawImage(img, 0, 0, S, S);
      const d = x.getImageData(0, 0, S, S).data;
      const bins = Array.from({length: 12}, () => ({w: 0, r: 0, g: 0, b: 0}));
      for(let i = 0; i < d.length; i += 4){
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), v = mx / 255, sat = mx ? (mx - mn) / mx : 0;
        if(sat < 0.22 || v < 0.22) continue;
        let hu = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
        hu = (hu * 60 + 360) % 360;
        const bin = bins[Math.floor(hu / 30) % 12], w = sat * v;
        bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w;
      }
      const order = bins.map((_, i) => i).sort((p, q) => bins[q].w - bins[p].w);
      const top = bins[order[0]];
      if(top.w < 0.8) return [[233, 227, 216], [156, 148, 133]];
      const col = b => [b.r / b.w, b.g / b.w, b.b / b.w];
      const second = order.slice(1).find(i => Math.min((i - order[0] + 12) % 12, (order[0] - i + 12) % 12) >= 2 && bins[i].w > top.w * 0.25);
      const a = col(top);
      const b = second !== undefined ? col(bins[second]) : a.map(v => Math.min(255, v * 0.6 + 90));
      return [lift(a), lift(b)];
    }catch(_){ return null; }
  }

  // Log-spaced bands (40 Hz to 16 kHz) over the analyser's bins.
  function prepBands(){
    const n = touchUi() ? 40 : 64, binHz = analyser.context.sampleRate / analyser.fftSize, last = analyser.frequencyBinCount - 1;
    spec.bands = [];
    for(let i = 0; i < n; i++){
      const f0 = 40 * Math.pow(400, i / n), f1 = 40 * Math.pow(400, (i + 1) / n);
      const b0 = Math.min(last - 1, Math.floor(f0 / binHz));
      spec.bands.push([b0, Math.min(last, Math.max(b0 + 1, Math.ceil(f1 / binHz)))]);
    }
    spec.level = new Float32Array(n);
    spec.peak = new Float32Array(n);
  }
  function sizeCanvas(){
    const r = root.getBoundingClientRect();
    spec.dpr = Math.min(window.devicePixelRatio || 1, touchUi() ? 1.5 : 2);
    spec.w = Math.max(1, Math.round(r.width));
    spec.h = Math.max(1, Math.round(r.height));
    el.canvas.width = Math.round(spec.w * spec.dpr);
    el.canvas.height = Math.round(spec.h * spec.dpr);
    spec.cleared = false;
  }

  function drawSpectrum(ts){
    raf = requestAnimationFrame(drawSpectrum);
    if(ts - spec.last < 1000 / frameCap - 2) return;
    spec.last = ts;
    const a = audio(), playing = !!a && !a.paused, n = spec.bands.length;
    if(playing) analyser.getByteFrequencyData(spec.freq);
    let total = 0, bass = 0;
    for(let i = 0; i < n; i++){
      const [b0, b1] = spec.bands[i];
      let sum = 0, mx = 0;
      if(playing) for(let k = b0; k < b1; k++){ const v = spec.freq[k]; sum += v; if(v > mx) mx = v; }
      let v = playing ? (sum / (b1 - b0) * 0.5 + mx * 0.5) / 255 : 0;
      v = Math.min(1, Math.pow(v, 1.5) * (1 + 0.9 * i / n));              // the highs carry less energy: tilt them up
      spec.level[i] = v > spec.level[i] ? v : spec.level[i] * 0.86 + v * 0.14;
      spec.peak[i] = Math.max(spec.level[i], spec.peak[i] - 0.012);
      total += spec.level[i];
      if(i < 5) bass += spec.level[i];
    }
    const ctx = spec.ctx, W = el.canvas.width, H = el.canvas.height, d = spec.dpr;
    if(!playing && total < 0.02){                                          // silent and settled: draw nothing more
      if(!spec.cleared){ ctx.clearRect(0, 0, W, H); spec.cleared = true; spec.pulse = 0; el.cover.style.scale = el.art.style.scale = el.slides.style.scale = ''; }
      return;
    }
    spec.cleared = false;
    spec.pulse = Math.max(bass / 5, spec.pulse * 0.9);
    if(!reducedMotion()){
      el.cover.style.scale = (1 + spec.pulse * 0.035).toFixed(4);
      el.art.style.scale = (1 + spec.pulse * 0.06).toFixed(4);
      el.slides.style.scale = (1 + spec.pulse * 0.04).toFixed(4);
    }
    for(let c = 0; c < 2; c++) for(let k = 0; k < 3; k++) spec.pal[c][k] += (spec.target[c][k] - spec.pal[c][k]) * 0.06;
    const rgb = (c, al) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${al})`;
    ctx.clearRect(0, 0, W, H);
    // Wide screens: bars fill the space right of the info block, level with the bottom of the cover / info block on the left.
    const wide = window.matchMedia('(min-width:701px)').matches;
    const area = el.canvas.getBoundingClientRect(), box = el.info.getBoundingClientRect();
    const base = wide ? (box.bottom - area.top) * d : H - (el.controls.offsetHeight + 4) * d, maxH = wide ? box.height * d : Math.min(H * 0.4, 380 * d);   // wide: as tall as the info block
    // The bars span the cover and info block only.
    const side = (box.left - area.left) * d;                 // the screen's side margin
    // Wide: from the end of the info block to the right margin, never narrower than 15% of the screen.
    const x0 = wide ? Math.min((box.right - area.left) * d + side / 2, W * 0.85 - side) : side, span = W - x0 - side;
    const gap = Math.max(d, span / n * 0.28), bw = Math.max(d, (span - gap * (n - 1)) / n), rad = Math.min(bw / 2, 6 * d);
    const grad = ctx.createLinearGradient(0, base, 0, base - maxH);       // bars fade out upward so they never fight the text
    grad.addColorStop(0, rgb(spec.pal[1], 0.9));
    grad.addColorStop(1, rgb(spec.pal[0], 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    for(let i = 0; i < n; i++){
      const x = x0 + i * (bw + gap), hh = Math.max(2 * d, spec.level[i] * maxH);
      if(ctx.roundRect) ctx.roundRect(x, base - hh, bw, hh, [rad, rad, 0, 0]); else ctx.rect(x, base - hh, bw, hh);
    }
    ctx.fill();
    ctx.fillStyle = rgb(spec.pal[0], 0.85);                                // the falling peak caps
    ctx.beginPath();
    for(let i = 0; i < n; i++){
      if(spec.peak[i] < 0.05) continue;
      ctx.rect(x0 + i * (bw + gap), base - spec.peak[i] * maxH - 5 * d, bw, 2 * d);
    }
    ctx.fill();
  }

  function startSpectrum(){
    analyser = GM.audioTap && GM.audioTap.analyser();
    if(!analyser) return false;
    spec.ctx = el.canvas.getContext('2d');
    if(!spec.ctx) return false;
    spec.freq = new Uint8Array(analyser.frequencyBinCount);
    prepBands();
    sizeCanvas();
    ensureResizeObserver();
    spec.last = 0;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(drawSpectrum);
    return true;
  }
  function stopSpectrum(){
    cancelAnimationFrame(raf);
    raf = 0;
    if(spec.ctx) spec.ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
    spec.pulse = 0;
    if(el.cover){ el.cover.style.scale = ''; el.art.style.scale = ''; el.slides.style.scale = ''; }
  }

  function pickMode(){
    const list = modes(), m = store.get(MODE_KEY);
    if(list.includes(m)) return m;
    return reducedMotion() && list.includes('ambient') ? 'ambient' : list[0];   // flashing-free by default when motion is reduced
  }
  function paintModeBtn(){
    el.modeBtn.hidden = modes().length < 2;
    el.modeBtn.title = `Visual: ${MODE_LABEL[mode] || ''}`;
    el.modeBtn.setAttribute('aria-label', `${el.modeBtn.title} (next visual)`);
    el.presetBtn.hidden = mode !== 'milkdrop';
  }
  function setMode(m, remember){
    const list = modes();
    if(!list.includes(m)) m = list[0];
    const token = ++modeToken;
    stopSpectrum();
    stopMilkdrop();
    let shown = m;
    if(m === 'spectrum' && !startSpectrum()) shown = m = 'ambient';
    if(m === 'milkdrop'){
      // The audio graph is built here, inside the click; the library loads afterwards and the previous picture stays until it is ready.
      shown = 'ambient';
      if(!(GM.audioTap && GM.audioTap.analyser())) shown = m = 'ambient';
      else startMilkdrop(token).catch(err => { console.warn(err); return false; }).then(ok => {
        if(token !== modeToken) return;
        if(ok){ root.dataset.mode = 'milkdrop'; pauseShow(); if(remember) store.set(MODE_KEY, 'milkdrop'); }   // kept only once it works
        else { mode = 'ambient'; root.dataset.mode = 'ambient'; resumeShow(); paintModeBtn(); }
      });
    }
    mode = m;
    root.dataset.mode = shown;
    resumeShow();
    if(remember && m !== 'milkdrop') store.set(MODE_KEY, m);
    paintModeBtn();
  }
  function nextMode(){
    const list = modes();
    setMode(list[(list.indexOf(mode) + 1) % list.length], true);
  }

  // ---- artist pictures: slideshow backdrop and logo -------------------------------------------------------
  const pics = new Map();                                    // lower-cased artist -> Promise of {pictures, logo}
  function picturesOf(name){
    const key = name.toLowerCase();
    if(!pics.has(key)) pics.set(key, GM.api.get(`/api/artists/pictures?artist=${enc(name)}`).catch(() => { pics.delete(key); return null; }));
    return pics.get(key);
  }
  function setArtistArt(name){
    const key = name.toLowerCase();
    if(key === show.artist) return;                          // same artist: the show goes on
    stopShow();
    show.artist = key;
    el.logo.hidden = true;
    if(!key) return;
    picturesOf(name).then(r => {
      if(show.artist !== key || !openState) return;
      if(r && r.logo && store.get(LOGO_KEY) !== '0'){ el.logo.src = r.logo; el.logo.alt = name; el.logo.hidden = false; }
      if(store.get(PICS_KEY) !== '0') startShow(r && r.pictures ? r.pictures : []);
    });
  }
  function startShow(urls){
    show.urls = urls.slice();
    for(let i = show.urls.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [show.urls[i], show.urls[j]] = [show.urls[j], show.urls[i]]; }
    show.i = 0;
    show.fails = 0;
    if(!show.urls.length) return;
    advanceShow(++show.token);
  }
  function advanceShow(token){
    if(token !== show.token || !openState) return;
    const url = show.urls[show.i % show.urls.length];
    const im = new Image();                                  // preloaded, so a slide never shows half loaded
    im.onload = () => {
      if(token !== show.token) return;
      show.fails = 0;
      swapSlide(url, im.naturalWidth / im.naturalHeight);
      show.i++;
      if(show.urls.length > 1 && !show.paused) show.timer = setTimeout(() => advanceShow(token), SLIDE_MS);
    };
    im.onerror = () => {
      if(token !== show.token) return;
      show.i++;
      if(++show.fails < show.urls.length) advanceShow(token);   // skip a broken file; stop when every one is broken
    };
    im.src = url;
  }
  function swapSlide(url, ratio){
    const next = show.layers[1 - show.front], prev = show.layers[show.front];
    next.style.backgroundImage = `url(${JSON.stringify(url)})`;
    next.classList.toggle('is-square', ratio >= 0.75 && ratio <= 1.4);
    next.style.animation = 'none';
    void next.offsetWidth;                                   // restart the slow zoom on the new slide
    next.style.animation = '';
    next.classList.add('is-front');
    prev.classList.remove('is-front');
    show.front = 1 - show.front;
    root.classList.add('has-slides');
  }
  function stopShow(){
    clearTimeout(show.timer);
    show.token++;
    show.urls = [];
    if(!root) return;
    root.classList.remove('has-slides');
    show.layers.forEach(l => { l.classList.remove('is-front'); l.style.backgroundImage = ''; });
  }
  function pauseShow(){ show.paused = true; clearTimeout(show.timer); }
  function resumeShow(){
    if(!show.paused) return;
    show.paused = false;
    const token = show.token;
    if(show.urls.length > 1) show.timer = setTimeout(() => advanceShow(token), 1000);
  }

  // ---- Milkdrop (Butterchurn) --------------------------------------------------------------------------------
  let bcPromise = null;
  const loadScript = src => new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = src;
    sc.async = true;
    sc.onload = res;
    sc.onerror = () => rej(new Error(`Could not load ${src}`));
    document.head.append(sc);
  });
  function loadMilkdrop(){
    if(!bcPromise){
      bcPromise = Promise.all(BC_FILES.map(f => loadScript(GM.assetUrl(`/assets/vendor/butterchurn/${f}`)))).then(() => {
        const bc = window.butterchurn && window.butterchurn.default, bp = window.butterchurnPresets;
        if(!bc || !bp) throw new Error('Butterchurn is missing');
        return {bc, presets: bp.getPresets()};
      }).catch(err => { bcPromise = null; throw err; });
    }
    return bcPromise;
  }
  function glSize(){
    const r = root.getBoundingClientRect();
    milk.pr = Math.min(window.devicePixelRatio || 1, touchUi() ? 1 : 1.5);
    return {width: Math.max(2, Math.round(r.width)), height: Math.max(2, Math.round(r.height))};
  }
  function resizeGl(){
    const {width, height} = glSize();
    try{ milk.viz.setRendererSize(width, height); }catch(_){ /* the next frame draws at the old size */ }
  }
  async function startMilkdrop(token){
    const ctx = GM.audioTap.context(), node = GM.audioTap.node();
    if(!ctx || !node) return false;
    let lib;
    try{ lib = await loadMilkdrop(); }
    catch(err){ console.warn(err); ui.toast("Couldn't load the Milkdrop visuals."); return false; }
    if(token !== modeToken || !openState) return false;
    try{
      if(!milk.viz){
        const {width, height} = glSize();
        milk.viz = lib.bc.createVisualizer(ctx, el.gl, {width, height, pixelRatio: milk.pr, textureRatio: 1});
        milk.viz.connectAudio(node);
        milk.presets = lib.presets;
        milk.names = Object.keys(lib.presets);
        milk.order = milk.names.map((_, i) => i);
        for(let i = milk.order.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [milk.order[i], milk.order[j]] = [milk.order[j], milk.order[i]]; }
      }else resizeGl();
    }catch(err){ console.warn('Milkdrop could not start:', err); ui.toast("Couldn't start the Milkdrop visuals."); return false; }
    ensureResizeObserver();
    milk.running = true;
    nextPreset(0);
    milk.last = 0;
    milk.raf = requestAnimationFrame(renderMilk);
    return true;
  }
  function stopMilkdrop(){
    milk.running = false;
    cancelAnimationFrame(milk.raf);
    milk.raf = 0;
    clearInterval(milk.cycle);
  }
  function nextPreset(blend){
    if(!milk.viz || !milk.names.length) return;
    for(let tries = 0; tries < 4; tries++){
      milk.pi = (milk.pi + 1) % milk.order.length;
      try{ milk.viz.loadPreset(milk.presets[milk.names[milk.order[milk.pi]]], blend); break; }
      catch(err){ console.warn('Preset skipped:', err); }       // a preset the GPU cannot compile: the next one
    }
    clearInterval(milk.cycle);
    const every = presetMs();
    if(every) milk.cycle = setInterval(() => nextPreset(2.7), every);
  }
  function renderMilk(ts){
    milk.raf = requestAnimationFrame(renderMilk);
    if(ts - milk.last < 1000 / frameCap - 2) return;
    milk.last = ts;
    const a = audio();
    if(!a || a.paused) return;                                  // paused: the picture holds still
    try{ milk.viz.render(); }
    catch(err){ console.warn('Milkdrop stopped:', err); setMode('ambient', false); }
  }
  function ensureResizeObserver(){
    if(spec.ro || !window.ResizeObserver) return;
    spec.ro = new ResizeObserver(() => { if(mode === 'spectrum') sizeCanvas(); else if(mode === 'milkdrop' && milk.viz) resizeGl(); });
    spec.ro.observe(root);
  }

  // ---- full screen, wake lock, history ------------------------------------------------------------------
  const fsSupported = () => !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
  function syncFs(){
    if(!root || !el.fsBtn) return;
    const on = !!document.fullscreenElement;
    el.fsBtn.innerHTML = on ? ICON.shrink : ICON.expand;
    el.fsBtn.title = on ? 'Exit full screen' : 'Full screen';
    el.fsBtn.setAttribute('aria-label', el.fsBtn.title);
  }
  function enterFs(){
    if(!fsSupported() || document.fullscreenElement) return;
    fsMode = true;
    root.requestFullscreen({navigationUI: 'hide'}).catch(() => { fsMode = false; syncFs(); });
  }
  function leaveFs(){
    fsMode = false;
    if(document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  // The button leaves or enters browser full screen and keeps the screen open; leaving it any other way (Esc, the browser) closes the screen.
  function toggleFs(){
    if(document.fullscreenElement) leaveFs(); else enterFs();
  }
  document.addEventListener('fullscreenchange', () => {
    if(!openState) return;
    if(!document.fullscreenElement && fsMode){ close(); return; }
    syncFs();
  });

  async function lockScreen(){
    try{
      if(!navigator.wakeLock || wl) return;
      wl = await navigator.wakeLock.request('screen');
      wl.addEventListener('release', () => { wl = null; });
    }catch(_){ wl = null; }
  }
  function unlockScreen(){ if(wl){ wl.release().catch(() => {}); wl = null; } }
  document.addEventListener('visibilitychange', () => { if(openState && document.visibilityState === 'visible') lockScreen(); });

  // One history entry while the screen is open, so the phone's Back closes it instead of leaving the app's screen.
  window.addEventListener('popstate', () => { if(openState && pushed){ pushed = false; teardown(); } });

  // ---- open / close --------------------------------------------------------------------------------------
  function open(){
    if(openState) return;
    if(window.currentTrackId == null){ ui.toast('Nothing is playing.'); return; }
    if(!root) build();
    openState = true;
    lastPlaying = null;
    lastSec = -1;
    lyricsOn = store.get(LYR_KEY) === '1';       // the Settings checkbox may have changed it
    frameCap = fpsCap();
    prevFocus = document.activeElement;
    root.hidden = false;
    root.classList.toggle('is-calm', reducedMotion());
    paintLyricsBtn();
    syncFs();
    paintSeek();
    setMode(pickMode(), false);                  // inside the opening click: building the audio graph needs the user's gesture
    ui.scrollLock.on('visualizer');
    try{ history.pushState({gmViz: 1}, ''); pushed = true; }catch(_){ pushed = false; }
    enterFs();
    lockScreen();
    showTrack(window.currentTrackId);
    pulse();
    timer = setInterval(pulse, 100);
    wake();
    requestAnimationFrame(() => root.classList.add('show'));
    try{ root.focus({preventScroll: true}); }catch(_){ /* focus is a convenience */ }
  }

  function teardown(){
    if(!openState) return;
    openState = false;
    clearInterval(timer);
    clearTimeout(idleT);
    leaveFs();
    unlockScreen();
    ui.scrollLock.off('visualizer');
    stopSpectrum();
    stopMilkdrop();
    stopShow();
    show.artist = '';
    el.logo.hidden = true;
    modeToken++;
    mode = null;
    lyr.clear();
    root.classList.remove('show', 'is-idle');
    setTimeout(() => { if(!openState) root.hidden = true; }, 260);
    if(prevFocus && document.contains(prevFocus)){ try{ prevFocus.focus({preventScroll: true}); }catch(_){ /* gone */ } }
    prevFocus = null;
  }
  function close(){
    if(!openState) return;
    if(pushed){ pushed = false; try{ history.back(); }catch(_){ /* nothing to pop */ } }
    teardown();
  }
  const toggle = () => { if(openState) close(); else open(); };

  // Leaves this screen, then runs `next`. close() steps back in history, so `next` must wait for that step, or the step
  // back would close whatever it opened.
  function closeThen(next){
    const waits = pushed;
    if(waits) window.addEventListener('popstate', () => setTimeout(next, 0), {once: true});
    close();
    if(!waits) next();
  }
  // The gear beside the lyrics toggle: the Lyrics screen (timing, edit, find again, save, live sync).
  // open() is a toggle, so an already open Lyrics screen is left as it is.
  function openLyricsScreen(){
    closeThen(() => { if(!GM.lyrics.isOpen()) GM.lyrics.open(); });
  }

  // A caption link leaves the visualizer first, then opens the detail screen.
  function followFromViz(e){
    if(!openState || (e.type === 'keydown' && e.key !== 'Enter')) return;
    const link = e.target.closest && e.target.closest('.viz-info .entity-link');
    if(!link) return;
    e.preventDefault(); e.stopPropagation();
    const copy = link.cloneNode(true);
    closeThen(() => { document.body.append(copy); copy.click(); copy.remove(); });
  }
  window.addEventListener('click', followFromViz, true);
  window.addEventListener('keydown', followFromViz, true);

  document.addEventListener('gm:keybind', e => {
    const id = e.detail && e.detail.id;
    if(id === 'player.visualizer') toggle();
    else if(id === 'player.visualizerNext' && openState) nextMode();
    else if(id === 'player.visualizerPreset' && openState && mode === 'milkdrop') nextPreset(2.7);
    else if(id === 'player.lyrics' && openState) setLyrics(!lyricsOn);   // lyrics.js leaves the key alone while this screen is open
  });

  // ---- Settings > Appearance > Visualizer: device-local, applied at once (the same way as the other Appearance options) ---
  function wireSettings(){
    const $ = id => document.getElementById(id);
    const c = {mode: $('vizPrefMode'), preset: $('vizPrefPreset'), fps: $('vizPrefFps'), calm: $('vizPrefCalm'),
      lyrics: $('vizPrefLyrics'), pics: $('vizPrefPictures'), logo: $('vizPrefLogo')};
    if(Object.values(c).some(x => !x)) return;
    const fill = () => {
      const list = modes();
      [...c.mode.options].forEach(o => { const ok = list.includes(o.value); o.disabled = !ok; o.textContent = MODE_LABEL[o.value] + (ok ? '' : ' (not available)'); });
      c.mode.value = pickMode();
      const ms = presetMs() / 1000;
      c.preset.value = [...c.preset.options].some(o => o.value === String(ms)) ? String(ms) : '40';
      c.fps.value = ['30', '60'].includes(store.get(FPS_KEY)) ? store.get(FPS_KEY) : 'auto';
      c.calm.checked = reducedMotion();
      c.lyrics.checked = store.get(LYR_KEY) === '1';
      c.pics.checked = store.get(PICS_KEY) !== '0';
      c.logo.checked = store.get(LOGO_KEY) !== '0';
    };
    c.mode.addEventListener('change', () => store.set(MODE_KEY, c.mode.value));
    c.preset.addEventListener('change', () => store.set(PRESET_KEY, c.preset.value));
    c.fps.addEventListener('change', () => store.set(FPS_KEY, c.fps.value));
    c.calm.addEventListener('change', () => { store.set(CALM_KEY, c.calm.checked ? '1' : '0'); fill(); });   // Milkdrop comes or goes
    c.lyrics.addEventListener('change', () => store.set(LYR_KEY, c.lyrics.checked ? '1' : '0'));
    c.pics.addEventListener('change', () => store.set(PICS_KEY, c.pics.checked ? '1' : '0'));
    c.logo.addEventListener('change', () => store.set(LOGO_KEY, c.logo.checked ? '1' : '0'));
    const opener = $('openSettings');
    if(opener) opener.addEventListener('click', fill);
    fill();
  }
  wireSettings();

  GM.visualizer = {open, close, toggle, isOpen: () => openState};
  ui.loadCss(CSS_URL());                         // loaded up front: full screen must be requested inside the click that opens the screen
})();
