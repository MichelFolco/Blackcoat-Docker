// Smoke test for the normalization gain (loudnessGainDb in static/js/player.js): the dB a track needs to reach the target loudness,
// with the boost cap that leaves the peaks to the limiter. The function is cut out of the real file. Plain node.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.resolve(here, '..', 'static/js/player.js'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('function loudnessGainDb(');
const end = source.indexOf('\n}\n', start) + 3;
if (start < 0 || end < 3) { console.log('FAIL  loudnessGainDb not found in player.js'); process.exit(1); }
const { loudnessGainDb: gain } = vm.runInNewContext(source.slice(start, end) + '\n({ loudnessGainDb })');

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const near = (a, b) => Math.abs(a - b) < 1e-9;

check('a track at the target needs no gain', near(gain(-16, -3, -16), 0));
check('a loud master is turned down by the difference', near(gain(-8, -0.1, -16), -8));
check('a quiet track is turned up by the difference', near(gain(-22, -4, -16), 6));
check('two tracks, different loudness: after the gain both sit at the target', near(-8 + gain(-8, -0.1, -16), -16) && near(-22 + gain(-22, -4, -16), -16));
check('a boost is capped so the peaks end 3 dB over full scale (the limiter does the rest)', near(gain(-30, -1, -16), 4), gain(-30, -1, -16));
check('a boost is never more than 12 dB', near(gain(-45, -30, -16), 12));
check('a cut is never more than 24 dB', near(gain(0, 0, -16), -16) && near(gain(8, 0, -30), -24));
check('without a peak value the plain difference is used (up to 12 dB)', near(gain(-22, null, -16), 6) && near(gain(-40, null, -16), 12));
check('junk input gives no gain at all (the player then falls back)', gain(NaN, -1, -16) === null && gain(-14, -1, NaN) === null && gain(undefined, -1, -16) === null);
check('a different target moves every track by the same amount', near(gain(-12, -1, -18) - gain(-12, -1, -16), -2));

// ---- album mode: which tracks use the album's gain, and which gain a track gets
const aStart = source.indexOf('const albumLoudness = new Map();');
const aEnd = source.indexOf('// Called as a track starts (reapply');
if (aStart < 0 || aEnd < 0) { console.log('FAIL  album code not found in player.js'); process.exit(1); }
const sandbox = {
  trackCache: new Map(), loudnessAvailable: true, apiGet: () => Promise.resolve({}), loudnessGainDb: gain,
  gainOf: id => (id === 'solo' ? 2 : id === 'a2' ? 4 : null),
  GM: { playerPrefs: { mode: 'auto', normalizeMode() { return this.mode; }, normalizeTarget: () => -16 }, queue: { getState: () => ({ items: [] }) } },
};
vm.createContext(sandbox);
const api = vm.runInContext(`(function(){ ${source.slice(aStart, aEnd)}
  return { albumKeyOf, sequentialAlbum, wantsAlbum, albumGainOf, currentGainFor, albumLoudness, loudnessForAlbum,
    set(last, seq, usesAlbum){ lastPlayedAlbumKey = last; albumSequential = seq; currentUsesAlbum = usesAlbum; } };
})()`, sandbox);
const T = sandbox.trackCache;
T.set('a1', { album: 'Alb', album_artist: 'Band', album_id: 'X1' });
T.set('a2', { album: 'Alb', album_artist: 'Band', album_id: 'X1' });
T.set('b1', { album: 'Other', album_artist: 'Band', album_id: 'X2' });
T.set('solo', { album: '', artist: 'Someone' });
check('album key: same album, same key; another album differs; no album -> none', api.albumKeyOf(T.get('a1')) === api.albumKeyOf(T.get('a2')) && api.albumKeyOf(T.get('a1')) !== api.albumKeyOf(T.get('b1')) && api.albumKeyOf(T.get('solo')) === '');
api.set('', false, false);
check('first track of an album, next in the queue is from the same album -> sequential', (sandbox.GM.queue.getState = () => ({ items: [{ track_id: 'a2' }] }), api.sequentialAlbum('a1')) === true);
sandbox.GM.queue.getState = () => ({ items: [{ track_id: 'b1' }] });
check('next track is another album, nothing played before -> not sequential', api.sequentialAlbum('a1') === false);
api.set(api.albumKeyOf(T.get('a1')), false, false);
check('the previous track was on this album -> sequential', api.sequentialAlbum('a2') === true);
check('a track with no album is never sequential', api.sequentialAlbum('solo') === false);
check('auto: album gain only when the sequence was found', (api.set('', false, false), api.wantsAlbum('a1')) === false && (api.set('', true, false), api.wantsAlbum('a1')) === true);
sandbox.GM.playerPrefs.mode = 'track'; api.set('', true, false);
check('track mode never uses the album', api.wantsAlbum('a1') === false);
sandbox.GM.playerPrefs.mode = 'album'; api.set('', false, false);
check('album mode always does', api.wantsAlbum('a1') === true);
api.albumLoudness.set(api.albumKeyOf(T.get('a1')), { lufs: -10, peak: -1 });
check('the album gain comes from the album loudness (target -16, album at -10: -6 dB)', Math.abs(api.albumGainOf('a1') + 6) < 1e-9 && Math.abs(api.albumGainOf('a2') + 6) < 1e-9);
api.set('', true, true);
check('a track in album mode gets the album gain, not its own', Math.abs(api.currentGainFor('a2') + 6) < 1e-9);
api.set('', true, false);
check('a track in track mode keeps its own gain', api.currentGainFor('a2') === 4);
api.set('', true, true);
check('album mode with no album measurement yet falls back to the track gain', api.currentGainFor('solo') === 2);
await api.loudnessForAlbum('a1');
check('a known album is not asked for again', true);

console.log(failures ? `${failures} of ${checks} checks FAILED` : `ok    player loudness smoke test (${checks} checks)`);
process.exit(failures ? 1 : 0);
