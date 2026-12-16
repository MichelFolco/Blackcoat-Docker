// Smoke test for the toast card (static/js/shared/ui.js): where the kicker comes from (the file that raised the toast) and how a
// message is split into title and detail. The helpers are cut out of the real file. Plain node.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.resolve(here, '..', 'static/js/shared/ui.js'), 'utf8').replace(/\r\n/g, '\n');
const a = source.indexOf('const TOAST_SOURCES = [');
const b = source.indexOf('ui.toast = (message');
if (a < 0 || b < 0) { console.log('FAIL  toast helpers not found in ui.js'); process.exit(1); }
const { toastSource, splitToast } = vm.runInNewContext(`(function(){ ${source.slice(a, b)}; return { toastSource, splitToast }; })()`);

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const chrome = f => `Error\n    at ui.toast (http://localhost:8000/static/js/shared/ui.js?v=3:300:20)\n    at doIt (http://localhost:8000/static/${f}.js?v=3:12:5)\n    at HTMLButtonElement.<anonymous> (http://localhost:8000/static/js/other.js:1:1)`;
const firefox = f => `toast@http://localhost:8000/static/js/shared/ui.js?v=3:300:20\ndoIt@http://localhost:8000/static/${f}.js?v=3:12:5\n`;

const cases = {
  'js/library-sync': 'Library', 'js/beets-settings': 'Beets', 'js/identify': 'Beets', 'js/downloads': 'Downloads', 'views/downloads': 'Downloads',
  'js/nomatch-browser': 'Downloads', 'js/player': 'Player', 'js/queue': 'Queue', 'js/queue-panel': 'Queue', 'views/playlists': 'Playlists',
  'js/shared/playlist-picker': 'Playlists', 'js/details/album': 'Albums', 'views/albums': 'Albums', 'js/details/artist': 'Artists',
  'views/artists': 'Artists', 'js/details/lyrics': 'Lyrics', 'views/rules': 'Rules', 'js/settings': 'Settings', 'js/library-edit-mode': 'Library',
  'views/styleguide': '', 'js/something-new': '',
};
for (const [file, label] of Object.entries(cases)) {
  check(`kicker for ${file}: "${label}" (Chrome stack)`, toastSource(chrome(file)) === label, toastSource(chrome(file)));
  check(`kicker for ${file}: "${label}" (Firefox stack)`, toastSource(firefox(file)) === label, toastSource(firefox(file)));
}
check('no stack, no kicker', toastSource('') === '' && toastSource(undefined) === '');

const s1 = splitToast('Saved.', '', '');
check('a short message is the title alone', s1.title === 'Saved.' && s1.detail === '');
const s2 = splitToast('Moved 3 files.\nbeets could not add them: x', '', '');
check('the first line is the title, the rest the detail', s2.title === 'Moved 3 files.' && s2.detail === 'beets could not add them: x' && s2.sep === '\n');
const long = 'Import finished. Navidrome is scanning; the library updates when it is done.';
const s3 = splitToast(long, '', '');
check('a long message splits after its first sentence', s3.title === 'Import finished.' && s3.detail.startsWith('Navidrome is scanning'), s3);
check('title and separator rebuild the original message (the phone shows it as before)', s3.title + s3.sep + s3.detail === long);
const s4 = splitToast('whatever', 'Library updated', '3 albums added.');
check('an explicit title and detail win', s4.title === 'Library updated' && s4.detail === '3 albums added.');
check('a long message without a sentence break stays whole', splitToast('x'.repeat(80), '', '').detail === '');
check('empty and missing messages do not break it', splitToast('', '', '').title === '' && splitToast(undefined, '', '').title === '');

console.log(failures ? `${failures} of ${checks} checks FAILED` : `ok    toast smoke test (${checks} checks)`);
process.exit(failures ? 1 : 0);
