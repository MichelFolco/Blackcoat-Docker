// The phone player stack (static/js/queue-panel.js + the dock in static/js/player.js), in jsdom: the player is a panel of the
// stack, the drawer shows every panel and closed leaves the player and the pinned ones, pins persist, an older saved order
// gains the player, the dock's artist / album open their screens (the card's background opens nothing), and the Now Playing
// slides: folded = banner and logo only (no art: the artist's name), open = cover and pictures without the logo.
// Needs `npm install jsdom` in tools/ (else SKIPPED). Run: node tools/phone_stack_smoke.mjs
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
  console.log('SKIPPED  phone stack smoke test (jsdom is not installed: npm install jsdom in tools/)');
  process.exit(0);
}

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const tick = (ms = 15) => new Promise(r => setTimeout(r, ms));

const TRACK = { id: 'A', track: 'Song A', track_no: 1, artist: 'Artist', album_artist: 'Artist', album: 'Album', year: 2020, genres: ['Rock'], play_count: 7 };

async function boot({ stored = {}, pictures = { pictures: [], banner: null, logo: null }, idleMs = 0 } = {}) {
  const html = fs.readFileSync(path.join(staticDir, 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  const dom = new JSDOM(html, { pretendToBeVisual: true, runScripts: 'outside-only', url: 'http://localhost/' });
  const { window } = dom;
  for (const [k, v] of Object.entries(stored)) window.localStorage.setItem(k, JSON.stringify(v));
  // A phone that prefers reduced motion (so the drawer folds at once).
  window.matchMedia = q => ({ matches: /max-width: 700px|reduce/.test(q), addEventListener() {}, removeEventListener() {} });
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.requestAnimationFrame = fn => setTimeout(fn, 0);
  window.cancelAnimationFrame = id => clearTimeout(id);
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  const audioProto = window.HTMLMediaElement.prototype;
  audioProto.play = function () { this._paused = false; this.dispatchEvent(new window.Event('play')); return Promise.resolve(); };
  audioProto.pause = function () { this._paused = true; this.dispatchEvent(new window.Event('pause')); };
  Object.defineProperty(audioProto, 'paused', { get() { return this._paused !== false; } });
  // Pictures "load" at once and are recorded, so the slides that were shown can be listed.
  const probed = [];
  window.Image = class { set src(v) { this._s = v; probed.push(v); setTimeout(() => this.onload && this.onload(), 0); } get src() { return this._s; } };
  // The slideshow's timer is driven by hand.
  const timers = [];
  window.setInterval = fn => { timers.push(fn); return timers.length; };
  window.clearInterval = () => {};
  const run = f => window.eval(fs.readFileSync(path.join(staticDir, f), 'utf8'));
  run('js/shared/core.js'); run('js/shared/ui.js'); run('js/shared/controls.js'); run('js/view-state.js');
  const GM = window.GM;
  if(idleMs) GM.queueTrayIdleMs = idleMs;
  const opened = [];
  GM.detail = { closeAll() {}, current: () => null, close() {}, open: (kind, ref, opts) => { opened.push(kind); opened.opts = opts; opened.ref = ref; return Promise.resolve(); } };
  GM.detail.__cur = null; GM.detail.current = () => GM.detail.__cur;
  GM.router = { navigateTo() {}, navigateLastView: () => false, getCurrentView: () => 'albums' };
  GM.api = { get: async p => (/by-ids/.test(p) ? [TRACK] : /artists\/pictures/.test(p) ? pictures : {}) };
  const state = { items: [], current: { id: 'q1', track_id: 'A' }, history: [], autoplay: false };
  GM.queue = {
    getState: () => state, subscribe(fn) { fn(state); return () => {}; }, djInfo: async () => ({ providers: [], active: '' }),
    advance: async () => state, jump: async () => state, previous: async () => state, setShuffle: async () => state,
    clear: async () => state, setAutoplay: async () => state, remove: async () => state, removeMany: async () => state, move: async () => state,
  };
  GM.playlistPicker = { button: o => { const b = window.document.createElement('button'); b.className = (o && o.class) || ''; return b; } };
  GM.entityLink = { trackArtist: (t, text) => text || t.artist || '', trackAlbum: t => t.album || '', genrePill: g => `<span>${g}</span>` };
  GM.player = { startTrack() {} };
  window.apiGet = async () => TRACK; window.apiPost = async () => ({ ok: true });
  window.eval('var apiGet = window.apiGet, apiPost = window.apiPost;');
  window.trackCache = new Map(); window.trackCache.set('A', TRACK);
  window.scrollCurrentTrackIntoView = () => {};
  window.eval(fs.readFileSync(path.join(staticDir, 'js/player.js'), 'utf8') + '\n;window.__p = { playTrackId: id => playTrackId(id) };');
  window.eval(fs.readFileSync(path.join(staticDir, 'js/queue-panel.js'), 'utf8'));
  await tick(40);
  return { window, GM, opened, probed, timers, doc: window.document };
}
const panelKeys = doc => [...doc.querySelectorAll('.queue-tray-stack > .q-panel')].map(p => p.dataset.panel);
const shownKeys = doc => [...doc.querySelectorAll('.queue-tray-stack > .q-panel')].filter(p => !p.hidden).map(p => p.dataset.panel);

// ---- the stack: the player is a panel, closed shows the player only
{
  const { doc, GM, window: w } = await boot();
  check('the stack exists on a phone from the start', !!doc.querySelector('.queue-tray'));
  check('default order: stats, now, genres, up, player', panelKeys(doc).join() === 'stats,now,genres,up,player', panelKeys(doc));
  const slot = doc.querySelector('.q-panel[data-panel="player"]');
  check('the player bar is inside the player panel', !!slot && slot.contains(doc.getElementById('playerBar')));
  check('the player panel has a reorder grip and no pin', !!slot.querySelector('.p-dock-grip') && !slot.querySelector('.q-panel-pin'));
  check('closed: only the player is shown', shownKeys(doc).join() === 'player', shownKeys(doc));
  check('closed: the drawer reports closed', GM.queueTray.isOpen() === false);
  GM.queueTray.open();
  check('open: every panel is shown', shownKeys(doc).join() === 'stats,now,genres,up,player', shownKeys(doc));
  check('open: body class set', doc.body.classList.contains('queue-tray-open'));
  for (const k of ['stats', 'now', 'up']) {
    const head = doc.querySelector(`.q-panel[data-panel="${k}"] .q-panel-head`);
    const kids = head ? [...head.children].map(c => c.className.split(' ')[0]) : [];
    check(`${k}: header is grip, pin, then the chevron toggle`, kids[0] === 'q-panel-grip' && kids[1] === 'q-panel-pin' && /toggle/.test(kids[2] || ''), kids);
  }
  // pin
  doc.querySelector('.q-panel-pin[data-key="now"]').click();
  check('pinning stores the panel', JSON.stringify(GM.viewState.get('queue').trayPinned) === '["now"]', GM.viewState.get('queue').trayPinned);
  check('the pin shows as pinned', doc.querySelector('.q-panel-pin[data-key="now"]').classList.contains('is-pinned'));
  GM.queueTray.close();
  check('closed with a pin: the player and the pinned panel stay', shownKeys(doc).join() === 'now,player', shownKeys(doc));
  check('the last shown panel carries is-last', doc.querySelector('.q-panel[data-panel="player"]').classList.contains('is-last'));
  GM.queueTray.toggle();
  doc.querySelector('.q-panel-pin[data-key="now"]').click();
  GM.queueTray.close();
  check('unpinned: back to the player alone', shownKeys(doc).join() === 'player', shownKeys(doc));
  check('the dock tab toggles the drawer', (doc.querySelector('.queue-tray-tab').click(), GM.queueTray.isOpen() === true));
}

// ---- an order saved before the player joined the stack
{
  const { doc } = await boot({ stored: { 'gm.viewState.v1': { queue: { trayOrder: ['up', 'stats', 'now'] } } } });
  check('older saved order keeps its panels and gains the genre panel and the player', panelKeys(doc).join() === 'up,stats,now,genres,player', panelKeys(doc));
}
{
  const { doc } = await boot({ stored: { 'gm.viewState.v1': { queue: { trayOrder: ['stats', 'player', 'now', 'up'] } } } });
  check('the player can sit anywhere in a saved order', panelKeys(doc).join() === 'stats,player,now,genres,up', panelKeys(doc));
}

// ---- the dock card: album (year), artist and album open their screens, the card does not
{
  const { doc, window: w, opened } = await boot();
  w.__p.playTrackId('A'); await tick(40);
  const artist = doc.querySelector('.p-dock-artist'), album = doc.querySelector('.p-dock-album');
  check('dock album line shows the year', album.textContent === 'Album (2020)', album.textContent);
  check('dock artist line shows the artist', artist.textContent === 'Artist', artist.textContent);
  check('long lines have a clipping box with a moving inner span', doc.querySelector('.p-current-track-subtitle').firstElementChild.classList.contains('p-scroll') && doc.querySelector('.p-current-track-title').firstElementChild.classList.contains('p-scroll'));
  doc.querySelector('.p-dock-now').click(); doc.querySelector('.p-current-track').click(); doc.getElementById('playerBar').click();
  await tick();
  check('clicking the card or the player background opens nothing', opened.length === 0, opened);
  album.click(); await tick();
  check('the album title opens the album screen', opened.at(-1) === 'album', opened);
  artist.click(); await tick();
  check('the artist name opens the artist screen', opened.at(-1) === 'artist', opened);
  const play = doc.getElementById('pMiniPlayPause');
  check('the standard play button sits in the transport between previous and next', play.parentElement.classList.contains('p-dock-transport') && play.previousElementSibling.classList.contains('p-dock-prev') && play.nextElementSibling.classList.contains('p-dock-next'));
  check('left and right clusters are bare glyphs', [...doc.querySelectorAll('.p-dock-utility > *, .p-dock-right > *')].every(b => b.classList.contains('p-dock-glyph') && !b.classList.contains('player-control')));
}

// ---- Now Playing slides
const urls = { banner: '/art/banner.jpg', logo: '/art/logo.png', a: '/art/a.jpg' };
{
  const { doc, GM, probed, timers } = await boot({ stored: { 'gm.viewState.v1': { queue: { artCollapsed: true } } }, pictures: { pictures: [urls.a], banner: urls.banner, logo: urls.logo } });
  GM.queueTray.open(); await tick(40);
  for (let i = 0; i < 4; i++) { timers.forEach(f => f()); await tick(10); }
  const shown = [...new Set(probed)];        // (the player's own small cover probe is a different URL: no ?size=1200)
  check('folded: banner and logo are the slides', shown.includes(urls.banner) && shown.includes(urls.logo), shown);
  check('folded: no cover and no artist picture', !shown.some(u => /cover\?size=1200/.test(u) || u === urls.a), shown);
}
{
  const { doc, GM, probed, timers } = await boot({ pictures: { pictures: [urls.a], banner: urls.banner, logo: urls.logo } });
  GM.queueTray.open(); await tick(40);
  for (let i = 0; i < 4; i++) { timers.forEach(f => f()); await tick(10); }
  const shown = [...new Set(probed)];
  check('open: the cover and the artist pictures are the slides', shown.some(u => /cover\?size=1200/.test(u)) && shown.includes(urls.a), shown);
  check('open: the logo is left out', !shown.includes(urls.logo), shown);
}
{
  const { doc, GM } = await boot({ stored: { 'gm.viewState.v1': { queue: { artCollapsed: true } } } });
  GM.queueTray.open(); await tick(40);
  const name = doc.querySelector('.queue-art-artistname');
  check('folded with no art: the artist name in plain text', name && !name.hidden && name.textContent === 'Artist', name && [name.hidden, name.textContent]);
  check('folded with no art: no note glyph or "No art" caption', doc.querySelector('.queue-art-empty').hidden && doc.querySelector('.queue-art-empty-caption').hidden);
}
{
  const { doc, GM } = await boot();
  GM.queueTray.open(); await tick(40);
  const name = doc.querySelector('.queue-art-artistname');
  check('open: the plain-text name stays hidden', name.hidden === true);
}

// ---- the padlock: separate locks for the open frame and the folded strip, stored apart
{
  const { doc, GM } = await boot();
  GM.queueTray.open(); await tick(40);
  const lock = doc.querySelector('.queue-art-slideshow-toggle');
  check('the Now Playing header has a padlock glyph', !!lock.querySelector('rect'));
  lock.click();
  const q = GM.viewState.get('queue');
  check('locking the open frame stores only its own lock', q.artSlideshow === false && q.artSlideshowFolded !== false, q);
  check('the lock shows as lit', lock.classList.contains('is-active'));
  doc.querySelector('.queue-art-toggle').click(); await tick(20);       // fold: the strip has its own, unlocked state
  check('the folded strip is unlocked independently', !doc.querySelector('.queue-art-slideshow-toggle').classList.contains('is-active'));
  doc.querySelector('.queue-art-slideshow-toggle').click();
  const q2 = GM.viewState.get('queue');
  check('locking the folded strip stores its own lock', q2.artSlideshowFolded === false && q2.artSlideshow === false, q2);
}
{
  // Locked on an artist picture: the next track on the same artist keeps showing artist pictures (not the cover).
  const { doc, GM, probed, window: w } = await boot({ stored: { 'gm.viewState.v1': { queue: { artSlideshow: false } } }, pictures: { pictures: ['/art/a.jpg', '/art/b.jpg'], banner: null, logo: null } });
  GM.queueTray.open(); await tick(40);
  check('locked from the start: shows the cover first', /cover\?size=1200/.test(probed.find(u => /size=1200|\/art\//.test(u)) || ''), probed);
}

// ---- a locked slideshow keeps its own kind of picture per mode
{
  const { doc, GM, probed, timers } = await boot({ stored: { 'gm.viewState.v1': { queue: { artCollapsed: true } } }, pictures: { pictures: ['/art/a.jpg'], banner: '/art/banner.jpg', logo: '/art/logo.png' } });
  GM.queueTray.open(); await tick(40);
  timers.forEach(f => f()); await tick(15);                       // banner -> logo
  doc.querySelector('.queue-art-slideshow-toggle').click();       // lock the folded strip on the logo
  check('folded lock remembers the logo', GM.viewState.get('queue').artLockTypeFolded === 'logo', GM.viewState.get('queue'));
  doc.querySelector('.queue-art-toggle').click(); await tick(30);   // open frame
  doc.querySelector('.queue-art-slideshow-toggle').click();       // lock it too
  check('locking the open frame leaves the folded lock alone', GM.viewState.get('queue').artLockTypeFolded === 'logo' && GM.viewState.get('queue').artLockType === 'cover', GM.viewState.get('queue'));
  probed.length = 0;
  doc.querySelector('.queue-art-toggle').click(); await tick(40);   // back to the strip
  check('back in the strip the locked logo is shown (not the banner)', probed.includes('/art/logo.png') && !probed.includes('/art/banner.jpg'), probed);
}

// ---- the details lock follows the playing track
{
  const { doc, GM, window: w, opened } = await boot();
  const lock = doc.querySelector('.p-dock-lock');
  check('the dock has the details lock glyph, off at first', !!lock && !lock.classList.contains('is-active') && !!doc.getElementById('pDetailsLock'));
  GM.detail.__cur = { kind: 'album', ref: { album: 'Other', artist: '' } };
  w.__p.playTrackId('A'); await tick();
  check('unlocked: a track change leaves the details screen alone', opened.length === 0, opened);
  lock.click();
  check('locking catches up at once and replaces in place', opened.at(-1) === 'album' && opened.opts && opened.opts.replace === true && opened.ref.album === 'Album', [opened, opened.opts]);
  check('both lock buttons show the state', doc.getElementById('pDetailsLock').classList.contains('is-active') && lock.classList.contains('is-active'));
  GM.detail.__cur = { kind: 'artist', ref: { artist: 'Someone' } };
  w.__p.playTrackId('A'); await tick();
  check('locked on an artist screen: it follows to the playing artist', opened.at(-1) === 'artist' && opened.ref.artist === 'Artist', opened.ref);
}

// ---- the Slideshow panel: caption follows the slide, cover and artist pictures alternate
{
  const { doc, GM, probed, timers } = await boot({ pictures: { pictures: ['/art/a.jpg', '/art/b.jpg'], banner: '/art/banner.jpg', logo: '/art/logo.png' } });
  GM.queueTray.open(); await tick(40);
  const kicker = () => doc.querySelector('.queue-art-kicker').textContent;
  check('on the cover the caption reads ALBUM: title (year)', kicker() === 'Album: Album (2020)', kicker());
  for (let i = 0; i < 4; i++) { timers.forEach(f => f()); await tick(12); if (i === 0) check('on an artist picture the caption reads ARTIST: name', kicker() === 'Artist: Artist', kicker()); }
  const seq = probed.filter(u => /cover\?size=1200|^\/art\//.test(u));
  const names = seq.map(u => (/cover/.test(u) ? 'cover' : u.split('/').pop())).filter((n, i, a) => n !== a[i - 1]);
  check('sequence: cover, picture, cover, picture (no banner, no logo)', names.slice(0, 4).join() === 'cover,a.jpg,cover,b.jpg' && !names.some(n => /banner|logo/.test(n)), names);
  doc.querySelector('.queue-art-toggle').click(); await tick(30);
  check('folded: the caption is just SLIDESHOW', kicker() === 'Slideshow', kicker());
}

// ---- idle: the tab fades and the player folds; touch wakes it, keys do not, the open drawer is never idle
{
  const { doc, GM, window: w } = await boot({ idleMs: 250 });
  const tray = doc.querySelector('.queue-tray');
  check('not idle at first', !tray.classList.contains('is-idle'));
  await tick(330);
  check('idle after a quiet moment', tray.classList.contains('is-idle'));
  doc.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'x' })); doc.getElementById('playerBar').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  check('keys do not wake it', tray.classList.contains('is-idle'));
  await tick(450);                                                // (a touch within 0.4 s of a key press is taken for the key's doing)
  doc.getElementById('playerBar').dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
  check('a touch wakes it', !tray.classList.contains('is-idle'));
  await tick(330);
  check('and it goes idle again', tray.classList.contains('is-idle'));
  doc.querySelector('.q-panel-pin[data-key="now"]').click();   // pinned panel on screen
  doc.querySelector('.queue-tray-tab').dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
  await tick(330);
  check('a pinned panel does not prevent idling', tray.classList.contains('is-idle'));
  GM.queueTray.open();
  await tick(330);
  check('the open drawer is never idle', !tray.classList.contains('is-idle'));
}

// ---- the ear and the play count in the card's top row; the genre line as a panel of its own
{
  const { doc, GM, window: w } = await boot();
  w.__p.playTrackId('A'); await tick(40);
  const ear = doc.getElementById('pMiniPlays');
  check('the ear shows the playing track\'s play count', ear && !ear.hidden && ear.textContent.trim() === '7' && !!ear.querySelector('svg'), ear && ear.textContent);
  check('the cluster order is play count, stars, heart', ear.nextElementSibling.classList.contains('p-mini-rating') && ear.parentElement.querySelector('#pMiniFavorite') === ear.parentElement.querySelector('.p-mini-rating').nextElementSibling);
  GM.queueTray.open(); await tick(30);
  const panel = doc.querySelector('.q-panel--genres');
  check('the genres are a panel of their own, not inside the slideshow', !!panel && !panel.classList.contains('is-empty') && !doc.querySelector('.queue-art .queue-art-genres') && !!panel.querySelector('.queue-art-genres'));
  check('the genre panel has a grip and a pin but no header', !!panel.querySelector('.q-panel-grip') && !!panel.querySelector('.q-panel-pin') && !panel.querySelector('.q-panel-head'));
  panel.querySelector('.q-panel-pin').click();
  GM.queueTray.close(); await tick(20);
  check('pinned: the genre panel stays with the drawer closed, next to the player', shownKeys(doc).join() === 'genres,player', shownKeys(doc));
  check('the tray knows something is pinned (grips, pins, chevrons hide)', doc.querySelector('.queue-tray').classList.contains('has-pinned'));
}

// ---- what wakes the player and what does not
{
  const { doc, GM, window: w } = await boot({ idleMs: 250 });
  const tray = doc.querySelector('.queue-tray');
  await tick(330);
  check('idle first', tray.classList.contains('is-idle'));
  doc.getElementById('pMiniPlayPause').click();                       // a keybind's programmatic click
  check('a programmatic click (a keybind) does not wake it', tray.classList.contains('is-idle'));
  doc.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'n' }));
  doc.getElementById('playerBar').dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
  check('a pointer event right after a key press does not wake it', tray.classList.contains('is-idle'));
  await tick(450);
  doc.querySelector('.p-dock-artist').dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
  doc.querySelector('.p-mini-actions').dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
  check('touching the artist / album link or the rating / heart does not unfold it', tray.classList.contains('is-idle'));
  doc.getElementById('playerBar').dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
  check('touching anywhere else on the player does', !tray.classList.contains('is-idle'));
  GM.queueTray.open(); await tick(20); GM.queueTray.close(); await tick(20);
  check('closing the drawer goes straight to the collapsed player', tray.classList.contains('is-idle'));
}

console.log(failures ? `${failures} of ${checks} phone stack checks FAILED.` : `All ${checks} phone stack checks passed.`);
process.exit(failures ? 1 : 0);
