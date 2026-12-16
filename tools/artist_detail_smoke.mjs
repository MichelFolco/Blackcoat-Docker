// Artist detail screen with pictures from the artist's folder (static/js/shared/detail.js, details/artist.js), in jsdom:
// without images the screen is as before; with them the banner, logo and backdrop appear once they load, and a
// broken image is dropped. Needs `npm install jsdom` in tools/ (otherwise SKIPPED). Run: node tools/artist_detail_smoke.mjs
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
  console.log('SKIPPED  artist detail smoke test (jsdom is not installed: npm install jsdom in tools/)');
  process.exit(0);
}

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const tick = (n = 4) => new Promise(r => { let i = 0; const step = () => (++i >= n ? r() : setTimeout(step, 0)); setTimeout(step, 0); });

async function open(localArt) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, runScripts: 'outside-only', url: 'http://localhost/' });
  const { window } = dom;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.requestAnimationFrame = fn => setTimeout(fn, 0);
  window.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  const data = { artist: 'Alice', artist_id: 'A1', bio: '', musicbrainz_id: '', lastfm_url: '', similar: [], starred: false, rating: 0, image_art: 'ar-A1',
    fallback_cover_track_id: 't1', albums: [], track_count: 0, genres: ['Rock'], local_art: localArt };
  window.fetch = async () => ({ ok: true, status: 200, json: async () => data });
  window.GM = window.GM || {};
  window.GM.artistMissing = () => {};   // its own script is not under test here
  for (const f of ['js/shared/core.js', 'js/shared/ui.js', 'js/shared/controls.js', 'js/shared/image-viewer.js', 'js/shared/detail.js', 'js/details/artist.js']) {
    window.eval(fs.readFileSync(path.join(staticDir, f), 'utf8'));
  }
  window.GM.detail.open('artist', { artist: 'Alice' });
  await tick(8);
  return window;
}

// no local images: the screen has none of the extra elements
{
  const w = await open(null);
  const d = w.document;
  check('no pictures: title and cover as before', d.querySelector('.detail-title').textContent === 'Alice' && d.querySelector('.detail-art-img').src.includes('/api/artists/image'));
  check('no pictures: no banner, logo or pictures section', !d.querySelector('.detail-banner') && !d.querySelector('.detail-logo') && !d.querySelector('.detail-pics') && !d.querySelector('.has-fanart'));
  check('no pictures: title is not hidden', !d.querySelector('.detail-info').classList.contains('has-logo'));
}

// local images: used once loaded
{
  const local = { primary: '/p.jpg', banner: '/b.jpg', logo: '/l.png', thumb: '/t.jpg', clearart: null, backdrops: ['/bd1.jpg', '/bd2.jpg'] };
  const w = await open(local);
  const d = w.document;
  check('local picture is the cover, Navidrome picture is its fallback', d.querySelector('.detail-art-img').getAttribute('src') === '/p.jpg');
  const banner = d.querySelector('.detail-banner'), logo = d.querySelector('.detail-logo');
  check('banner and logo are hidden until they load', banner && banner.hidden && logo && logo.hidden && !d.querySelector('.detail-info').classList.contains('has-logo'));
  banner.dispatchEvent(new w.Event('load'));
  logo.dispatchEvent(new w.Event('load'));
  check('after loading: banner shown, logo replaces the title text', !banner.hidden && !logo.hidden && d.querySelector('.detail-info').classList.contains('has-logo'));
  check('the title text stays for screen readers', d.querySelector('.detail-title').textContent === 'Alice');
  check('banner comes before the logo and the title', banner.compareDocumentPosition(logo) & 4 && logo.compareDocumentPosition(d.querySelector('.detail-title')) & 4);
  const pics = d.querySelectorAll('.detail-pic');
  check('pictures section: every backdrop plus thumb', pics.length === 3 && /Pictures \(3\)/.test(d.body.textContent), pics.length);
  pics[0].click();
  await tick();
  check('a picture opens full size', !!d.querySelector('.detail-pic-full') && d.querySelector('.detail-pic-full').getAttribute('src') === '/bd1.jpg');
  // cover image fails: falls back to the Navidrome picture
  const img = d.querySelector('.detail-art-img');
  img.dispatchEvent(new w.Event('error'));
  check('a broken local picture falls back to the Navidrome picture', img.getAttribute('src').includes('/api/artists/image'), img.getAttribute('src'));
}

// a broken banner or logo is dropped and the screen stays as it was
{
  const w = await open({ primary: null, banner: '/b.jpg', logo: '/l.png', thumb: null, clearart: null, backdrops: [] });
  const d = w.document;
  d.querySelector('.detail-banner').dispatchEvent(new w.Event('error'));
  d.querySelector('.detail-logo').dispatchEvent(new w.Event('error'));
  check('broken banner and logo are removed', !d.querySelector('.detail-banner') && !d.querySelector('.detail-logo') && !d.querySelector('.detail-info').classList.contains('has-logo'));
  check('no backdrops: no pictures section', !d.querySelector('.detail-pics'));
}

console.log(failures ? `\n${failures} of ${checks} checks failed.` : `ok    artist detail smoke test (${checks} checks)`);
process.exit(failures ? 1 : 0);
