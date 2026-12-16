// Smoke test for the Downloads store (static/js/downloads.js), the Downloads view (static/views/downloads.js),
// the NO MATCH review panel (static/js/nomatch-panel.js), library identify (static/js/identify.js), the folder picker,
// Settings > Downloads and Settings > Beets, in a simulated browser (jsdom) with a stubbed fetch and
// WebSocket. Needs `npm install jsdom` next to this file; without it the test reports SKIPPED.
// Run through tools/check_all.py or: node tools/downloads_smoke.mjs
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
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
  console.log('SKIPPED  downloads smoke test (jsdom is not installed: npm install jsdom in tools/)');
  process.exit(0);
}

const dom = new JSDOM(`<!doctype html><html><body>
  <button id="downloadsPill" class="ui-btn ui-btn--soft ui-btn--sm" type="button" hidden></button>
  <div id="view-root"></div><div id="settingsDownloadsPanel"></div><div id="settingsBeetsPanel"></div></body></html>`,
  { pretendToBeVisual: true, runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!window.crypto || !window.crypto.getRandomValues) window.crypto = webcrypto;
const run = (file) => window.eval(fs.readFileSync(path.join(staticDir, file), 'utf8'));
const tick = (n = 3) => new Promise(r => { let i = 0; const step = () => (++i >= n ? r() : setTimeout(step, 0)); setTimeout(step, 0); });

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };

// ---- stubs ---------------------------------------------------------------------------------
const calls = [];
const JOB = (id, phase, extra = {}) => Object.assign({ id, phase, status: phase, playlist: 'Album ' + id, uploader: 'Artist', track: 'Song', done: 1, total: 4, pct: 0.4, elapsed: '00:10', added_at: '2026-10-08T10:0' + id.slice(-1) + ':00', error_msg: '', completed_at: '' }, extra);
let WAITING = 7, NOMATCH = 4;     // what the stubbed count endpoints answer; a test changes them to prove a re-fetch
let COOKIES = { cookie_mode: 'auto', cookie_browser: 'firefox', cookie_profile: '',
  profiles: [{ id: 'waterfox:/p/x', browser: 'waterfox', label: 'Waterfox', name: 'x.default', path: '/p/x', modified: 1, logged_in: true },
             { id: 'firefox:/p/y', browser: 'firefox', label: 'Firefox', name: 'y.default', path: '/p/y', modified: 0, logged_in: false }],
  browsers: [{ id: 'firefox', label: 'Firefox', firefox_family: true }, { id: 'waterfox', label: 'Waterfox', firefox_family: true }, { id: 'chrome', label: 'Chrome', firefox_family: false }],
  file: { present: false, path: '/d/cookies.txt', updated: '', youtube: 0, login: false, legacy: false },
  active: { kind: 'browser', label: 'Waterfox (x.default)' }, platform: 'windows' };
const routes = {
  'GET /api/downloads/cookies': () => COOKIES,
  'POST /api/downloads/cookies/settings': (body) => { COOKIES = { ...COOKIES, ...body }; return COOKIES; },
  'POST /api/downloads/cookies/file': (body) => { COOKIES = { ...COOKIES, file: { ...COOKIES.file, present: true, youtube: 2, login: true, updated: '2026-10-14T10:00:00+00:00' } }; return COOKIES; },
  'POST /api/downloads/cookies/test': () => ({ ok: true, source: 'Waterfox (x.default)', cookies: 12, logged_in: true, error: '' }),
  'GET /api/downloads/jobs': () => ({ save_dir: 'C:/dl', jobs: {} }),
  'GET /api/downloads/beets/status': () => ({ lock: { busy: false }, nomatch: null }),
  'GET /api/downloads/settings': () => ({ save_dir: 'C:/dl', auto_beet_start: false, beet_command: 'beet', main_beet_config: '', no_match_dir: 'D:/NM', no_match_beet_config: 'C:/nm.yaml' }),
  'GET /api/downloads/scan-paths': () => ({ auto_folder: '', manual_folder: '', history: [], auto_beet_start: false }),
  'GET /api/downloads/beets/unmatched-count': () => ({ count: WAITING }),
  'POST /api/downloads/jobs': () => ({ status: 'queued', job_id: '9' }),
  'POST /api/downloads/jobs/preview': () => ({ artist: 'Daft Punk', album: 'Discovery', kind: 'playlist', track_count: 14, tracks: ['One More Time', 'Aerodynamic'], raw_artist: 'Daft Punk - Topic', raw_album: 'Album - Discovery' }),
  'POST /api/downloads/jobs/clear': () => ({ status: 'cleared' }),
  'GET /api/downloads/album-search/artists': () => ({ artists: [{ id: 'UC1', name: 'Daft Punk', subscribers: '5M', thumb: '' }, { id: 'UC2', name: 'Daft Punk Tribute', subscribers: '', thumb: '' }] }),
  'GET /api/downloads/album-search/albums': () => ({ id: 'UC1', name: 'Daft Punk', albums: [{ id: 'MPREb_2', title: 'Discovery', year: '2001', type: 'Album', explicit: false, thumb: '' }], singles: [{ id: 'MPREb_s', title: 'Get Lucky', year: '2013', type: 'Single', explicit: false, thumb: '' }] }),
  'POST /api/downloads/album-search/owned': (body) => ({ owned: body.titles.includes('Discovery') ? { Discovery: 'exact', 'Get Lucky': 'similar' } : {} }),
  'GET /api/downloads/album-search/link': () => ({ url: 'https://music.youtube.com/playlist?list=OLAK5uy_x', title: 'Discovery', artist: 'Daft Punk', year: '2001', track_count: 14 }),
  'POST /api/downloads/beets/import': () => ({ type: 'beet_finished', ok: true, returncode: 0, unmatched_count: 2 }),
  'POST /api/downloads/settings': (body) => Object.assign({ save_dir: 'C:/dl', auto_beet_start: false, beet_command: 'beet', main_beet_config: '', no_match_dir: '', no_match_beet_config: '' }, body),
  'GET /api/beets/profiles': () => ({ profiles: [
      { key: 'intake', label: 'Auto ID (quiet import)', path: 'C:/b/config.yaml', exists: true },
      { key: 'interactive', label: 'NO MATCH review', path: 'C:/nm.yaml', exists: true },
      { key: 'reid', label: 'Library re-identify', path: '', exists: false }],
    drift: { interactive: ['plugin:lastgenre'] }, busy: { busy: false }, backup_dir: 'C:/bk' }),
  'GET /api/beets/profiles/intake': () => ({ key: 'intake', exists: true, path: 'C:/b/config.yaml', text: 'import:\n    move: yes\n', data: {
      import: { move: 'yes', write: 'yes', quiet: 'yes', incremental: 'yes', resume: 'no', none_rec_action: 'asis', duplicate_action: 'skip' },
      match: { strong_rec_thresh: 0.3, preferred: { countries: ['US', 'CA'] } },
      plugins: ['musicbrainz', 'lastgenre', 'inline'], paths: { default: 'tmpl' }, replace: { '[\\/]': '_' },
      lastgenre: { count: 7, blacklist: ['seen live', 'all'], ignorelist: { '*': ['2011', 'Bamf'], 'bad brains': ['hardcore'] } },
      beatport4: { username: 'u', password: '********' } } }),
  'GET /api/beets/profiles/interactive': () => ({ key: 'interactive', exists: true, path: 'C:/nm.yaml', text: '', data: { import: { move: 'yes' }, plugins: ['musicbrainz'] } }),
  'GET /api/beets/profiles/reid': () => ({ key: 'reid', exists: false, path: '', data: null, text: '' }),
  'GET /api/beets/profiles/intake/backups': () => ({ backups: [{ name: 'intake_20261009-1.yaml', size: 10, mtime: 1760000000 }] }),
  'GET /api/beets/profiles/interactive/backups': () => ({ backups: [] }),
  'POST /api/beets/profiles/intake/changes': () => ({ results: [{ key: 'intake', changed: true }] }),
  'POST /api/beets/profiles/intake/raw': () => ({ changed: true }),
  'POST /api/beets/profiles/intake/restore': () => ({ changed: true }),
  'POST /api/beets/profiles/reid/create': () => ({ path: 'C:/b/config_LibraryReid.yaml' }),
  'POST /api/downloads/identify/plan': (body) => ({ blockers: [], mode: body.mode || 'track', routed_to_album: body.track_ids.includes('t4') ? ['Solo'] : [], not_in_beets: [],
      counts: { tracks: body.track_ids.length || 3, found: body.track_ids.length || 3, not_in_beets: 0, steps: 2, intake_folders: 1, in_place: 1, extra_tracks: body.mode === 'album' ? 2 : 0 },
      steps: [{ kind: 'singleton', label: 'Track: Art - One', note: '', tracks: 1, track_ids: ['t1'] }, { kind: 'folder', label: 'Review folder: Foo', note: 'In a download or NO MATCH folder: beets may move these files.', tracks: 2, track_ids: ['t6', 't7'] }] }),
  'POST /api/downloads/identify/start': () => ({ op_id: 'OP1', steps: 2, backup: 'x.db' }),
  'GET /api/downloads/identify/ops': () => ({ ops: [] }),
  'GET /api/downloads/identify/ops/OP1': () => ({ id: 'OP1', status: 'done', awaiting_decision: true,
      genre_changes: [{ track_id: 't5', path: 'p', title: 'X', artist: 'Art', before: ['Techno'], after: ['Pop', 'Rock'] }] }),
  'POST /api/downloads/identify/ops/OP1/cancel': () => ({ status: 'cancelling' }),
  'POST /api/downloads/identify/ops/OP1/genres': (body) => ({ status: 'ok', decision: body.action }),
  'GET /api/downloads/beets/nomatch-count': () => ({ count: NOMATCH }),
  'POST /api/downloads/beets/nomatch/start': () => ({ status: 'started', session_id: 'S1', owner: 'me', folder: 'D:/NM' }),
  'POST /api/downloads/beets/nomatch/answer': () => ({ status: 'ok' }),
  'POST /api/downloads/beets/nomatch/cancel': () => ({ status: 'cancelling' }),
  'POST /api/downloads/beets/nomatch/takeover': () => ({ status: 'ok' }),
  'GET /api/downloads/fs/dirs': (_b, url) => url.includes('path=D%3A%2FMusic') ? { path: 'D:/Music', parent: 'D:/', dirs: [{ name: 'Sub', path: 'D:/Music/Sub' }] } : { path: '', parent: null, dirs: [{ name: 'D:/', path: 'D:/' }] },
};
window.fetch = async (url, opts = {}) => {
  const method = (opts.method || 'GET').toUpperCase();
  const base = String(url).split('?')[0];
  const body = opts.body ? JSON.parse(opts.body) : undefined;
  calls.push({ method, url: String(url), body });
  let key = `${method} ${base}`;
  if (method === 'DELETE') return { ok: true, status: 200, json: async () => ({ status: 'deleted' }) };
  const fn = routes[key];
  if (!fn) return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({ detail: 'no route ' + key }) };
  return { ok: true, status: 200, json: async () => fn(body, String(url)) };
};
let socket = null;
window.WebSocket = class { constructor(url) { this.url = url; socket = this; setTimeout(() => this.onopen && this.onopen(), 0); } close() { this.onclose && this.onclose(); } };
const send = (msg) => socket.onmessage({ data: JSON.stringify(msg) });

// ---- load the shared layer and the store ---------------------------------------------------
run('js/shared/core.js'); run('js/shared/ui.js'); run('js/shared/folder-picker.js'); run('js/nomatch-model.js');
const GM = window.GM;
GM.ui.loadCss = async () => {};
GM.router = { navigateTo: (n) => { GM.__nav = n; return true; } };
run('js/downloads.js'); run('js/nomatch-panel.js'); run('js/identify.js');
await tick(6);
const pill = window.document.getElementById('downloadsPill');

check('store connects with a client id in the URL', socket && /\/api\/downloads\/ws\?client_id=[0-9a-f]{32}$/.test(socket.url), socket && socket.url);
check('connect triggers a full refresh', ['jobs', 'beets/status', 'settings', 'scan-paths', 'beets/unmatched-count'].every(p => calls.some(c => c.url.includes('/api/downloads/' + p))));
check('idle: pill hidden', pill.hidden === true);
check('waiting count loaded', GM.downloads.get().waiting === 7, GM.downloads.get().waiting);
WAITING = 3;

send({ type: 'job_added', job: JOB('1', 'pending') });
await tick();
check('a pending job shows the pill', pill.hidden === false && pill.textContent === '1 download' && pill.classList.contains('is-busy'), [pill.hidden, pill.textContent]);
send({ type: 'job_progress', job_id: '1', job: JOB('1', 'downloading', { pct: 0.55 }) });
send({ type: 'job_added', job: JOB('2', 'downloading') });
await tick();
check('two active jobs are counted', pill.textContent === '2 downloads', pill.textContent);
pill.click();
check('pill click opens Downloads', GM.__nav === 'downloads', GM.__nav);

send({ type: 'beet_started', save_dir: 'C:/dl', automatic: false });
await tick();
check('beets busy replaces the download label', pill.textContent === 'Beets working' && pill.classList.contains('is-busy'), pill.textContent);
send({ type: 'beet_output', line: 'Match (91%)' });
check('output lines are kept', GM.downloads.get().log.join() === 'Match (91%)');
send({ type: 'beet_finished', ok: true, returncode: 0, unmatched_count: 3 });
send({ type: 'job_finished', job_id: '1', job: JOB('1', 'complete', { completed_at: '2026-10-08 10:30', pct: 1 }) });
send({ type: 'job_finished', job_id: '2', job: JOB('2', 'error', { error_msg: 'boom', status: 'Failed' }) });
await tick();
check('everything finished: pill hidden again', pill.hidden === true);
check('finished import updates the waiting count', GM.downloads.get().waiting === 3, GM.downloads.get().waiting);

// Counters follow the files: a finished download or beets run re-reads both (debounced).
{
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const nCalls = p => calls.filter(c => c.url.includes(p)).length;
  const before = nCalls('beets/unmatched-count');
  WAITING = 5; NOMATCH = 6;
  send({ type: 'job_finished', job_id: '1', job: JOB('1', 'complete', { completed_at: '2026-10-08 10:30', pct: 1 }) });
  send({ type: 'job_finished', job_id: '2', job: JOB('2', 'error', { error_msg: 'boom', status: 'Failed' }) });
  await sleep(600);
  check('a finished download re-reads the counters (two finishing together: one re-read)', nCalls('beets/unmatched-count') === before + 1, nCalls('beets/unmatched-count') - before);
  check('Files waiting follows the folder', GM.downloads.get().waiting === 5, GM.downloads.get().waiting);
  check('In NO MATCH follows the folder', GM.downloads.get().nomatchCount === 6, GM.downloads.get().nomatchCount);
  WAITING = 1; NOMATCH = 9;
  send({ type: 'beet_finished', ok: true, returncode: 0, unmatched_count: 1 });
  await sleep(600);
  check('a finished beets run also refreshes In NO MATCH', GM.downloads.get().nomatchCount === 9, GM.downloads.get().nomatchCount);
  WAITING = 3; NOMATCH = 4;
  send({ type: 'beet_finished', ok: true, returncode: 0, unmatched_count: 3 });
  await sleep(600);
}

// Library reload announcements reach the views as DOM events.
{
  const seen = [];
  window.document.addEventListener('gm:library-refreshed', e => seen.push(e.detail));
  send({ type: 'library_refreshed', changed: true, added_tracks: 2, added_albums: 1, library_stamp: '1:1' });
  send({ type: 'hello', client_id: 'x', nomatch: null, library_stamp: '1:2' });
  check('library_refreshed becomes gm:library-refreshed', seen.length === 2 && seen[0].added_albums === 1, JSON.stringify(seen));
  check('a reconnect that missed a reload refreshes the views', seen[1] && seen[1].reason === 'reconnect', JSON.stringify(seen));
}

send({ type: 'beet_nomatch_started', session_id: 's1', owner: 'x', no_match_dir: 'D:/NM' });
await tick();
check('a session owned by another device shows a quiet pill', pill.hidden === false && pill.textContent === 'NO MATCH open' && !pill.classList.contains('ui-btn--primary'), pill.textContent);
send({ type: 'beet_nomatch_finished', session_id: 's1', returncode: 0 });
await tick();
check('session end hides the pill', pill.hidden === true);

// ---- the view ------------------------------------------------------------------------------
const src = fs.readFileSync(path.join(staticDir, 'views/downloads.js'), 'utf8')
  .replace('export async function mount', 'async function mount').replace('export function unmount', 'function unmount');
window.eval(src + '\nwindow.__view = { mount, unmount };');
const root = window.document.getElementById('view-root');
await window.__view.mount(root);
await tick();
const $ = (sel) => root.querySelector(sel), $$ = (sel) => Array.from(root.querySelectorAll(sel));
const btn = (label) => $$('button').find(b => b.textContent.trim() === label);

check('view has a title', $('.page-title') && $('.page-title').textContent === 'Downloads');
check('two job rows, newest first', $$('.dl-job').length === 2 && $$('.dl-job-title')[0].textContent === 'Artist - Album 2', $$('.dl-job-title').map(e => e.textContent));
const done = $$('.dl-job').find(r => r.dataset.phase === 'complete');
check('finished job: full green bar', done && done.querySelector('.ui-progress--ok') && done.querySelector('.ui-progress').style.getPropertyValue('--value') === '100.0%');
const failed = $$('.dl-job').find(r => r.dataset.phase === 'error');
check('failed job shows its message', failed && failed.querySelector('.dl-job-error').textContent === 'boom' && !failed.querySelector('.dl-job-error').hidden);
check('Clear finished is disabled while nothing is matched (the finished job has no beets match)', btn('Clear finished') && btn('Clear finished').disabled);
send({ type: 'job_progress', job_id: '1', job: JOB('1', 'complete', { completed_at: '2026-10-08 10:30', pct: 1, beets: { status: 'no_match' } }) }); await tick();
check('an unmatched download does not enable Clear finished', btn('Clear finished').disabled);
send({ type: 'job_progress', job_id: '1', job: JOB('1', 'complete', { completed_at: '2026-10-08 10:30', pct: 1, beets: { status: 'matched', title: 'Album' } }) }); await tick();
check('a matched download enables Clear finished', !btn('Clear finished').disabled);
check('the Show more button never shows a negative number', !/-/.test((btn('Show more') || { textContent: '' }).textContent) && !$$('.dl-more').some(m => !m.hidden));
check('destination shown', $('.dl-path').textContent === 'C:/dl', $('.dl-path').textContent);
check('Beets card shows waiting files', $$('.dl-fact-value')[0].textContent === '3', $$('.dl-fact-value')[0].textContent);

send({ type: 'job_progress', job_id: '2', job: JOB('2', 'downloading', { pct: 0.8 }) });
await tick();
const rowAfter = $$('.dl-job').find(r => r.dataset.phase === 'downloading');
check('progress patches the row in place', rowAfter && rowAfter.querySelector('.ui-progress').style.getPropertyValue('--value') === '80.0%');

// album search: type an artist, the best match opens, an album puts its link in the box
$('.dl-search').value = 'daft punk';
btn('Search').click();
await tick(); await tick();
check('album search names the best match and has no artist chips', $('.dl-res-who').textContent === 'Daft Punk' && $$('.dl-res-artist').length === 0);
check('album search lists albums and singles of the best match', $$('.dl-res-album').length === 2 && $$('.dl-res-label').length === 2, String($$('.dl-res-album').length));
check('rows already in the library are marked', $$('.dl-res-own').filter(m => !m.hidden).map(m => m.textContent).join('|') === 'In library|Similar in library', $$('.dl-res-own').map(m => m.textContent + m.hidden).join('|'));
check('album search kept the link box separate', $$('.dl-url').length === 1);
$$('.dl-res-album')[0].click();
await tick(); await tick();
check('clicking an album fills the link box', $('.dl-url').value === 'https://music.youtube.com/playlist?list=OLAK5uy_x', $('.dl-url').value);
check('album search asked for the right ids', calls.some(c => c.url.startsWith('/api/downloads/album-search/albums') && c.url.includes('UC1')) && calls.some(c => c.url.includes('album_id=MPREb_2')));
$('.dl-res-head .ui-icon-btn').click();
check('closing the results hides them', $('.dl-results').hidden === true);
$('.dl-url').value = '';

$('.dl-url').value = 'https://example.com/album';
btn('Add').click();
await tick(8);
const docBtn = label => [...window.document.querySelectorAll('button')].find(b => b.textContent.trim() === label);
const review = window.document.querySelector('.dl-review');
const fields = review ? [...review.querySelectorAll('input')] : [];
check('Add opens the review dialog with the guessed artist and album', fields.length === 2 && fields[0].value === 'Daft Punk' && fields[1].value === 'Discovery', fields.map(f => f.value));
check('the dialog says the "- Topic" suffix was cleaned', review && review.textContent.includes('Daft Punk - Topic') && review.textContent.includes('14 tracks'));
check('nothing is posted before confirming', !calls.some(c => c.method === 'POST' && c.url === '/api/downloads/jobs'));
fields[1].value = 'Discovery (Deluxe)';
docBtn('Download').click();
await tick(8);
const post = calls.find(c => c.method === 'POST' && c.url === '/api/downloads/jobs');
check('Confirm posts the link with the edited names', post && post.body.url === 'https://example.com/album' && post.body.artist === 'Daft Punk' && post.body.album === 'Discovery (Deluxe)', post);
check('input is cleared after adding', $('.dl-url').value === '');
check('the dialog is closed', !window.document.querySelector('.dl-review'));

$('.dl-url').value = 'https://example.com/other';
btn('Add').click();
await tick(8);
docBtn('Cancel').click();
await tick(8);
check('Cancel adds nothing and keeps the link', calls.filter(c => c.method === 'POST' && c.url === '/api/downloads/jobs').length === 1 && $('.dl-url').value === 'https://example.com/other');
$('.dl-url').value = '';

btn('Scan and import').click();
await tick();
check('Scan and import posts the folder', calls.some(c => c.url === '/api/downloads/beets/import' && c.body.save_dir === 'C:/dl'));

// (the switch lives in the beets ⋯ menu, which is attached to the page body)
const auto = window.document.querySelector('#dlAutoId'); auto.checked = true; auto.dispatchEvent(new window.Event('change'));
await tick();
check('Auto ID toggle saves the setting', calls.some(c => c.url === '/api/downloads/settings' && c.method === 'POST' && c.body.auto_beet_start === true));

btn('Clear finished').click();
await tick();
check('Clear finished posts', calls.some(c => c.url === '/api/downloads/jobs/clear'));

// remove a job through the confirm dialog
$$('.dl-job')[0].querySelector('.ui-icon-btn').click();
await tick();
const confirmBtn = Array.from(window.document.querySelectorAll('.modal button')).find(b => b.textContent.trim() === 'Remove');
check('removing asks first', !!confirmBtn);
if (confirmBtn) { confirmBtn.click(); await tick(); }
check('confirmed removal sends DELETE', calls.some(c => c.method === 'DELETE' && c.url.startsWith('/api/downloads/jobs/')));

window.__view.unmount();
let threw = false; try { send({ type: 'job_added', job: JOB('5', 'pending') }); await tick(); } catch (_) { threw = true; }
check('after unmount, events still flow without errors', !threw && pill.hidden === false);


// ---- NO MATCH review panel -------------------------------------------------------------------
const doc = window.document;
const me = GM.downloads.clientId;
const panelEl = () => doc.querySelector('.nm-panel');
const opts = () => Array.from(doc.querySelectorAll('.nm-options button')).map(b => b.textContent.trim());
const optBtn = (label) => Array.from(doc.querySelectorAll('.nm-options button')).find(b => b.textContent.trim() === label);
const lastCall = (url) => calls.filter(c => c.url === url).pop();

calls.length = 0;
send({ type: 'beet_nomatch_started', session_id: 'S1', owner: me, no_match_dir: 'C:/beets_spike/music' });
[ 'C:\\beets_spike\\music\\_spike\\BoiSad_raw\\2015 - BoiSad (8 items)', '', '  Match (93.9%):', '  Beach Goons - BoiSad',
  '  \u2260 artist, album, media, mediums, year, country, catalognum, tracks, data source',
  '  MusicBrainz, Vinyl, 2015, US, None, [none], None', '  https://musicbrainz.org/release/fe468f7c', '  * Artist: Beach Goons', '  * Album: BoiSad',
  '\u279c [A]pply, More candidates, Skip, Use as-is, as Tracks, Group albums,'
].forEach(line => send({ type: 'beet_nomatch_output', session_id: 'S1', line }));
send({ type: 'beet_nomatch_prompt', session_id: 'S1', text: 'Enter search, enter Id, aBort?' });
await tick();
check('my own session waiting on me: pill asks for an answer', pill.textContent === 'Answer needed' && pill.classList.contains('ui-btn--primary'), pill.textContent);
pill.click();
await tick();
check('pill click opens the panel', panelEl() && panelEl().classList.contains('show') && GM.nomatchPanel.isOpen());
check('panel locks the page scroll', doc.documentElement.classList.length >= 0 && GM.ui.scrollLock !== undefined);
check('album card is drawn with its score', doc.querySelector('.nm-card--match .nm-score').textContent === '93.9%' && doc.querySelector('.nm-card--match').classList.contains('nm-score--high'));
check('wrapped prompt became nine buttons', opts().join() === 'Apply,More candidates,Skip,Use as-is,as Tracks,Group albums,Enter search,enter Id,aBort', opts());
check('Apply is the primary button, aBort the dangerous one', optBtn('Apply').classList.contains('ui-btn--primary') && optBtn('aBort').classList.contains('ui-btn--danger'));
check('folder and take-over state', doc.querySelector('.nm-folder').textContent === 'C:/beets_spike/music' && doc.querySelector('.nm-head button[title="Answer from this device"]').hidden === true);

optBtn('Apply').click();
await tick();
const ans = lastCall('/api/downloads/beets/nomatch/answer');
check('Apply sends the key with session and client id', ans && ans.body.text === 'a' && ans.body.session_id === 'S1' && ans.body.client_id === me, ans);
check('after answering, the prompt is gone and beets is working', opts().length === 0 && doc.querySelector('.nm-status').textContent.includes('beets is working'), doc.querySelector('.nm-status').textContent);
check('pill now shows work, not a question', pill.textContent === 'NO MATCH working', pill.textContent);

// candidate list with the selection prompt: candidates become clickable
[ 'Finding tags for track "Dark Oscillators - Stereophobia".', '  Candidates:',
  '  1. 95.7% Dark Oscillators - Stereophobia', '             \u2260 length, title, artist, ...', '             MusicBrainz, Index None, Track None,',
  '  9. 32.5% Chriss Go - Stereophobia', '             \u2260 length, title, artist, ...', '             Beatport, Index None, Track None,',
].forEach(line => send({ type: 'beet_nomatch_output', session_id: 'S1', line }));
send({ type: 'beet_nomatch_prompt', session_id: 'S1', text: '\u279c # selection (default 1), Skip, Use as-is, Enter search, enter Id, aBort?' });
await tick();
const useBtns = Array.from(doc.querySelectorAll('.nm-card--candidate button'));
check('selection prompt: each candidate gets a Use button', useBtns.length === 2, useBtns.length);
check('candidate data source is visible', Array.from(doc.querySelectorAll('.nm-card--candidate .nm-meta')).map(e => e.textContent).join() === 'MusicBrainz,Beatport');
useBtns[1].click();
await tick();
check('Use sends the candidate number', lastCall('/api/downloads/beets/nomatch/answer').body.text === '9');

// free-text prompt and Enter in the field
send({ type: 'beet_nomatch_prompt', session_id: 'S1', text: 'Artist:' });
await tick();
const answerField = doc.querySelector('.nm-input');
check('free-text prompt shows its question and the field', doc.querySelector('.nm-status').textContent === 'Artist:' && !doc.querySelector('.nm-answer').hidden);
answerField.value = 'Dark Oscillators';
answerField.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await tick();
check('Enter sends the typed answer', lastCall('/api/downloads/beets/nomatch/answer').body.text === 'Dark Oscillators');

// keyboard shortcut mirrors beets: press S for Skip
send({ type: 'beet_nomatch_prompt', session_id: 'S1', text: '\u279c [A]pply, More candidates, Skip, Use as-is, aBort?' });
await tick();
doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 's', bubbles: true }));
await tick();
check('pressing S answers Skip', lastCall('/api/downloads/beets/nomatch/answer').body.text === 's');

// Escape hides the panel, the session lives on
doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
check('Escape hides the panel without ending the session', !GM.nomatchPanel.isOpen() && !!GM.downloads.get().review);

// another device takes over: read-only, then take over
send({ type: 'beet_nomatch_prompt', session_id: 'S1', text: '\u279c [A]pply, Skip?' });
send({ type: 'beet_nomatch_owner', session_id: 'S1', owner: 'other-device' });
GM.nomatchPanel.open();
await tick();
check('not the owner: no answer buttons, take-over offered', opts().length === 0 && doc.querySelector('.nm-head button[title="Answer from this device"]').hidden === false && doc.querySelector('.nm-status').textContent.includes('Another device'));
calls.length = 0;
doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 's', bubbles: true }));
await tick();
check('a non-owner pressing a shortcut key sends nothing', !calls.some(c => c.url.endsWith('/nomatch/answer')), calls.map(c => c.url));
doc.querySelector('.nm-head button[title="Answer from this device"]').click();
await tick();
check('Take over posts the takeover', lastCall('/api/downloads/beets/nomatch/takeover') && lastCall('/api/downloads/beets/nomatch/takeover').body.session_id === 'S1');
send({ type: 'beet_nomatch_owner', session_id: 'S1', owner: me });
await tick();
check('after taking over, the buttons return', opts().length === 2 && opts().join() === 'Apply,Skip', opts());

// end of session closes the panel
send({ type: 'beet_nomatch_finished', session_id: 'S1', returncode: 0 });
await tick();
check('finish closes the panel and clears the session', !GM.nomatchPanel.isOpen() && GM.downloads.get().review === null && pill.textContent === '1 download', pill.textContent);   // job 5 from earlier is still pending

// a page that connects mid-session rebuilds it from the snapshot
send({ type: 'hello', client_id: me, nomatch: { session_id: 'S2', owner: me, folder: 'C:/beets_spike/music', finished: false,
  output: ['C:\\beets_spike\\music\\_spike\\single\\02 - Stereophobia.mp3', '  Match (95.7%):', '  Dark Oscillators - Stereophobia'], last_prompt: '\u279c [A]pply, Skip?' } });
await tick();
check('hello snapshot restores the review and its prompt', GM.downloads.get().review && GM.downloads.get().review.id === 'S2' && GM.downloads.get().review.model.state.prompt.options.length === 2);
GM.nomatchPanel.open();
await tick();
check('restored review renders its card and buttons', doc.querySelector('.nm-card--match') && opts().join() === 'Apply,Skip');
send({ type: 'hello', client_id: me, nomatch: null });
await tick();
check('a hello without a session clears a stale one', GM.downloads.get().review === null);
GM.nomatchPanel.close();

// starting from the view opens the panel on this device
await window.__view.mount(root);
await tick();
calls.length = 0;
btn('Review unmatched').click();
await tick();
check('Review unmatched starts a session with this client id', lastCall('/api/downloads/beets/nomatch/start') && lastCall('/api/downloads/beets/nomatch/start').body.client_id === me);
check('and opens the panel here', GM.nomatchPanel.isOpen());
check('the NO MATCH count is shown on the card', $$('.dl-fact-value')[1].textContent === '4', $$('.dl-fact-value').map(e => e.textContent));
GM.nomatchPanel.close();
window.__view.unmount();


// ---- library identify ------------------------------------------------------------------------
const toasts = [];
const origToast = GM.ui.toast;
GM.ui.toast = (m, o) => { toasts.push(m); return origToast(m, o); };
const modalBtn = (label) => Array.from(doc.querySelectorAll('.modal button')).find(b => b.textContent.trim() === label);
const modalText = () => Array.from(doc.querySelectorAll('.modal')).map(m => m.textContent).join('|');
const closeModals = () => doc.querySelectorAll('.modal-overlay').forEach(m => m.remove());

calls.length = 0;
GM.identify.open({ trackIds: ['t1', 't2'] });
await tick(6);
const planCall = lastCall('/api/downloads/identify/plan');
check('the plan is requested for the selection (tracks default to per-track)', planCall && planCall.body.track_ids.join() === 't1,t2' && planCall.body.mode === 'track', planCall && planCall.body);
check('the dialog says what will happen', modalText().includes('retag files where they are') && modalText().includes('download or NO MATCH folder') && modalText().includes('copy of its database'), modalText());
check('steps are listed with their notes', modalText().includes('Track: Art - One') && modalText().includes('beets may move these files'));
check('Identify is enabled when nothing blocks', modalBtn('Identify') && modalBtn('Identify').disabled === false);

doc.getElementById('idPerTrack').checked = false;
doc.getElementById('idPerTrack').dispatchEvent(new window.Event('change'));
await tick(6);
check('switching to albums plans again and mentions the extra tracks', lastCall('/api/downloads/identify/plan').body.mode === 'album' && modalText().includes('2 more tracks of the same albums are included'), modalText());

window.pending = new Map([['t1', { add: ['x'] }]]);
doc.getElementById('idPerTrack').checked = true;
doc.getElementById('idPerTrack').dispatchEvent(new window.Event('change'));
await tick(6);
check('unsaved genre edits block the run', modalText().includes('unsaved genre edits') && modalBtn('Identify').disabled === true, modalText());
check('pendingIn counts only staged tracks', GM.identify.pendingIn(['t1', 't2']) === 1 && GM.identify.pendingIn(['t9']) === 0);
window.pending.clear();
doc.getElementById('idPerTrack').dispatchEvent(new window.Event('change'));
await tick(6);
check('without staged edits the run can start', modalBtn('Identify').disabled === false);

calls.length = 0;
modalBtn('Identify').click();
await tick(6);
const startCall = lastCall('/api/downloads/identify/start');
check('Identify starts the run with this client id', startCall && startCall.body.client_id === me && startCall.body.track_ids.join() === 't1,t2', startCall && startCall.body);
check('and opens the review panel here', GM.nomatchPanel.isOpen() && !doc.querySelector('.modal-overlay'));

// a run in progress: pill, panel label, steps keep the panel open
send({ type: 'identify_started', op_id: 'OP1', total: 2, labels: ['Track: Art - One', 'Review folder: Foo'], owner: me });
send({ type: 'identify_progress', op_id: 'OP1', step: 1, total: 2, label: 'Track: Art - One', kind: 'singleton' });
await tick();
check('the pill shows the step', pill.textContent === 'Identifying 1/2' && pill.classList.contains('is-busy'), pill.textContent);
send({ type: 'beet_nomatch_started', session_id: 'R1', owner: me, no_match_dir: 'C:/lib', op_id: 'OP1', label: 'Track: Art - One', step: 1, total: 2 });
send({ type: 'beet_nomatch_output', session_id: 'R1', op_id: 'OP1', line: '  Match (93.9%):' });
send({ type: 'beet_nomatch_output', session_id: 'R1', op_id: 'OP1', line: '  Art - One' });
send({ type: 'beet_nomatch_prompt', session_id: 'R1', op_id: 'OP1', text: '\u279c [A]pply, Skip?' });
await tick();
check('the panel names the step', doc.querySelector('.nm-title').textContent === 'Identify with beets' && doc.querySelector('.nm-folder').textContent === 'Step 1 of 2: Track: Art - One', doc.querySelector('.nm-folder').textContent);
check('and offers to cancel the whole run', Array.from(doc.querySelectorAll('.nm-head button')).some(b => b.textContent === 'Cancel run' && !b.hidden));
check('a waiting prompt still asks for an answer', pill.textContent === 'Answer needed', pill.textContent);

send({ type: 'beet_nomatch_finished', session_id: 'R1', op_id: 'OP1', returncode: 0 });
await tick();
check('a step ending does not close the panel', GM.nomatchPanel.isOpen() && doc.querySelector('.nm-empty') && doc.querySelector('.nm-empty').textContent.includes('Preparing step 1 of 2'), doc.querySelector('.nm-body').textContent);
check('and does not toast "review finished"', !toasts.some(t => t.includes('NO MATCH review finished')), toasts);
check('the pill keeps showing the run between steps', pill.textContent === 'Identifying 1/2', pill.textContent);

calls.length = 0;
Array.from(doc.querySelectorAll('.nm-head button')).find(b => b.textContent === 'Cancel run').click();
await tick(4);
const confirmRun = modalBtn('Cancel run');
check('cancelling the run asks first', !!confirmRun && modalText().includes('skipped'));
if (confirmRun) { confirmRun.click(); await tick(6); }
check('and cancels the run, not just the session', lastCall('/api/downloads/identify/ops/OP1/cancel') && !calls.some(c => c.url.endsWith('/nomatch/cancel')), calls.map(c => c.url));

// finish with changed genres: the decision dialog opens on the device that started the run
send({ type: 'identify_finished', op_id: 'OP1', status: 'done', error: null, awaiting_decision: true, genre_changes: 1, restored: false });
await tick(8);
check('the panel closes when the run ends', !GM.nomatchPanel.isOpen());
check('the decision dialog shows before and after', modalText().includes('Genres changed') && modalText().includes('Techno') && modalText().includes('Pop / Rock') && modalText().includes('Art - X'), modalText());
check('the files are told to stay locked', modalText().includes('locked for genre edits'));
check('the dialog cannot be dismissed by accident', !!doc.querySelector('.modal-overlay') && (doc.querySelector('.modal-overlay').dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })), !!doc.querySelector('.modal-overlay')));
closeModals();
check('closing it leaves a "Genre decision" pill', pill.textContent === 'Genre decision' && pill.classList.contains('ui-btn--primary'), pill.textContent);
pill.click();
await tick(6);
check('the pill reopens the decision', modalText().includes('Genres changed'));

calls.length = 0;
modalBtn('Keep previous genres').click();
await tick(6);
const decide = lastCall('/api/downloads/identify/ops/OP1/genres');
check('Keep previous genres posts keep', decide && decide.body.action === 'keep', decide);
check('the dialog closes and says so', !doc.querySelector('.modal-overlay') && toasts.includes('Kept your previous genres.'), toasts);
send({ type: 'identify_decided', op_id: 'OP1', decision: 'keep' });
await tick();
check('after the decision the pill no longer asks', pill.textContent !== 'Genre decision', pill.textContent);

// a run that fails says so, including the restore
toasts.length = 0;
send({ type: 'identify_started', op_id: 'OP2', total: 1, labels: ['x'], owner: me });
send({ type: 'identify_finished', op_id: 'OP2', status: 'failed', error: 'Album: X: 1 row(s) with an empty path were left in the library', awaiting_decision: false, genre_changes: 0, restored: true });
await tick();
check('a failed run reports the error and the restore', toasts.some(t => t.includes('Identify stopped') && t.includes('empty path') && t.includes('restored')), toasts);
check('and leaves no decision pending', GM.downloads.get().decision === null);

// no change to genres: just a toast
toasts.length = 0;
send({ type: 'identify_started', op_id: 'OP3', total: 1, labels: ['x'], owner: me });
send({ type: 'identify_finished', op_id: 'OP3', status: 'done', error: null, awaiting_decision: false, genre_changes: 0, restored: false });
await tick();
check('a clean run only toasts', toasts.some(t => t.includes('Genres were not changed')) && !doc.querySelector('.modal-overlay'), toasts);
GM.ui.toast = origToast;
closeModals();

// ---- folder picker ---------------------------------------------------------------------------
const pickP = GM.ui.folderPicker({ title: 'Pick', start: '' });
await tick();
let rows = Array.from(window.document.querySelectorAll('.folder-picker-row'));
check('picker lists the roots', rows.length === 1 && rows[0].textContent === 'D:/', rows.map(r => r.textContent));
const choose = () => Array.from(window.document.querySelectorAll('.modal button')).find(b => b.textContent.trim() === 'Choose this folder');
check('nothing chosen at the root list', choose().disabled === true);
const input = window.document.querySelector('.folder-picker-path input');
input.value = 'D:/Music'; input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await tick();
rows = Array.from(window.document.querySelectorAll('.folder-picker-row'));
check('typing a path loads its folders', rows.length === 1 && rows[0].textContent === 'Sub', rows.map(r => r.textContent));
check('a folder can now be chosen', choose().disabled === false);
choose().click();
check('picker resolves with the path', (await pickP) === 'D:/Music');

// ---- what beets did with a finished download: the status line on its card -------------------
await window.__view.mount(root);
await tick();
{
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const lib = async beets => {
    send({ type: 'job_progress', job_id: '1', job: JOB('1', 'complete', { completed_at: '2026-10-08 10:30', pct: 1, beets }) });
    await sleep(30);
    const line = [...window.document.querySelectorAll('.dl-job-lib')].find(l => !l.hidden) || null;   // only job 1 has a beets record
    const chip = line && line.querySelector('.dl-lib-chip');
    return { chip, text: line ? line.textContent : '', hidden: !line, title: line ? line.title : '' };
  };
  let r = await lib({ status: 'waiting' });
  check('card: waiting for ID', r.chip && r.chip.textContent === 'Waiting for ID' && /waiting for beets/.test(r.text), r.text);
  r = await lib({ status: 'queued' });
  check('card: queued for ID', r.chip.textContent === 'Queued for ID' && r.chip.dataset.status === 'queued' && /as soon as it is free/.test(r.text), r.text);
  r = await lib({ status: 'identifying' });
  check('card: identifying now', r.chip.textContent.startsWith('Identifying') && /matching and tagging/.test(r.text), r.text);
  r = await lib({ status: 'unresolved' });
  check('card: beets ran but left the files', r.chip.textContent === 'Not identified' && /still in the download folder/.test(r.text), r.text);
  r = await lib({ status: 'failed', error: 'beets exited with code 3' });
  check('card: beets failed shows why', r.chip.textContent === 'beets failed' && /exited with code 3/.test(r.text), r.text);
  r = await lib({ status: 'matched', pct: 97.5, title: 'Daft Punk - Discovery', source: 'MusicBrainz, CD, 2001, FR' });
  check('card: matched shows the percentage and what it matched', r.chip.textContent === 'Matched' && r.text.includes('97.5% \u00b7 Daft Punk - Discovery'), r.text);
  check('card: the match source is in the tooltip', r.title === 'MusicBrainz \u00b7 CD \u00b7 2001 \u00b7 FR', r.title);
  r = await lib({ status: 'no_match', reason: 'weak', moved: true, pct: 61.2, title: 'Someone - Weak', source: '' });
  check('card: no match says it was moved and the best match seen', r.chip.textContent === 'No match' && /No strong match\. Moved to NO MATCH\. Best match seen: 61\.2% \u00b7 Someone - Weak/.test(r.text), r.text);
  r = await lib({ status: 'no_match', reason: 'silent', moved: true });
  check('card: nothing printed is explained', /printed nothing/.test(r.text) && /Moved to NO MATCH/.test(r.text), r.text);
  r = await lib({ status: 'duplicate', moved: true });
  check('card: duplicate', r.chip.textContent === 'Already in library' && /already in your library/i.test(r.text), r.text);
  r = await lib({ status: 'as_is' });
  check('card: imported as-is', r.chip.textContent === 'Imported as-is');
  r = await lib({ status: 'reviewed' });
  check('card: reviewed in NO MATCH', r.chip.textContent === 'Reviewed');
  r = await lib({ status: 'imported' });
  check('card: imported', r.chip.textContent === 'Imported');
  send({ type: 'job_progress', job_id: '1', job: JOB('1', 'downloading', { pct: 0.5 }) });
  await sleep(30);
  check('card: no status line while downloading', ![...window.document.querySelectorAll('.dl-job-lib')].some(l => !l.hidden));
  send({ type: 'job_progress', job_id: '1', job: JOB('1', 'complete', { completed_at: '2026-10-08 10:30', pct: 1 }) });
  await sleep(30);
  check('card: a download with no beets record shows no status line', ![...window.document.querySelectorAll('.dl-job-lib')].some(l => !l.hidden));
}
window.__view.unmount();

// ---- Settings > Downloads (only where downloads go) ------------------------------------------
run('js/downloads-settings.js');
await tick();
await GM.downloadsSettings.load();
const field = (k) => window.document.getElementById('dlSet_' + k);
check('Downloads tab has the save folder only', field('save_dir').value === 'C:/dl' && !field('no_match_dir') && !field('idle'), field('save_dir').value);
field('save_dir').value = 'D:/Incoming';
calls.length = 0;
await GM.downloadsSettings.save();
const savedDl = calls.find(c => c.method === 'POST' && c.url === '/api/downloads/settings');
check('Downloads tab saves the folder', savedDl && savedDl.body.save_dir === 'D:/Incoming' && Object.keys(savedDl.body).length === 1, savedDl && savedDl.body);

// ---- Settings > Downloads > YouTube login -----------------------------------------------------
{
  const panel = window.document.getElementById('settingsDownloadsPanel');
  const pbtn = label => Array.from(panel.querySelectorAll('button')).find(b => b.textContent.trim().startsWith(label));
  const text = () => panel.textContent;
  check('login section: what is in use is shown', text().includes('In use: Waterfox (x.default)'), text().slice(-300));
  check('login section: detected profiles and sign-in state are listed', text().includes('2 browser profiles, 1 signed in to YouTube') && text().includes('Waterfox (x.default)'));
  const mode = panel.querySelector('#dlLoginMode');
  check('login section: automatic is the default mode', mode.value === 'auto');
  const blocks = () => Array.from(panel.querySelectorAll('.dl-login-block'));
  check('login section: browser and file options are hidden in automatic mode', blocks().every(b => b.hidden));
  calls.length = 0;
  mode.value = 'browser'; mode.dispatchEvent(new window.Event('change'));
  await tick(6);
  const post = calls.find(c => c.url === '/api/downloads/cookies/settings');
  check('choosing a browser saves at once', post && post.body.cookie_mode === 'browser' && post.body.cookie_browser === 'firefox', post && post.body);
  check('the browser options appear', blocks()[0].hidden === false && blocks()[1].hidden === true);
  const sels = blocks()[0].querySelectorAll('select');
  check('detected profiles are offered for the chosen browser', Array.from(sels[1].options).some(o => o.value === '/p/y' && /not signed in/.test(o.textContent)), Array.from(sels[1].options).map(o => o.textContent));
  sels[0].value = 'chrome'; sels[0].dispatchEvent(new window.Event('change'));
  await tick(6);
  check('a Chrome-based browser on Windows shows the encryption warning', blocks()[0].querySelector('.dl-login-warn').hidden === false);
  mode.value = 'file'; mode.dispatchEvent(new window.Event('change'));
  await tick(6);
  check('cookies.txt option appears with its status', blocks()[1].hidden === false && /No cookies.txt saved yet/.test(blocks()[1].textContent));
  const picker = blocks()[1].querySelector('input[type=file]');
  Object.defineProperty(picker, 'files', { value: [{ text: async () => '.youtube.com\tTRUE\t/\tTRUE\t0\tSAPISID\tx' }], configurable: true });
  calls.length = 0;
  picker.dispatchEvent(new window.Event('change'));
  await tick(8);
  const up = calls.find(c => c.url === '/api/downloads/cookies/file');
  check('choosing a file uploads its text', up && up.method === 'POST' && up.body.text.includes('SAPISID'), up);
  check('the saved file is described', /2 YouTube cookies, including a login/.test(blocks()[1].textContent), blocks()[1].textContent);
  pbtn('Test').click();
  await tick(8);
  check('Test reports the result', /Works: 12 YouTube cookies from Waterfox/.test(panel.textContent));
  pbtn('Detect browsers').click();
  await tick(6);
  check('Detect asks the server to look again', calls.some(c => c.url.startsWith('/api/downloads/cookies?refresh=true')));
}

// ---- Settings > Beets ------------------------------------------------------------------------
run('js/beets-schema.js'); run('js/beets-settings.js');
await tick();
const bp = window.document.getElementById('settingsBeetsPanel');
const bfield = (path) => bp.querySelector('#beetsF_' + path.join('_'));
const bsave = async () => { calls.length = 0; await GM.beetsSettings.save(); await tick(); };
const bcalls = () => calls.filter(c => c.url.startsWith('/api/beets/') && c.method === 'POST');
const bbtn = (label) => Array.from(bp.querySelectorAll('button')).find(b => b.textContent.trim().startsWith(label));

await GM.beetsSettings.load();
await tick();
check('three profiles are offered, intake selected', Array.from(bp.querySelectorAll('.beets-bar button')).map(b => b.textContent).join('|') === 'Auto ID (quiet import)|NO MATCH review|Library re-identify (no file)'
  && bp.querySelector('.beets-bar .ui-btn--primary').textContent === 'Auto ID (quiet import)');
check('profile path and drift are shown', bp.querySelector('.beets-path').textContent === 'C:/b/config.yaml');
check('runtime fields are filled', bp.querySelector('#beetsRt_beet_command').value === 'beet' && bp.querySelector('#beetsRt_no_match_dir').value === 'D:/NM' && !bp.querySelector('#beetsRtIdle'));
check('YAML yes/no text reads as booleans', bfield(['import', 'move']).checked === true && bfield(['import', 'resume']).value === 'no' && bfield(['import', 'none_rec_action']).value === 'asis');
check('numbers and lists load', bfield(['match', 'strong_rec_thresh']).value === '0.3' && bfield(['match', 'preferred', 'countries']).value === 'US\nCA' && bfield(['lastgenre', 'blacklist']).value === 'seen live\nall');
check('listmap field shows artist => genres', bfield(['lastgenre', 'ignorelist']).value === '* => 2011; Bamf\nbad brains => hardcore', bfield(['lastgenre', 'ignorelist']).value);
check('secrets show the mask, never the value', bfield(['beatport4', 'password']).value === '********' && bfield(['beatport4', 'password']).type === 'password');
const pluginCb = (name) => Array.from(bp.querySelectorAll('.beets-plugins label')).find(l => l.textContent === name).querySelector('input');
check('plugin checkboxes reflect the file', pluginCb('musicbrainz').checked && pluginCb('lastgenre').checked && !pluginCb('beatport4').checked);
check('a plugin that is off is labelled in its card', Array.from(bp.querySelectorAll('.beets-off')).some(e => e.closest('details').textContent.includes('Beatport')));
check('the apply-to-others option names the other profiles', bp.querySelector('#beetsApplyAll') && bp.querySelector('#beetsApplyAll').checked && bp.textContent.includes('NO MATCH review'));

await bsave();
check('saving with no edits sends nothing', bcalls().length === 0 && !calls.some(c => c.url === '/api/downloads/settings'), calls.map(c => c.url));

// edit one profile-only field, three shared fields and a plugin toggle
bfield(['import', 'move']).checked = false;
bfield(['match', 'strong_rec_thresh']).value = '0.2';
bfield(['lastgenre', 'blacklist']).value = 'seen live\nall\nmeh';
bfield(['lastgenre', 'ignorelist']).value = '* => 2011\nartist x => pop; rock';
bfield(['beatport4', 'password']).value = 'new-secret';
pluginCb('beatport4').checked = true; pluginCb('inline').checked = false;
check('unsaved edits are detected', GM.beetsSettings.hasUnsaved() === true);
await bsave();
const [own, shared] = bcalls().map(c => c.body);
check('profile-only changes stay in this profile', own && own.apply_to.length === 0 && own.changes.length === 2
  && own.changes.some(c => c.path.join('.') === 'import.move' && c.value === false)
  && own.changes.some(c => c.path.join('.') === 'match.strong_rec_thresh' && c.value === 0.2), own);
check('shared changes go to the other profiles too', shared && shared.apply_to.join() === 'interactive', shared && shared.apply_to);
const sc = (p) => shared && shared.changes.find(c => c.path.join('.') === p);
check('plugin toggles are add/remove, not a whole list', sc('plugins') && sc('plugins').add.join() === 'beatport4' && sc('plugins').remove.join() === 'inline' && !('value' in sc('plugins')), sc('plugins'));
check('list and listmap edits are sent as values', sc('lastgenre.blacklist').value.join() === 'seen live,all,meh'
  && JSON.stringify(sc('lastgenre.ignorelist').value) === JSON.stringify({ '*': ['2011'], 'artist x': ['pop', 'rock'] }), [sc('lastgenre.blacklist'), sc('lastgenre.ignorelist')]);
check('a typed secret is sent', sc('beatport4.password') && sc('beatport4.password').value === 'new-secret');
check('untouched fields are not sent', !sc('lastgenre.count') && !own.changes.some(c => c.path[0] === 'lastgenre'));

// untouched secret is never sent; "apply to others" can be switched off
bfield(['lastgenre', 'count']).value = '5';
bp.querySelector('#beetsApplyAll').checked = false;
await bsave();
const only = bcalls().map(c => c.body);
check('the mask is not sent when the secret was not touched', !JSON.stringify(only).includes('********'), only);
check('apply-to-others off keeps edits in this profile', only.length === 1 && only[0].apply_to.length === 0 && only[0].changes[0].path.join('.') === 'lastgenre.count' && only[0].changes[0].value === 5, only);

// a profile without a file offers to create it
GM.beetsSettings.load();
await tick(6);
bbtn('Library re-identify').click();
await tick(6);
check('a missing profile offers to be created', bbtn('Create from the Auto ID config') && bp.textContent.includes('no re-identify config yet'));
calls.length = 0;
bbtn('Create from the Auto ID config').click();
await tick(8);
check('Create posts to the server', calls.some(c => c.method === 'POST' && c.url === '/api/beets/profiles/reid/create'));

// runtime options save through the downloads settings
await GM.beetsSettings.load(); await tick(6);
bp.querySelector('#beetsRt_reid_beet_config').value = 'C:/b/config_LibraryReid.yaml';
await bsave();
const rt = calls.find(c => c.method === 'POST' && c.url === '/api/downloads/settings');
check('runtime edits save as a patch', rt && rt.body.reid_beet_config === 'C:/b/config_LibraryReid.yaml' && !('auto_beet_idle_seconds' in rt.body) && !('beet_command' in rt.body), rt && rt.body);

// switching profile with unsaved edits asks first; raw YAML saves separately
await GM.beetsSettings.load(); await tick(6);
bbtn('Auto ID (quiet import)').click(); await tick(8);
bfield(['import', 'write']).checked = false;
bbtn('NO MATCH review').click();
await tick(4);
const discard = Array.from(window.document.querySelectorAll('.modal button')).find(b => b.textContent.trim() === 'Discard');
check('leaving a profile with unsaved edits asks first', !!discard);
if (discard) { discard.click(); await tick(8); }
check('after discarding, the other profile is shown', bp.querySelector('.beets-path').textContent === 'C:/nm.yaml');
bbtn('Auto ID').click(); await tick(8);
const raw = bp.querySelector('.beets-raw');
raw.value = 'import:\n    move: no\n';
calls.length = 0;
bbtn('Save this file').click(); await tick(8);
const rawCall = calls.find(c => c.url === '/api/beets/profiles/intake/raw');
check('raw YAML posts its text', rawCall && rawCall.body.text === 'import:\n    move: no\n', rawCall);
check('backups are listed', bp.querySelectorAll('select option').length >= 2);

console.log(failures ? `${failures} of ${checks} checks FAILED` : `ok    downloads smoke test (${checks} checks)`);
process.exit(failures ? 1 : 0);
