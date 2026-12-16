// Smoke test for the live library refresh handler (static/js/library-sync.js) in a simulated browser (jsdom): which
// reloads announce themselves with a toast. Needs `npm install` in this folder (jsdom); without it the test reports
// SKIPPED. Run through tools/check_all.py or: node tools/library_sync_smoke.mjs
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
  console.log('SKIPPED  library sync smoke test (jsdom is not installed: npm install in tools/)');
  process.exit(0);
}

const dom = new JSDOM('<!doctype html><html><body><button id="reloadLibraryBtn"></button></body></html>', { runScripts: 'outside-only' });
const { window } = dom;
const toasts = [];
let renders = 0;
window.eval(`
var trackCache = new Map(), selected = new Set(), pending = new Map(), genreCounts = {}, renderSilent = false;
function render(){ window.__renders = (window.__renders || 0) + 1; return Promise.resolve(); }
window.GM = { ui: { toast: (text, opts) => { (window.__toasts = window.__toasts || []).push({ text, opts }); } }, router: null };
`);
window.eval(fs.readFileSync(path.resolve(here, '..', 'static/js/library-sync.js'), 'utf8'));

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const fire = (detail) => { window.__toasts = []; window.__renders = 0; window.document.dispatchEvent(new window.CustomEvent('gm:library-refreshed', { detail })); return { toasts: window.__toasts, renders: window.__renders }; };

let r = fire({ reason: 'startup', changed: true, added_tracks: 50000, added_albums: 6000 });
check('the load after a start re-renders the Library', r.renders === 1, r);
check('…without announcing the whole library as new', r.toasts.length === 0, r.toasts);
r = fire({ reason: 'scan', changed: true, added_tracks: 12, added_albums: 1 });
check('a scan that found new music is announced', r.renders === 1 && r.toasts.length === 1 && /12 new tracks, 1 new album/.test(r.toasts[0].text), r);
r = fire({ reason: 'manual', changed: true, added_tracks: 3 });
check('a reload you asked for is not announced', r.renders === 1 && r.toasts.length === 0, r);
r = fire({ reason: 'scan', changed: false });
check('an unchanged library does nothing', r.renders === 0 && r.toasts.length === 0, r);

console.log(failures ? `\n${failures} of ${checks} library sync checks FAILED.` : `All ${checks} library sync checks passed.`);
process.exit(failures ? 1 : 0);
