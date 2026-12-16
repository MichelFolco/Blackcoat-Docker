// Smoke test for the playlist rename (applyRename in static/views/playlists.js): after a rename the detail header shows the new title
// and subtitle (the subtitle line appears, changes or goes), and the grid card is told. The function is cut out of the real file and
// run in a simulated browser (jsdom; without it the test is skipped).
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
} catch (_) { console.log('SKIPPED  playlist rename smoke test (jsdom is not installed: npm install in tools/)'); process.exit(0); }

const source = fs.readFileSync(path.resolve(here, '..', 'static/views/playlists.js'), 'utf8').replace(/\r\n/g, '\n');
const a = source.indexOf('function applyRename(');
const b = source.indexOf('// Local copies', a);
const code = source.slice(a, b);
if (a < 0 || b < 0) { console.log('FAIL  applyRename not found'); process.exit(1); }

const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
const { window } = dom, doc = window.document;
let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };

const h = (tag, attrs = {}) => { const el = doc.createElement(tag); if (attrs.class) el.className = attrs.class; if (attrs.text) el.textContent = attrs.text; return el; };
const toasts = [], synced = [];
const detailEl = doc.createElement('div');
detailEl.innerHTML = '<div class="pl-head"><div class="pl-head-text"><h2 class="pl-title">Old</h2><div class="pl-sub">3 tracks</div></div></div>';
const playlist = { id: 'P1', name: 'Old', comment: '' };
const scope = { detailEl, activeData: { playlist }, h, ui: { toast: (m, o) => toasts.push([m, o]) }, syncListItem: (id, patch) => synced.push([id, patch]), displayName: (name) => name };
const fn = window.eval(`(function(S){ with(S){ ${code}; return applyRename; } })`);
const applyRename = fn(scope);
const text = () => detailEl.querySelector('.pl-head-text');

applyRename(playlist, 'New name', 'A subtitle');
check('the title changes', text().querySelector('.pl-title').textContent === 'New name');
check('a subtitle appears under the title', text().querySelector('.pl-comment') && text().querySelector('.pl-comment').textContent === 'A subtitle');
check('the playlist object itself is updated', playlist.name === 'New name' && playlist.comment === 'A subtitle');
check('the grid card is told', synced.length === 1 && synced[0][0] === 'P1' && synced[0][1].name === 'New name' && synced[0][1].comment === 'A subtitle');
check('a toast confirms, with the Playlists kicker', toasts.length === 1 && toasts[0][1].source === 'Playlists' && toasts[0][1].title === 'Playlist renamed');

applyRename(playlist, 'New name', 'Changed');
check('a changed subtitle is rewritten in place (one line)', text().querySelectorAll('.pl-comment').length === 1 && text().querySelector('.pl-comment').textContent === 'Changed');
applyRename(playlist, 'Third', '');
check('an emptied subtitle goes', !text().querySelector('.pl-comment') && text().querySelector('.pl-title').textContent === 'Third');
check('the track count line is untouched', text().querySelector('.pl-sub').textContent === '3 tracks');

console.log(failures ? `${failures} of ${checks} checks FAILED` : `ok    playlist rename smoke test (${checks} checks)`);
process.exit(failures ? 1 : 0);
