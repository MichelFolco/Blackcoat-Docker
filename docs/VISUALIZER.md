# Visualizer

Full-screen Now Playing view with an optional lyrics layer. Files: `static/js/visualizer.js`, `static/css/visualizer.css`,
`GM.lyrics.layer` in `static/js/details/lyrics.js`, `GET /api/artists/origin`.

## Phases

| # | Scope | State |
|---|---|---|
| 1 | Overlay shell: metadata (cover; lines: title, artist, Album (yyyy), album-artist flag / country / area), controls, browser full screen, wake lock, idle hide, entry points (player buttons, `v`), Esc and Back | done (0.78.0) |
| 1b | Lyrics layer: `l` toggles, synced highlight, mouse click seeks, no timing controls | done (0.78.0) |
| 2 | Audio tap: Web Audio graph on demand (`GM.audioTap` in `player.js`), analyser after gain and compressor, canvas Spectrum visual tinted from the cover, FPS cap, Ambient fallback on Android | done (0.79.0) |
| 3 | Butterchurn (Milkdrop) visual: bundled in `static/vendor/butterchurn` with licence notices, lazy-loaded, preset change per track and every 40 s with blending, next-preset button and `b`, not offered with reduced motion | done (0.80.0) |
| 3b | Artist slideshow backdrop and logo (top left) from the artist's folder | done (0.80.0) |
| 4 | Settings (Appearance > Visualizer) and accessibility pass | done (0.81.0) |

## Rules

- The flag, country and area are always the album artist's.
- The layout is the same with or without lyrics: the info block sits at the bottom, with the cover on its left sized (in `visualizer.js`, `fitCover`) to the height of the text lines; the lyrics fill the space above it.
- Line order is fixed: title, artist, `Album (yyyy)`, then flag + country + area (own line). No track-number caption.
- A last row holds the play count (`n plays`), the stars and the heart. The stars and heart press the player bar's own controls (same rate / clear / favorite saving) and repaint from the `gm:track-extras` event.
- Play/pause is the standard `.ui-icon-btn.p-playpause`, state set with `GM.controls.setPlayPauseState`; only its size is set in `visualizer.css`.
- Esc is handled in `keybinds.js` (`.viz-screen.show`, `.viz-close`); leaving browser full screen by any way but the button closes the screen.
- One history entry while open, so the phone's Back closes it.
- `l` inside the screen toggles the lyrics layer; elsewhere it opens the Lyrics screen.
- Visuals: `modes()` in `visualizer.js` lists what is available (`spectrum`, `ambient`; only `ambient` without the tap). Phase 3 adds a mode to that list.
- The graph built for the visualizer with normalization off is `tapOnly`: unity gain, pass-through compressor, no loudness requests, until normalization is switched on.
- Frame cap: `gm.viz.fps` (30 or 60); default 30 on touch devices, with reduced motion or with transparency effects off.
- Artist pictures: `GET /api/artists/pictures` (folder.jpg, backdrops, thumb, clear art, other .webp; never logo.png or banner.png). The slideshow rests while Milkdrop runs (it covers the backdrop); the logo stays.
- Milkdrop: `GM.audioTap.node()` (the compressor) feeds Butterchurn's own analysers. Upgrade by replacing the two files in `static/vendor/butterchurn`.

## Device settings (localStorage, applied at once)

| Key | Values | Default |
|---|---|---|
| `gm.viz.mode` | `spectrum`, `milkdrop`, `ambient` | first available; `ambient` when calm |
| `gm.viz.presetSec` | seconds between Milkdrop presets, `0` = track change only | 40 |
| `gm.viz.fps` | `30`, `60`, other = auto | 30 on touch, calm or no-transparency, else 60 |
| `gm.viz.calm` | `1`, `0`, unset = system setting | system |
| `gm.viz.pictures`, `gm.viz.logo` | `0` = off | on |
| `gm.viz.lyrics` | `1` = lyrics layer on | off |

The Devices feature has no watch-only playback state (the "another device is answering" text belongs to the Identify session), so there is nothing to add there: the screen opens only for the track this device plays.
