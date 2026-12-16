# Now playing toast

Settings > Playback > "Now playing toast over games (this PC)". Shows cover, title, album (year) and artist for 5 seconds when a track starts, in the bottom-right corner of the work area.

| Piece | Role |
|---|---|
| `app/now_playing_toast.py` | the window: tkinter on its own thread, Pillow for the cover; topmost, no focus, click-through, fades out |
| `app/routes/now_playing.py` | `GET /api/now-playing/status`, `POST /toast` (`{track_id}`: the server looks up the track and its cover), `POST /test` |
| `static/js/settings.js` | the device-local switch (`gm.nowPlayingToast`) and `GM.nowPlayingToast.notify(id)` |
| `static/js/player.js` | calls `notify` once playback of a requested track has started (not when the page restores the last track) |

Gotchas
- The window belongs to the server process, so the routes accept only a browser on the same PC (loopback address). A phone playing music never triggers it; the switch is greyed out, with the reason, in any other browser.
- Exclusive full-screen games own the display: nothing can be drawn over them. Windowed and borderless windowed (most Steam games) work. The toast re-asserts its topmost position every half second while shown.
- Windows only. `python tools/now_playing_toast_selftest.py` covers the text, the guard and the routes; the window itself is checked with the test button.

## Look (0.74.0)
Amber accent (#e8a33d), the Queue tab's caption fonts: track in Barlow Condensed Bold, artist and album in IBM Plex Mono Regular. The two TTF files are in `app/assets/fonts` (made from the Fontsource WOFF files, SIL Open Font License, licences beside them) and are loaded for the process only (`AddFontResourceExW`, FR_PRIVATE); if that fails Segoe UI Semibold and Consolas stand in. The in-app toasts (`GM.ui.toast`) use the same card on desktop: `static/css/components.css`, `ui.toast` in `static/js/shared/ui.js`. The kicker comes from `opts.source` or, by default, from the file that raised the toast (`TOAST_SOURCES`, read from the stack).
