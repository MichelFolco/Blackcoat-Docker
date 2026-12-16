// The filter editor's value list (static/js/shared/condition-editor.js, option `values`): Artist / Genre / Album / Label
// list the values the other filters leave under the text box. Real editor, ui and criteria scripts in jsdom. Needs
// `npm install jsdom` in tools/ (otherwise SKIPPED). Run: node tools/value_list_smoke.mjs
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
  console.log('SKIPPED  value list smoke test (jsdom is not installed: npm install jsdom in tools/)');
  process.exit(0);
}

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));

const dom = new JSDOM('<!doctype html><html><body><button id="anchor">anchor</button></body></html>', { pretendToBeVisual: true, runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
window.HTMLElement.prototype.scrollIntoView = function () {};
window.requestAnimationFrame = fn => setTimeout(fn, 0);
const run = f => window.eval(fs.readFileSync(path.join(staticDir, f), 'utf8'));
for (const f of ['js/shared/core.js', 'js/shared/ui.js', 'js/shared/controls.js', 'js/shared/criteria.js']) run(f);
const GM = window.GM;
const ops = ['is', 'contains', 'starts_with', 'ends_with', 'missing'].map(id => ({ id, label: id.replace('_', ' '), negatable: true }));
const f = (key, label, type, extra = {}) => ({ key, label, type, group: 'Library', enabled: true, local: true, ops: ['is', 'contains', 'starts_with', 'ends_with', 'missing'], ...extra });
const catalogue = { fields: [f('genre', 'Genre', 'tags'), f('albumartist', 'Artist', 'text'), f('year', 'Year', 'number', { integer: true, ops: ['is', 'gt', 'lt'] })], ops, labels: {} };
GM.api = { get: async () => catalogue };
await GM.criteria.load();
run('js/shared/condition-editor.js');

const doc = window.document;
const anchor = doc.getElementById('anchor');
const key = (el, k, init = {}) => { const e = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }); el.dispatchEvent(e); return e; };
const list = () => doc.querySelector('.cond-suggest');
const rows = () => [...doc.querySelectorAll('.cond-sug')].map(r => r.dataset.v);
const shownList = () => !!(list() && list().classList.contains('show'));
const chips = () => [...doc.querySelectorAll('.cond-chip-text')].map(c => c.textContent);
const box = () => doc.querySelector('.cond-input');

const VALUES = [{ value: 'Electronic', count: 4 }, { value: 'Jazz', count: 2 }, { value: 'IDM', count: 2 }, { value: 'Trip Hop', count: 1 }];
let asked = [];
const values = async q => { asked.push(q); const items = VALUES.filter(v => !q || v.value.toLowerCase().includes(q.toLowerCase())); return { items, total: items.length }; };

function openEditor(extra = {}) {
  const out = { applied: null, cancelled: null };
  GM.conditionEditor.close();
  GM.conditionEditor.open({ field: 'genre', anchor, applyLabel: 'Add filter', values, onApply: c => { out.applied = c; }, onCancel: i => { out.cancelled = i; }, ...extra });
  return out;
}

// ---- opens pre-populated, narrows while typing
{
  asked = [];
  const out = openEditor();
  await tick();
  check('opening the editor lists the values at once, most common first', shownList() && rows().join() === 'Electronic,Jazz,IDM,Trip Hop' && asked[0] === '', { rows: rows(), asked });
  check('each row shows its count', [...doc.querySelectorAll('.cond-sug-n')].map(n => n.textContent).join() === '4,2,2,1');
  check('the box is a combobox tied to the list', box().getAttribute('role') === 'combobox' && box().getAttribute('aria-controls') === list().id && box().getAttribute('aria-expanded') === 'true');

  box().value = 'ja'; box().dispatchEvent(new window.Event('input', { bubbles: true }));
  await tick(220);
  check('typing narrows the list (the typed text goes to the server)', asked.at(-1) === 'ja' && rows().join() === 'Jazz', { asked, rows: rows() });

  // click a row: becomes a chip, the list shows what is left
  doc.querySelector('.cond-sug').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await tick();
  check('clicking a value adds it as a chip', chips().join() === 'Jazz', chips());
  check('the box is empty again and the list is back without the chosen value', box().value === '' && shownList() && !rows().includes('Jazz') && rows().includes('Electronic'), rows());

  // keyboard
  key(box(), 'ArrowDown');
  key(box(), 'ArrowDown');
  const enter = key(box(), 'Enter');
  await tick();
  check('arrow keys and Enter pick a value (and do not apply the editor)', chips().join() === 'Jazz,IDM' && enter.defaultPrevented && out.applied === null, { chips: chips(), rows: rows() });

  // Esc: list first, editor second
  const esc1 = key(box(), 'Escape');
  check('first Esc closes only the list', !shownList() && esc1.defaultPrevented && GM.conditionEditor.isOpen() && out.cancelled === null);
  key(box(), 'Escape');
  await tick();
  check('second Esc closes the editor', !GM.conditionEditor.isOpen() && out.cancelled && out.cancelled.escape === true, out.cancelled);
}

// ---- typed values that are not listed still work; apply returns the chosen values
{
  const out = openEditor();
  await tick();
  box().value = 'Something Else'; box().dispatchEvent(new window.Event('input', { bubbles: true }));
  await tick(220);
  check('no match: a note says Add keeps the typed text', shownList() && rows().length === 0 && /Add keeps/.test(list().textContent), list().textContent);
  doc.querySelector('.cond-add').click();
  await tick();
  doc.querySelector('.cond-sug').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await tick();
  check('a typed value and a listed value are both chips', chips().join() === 'Something Else,Electronic', chips());
  key(box(), 'Enter');
  await tick();
  check('Enter with nothing highlighted applies the condition', out.applied && out.applied.values.join() === 'Something Else,Electronic' && out.applied.op === 'is', out.applied);
}

// ---- "starts with": one box, a pick fills it
{
  const out = openEditor({ condition: { field: 'genre', op: 'starts_with', values: ['i'], negate: false } });
  await tick();
  check('starts with: the list shows too, narrowed by the text already in the box', shownList() && rows().join() === 'Electronic,IDM,Trip Hop', rows());
  doc.querySelectorAll('.cond-sug')[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await tick();
  check('starts with: picking fills the box and closes the list', box().value === 'IDM' && !shownList(), box().value);
  key(box(), 'Enter');
  await tick();
  check('starts with: applies the picked text', out.applied && out.applied.op === 'starts_with' && out.applied.values.join() === 'IDM', out.applied);
}

// ---- where it must not appear / failing server
{
  openEditor({ field: 'year' });
  await tick();
  check('a field without a value list has none', !list());
  openEditor({ values: undefined });
  await tick();
  check('no values function (other callers): no list, the plain box', !list() && !!box());
  openEditor({ values: async () => { throw new Error('boom'); } });
  await tick();
  check('a failing request leaves the plain box, no list', !shownList() && !!box());
  GM.conditionEditor.close();
  openEditor({ condition: { field: 'genre', op: 'missing', values: [], negate: false } });
  await tick();
  check('"is missing" takes no value, so no list', !list());
  GM.conditionEditor.close();
}

console.log(failures ? `\n${failures} of ${checks} failed` : `\nAll ${checks} value list checks passed.`);
process.exit(failures ? 1 : 0);
