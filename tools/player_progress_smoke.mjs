// Smoke test for the player's progress updates (syncDockProgress, paintProgress, onPlayerTimeUpdate and
// repaintWhenVisible in static/js/player.js), in a simulated browser (jsdom). The functions are cut out of the real file
// and run against stubs, so the test follows the code it checks. Needs `npm install` in this folder (jsdom); without it
// the test reports SKIPPED. Run through tools/check_all.py or: node tools/player_progress_smoke.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let JSDOM;
try {
  const req = createRequire(import.meta.url);
  const paths = [here, ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
  ({ JSDOM } = req(req.resolve('jsdom', { paths })));
} catch (_) {
  console.log('SKIPPED  player progress smoke test (jsdom is not installed: npm install in tools/)');
  process.exit(0);
}

const source = fs.readFileSync(path.resolve(here, '..', 'static/js/player.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (from, toMarker) => {
  const start = source.indexOf(from);
  const end = source.indexOf(toMarker, start);
  if (start < 0 || end < 0) { console.log(`FAIL  could not find ${from} in player.js`); process.exit(1); }
  return source.slice(start, end);
};
const code = cut('function syncDockProgress(){', 'const syncDockControls')
  + cut('function paintProgress(){', "playerAudio.addEventListener('timeupdate', onPlayerTimeUpdate);");

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, runScripts: 'outside-only' });
const { window } = dom;
const doc = window.document;

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };

// stubs for what player.js has around these functions
const writes = { dock: 0, seek: 0, fill: 0, mini: 0, elapsed: 0 };
const calls = { save: 0, scrobble: 0, prefetch: 0 };
const dockProgress = doc.createElement('div');
const origSet = dockProgress.style.setProperty.bind(dockProgress.style);
dockProgress.style.setProperty = (...a) => { writes.dock++; return origSet(...a); };
const pSeek = doc.createElement('input');
const pElapsedEl = doc.createElement('span');
let elapsedText = '';
Object.defineProperty(pElapsedEl, 'textContent', { get: () => elapsedText, set: (v) => { writes.elapsed++; elapsedText = v; } });
const audio = { currentTime: 0, duration: 200 };
const env = { currentTrackId: 'T1', prefetchedFor: null, seeking: false, hidden: false };
Object.defineProperty(doc, 'hidden', { get: () => env.hidden, configurable: true });

const factory = window.eval(`(function(S){ with(S){
  ${code}
  return { syncDockProgress, paintProgress, onPlayerTimeUpdate, repaintWhenVisible };
}})`);
// `with` gives the extracted functions the names they expect; plain assignments go through the proxy
const scope = new window.Proxy({}, {
  has: (_, k) => ['playerAudio', 'dockProgress', 'pSeek', 'pElapsed', 'setRangeFill', 'setMiniProgress', 'fmtTime', 'saveNowPlayingPosition', 'maybeScrobble', 'prefetchNext',
    'seeking', 'currentTrackId', 'prefetchedFor', 'document'].includes(k),
  get: (_, k) => ({
    playerAudio: audio, dockProgress, pSeek, pElapsed: pElapsedEl,
    setRangeFill: () => { writes.fill++; }, setMiniProgress: () => { writes.mini++; },
    fmtTime: (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`,
    saveNowPlayingPosition: () => { calls.save++; }, maybeScrobble: () => { calls.scrobble++; }, prefetchNext: () => { calls.prefetch++; },
    document: doc,
  })[k] ?? (k === 'seeking' ? env.seeking : k === 'currentTrackId' ? env.currentTrackId : k === 'prefetchedFor' ? env.prefetchedFor : undefined),
  set: (_, k, v) => { if (k === 'prefetchedFor') env.prefetchedFor = v; return true; },
});
const P = factory(scope);
const reset = () => { for (const k of Object.keys(writes)) writes[k] = 0; for (const k of Object.keys(calls)) calls[k] = 0; };
const seekValue = () => pSeek.value;

// ---------------------------------------------------------------- visible
audio.currentTime = 30;
P.onPlayerTimeUpdate();
check('visible: every progress element is painted', writes.dock === 1 && writes.fill === 1 && writes.mini === 1 && writes.elapsed === 1 && elapsedText === '0:30', writes);
check('…and the dock line is 15%', dockProgress.style.getPropertyValue('--dock-progress') === '15%', dockProgress.style.getPropertyValue('--dock-progress'));
check('…the position is saved and scrobbling is checked', calls.save === 1 && calls.scrobble === 1);
reset();
audio.currentTime = 30.2;                    // same second, a hair further
P.onPlayerTimeUpdate();
check('the elapsed text is not rewritten within the same second', writes.elapsed === 0 && elapsedText === '0:30', writes);
reset();
P.paintProgress();
check('the dock line is not rewritten when it has not moved', (() => { P.paintProgress(); return writes.dock <= 1; })(), writes);
reset();
P.syncDockProgress();
P.syncDockProgress();
check('syncDockProgress twice in a row writes nothing the second time', writes.dock === 0, writes);

// ---------------------------------------------------------------- hidden
reset();
env.hidden = true;
audio.currentTime = 100;
const before = { dock: dockProgress.style.getPropertyValue('--dock-progress'), elapsed: elapsedText };
P.onPlayerTimeUpdate();
check('hidden: nothing is painted', writes.dock === 0 && writes.fill === 0 && writes.mini === 0 && writes.elapsed === 0 && dockProgress.style.getPropertyValue('--dock-progress') === before.dock && elapsedText === before.elapsed, writes);
check('hidden: the position is still saved and scrobbling still checked', calls.save === 1 && calls.scrobble === 1, calls);
audio.currentTime = 190;
P.onPlayerTimeUpdate();
check('hidden: the next track is still preloaded near the end', calls.prefetch === 1 && env.prefetchedFor === 'T1', calls);
P.onPlayerTimeUpdate();
check('…once', calls.prefetch === 1, calls);

// ---------------------------------------------------------------- back to visible
reset();
env.hidden = false;
P.repaintWhenVisible();
check('coming back to the page paints the progress as it is now', elapsedText === '3:10' && dockProgress.style.getPropertyValue('--dock-progress') === '95%', [elapsedText, dockProgress.style.getPropertyValue('--dock-progress')]);
reset();
env.hidden = true;
P.repaintWhenVisible();
check('…and does nothing while still hidden', writes.dock === 0 && writes.elapsed === 0);
env.hidden = false;

// ---------------------------------------------------------------- seeking
reset();
env.seeking = true;
audio.currentTime = 50;
// the proxy reads env.seeking on each access
P.onPlayerTimeUpdate();
check('while the seek bar is being dragged: no painting, no scrobble check', writes.fill === 0 && writes.elapsed === 0 && calls.scrobble === 0, [writes, calls]);
check('…but the position is still saved', calls.save === 1);
reset();
P.repaintWhenVisible();
check('and a visibility change does not paint over the drag', writes.fill === 0);
env.seeking = false;

// ---------------------------------------------------------------- no duration yet
reset();
audio.duration = NaN;
audio.currentTime = 0;
P.paintProgress();
check('no duration: the dock line is 0%', dockProgress.style.getPropertyValue('--dock-progress') === '0%');

console.log(failures ? `\n${failures} of ${checks} player progress checks FAILED.` : `All ${checks} player progress checks passed.`);
process.exit(failures ? 1 : 0);
