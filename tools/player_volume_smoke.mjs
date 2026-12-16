// Smoke test for the volume control: the position -> gain curve (volGain, volPos in static/js/player.js) and the key bindings for
// the volume (static/js/keybinds.js). The two curve lines are cut out of the real file, so the test follows the code. Plain node.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = f => fs.readFileSync(path.resolve(here, '..', f), 'utf8').replace(/\r\n/g, '\n');
let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };

const player = read('static/js/player.js');
const lines = ['const volGain =', 'const volPos ='].map(p => player.split('\n').find(l => l.startsWith(p)));
if (lines.some(l => !l)) { console.log('FAIL  volGain / volPos not found in player.js'); process.exit(1); }
const { volGain, volPos } = vm.runInNewContext(lines.join('\n') + '\n({ volGain, volPos })');

check('0 is silent and 100 is full', volGain(0) === 0 && volGain(100) === 1);
check('the middle of the bar is a quarter of the gain (squared curve)', Math.abs(volGain(50) - 0.25) < 1e-9);
check('position -> gain -> position is lossless for every step', Array.from({ length: 101 }, (_, i) => i).every(i => volPos(volGain(i)) === i));
check('every step is louder than the one before', Array.from({ length: 100 }, (_, i) => volGain(i + 1) > volGain(i)).every(Boolean));
check('out-of-range and junk input is clamped', volGain(-5) === 0 && volGain(500) === 1 && volGain('x') === 0 && volPos(2) === 100);
const lowStep = volGain(11) - volGain(10), highStep = volGain(91) - volGain(90);
check('a step at the quiet end changes the gain ten times less than one at the loud end', highStep / lowStep > 8, { lowStep, highStep });
check('a saved volume of the old linear kind (0.8) still lands on a sensible position', volPos(0.8) === 89);

const kb = read('static/js/keybinds.js');
const act = id => { const m = kb.match(new RegExp(`id: '${id}'[^}]*default: '([^']*)'`)); return m && m[1]; };
check('Up and Down are the normal volume keys', act('player.volup') === 'arrowup' && act('player.voldown') === 'arrowdown');
check('Shift+Up and Shift+Down are the fine volume keys', act('player.volupfine') === 'shift+arrowup' && act('player.voldownfine') === 'shift+arrowdown');
const defaults = [...kb.matchAll(/default: '([^']+)'/g)].map(m => m[1]);
check('no default key is bound twice', new Set(defaults).size === defaults.length, defaults.filter((d, i) => defaults.indexOf(d) !== i));
check('the player handles all four volume actions', ['player.volup', 'player.voldown', 'player.volupfine', 'player.voldownfine'].every(id => player.includes(`case '${id}'`)));

console.log(failures ? `${failures} of ${checks} checks FAILED` : `ok    player volume smoke test (${checks} checks)`);
process.exit(failures ? 1 : 0);
