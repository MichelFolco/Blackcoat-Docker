# Blackcoat — Design System

Version: introduced in 0.9.0 · Last reviewed: 2026-11-28 (v0.76.0) · Live reference: open `#styleguide` in the app.

## 1 Purpose

Every section of the app (Blackcoat, Downloads, Albums, Artists, Genre network, …) must look and behave
like the same product without each one re-deciding sizes, colours and dialogs. This document says where
each kind of style lives and how a new section is built from the shared parts.

## 2 File architecture

### 2.1 Stylesheets (`static/css/`)

Load order is fixed in `index.html`; later files may override earlier ones.

| Order | File | Contains | Rule |
|---|---|---|---|
| 1 | `tokens.css` | Colours, type scale, spacing, radii, control sizes, z-index layers, motion | Selects nothing. The only place a raw value is defined. |
| 2 | `base.css` | Font import, reset, `body`, checkbox/placeholder defaults | No classes. |
| 3 | `components.css` | Buttons, form fields, chips, modal, drawer, toast, table defaults, pagination, progress, track list | Reusable by any section. Never mentions a section by name. |
| 4 | `shell.css` | Header, nav tray, bottom tabs, player, lightbox, **page scaffold** | Present in every section. |
| 5 | `views/<section>.css` | Styles that exist only for one section | Names its section in the file header; may use components, never redefine them. |

Responsive rules live **next to the rule they modify**, inside that file (`@media (max-width: 700px)` /
`560px`). There is no separate mobile file.

### 2.2 Scripts (`static/js/shared/`, `static/views/`)

- `shared/core.js` — `GM.escapeHtml`, `GM.fmt`, `GM.h` (element builder), `GM.api` (JSON client), `GM.bp` (breakpoints).
- `shared/ui.js` — `GM.ui.button / iconButton / chip(s) / emptyState / page / toast / modal / confirm / drawer / trackList / scrollLock / loadCss`.
- `shared/player-bridge.js` — `GM.player.play(track, {queue})`, `currentId()`, `isPlaying()`, `refresh()`.
- `shared/criteria.js` — `GM.criteria`: the field catalogue (served by the backend), `describe()` / `pills()` for readable rules, playlist names for the "in playlist" rule.
- `shared/condition-editor.js` — `GM.conditionEditor.open()`: the one editor for a filter condition (popover on desktop, modal on phones). Option `values` (async `q => {items: [{value, count}], total}`) lists Artist / Genre / Album / Label values under the text box; callers build it from `POST /api/criteria/values` with the OTHER filters (filter-bar.js: tracks; views/_shared.js: albums). `ui.popover` decides "outside click" from `composedPath()`, so a button that repaints its own panel no longer closes it.
- `shared/smart-playlist-dialog.js` — `GM.smartPlaylist.openSave()` / `openDetails()`: save the Library filter as a Navidrome smart playlist; edit a playlist's name, comment and visibility.
- Blackcoat classic scripts built on those: `js/library-criteria.js` (`GM.libCriteria`: Library pills and sort as a criteria request) and `js/library-edit-mode.js` (`GM.libEdit`: edit a saved playlist's rules in the Library).
- Sections are ES modules in `static/views/` exporting `mount(root)` / `unmount()`; they read `window.GM`.

## 3 Tokens

Use tokens, not literals. In new CSS: colours `--amber`, `--panel`…; text `--fs-*`, `--font-*`; spacing `--space-*`;
corners `--radius*`; sizes `--control-h`, `--control-h-sm`, `--icon-btn`, `--icon-btn-sm`; layers `--z-*`; timing `--dur*`.

Captions: artist and album captions (the line under a title, on a card, in the queue's caption) are `--font-mono` in the plain text
colour, never amber or green; links in them only underline on hover. Add-to-queue / play-next glyph buttons come from
`GM.controls.queueAction` / `queueButtonHTML`, the queue panel's shuffle from `GM.controls.shuffleButton` (`tools/check_controls.py`).

### 3.1 Sizing contract

Every input, select, text button and icon button on a row is `--control-h` tall (38px desktop, 44px at ≤700px).
Icon buttons are square at `--icon-btn`. Compact variants use `--control-h-sm` / `--icon-btn-sm`.
Never set a button's height, width or padding directly.

### 3.2 Layering

`table header 2 < dropdown 5 < mobile toolbar 35 < player 40 < filter suggestions and view menu 41 = tab bar 41 < mobile Now Playing sheet 42 < drawer 55 < modal 60 < danger modal 65 < lightbox 70 < nav 80/81 < toast 90`.
A modal therefore always opens above a drawer.

### 3.2a Selection & popover (v0.24)

`.selection-panel` (components.css) is a strip that collapses to nothing while empty and slides open on the
first selection — used by the Genres selection line and the Albums selection bar. `GM.ui.popover({anchor,
content})` hangs a `.view-menu` panel under a button (fixed position, closes on outside click / Escape,
repositions on scroll/resize); the Genres View menu, the Albums sort menu and the Albums selection's
Actions menu all use it. `.view-menu-stars` is the ready-made "rate the selection" row.

### 3.2a Glass (v0.23)

Docked and floating panels (Genres toolbar card, tab bar, player dock and Now Playing sheet) are translucent
`--glass-fill-*` surfaces over the ambient glow in `base.css` (`body::before`), blurred with `--glass-blur-*`, edged
with `.glass-edge` (or per-side borders where `::before`/`::after` are taken) and lifted with `--elev-1/2`.
Rules: put `backdrop-filter` on a `::before` backing layer, never on an ancestor of `position:fixed` children (it
re-anchors them); keep it to those few panels (each costs GPU on phones); the `@supports not (backdrop-filter)` block in
`tokens.css` swaps the fills for solid panels. Search fields are recessed wells (`--glass-fill-well`), not glass.
The player's `.p-backdrop` shows the cover blurred behind the controls; `player.js` sets `--p-art` on the bar.

### 3.3 Breakpoints

`700px` — mobile layout (tab bar replaces the tray, `--control-h` becomes 44px, `--page-pad` becomes 14px).
`560px` — modals and drawers go full-screen. Media queries cannot read variables; the values are duplicated in `GM.bp`.

## 4 Components

| Need | Use |
|---|---|
| Text button | `.ui-btn` + tone (`--primary --soft --tint --danger --danger-solid --positive --muted --ghost`) + `--sm`, `--mono`, `--caps`, `--hover-danger` |
| Icon button | `.ui-icon-btn` + same tones + `--sm`; toggled state `.is-active` (`--tone-green` for "on = green") |
| Text field / select | `.ui-input`, `.ui-select`; filter bars use `.search-box`, `.combo`, `.sort-control` |
| Tag | `.chip` (+ `pending-add`, `pending-remove`, `empty`, `chip-clickable`) |
| Dialog | `GM.ui.modal()` / `.modal` (`--wide`, `--danger`); yes/no → `GM.ui.confirm()` — never `alert()` / `confirm()` |
| Side panel | `GM.ui.drawer()` / `.ui-drawer-overlay > .ui-drawer` (`--left`, `--wide`) + `GM.ui.scrollLock` |
| Feedback | `GM.ui.toast(msg, {kind:'ok'|'error', action:{label, onClick}})` |
| Filter pill | `.filter-pill--artist \| --album \| --genre \| --field` (colour = field kind, set through `--kind`). Pill text is a `.filter-pill-body` button that opens the condition editor; `.filter-pill-add` adds a value; `.filter-pill-x` removes. States: `.is-editing`, `.is-scoped`, `.is-draft`, `.is-readonly` (rule lists) |
| Dashed pill | `.is-preview-off` + `.filter-pill-mark` (bolt): a rule only Navidrome can evaluate. The Library ignores it and the counter reads "N tracks · K rules apply on save". Screen-reader text via `.sr-only`. `.filter-pill--opaque` is a rule kept as written (removable, not editable) |
| Segmented choice | `.view-menu-seg` + `.view-menu-opt` (`.is-active`): sort direction, Include / Exclude, Yes / No, visibility. Reuse it; do not build another toggle |
| Condition editor | `GM.conditionEditor.open({field, condition, anchor, onApply})`: `.view-menu--cond` popover, or a `.modal--cond` full-screen modal under 560 px. Parts: `.cond-ops` operator listbox, `.cond-value` inputs, `.cond-chips` / `.cond-chip` multi-value, `.cond-plist` playlist checklist, `.cond-error` inline message |
| Save dialog | `GM.smartPlaylist.openSave({criteria, matchCount, suggestedName, onSaved})`: `ui.modal` with `.sp-form` fields; options (limit, keep list for, Then by) collapse under "Options" |
| Edit banner | `.libedit-banner` above `.commit-banner` in the Library: amber edge, name, Discard / Save as new / Save. Shown only while `GM.libEdit.active()` |
| Track rows | `GM.ui.trackList()` (Blackcoat keeps its own selectable table) |
| Empty / loading / error | `GM.ui.emptyState(glyph, text)` |
| Progress | `GM.ui.progress({value, tone})`: `.ui-progress` + `.ui-progress__fill`; value 0..1 sets `--value`, `null` is indeterminate (`--indeterminate`); tone `ok` / `error`. Height is `--progress-h` |
| Folder chooser | `GM.ui.folderPicker({title, start})` resolves with a server path or `null`: a `ui.modal` browsing `/api/downloads/fs/dirs` (`.folder-picker*`). Works from any device, unlike the native dialog |
| Activity pill | A `.ui-btn--soft --sm` button in the app header (`#downloadsPill`, hidden attribute) that appears only while something runs; `.is-busy` while it works, `--primary` when it needs you. Driven by `GM.downloads` |

### 4.1 Filter pills and the editor: rules

- A pill is data, not markup: `{field, op, values, negate}` rendered by `GM.criteria.describe()`. Never hand-write a pill's text; never store one as `{type, value}` (older saved state converts on load).
- Values are typed only inside the editor's `validate()`; whole-number fields show "at least / at most" through `GM.criteria.inclusive` / `fromInclusive` and nowhere else.
- Anything a pill needs to say about preview (dashed, tooltip "Applies when the playlist is saved; not previewed here", counter wording) comes from the catalogue's `local` flag. Do not special-case field names in the UI.
- Keyboard: the editor handles its own keys on its own root (arrows in the operator list, Enter applies, Esc cancels) and lets Ctrl/Alt/Meta combinations through to the keybind layer. No global `keydown`.
- Colour: only the three legacy kinds have their own colour; every other field is `--field` neutral. Do not add a colour per field.

## 5 Page scaffold

A section is `.page` containing an optional `.page-head` (title + actions), an optional `.page-toolbar`
(filter row) and a `.page-body`. Build it with `GM.ui.page(root, {title, subtitle, actions, toolbar, flush})`.
Gutters are `--page-pad`. The Blackcoat has no `.page-head` (the app header carries its title) but its
filter row is a `.page-toolbar`. Its toolbar is one sticky card of three tiers: find (search + Genres), selection line
(select page, counts, Edit tags, View menu) and the pending-changes strip; amber marks anything tied to the selection.

## 6 Adding a section

1. Create `static/views/<name>.js` exporting `mount(root)` / `unmount()`; build the layout with `GM.ui.page`.
2. Compose UI from section 4. Fetch data with `GM.api`. Escape every interpolated value with `GM.escapeHtml`.
3. Need section-specific styles? Add `static/css/views/<name>.css` and load it from `mount()` with `GM.ui.loadCss()`
   (or link it in `index.html` if it styles something outside the view root, as the Rules drawer does).
4. Register the route in `js/router.js` and add the nav entries in `index.html`.
5. Open `#styleguide` and confirm nothing you wrote looks different from it. If you needed a new primitive, add it to
   `components.css` **and** to `views/styleguide.js` in the same change.

## 7 Rules

1. No raw hex, px font sizes, radii, z-index or control sizes in new CSS — use tokens.
2. No element-level selectors (`td`, `tr`, `button`) outside `base.css` and the table defaults in `components.css`.
3. No `alert()`, `confirm()`, `prompt()`; no `<style>` injected from JavaScript; no inline `style=` for anything a class can do.
4. Class names describe **role** (`ui-btn--danger`), not place (`settings-btn`).
5. A section stylesheet never restyles a shared component; if the component is wrong, fix the component.

## 8 Known legacy debt

- Blackcoat CSS still contains many literal `px` font sizes and rgba values; migrate to tokens when touched.
- Settings/detail-panel text inputs (`.field-row input`, `.detail-row.editable input`) predate `.ui-input`.
- Row adornment buttons (`.clear-x`, `.row-menu-btn`, `.genre-browse-btn`, `.clear-sel-x`, `.play-btn`) are intentionally
  component-specific and not yet expressed as `.ui-icon-btn` variants.
- The Blackcoat's classic scripts share globals; new code should go through `GM` instead of adding more.

## Playback controls and the filter popup (0.58)

One control set everywhere, all from `static/js/shared/controls.js`; `tools/check_controls.py` fails the build otherwise.

- **Collections** (playlist, album / artist details, selection bars): `GM.controls.playActions({onPlay, onShuffle, onQueue})`. The standard square play button plus the player's shuffle and queue glyphs.
- **Transport** (player bar, mini dock, queue panel on the phone): `GM.controls.transportButtons(...)` / the bar's own markup. Previous and next are small icon buttons, the play button is `.p-playpause`.
- **Rows**: `GM.controls.trackIndexHTML(...)`, the row number that turns into a play / pause glyph.
- **Add to playlist** (`GM.playlistPicker`, list + note glyph) and **add to queue** (list + plus glyph) must not share a glyph.

The Library search popup (`js/filter-bar.js`) and the Albums tab field (`views/_shared.js`) both use `GM.suggestPopup` (`js/shared/suggest-popup.js`) for keys, pointer, aria, sequencing and placement. They differ only in what they show and what picking does. Run `python tools/check_all.py` before delivering.

## Icons and Settings (0.75)

- **Icons are SVGs, never text characters.** The set lives in `GM.ui.icons` (`shared/ui.js`); `GM.ui.icon(name, size)` returns the markup and `GM.ui.glyph(name)` sizes it to the surrounding font (empty states, cover fallbacks, rating stars). `index.html` carries static copies of the header, navigation and player ones: change both together. `#styleguide` lists every icon.
- **One glyph, one meaning.** Repeat (`repeat`), Queue (`queue`), the header menu (`menu`) and Shuffle (`shuffle`) are four different icons. A new action gets a new icon before it borrows one.
- **Settings tabs**: General (folders, Navidrome, library cache, search suggestions, setup check), Playback (loudness, now-playing toast), Appearance (transparency, mobile player), Downloads, Devices, Beets, Keyboard. A new option goes in the tab named for what it changes; group several options under a `.settings-group-title`. There is no Debug tab.
- **Tag writing vocabulary**: Edit tags opens the editor, Stage changes keeps the edits pending, Write to files saves them to the audio files. Do not call the last step "Commit" or "Save" in the UI.
- The app header holds navigation, the downloads pill and Settings only. Maintenance actions go in Settings; Genre Rules opens from the Library toolbar.
- **Header (1.4.0)**: 72px, hamburger and brand left (logo, name, version), the current section centred as a caption (its side-panel glyph and name, `#headerCaption`, filled by `updateCaption` in `js/router.js`), the status pill and round Settings / reload buttons on the right. There is no desktop tab control: navigation is the side panel (`#navTray`: Explore, Library, Playlists, Player), opened with the hamburger or Ctrl+B. It pushes the page aside (`body.nav-docked` sets `--side-w`; fixed elements read it) and can be pinned (`gm.navPinned`); unpinned, it folds after a section is chosen. Every entry and group title carries a `<kbd data-keybind>` tip. On phones a main tab opens `.nav-menu` above the bar; the groups are defined in `js/router.js`, and the status pill plus round Settings / menu buttons on the right. The status pill is teal while something is running. Header icons stay 20px inside 40px round buttons.
