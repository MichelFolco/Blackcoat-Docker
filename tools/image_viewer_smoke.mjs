// Full-screen picture viewer: opens full window, chevrons and arrow keys browse (and wrap), Esc and the background close it,
// and the keys never reach the player. Needs jsdom (tools/npm install).
import fs from 'node:fs'; import {createRequire} from 'node:module';
import path from 'node:path'; import {fileURLToPath} from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
let JSDOM; try{ JSDOM = createRequire(import.meta.url)('jsdom').JSDOM; }catch(_){ console.log('SKIPPED  image viewer smoke test (jsdom is not installed)'); process.exit(0); }
const dir = path.resolve(here, '..', 'static') + '/';
const html = fs.readFileSync(dir + 'index.html', 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
const dom = new JSDOM(html, {pretendToBeVisual: true, runScripts: 'outside-only', url: 'http://localhost/'});
const w = dom.window, d = w.document;
w.matchMedia = q => ({matches: false, addEventListener(){}, removeEventListener(){}});
for(const f of ['js/shared/core.js', 'js/shared/ui.js', 'js/shared/image-viewer.js']) w.eval(fs.readFileSync(dir + f, 'utf8'));
const GM = w.GM;
let n = 0, failed = 0; const check = (name, ok) => { n++; if(!ok){ failed++; console.log('FAIL  ' + name); } };
const key = k => { const e = new w.KeyboardEvent('keydown', {key: k, bubbles: true, cancelable: true}); d.dispatchEvent(e); return e; };
let leaked = 0; d.addEventListener('keydown', () => { leaked++; });          // stands in for the player's seek / Esc handlers
const shown = () => d.querySelector('.image-viewer-img').getAttribute('src');

GM.imageViewer.open({images: ['/a.jpg', '/b.jpg', '/c.jpg'], index: 1, title: 'Band'});
check('opens on the chosen picture', shown() === '/b.jpg');
check('counter shows 2 / 3', d.querySelector('.image-viewer-count').textContent === '2 / 3');
check('it is a lightbox overlay the keybind layer knows', d.querySelector('.art-lightbox.image-viewer.show .art-lightbox-close'));
d.querySelector('.image-viewer-nav--next').click();
check('next chevron', shown() === '/c.jpg');
key('ArrowRight'); check('right arrow wraps to the first', shown() === '/a.jpg');
key('ArrowLeft'); check('left arrow wraps to the last', shown() === '/c.jpg');
key('Home'); check('Home', shown() === '/a.jpg');
d.querySelector('.image-viewer-nav--prev').click(); check('previous chevron', shown() === '/c.jpg');
check('arrow keys did not reach the player', leaked === 0);
key('Escape');
check('Esc closes it', !d.querySelector('.image-viewer'));
check('Esc did not reach the screen underneath', leaked === 0);

GM.imageViewer.open({images: ['/solo.jpg']});
check('one picture: no chevrons, no counter text', !d.querySelector('.image-viewer-nav') && d.querySelector('.image-viewer-count').textContent === '');
d.querySelector('.image-viewer-stage').click();
check('a click on the dark background closes it', !d.querySelector('.image-viewer'));

GM.imageViewer.open({images: ['/a.jpg', '/b.jpg']});
GM.imageViewer.open({images: ['/c.jpg']});
check('opening again replaces the viewer', d.querySelectorAll('.image-viewer').length === 1 && shown() === '/c.jpg');
d.querySelector('.image-viewer .art-lightbox-close').click();
check('close button', !d.querySelector('.image-viewer'));
key('ArrowRight'); check('keys are free again once closed', leaked === 1);

console.log(failed ? failed + ' of ' + n + ' viewer checks FAILED.' : 'All ' + n + ' viewer checks passed.');
process.exit(failed ? 1 : 0);
