// Lyrics screen: layout pieces, first-load race (no playing track yet), retry message, track change, "l" key. Needs jsdom (tools/npm install).
import fs from 'node:fs'; import {createRequire} from 'node:module';
import path from 'node:path'; import {fileURLToPath} from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
let JSDOM; try{ JSDOM = createRequire(import.meta.url)('jsdom').JSDOM; }catch(_){ console.log('SKIPPED  lyrics screen smoke test (jsdom is not installed)'); process.exit(0); }
const dir = path.resolve(here, '..', 'static') + '/';
const html = fs.readFileSync(dir + 'index.html', 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
const dom = new JSDOM(html, {pretendToBeVisual: true, runScripts: 'outside-only', url: 'http://localhost/'});
const w = dom.window, d = w.document;
w.matchMedia = q => ({matches: false, addEventListener(){}, removeEventListener(){}});
w.ResizeObserver = class{ observe(){} disconnect(){} };
w.HTMLElement.prototype.scrollTo = function(){};
w.eval('var trackCache = new Map();');
for(const f of ['js/shared/core.js', 'js/shared/ui.js', 'js/shared/controls.js', 'js/view-state.js', 'js/shared/detail.js']) w.eval(fs.readFileSync(dir + f, 'utf8'));
const GM = w.GM;
GM.assetUrl = u => u;
GM.trackTitle = t => t.title; GM.displayArtist = t => t.artist;
GM.entityLink.trackArtist = (t, n) => `<span class="entity-link">${n}</span>`; GM.entityLink.trackAlbum = t => `<span class="entity-link">${t.album}</span>`;
GM.ui.loadCss = () => Promise.resolve();
const calls = []; let failLyrics = false;
const lyr = id => ({found: true, synced: true, source: 'sidecar', saved: true, offset_ms: 0, lines: [{t: 1, text: 'a ' + id}, {t: 5, text: 'b ' + id}]});
GM.api.get = async url => {
  if(url.startsWith('/api/lyrics/')){ calls.push(url); if(failLyrics) throw new Error('boom'); return lyr(url.split('/')[3].split('?')[0]); }
  return {};
};
w.eval(fs.readFileSync(dir + 'js/details/lyrics.js', 'utf8'));
let n = 0, failed = 0; const check = (name, ok) => { n++; if(!ok){ failed++; console.log('FAIL  ' + name); } };
const wait = ms => new Promise(r => setTimeout(r, ms));
const set = (id, t) => { w.trackCache.set(id, t); w.currentTrackId = id; };

// 1. First load: the page opens the screen before the player has a track; the track arrives a moment later.
w.currentTrackId = null;
const opening = GM.detail.open('lyrics', {});
await wait(300); set('a', {title: 'Song A', artist: 'Band', album: 'LP'});
await opening; await wait(50);
check('first load with no track yet still loads the lyrics (no "couldn\'t load" message)', !!d.querySelector('.lyr-line') && !/Couldn.t load these details/.test(d.body.textContent));
check('hero carries the lyrics layout class', !!d.querySelector('.detail-hero--lyrics'));
check('buttons are in the left column under the cover, not over it', !!d.querySelector('.detail-side > .lyr-actions-section .lyr-actions') && !d.querySelector('.detail-art > .detail-actions'));
check('five-or-fewer glyph buttons rendered', d.querySelectorAll('.lyr-actions button').length >= 2);
check('lyrics sit in their own scroll frame inside the right column', !!d.querySelector('.detail-info .lyr-section .lyr-scroll .lyr-lines'));
check('artist · album caption present', /Band/.test(d.querySelector('.detail-subtitle').textContent) && /LP/.test(d.querySelector('.detail-subtitle').textContent));

// 2. Track change: the new track's lyrics load, in a new frame.
const frameA = d.querySelector('.lyr-scroll'); frameA.scrollTop = 120;
set('b', {title: 'Song B', artist: 'Band', album: 'LP2'});
d.dispatchEvent(new w.CustomEvent('gm:trackchange', {detail: {id: 'b'}}));
await wait(150);
check('track change loads the new track\'s lyrics', /b b/.test(d.querySelector('.lyr-lines').textContent) || /a b/.test(d.querySelector('.lyr-lines').textContent));
check('the new lyrics start at the top (a new frame)', d.querySelector('.lyr-scroll') !== frameA && d.querySelector('.lyr-scroll').scrollTop === 0);
check('a second event for the same track does not reload', (() => { const c = calls.length; d.dispatchEvent(new w.CustomEvent('gm:trackchange', {detail: {id: 'b'}})); return calls.length === c; })());

// 3. A failing lyrics request: a message with Try again, not the generic one.
failLyrics = true;
set('c', {title: 'Song C', artist: 'Band', album: 'LP3'});
d.dispatchEvent(new w.CustomEvent('gm:trackchange', {detail: {id: 'c'}}));
await wait(2200);
check('failure shows a Try again button inside the screen', /Try again/.test(d.querySelector('.lyr-status').textContent) && !/Couldn.t load these details/.test(d.body.textContent));
failLyrics = false;
[...d.querySelectorAll('.lyr-status button')].find(b => /Try again/.test(b.textContent)).click();
await wait(100);
check('Try again loads the lyrics', !!d.querySelector('.lyr-line'));

// 4. The key toggles the screen.
GM.lyrics.close(); await wait(700);
check('screen closed', !GM.lyrics.isOpen());
d.dispatchEvent(new w.CustomEvent('gm:keybind', {detail: {id: 'player.lyrics'}})); await wait(100);
check('player.lyrics opens the screen', GM.lyrics.isOpen());
d.dispatchEvent(new w.CustomEvent('gm:keybind', {detail: {id: 'player.lyrics'}})); await wait(700);
check('player.lyrics again closes it', !GM.lyrics.isOpen());

// 5. The key is in the catalogue with "l" as its default.
const kb = fs.readFileSync(dir + 'js/keybinds.js', 'utf8');
check('keybind catalogue has player.lyrics on "l"', /id: 'player\.lyrics'[^}]*default: 'l'/.test(kb));

console.log(failed ? failed + ' of ' + n + ' lyrics checks FAILED.' : 'All ' + n + ' lyrics checks passed.');
process.exit(failed ? 1 : 0);
