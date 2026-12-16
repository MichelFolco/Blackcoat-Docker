// Smoke test for the shared filter popup (static/js/shared/suggest-popup.js) and the Albums tab filter field that
// uses it (static/views/_shared.js), run in a simulated browser (jsdom). Needs `npm install jsdom` next to this file
// (or on NODE_PATH); without it the test reports SKIPPED. Run through tools/check_all.py or: node tools/filter_smoke.mjs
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
  console.log('SKIPPED  filter popup smoke test (jsdom is not installed: npm install jsdom in tools/)');
  process.exit(0);
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
window.HTMLElement.prototype.scrollIntoView = function () {};
const run = (file) => window.eval(fs.readFileSync(path.join(staticDir, file), 'utf8'));

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };

run('js/shared/core.js');
run('js/shared/suggest-popup.js');
const GM = window.GM;
const key = (el, k, init = {}) => { const e = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }); el.dispatchEvent(e); return e; };

// ---------------------------------------------------------------- the shared popup mechanics
{
  const input = window.document.createElement('input');
  const popup = window.document.createElement('div');
  window.document.body.append(input, popup);
  const calls = [];
  const sp = GM.suggestPopup.create({ input, popup, place: () => calls.push('place') });
  sp.bind({
    open: () => { calls.push('open'); sp.show('<div>x</div>'); },
    pick: (entry) => calls.push('pick:' + entry.name),
    back: () => calls.push('back'),
    expand: (t) => calls.push('expand:' + t),
    enterIdle: () => calls.push('idle'),
    close: () => { calls.push('close'); sp.close(); },
  });
  sp.reset();
  const rows = ['a', 'b', 'c'].map((n) => `<div class="suggest-item" id="r-${sp.add({ name: n })}" data-idx="${sp.flat.length - 1}">${n}</div>`).join('');
  sp.open = true;
  sp.show(rows + '<button data-expand="genre" class="suggest-title" id="hdr" data-idx="' + sp.add({ kind: 'category', type: 'genre' }) + '">G</button>');
  check('popup: show marks it open and visible', popup.classList.contains('show') && input.getAttribute('aria-expanded') === 'true' && calls.includes('place'));
  key(input, 'ArrowDown'); check('keys: ArrowDown highlights row 0', sp.index === 0 && input.getAttribute('aria-activedescendant') === 'r-0', sp.index);
  key(input, 'ArrowUp');   check('keys: ArrowUp wraps to the last stop', sp.index === 3, sp.index);
  key(input, 'ArrowDown'); check('keys: ArrowDown wraps to the first stop', sp.index === 0);
  key(input, 'Enter');     check('keys: Enter picks the highlighted entry', calls.includes('pick:a'), calls);
  const ctrl = key(input, 'ArrowDown', { ctrlKey: true }); check('keys: Ctrl+Arrow is left to the keybind layer', !ctrl.defaultPrevented && sp.index === 0);
  popup.querySelector('#r-2').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  check('pointer: clicking a row picks it', calls.includes('pick:c'));
  popup.querySelector('#hdr').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  check('pointer: clicking a header expands it', calls.includes('expand:genre'));
  const seq = sp.nextSeq(); sp.close();
  check('close: hides, clears aria and drops in-flight responses', !popup.classList.contains('show') && input.getAttribute('aria-expanded') === 'false' && sp.stale(seq));
  key(input, 'Escape'); check('keys: Escape reports close', calls.includes('close'));
  check('highlight: marks the match, escapes the rest', GM.suggestPopup.highlight('Rock & Roll', 'rock') === '<mark>Rock</mark> &amp; Roll', GM.suggestPopup.highlight('Rock & Roll', 'rock'));
}

// ---------------------------------------------------------------- the Albums tab filter field (inline mode)
{
  const requests = [];
  const catalogue = { year: { key: 'year', label: 'Year', group: 'Release', kind: 'field' }, albumrating: { key: 'albumrating', label: 'Album rating', group: 'Rating', kind: 'field' } };
  GM.api = { get: async (url) => {
    requests.push(url);
    if (url.startsWith('/api/suggest/category')) return { items: [{ name: 'Jazz', count: 3 }] };
    return { genres: { items: [{ name: 'Jazz', count: 3 }], total: 1 }, artists: { items: [{ name: 'Miles', count: 2 }], total: 1 }, albums: { items: [], total: 0 } };
  } };
  GM.criteria = { catalogue: () => catalogue, load: async () => catalogue, field: (k) => catalogue[k], describe: (c) => ({ label: c.field, text: String(c.values), kind: 'field', negate: false }) };
  const opened = [];
  GM.conditionEditor = { close() {}, open: (o) => opened.push(o) };
  const src = fs.readFileSync(path.join(staticDir, 'views/_shared.js'), 'utf8').replace(/^export /gm, '');
  const createFilterField = window.eval(`(function(){ ${src}; return createFilterField; })()`);
  const changes = [];
  const field = createFilterField({ scope: 'albums', onChange: (s) => changes.push(s) });
  window.document.body.append(field.el);
  const input = field.el.querySelector('input');
  const popup = field.el.querySelector('.suggest-popup');
  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

  input.focus(); input.dispatchEvent(new window.Event('focus')); await wait();
  check('albums: focusing the field opens the popup', popup.classList.contains('show'));
  check('albums: the request names the albums scope', requests.some((u) => u.includes('scope=albums')), requests);
  check('albums: the Filters section lists the album categories first', /Filters/.test(popup.innerHTML) && popup.innerHTML.indexOf('Filters') < popup.innerHTML.indexOf('Genres'));
  key(input, 'ArrowDown'); key(input, 'Enter');
  check('albums: Enter on a Filters row opens the condition editor for that field', opened.length === 1 && opened[0].field === 'year', opened.map((o) => o.field));
  opened[0].onApply({ field: 'year', op: 'gt', values: [1990], negate: false });
  check('albums: applying the editor adds a condition pill', field.getConditions().length === 1 && changes.length > 0);
  const params = new window.URLSearchParams(); field.appendParams(params);
  check('albums: conditions travel as JSON cond params', JSON.parse(params.get('cond')).field === 'year', params.toString());
  input.dispatchEvent(new window.Event('focus')); await wait();
  const genreRow = [...popup.querySelectorAll('.suggest-item')].find((el) => /Jazz/.test(el.textContent));
  genreRow.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  check('albums: clicking a value row adds an artist/album/genre pill', field.getPills().some((p) => p.type === 'genre' && p.value === 'Jazz'), field.getPills());
  check('albums: later suggestion requests carry the condition pill', requests.some((u) => u.includes('cond=')), requests);
}

console.log(failures ? `\n${failures} of ${checks} filter popup checks FAILED` : `${checks} filter popup checks passed`);
process.exit(failures ? 1 : 0);
