// Smoke test for click / drag to seek on the thin progress lines (seekPreview and bindSeekSurface in static/js/player.js), in a
// simulated browser (jsdom). The functions are cut out of the real file and run against stubs. Needs `npm install` in this folder
// (jsdom); without it the test reports SKIPPED.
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
  console.log('SKIPPED  player seek smoke test (jsdom is not installed: npm install in tools/)');
  process.exit(0);
}

const source = fs.readFileSync(path.resolve(here, '..', 'static/js/player.js'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('function seekPreview(ratio){');
const end = source.indexOf('const miniSeek = document.createElement', start);
if (start < 0 || end < 0) { console.log('FAIL  could not find the seek code in player.js'); process.exit(1); }
const code = source.slice(start, end);

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, runScripts: 'outside-only' });
const { window } = dom;
const doc = window.document;
let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };

const state = { currentTrackId: 'T1', seeking: false, painted: 0, mini: null, elapsed: '' };
const audio = { duration: 200, currentTime: 10 };
const dockProgress = doc.createElement('div');
const pSeek = doc.createElement('input');
const pElapsed = doc.createElement('span');
const scope = {
  playerAudio: audio, dockProgress, pSeek, pElapsed,
  setMiniProgress: v => { state.mini = v; }, setRangeFill: () => {}, fmtTime: s => String(Math.round(s)),
  paintProgress: () => { state.painted++; },
  get currentTrackId() { return state.currentTrackId; },
  window: { set seeking(v) { state.seeking = v; }, get seeking() { return state.seeking; } },
};
const fn = window.eval(`(function(S){ with(S){ ${code}; return { bindSeekSurface, seekPreview }; } })`);
const { bindSeekSurface } = fn(new window.Proxy(scope, { has: () => true, get: (t, k) => (k in t ? t[k] : window[k]) }));

const el = doc.createElement('div');
el.getBoundingClientRect = () => ({ left: 100, width: 400, top: 0, height: 4 });
let clicks = 0;
doc.body.append(el);
doc.body.addEventListener('click', () => { clicks++; });
bindSeekSurface(el);
const fire = (type, x, extra = {}) => el.dispatchEvent(new window.MouseEvent(type, { clientX: x, button: 0, bubbles: true, cancelable: true, ...extra }));

fire('pointerdown', 300);                       // halfway
check('pressing shows the position without seeking the audio yet', audio.currentTime === 10 && state.mini === 50 && state.seeking === true, { t: audio.currentTime, mini: state.mini });
check('the display follows: seek value and the dock line', pSeek.value === '100' && dockProgress.style.getPropertyValue('--dock-progress') === '50%', pSeek.value);
fire('pointermove', 400);                       // drag to 75 %
check('dragging moves the preview', state.mini === 75 && pSeek.value === '150', state.mini);
fire('pointerup', 400);
check('releasing seeks the audio once, to where it was released', audio.currentTime === 150 && state.seeking === false && state.painted === 1, { t: audio.currentTime });

audio.currentTime = 20; state.painted = 0;
fire('pointerdown', 50);                        // left of the line: clamps to the start
fire('pointerup', 50);
check('a click left of the line seeks to the start', audio.currentTime === 0);
fire('pointerdown', 900); fire('pointerup', 900);
check('a click right of the line seeks to the end', audio.currentTime === 200);

audio.currentTime = 33;
fire('pointerdown', 300); fire('pointercancel', 300);
check('a cancelled press leaves the audio where it was', audio.currentTime === 33 && state.seeking === false);

state.currentTrackId = null; audio.currentTime = 5;
fire('pointerdown', 300); fire('pointerup', 300);
check('nothing happens without a track', audio.currentTime === 5 && state.seeking === false);
state.currentTrackId = 'T1'; audio.duration = NaN;
fire('pointerdown', 300); fire('pointerup', 300);
check('nothing happens before the duration is known', audio.currentTime === 5);
audio.duration = 200;

el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
check('a tap does not reach the player bar underneath (it would open the full player)', clicks === 0);
fire('pointerdown', 300, { button: 2 }); fire('pointerup', 300);
check('a right click is ignored', audio.currentTime === 5 && state.seeking === false);

console.log(failures ? `${failures} of ${checks} checks FAILED` : `ok    player seek smoke test (${checks} checks)`);
process.exit(failures ? 1 : 0);
