// UI audit in a real (headless) browser, phone-sized with touch: broken images, controls without a name, text under
// 11 px, search boxes whose hint is cut off, sideways scrolling, and how big the area that answers to a tap is for the
// small controls. Run it against a running app:
//     node tools/ui_audit.mjs [http://127.0.0.1:8005/]
// Needs a browser module: in tools/, `npm install puppeteer-core @sparticuz/chromium` (not part of check_all: it needs
// a running app; without the modules it reports SKIPPED). Exit code 1 when something is found.
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.argv[2] || 'http://127.0.0.1:8005/';
let puppeteer, chromium;
try {
  const req = createRequire(import.meta.url);
  const paths = [here, ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
  puppeteer = req(req.resolve('puppeteer-core', { paths }));
  chromium = (await import(req.resolve('@sparticuz/chromium', { paths }))).default;
} catch (_) {
  console.log('SKIPPED  UI audit (puppeteer-core and @sparticuz/chromium are not installed: npm install them in tools/)');
  process.exit(0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox'], executablePath: await chromium.executablePath(), headless: 'shell' });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const failedAssets = [];
page.on('response', (r) => { if (r.status() >= 400 && /\/assets\//.test(r.url())) failedAssets.push(`${r.status()} ${r.url().replace(/\?.*$/, '')}`); });
await page.goto(base, { waitUntil: 'networkidle2' });
await sleep(1200);

const MIN_TAP = 36;   // css px: what a thumb can hit reliably (the visible icon may be smaller)
let problems = 0;
const say = (view, kind, items) => { for (const i of items) { problems++; console.log(`  [${view}] ${kind}: ${i}`); } };

for (const hash of ['genres', 'albums', 'artists', 'playlists', 'downloads']) {
  await page.evaluate((h) => { location.hash = '#' + h; window.scrollTo(0, 0); }, hash);
  await sleep(1500);
  const r = await page.evaluate((MIN_TAP) => {
    const visible = (el) => { const b = el.getBoundingClientRect(), c = getComputedStyle(el); return b.width > 0 && b.height > 0 && c.visibility !== 'hidden' && c.display !== 'none' && c.opacity !== '0'; };
    const desc = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : ''}`;
    const nameOf = (el) => (el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent) || el.textContent || el.title || el.querySelector('img[alt]')?.alt || el.value || el.placeholder || '').trim();
    const controls = [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=switch]')].filter(visible);
    const broken = [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute('src') && !/\/cover/.test(i.src)).map((i) => i.getAttribute('src').slice(0, 70));
    const unnamed = [...new Set(controls.filter((el) => !nameOf(el) && !el.inert).map(desc))];
    const tiny = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const t = w.currentNode.textContent.trim(); const el = w.currentNode.parentElement; if (t.length > 2 && el && visible(el) && parseFloat(getComputedStyle(el).fontSize) < 11) tiny.push(`${desc(el)} "${t.slice(0, 20)}"`); }
    const clipped = controls.filter((el) => el.placeholder).filter((el) => { const c = document.createElement('canvas').getContext('2d'), cs = getComputedStyle(el); c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return c.measureText(el.placeholder).width > el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); }).map((el) => `${desc(el)} "${el.placeholder}"`);
    const small = [];
    for (const el of controls) {
      if (el.inert) continue;
      const b = el.getBoundingClientRect();
      if (b.top < 0 || b.bottom > innerHeight) continue;
      const cx = b.left + b.width / 2, cy = b.top + b.height / 2, hit = (x, y) => { const t = document.elementFromPoint(x, y); return t && (t === el || el.contains(t)); };
      if (!hit(cx, cy)) continue;   // under a fixed bar right now: not measurable here
      let u = 0, d = 0, l = 0, rr = 0;
      while (u < 24 && hit(cx, b.top - u - 1)) u++;
      while (d < 24 && hit(cx, b.bottom + d)) d++;
      while (l < 24 && hit(b.left - l - 1, cy)) l++;
      while (rr < 24 && hit(b.right + rr, cy)) rr++;
      const wd = b.width + l + rr, ht = b.height + u + d;
      if (wd < MIN_TAP || ht < MIN_TAP) small.push(`${desc(el)} "${nameOf(el).slice(0, 18)}" answers taps in ${Math.round(wd)}x${Math.round(ht)}`);
    }
    return { broken, unnamed, tiny: [...new Set(tiny)].slice(0, 8), clipped, small: [...new Set(small)].slice(0, 12), overflow: document.documentElement.scrollWidth - innerWidth };
  }, MIN_TAP);
  console.log(`#${hash}`);
  say(hash, 'broken image', r.broken);
  say(hash, 'control without a name', r.unnamed);
  say(hash, 'text under 11px', r.tiny);
  say(hash, 'hint cut off', r.clipped);
  say(hash, 'small tap area', r.small);
  if (r.overflow > 0) say(hash, 'sideways scroll', [`${r.overflow}px wider than the screen`]);
}
if (failedAssets.length) say('all', 'asset failed to load', [...new Set(failedAssets)]);
await browser.close();
console.log(problems ? `\n${problems} UI problem(s) found.` : '\nNo UI problems found.');
process.exit(problems ? 1 : 0);
