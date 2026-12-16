// Smoke test for the toast card as built by the real GM.ui.toast (static/js/shared/ui.js) in a simulated browser (jsdom; skipped
// without it): kicker, title and detail, error styling, an action button, and the list of named items (the albums just imported) with
// their covers, plus the plain-text lines the phone shows instead.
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
} catch (_) { console.log('SKIPPED  toast render smoke test (jsdom is not installed: npm install in tools/)'); process.exit(0); }

const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;
w.eval(`window.GM = { escapeHtml: s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])),
  h: (tag, attrs, ...kids) => { const el = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k === 'html') el.innerHTML = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v); } for (const c of kids) if (c) el.append(c); return el; } };`);
w.eval(fs.readFileSync(path.resolve(here, '..', 'static/js/shared/ui.js'), 'utf8'));
const toast = w.GM.ui.toast, doc = w.document;

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const q = (el, sel) => el.querySelector(sel);

let t = toast('Library updated: 2 new albums.', { kind: 'ok', source: 'Library', title: 'Library updated', detail: '2 new albums.' });
check('kicker names the source', q(t, '.ui-toast-kicker').textContent === 'Library');
check('title and detail are separate lines', q(t, '.ui-toast-title').textContent === 'Library updated' && q(t, '.ui-toast-detail').textContent === '2 new albums.');
check('the phone text still reads as the whole message (title, separator, detail)', q(t, '.ui-toast-body').textContent.replace(/\s+/g, ' ').trim() === 'Library updated 2 new albums.', q(t, '.ui-toast-body').textContent);
check('ok toasts take no extra class beyond --ok', t.className === 'ui-toast ui-toast--ok');

t = toast('Could not save.', { kind: 'error', source: 'Playlists' });
check('an error kicker says so', q(t, '.ui-toast-kicker').textContent === 'Playlists \u00b7 Error' && t.classList.contains('ui-toast--error'));
t = toast('Plain.', { source: '' });
check('no source: the kicker falls back to "Notice"', q(t, '.ui-toast-kicker').textContent === 'Notice');
t = toast('Done.', { kind: 'error', source: '' });
check('an error with no source is just "Error"', q(t, '.ui-toast-kicker').textContent === 'Error');

let clicked = 0;
t = toast('Scan needed.', { source: 'Beets', action: { label: 'Scan now', onClick: () => { clicked++; } } });
q(t, '.ui-toast-action').click();
check('the action button works and closes the toast', clicked === 1 && !t.isConnected);

const items = [
  { title: 'Discovery (2001)', sub: 'Daft Punk', art: '/api/tracks/7/cover?size=96' },
  { title: 'Homework (1997)', sub: 'Daft Punk', art: '' },
];
t = toast('Import finished.', { kind: 'ok', source: 'Beets', title: 'Import finished: 2 albums added', detail: 'Navidrome is scanning.', items });
const rows = t.querySelectorAll('.ui-toast-item');
check('each item is a row with its title and its artist', rows.length === 2 && q(rows[0], '.ui-toast-item-title').textContent === 'Discovery (2001)' && q(rows[0], '.ui-toast-item-sub').textContent === 'Daft Punk');
check('an item without a cover keeps the note glyph', q(rows[1], '.ui-toast-item-art').textContent === '\u266a');
check('the phone gets the same albums as plain lines', q(t, '.ui-toast-list-text').textContent === '\u2022 Daft Punk \u2014 Discovery (2001)\n\u2022 Daft Punk \u2014 Homework (1997)', q(t, '.ui-toast-list-text').textContent);
check('at most six items are named', toast('x', { items: Array.from({ length: 9 }, (_, i) => ({ title: 'A' + i })) }).querySelectorAll('.ui-toast-item').length === 6);
check('items without a title are ignored', toast('x', { items: [{ sub: 'no title' }, null] }).querySelectorAll('.ui-toast-item').length === 0);
check('a toast without items has no list', q(toast('Hello there.', { source: 'Library' }), '.ui-toast-items') === null);
check('all toasts share one host', doc.querySelectorAll('.ui-toast-host').length === 1);

console.log(failures ? `${failures} of ${checks} checks FAILED` : `ok    toast render smoke test (${checks} checks)`);
process.exit(failures ? 1 : 0);
