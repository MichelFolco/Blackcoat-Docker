# Loudness normalization

Settings > Playback > "Loudness normalization" (on/off, this device) and "target loudness" (default -16 LUFS).

| Piece | Role |
|---|---|
| `app/loudness.py` | measures a file with `ffmpeg ... ebur128=peak=true` (integrated LUFS + true peak), keeps it in `data/loudness.db` keyed by path, size and mtime; one measurement per file even for simultaneous callers; a background queue for look-ahead |
| `app/routes/loudness.py` | `GET /api/tracks/{id}/loudness[?measure=false]`, `POST /api/loudness/warm {ids}` |
| `static/js/player.js` | `loudnessGainDb` (target - loudness, boost capped by the peak, range -24..+12 dB), `applyTrackLoudness` at each track start, `warmUpcomingLoudness` for the next 3 queue items |

How it behaves
- A track already measured gets its gain before the first sample. An unmeasured one plays at unity for the moment the measurement takes (about 1 to 4 s for a typical file), then moves to its gain in a quarter of a second. Look-ahead makes this rare during a queue; it shows mainly when you start a track straight from a list.
- After the gain sits a fast limiter (threshold -1.5 dB, ratio 20) that only catches the peaks a boost pushes over full scale.
- Fallback: without ffmpeg, or for a file that cannot be measured, the older live RMS meter (`startLoudnessMeter`) steers instead, with its old compressor settings.

Background pass over the library (0.72.1)
- `loudness.scan_start/scan_stop/scan_status`, endpoints `GET/POST /api/loudness/scan` and `POST /api/loudness/scan/auto`. One file at a time, ffmpeg below normal priority (Windows priority class, `nice` elsewhere), 0.4 s pause between files, stoppable (the file in hand finishes). Only files not measured yet and not known to be unmeasurable are done, so a later run does just what is new.
- The switch is stored in `data/loudness.db` (table `meta`, key `auto_scan`), not in config.json, so the Settings form cannot overwrite it. When on, `loudness.autostart()` (called from the app's startup) begins 90 s after start.
- A file that cannot be measured (silent, broken) is stored with an empty loudness and the same size and time; `failed()` is true until the file changes. A missing ffmpeg is never recorded as a file's failure.
- Settings > Playback shows `measured of library`, and the run's progress while it goes.

Album mode (0.73.0)
- Settings > Playback > track or album: `track` (every track to the target), `album` (one gain per album), `auto` (default: album while an album plays in order). Device-local (`gm.normalizeMode`).
- The album's loudness is the energy mean of its tracks' loudness weighted by their lengths, the peak is the highest peak (`loudness.album_loudness`). Lengths come from ffmpeg's header and are stored with each measurement (`duration` column, added to `data/loudness.db` automatically); a track measured before 0.73.0 has none and counts as 240 s.
- `GET /api/tracks/{id}/loudness?scope=album` never waits: `lufs` is null until every track of the album is measured (a file that cannot be measured does not hold it back); the missing tracks are queued in the background, and the next track of the album asks again.
- 'Plays in order' (player.js `sequentialAlbum`): the previous track played was on the same album, or the next queue item is. An album is the Navidrome album id, else album plus album artist.
- Playing in album mode, a track that already plays at its own gain moves to the album's gain over about half a second once the album is known.

Gotchas
- The Web Audio graph is needed for any of this (it is off by default on Android, see the switch's hint).
- Changing the file (retagging does not count unless the size or mtime changes) measures it again.
- `python tools/loudness_selftest.py` (real ffmpeg when installed), `python tools/player_loudness_smoke.py`.
