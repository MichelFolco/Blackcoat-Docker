// Smoke test for the For you view (static/views/foryou.js) in a simulated browser (jsdom): shelves drawn from the page
// payload, pending shelves filled in one by one in order, empty and quiet shelves hidden, play / queue / station actions,
// and the Customize drawer (store, order, parameters, save). Needs `npm install` in this folder (jsdom); without it the test
// reports SKIPPED. Run through tools/check_all.py or: node tools/foryou_smoke.mjs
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
  console.log('SKIPPED  for you smoke test (jsdom is not installed: npm install in tools/)');
  process.exit(0);
}

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { runScripts: 'outside-only', pretendToBeVisual: true });
const { window } = dom;
const src = (p) => fs.readFileSync(path.resolve(here, '..', p), 'utf8');
window.eval('window.GM = window.GM || {}; window.CSS = window.CSS || { escape: (s) => String(s) };');
window.eval(src('static/js/shared/core.js'));
window.eval(src('static/js/shared/ui.js'));
window.eval(src('static/js/shared/controls.js'));

const lead = (id, extra = {}) => ({ id, track: 'Song ' + id, artist: 'Artist', album: 'Album', album_id: 'al' + id, ...extra });
const album = (n) => ({ key: 'a:Alb' + n, kind: 'album', title: 'Album ' + n, sub: 'Artist ' + n, reason: 'Favorite · last played 8 months ago', track_ids: ['a' + n + '1', 'a' + n + '2'], cover_track_id: 'a' + n + '1', lead: lead('a' + n + '1') });
const track = (n) => ({ key: 't:t' + n, kind: 'track', title: 'Track ' + n, sub: 'Artist', album: 'Alb', reason: 'Matches your listening profile', track_ids: ['t' + n], cover_track_id: 't' + n, lead: lead('t' + n) });
const base = (id, type, template, over = {}) => ({ id, type, name: id, title: id, description: 'About ' + id, category: 'x', template, rotation: 'D', status: 'ready', message: '', quiet: false, params: {}, items: [], ...over });

const page = {
  settings: { favorites: 'starred_rated_top', hide_empty: true },
  shelves: [
    base('cont', 'continue_listening', 'resume', { rotation: 'E', items: [
      { key: 'q:q1', kind: 'queue', title: 'Queue Song', sub: 'Artist', reason: 'Where you stopped · 3 more up next', track_ids: ['q1', 'q2'], cover_track_id: 'q1', lead: lead('q1') },
      { ...album(7), reason: 'You stopped at track 2 of 9' }] }),
    base('dj_stations', 'dj_stations', 'stations', { rotation: 'F', params: { size: 30 }, items: [{ key: 's:favorites', kind: 'station', title: 'Favorites', sub: 'x', reason: 'Blackcoat DJ', preset: 'favorites' }] }),
    base('dormant', 'dormant_favorites', 'albums', { rotation: 'S', items: [album(1), album(2)] }),
    base('art', 'sounds_like_artist', 'artists', { items: [{ key: 'r:beta', kind: 'artist', title: 'Beta', sub: '9 tracks', reason: 'Sounds like Alpha', track_ids: ['b1'], cover_track_id: 'b1', image_art: 'ar-77', lead: lead('b1', { album_artist_id: '77' }) }, { key: 'r:nopic', kind: 'artist', title: 'No picture', sub: '2 tracks', reason: 'x', track_ids: ['n1'], cover_track_id: 'n1', image_art: '', lead: lead('n1') }] }),
    base('empty_one', 'never_played', 'albums', { status: 'empty', message: 'Nothing here.' }),
    base('quiet_one', 'instant_mixes', 'mixes', { status: 'unavailable', quiet: true, message: 'AudioMuse is not reachable.' }),
    base('sound', 'your_sound', 'tracks', { status: 'pending' }),
    base('later', 'deep_cuts', 'tracks', { status: 'pending' }),
    base('mixedt', 'deep_cuts', 'tracks', { items: [track(8), { ...track(9), reason: 'Another reason' }] }),
    base('apl', 'automatic_playlists', 'mixes', { rotation: 'C', category: 'Sonic', refresh: 'clustering', status: 'empty', message: 'No playlists yet. Use refresh.' }),
  ],
};
const built = { sound: base('sound', 'your_sound', 'tracks', { items: [track(1), track(2), track(3)] }), later: base('later', 'deep_cuts', 'tracks', { status: 'error', message: 'It broke.' }) };
const catalog = { types: [
  { id: 'dormant_favorites', name: 'Dormant favorites', description: 'd', category: 'Rediscovery', template: 'albums', rotation: 'S', available: true, reason: '', params: [{ key: 'months', label: 'Dormant for', kind: 'choice', default: 6, choices: [{ value: 3, label: '3 months' }, { value: 6, label: '6 months' }] }, { key: 'count', label: 'Items', kind: 'int', default: 8, min: 3, max: 20 }] },
  { id: 'loved_albums', name: 'Loved albums', description: 'd', category: 'Rediscovery', template: 'albums', rotation: 'D', available: true, reason: '', params: [{ key: 'sort', label: 'Order', kind: 'choice', default: 'random', choices: [{ value: 'random', label: 'Random' }, { value: 'least_played', label: 'Least played first' }] }, { key: 'count', label: 'Items', kind: 'int', default: 8, min: 3, max: 20 }] },
  { id: 'your_sound', name: 'Your sound', description: 'd', category: 'Sonic', template: 'tracks', rotation: 'D', available: false, reason: 'Needs AudioMuse.', params: [] },
], settings: [{ key: 'hide_empty', label: 'Hide shelves with nothing to show', kind: 'bool', default: true, choices: [], min: 0, max: 0 }] };
let layout = [{ id: 'dormant', type: 'dormant_favorites', enabled: true, title: '', params: { months: 6, count: 8 } }, { id: 'sound', type: 'your_sound', enabled: true, title: '', params: {} }];

const calls = [], played = [], queued = [], toasts = [], clusterCalls = [];
const cluster = { next: () => ({ state: 'idle' }) };
window.GM.api = {
  get: async (url) => {
    calls.push('GET ' + url);
    if (url.startsWith('/api/foryou/page')) return page;
    const m = url.match(/\/api\/foryou\/shelf\/([^?]+)/);
    if (url.startsWith('/api/foryou/clustering')) { clusterCalls.push(url); return cluster.next(url); }
    if (m) return built[m[1]];
    if (url === '/api/foryou/catalog') return catalog;
    if (url === '/api/foryou/layout') return { layout, settings: { favorites: 'starred_rated_top', hide_empty: true } };
    if (url.startsWith('/api/tracks/by-ids')) return [lead('t1')];
    throw new Error('unexpected ' + url);
  },
  post: async (url, body) => { calls.push('POST ' + url + ' ' + JSON.stringify(body)); if (url === '/api/foryou/station') return { track_ids: ['s1', 's2'], lead: lead('s1') }; return {}; },
  put: async (url, body) => { calls.push('PUT ' + url); layout = body.layout.map((r, i) => ({ ...r, id: r.id || 'new' + i })); return { layout, settings: body.settings }; },
};
window.GM.ui.toast = (m) => toasts.push(m);
window.GM.ui.confirm = async () => true;
const started = [];
window.GM.player = { play: (t, o) => played.push({ id: t.id, queue: o.queue, label: o.element.label }), startTrack: (t) => started.push(t.id), currentId: () => null, refresh() {} };
window.GM.queue = { tooMany: () => false, add: async (ids, o) => { queued.push({ ids, label: o.element.label }); } };
window.GM.detail = { open: (kind, o) => { window.__detail = { kind, ...o }; } };
window.GM.playlistPicker = { button: () => window.document.createElement('button') };

let code = src('static/views/foryou.js').replace(/^export function/gm, 'function');
const fast = code.replace('const RUN_POLL_MS = 3000, RUN_GRACE_MS = 20000;', 'const RUN_POLL_MS = 15, RUN_GRACE_MS = 150;');
if (fast === code) throw new Error('RUN_POLL_MS line not found');
code = fast;
window.eval(code + '\nwindow.__fy = { mount, unmount };');

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 8; i++) await tick(); };
const $ = (sel, root = window.document) => root.querySelector(sel);
const $$ = (sel, root = window.document) => [...root.querySelectorAll(sel)];

window.__fy.mount($('#root'));
await flush();

const ids = $$('.fy-shelf').map((e) => e.dataset.shelf);
check('shelves are drawn in order; empty and quiet ones are hidden', ids.join() === 'cont,dj_stations,dormant,art,sound,later,mixedt,apl', ids);
check('Continue draws a card for the queue and one for the album, and has no refresh button', $$('.fy-shelf[data-shelf="cont"] .fy-resume').length === 2 && !$('.fy-shelf[data-shelf="cont"] .fy-refresh') && /3 more up next/.test($('.fy-resume').textContent));
check('pending shelves were filled in page order', calls.filter((c) => c.includes('/shelf/')).join() === 'GET /api/foryou/shelf/sound?hour=' + new window.Date().getHours() + ',GET /api/foryou/shelf/later?hour=' + new window.Date().getHours(), calls);
check('album shelf draws cards with the reason', $$('.fy-shelf[data-shelf="dormant"] .fy-card').length === 2 && /8 months ago/.test($('.fy-card-reason').textContent));
check('track shelf draws its rows; a reason every row shares is not repeated per row', $$('.fy-shelf[data-shelf="sound"] .fy-track').length === 3 && !$('.fy-shelf[data-shelf="sound"] .fy-track-reason'));
check('rows with different reasons show them', $$('.fy-shelf[data-shelf="mixedt"] .fy-track-reason').length === 2);
check('no per-item play or queue buttons on cards, rows or Continue', !$('.fy-card .p-playpause, .fy-card [data-act="add"], .fy-track .p-playpause, .fy-track [data-act="add"], .fy-resume .p-playpause'));
check('a shelf that failed shows its message and a retry', /It broke/.test($('.fy-shelf[data-shelf="later"]').textContent) && !!$('.fy-shelf[data-shelf="later"] .ui-btn'));
check('stations have no refresh button, daily shelves do', !$('.fy-shelf[data-shelf="dj_stations"] .fy-refresh') && !!$('.fy-shelf[data-shelf="sound"] .fy-refresh'));

const artImgs = $$('.fy-shelf[data-shelf="art"] .fy-card-art img');
check('an artist card shows the artist picture, not the album cover', artImgs[0].getAttribute('src') === '/api/artists/image?art=ar-77&size=400', artImgs[0].getAttribute('src'));
check('an artist without a picture id shows the cover', /\/api\/tracks\/n1\/cover/.test(artImgs[1].getAttribute('src')), artImgs[1].getAttribute('src'));
artImgs[0].dispatchEvent(new window.Event('error'));
check('a failed artist picture falls back to the album cover', /\/api\/tracks\/b1\/cover/.test(artImgs[0].getAttribute('src')), artImgs[0].getAttribute('src'));
artImgs[0].dispatchEvent(new window.Event('error'));
check('and when the cover fails too the card shows the empty state', $('.fy-shelf[data-shelf="art"] .fy-card-art').classList.contains('is-empty'));
$('.fy-shelf[data-shelf="cont"] .fy-resume--queue').click();
check('the queue card resumes the device\'s current track without touching its queue', started.join() === 'q1' && played.length === 0, { started, played });
$('.fy-shelf[data-shelf="cont"] .fy-resume--album').click();
check('the album card plays the rest of the album', played.length === 1 && played[0].id === 'a71' && played[0].queue.join() === 'a71,a72', played);
played.length = 0;
$('.fy-shelf[data-shelf="dormant"] .fy-card .fy-card-art').click();
check('clicking a card plays the album from its first track', played.length === 1 && played[0].id === 'a11' && played[0].queue.join() === 'a11,a12' && /For you/.test(played[0].label), played);
$('.fy-shelf[data-shelf="dormant"] .fy-card-title').click();
check('the rest of an album card opens its screen', !!window.__detail && window.__detail.kind === 'album' && window.__detail.albumId === 'ala11' && window.__detail.album === 'Album 1', window.__detail);
$$('.fy-shelf[data-shelf="sound"] .fy-track')[1].click();
check('clicking a track row plays from itself, the rest of the shelf follows', played[1].id === 't2' && played[1].queue.join() === 't2,t3,t1', played[1]);
const enterRow = $$('.fy-shelf[data-shelf="sound"] .fy-track')[0];
enterRow.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
check('Enter on a focused row plays it', played[played.length - 1].id === 't1', played[played.length - 1]);
$('.fy-shelf[data-shelf="dj_stations"] .fy-tile').click();
await flush();
check('a station asks the server and plays what comes back', calls.some((c) => c === 'POST /api/foryou/station {"preset":"favorites","size":30}') && played[played.length - 1].id === 's1' && /DJ station/.test(played[played.length - 1].label), played);

// Customize
const btn = $$('.page-actions button').find((b) => /Customize/.test(b.textContent));
btn.click();
await flush();
check('Customize opens with your shelves and the store', $$('.fy-cust-row').length === 2 && $$('.fy-store-item').length === 3);
check('a shelf that needs a missing service says so and cannot be added', $$('.fy-store-item').some((e) => /Needs AudioMuse/.test(e.textContent) && e.querySelector('button').disabled));
// drag: the rows get fake geometry (jsdom has none): 50px each, in document order
window.Element.prototype.getBoundingClientRect = function () {
  if (this.classList && this.classList.contains('fy-cust-row')) { const i = [...this.parentElement.children].indexOf(this); return { top: i * 50, bottom: i * 50 + 50, height: 50, left: 0, right: 300, width: 300 }; }
  return { top: 0, bottom: 0, height: 0, left: 0, right: 0, width: 0 };
};
const mouse = (type, y) => new window.MouseEvent(type, { bubbles: true, clientY: y, button: 0 });
const dragFirstTo = async (y) => {
  const grip = $('.fy-cust-row .fy-grip');
  grip.dispatchEvent(mouse('pointerdown', 10));
  check('a row being dragged is marked', $('.fy-cust-row').classList.contains('is-dragging'));
  window.document.dispatchEvent(mouse('pointermove', y));
  window.document.dispatchEvent(mouse('pointerup', y));
  await new Promise((r) => setTimeout(r, 20));
};
await dragFirstTo(90);
check('dragging a row below the other and letting go saves the new order', layout.map((r) => r.id).join() === 'sound,dormant', layout.map((r) => r.id));
check('the drawer shows the new order', $$('.fy-cust-row').map((e) => e.dataset.id).join() === 'sound,dormant');
const before = calls.filter((c) => c === 'PUT /api/foryou/layout').length;
$('.fy-cust-row .fy-grip').dispatchEvent(mouse('pointerdown', 10));
window.document.dispatchEvent(mouse('pointermove', 90));
window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await new Promise((r) => setTimeout(r, 20));
check('Escape during a drag puts the order back and saves nothing', $$('.fy-cust-row').map((e) => e.dataset.id).join() === 'sound,dormant' && calls.filter((c) => c === 'PUT /api/foryou/layout').length === before);
await dragFirstTo(90);
check('dragging back restores the first order', layout.map((r) => r.id).join() === 'dormant,sound', layout.map((r) => r.id));
const toggle = $('.fy-cust-row input[type="checkbox"]');
toggle.checked = false; toggle.dispatchEvent(new window.Event('change'));
await new Promise((r) => setTimeout(r, 400));
check('switching a shelf off is saved', calls.includes('PUT /api/foryou/layout') && layout[0].enabled === false);
$$('.fy-cust-btns button')[1].click();   // first row: move down
await flush();
check('moving a shelf down reorders and saves', layout[0].id === 'sound' && layout[1].id === 'dormant', layout.map((r) => r.id));
$$('.fy-cust-btns button')[2].click();   // first row (now "sound") has no settings: its gear still opens the title field
await flush();
check('the settings form is generated from the declaration', !!$('.fy-cust-form input[type="text"]'));
const subInput = $$('.fy-cust-form input[type="text"]')[1];
check('the form has a Subtitle field whose placeholder is the default description', !!subInput && subInput.placeholder === 'd', subInput && subInput.placeholder);
subInput.value = 'My line'; subInput.dispatchEvent(new window.Event('input'));
await new Promise((r) => setTimeout(r, 400));
check('an edited subtitle is saved with the shelf', layout.some((r) => r.subtitle === 'My line'), layout);
const storeRow = (name) => $$('.fy-store-item').find((e) => new RegExp(name).test(e.textContent));
check('a shelf already on the page is dimmed and counted, but can still be added', storeRow('Dormant favorites').classList.contains('is-added') && /×1/.test(storeRow('Dormant favorites').querySelector('.fy-store-count').textContent) && !storeRow('Dormant favorites').querySelector('button').disabled);
check('a shelf not on the page has no count', !storeRow('Loved albums').querySelector('.fy-store-count') && !storeRow('Loved albums').classList.contains('is-added'));
storeRow('Loved albums').querySelector('button').click();
await flush();
check('Add puts a new shelf with default parameters at the end', layout.length === 3 && layout[2].type === 'loved_albums' && layout[2].params.sort === 'random' && layout[2].params.count === 8, layout);
check('after adding, the card is dimmed with a count and its Add button stays usable', storeRow('Loved albums').classList.contains('is-added') && /×1/.test(storeRow('Loved albums').textContent) && !storeRow('Loved albums').querySelector('button').disabled);
const gears = $$('.fy-cust-btns button').filter((b) => b.title === 'Settings');
gears[2].click();
await flush();
const sel = $('.fy-cust-form select');
sel.value = 'least_played'; sel.dispatchEvent(new window.Event('change'));
await new Promise((r) => setTimeout(r, 400));
check('a choice parameter is saved with its real type', layout[2].params.sort === 'least_played', layout[2]);
storeRow('Dormant favorites').querySelector('button').click();
await flush();
check('a shelf type can be added a second time and the count follows', layout.filter((r) => r.type === 'dormant_favorites').length === 2 && /×2/.test(storeRow('Dormant favorites').querySelector('.fy-store-count').textContent), layout.map((r) => r.type));

// AudioMuse playlists: refresh starts clustering and follows it
const aplSel = '.fy-shelf[data-shelf="apl"]';
check('a shelf with a refresh action stays visible while empty, with its message and a labelled refresh', !!$(aplSel) && /No playlists yet/.test($(aplSel).textContent) && /AudioMuse make new playlists/.test($(aplSel + ' .fy-refresh').title));
check('every shelf carries its category for the accent colour', $(aplSel).dataset.cat === 'Sonic' && $('.fy-shelf[data-shelf="dormant"]').dataset.cat === 'x');
built.apl = base('apl', 'automatic_playlists', 'mixes', { rotation: 'C', category: 'Sonic', refresh: 'clustering', items: [{ key: 'p:1', kind: 'mix', title: 'Calm', sub: '12 tracks', reason: 'AudioMuse clustering', track_ids: ['c1', 'c2'], cover_track_id: 'c1', lead: lead('c1') }] });
let steps = [{ state: 'idle' }, { state: 'running', progress: 12, message: 'Run 2 of 10' }, { state: 'running', progress: 58, message: 'Naming playlists' }, { state: 'done' }];
cluster.next = () => steps.length > 1 ? steps.shift() : steps[0];
toasts.length = 0;
$(aplSel + ' .fy-refresh').click();
await new Promise((r) => setTimeout(r, 5));
check('the refresh asks AudioMuse to start clustering', calls.includes('POST /api/foryou/clustering/start {}'), calls.slice(-4));
check('a progress panel appears with the patience notice and the refresh is disabled', !!$(aplSel + ' .fy-run') && /Please be patient/.test($(aplSel + ' .fy-run').textContent) && $(aplSel + ' .fy-refresh').disabled);
await new Promise((r) => setTimeout(r, 40));
check('the panel shows AudioMuse\'s percentage and message', /12%|58%/.test($(aplSel + ' .fy-run-pct').textContent) && /Run 2 of 10|Naming playlists/.test($(aplSel + ' .fy-run-msg').textContent), $(aplSel + ' .fy-run').textContent);
check('before the run was seen, the outcome is not asked for', clusterCalls.find((u) => u.includes('final=')).endsWith('final=false'), clusterCalls);
await new Promise((r) => setTimeout(r, 120));
check('when AudioMuse is done the panel goes and the new playlists are drawn', !$(aplSel + ' .fy-run') && $$(aplSel + ' .fy-card--mix').length === 1 && !$(aplSel + ' .fy-refresh').disabled && toasts.includes('AudioMuse made new playlists.'), toasts);
check('once seen running, the outcome is asked for', clusterCalls.some((u) => u.endsWith('final=true')), clusterCalls);
// a failed run
steps = [{ state: 'running', progress: 30, message: 'x' }, { state: 'failed', message: 'No analysed songs' }];
toasts.length = 0;
$(aplSel + ' .fy-refresh').click();
await new Promise((r) => setTimeout(r, 120));
check('a failed run removes the panel and says why', !$(aplSel + ' .fy-run') && toasts.includes('No analysed songs'), toasts);
// AudioMuse busy with something else
steps = [{ state: 'busy', busy_with: 'main_analysis' }];
toasts.length = 0;
$(aplSel + ' .fy-refresh').click();
await new Promise((r) => setTimeout(r, 60));
check('AudioMuse busy with another task is reported', toasts.some((t) => /busy with main_analysis/.test(t)) && !$(aplSel + ' .fy-run'), toasts);
// leaving and coming back during a run
steps = [{ state: 'running', progress: 71, message: 'Still going' }];
window.__fy.unmount();
window.__fy.mount($('#root'));
await new Promise((r) => setTimeout(r, 60));
check('coming back to the page picks up a run in progress', !!$(aplSel + ' .fy-run') && /71%/.test($(aplSel + ' .fy-run-pct').textContent));

window.__fy.unmount();
check('unmount removes the drawer', !$('.ui-drawer-overlay'));

console.log(failures ? `\n${failures} of ${checks} for you checks FAILED.` : `All ${checks} for you checks passed.`);
process.exit(failures ? 1 : 0);
