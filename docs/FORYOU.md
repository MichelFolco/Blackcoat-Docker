# For you

Explore > For you. A page of shelves built from the user's own library. It is not a recommender: every track was chosen by the user, so the page helps them use what they own (what is neglected, what fits now, what is connected). It never leaves the library; new music belongs to Discover.

## Parts

| File | Role |
|---|---|
| `app/foryou/model.py` | `Param`, `ShelfType`, `ShelfResult`, `Ctx`. A shelf type declares its parameters; the Customize screen is generated from them. |
| `app/foryou/library.py` | `Library`: albums, artists, "loved" test, dates and play state, built once per request from the track cache. Tracks rated 1-2 stars are left out. |
| `app/foryou/shelves.py` | The shelf types and the registry (`SHELVES`). |
| `app/foryou/store.py` | `data/foryou_layout.json` (the user's shelves and page settings) and `data/foryou_state.json` (today's picks; safe to delete). |
| `app/foryou/engine.py` | Builds the page. |
| `app/foryou/clustering.py` | AudioMuse clustering for the AudioMuse playlists shelf: start, progress, the automatic schedule. |
| `app/routes/foryou.py` | `/api/foryou/catalog, layout, page, shelf/{id}, station, clustering, clustering/start`. |
| `static/views/foryou.js`, `static/css/views/foryou.css` | Page, templates, Customize drawer. |

## Rules the engine applies

- **Daily pick.** Shelves with rotation `D` are chosen once per day and saved, so a reload never reshuffles. Refresh on a shelf picks again (a per-shelf counter changes the seed).
- **`S` shelves** (dormant favorites, never played, unheard tracks, fresh arrivals) are not saved: they shrink as the user plays from them. Their order is a seeded hash, so removing one item keeps the order of the rest.
- **`E` shelves** (Continue) follow what is playing: built on every request from the asking device's queue (the browser sends its `X-Client-Id` on `/api/foryou` calls), never saved, no refresh button.
- **`C` shelves** (AudioMuse playlists) are rebuilt on every request and change only when something outside regenerates them. Their refresh button runs that action (`ShelfType.refresh`) instead of picking again, and they stay on the page while empty, because the button is how they get content.
- **`F` shelves** (DJ stations, Discover link) are always the same.
- **Once per page.** An album shown above removes its tracks from track shelves below. Mixes, stations and links never claim anything.
- **Recently shown.** `D` shelves prefer what they have not shown in the last 45 days; a small library falls back to the oldest-shown.
- **Heavy shelves** (AudioMuse) come back from `/page` as `pending`; the browser fetches them one by one in page order, so each sees what the shelves above it show. Instant mixes also change with the part of the day.
- A shelf that needs AudioMuse while it is off is hidden on the page and explained in Customize.

## Adding a shelf type

1. In `shelves.py` write `def my_shelf(ctx: Ctx) -> ShelfResult`: return an ordered pool of items (a few more than shown), best first. Use `ctx.rank(...)` for any "random" order, never `random`.
2. Items use the shared shape (key, kind, title, sub, reason, track_ids, cover_track_id; artists also carry image_art, Navidrome's picture id). Do not invent fields: dedupe, saving and the page rely on it.
3. Add a `ShelfType(...)` entry to `SHELVES` with its `Param`s, `template` (albums, artists, mixes, tracks, stations, links), rotation and `heavy` / `requires`.
4. Nothing else changes: the store, settings form, caching and ordering are generic. Add a case to `tools/foryou_selftest.py`.

A new look needs a new template: add it to `TEMPLATES` in `foryou.js`. A shelf with an `item` parameter (albums, tracks, artists) is drawn by that choice, not by its type's default template.

## Gotchas

- Dormant favorites reads `last_played`, new in the track cache in 1.5.0. A cache built before that has none: the shelf says "Reload the library once".
- "Favorite" is one page setting (starred, rated 4+, or most played); shelves with a `favorites` parameter can override it.
- Station starts call Blackcoat DJ with the favorite / unplayed switches of the preset, not the user's saved DJ switches.
- The layout is stored on the server, not in the browser, so desktop and phone show the same page.

- Loved albums uses the album heart only, not ratings or play counts; it sits after Dormant favorites in the default layout so a hearted album that is also dormant is shown once, there.
- Continue's "Where you stopped" card restarts the track from 0:00 (`GM.player.startTrack`); the queue itself is not touched.

## AudioMuse playlists shelf

Lists the Navidrome playlists whose name ends in `_automatic` (what AudioMuse's clustering writes), drawn as mix cards.

- **Refresh** asks first, then `POST /api/clustering/start` (AudioMuse's defaults). 409 means a run is already going and is followed the same way.
- **Progress** is read every 3 s from `/api/active_tasks` through `GET /api/foryou/clustering`: a bar, AudioMuse's own message and a notice to be patient sit above the shelf. AudioMuse does the work, so leaving the page is fine; `load()` finds a run in progress again. The outcome (`final=true`, from `/api/last_task`) is asked for only after the run was seen, or 20 s after the start, so an older run's result is never taken for this one.
- **Update automatically** (Never, daily, every 3 days, weekly, twice a month, monthly, plus the hour) is one entry named "Blackcoat For you clustering" in AudioMuse's own cron (`/api/cron`), so it runs while Blackcoat is closed. It is written when the setting changes, only for that entry; other schedules are never touched. Never, or removing the shelf, disables it. The hour is AudioMuse's server clock. If AudioMuse cannot be reached the layout is still saved and a notice says the schedule was not updated.
- AudioMuse runs one analysis or clustering at a time: while it does something else the refresh reports that it is busy.

## Playing

Cards, track rows and Continue cards have no buttons of their own: the item is the play target (a click replaces the queue; a track row plays from that track and the rest of the shelf follows; Enter and Space work on a focused item). The text under an album or artist card opens its screen. Play, shuffle, queue and add to playlist are in the shelf header. Track rows hide a reason that every row shares, because the shelf description already says it.

## Customize

Each shelf has a Title and a Subtitle (the line under the title, up to 160 characters). An empty subtitle uses the shelf type's description, which the field shows as its placeholder.

A shelf type can be added any number of times; in "Add a shelf" the cards of types already on the page are dimmed and carry a ×N count. Rows reorder by dragging the grip (mouse, touch, pen; Escape cancels) or with the up/down buttons. Changes save at once; the page reloads when the drawer closes.

- Colour: a shelf's category sets its accent (`data-cat` on the section, `--fy-a` / `--fy-rgb` in `foryou.css`); a new category needs one line there. Mixes and stations rotate through four accents.

## Not built yet

Because-you-just-played (needs the last played track from history; Continue covers the queue), A year ago (needs play history; the cache only has the last play), custom stations, the Discover teaser with artists (the shelf is a link), a now-playing mark on cards.
