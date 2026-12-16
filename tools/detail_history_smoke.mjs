// Detail screens in the browser's history (static/js/shared/detail.js), in jsdom: opening a screen adds a history
// entry, Back / Forward (and the header arrow) step through the screens, scroll positions come back, and leaving
// the section by hand does not leave a dead entry behind. Needs `npm install jsdom` in tools/ (otherwise SKIPPED).
// Run: node tools/detail_history_smoke.mjs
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
  console.log('SKIPPED  detail history smoke test (jsdom is not installed: npm install jsdom in tools/)');
  process.exit(0);
}

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));

function boot() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, runScripts: 'outside-only', url: 'http://localhost/#genres' });
  const { window } = dom;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.requestAnimationFrame = fn => setTimeout(fn, 0);
  window.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  window.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
  for (const f of ['js/shared/core.js', 'js/shared/ui.js', 'js/shared/controls.js', 'js/shared/detail.js']) window.eval(fs.readFileSync(path.join(staticDir, f), 'utf8'));
  for (const kind of ['album', 'artist']) {
    window.GM.detail.register(kind, { label: kind, load: async ref => ({ ref }), model: d => ({ title: d.ref.name }) });
  }
  return window;
}
const title = w => (w.document.querySelector('.detail-title') || {}).textContent || '';
const shown = w => !!w.document.querySelector('.detail-screen.show');
const depth = w => (w.history.state && w.history.state.gmChain ? w.history.state.gmChain.length : 0);

// ---- open adds entries; Back and Forward step through them
{
  const w = boot(), d = w.GM.detail, start = w.history.length;
  d.open('album', { name: 'Album A' });
  await tick();
  check('open: a history entry is added and the URL is unchanged', w.history.length === start + 1 && depth(w) === 1 && w.location.hash === '#genres');
  d.open('artist', { name: 'Artist X' });
  await tick();
  check('open from inside a screen: another entry, the chain holds both', w.history.length === start + 2 && depth(w) === 2 && title(w) === 'Artist X');

  w.document.querySelector('.detail-body').scrollTop = 0;
  w.history.back();
  await tick();
  check('browser Back: the previous screen', shown(w) && title(w) === 'Album A' && depth(w) === 1, title(w));
  w.history.forward();
  await tick();
  check('browser Forward: the screen you left comes back', shown(w) && title(w) === 'Artist X' && depth(w) === 2, title(w));
  w.document.querySelector('.detail-close').click();
  await tick();
  check('the header arrow is the same as Back', shown(w) && title(w) === 'Album A' && depth(w) === 1, title(w));
  w.history.back();
  await tick();
  check('Back from the first screen hides it and returns to where it was opened', !shown(w) && !w.history.state && w.history.length === start + 2);
  w.history.forward();
  await tick();
  check('Forward reopens it', shown(w) && title(w) === 'Album A');
  d.close();
  await tick(60);
  check('GM.detail.close() (Esc) goes Back too', !shown(w));
}

// ---- scroll position
{
  const w = boot(), d = w.GM.detail;
  d.open('album', { name: 'A' });
  await tick();
  w.document.querySelector('.detail-body').scrollTop = 240;
  d.open('artist', { name: 'X' });
  await tick();
  w.history.back();
  await tick();
  check('Back lands where the screen was left', w.document.querySelector('.detail-body').scrollTop === 240, w.document.querySelector('.detail-body').scrollTop);
}

// ---- leaving by hand
{
  const w = boot(), d = w.GM.detail;
  d.open('album', { name: 'A' });
  await tick();
  w.location.hash = '#albums';
  await tick();
  check('a tab / hash change still hides the screen', !shown(w));
  w.history.back();
  await tick();
  check('Back from the new section returns to the screen that was open', shown(w) && title(w) === 'A');
}
{
  const w = boot(), d = w.GM.detail;
  d.open('album', { name: 'A' });
  await tick();
  d.closeAll();
  check('closeAll hides it and leaves an ordinary entry (no screen reopens from it)', !shown(w) && !w.history.state);
}

// ---- a reload lands on the screen again (the entry keeps its state across a reload; the page is new)
{
  const w = boot();
  w.history.pushState({ gmChain: [{ kind: 'album', ref: { name: 'Album A' } }] }, '');
  w.history.pushState({ gmChain: [{ kind: 'album', ref: { name: 'Album A' } }, { kind: 'artist', ref: { name: 'Artist X' } }] }, '');
  w.dispatchEvent(new w.Event('load'));
  await tick();
  check('reload: the entry shows its screen again', shown(w) && title(w) === 'Artist X' && depth(w) === 2, title(w));
  w.document.querySelector('.detail-close').click();
  await tick();
  check('reload: Back goes to the screen under it (rebuilt from the entry itself)', shown(w) && title(w) === 'Album A');
}

console.log(failures ? `\n${failures} of ${checks} failed` : `\nAll ${checks} detail history checks passed.`);
process.exit(failures ? 1 : 0);
