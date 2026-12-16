// Smoke test for GM.albumName (static/js/shared/core.js): an album name without its pressing, checked against the same cases as its
// Python twin (app/display_names.py, tools/fixtures/album_names.json). The function is cut out of the real file. Plain node.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.resolve(here, '..', 'static/js/shared/core.js'), 'utf8').replace(/\r\n/g, '\n');
const a = source.indexOf('const PRESSING = ');
const b = source.indexOf('// "Album (yyyy)" caption');
if (a < 0 || b < 0) { console.log('FAIL  albumName not found in core.js'); process.exit(1); }
const GM = {};
vm.runInNewContext(source.slice(a, b), { GM });
const cases = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'album_names.json'), 'utf8'));

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
for (const [input, expected] of cases) check(`"${input}" -> "${expected}"`, GM.albumName(input) === expected, GM.albumName(input));
check('missing names are empty, not "undefined"', GM.albumName(undefined) === '' && GM.albumName(null) === '');

console.log(failures ? `${failures} of ${checks} checks FAILED` : `ok    album name smoke test (${checks} checks)`);
process.exit(failures ? 1 : 0);
