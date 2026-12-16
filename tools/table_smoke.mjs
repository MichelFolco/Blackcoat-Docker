// Smoke test for the track table (static/js/table.js) in a simulated browser (jsdom): the single set of delegated
// listeners, and a render that keeps the old rows (dimmed only if slow) instead of flashing "Loading…". The globals
// table.js normally gets from state.js and the other scripts are stubbed. Needs `npm install` in this folder
// (jsdom); without it the test reports SKIPPED. Run through tools/check_all.py or: node tools/table_smoke.mjs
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
  console.log('SKIPPED  table smoke test (jsdom is not installed: npm install in tools/)');
  process.exit(0);
}

const dom = new JSDOM('<!doctype html><html><body><table><tbody id="tableBody"></tbody></table><div id="paginationHost"></div></body></html>',
  { pretendToBeVisual: true, runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;
const doc = window.document;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const scrolled = [];
window.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this); };

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { for (let i = 0; i < 6; i++) await sleep(0); };

const prelude = `
var PAGE_SIZE = 100, currentPage = 1, renderToken = 0, tracks = [], totalMatching = 0, currentPageIds = [];
var selected = new Set(), isolateSelected = false, trackCache = new Map(), pending = new Map();
var currentTrackId = null, isPlaying = false;
const tbody = document.getElementById('tableBody');
const mk = () => document.createElement('div');
var resultCount = mk(), bulkInfoText = mk(), clearSelectionInline = mk(), bulkBar = mk(), selectAllMobile = mk(), commitMsg = mk(), commitBanner = mk();
var apiCalls = [], opened = [], filtered = [];
function apiPost(url, body){ return new Promise((resolve, reject) => apiCalls.push({ url, body, resolve, reject })); }
async function populateFilterOptions(){}
function openDetailPanel(id){ opened.push(id); }
function applyGenreFilter(g){ filtered.push(g); }
function openSettingsModal(){}
function persistGenresState(){}
var pillToggleBtn = document.createElement('button');
function resetGenreEditFields(){}
function syncPlayingUI(){}
function togglePlayTrack(){}
function escapeHtml(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function ciIncludes(list, v){ return list.some(x => x.toLowerCase() === String(v).toLowerCase()); }
var GM = window.GM = {
  ui: { pagination: () => ({ el: document.createElement('div'), setState(){} }), selectionBox: { apply(){}, state(){ return {}; } }, icon: () => '<svg></svg>', glyph: () => '<svg></svg>' },
  controls: { trackIndexHTML: ({ id, number }) => '<span class="track-index" data-id="' + id + '" role="button" tabindex="0">' + number + '</span>' },
  trackTitle: t => t.track,
  albumLabel: t => (t && t.album ? (t.year ? t.album + ' (' + t.year + ')' : t.album) : ''),
  entityLink: { trackArtist: t => t.artist, trackAlbum: (t, text) => text || t.album },
  libCriteria: { requestBody: () => ({}) },
  queue: { replace: async () => {}, playNow: async () => {} },
};
`;
const epilogue = `
window.__t = { render, updateSelectionUI, selected, apiCalls, opened, filtered, setSilent(){ renderSilent = true; }, tbody,
  state: () => ({ currentPage, selected }) };
`;
window.eval(prelude + fs.readFileSync(path.join(staticDir, 'js/table.js'), 'utf8') + epilogue);
const T = window.__t;
const tbody = T.tbody;

const mkTracks = (prefix, n) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, track: `Song ${prefix}${i + 1}`, artist: 'Artist', album: 'Album', year: 2001, genres: ['Jazz', 'Blues'] }));
const rows = () => [...tbody.querySelectorAll('tr[data-id]')].map((r) => r.dataset.id);
const answer = async (call, list) => { call.resolve({ tracks: list, total: list.length }); await settle(); };
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
let docClicks = 0;
doc.addEventListener('click', () => { docClicks++; });

// ---------------------------------------------------------------- first render: no rows yet, so "Loading…"
{
  T.render();
  check('first render shows Loading… (there is nothing to keep)', /Loading…/.test(tbody.textContent) && rows().length === 0);
  await answer(T.apiCalls.at(-1), mkTracks('a', 3));
  check('rows replace the placeholder', rows().join() === 'a1,a2,a3', rows());
  check('not dimmed after the first answer', !tbody.classList.contains('is-loading') && !tbody.hasAttribute('aria-busy'));
}

// ---------------------------------------------------------------- one set of delegated listeners
{
  const row = tbody.querySelector('tr[data-id="a1"]');
  click(row.querySelector('td.meta'));
  check('click on a cell selects the row', T.selected.has('a1') && row.classList.contains('selected'));
  click(row.querySelector('td.meta'));
  check('second click deselects it', !T.selected.has('a1') && !row.classList.contains('selected'));
  check('plain row clicks still reach the page', docClicks === 2, docClicks);

  const before = docClicks;
  click(row.querySelector('.row-menu-btn'));
  check('the … button opens the detail panel for its row only', T.opened.join() === 'a1' && !T.selected.has('a1'), T.opened);
  check('…and does not leave the table', docClicks === before);

  click(row.querySelector('.chip-clickable'));
  check('a genre chip filters by its genre, not select', T.filtered.join() === 'Jazz' && !T.selected.has('a1'), T.filtered);
  check('…and does not leave the table (chip)', docClicks === before);

  const n = T.apiCalls.length;
  click(row.querySelector('.track-index'));
  check('the track index starts playback from the list', T.apiCalls.length === n + 1 && T.apiCalls.at(-1).url === '/api/criteria/tracks' && !T.selected.has('a1'));
  check('…and does not leave the table (index)', docClicks === before);

  const n2 = T.apiCalls.length;
  const key = (k) => { const e = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); row.querySelector('.track-index').dispatchEvent(e); return e; };
  const enter = key('Enter');
  check('Enter on the track index plays, and is consumed', T.apiCalls.length === n2 + 1 && enter.defaultPrevented);
  const tab = key('Tab');
  check('other keys are left alone', T.apiCalls.length === n2 + 1 && !tab.defaultPrevented);

  // After several renders a click still acts once (no listeners pile up).
  for (let i = 0; i < 3; i++) { T.render(); await answer(T.apiCalls.at(-1), mkTracks('a', 3)); }
  const row2 = tbody.querySelector('tr[data-id="a2"]');
  click(row2.querySelector('td.meta'));
  check('after repeated renders a click toggles exactly once', T.selected.has('a2'));
  click(row2.querySelector('td.meta'));
  check('…and again back', !T.selected.has('a2'));
}

// ---------------------------------------------------------------- selection touches only the row that changed
{
  const [r1, r2] = [tbody.querySelector('tr[data-id="a1"]'), tbody.querySelector('tr[data-id="a2"]')];
  r2.classList.add('selected');            // out of step with the selection on purpose
  T.selected.add('a1');
  T.updateSelectionUI(r1);
  check('updateSelectionUI(row) updates that row', r1.classList.contains('selected'));
  check('…and leaves the others alone', r2.classList.contains('selected'));
  T.updateSelectionUI();
  check('updateSelectionUI() brings every row in line', !r2.classList.contains('selected') && r1.classList.contains('selected'));
  T.selected.clear(); T.updateSelectionUI();
}

// ---------------------------------------------------------------- a slow page keeps the old rows, dimmed after a delay
{
  T.render();
  const call = T.apiCalls.at(-1);
  check('old rows stay while the next page loads', rows().join() === 'a1,a2,a3' && !/Loading…/.test(tbody.textContent), rows());
  check('not dimmed straight away', !tbody.classList.contains('is-loading'));
  await sleep(220);
  check('dimmed and marked busy once it is slow', tbody.classList.contains('is-loading') && tbody.getAttribute('aria-busy') === 'true');
  await answer(call, mkTracks('b', 2));
  check('the new rows replace the old ones', rows().join() === 'b1,b2', rows());
  check('dimming is cleared', !tbody.classList.contains('is-loading') && !tbody.hasAttribute('aria-busy'));
}

// ---------------------------------------------------------------- a fast page never flickers
{
  T.render();
  await answer(T.apiCalls.at(-1), mkTracks('c', 2));
  await sleep(220);
  check('a fast answer never dims', !tbody.classList.contains('is-loading') && rows().join() === 'c1,c2');
}

// ---------------------------------------------------------------- superseded requests
{
  T.render(); const first = T.apiCalls.at(-1);
  T.render(); const second = T.apiCalls.at(-1);
  await answer(second, mkTracks('n', 2));
  await answer(first, mkTracks('o', 4));
  check('a late answer to an older request is ignored', rows().join() === 'n1,n2', rows());
  check('…and does not leave the table dimmed', !tbody.classList.contains('is-loading'));
}

// ---------------------------------------------------------------- errors
{
  T.render();
  await sleep(220);
  check('dimmed while waiting', tbody.classList.contains('is-loading'));
  T.apiCalls.at(-1).reject(new Error('boom'));
  await settle();
  check('an error replaces the rows with the message', /boom/.test(tbody.textContent) && rows().length === 0);
  check('…and clears the dimming', !tbody.classList.contains('is-loading') && !tbody.hasAttribute('aria-busy'));
  T.render(); await answer(T.apiCalls.at(-1), mkTracks('d', 2));
  check('the next render recovers', rows().join() === 'd1,d2');
}

// ---------------------------------------------------------------- the library is still loading (start-up)
{
  T.render();
  T.apiCalls.at(-1).reject(new Error('The library has not been loaded yet. It is read from Navidrome in the background after the app starts and this page then updates by itself.'));
  await settle();
  check('a library that is still loading is not shown as an error', /Loading the library/.test(tbody.textContent) && !/⚠/.test(tbody.innerHTML) && !tbody.querySelector('#errOpenSettings'), tbody.textContent.trim().slice(0, 60));
  const n = T.apiCalls.length;
  await sleep(3200);
  check('…and it asks again by itself', T.apiCalls.length === n + 1, T.apiCalls.length - n);
  await answer(T.apiCalls.at(-1), mkTracks('l', 2));
  check('…and shows the tracks once they are there', rows().join() === 'l1,l2');
  T.render();
  T.apiCalls.at(-1).reject(new Error('The library has not been loaded yet.'));
  await settle();
  T.render();                                  // a newer render supersedes the pending retry
  const m = T.apiCalls.length;
  await sleep(3200);
  check('a retry does not fire after a newer render took over', T.apiCalls.length === m, T.apiCalls.length - m);
  await answer(T.apiCalls.at(-1), mkTracks('m', 2));
  T.render(); await answer(T.apiCalls.at(-1), mkTracks('d', 2));   // the next block starts from these rows
}

// ---------------------------------------------------------------- silent (background) renders
{
  T.setSilent(); T.render();
  await sleep(220);
  check('a silent render keeps the rows and never dims', rows().join() === 'd1,d2' && !tbody.classList.contains('is-loading'));
  await answer(T.apiCalls.at(-1), mkTracks('e', 2));
  check('…and swaps them when the answer arrives', rows().join() === 'e1,e2');
}

// ---------------------------------------------------------------- scroll: a new page starts at its first row
{
  const original = window.Element.prototype.getBoundingClientRect;
  let top = -120;
  window.Element.prototype.getBoundingClientRect = function () { return { ...original.call(this), top }; };
  scrolled.length = 0;
  T.render(); await answer(T.apiCalls.at(-1), mkTracks('f', 2));
  check('scrolled up to the first row when the list started above the viewport', scrolled.length === 1 && scrolled[0].dataset.id === 'f1', scrolled.length);
  top = 40; scrolled.length = 0;
  T.render(); await answer(T.apiCalls.at(-1), mkTracks('g', 2));
  check('no scrolling when the first row is already in view', scrolled.length === 0);
  top = -120; scrolled.length = 0;
  T.setSilent(); T.render(); await answer(T.apiCalls.at(-1), mkTracks('h', 2));
  check('a silent refresh never moves the scroll position', scrolled.length === 0);
  window.Element.prototype.getBoundingClientRect = original;
}

console.log(failures ? `\n${failures} of ${checks} table checks FAILED.` : `All ${checks} table checks passed.`);
process.exit(failures ? 1 : 0);
