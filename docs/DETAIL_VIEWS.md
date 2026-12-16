# Detail views

Every object kind gets one full-screen "detailed view" (album now; track, artist and genre later).
The shell is shared; a kind is only a provider.

## Pieces

| File | Role |
|---|---|
| `static/js/shared/detail.js` | `GM.detail` registry + the shell (header, hero art, title, rating/favorite, chips, actions, facts, sections, loading/error, scroll lock, focus return). |
| `static/js/details/<kind>.js` | One provider per kind; calls `GM.detail.register(kind, provider)`. |
| `static/css/shell.css` ("Detail screens") | All layout. Providers never add CSS for the shared parts. |
| `--z-detail` (tokens.css) | Above header/toolbars, below the player and tab bar. |

## API

- `GM.detail.open(kind, ref)`, `GM.detail.close()`, `GM.detail.current()`, `GM.detail.has(kind)`
- Closes on Esc, on any tab keybind (`keybinds.js` overlay selectors include `.detail-screen.show`) and on `hashchange`.

## Provider contract

`label`, `load(ref) -> data` (throw on failure) and `model(data, ctx) -> {art, title, subtitle, chips, rating, favorite, actions, facts, sections}`.
Rating is a `GM.controls.ratingPicker`: a "4★" display (empty star when unrated) that opens the 5-star setter on click. Actions are glyph-only small soft buttons (`{title, icon, onClick}`).
Every model field is optional except `title`. `ctx.refresh()` re-loads and repaints in place; `ctx.close()` closes.
Field shapes are documented at the top of `detail.js`.

## Navigation between screens

Opening a screen from inside another one stacks them. `close()` (header arrow, Esc) steps back one screen and restores its scroll position; `closeAll()` hides everything and is what tab keybinds, route changes and "Show in Library" use.

## Links to detail screens

Render every artist or album caption with `GM.entityLink.artist(name, id)`, `.album(album, albumArtist, label)` or the track helpers `.trackArtist(t)` / `.trackAlbum(t)`. They return escaped HTML; a single capture-phase listener opens the screen, so there is nothing to wire after rendering. New lists that show artist or album text must use them.

## Implemented kinds

| Kind | `ref` | Endpoint | Provider |
|---|---|---|---|
| `album` | `{album, artist}` | `GET /api/albums/detail` | `details/album.js` |
| `artist` | `{artist, artistId?}` | `GET /api/artists/detail`, `GET /api/artists/image` | `details/artist.js` |

Model extras used by the artist screen: `below` (full-width sections under the hero) and `art.fallback` (second image tried if the first fails).

## Adding a kind (e.g. genre)

1. Backend: one read endpoint returning what the screen needs (album: `GET /api/albums/detail`).
2. `static/js/details/artist.js` with the provider.
3. A `<script>` tag after `details/album.js` in `index.html`.
4. Call `GM.detail.open("artist", ref)` from wherever the old click behavior lived, and move that old behavior to an action button.

The existing track drawer (`detail-panel.js`) is untouched; it becomes the `track` provider when that kind is done.

## Browser history (0.69.5)

- Every detail screen is one history entry: `history.pushState({gmChain: [{kind, ref}, ...]}, '')` with the URL unchanged. The chain holds every screen under the current one, so an entry rebuilds its screens from its own state (Back, Forward, and a reload: `load` shows the screen of the entry it lands on).
- The browser's Back / Forward (Alt+Left / Alt+Right, a mouse's side buttons, the phone's Back gesture) and the header arrow / Esc are the same thing: `GM.detail.close()` calls `history.back()` and the `popstate` handler shows the previous screen (or hides it on an ordinary entry). If no earlier entry exists, a 500 ms fallback steps through the in-app stack.
- `closeAll()` (tab keybinds, "Show in Library", genre links) hides the screen and turns the current entry into an ordinary one (`replaceState(null)`), so Back never lands on an empty page. A hash change (tab click) closes the screen unless the new entry is itself a detail entry (Back/Forward across sections reopens the screen and the router shows its section).
- Gotcha: a `ref` must be structured-cloneable (plain data). One that is not gets no entry; the screen and its in-app Back still work.
- Scroll positions are kept per depth and restored when Back/Forward returns to the same screen. `tools/detail_history_smoke.mjs` covers it (jsdom).

Layout: artist and album use the one-column `stack` layout on desktop (album keeps the CSS-ordered two-wrapper layout below 701px).
