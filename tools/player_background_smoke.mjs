// Playback with the screen off (static/js/player.js), in jsdom: the Media Session the phone shows and keeps alive,
// the next track starting in the same task as the end of the last one (no awaiting the server first), and the optional
// loudness graph that some Android browsers stop at screen-off. Needs `npm install jsdom` in tools/ (else SKIPPED).
// Run: node tools/player_background_smoke.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const staticDir = path.resolve(here, '..', 'static');
let JSDOM;
try {
  const req = createRequire(import.meta.url);
  const paths = [here, ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
  ({ JSDOM } = req(req.resolve('jsdom', { paths })));
} catch (_) {
  console.log('SKIPPED  player background smoke test (jsdom is not installed: npm install jsdom in tools/)');
  process.exit(0);
}

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));

async function boot({ userAgent, stored = {}, mediaSession = true } = {}) {
  const html = fs.readFileSync(path.join(staticDir, 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  const dom = new JSDOM(html, { pretendToBeVisual: true, runScripts: 'outside-only', url: 'http://localhost/' });
  const { window } = dom;
  if (userAgent) Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
  for (const [k, v] of Object.entries(stored)) window.localStorage.setItem(k, v);
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.requestAnimationFrame = fn => setTimeout(fn, 0);
  window.cancelAnimationFrame = id => clearTimeout(id);
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  // jsdom has no media pipeline: play/pause only flip state and fire the events a browser would.
  const audioProto = window.HTMLMediaElement.prototype;
  audioProto.play = function () { this._paused = false; this.dispatchEvent(new window.Event('play')); return Promise.resolve(); };
  audioProto.pause = function () { this._paused = true; this.dispatchEvent(new window.Event('pause')); };
  Object.defineProperty(audioProto, 'paused', { get() { return this._paused !== false; } });
  const calls = { action: {}, metadata: [], states: [], position: [] };
  if (mediaSession) {
    window.MediaMetadata = class { constructor(init) { Object.assign(this, init); } };
    Object.defineProperty(window.navigator, 'mediaSession', { value: {
      setActionHandler(a, fn) { calls.action[a] = fn; },
      setPositionState(s) { calls.position.push(s); },
      set metadata(m) { calls.metadata.push(m); }, get metadata() { return calls.metadata.at(-1) || null; },
      set playbackState(s) { calls.states.push(s); }, get playbackState() { return calls.states.at(-1) || 'none'; },
    }, configurable: true });
  }
  window.AudioContext = class {
    constructor() { window.__contexts = (window.__contexts || 0) + 1; this.state = 'running'; this.currentTime = 0; this.destination = {}; this._l = {}; }
    addEventListener(t, fn) { this._l[t] = fn; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    createMediaElementSource() { return { connect: n => n }; }
    createGain() { const n = { gain: { value: 1, setTargetAtTime() {}, setValueAtTime() {}, cancelScheduledValues() {} }, connect: x => x }; return n; }
    createDynamicsCompressor() { return { threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, connect: x => x }; }
    createAnalyser() { return { fftSize: 2048, getFloatTimeDomainData() {}, connect: x => x }; }
  };
  const run = f => window.eval(fs.readFileSync(path.join(staticDir, f), 'utf8'));
  run('js/shared/core.js');
  run('js/shared/ui.js');
  run('js/shared/controls.js');
  const GM = window.GM;
  // What player.js reaches for besides the page: queue, track lookups, the entity links.
  const TRACKS = {
    A: { id: 'A', track: 'Song A', artist: 'Artist', album_artist: 'Artist', album: 'Album', year: 2020, genres: [] },
    B: { id: 'B', track: 'Song B', artist: 'Artist', album_artist: 'Artist', album: 'Album', year: 2020, genres: [] },
    C: { id: 'C', track: 'Song C', artist: 'Other', album_artist: 'Other', album: 'Else', year: 2019, genres: [] },
  };
  const log = [];
  let state = { items: [{ id: 'q2', track_id: 'B' }, { id: 'q3', track_id: 'C' }], current: { id: 'q1', track_id: 'A' }, history: [] };
  let advanceGate = null;
  GM.queue = {
    getState: () => state,
    subscribe(fn) { fn(state); return () => {}; },
    advance() {
      log.push('advance-called');
      const move = () => {
        const [next, ...rest] = state.items;
        state = { ...state, current: next, items: rest, history: [...state.history, state.current] };
        log.push('advance-done');
        return state;
      };
      return advanceGate ? advanceGate.then(move) : Promise.resolve(move());
    },
    jump: async () => state, previous: async () => state, setShuffle: async () => state,
  };
  GM.playlistPicker = { button: () => window.document.createElement('button') };
  GM.entityLink = { trackArtist: (t, text) => text, trackAlbum: t => t.album || '' };
  GM.trackTitle = t => t.track;
  GM.displayArtist = t => t.album_artist || t.artist;
  window.apiGet = async p => { log.push('get:' + p); const m = /\/api\/tracks\/(\w+)$/.exec(p); return TRACKS[m && m[1]] || {}; };
  window.apiPost = async () => ({ ok: true });
  window.eval('var apiGet = window.apiGet, apiPost = window.apiPost;');
  window.trackCache = new Map();      // state.js / table.js provide these on the real page
  window.scrollCurrentTrackIntoView = () => {};
  // player.js is a plain script whose top-level names are private to it; appending to the same source exposes the few the test needs.
  window.eval(fs.readFileSync(path.join(staticDir, 'js/player.js'), 'utf8') + '\n;window.__p = { trackCache: window.trackCache, playTrackId: id => playTrackId(id), audioContext: () => audioContext };');
  const audio = window.document.getElementById('playerAudio');
  return { window, GM, audio, calls, log, TRACKS, setGate: g => { advanceGate = g; }, getState: () => state };
}

// Starting a track directly through the player's own entry point (what a click on a row does).
const play = (w, id) => w.__p.playTrackId(id);
const seed = (w, TRACKS) => { w.__p.trackCache.set('A', TRACKS.A); w.__p.trackCache.set('B', TRACKS.B); };

// ---- Media Session: what the phone shows
{
  const { window: w, audio, calls, TRACKS } = await boot();
  seed(w, TRACKS);
  play(w, 'A');
  await tick();
  const m = calls.metadata.at(-1);
  check('metadata: title, artist, album and a cover for the lock screen', m && m.title === 'Song A' && m.artist === 'Artist' && m.album === 'Album' && /\/api\/tracks\/A\/cover$/.test(m.artwork[0].src), m);
  check('playback state follows play', calls.states.at(-1) === 'playing', calls.states);
  // the playlist glyph: in the top-right cluster of the minimized player, right after the Auto DJ glyph; not in the dock's bottom row
  const doc = w.document;
  const mini = doc.getElementById('pMiniPlaylist');
  check('playlist glyph is in the top-right cluster, right after the Auto DJ glyph', !!mini && mini.parentElement.classList.contains('p-mini-actions') && mini.previousElementSibling && mini.previousElementSibling.id === 'pMiniDj');
  check('the dock\'s bottom row has no playlist glyph', !doc.querySelector('.p-dock-right [class*="playlist"]') && !doc.querySelector('.p-dock-controls [class*="playlist"]'));
  check('the full bar keeps its own button, in front of the full screen and artist buttons', (() => { const b = doc.getElementById('pPlaylistBtn'), ly = doc.getElementById('pViz'), ar = doc.getElementById('pArtistBtn'); return !!b && b.parentElement === ar.parentElement && !!(b.compareDocumentPosition(ly) & 4) && !!(b.compareDocumentPosition(ar) & 4); })());
  check('no playlist glyph in the header', !doc.querySelector('header [class*="header-playlist"], .header-playlist-btn'));
  for (const a of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'seekbackward', 'seekforward', 'stop']) check(`action handler: ${a}`, typeof calls.action[a] === 'function');
  calls.action.pause();
  check('the notification Pause pauses', audio.paused === true && calls.states.at(-1) === 'paused', calls.states);
  calls.action.play();
  check('the notification Play plays', audio.paused === false && calls.states.at(-1) === 'playing');
  Object.defineProperty(audio, 'duration', { value: 200, configurable: true });
  calls.action.seekto({ seekTime: 42 });
  check('seekto moves the position and reports it', Math.round(audio.currentTime) === 42 && calls.position.at(-1) && calls.position.at(-1).position === 42, calls.position.at(-1));
}

// ---- the next track starts in the same task
{
  const { window: w, audio, log, TRACKS, setGate, getState, calls } = await boot();
  seed(w, TRACKS);
  play(w, 'A');
  await tick();
  let release; setGate(new Promise(r => { release = r; }));          // the server is slow to answer
  const before = audio.src;
  const statesBefore = calls.states.length;
  Object.defineProperty(audio, 'ended', { value: true, configurable: true });
  audio.dispatchEvent(new w.Event('pause'));                         // a track that ends fires pause, then ended
  audio.dispatchEvent(new w.Event('ended'));
  Object.defineProperty(audio, 'ended', { value: false, configurable: true });
  check('ended: the next track is on the audio element at once, before the server has answered', audio.src.endsWith('/api/tracks/B/stream') && audio.src !== before && audio.paused === false, audio.src);
  check('... and the queue advance was only asked for afterwards', log.includes('advance-called') && !log.includes('advance-done'), log);
  release(); await tick();
  check('the server catches up: the queue now has B current', getState().current.track_id === 'B');
  check('ending a track does not flicker the lock screen to paused', !calls.states.slice(statesBefore).includes('paused') && calls.states.at(-1) === 'playing', calls.states.slice(statesBefore));
}

// ---- no pre-loaded details: fall back to the slow path (still plays)
{
  const { window: w, audio, TRACKS } = await boot();
  w.__p.trackCache.set('A', TRACKS.A);       // B is not cached
  play(w, 'A');
  await tick();
  audio.dispatchEvent(new w.Event('ended'));
  await tick(60);
  check('when the next track is not known yet it still plays (after looking it up)', audio.src.endsWith('/api/tracks/B/stream'), audio.src);
}

// ---- repeat one and an empty queue are left to the old path
{
  const { window: w, audio, TRACKS, log } = await boot();
  seed(w, TRACKS);
  play(w, 'A');
  w.eval('window.repeatMode = 2');
  audio.currentTime = 0;
  audio.dispatchEvent(new w.Event('ended'));
  await tick();
  check('repeat one: the same track again, the queue is not advanced', audio.src.endsWith('/api/tracks/A/stream') && !log.includes('advance-called'), log);
}

// ---- the next track's details are fetched ahead of time
{
  const { window: w, audio, log, TRACKS } = await boot();
  w.__p.trackCache.set('A', TRACKS.A);
  play(w, 'A');
  Object.defineProperty(audio, 'duration', { value: 100, configurable: true });
  audio.currentTime = 85;
  audio.dispatchEvent(new w.Event('timeupdate'));
  await tick();
  check('within 20 s of the end the next track is looked up', log.includes('get:/api/tracks/B'), log);
}

// ---- the loudness graph is a per-device choice
{
  const desktop = await boot({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/130.0' });
  check('desktop: loudness normalization is on by default', desktop.GM.playerPrefs.normalizeEnabled() === true);
  seed(desktop.window, desktop.TRACKS); play(desktop.window, 'A');
  check('desktop: the Web Audio graph is built', desktop.GM.playerPrefs.graphActive() === true && desktop.window.__contexts === 1);

  const android = await boot({ userAgent: 'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0' });
  check('Android: off by default', android.GM.playerPrefs.normalizeEnabled() === false);
  seed(android.window, android.TRACKS); play(android.window, 'A');
  check('Android: no Web Audio graph, the element plays directly', android.GM.playerPrefs.graphActive() === false && !android.window.__contexts && android.audio.paused === false);

  const on = await boot({ userAgent: 'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0', stored: { 'gm.normalizeLoudness': '1' } });
  check('Android with the switch turned on builds it', on.GM.playerPrefs.normalizeEnabled() === true);
  const off = await boot({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0', stored: { 'gm.normalizeLoudness': '0' } });
  seed(off.window, off.TRACKS); play(off.window, 'A');
  check('desktop with it switched off builds none', off.GM.playerPrefs.graphActive() === false);

  // a context the browser suspends while playing is woken
  seed(desktop.window, desktop.TRACKS);
  const ctxState = desktop.window.__p.audioContext();
  ctxState.state = 'suspended';
  ctxState._l.statechange();
  await tick();
  check('a suspended context is resumed while playing', ctxState.state === 'running');
}

// ---- a browser without Media Session still plays
{
  const { window: w, audio, TRACKS } = await boot({ mediaSession: false });
  seed(w, TRACKS);
  play(w, 'A');
  audio.dispatchEvent(new w.Event('ended'));
  check('no Media Session API: playback and hand-off still work', audio.src.endsWith('/api/tracks/B/stream'));
}

console.log(failures ? `\n${failures} of ${checks} failed` : `\nAll ${checks} player background checks passed.`);
process.exit(failures ? 1 : 0);
