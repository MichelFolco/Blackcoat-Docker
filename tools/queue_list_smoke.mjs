// Smoke test for the queue panel's list update (syncRows in static/js/queue-panel.js), in a simulated browser (jsdom).
// The function is cut out of the real file and run against stub rows, so the test follows the code it checks. Needs
// `npm install` in this folder (jsdom); without it the test reports SKIPPED. Run through tools/check_all.py or:
// node tools/queue_list_smoke.mjs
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
  console.log('SKIPPED  queue list smoke test (jsdom is not installed: npm install in tools/)');
  process.exit(0);
}

const source = fs.readFileSync(path.resolve(here, '..', 'static/js/queue-panel.js'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('  function syncRows(');
const end = source.indexOf('\n  }\n', start);
if (start < 0 || end < 0) { console.log('FAIL  syncRows not found in queue-panel.js'); process.exit(1); }
const fnSource = source.slice(start, end + 4);

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, runScripts: 'outside-only' });
const { window } = dom;
const doc = window.document;

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };

const labels = new Map();   // track_id -> { title, subtitleHTML }
let created = 0;
const renderRow = (item, kind, number, opts) => {
  created++;
  const row = doc.createElement('div');
  row.className = 'queue-row';
  row.dataset.itemId = item.id;
  row._item = item;
  if (!opts.reorder) { const n = doc.createElement('div'); n.className = 'queue-row-number'; n.textContent = String(number); row.append(n); }
  return row;
};
const trackLabel = (item) => labels.get(item.track_id) || { title: item.track_id, subtitle: '' };
const syncRows = window.eval(`(function(renderRow, trackLabel){ ${fnSource}\n return syncRows; })`)(renderRow, trackLabel);

const items = (ids) => ids.map((id) => ({ id, track_id: 't-' + id, is_automatic: false }));
const ids = (container) => [...container.children].filter((c) => c.dataset.itemId).map((c) => c.dataset.itemId);
const nodes = (container) => [...container.children];
const el = (cls, text) => { const d = doc.createElement('div'); d.className = cls; d.textContent = text || ''; return d; };
const empty = () => el('empty-state', 'Nothing queued');

// ---------------------------------------------------------------- first fill
const list = doc.createElement('div');
doc.body.append(list);
syncRows(list, [], items(['a', 'b', 'c', 'd', 'e']), { reorder: true }, empty());
check('first fill creates a row per item, in order', created === 5 && ids(list).join() === 'a,b,c,d,e', ids(list));
const before = new Map(nodes(list).map((n) => [n.dataset.itemId, n]));

// ---------------------------------------------------------------- a skip: one row goes, nothing else moves
{
  const records = [];
  const mo = new window.MutationObserver((r) => records.push(...r));
  mo.observe(list, { childList: true });
  created = 0;
  syncRows(list, [], items(['b', 'c', 'd', 'e']), { reorder: true }, empty());
  await Promise.resolve();
  mo.disconnect();
  check('a skip builds no rows', created === 0, created);
  check('…removes exactly the first row', ids(list).join() === 'b,c,d,e', ids(list));
  check('…keeps the other rows as the same elements', ['b', 'c', 'd', 'e'].every((id) => before.get(id) === nodes(list).find((n) => n.dataset.itemId === id)));
  const changes = records.reduce((n, r) => n + r.addedNodes.length + r.removedNodes.length, 0);
  check('…and touches the list once (no moves)', changes === 1, changes);
}

// ---------------------------------------------------------------- items added at the end
created = 0;
syncRows(list, [], items(['b', 'c', 'd', 'e', 'f', 'g']), { reorder: true }, empty());
check('two new items build two rows', created === 2 && ids(list).join() === 'b,c,d,e,f,g', [created, ids(list)]);
check('…and the old rows stay', before.get('c') === nodes(list)[1] && before.get('e') === nodes(list)[3]);

// ---------------------------------------------------------------- a reorder
{
  const held = new Map(nodes(list).map((n) => [n.dataset.itemId, n]));
  created = 0;
  syncRows(list, [], items(['b', 'd', 'e', 'c', 'f', 'g']), { reorder: true }, empty());
  check('a move builds nothing and orders the rows', created === 0 && ids(list).join() === 'b,d,e,c,f,g', [created, ids(list)]);
  check('…with the same elements', [...held].every(([id, n]) => nodes(list).includes(n)));
}

// ---------------------------------------------------------------- fresh item objects reach the handlers
{
  const fresh = items(['b', 'd', 'e', 'c', 'f', 'g']);
  syncRows(list, [], fresh, { reorder: true }, empty());
  check('a kept row points at the newest item object', nodes(list).every((n, i) => n._item === fresh[i]));
}

// ---------------------------------------------------------------- track details arrive (hydrate) for one track
{
  const held = new Map(nodes(list).map((n) => [n.dataset.itemId, n]));
  labels.set('t-d', { title: 'Song D', subtitleHTML: 'Artist — Album' });
  created = 0;
  syncRows(list, [], items(['b', 'd', 'e', 'c', 'f', 'g']), { reorder: true }, empty());
  check('a changed label rebuilds only that row', created === 1 && nodes(list)[1] !== held.get('d') && nodes(list)[0] === held.get('b') && nodes(list)[2] === held.get('e'), created);
  check('…in the same place', ids(list).join() === 'b,d,e,c,f,g');
  created = 0;
  syncRows(list, [], items(['b', 'd', 'e', 'c', 'f', 'g']), { reorder: true }, empty());
  check('and then nothing again', created === 0);
}

// ---------------------------------------------------------------- Auto DJ flag changes the row
{
  const held = nodes(list)[0];
  const flagged = items(['b', 'd', 'e', 'c', 'f', 'g']);
  flagged[0].is_automatic = true;
  created = 0;
  syncRows(list, [], flagged, { reorder: true }, empty());
  check('a changed Auto DJ flag rebuilds that row', created === 1 && nodes(list)[0] !== held);
}

// ---------------------------------------------------------------- head nodes, the empty note, stray nodes
{
  const box = doc.createElement('div');
  doc.body.append(box);
  const title = el('queue-section-title', 'Up next');
  syncRows(box, [title], items(['x', 'y']), { reorder: true }, empty());
  check('the title comes first', box.firstChild === title && ids(box).join() === 'x,y');
  const title2 = el('queue-section-title', 'Up next');
  syncRows(box, [title2], items(['x', 'y']), { reorder: true }, empty());
  check('the old title is replaced, not duplicated', box.querySelectorAll('.queue-section-title').length === 1 && box.firstChild === title2);
  syncRows(box, [title2], [], { reorder: true }, empty());
  check('no items: the note replaces the rows', ids(box).length === 0 && box.querySelector('.empty-state') && box.querySelector('.queue-section-title'));
  syncRows(box, [title2], items(['z']), { reorder: true }, empty());
  check('items again: rows replace the note', ids(box).join() === 'z' && !box.querySelector('.empty-state'));
  box.append(el('stray', 'x'));
  syncRows(box, [], items(['z']), { reorder: true }, empty());
  check('stray nodes are cleared', !box.querySelector('.stray') && ids(box).join() === 'z');
}

// ---------------------------------------------------------------- rows that show their position
{
  const box = doc.createElement('div');
  doc.body.append(box);
  syncRows(box, [], items(['a', 'b', 'c']), { reorder: false }, empty());
  created = 0;
  syncRows(box, [], items(['b', 'c']), { reorder: false }, empty());
  const nums = [...box.querySelectorAll('.queue-row-number')].map((n) => n.textContent);
  check('numbers follow the new positions without new rows', created === 0 && nums.join() === '1,2', [created, nums]);
}

// ---------------------------------------------------------------- a long queue
{
  const box = doc.createElement('div');
  doc.body.append(box);
  const all = Array.from({ length: 2000 }, (_, i) => 'q' + i);
  const t0 = Date.now();
  syncRows(box, [], items(all), { reorder: true }, empty());
  const fill = Date.now() - t0;
  created = 0;
  const t1 = Date.now();
  syncRows(box, [], items(all.slice(1)), { reorder: true }, empty());
  const skip = Date.now() - t1;
  check('a skip in a 2000-track queue builds no rows', created === 0 && box.children.length === 1999, created);
  console.log(`      (2000 rows: first fill ${fill} ms, a skip ${skip} ms, in jsdom)`);
}

console.log(failures ? `\n${failures} of ${checks} queue list checks FAILED.` : `All ${checks} queue list checks passed.`);
process.exit(failures ? 1 : 0);
