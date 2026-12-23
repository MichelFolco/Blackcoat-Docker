# For you

Explore > For you. A page of shelves built from the user's own library. It is not a recommender: every track was chosen by the user, so the page helps them use what they own (what is neglected, what fits now, what is connected). It never leaves the library; new music belongs to Discover.

## Parts

| File | Role |
|---|---|
| `app/foryou/model.py` | `Param`, `ShelfType`, `ShelfResult`, `Ctx`. A shelf type declares its parameters; the Customize screen is generated from them. |
| `app/foryou/library.py` | `Library`: albums, artists, the favorite test (`FavDef`), dates and play state, built once per request from the track cache. Tracks rated 1-2 stars are left out. `norm_name()` compares names. |
| `app/foryou/shelves.py` | The shelf types and the registry (`SHELVES`). |
| `app/foryou/sets.py` | DJ Sets: the set model, the prefab sets and the builder. |
| `app/foryou/vocab.py`, `app/foryou/moods.py` | Mood Mixes: the word banks and compatibility rules; the query and arc generator. |
| `app/genre_taxonomy.py`, `app/assets/genre_taxonomy.json` | Genre relationships (see below). |
| `app/foryou/store.py` | `data/foryou_layout.json` (the user's shelves and page settings) and `data/foryou_state.json` (today's picks; safe to delete). |
| `app/foryou/engine.py` | Builds the page. |
| `app/foryou/clustering.py` | AudioMuse clustering for the AudioMuse Playlists shelf: start, progress, the automatic schedule. |
| `app/routes/foryou.py` | `/api/foryou/catalog, layout, page, shelf/{id}, counts, set, clustering, clustering/start`. |
| `static/views/foryou.js`, `static/css/views/foryou.css` | Page, templates, Customize drawer. |

## Categories

Two only, used to group the Customize store. Colour is per shelf type (`data-type`, set in `foryou.css`); add one there for a new type.

- **Algorithm**: the shelf is computed by AudioMuse AI or Blackcoat DJ. 
- **Collection**: library metadata and listening history (ratings, hearts, play counts, dates added).

## Global favorite definition

Page settings `fav_hearted`, `fav_rating`, `fav_top`; any one that matches makes a track a favorite (`FavDef`). Defaults: rated 3+, hearts off, most played off. The heart is a bookmark ("hear this soon"), not a quality mark, so it only counts when the user turns it on. A shelf with a `favorites` parameter can override the page definition (hearted only, rated 3+/4+/5 only).

- Albums: hearted (when hearts count), rated at or above the minimum, or at least 30% of the tracks (2 at least) qualify. Artists: 2 or more qualifying tracks.
- `POST /api/foryou/counts` gives the live counts Customize shows ("N of M tracks qualify", "N of M artists qualify").
- Blackcoat DJ's own heart toggles (Auto DJ) are separate and literal: they use the heart, never this definition.
- Hearted Albums uses the album heart only, whatever the definition says.

## Rules the engine applies

- **Saved pick.** Shelves with rotation `D` are chosen once and saved until the user refreshes them (a per-shelf counter changes the seed) or changes their settings. Nothing rerolls by date. A pick with no track left in the library is built again. AudioMuse Playlists follow the AudioMuse schedule.
- **`S` shelves** (Forgotten Gems, Backlog, Recently Added) are not saved: they shrink as the user plays from them. Their order is a seeded hash, so removing one item keeps the order of the rest.
- **`C` shelves** (AudioMuse Playlists) are rebuilt on every request and change only when something outside regenerates them. Their refresh button runs that action (`ShelfType.refresh`) instead of picking again, and they stay on the page while empty, because the button is how they get content.
- **`F` shelves** (DJ Sets) are always the same; the set itself is built when its card is clicked. A card is shown only while the set has its ingredients and names the actual genre or artist (`sets.resolve`); refreshing the shelf picks others.
- **Once per page.** An album shown above removes its tracks from track shelves below. Mixes and stations never claim anything. Default order puts Recently Added and Hearted Albums before Backlog for that reason.
- **Recently shown.** `D` shelves prefer what they have not shown in the last 45 days; a small library falls back to the oldest-shown.
- **Heavy shelves** (AudioMuse) come back from `/page` as `pending`; the browser fetches them one by one in page order, so each sees what the shelves above it show.
- A shelf that needs AudioMuse while it is off is hidden on the page and explained in Customize.

## Item count and preview

`Items` goes up to 50 on every shelf (a shelf may return fewer). The page draws a preview of `Items shown per shelf` (page setting, default 5) with a "Show all N" button; the header always totals the whole shelf ("12 albums · 118 tracks"). Play, Shuffle and Queue use every item. Play turns the queue's shuffle off, Shuffle turns it on.

## Adding a shelf type

1. In `shelves.py` write `def my_shelf(ctx: Ctx) -> ShelfResult`: return an ordered pool of items (a few more than shown), best first. Use `ctx.rank(...)` for any "random" order, never `random`. `ctx.favorites()` is the favorite definition to use.
2. Items use the shared shape (key, kind, title, sub, reason, track_ids, cover_track_id; artists also carry image_art, Navidrome's picture id). Do not invent fields: dedupe, saving and the page rely on it.
3. Add a `ShelfType(...)` entry to `SHELVES` with its `Param`s, `template` (albums, artists, mixes, tracks, stations), rotation, `category`, `algorithm` and `heavy` / `requires`.
4. Nothing else changes: the store, settings form, caching and ordering are generic. Add a case to `tools/foryou_selftest.py`.

A new look needs a new template: add it to `TEMPLATES` in `foryou.js`. A shelf with an `item` parameter is drawn by that choice, not by its type's default template. A `Param` with `live="..."` shows a live count under its control (see `counts`).

## Shelves

| Shelf | Category | Notes |
|---|---|---|
| DJ Sets | Algorithm (Blackcoat DJ) | Up to 5 sets per shelf, each a base, a twist and a ratio; see below. |
| Mood Mixes | Algorithm (AudioMuse AI) | Random AudioMuse text-search queries from word banks; see below. |
| Sonic Fingerprint | Algorithm | AudioMuse Sonic Fingerprint (250 requested), play-state filter, per-artist cap. |
| Because You Love… | Algorithm | Seed: a favorite (global definition), kept until refreshed; AudioMuse's nearest neighbors. |
| Sounds Like… | Algorithm | Seed: most played, favorite or random artist; seeds with fewer tracks than the minimum (default 5) are ignored; up to 8 seeds are tried; library artists are matched by `norm_name`. |
| Unexpected Neighbors | Algorithm | Seed: a favorite, a favorite played in the last 30 days, or any track with genres. Keeps neighbors whose genres share no family with the seed's (taxonomy). |
| AudioMuse Playlists | Algorithm | Navidrome playlists ending `_automatic`; see below. |
| Forgotten Gems | Collection | Favorites not played for 3 months to 2 years. |
| Backlog | Collection | Albums or tracks with no plays. Option "Play only tracks never played (0 plays)" limits what plays to 0-play tracks. |
| Recently Added | Collection | Albums added within N days. "Exclude already played tracks": Play/Shuffle/Queue send the unplayed tracks only, the card still shows progress. "Hide albums fully played". |
| ♥ Hearted Albums | Collection | Hearted albums; default: with tracks not played yet; cards say "x of n tracks heard". Option "Play only tracks never played (0 plays)": cards and Play/Shuffle use only tracks with 0 plays (checked on every page load); albums with none left are hidden. The title is a placeholder the user can change in Customize. |

## DJ Sets

A set = **base** (where most of it comes from: Favorites, Forgotten Gems, Recently added, ♥ Hearted, a library genre, a random artist) + **twist** (what is mixed in: Never played, Forgotten Gems, Sonic neighbors from AudioMuse, a different genre, Recently added, Favorites) + **ratio** (one twist track in 2, 3, 4 or 5) + length (10 to 60). A shelf keeps up to 5 sets in its layout row (`data`); a new shelf starts with the five prefab sets (`sets.PRESETS`). In Customize the sets can be edited, deleted and added, and "Restore default sets" brings back missing prefab ones as far as there is room. Favorites follow the Global favorite definition; the ♥ base is hearted tracks and tracks on hearted albums. Blackcoat DJ's own heart toggles are not involved.

The builder (`sets.build`) is not the DJ crawler. It draws the two pools, ranks each with a seeded hash (a new seed on every start), and fills the slots in order (every Nth slot is a twist slot): at each slot it looks at the 12 best-ranked candidates of that slot's pool and takes the one most similar to the previous track (shared genres, shared genre family, year), never the same artist twice in a row, at most 3 per artist (no cap for a random-artist base). An empty pool hands its slots to the other pool. A twist judged against the base (sonic neighbors, a different genre) is drawn after it; any other twist is drawn first and leaves the base, so "Favorites + Forgotten" is forgotten favorites among the favorites that are not forgotten. A random artist or a genre stays whole and the twist comes from outside it. `POST /api/foryou/set` reads the set from the saved layout.

## Mood Mixes

A mix is a text-search query sent to AudioMuse (CLAP) and the library tracks it finds. **Query source** (Customize): Blackcoat word banks, AudioMuse suggested queries, or Both (default; each non-arc mix has an even chance of coming from AudioMuse). AudioMuse's suggestions are `GET /api/clap/top_queries` (about 50 short queries; empty until `ready`, or when CLAP is off); the card says "AudioMuse" in its sub line. A failed or empty suggestions call makes Both fall back to our own queries; AudioMuse-only says it has none. The `steering` AudioMuse returns with a few queries is not used.

**Our queries** are 2 to 4 words that combine a feel, a genre, an instrument and sometimes a voice, with some of the four left out each time: "energetic rock guitar", "calm piano instrumental", "sad jazz female vocals" (`moods.TEMPLATES` sets which combinations and how often). That is what text search recognises best: genre and instrument strongly, mood less so. The words come from `vocab.py`:

- **Feel**: the Mood bank plus the Energy words that read as a mood (`FEEL_ENERGY`). The rest of the Energy bank (pulsating, lurching, chugging, ...) describes rhythm and is not used.
- **Genre**: the library's own genres (20+ tracks, 3+ artists, `Library.genre_stats`); the built-in short list `GENRES` when none qualify.
- **Instrument**: the Instrument bank. `pairs_ok` keeps electronic instruments out of acoustic genres and the reverse.
- **Voice**: instrumental, female vocals, male vocals, choir.
- The Texture, Vocal, Scene, Rhythm, Production and Musical character banks are kept but not used by this grammar. `vocab.compatible` still blocks bright with dark and slow with fast words.

Rules:
- Seed = day + shelf + refresh counter: stable all day, new on Refresh.
- A query that finds fewer than 10 library tracks (after the play-state filter and the tracks other mixes took) is replaced; up to 5 queries per mix, and the shelf stops after 3 AudioMuse errors in a row.
- Arc mixes (our queries only): three queries on one genre and/or instrument with the feel rising, for example "calm rock", "groovy rock", "driving rock". Setting: none, one among the mixes (default), all.
- The query is the card's reason line. The card's Save button writes a Navidrome playlist named `<name>_instant` with the query as description (via `POST /api/playlists`); the name is prefilled with the title and the date.

## Genre taxonomy

A directed graph of broader genres (a genre may have several parents) plus aliases (`app/assets/genre_taxonomy.json`, about 400 genres). `genre_taxonomy.get().families(genres)` returns the root families of genre tags; two sets are related when they share one. A genre the taxonomy does not know stands for itself (exact normalized spelling). The user can add or change entries in `data/genre_taxonomy.json` (same format, merged over the shipped file, read again when the file changes). Dream Pop sits under both Pop and Alternative Rock on purpose; edit parents there when "unexpected" is wrong.

## Gotchas

- Forgotten Gems reads `last_played`, new in the track cache in 1.5.0. A cache built before that has none: the shelf says "Reload the library once".
- A saved layout from before 1.6.0 is moved to the renamed shelf types (`LEGACY_TYPES` in `store.py`); the removed shelves (Continue, Unheard Tracks, Deep Cuts, Discover link) are dropped.
- The layout is stored on the server, not in the browser, so desktop and phone show the same page.

## AudioMuse Playlists shelf

Lists the Navidrome playlists whose name ends in `_automatic` (what AudioMuse's clustering writes), drawn as mix cards.

- **Refresh** asks first, then `POST /api/clustering/start` (AudioMuse's defaults). 409 means a run is already going and is followed the same way.
- **Progress** is read every 3 s from `/api/active_tasks` through `GET /api/foryou/clustering`: a bar, AudioMuse's own message and a notice to be patient sit above the shelf. AudioMuse does the work, so leaving the page is fine; `load()` finds a run in progress again. The outcome (`final=true`, from `/api/last_task`) is asked for only after the run was seen, or 20 s after the start, so an older run's result is never taken for this one.
- **Update automatically** (Never, daily, every 3 days, weekly, twice a month, monthly, plus the hour) is one entry named "Blackcoat For you clustering" in AudioMuse's own cron (`/api/cron`), so it runs while Blackcoat is closed. It is written when the setting changes, only for that entry; other schedules are never touched. Never, or removing the shelf, disables it. The hour is AudioMuse's server clock. If AudioMuse cannot be reached the layout is still saved and a notice says the schedule was not updated.
- AudioMuse runs one analysis or clustering at a time: while it does something else the refresh reports that it is busy.

## Playing

Cards and track rows have no buttons of their own: the item is the play target (a click replaces the queue; a track row plays from that track and the rest of the shelf follows; Enter and Space work on a focused item). The text under an album or artist card opens its screen. Play, Shuffle, Queue and add to playlist are in the shelf header.

## Customize

From the top: Global favorite definition (with its live count), the page checkboxes and sizes, the shelves, "Add a shelf", Reset. Each shelf has a Title and a Subtitle (up to 160 characters); an empty subtitle uses the shelf type's description, shown as the placeholder. A shelf type can be added any number of times. Rows reorder by dragging the grip (mouse, touch, pen; Escape cancels) or with the up/down buttons. Changes save at once; the page reloads when the drawer closes.

## Not built yet

Because-you-just-played (needs history), A year ago (needs play history; the cache only has the last play), a now-playing mark on cards.

## Phone layout

Up to 700 px wide, `body.fy-snap` (set in foryou.js while the page is open) stops page scrolling and sizes `#view-root` between the app header and the player/tab bar. `.fy-page` scrolls shelf by shelf (`scroll-snap-type: y mandatory`, one shelf = `--fy-h`). Card shelves are a horizontal carousel; track and station shelves scroll inside the shelf. The dots on the right (`.fy-rail`) show and change the current shelf; a reload after Customize returns to the same shelf.
