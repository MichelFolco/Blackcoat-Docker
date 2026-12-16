// Smoke test for the volume indicator (flashVolHud in static/js/player.js): it shows the level whenever it is asked to (the key handler
// and the wheel ask), whatever the player looks like, and goes away by itself. Cut out of the real file; jsdom (skipped without it).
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
} catch (_) { console.log('SKIPPED  player volume indicator smoke test (jsdom is not installed: npm install in tools/)'); process.exit(0); }

const source = fs.readFileSync(path.resolve(here, '..', 'static/js/player.js'), 'utf8').replace(/\r\n/g, '\n');
const a = source.indexOf('GM.flashVolume = ');
const b = source.indexOf("pVolume.addEventListener('input'", a);
if (a < 0 || b < 0) { console.log('FAIL  volume indicator code not found in player.js'); process.exit(1); }
const code = source.slice(a, b);

const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;
let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
w.GM = {};
w.pVolume = { value: '80' };
w.ICON_VOL_MUTE = '<i>mute</i>'; w.ICON_VOL_LOW = '<i>low</i>'; w.ICON_VOL_HIGH = '<i>high</i>';
w.eval(code);
const hud = w.document.querySelector('.vol-hud');
const num = () => hud.querySelector('.vol-hud-num').textContent;

check('the indicator is in the page, hidden at first', !!hud && !hud.classList.contains('show'));
check('GM.flashVolume is the entry point', typeof w.GM.flashVolume === 'function');
w.GM.flashVolume();
check('asked to flash: it shows the level', hud.classList.contains('show') && num() === '80%' && hud.querySelector('.vol-hud-bar > span').style.width === '80%');
check('...with the loud icon', hud.querySelector('.vol-hud-icon').innerHTML === '<i>high</i>');
w.pVolume.value = '30'; w.GM.flashVolume();
check('a new level replaces it (low icon under 50)', num() === '30%' && hud.querySelector('.vol-hud-icon').innerHTML === '<i>low</i>');
w.pVolume.value = '0'; w.GM.flashVolume();
check('zero shows the mute icon', num() === '0%' && hud.querySelector('.vol-hud-icon').innerHTML === '<i>mute</i>');
const fnStart = source.indexOf('function flashVolHud'), fnText = source.slice(fnStart, source.indexOf('\n}\n', fnStart));
check('it needs no particular player state (no collapsed, phone or visibility condition)', !/minimized|isMobileViewport|offsetParent|return;/.test(fnText), fnText.slice(0, 120));
await new Promise(r => setTimeout(r, 1500));
check('it goes away by itself', !hud.classList.contains('show'));

console.log(failures ? `${failures} of ${checks} checks FAILED` : `ok    player volume indicator smoke test (${checks} checks)`);
process.exit(failures ? 1 : 0);
