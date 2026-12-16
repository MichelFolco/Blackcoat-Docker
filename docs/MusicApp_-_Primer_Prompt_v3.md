---
title: MusicApp - Primer Prompt
version: 3.2.0
app_version: 0.39.0
date: 2026-10-02
tags:
  - MusicApp
  - PromptLibrary
---

[[MusicApp]]

# Project conventions — Blackcoat (a.k.a. ExoTau)

Paste this as the first message of a new thread. It describes the app as of **0.39.0** (2026-10-02). Where this document and the uploaded project files disagree, the files win.

## 0 Revision history

| Version | Date | Change |
|---|---|---|
| 3.2.0 | 2026-10-02 | Updated to app 0.39.0: tray launcher rewrite, app icons (new §9.11). |
| 3.1.0 | 2026-10-02 | Updated to app 0.38.0: Playlists tab redesign (new §9.10). |
| 3.0.1 | 2026-10-01 | Updated to app 0.37.1: phone Now Playing sheet frame, Library replace wipes history. |
| 3.0.0 | 2026-10-01 | Updated to app 0.37.0. Added entity links (artist, album, genre), the artist detail screen, genre pills in Now Playing, add-to-queue confirmation, queue panel controls and history clearing. |
| 2.0.0 | 2026-09-30 | Updated to app 0.33.1. Corrected view paths. Added selection model, popup keyboard navigation, detail screens, rating picker, busy buttons, keybind catalogue and migration, now-playing persistence, persistence key table, backend map, new bug classes, known gaps. |
| 1.0.0 | 2026-09-28 | Initial primer. |

## 1 Purpose and ground rules

You are working on a music library manager with a Navidrome backend and a vanilla JS / HTML / CSS frontend. Follow these conventions exactly. The "official look" is enforced by shared components, tokens and CSS classes, **not** by ad-hoc markup. Before writing any styling or markup, check whether a shared class or helper already exists.

## 2 Project at a glance

### 2.1 Stack and running

- Backend: Python, FastAPI, Pydantic 2, mutagen, ruamel.yaml (`requirements.txt`). Frontend: no framework, no build step.
- Run: `Blackcoat.bat` (tray icon, no console; wraps `tray_launcher.py`). Debug: `Blackcoat_Console.bat` (`python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8005`). See 9.11.
- `static/` is mounted at **`/assets`**. A file at `static/js/player.js` is served as `/assets/js/player.js`; a view at `static/views/albums.js` is `/assets/views/albums.js`.
- The app version lives in **`VERSION`** (single source of truth, read by `GET /api/version`; first line only). Changelog: `MusicApp CHANGELOG.md` (newest first).
- Config: `config.json` (template `config.example.json`): `music_root`, `backup_root`, `extensions`, Navidrome URL/credentials/db path, discovery floors, `dj_provider`, library-sync arguments.

### 2.2 Sections of the app

Tabs, in nav order: **Albums, Artists, Library** (the Genre Manager; route `#genres`), **Downloads, Playlists**. Also: Settings modal, Queue drawer, Rule List (under Library tools), mobile Now Playing sheet, and a developer reference at `#styleguide` (not in the nav).

## 3 Frontend structure

- **`static/index.html`** — single page. Shell markup (header, nav tray, bottom tab bar `#bottomTabBar`, player bar `#playerBar`, art lightbox, all modals and drawers), the Library view inline (`#view-genres`), and `<div id="view-root">` for routed views.
- **`static/js/`** — classic scripts, loaded in this order: `shared/core.js`, `shared/ui.js`, `shared/controls.js`, `shared/detail.js`, `details/album.js`, `api.js`, `queue.js`, `view-state.js`, `state.js`, `filter-bar.js`, `table.js`, `genre-edit.js`, `selection-actions.js`, `player.js`, `shared/player-bridge.js`, `queue-panel.js`, `detail-panel.js`, `genre-panel.js`, `rule-list.js`, `settings.js`, `keybinds.js`, `init.js`. Then `router.js` as an ES module. Load order matters (see 12.4). `combos.js` (facet-narrowed option lists) is part of the Library filter layer.
- **`static/js/shared/`** — `core.js` (`GM.h`, `GM.escapeHtml`, `GM.api`, `GM.trackTitle`, `GM.displayArtist`, `GM.bp`, `GM.isMobile`), `ui.js` (`GM.ui.*`), `controls.js` (`GM.controls.*`), `detail.js` (`GM.detail` and `GM.entityLink`), `player-bridge.js` (`GM.player`).
- **`static/js/details/`** — one classic script per detail-screen kind (`album.js`, `artist.js`).
- **`static/views/`** — one ES module per routed view: `albums.js`, `artists.js`, `downloads.js`, `playlists.js`, `rules.js`, `rule-editor.js`, `styleguide.js`, plus `_shared.js` (`createFilterField`). Every view exports `mount(root)` and `unmount()`, and builds its layout with `GM.ui.page(root, { title, subtitle, toolbar })`. Registered in `VIEWS` in `router.js`.
- **`static/css/`** — `tokens.css` (design tokens only), `base.css` (reset, page defaults), `components.css` (shared primitives: buttons, modals, drawers, tables, toasts, suggest popup, queue panel, player controls, rating and heart, busy state), `shell.css` (header, nav, player bar, lightbox, page scaffold, **detail screens**), `views/<name>.css` (lazily loaded per view).
- **`app/`** — FastAPI backend (see 11).
- **`docs/`** — `DESIGN_SYSTEM.md`, `QUEUE_DESIGN.md`, `DETAIL_VIEWS.md`. Read the relevant one before changing that area.

## 4 Where to look for what

| Need | Look here |
|---|---|
| A color, spacing, font, size, z-index | `tokens.css`. Use `var(--token)`, never hard-code. |
| A button, input, chip, modal, drawer, toast, popover | `components.css` and `GM.ui.*` (`button`, `iconButton`, `toolbarButton`, `chip(s)`, `modal`, `drawer`, `confirm`, `prompt`, `toast`, `popover`, `emptyState`, `icons`). |
| Page scaffold (title, toolbar, body) | `GM.ui.page(root, {…})`, `GM.ui.filterToolbar`. |
| Heart, stars, play/pause look and state | `.p-favorite`, `.p-rating`, `.p-playpause` in `components.css`. Markup: `GM.controls.favoriteButtonHTML()`, `ratingHTML()`, `ratingSummaryHTML()`, `playPauseButtonHTML()`. State: `setFavoriteState`, `setRatingState`, `setPlayPauseState`. |
| A compact rating that edits on click | `GM.controls.ratingPicker({rating, onChange})` (see 9.4). |
| Selection ribbon and four-state box | `GM.ui.selectionBar`, `GM.ui.selectionBox` (see 9.1). |
| Keyboard navigation of a popup list | `GM.ui.listNav` (see 9.2). |
| A full-screen detail view of an object | `GM.detail` (see 9.3, `docs/DETAIL_VIEWS.md`). |
| A caption that names an artist, album or genre | `GM.entityLink.artist/album/genre/trackArtist/trackAlbum` (see 9.8). Never hand-roll the markup. |
| Filter bar with pills and suggest popup | `filter-bar.js` (Library) or `views/_shared.js::createFilterField` (Albums, Artists, rule editor). |
| Pagination | `GM.ui.pagination({ onPageChange, onPageSizeChange, defaultPageSize })` → `{ el, setState({ total, page, pageSize }) }`. |
| Keyboard shortcuts | `keybinds.js` (catalogue, defaults, migration). Dispatch in `init.js` and `player.js`. |
| Track metadata and filtering logic | `app/navidrome_reader.py`. |
| API endpoints | `app/routes/*.py`, all prefixed `/api/`. |
| Navidrome specifics (auth, Subsonic, SQL for path) | `app/navidrome_client.py`. |
| Per-device UI persistence | `view-state.js` (schema-driven; add one line to persist a setting). |

## 5 Design rules

- **Tokens.** Colors, type, spacing, sizing, radii, layering, motion are tokens. If a value is missing, add a token. Exception: a `data:` URI (for example the select-box glyphs) cannot read CSS variables, so its stroke colors repeat the token values; note this in a comment.
- **Breakpoints:** `--bp-tablet: 700px` (mobile layout), `--bp-phone: 560px` (modals and drawers go full-screen). Exported to JS as `GM.bp`; `GM.isMobile()`.
- **Reuse.** Buttons are `.ui-btn` / `.ui-icon-btn` with tone (`--primary`, `--soft`, `--danger`, `--danger-solid`, `--positive`, `--muted`, `--ghost`), size `--sm`, `--mono`, `--caps`, `--hover-danger`, `--attach-right`, state `.is-active`. Do not create a new button class.
- **Palette is fixed:** amber = primary accent, teal = secondary/hover, green = on/success, red = destructive/error, pink = favorite-hover. Pills: artist = amber, album = green, genre = teal. No new accent colors.
- **Player controls are public.** Any view can use `.p-favorite` / `.p-rating` / `.p-playpause`; layout is the caller's job, visuals come from `components.css`.
- **Glass.** Panels use `--glass-fill-*` / `--glass-blur-*`. The debug toggle `body.no-transparency` (`gm.disableTransparency`) must have a solid fallback for any new glass surface.
- **Layering (`--z-*`):** sticky < dropdown < toolbar (35) < header (36) < **detail (37)** < player (40) < tab bar (41) < drawer (55) < nav < modal (1000) < modal-danger < lightbox < toast. Detail screens sit *under* the player and tab bar on purpose.
- **Busy buttons.** A button doing work keeps its label and gets `.is-busy` plus `aria-busy="true"`: a thin indeterminate bar runs along its bottom edge. Never swap the label for a "Working…" caption. Used by Commit, rule Apply, library reload.
- **Detail-screen look** equals the Now Playing sheet: dark frosted scrim, warm top glow, blurred cover bloom, framed cover, centered mono kicker, glass cards. It is implemented once in `shell.css`; providers add no CSS for the shared parts.
- **Scroll lock is keyed:** `GM.ui.scrollLock.on('your-key')` / `.off('your-key')` around any modal, drawer, lightbox or detail screen.
- **No inline styles** for anything a token or class covers. Inline `style` only for runtime-computed positioning or custom properties (for example `--detail-bottom-inset`).
- **Mobile.** The phone player is a dock (`.player-bar.minimized`) that expands to the Now Playing sheet. Test any new full-screen UI against the dock and the floating tab bar (they overlap the bottom of the screen).

## 6 Code style

- ES modules for views (`import`/`export`); classic IIFE-style scripts for the shared layer (they attach to `window.GM`). Follow whichever the file you edit already uses.
- No frameworks, no build step. Vanilla JS, HTML, CSS.
- Comments explain *why*, not *what*, and match the existing density (high on non-obvious decisions).
- Backend: type hints, `from __future__ import annotations`, docstrings that explain reasoning.
- **Line endings:** most files use CRLF. Preserve each file's existing endings; a search/replace tool that assumes LF will fail to match.

## 7 Process and deliverables

- **Plan first, code second.** On "no code yet", produce a plan and wait for confirmation.
- **Ask for the actual file** if you have not seen it. Ask for raw data (API payloads, console errors, network requests) instead of working from symptoms.
- **One small, verified change at a time.** Do not batch unrelated fixes into one dump.
- **Deliver a zip** of the whole project with the correct file structure (not changed files only).
- **Each delivery** bumps `VERSION` and adds a `MusicApp CHANGELOG.md` entry at the top: newest first, one or two lines per update, grouped Added / Changed / Fixed.
- **Numbering:** SemVer 2.0.0 versions, ISO 8601 dates.
- **Writing style:** formal technical-writer tone, clear and to the point. No long intros, no praise openers. Audience: an intermediate vibe-coder who can read code but may not know why something is odd. One short explanation per concept, focused on the gotcha. Flag only the one thing most likely to bite.
- When in doubt about the look: `components.css` and `tokens.css`. About behavior: `navidrome_reader.py` (data) and the relevant `static/js/*.js` file (logic).

## 8 Runtime model

### 8.1 State

- **Client page state** (`state.js`): `filters` (search and pills), `currentPage`, `PAGE_SIZE` (must stay `let`), `sortKey`/`sortDir`, `selected` (Set of track ids), `isolateSelected`, `pending` (staged genre edits), `trackCache` (Map id → track dict), `currentPageIds`, `totalMatching`. Module-scope `let`/`const`, shared across classic scripts.
- **Cross-script scalars** are assigned to `window` at the top of the owning file (`window.currentTrackId`, `isPlaying`, `shuffleEnabled`, `repeatMode` in `player.js`). This avoids TDZ errors when one classic script reads another's `let` before it finishes evaluating.
- **Backend queue** is served by `GM.queue` (`queue.js`): `getState()` → `{ current, items, autoplay, shuffle, revision }`; `subscribe(fn)` fires immediately, then on every change; `add`, `playNext`, `replace`, `playNow`, `advance`, `clear({history})`, `confirmAdd(what)`. Design: `docs/QUEUE_DESIGN.md`.
- **Server cache** `_CACHE` in `navidrome_reader.py`: populated at startup and after scans/commits. Read endpoints never hit SQL per request. Only `path` and `album_artist` come from direct SQL (see `get_paths_from_db`).

### 8.2 Routing

`router.js` maps the hash to `VIEWS`. `document.body.dataset.view` names the active view. `GM.router` exposes `getCurrentView`, `getLastView`, `navigateLastView`. The previous view is kept in `sessionStorage` (`gm.lastView`) so "last screen" works after a reload. The detail screen closes on `hashchange`.

### 8.3 Event bus

- **`gm:keybind`**: `keybinds.js` dispatches `CustomEvent('gm:keybind', { detail: { id, action } })` on `document` for every matched shortcut. Listeners: `player.js` (`player.*`), `init.js` (`ui.*`, including `ui.queue`). **Never add a global keydown listener**; listen for `gm:keybind` and switch on `detail.id`.
- **Overlays:** `.modal-overlay`, `.ui-drawer-overlay`, `.art-lightbox` and `.detail-screen` count as overlays. Esc closes the topmost through its own close button (so cleanup runs). Navigation actions (`ui.*`) close all overlays first; other shortcuts pass through.
- **Typing guard:** plain keys are ignored while a text field has focus. A combo with Ctrl/Alt/Meta is honored only for actions flagged `allowInText` (`ui.lastView`, `ui.settings`, `ui.focusSearch`).

### 8.4 Filters

- Two filter systems, **separate**: the Library's live filter is the `filters` object in `state.js` (driven by `filter-bar.js`, consumed by `table.js`); everything else (rule editor, Albums, Artists) uses `createFilterField()` with its own draft state.
- Pills AND together. Suggestions only offer values that still match every pill. The suggest popup has category headers (Genres, Artists, Albums) that expand into a full list.

### 8.5 Pagination

`GM.ui.pagination` is the only implementation. The view owns the current page; `setState({ total, page, pageSize })` updates the UI.

### 8.6 The player

- One `<audio>`; all transport goes through `playerAudio` in `player.js`. Next/Prev/auto-advance use `GM.queue.advance()` and a client-side `queueHistory` back-stack.
- **Boot restore:** the queue's `current` item is restored paused. `playerAudio.src` is set (duration loads), `.play()` is not called, no scrobble fires until the user plays past the threshold. **The saved position is restored too** (see 9.7).
- Scrobbling fires twice per listen: `now_playing: true` at start, `false` once the listened-enough threshold is hit (`hasScrobbled` guard).
- Public bridge `GM.player`: `play(track, {queue, context, source})`, `startTrack`, `playNext`, `addToQueue`, `currentId`, `isPlaying`, `refresh()`.
- **Phone player = the dock only** (no Now Playing sheet since 0.70.23; no cover since 0.70.25). Since 0.70.32 the dock bar (`#playerBar`) is the `player` panel of one stack (`queue-panel.js`, `GM.queueTray`) with QUEUE STATS, NOW PLAYING and UP NEXT; any panel, the player included, can be dragged (grip) into any order (`trayOrder`). Closed, the stack shows the player and the pinned panels (`trayPinned`, pin left of each header's chevron); the tab on its top edge (and Q) opens the drawer with every panel. The stack sits at `--z-player` (detail screens open under it) and publishes `--player-stack-h` (closed height) for page padding and the detail spacer. The dock: a current-track card (title, then `Artist · Album (yyyy)`; only the artist and the album are tappable and open their screens, the background does nothing; a long line slides its inner `.p-scroll` span, the box clips), progress line, bare-glyph clusters left (Auto DJ, repeat, shuffle) and right (add to playlist, details), and the standard `#pMiniPlayPause` between previous and next. Pinned panels drop their header while the drawer is closed; only a header's chevron and caption fold the panel. The Now Playing padlock locks the slideshow per mode (`artSlideshow` open, `artSlideshowFolded` folded): a locked one carries the kind of picture over to the next track. Now Playing in the stack: folded = banner and logo slideshow (none: the artist's name in plain text), open = cover and artist pictures without the logo.
- **Phone player drawer (0.70.24-0.70.26)**: no Queue page and no Queue tab on the phone. The dock's tab or the Q key (`ui.queue` in `init.js`) toggles `GM.queueTray` (`queue-panel.js`, `mount(host, null, {tray:true})`): an overlay (z `--z-tray` 37: above the tabs, which stay usable; below the detail screens, `--z-detail` 38; no scrim) of collapsible panels QUEUE STATS, NOW PLAYING, UP NEXT, each with a grip to drag it into another order (`queue.trayOrder`, `queue.upCollapsed` in view-state). NOW PLAYING: static caption, one slideshow that follows the dock's captions (track: banner, album: cover, artist: logo, falling back to the artist folder's pictures, then the cover); open it fills the width with the genre pills under it and does nothing when pressed; folded it is the same slideshow as a 72px strip (`--q-slide-h`). UP NEXT: its header always carries shuffle, repeat (they press and mirror the player's own buttons), Auto DJ and clear (active = amber glyph only); folded it shows the next track's card. Space: the other panels take what they need, UP NEXT takes the rest and shrinks first (down to header + one row, then the column scrolls); its list scrolls inside it; with UP NEXT open the drawer is full height (`.has-up-open`). The last panel rests on the dock's top edge. `#queue` on a phone redirects to the last view and opens the drawer; desktop keeps the Queue page.
- **Now Playing shows the track's genre pills** (`#pGenres`, filled in `syncTrackExtras`). Each is a `GM.entityLink.genre` link. The player's shuffle button and the queue panel's use the same glyph, `GM.ui.icons.shuffle`.
- `window.collapseNowPlaying()` / `closeNowPlaying()` only matter for the desktop expanded bar (the phone dock is always minimized). `window.openCurrentAlbumDetails()` opens the album screen for the playing track.

## 9 Shared subsystems

### 9.1 Selection model

- Library selection is the `selected` Set. **The selection ribbon** (`GM.ui.selectionBar`, and the Library's `#bulkBar`) holds a **four-state box** (`GM.ui.selectionBox`): none (empty), some (dash), page (check), all matches (hamburger). One click moves forward: page → all matches → none. State is derived from `selected.size`, `totalMatching` and the page, stored in `data-state`; the handler reads that state, not the native `checked`.
- The ribbon shows only an "N selected" pill; the match total is in the result counter.
- "Select all filter matches" fetches every page of the current filter (`selectAllFilterMatches`). Albums has the equivalent (`selectAllFiltered`).
- Keybinds: `Shift+A` toggles page / none; `Ctrl+Shift+A` toggles all matches / none. Library: `toggleSelectPage`, `toggleSelectAllMatches`. Albums: `GM.albums.togglePage`, `toggleAllMatches`.
- The pending-changes caption reads "N changes pending" (N = tracks with staged edits).

### 9.2 Popup keyboard navigation

- `GM.ui.listNav({input, popup, rows, activate})` gives any text-input popup Up/Down/Left/Right, wrap-around, Enter-to-activate, and an `.is-active` highlight. The input keeps focus. Call `reset()` after re-rendering the popup. Used by the Tag editor Add/Remove popups and the rule editor.
- The two suggest popups (`filter-bar.js`, `_shared.js`) have their own equivalent logic. In both, **category headers and the Back button are keyboard stops** (`data-idx`, `kind: 'category' | 'back'`); Enter drills in or out instead of adding a pill.
- Ctrl/Alt/Meta + arrow is **never** consumed by a popup, so navigation shortcuts still reach `keybinds.js`.
- Every new popup over a text input must use `listNav` or follow the same contract.

### 9.3 Detail screens (`GM.detail`)

- One full-screen "detailed view" per object kind. `static/js/shared/detail.js` owns the shell (header, backdrop, hero art, title, favorite, rating, chips, actions, facts, sections, loading/error, scroll lock, focus return, bottom runway). A kind is a **provider** in `static/js/details/<kind>.js`: `label`, `load(ref)`, `model(data, ctx)`.
- API: `GM.detail.register(kind, provider)`, `open(kind, ref)`, `close()`, `current()`, `has(kind)`.
- **Implemented:** `album` (`ref = {album, artist}`; identity is album + album artist; backend `GET /api/albums/detail`) and `artist` (`ref = {artist, artistId}`; backend `GET /api/artists/detail`, `/api/artists/image`, `POST /api/artists/{id}/favorite|rating`). Opened from entity links (9.8), Albums card clicks, and the player/queue cover art and artist button. The old card-click behavior is the "Show in Library" action.
- **History:** opening a screen from inside another pushes it on a stack. `close()` steps back one screen (scroll position restored); `closeAll()` hides everything (tab keybinds, route changes, Show in Library, genre links).
- **Model fields** also include `below` (full-width blocks under the hero) and `art.fallback`. `chips` are rendered as genre links.
- **Planned:** track, genre. Recipe and model fields: `docs/DETAIL_VIEWS.md`. The existing track drawer (`detail-panel.js`) becomes the `track` provider.
- Actions are glyph-only small soft buttons (`ui-btn--soft ui-btn--sm`), no caption. Track rows stay on one line (title truncates, heart and rating pinned right). Tracks are not numbered.
- **Bottom runway:** the player dock and tab bar float over the screen's bottom. `detail.js` measures what covers it, sets `--detail-bottom-inset`, and appends a real `.detail-bottom-spacer` element (height is that inset, with a CSS floor). Padding alone failed on phones.

### 9.4 Ratings and hearts

- `.p-rating` is a five-star meter. Lit stars come from `.is-rated`, or from `data-hover-count` for the hover preview (stars 1..N light up). `controls.js` installs **one delegated listener** that sets `data-hover-count` for every `.p-rating` (mouse and keyboard focus only, not touch). Do not wire hover per widget.
- `GM.controls.ratingPicker({rating, onChange(n) → Promise})` returns a compact "4★" display (an empty star when unrated) that opens the five-star setter on click. Picking a star saves and folds back; the same star again clears; Esc or an outside click cancels; failure rolls back. Used in detail screens.
- Rating and favorite semantics everywhere: optimistic update, roll back on failure, same star twice clears. Endpoints: `POST /api/tracks/{id}/rating|favorite`, `POST /api/albums/{album_id}/rating|favorite`, plus `bulk-*`.
- After a change to the playing track, call `updateCachedTrack` and `syncTrackExtras` so the player stays in step.

### 9.5 Keybinds

- Catalogue in `keybinds.js` (`ACTIONS`); the order in Settings → Keyboard follows catalogue order (tabs are in nav order). User overrides persist in `gm.keybinds.v1`.
- Defaults (0.37.0, unchanged since 0.33.1): `Space` play/pause, `N` next, `Shift+P` previous, `X` stop, `Up`/`Down` volume, `M` mute, `Left`/`Right` seek, `Shift+S` shuffle, `Shift+R` repeat, `Shift+F` favorite, `1`–`5` rate, `Q` queue; `A` Albums, `S` Artists, `D` Library, `F` Downloads, `P` Playlists, `Alt+Left` last screen, `Ctrl+,` settings, `Ctrl+F` focus search, `Esc` close overlay, `Shift+A` select page (toggle), `Ctrl+Shift+A` select all matches (toggle).
- **Default migration:** saved bindings include defaults, so a changed default never reaches an existing install by itself. `DEFAULTS_VERSION` and `DEFAULT_MIGRATIONS` move an action to its new default **only if it still holds its old default**. Bump the version and add a row whenever a default changes.
- Browsers reserve some combos (for example `Alt+Left` is Back). The handler calls `preventDefault`, but test Chrome, Firefox and Edge.

### 9.6 Albums

Albums grid rows come from `GET /api/albums`; identity is album + album artist. Card actions: play (`/api/queue/play-album`), heart, stars, select, open details. Touch reveals a card's controls on first tap.

### 9.7 Playback persistence and mini player

- **Now-playing position:** only the current track and its position are saved (`gm.nowPlaying.v1`, about every 2 s, plus on pause, `pagehide`, hidden). Restored on boot only if the saved id matches the restored queue item. Cleared on Stop; reset to 0 when a track ends. Not per-track history.
- **Mini player (phone):** a truncated title or artist scrolls back and forth (`attachMarquee` in `player.js`, animated through the element's own `scrollLeft`, so `textContent` updates still work). Skipped under `prefers-reduced-motion`. The star popup has no backdrop.

### 9.8 Entity links

- `GM.entityLink` (in `shared/detail.js`) returns escaped HTML strings for any caption that names an artist, album or genre: `artist(name, id)`, `album(album, albumArtist, label)`, `genre(name)`, and the track helpers `trackArtist(t, name)` / `trackAlbum(t, label)`.
- **One delegated listener** (capture phase, click and Enter) handles every link, so nothing is wired after rendering and the surrounding row, card or bar never reacts. Artist and album links open the detail screen. **Genre links** close the detail screen and the phone sheet, then call `GM.filters.showGenreInAlbums(genre)`.
- `showGenreInAlbums` replaces the Albums filter with one genre pill. If Albums is already open it swaps the filter in place through `GM.albums.setFilter`, because setting the same hash would do nothing. Otherwise it seeds the saved Albums view state, then navigates to `#albums`.
- `GM.ui.chips(genres, extraClass, linked)` renders genre pills; pass `linked = true` for clickable ones. Plain `GM.ui.chip` pills are not links.

### 9.9 Queue panel

- The now-playing block holds the cover, title and links, heart and stars, transport, then **shuffle and Auto DJ** (glyph-only, lit when on), then an **always-visible "Clear queue" button** underneath them. The stats block below is collapsible (`queue.statsCollapsed` in view state).
- **Clear** (panel button, "Clear & add" in the add dialog, and the Library's "Clear queue & add") calls `GM.queue.clear({history: true})`: the backend drops the explicit upcoming items **and the played history**; the current track and Auto DJ items stay. Starting a track from the Library list calls `GM.queue.replace(ids, {history: true})` and also wipes history. Endpoints: `POST /api/queue/clear {expected_revision, clear_history?}` and `POST /api/queue/replace {…, clear_history?}`.
- **Add to queue asks first** when the queue holds manual tracks: Cancel, Append, Clear & add (`GM.queue.confirmAdd`). It applies to adding a selection, a track, an album, an artist and selected albums. "Play next" and the queue-all dialogs do not ask.

### 9.10 Playlists tab

- **Layout:** a horizontal scroll-snap carousel of cover tiles (name and track count under each; `‹ ›` arrows on desktop, swipe on phone), then the selected playlist: header, collapsible stats, tracklist. The last selected playlist is restored (view state `playlists.activeId`).
- **Header buttons are glyph-only:** ▶ Play, shuffle (`GM.ui.icons.shuffle`) and add-to-queue (asks via `GM.queue.confirmAdd`). Play and shuffle go through `GM.player.play(..., {source: "playlist"})`.
- **Stats** reuse the queue drawer's `.queue-stats*` classes; fold state is `playlists.statsCollapsed`. Genre and artist pills are `entity-link`s.
- **Tracklist** is the Library's `<table class="tracks-table">` markup (same seven cells, same `genres.css` rules), plus `.pl-tracks`. The Genres cell is hidden on the phone. Rows do not select; the number/glyph plays (or pauses the current track), ⋯ opens the track panel.
- **Backend:** `GET /api/playlists` (public only), `GET /api/playlists/{id}` (library-cache tracks, `missing` count), `GET /api/playlists/{id}/cover?size=` (Navidrome art id `pl-<id>`).

### 9.11 Launch and icons

- **`tray_launcher.py`** runs uvicorn as a child (log: `logs/server.log`) and shows the tray icon (pystray + pillow). Menu: Open, Copy phone address, Restart, Stop/Start, View server log, Start with Windows, Quit. Icon dot: amber starting, grey stopped, red crashed. One launcher at a time (`.launcher.lock`); a second launch opens the app. Flags: `--open`, `--reload`, `--keep-console`. Env: `GM_PORT`, `GM_HOST`.
- **Gotchas:** the port opens only after the library cache has loaded, so "starting" can last a while. `--reload` runs a reloader plus a worker; stopping must end both (process tree on Windows, process group elsewhere), and a restart waits for the port to be free.
- **Icons:** `tools/make_icons.py` builds `static/favicon.ico` and `static/icons/*` from `static/logo.png`; rerun it when the logo changes. `app/main.py` serves `/favicon.ico` and `/manifest.webmanifest`; `index.html` links them.

## 10 Persistence

| Where | Key / file | Holds |
|---|---|---|
| Backend file | `config.json` | Settings (`app/config.py`; path override `GENRE_MANAGER_CONFIG`). |
| Backend file | `queue.json` | Queue: `current`, `items[]`, `autoplay`, `shuffle`, `revision`. |
| Backend file | rules store | Rule Lists (`app/rules_store.py`). |
| `localStorage` | `gm.viewState.v1` | Per-device view state (filters, pills, sort, page size, toggles, queue stats fold). Schema in `view-state.js`. |
| `localStorage` | `gm.keybinds.v1` | Keybind overrides plus `_v` (defaults version). |
| `localStorage` | `gm.nowPlaying.v1` | `{id, t}` of the playing track. |
| `localStorage` | `gm.disableTransparency` | Device-capability flag. |
| `sessionStorage` | `gm.lastView` | Previous view for "last screen". |
| Navidrome DB | — | Never written directly. Edits go through mutagen (file tags) and the Subsonic API (favorites, ratings, scrobbles, scans). |

Do not persist app data (tracks, favorites, ratings) in browser storage. Do not change the `queue.json` / `config.json` shapes without updating both sides and the docs.

## 11 Backend map (`app/`)

- `main.py` — app, `/assets` mount, `/api/version`. `config.py` — settings. `validators.py`.
- `navidrome_reader.py` — cached read path: filter, facets, sort, suggestions, albums, `get_album_detail`, `_album_tracks_in_order`. `navidrome_client.py` — Subsonic/SQL client.
- `mutagen_writer.py` — commit pipeline for staged genre/tag changes (backs up files first). `beets_*.py`, `library_update.py` — beets integration and the background `beet update` / `beet import` runner.
- `queue_store.py` + `dj/` — queue persistence and Auto DJ providers (one class plus `register()`; chosen by `dj_provider`). `streaming.py` — audio and cover streaming.
- `rules_engine.py`, `rules_store.py` — Rule List execution (sequential matching semantics) and storage.
- Routes: `artists.py` (artist detail, image, favorite, rating), `tracks.py` (tracks, albums, `albums/detail`, facets, suggest, genres, stream, cover, scrobble, favorite, rating, tags, details), `queue.py`, `commit.py`, `playlists.py` (public playlists, detail, cover), `rules.py` (rule CRUD incl. `POST /api/rules`, preview, commit), `settings.py`, `navidrome.py` (scan, reload), `library.py` (update, import, status), `playlists.py`.
- Static routes such as `/albums/detail` and `/albums/bulk-*` must stay single-segment-distinct from `/albums/{album_id}/…`.

## 12 Recurring bug classes

1. **A field the frontend reads is not in the payload.** `_song_to_track` reads specific Subsonic keys. Navidrome 0.61+ gives the clean album artist as `displayAlbumArtist` / `albumArtists[]`, not `albumArtist`. Rating and starred come from `userRating` / `starred`. Always check the raw API response.
2. **State cleared in one code path but not another** (the ghost-filter bug). Check every entry point, not just the one you reproduced.
3. **A pending debounce firing after an immediate render.** `onFiltersChanged(true)` cancels `debouncedRender`; any new immediate-render path must do the same.
4. **A top-level `let`/`const` colliding across classic scripts** is a `SyntaxError` that kills the second file and surfaces as a `ReferenceError` elsewhere. If "x is not defined" appears for something clearly defined, check for a name collision first.
5. **A malformed brace/paren** gives a "garbage after module" error pointing at the end of the file. Brace-count systematically.
6. **A changed default never reaches saved settings.** Anything persisted with its defaults (keybinds) needs a versioned migration.
7. **Padding on a scroll container did not clear the floating player and tab bar on phones.** Use a real spacer element sized from a measurement.
8. **A key handler that ignores text fields also ignores Ctrl/Alt shortcuts**, and a popup that consumes arrows swallows Ctrl/Alt+arrow. Keep both guards narrow (see 8.3, 9.2).
9. **Stale overlays.** Navigation must close the detail screen, drawers and the Now Playing sheet; a hash change alone misses the case where the hash does not change.
10. **Caption swaps on buttons** cause layout jumps on phones. Use `.is-busy`.
11. **Navigating to a hash you are already on does nothing.** A link into the current view must update that view directly (see `GM.albums.setFilter` in 9.8).
12. **Two copies of one glyph drift apart.** Share icons through `GM.ui.icons`.
13. **Track payloads miss new ids until a reload.** `artist_id` / `album_artist_id` appear only after the library is reloaded once.

## 13 Do not

- Do not add a build step, a bundler, or a framework.
- Do not introduce a new CSS file for a small change; extend the shared component or the view's stylesheet.
- Do not write inline event handlers (`onclick="…"`) in HTML strings; attach listeners after rendering.
- Do not call the Subsonic API from the frontend; all Navidrome access goes through the backend.
- Do not re-declare a symbol that exists in another classic script's top-level scope.
- Do not add a global keydown listener; use `gm:keybind`.
- Do not create a new button class, accent color, or rating/heart markup; use the shared ones.
- Do not hard-code colors, z-indexes or breakpoints; use tokens.
- Do not change a keybind default without a `DEFAULT_MIGRATIONS` row.
- Do not persist app data in browser storage.
- Do not hand-write artist, album or genre link markup; use `GM.entityLink`.

## 14 Known gaps

- Detail screens exist for **album** and **artist**. Track and genre are planned; see `docs/DETAIL_VIEWS.md`.
- The art lightbox (`#artLightbox`) has no caller left after the album screen replaced it; the `⤢` zoom badge on the player art still shows.
- The Albums sort menu still reads "Select all on this page" (the Library's reads "Select all filter matches").
- `.commit-msg-long` / `.lbl-long` styles partly unused after the caption changes.
- `#styleguide` does not yet show the four-state select box, `ratingPicker`, busy buttons or a detail screen.
- Not yet verified in a browser at the time of writing: the album screen's bottom runway on phones, the mini-player marquee, `Alt+Left` across Chrome, Firefox and Edge, the desktop player bar's height with genre pills, and the phone sheet's genre row.

---

Paste this as the first message of any new thread, and upload the current project zip with it.
- **Track lists share one look** (0.70.39): the `--trk-*` tokens in `tokens.css` (title size, mono subtitle size, row padding, gap, 44px lead slot, playing background) drive the Library/Playlists tables (`.tracks-table`), the queue rows (`.queue-row`), the album-details rows (`.detail-track-card`) and `GM.ui.trackList` (`.ui-track-row`). New track lists use the tokens, not their own sizes.
