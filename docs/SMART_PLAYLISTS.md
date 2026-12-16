---
title: Smart Playlists - Implementation Plan
version: 2.0.0
app_version_at_writing: 0.49.0
date: 2026-10-05
tags:
  - MusicApp
  - SmartPlaylists
  - Plan
---

[[MusicApp]]

# Smart Playlists - implementation plan

Place this file at `docs/SMART_PLAYLISTS.md`. It is the single source of truth for the feature. Read the **MusicApp Primer Prompt** first (conventions, shared components, bug classes); this plan assumes it and does not repeat it. Where this plan and the uploaded project files disagree, the files win; correct this plan in the same delivery.

## 0 Revision history

**Update policy (the user's choice, 2026-10-02).** This plan is **not** updated with every delivery. The user asks for an update when he needs one. Deliveries record their changes in the CHANGELOG only. When this plan is next updated, keep this note.

| Version | Date | Change |
|---|---|---|
| 2.0.0 | 2026-10-05 | Parts B to K delivered (0.40.0 to 0.49.0). Status board finalised; section 13 records the delivered state, deviations from this plan and what is still unverified; section 3.1 marked historical. Primer text for 3.3.0 is in `docs/PRIMER_SECTION_9_12.md`. |
| 1.2.0 | 2026-10-03 | Probe run 1 recorded (Navidrome 0.61.2). Added version-aware capabilities (3.5), the evaluation barrier and full-field updates (part C), capability gating in B, E, I, J. Probe v2 (0.39.2). |
| 1.1.0 | 2026-10-02 | Part A delivered (0.39.1). Added: partial-PUT preservation check, native-API stability risk, full-field updates in part C. |
| 1.0.0 | 2026-10-02 | Initial plan, written against app 0.39.0. |

## 1 Status board (final: all parts delivered, 0.49.0)

| Part | Target version | Title | Status |
|---|---|---|---|
| A | 0.39.1, 0.39.2 | Navidrome native API probe and verified facts | delivered 0.39.1 and 0.39.2; run 1 recorded (section 11); the probe v2 report is not recorded in this document |
| B | 0.40.0 | Criteria package, field catalogue, self-test (backend, inert) | delivered 0.40.0 (self-test now 645 checks) |
| C | 0.41.0 | Native client and playlist CRUD API (backend) | delivered 0.41.0; live check `tools/check_playlist_api.py` |
| D | 0.42.0 | Playlists tab upgrade (both visibilities, badges, rule pills, delete) | delivered 0.42.0 |
| E | 0.43.0 | Save the Library filter as a smart playlist (today's pills) | delivered 0.43.0 |
| F | 0.44.0 | Library data path moves to the criteria model (no visible change) | delivered 0.44.0 (timings in the CHANGELOG) |
| G | 0.45.0 | Field picker and condition pills, Tier 2 fields, include/exclude | delivered 0.45.0 |
| H | 0.46.0 | Multi-value (OR) pills and extended Library sort | delivered 0.46.0 |
| I | 0.47.0 | Edit round trip (load a playlist's rules into the Library) | delivered 0.47.0 |
| J | 0.48.0 | Tier 3 fields, dashed "applies on save" pills, server-only sorts | delivered 0.48.0 |
| K | 0.49.0 | Documentation, style guide, final QA | delivered 0.49.0 |

Parts were strictly ordered; each depended on the ones before it and shipped on its own (one part per delivery). Any further work on this feature starts from section 13, not from the part descriptions, which are kept as the record of intent.

## 2 Purpose, vision and confirmed decisions

**Vision.** The Library tab's filter and sort controls become the editor for Navidrome smart playlists. The user builds a filter in the Library, presses "Save as playlist", and Navidrome gets a smart playlist with equivalent rules. The Library filter vocabulary grows from three pill types (artist, album, genre) to the full set Navidrome supports, without cluttering the UI.

**Decisions confirmed by the user** (do not reopen):

1. Smart playlists are written through **Navidrome's native REST API** (the same interface Feishin uses), not `.nsp` files.
2. **One shared filter model** (the "criteria model") serves the Library, the save dialog and, later, other consumers. No second filter implementation.
3. **Visibility is chosen by the user at save time** (Private or Public). The Playlists tab lists **both** visibilities.
4. **Dashed pills are allowed in the Library.** A pill whose field only Navidrome can evaluate (for example play count) appears dashed, meaning "applies when the playlist is saved, not previewed here". The Library list ignores such pills; the result counter says how many rules are not previewed.
5. A pill may hold **any number of values**, combined with OR (for example Genre: Rock, Metal, Jazz). Values are unlimited.
6. Server-only **sort** keys and a secondary "then by" key appear in the **save dialog only**. The Library sort menu stays small.
7. The user wants **no code explanations in chat**; feedback is on architecture and algorithms. UI clarity improvements are welcome unprompted.
8. The app is **version-aware** (section 3.5). It must work against whatever Navidrome version the user runs, hide features that version lacks, and say why. The user's server was Navidrome 0.61.2 at probe time; whether to upgrade is the user's open choice and the plan works either way.

## 3 Facts the implementer must know

### 3.1 Verified in the 0.39.0 project files

> **Historical.** Section 3.1 describes the code as it was at 0.39.0, before parts B to K. It is kept to explain why the parts are shaped as they are. The code at 0.49.0 is described in section 13; where they differ, the files win. Statements below that are no longer true: the Library read path (now POST `/api/criteria/*`), pills (now canonical conditions), toasts without actions, no smart icon, public-only playlists.

- Library filter state (`static/js/state.js`): `filters = { search, pills }`; `pills` are `{type: "artist"|"album"|"genre", value}` ANDed together. Sort state: `sortKey` (`added`, `track`, `track_no`, `artist`, `album`, `year`, `random`), `sortDir` (-1 desc, 1 asc), `randomSeed`. All persisted in `gm.viewState.v1` under `genres` (`static/js/view-state.js`, schema-driven; one line per setting).
- Library reads data through GET `/api/tracks`, `/api/facets`, `/api/suggest`, `/api/suggest/category`. Call sites that build those queries: `static/js/table.js` (`buildQuery`, around lines 2, 51, 270, 294-309), `static/js/selection-actions.js` (line ~44, select all matches), `static/js/combos.js` (line ~6, facets), `static/js/filter-bar.js` (lines ~206 and ~224, suggest). Query strings come from `filterParams()` in `filter-bar.js`.
- Backend filter and sort live in `app/navidrome_reader.py`: `_matches_pills`, `_search_hit` (accent- and case-folded, matches track title, **album artist** and album), `_sort_tracks` (two-pass stable sort: album-order tie-break first, then the chosen key; random uses a seeded hash), `get_tracks`, `get_facets`, `get_suggestions`, `get_suggestion_category`. An artist pill matches the **album artist**.
- The track cache (`_song_to_track`) holds: `id`, `track` (title), `artist`, `album_artist`, `album`, `year`, `genres` (list), `path`, `added` (ISO), `cover_art`, `rating` (0-5, 0 = unrated), `starred`, `album_id`, `artist_id`, `album_artist_id`, `album_rating`, `album_starred`, `disc_no`, `track_no`. It has **no** play count, last played, loved date, duration, bitrate, codec or any other tag.
- The cache is a snapshot: built at startup and after scan or commit. `path` is overlaid from Navidrome's database and joined to `music_root` (`_resolve_path`); `music_root` is assumed equal to Navidrome's MusicFolder.
- Playlists: `app/routes/playlists.py` reads through the Subsonic API only (`navidrome_client.get_playlists`, `get_playlist`), and lists **public playlists only** (`if p.get("public")`). `GET /api/playlists/{id}` returns library-cache tracks in playlist order plus a `missing` count. The tab is `static/views/playlists.js` (carousel of tiles, header, stats, tracklist); last selection is `playlists.activeId` in view state.
- `static/js/shared/ui.js`: `GM.ui.modal({title, body, buttons, wide, danger, onClose})` returns `{overlay, modal, body, close}`; `GM.ui.confirm`, `GM.ui.prompt`, `GM.ui.toast(message, {kind, ms})` (**no action button support**), `GM.ui.icons` (has `edit`, `trash`, `plus`, `more`, `copy`, `shuffle`; **no** lock, unlock or smart glyph).
- Pill colors are CSS variables in `static/css/components.css` (around line 834): `.filter-pill--artist` amber, `--album` green, `--genre` teal, each setting `--kind` and `--kind-dim`. `.view-menu-seg` (segmented control) is generic and lives in `components.css` (line ~452).
- Keybinds: `ACTIONS` array in `static/js/keybinds.js`; an action with `default: null` is unassigned. Dispatch is through the `gm:keybind` event only.
- `app/main.py` registers routers with `app.include_router(...)` and imports them from `.routes`.
- Class scripts load in the order listed in `static/index.html` (lines ~598-621). New classic scripts must be inserted in the correct position (see each part).

### 3.2 From the Navidrome smart-playlist documentation (checked 2026-10-02)

- A smart playlist is a rules object: a top-level group `all` (AND) or `any` (OR) holding conditions; the two logics cannot be mixed at one level, but groups may be nested. Optional keys: `sort`, `order`, `limit`, `limitPercent` (1-100), `refreshDelay`.
- Operators: `is`, `isNot`, `gt`, `lt`, `contains`, `notContains`, `startsWith`, `endsWith`, `inTheRange` (inclusive), `before`, `after` (dates `YYYY-MM-DD`), `inTheLast`, `notInTheLast` (days), `inPlaylist`, `notInPlaylist` (by `id` or `path`), `isMissing`, `isPresent` (single field mapped to a boolean). There is **no** `notStartsWith`, `notEndsWith`, `gte` or `lte`.
- Sort: comma-separated field names; `+` or `-` prefix per field; `random` is a pseudo field. The global `order` field reverses **all** sort fields. Sort field names are case-insensitive in practice (the docs use both `lastPlayed` and `lastplayed`).
- Fields: see the table in section 6.1. Fields prefixed `album` or `artist` describe the parent album or artist. Any tag not listed (for example `mood`) and any role (for example `composer`) is also usable. Booleans must not be quoted; dates are `YYYY-MM-DD`; `filepath` is relative to the MusicFolder.
- A smart playlist is re-evaluated each time it is accessed, at most once per `SmartPlaylistRefreshDelay` (default 5 s). `refreshDelay` on the playlist overrides this and accepts duration strings with `h`, `m`, `s`, `d`, `w` (for example `12h`, `1d`, `1w`, `1d12h`); it is a rolling window from the last evaluation. The current docs say editing the rules always takes effect on the next access; **this was observed NOT to hold on 0.61.2** (section 3.4).
- The playlist's tracks are read-only. Evaluation uses the **playlist owner's** play counts, ratings and loved state.
- Referenced playlists (`inPlaylist`) must be accessible to the owner; an inaccessible reference silently matches nothing.
- `contains` is SQL-based; underscores and similar characters may behave unexpectedly. It is not accent-insensitive.

### 3.3 From Navidrome's pull requests (found 2026-10-02)

Feishin updates smart-playlist rules with a **partial `PUT /api/playlist/{id}` whose body contains `rules`**; `name`, `comment`, `public` and `owner` are separate fields of the same playlist record, and omitted fields are preserved.

### 3.4 Probe results (run 1: Navidrome 0.61.2, 2026-10-02; full table in section 11)

Confirmed on 0.61.2:

- Login `POST /auth/login`; token header `x-nd-authorization: Bearer <token>`.
- List `GET /api/playlist` (array, `X-Total-Count`, paging by `_start`, `_end`, `_sort`, `_order`). A record has `comment`, `createdAt`, `duration`, `evaluatedAt`, `id`, `name`, `ownerId`, `ownerName`, `path`, `public`, `rules`, `size`, `songCount`, `sync`, `updatedAt`, `uploadedImage`. `rules` is null for a regular playlist, so **smart = rules is not null**.
- Create `POST /api/playlist` with `name`, `comment`, `public` and `rules` (an object) returns **only `{"id": ...}`**.
- Update `PUT /api/playlist/{id}` returns the full record. `sort`, `order`, `limit` and `limitPercent` are stored verbatim.
- A **partial `PUT` blanks the omitted `name` and `comment`** (fixed in Navidrome 0.62.0). Omitted `rules` and `public` were kept.
- Delete returns `{}`; reading the deleted id afterwards returns **500**, not 404.
- `isMissing` and `isPresent` are rejected with 422 (added in 0.62.0). `refreshDelay` is accepted and **silently dropped**, inside `rules` and at record level (per-playlist refresh delay arrived later, believed 0.64.0).
- `filepath` is relative to the MusicFolder with forward slashes, for example `Artist/Album/1-01 - Title.mp3`; a `filepath` `contains` rule evaluated correctly.
- **Evaluation timing.** Navidrome evaluates a smart playlist on the first access after its refresh window (5 s) has expired, using the rules stored at that moment. On 0.61.2 a rules change does **not** reset the window, so a read within about 5 s of an edit still shows the previous rules' tracks. A record is stale exactly when `evaluatedAt` is older than `updatedAt`. A new playlist (`evaluatedAt` null) evaluates on its first access.
- **Two counts disagree.** For one evaluation of `genre is Rock`, the native record said 6942 tracks (equal to the Subsonic genre count) while Subsonic `getPlaylist` returned 6555 entries. Cause unknown (a likely candidate is tracks Navidrome flags as missing). The app displays and queues the Subsonic entries, so **use the entries count, never the native `songCount`**, for anything the user sees.

Not yet verified (probe v2 settles them; run 1 read counts before Navidrome had re-evaluated, so most counts in it are stale and must not be used): evaluation of `albumartist` and `artist`; sort, `order`, `limit`, `limitPercent` behavior; case sensitivity of `is` and `contains`; evaluation of `startsWith` on `filepath` (forward versus backslash); `notContains`, `notInTheLast` and the other operators' results; the time a saved edit takes to appear.

### 3.5 Server version and capabilities

Features are tied to Navidrome versions. The docs describe a newer server than 0.61.2. The app reads the version from Subsonic `ping` (`serverVersion`, for example `0.61.2 (aa84e645)`), caches it, and derives capability flags from one table in `app/criteria/fields.py` (`MIN_SERVER`).

| Capability | Needs Navidrome | Source | Below that version |
|---|---|---|---|
| Partial `PUT` keeps omitted fields | 0.62.0 | release notes | No effect: the app always sends full updates. |
| `missing` operator on tag and role fields | 0.62.0 | release notes | Operator hidden; saving it is refused with a clear message. |
| ReplayGain fields | 0.62.0 | release notes | Fields hidden. |
| `missing` on BPM, bit depth and text fields | after 0.62.0, release unconfirmed | PR 5603 | Treat as 0.64.0 until confirmed. |
| Per-playlist `refreshDelay`; a rules change resets the evaluation window | about 0.64.0, unconfirmed | PR 5790 | "Keep list for" hidden; the evaluation barrier (part C) waits for the window. |
| Album-level fields (`albumdateadded`, `albumdatemodified`, `albumduration`, `albumsongcount`, `albumsize`) | about 0.64.0, unconfirmed | PR 5899 | Fields and the "Album added" sort hidden. |
| A top-level `any` mixed with `all` is rejected | newer servers | PR 5759 | Not applicable: the app never mixes them at one level. |

Every "unconfirmed" row is verified by re-running `tools/probe_native_playlist.py` on the server in use; update `MIN_SERVER` and this table from the report. After any Navidrome upgrade, re-run the probe.

## 4 Architecture

```
Library UI (pills, sort)  --canonical pills-->  GM.libCriteria  --criteria JSON-->  FastAPI
Save dialog / Edit banner ----------------------------------------------------------^
                                                                                      |
   app/criteria/  model.py (Criteria)  fields.py (catalogue)  nsp.py (rules <-> criteria)  evaluate.py (local preview)
                                                                                      |
   app/navidrome_native.py  --REST /api/playlist (rules)-->  Navidrome (evaluates, owns the playlist)
   app/navidrome_client.py  --Subsonic getPlaylist--------->  tracks of a playlist (unchanged)
```

Principles:

- **Navidrome is the only authority for what a saved smart playlist contains.** The local evaluator exists only to preview in the Library and to count in the save dialog. It covers fields the cache holds.
- **The criteria model is the only filter representation** on the wire between the browser and the backend. Navidrome rules JSON appears only inside `app/criteria/nsp.py` and `app/navidrome_native.py`.
- **Field knowledge lives in one backend catalogue** (`app/criteria/fields.py`) served to the browser. Adding a field is a catalogue entry, not UI code.
- **Lossless round trip.** A playlist created elsewhere may contain rules the builder cannot represent. Those are carried as opaque "preserved" fragments and re-emitted untouched.
- Browser never calls Navidrome (primer rule). Subsonic stays for tracks, covers, scrobbles; the native client is used only for playlist records and rules.

## 5 The criteria model

### 5.1 Wire shape (JSON object, validated by Pydantic 2 in `app/criteria/model.py`)

| Key | Type | Meaning |
|---|---|---|
| `search` | string, default empty | Free text. Semantics: folded substring over title, album artist and album (OR across the three). In rules it becomes one nested `any` group of three `contains` conditions. |
| `conditions` | list of Condition | ANDed together. |
| `sort` | list of SortKey | Ordered keys. Empty means "no explicit sort". |
| `tiebreak` | bool, default true | Append the album-order tie-break (section 6.3) to the sort. |
| `limit` | object `{mode: "none"\|"count"\|"percent", value: int}` | Default `none`. |
| `refresh_delay` | string or null | Duration string, for example `1d`. Null = Navidrome default. |
| `preserved` | list of objects `{rule: <raw rule fragment>}` | Opaque fragments the builder cannot represent; re-emitted verbatim inside the top-level `all`. |
| `extras` | object | Unknown top-level rule keys, passed through untouched. |

**Condition**: `field` (catalogue key or a valid custom tag name `[a-z0-9_]+`), `op` (operator id, section 6.2), `values` (list; semantics per operator), `negate` (bool, default false).

**SortKey**: `field`, `dir` (`asc` or `desc`).

`random_seed` is **not** part of criteria. It is a Library-only request parameter that keeps pagination stable.

### 5.2 Semantics

- Top level is always AND.
- A condition with several `values` means **any of the values** (OR). With `negate` it means **none of the values**.
- `between` takes exactly two values (inclusive). `in_last` takes one positive integer (days). `missing` takes none. `is`, `contains`, `starts_with`, `ends_with` take one or more values (starts_with and ends_with: exactly one). Comparison operators take one value.
- Validation rejects an unknown field, an operator not allowed for the field's type, wrong arity, a malformed date, or an empty criteria (no search, no conditions, no preserved fragments).

### 5.3 Worked example

Library state: genre pill with values Rock and Metal, Year 1981-1990, Rating at least 4, search text `live`, sort Added descending.

Criteria: search `live`; conditions: genre `is` [Rock, Metal]; year `between` [1981, 1990]; rating `gt` [3]; sort: dateadded desc; tiebreak true.

Rules sent to Navidrome: top-level `all` containing, in order: an `any` group of two `is` conditions on genre; `inTheRange` on year with `[1981, 1990]`; `gt` on rating with 3; an `any` group of three `contains` conditions (title, albumartist, album) with `live`. Sort string: `-dateadded,albumartist,album,discnumber,tracknumber,title`. No `order` key.

## 6 Translation rules (implemented in `app/criteria/nsp.py`)

### 6.1 Field catalogue

Each catalogue entry (`FieldDef` in `fields.py`) carries: `key` (the rules field name, lowercase), `label`, `group`, `type` (`text`, `tags`, `number`, `decimal`, `date`, `bool`), `integer` (bool), `cache_key` (or none), `local` (filter can be evaluated from the cache), `sortable`, `sort_local`, `enabled` (shown in the picker). Entries with `enabled = False` are still known to the translators so imported rules round-trip; they are hidden until their part switches them on.

**Enabled from part B (Tier 2, all `local`):**

| Key | Label | Group | Type | Cache key | Notes |
|---|---|---|---|---|---|
| `albumartist` | Artist | Library | text | `album_artist` | The existing artist pill. |
| `artist` | Track artist | Library | text | `artist` | |
| `album` | Album | Library | text | `album` | |
| `title` | Title | Library | text | `track` | |
| `genre` | Genre | Library | tags | `genres` | Multi-valued: `is` matches any genre; `missing` = empty list. |
| `year` | Year | Library | number, integer | `year` | Missing = none or 0. |
| `dateadded` | Date added | Library | date | `added` | |
| `filepath` | Path | Library | text | `path` | Navidrome compares MusicFolder-relative paths with forward slashes (verified, section 3.4); convert the cache's `path` the same way. Confirm `startsWith` with probe v2. |
| `tracknumber` | Track number | Library | number, integer | `track_no` | 0 = untagged = missing. |
| `discnumber` | Disc number | Library | number, integer | `disc_no` | |
| `rating` | Rating | Ratings and favorites | number, integer | `rating` | 0 = unrated. |
| `loved` | Loved | Ratings and favorites | bool | `starred` | |
| `albumrating` | Album rating | Ratings and favorites | number, integer | `album_rating` | |
| `albumloved` | Album loved | Ratings and favorites | bool | `album_starred` | |

**Sort-only locally computable:** `albumdateadded` (minimum `added` over the album, album identity = album + album artist), `sort_local = true`, filter `local = false`.

**Known to the catalogue, `enabled = False` until part J (all `local = false`):**

- Listening: `playcount`, `lastplayed`, `dateloved`, `daterated`, `averagerating`.
- Album stats: `albumplaycount`, `albumlastplayed`, `albumdateloved`, `albumdaterated`, `albumdatemodified`, `albumduration`, `albumsongcount`, `albumsize`.
- Artist stats: `artistrating`, `artistloved`, `artistplaycount`, `artistlastplayed`, `artistdateloved`, `artistdaterated`.
- File: `duration`, `size`, `bitrate`, `bitdepth`, `samplerate`, `channels`, `codec`, `filetype`, `bpm`, `hascoverart`, `datemodified`, `missing`.
- Dates: `date`, `originalyear`, `originaldate`, `releaseyear`, `releasedate`.
- Text and tags: `comment`, `lyrics`, `discsubtitle`, `albumcomment`, `catalognumber`, `sorttitle`, `sortalbum`, `sortartist`, `sortalbumartist`, `explicitstatus`, `compilation`.
- ReplayGain (type decimal): `rgtrackgain`, `rgtrackpeak`, `rgalbumgain`, `rgalbumpeak`.
- MusicBrainz ids (text): `mbz_album_id`, `mbz_album_artist_id`, `mbz_artist_id`, `mbz_recording_id`, `mbz_release_track_id`, `mbz_release_group_id`.
- Advanced: `library_id`; custom tags (free field name, type text); the `in_playlist` operator.

### 6.2 Operators

| Operator id | Rules operator | Negation (`negate = true`) | Notes |
|---|---|---|---|
| `is` | `is` | `isNot` | Several values: nested `any` of `is`; negated several: each value as `isNot` inside the top-level `all`. |
| `contains` | `contains` | `notContains` | Same multi-value treatment. Local: folded substring. |
| `starts_with` | `startsWith` | not available | |
| `ends_with` | `endsWith` | not available | |
| `gt` | `gt` | not available (use `lt`) | Strict. |
| `lt` | `lt` | not available (use `gt`) | Strict. |
| `between` | `inTheRange` | `any` of `lt` low and `gt` high | Inclusive on both ends. |
| `before` | `before` | not available | Dates. |
| `after` | `after` | not available | Dates. |
| `in_last` | `inTheLast` | `notInTheLast` | Days. |
| `missing` | `isMissing: true` | `isMissing: false` (equals "present") | One operator; `negate` flips it. Needs Navidrome 0.62.0 (section 3.5). |
| `in_playlist` | `inPlaylist` with `id` | `notInPlaylist` | Part J. |

**Integer convention.** The model stores only strict `gt` and `lt`. For `integer` fields the UI renders and edits them as inclusive: stored `gt 3` is shown "at least 4"; stored `lt 5` is shown "at most 4". Decimal fields show strict "greater than" and "less than". One helper in `GM.criteria` owns this conversion; never convert anywhere else.

### 6.3 Sort

- Library sort key to catalogue field: `added` to `dateadded`, `track` to `title`, `track_no` to `tracknumber`, `artist` to `artist`, `album` to `album`, `year` to `year`, `random` to `random`. Served to the browser as `library_sort_map` by `GET /api/criteria/fields`; the browser must not hard-code it. Library `sortDir` -1 means `desc`, 1 means `asc`.
- Rules sort string: keys joined by commas; `-` prefix only for descending; ascending has no prefix. **Never emit the global `order` field**: it would also reverse the tie-break, which the app keeps ascending.
- **Tie-break.** When `tiebreak` is true and the primary key is not `random`, append `albumartist, album, discnumber, tracknumber, title`, skipping any already present. This reproduces the app's `_album_order_key` and keeps each album's tracks together (see Navidrome docs example 8).
- **Reading rules back.** Split on commas, trim spaces, lowercase names, apply `+`/`-`. If a global `order` of `desc` is present, flip every key and drop `order` (meaning preserved, text normalized). If the sort ends with the exact tie-break sequence, strip it and set `tiebreak = true`; otherwise set `tiebreak = false` so a foreign playlist is not altered on re-save.
- Random: Library uses a client seed; Navidrome re-rolls on every evaluation. `refresh_delay` is the equivalent control and is exposed in the save dialog as "Keep list for".

### 6.4 Limit and refresh

`limit.mode = count` emits `limit`; `percent` emits `limitPercent`; never both. `refresh_delay` emits `refreshDelay` **inside `rules`** and only when the server supports it (section 3.5); older servers silently drop it, so the backend refuses rather than pretending it was saved.

### 6.5 Reading rules (`from_rules`) - algorithm

1. If the top level is `any`, store the whole rules object as one preserved fragment and leave `conditions` empty (the UI shows one opaque "Custom rules" pill; the playlist remains savable for name, comment and visibility only).
2. For each child of the top-level `all`:
   - A nested `any` whose children are `contains` on `title`, `albumartist`, `album` with the same text becomes `search`.
   - A nested `any` whose children are all the same positive operator on the same field becomes one multi-value condition.
   - A simple operator child becomes a condition; `isNot`, `notContains`, `notInTheLast`, `notInPlaylist` and `isMissing: false` set `negate`.
   - A pair of `lt` and `gt` on one field inside a nested `any` becomes a negated `between`.
   - Anything else becomes a preserved fragment.
3. Parse sort, limit, refresh delay as in 6.3 and 6.4. Unknown top-level keys go to `extras`.
4. `to_rules(from_rules(x))` must be semantically identical to `x` for every input (verified by the self-test).

### 6.6 Accepted divergences between local preview and Navidrome

Local text matching is accent- and case-folded (Navidrome's `contains` is not accent-insensitive). Date `before`/`after` boundaries may differ by a day. Tie-break handling of untagged track and disc numbers is the app's rule (untagged after numbered; untagged disc = 1), not Navidrome's null ordering. These are documented limitations, not bugs.

## 7 File inventory

### 7.1 New files

| Path | Part | Purpose |
|---|---|---|
| `tools/probe_native_playlist.py` | A | One-shot diagnostic against the user's Navidrome: logs in, creates and deletes a throwaway smart playlist, prints raw responses. |
| `app/criteria/__init__.py` | B | Package exports. |
| `app/criteria/fields.py` | B | Field catalogue (section 6.1), operator table, `LIBRARY_SORT_MAP`, refresh-delay options. |
| `app/criteria/model.py` | B | Pydantic models `Condition`, `SortKey`, `Limit`, `Criteria`; validation; `from_legacy(search, artists, albums, genres)`. |
| `app/criteria/nsp.py` | B | `to_rules(criteria)` and `from_rules(rules)` (sections 6.2 to 6.5). |
| `app/criteria/evaluate.py` | B | `fold()`, local evaluation over the cache snapshot, local sort, `skipped` reporting. |
| `app/routes/criteria.py` | B (fields), F (query endpoints) | `/api/criteria/*`. |
| `tools/criteria_selftest.py` | B | Standalone assertion script (no pytest): round trips and evaluator parity. |
| `app/navidrome_native.py` | C | Native REST client: login, token cache, playlist list, get, create, update, delete. |
| `static/js/shared/criteria.js` | D | `GM.criteria`: field catalogue cache, labels, read-only pill rendering, integer convention helper. |
| `static/js/shared/smart-playlist-dialog.js` | E | `GM.smartPlaylist`: the save dialog. |
| `static/js/library-criteria.js` | E (bridge), F, G | `GM.libCriteria`: Library state to criteria JSON, canonical pills, request bodies. |
| `static/js/shared/condition-editor.js` | G | `GM.conditionEditor`: popover (modal on phones) that edits one condition. |
| `static/js/library-edit-mode.js` | I | `GM.libEdit`: edit-mode banner, stash and restore, the single exit function. |
| `docs/SMART_PLAYLISTS.md` | this plan | Kept current by every part. |

No new CSS files: extend `static/css/components.css` (shared pieces), `static/css/views/genres.css` (Library-only), `static/css/views/playlists.css` (Playlists tab).

### 7.2 Changed files (by part)

| File | Parts | Change |
|---|---|---|
| `app/main.py` | B, (C) | Import and register `criteria` router; no new router for C (playlists router exists). |
| `app/routes/playlists.py` | C | Both visibilities, `smart` and `public` flags, rules in detail, create, update, delete. |
| `app/navidrome_reader.py` | F | Criteria-aware query functions; legacy functions delegate to them; `_fold` aliases `criteria.evaluate.fold`. |
| `static/index.html` | D?, E, G, H, I, J | New script tags (positions below), ribbon button, view-menu rows, edit banner. |
| `static/js/shared/ui.js` | D, E | New icons (lock, unlock, smart, save); `GM.ui.toast` gains an optional action button. |
| `static/js/view-state.js` | E, I | New groups `smartPlaylist` (last visibility) and `libraryEdit`. |
| `static/js/state.js` | G | Canonicalize persisted pills on boot. |
| `static/js/filter-bar.js` | E, F, G, H | Save button visibility, suggest popup "Filters" category, canonical pills, multi-value, dashed style. |
| `static/js/table.js`, `selection-actions.js`, `combos.js` | F | Switch to criteria request bodies. |
| `static/js/init.js` | E, G, I | Button and keybind wiring; Save-as-Rule uses legacy-eligible pills only; edit-mode routing. |
| `static/js/keybinds.js` | E | New action `library.saveSmartPlaylist`, default null. |
| `static/views/playlists.js` | D, I | Both visibilities, badges, header rule pills, visibility toggle, delete, Edit rules. |
| `static/css/*` | D to J | As noted per part. |
| `docs/DESIGN_SYSTEM.md`, primer, `static/views/styleguide.js` | K | Documentation and style guide. |

**Script load order** (classic scripts, `static/index.html`): `shared/criteria.js` after `shared/detail.js` and before `details/album.js`; `shared/smart-playlist-dialog.js` and `shared/condition-editor.js` directly after it; `library-criteria.js` after `view-state.js` and **before** `state.js` (state.js calls it at load time, so it must not depend on state.js); `library-edit-mode.js` after `rule-list.js`. New globals live only under `GM.*`; declare no top-level `let` or `const` (bug class 4).

## 8 Conventions for every part (Definition of Done)

1. Read the files you will change before editing. Ask for any file not provided. Preserve each file's line endings (most are CRLF) and use the same for new files.
2. One part per delivery. Small, verified steps inside the part.
3. Bump `VERSION` (first line only) to the part's target version. Add a `MusicApp CHANGELOG.md` entry at the top: newest first, one or two lines per update, grouped Added / Changed / Fixed.
4. Deliver a zip of the **whole project** with the correct structure, named `genre_manager_v<VERSION>.zip`.
5. Update this document in the same delivery: the status board, section 11 (verified facts) and anything the code contradicted.
6. Follow the primer: shared components and tokens only, no inline handlers, no global keydown, no new button class or accent color, keyed scroll lock, busy buttons with `.is-busy`, entity links through `GM.entityLink`, glyphs through `GM.ui.icons`, mobile checks against the dock and tab bar.
7. State in the reply what was verified and what was not (no browser available is a valid reason). Do not claim a check that was not run.

## 9 Parts

### Part A - Native API probe and verified facts (0.39.1)

**Goal.** Replace every item in section 3.4 with a recorded fact before any production code depends on it.

**New file.** `tools/probe_native_playlist.py`.

**Behavior of the probe.**

- Reads Navidrome URL, username and password from `config.json` (via `app/config.py`). Prints nothing secret.
- Uses only `requests` or `urllib` (match what `navidrome_client.py` uses; add no dependency).
- Wraps everything after the first playlist creation in `try/finally` so the throwaway playlist named `__gm_probe__` is always deleted, even on failure. It never touches any other playlist.
- Steps, each printed as a labeled raw response (status code, headers of interest, body):
  1. Subsonic `ping` for `serverVersion`.
  2. Native login; print the token's header name used and whether the response carries other fields.
  3. `GET /api/playlist` with and without pagination parameters; print the keys of the first record and whether any record has `rules`.
  4. Create a smart playlist with minimal rules (genre `is` a genre that exists in the library). Print the response.
  5. Read it back; print the record, noting where `rules`, `public`, owner and counts appear.
  6. Cases, each as a PUT of `rules` followed by a read-back and a Subsonic `getPlaylist` (print `songCount`): (a) `albumartist` `is` an existing album artist; (b) `artist` `is` an existing track artist; (c) `filepath` `startsWith` a relative folder (try forward slashes, then backslashes); (d) nested `any` of two genres; (e) `inTheLast` on `dateadded`; (f) multi-key sort `-dateadded,albumartist,album,discnumber,tracknumber,title`; (g) `limit`; (h) `limitPercent`; (i) `refreshDelay` inside `rules`, then at record level.
  7. PUT `{public: true}` and read back; PUT `{public: false}`.
  8. Subsonic `getPlaylists`: is the probe playlist listed, with `public` and `songCount`?
  9. Delete the playlist; confirm it is gone.
- Writes a plain-text report to `logs/probe_native_playlist.txt` and prints the same text.
- Also tries the standard `Authorization` header if `x-nd-authorization` is refused, tries `rules` as a JSON string if an object is refused, and compares each rules-only `PUT` against the stored name, comment and visibility.
- Optional flags: `--genre`, `--album-artist`, `--artist`, `--folder`, `--no-db`.
- **Run 1 (0.39.1) result:** recorded in sections 3.4 and 11. Its design had two flaws: it did not wait for Navidrome to re-evaluate after each rules change, so most track counts were stale, and its rules-only updates were blanked by the partial-PUT behavior, which contaminated later reads.
- **Probe v2 (0.39.2):** every case is a full `PUT` (name, comment, public, rules), then it polls until `evaluatedAt` is newer than `updatedAt` and reports the seconds waited; it checks sort order from the entries' year and date-added, limit and percent counts, case sensitivity, `startsWith` with both slash styles, the album-level sort, whether `refreshDelay` is stored, and compares Subsonic entries with the native count and the native `/tracks` total. Expect 3 to 5 minutes. Exercised only against a local mock, not a real Navidrome.

**Acceptance.** The user runs the tool once and pastes the report into the chat. The implementer then fills section 11 with each fact (or "failed: <message>") and records any deviation from this plan's expectations. If login or create differs from section 3.4, adjust parts B and C in this document before starting them.

**Delivery.** 0.39.1: the tool and this plan. 0.39.2: probe v2 and the plan updated with run 1. Part A is complete when the v2 report is pasted and section 11 has no pending rows.

### Part B - Criteria package and field catalogue (0.40.0)

**Goal.** Build the shared model and translators with no change in app behavior.

**New files.** `app/criteria/__init__.py`, `fields.py`, `model.py`, `nsp.py`, `evaluate.py`, `app/routes/criteria.py`, `tools/criteria_selftest.py`. **Changed.** `app/main.py` (register the router), `app/navidrome_client.py` (`get_server_version`).

**Specification.**

- `fields.py`: the catalogue in section 6.1 as data; operator definitions (id, label, symbol, negatable, arity, rules operator names); `LIBRARY_SORT_MAP`; refresh-delay options (Live = null, 1 hour, 6 hours, 1 day, 1 week); group ordering for the picker; **`MIN_SERVER`** (section 3.5) with `min_server` on every `FieldDef` and operator that needs a newer Navidrome, and `capabilities_for(version)` returning the feature flags (`missing_operator`, `refresh_delay`, `album_fields`, `replaygain_fields`).
- `model.py`: the models of section 5 with the validation of section 5.2. `from_legacy(search, artists, albums, genres)` builds a criteria whose conditions are `albumartist`, `album`, `genre` `is` single-valued, so every existing GET-parameter caller can be expressed.
- `nsp.py`: `to_rules` and `from_rules` exactly as sections 6.2 to 6.5, including preserved fragments and extras. `to_rules(criteria, server_version=None)` raises a validation error for an empty criteria and `UnsupportedByServer(feature, needs)` when a condition, sort key or `refresh_delay` requires a newer server than `server_version` (None means assume the newest, used by the self-test).
- `evaluate.py`:
  - `fold(text)` (accent- and case-folding, `lru_cache`); this becomes the single copy (part F aliases the reader's `_fold` to it). It must not import `navidrome_reader` at module top (avoids a cycle when F makes the reader import this module).
  - `evaluate(criteria, snapshot, random_seed="")` returns the matching tracks in order, plus `skipped` (indexes of conditions with a non-local field, which are treated as true) and `sort_skipped` (true when the primary sort key is not locally sortable; the list then falls back to album order).
  - Local operator semantics per field type as in 5.2 and 6.1; `filepath` converted to MusicFolder-relative with forward slashes.
  - Local sort: temporarily a faithful copy of the reader's two-pass `_sort_tracks` (album-order tie-break then the chosen key; seeded hash for random). The duplicate is removed in part F.
  - Performance target: filtering the full cache must not be measurably slower than `_matches_pills` (the Library re-filters on every keystroke). Short-circuit on the cheapest conditions first; memoize per-cache work such as album-added minimums keyed by the cache refresh stamp.
- `app/navidrome_client.py` gains `get_server_version(base_url, username, password)` (Subsonic `ping`, parsed to a tuple, cached for five minutes; returns None if unreadable, which means assume the newest).
- `routes/criteria.py`: `GET /api/criteria/fields` returns `{fields (enabled and supported by the server version), groups, ops, library_sort_map, refresh_delay_options (empty when unsupported), capabilities, server_version}`. Unsupported fields are listed under `unsupported` with the version they need, so the picker can show one note instead of silently omitting them.
- `tools/criteria_selftest.py`: standalone script with assertions covering (1) round trip `from_rules(to_rules(c)) == c` for a set of criteria including negation, multi-value, between, missing and preserved fragments; (2) `to_rules(from_rules(x))` equals `x` semantically for hand-written foreign rules including a top-level `any`; (3) sort parsing with spaces, mixed case and global `order`; (4) tie-break add and strip; (5) parity: for synthetic tracks and legacy-only criteria, `evaluate` returns the same ids in the same order as `navidrome_reader._matches_pills` plus `_sort_tracks` for every Library sort key and both directions.

**Acceptance.** The self-test passes and is described in the CHANGELOG; `GET /api/criteria/fields` returns the catalogue; no existing endpoint or UI behavior changed.

### Part C - Native client and playlist CRUD API (0.41.0)

**Goal.** The backend can list both visibilities, read rules, and create, update and delete playlists, using the facts in sections 3.4 and 11.

**New file.** `app/navidrome_native.py`. **Changed.** `app/routes/playlists.py`, and the docstring of `app/navidrome_client.py` (the native API is now used, for playlist records and rules only; it remains unsupported by the Navidrome maintainers).

**Specification.**

- `navidrome_native.py`:
  - Login with a thread-safe token cache keyed by URL and username; token sent as `x-nd-authorization: Bearer <token>`; one automatic re-login and retry on 401.
  - Typed error `NavidromeNativeError` carrying status, message and the server version.
  - Functions: list (all pages, using `_start`, `_end`, `_sort`, `_order` and `X-Total-Count`), get, create, update, delete. Every function returns a **normalized** dict: `id`, `name`, `comment`, `public`, `owner`, `owner_id`, `smart` (rules is not null), `rules`, `duration`, `created_at`, `updated_at`, `evaluated_at`. No other module sees a raw record. The native `songCount` is deliberately not exposed (section 3.4).
  - **Create** returns only an id on this server, so it reads the record back afterwards.
  - **Get** of an unknown id may return 500; map any 404 or 500 on a single-record read, after a list check, to a "not found" error.
  - **Update always sends `name`, `comment` and `public`** (taken from the current record when the caller did not change them) and sends `rules` only when the caller changed them. This protects against the pre-0.62 blanking behavior on every version.
- **Evaluation barrier** (`ensure_evaluated(playlist_id)`): after a create or a rules change, call Subsonic `getPlaylist`; read the native record; the playlist is current when `evaluated_at` is not older than `updated_at`. If it is not, sleep until the playlist's `validUntil` (or one second) and repeat, for at most 12 seconds, then give up and return the last result with `evaluation_pending: true`. On servers that reset the window on a rules change the first call suffices. Callers return the entries and the count from Subsonic, never the native count.
- `routes/playlists.py`:
  - `GET /api/playlists`: both visibilities, from the native list; each summary gains `smart`, `public`, `owner`. Sorted by name, case-insensitive. The tile track count for a smart playlist is only approximate until it has been opened (section 10 risk 7).
  - `GET /api/playlists/{id}`: unchanged track retrieval (Subsonic `getPlaylist`, library-cache tracks, `missing` count); the response gains `criteria` (from `nsp.from_rules`) when the playlist is smart, plus `public` and `evaluation_pending`.
  - `POST /api/playlists`: body `{name, comment, public, criteria}`; `criteria` optional (absent creates a regular empty playlist). Validates with the Pydantic model, converts with `to_rules(criteria, server_version)`, creates, runs the evaluation barrier, returns the summary with the entry count.
  - `PUT /api/playlists/{id}`: partial body (`name`, `comment`, `public`, `criteria`) from the caller, expanded to the full update described above. A `criteria` change runs the evaluation barrier.
  - `DELETE /api/playlists/{id}`.
  - Error mapping: validation error 422; `UnsupportedByServer` 422 with the version the feature needs (for example "Needs Navidrome 0.62.0; this server is 0.61.2"); Navidrome refusal 400 with its message; unreachable 502.
- Keep `GET /{id}/cover` unchanged. Route order: static paths must not collide with `/{playlist_id}`.

**Acceptance.** With curl or the browser console: create a smart playlist from a criteria containing a genre and a year range; it appears in Navidrome's own UI with the expected rules; `GET /api/playlists/{id}` returns `criteria` that round-trips; toggling `public` leaves name, comment and rules untouched (verify on this server, which blanks omitted fields); editing the rules then reading immediately returns the new tracks (the barrier works, and takes up to about 6 seconds on 0.61.2); deleting removes it and a second delete returns 404. A request using `missing` or `refresh_delay` on 0.61.2 is refused with the version message. The existing Playlists tab still works (it now also receives private playlists; its UI is adapted in part D).

### Part D - Playlists tab upgrade (0.42.0)

**Goal.** The tab shows both visibilities and makes smart and private playlists recognizable, and can toggle visibility and delete.

**New file.** `static/js/shared/criteria.js` (`GM.criteria`). **Changed.** `static/js/shared/ui.js` (icons: `lock`, `unlock`, `smart`), `static/index.html` (script tag), `static/views/playlists.js`, `static/css/views/playlists.css`, `static/css/components.css` (read-only pill variants).

**Specification.**

- `GM.criteria`: loads and caches `/api/criteria/fields` once; `field(key)`, `op(id)`; `describe(condition)` producing a label such as "Year 1981-1990", "Rating at least 4", "Genre: Rock, Metal" (first two values then "+N"), "Added in the last 30 days", "Genre is missing", with a "not" prefix when `negate`; the integer convention helper (section 6.2); `pillsHTML(criteria)` rendering read-only pills (search pill, one pill per condition, one opaque pill per preserved fragment) using `.filter-pill` classes with a neutral kind for non-legacy fields. Escape every value with `GM.escapeHtml`.
- Playlists tab:
  - Subtitle changes to "Playlists from Navidrome"; the empty state text no longer says "public".
  - Tiles show glyph badges in a bottom corner: smart, private. Each badge has a `title` and `aria-label` (no caption).
  - Smart playlist header shows one line of read-only rule pills, clamped, with a "+N" chip that expands the line.
  - Header glyph-only actions: lock/unlock (toggle visibility; optimistic update, rollback on failure), delete (behind `GM.ui.confirm`, danger), and a hidden placeholder for Edit rules (enabled in part I).
  - Opening a smart playlist already triggers evaluation through the track request; refresh the tile's track count from the detail response so counts do not stay stale.
- No change to selection, play, shuffle or queue behavior.

**Acceptance.** Private and public playlists both appear; a playlist created via part C's endpoint shows the smart badge and rule pills; visibility toggles and delete work; phone layout (carousel, header actions) checked against the dock and tab bar.

### Part E - Save the Library filter as a smart playlist (0.43.0)

**Goal.** From the Library, with today's pills, search text and sort, create a smart playlist.

**New files.** `static/js/shared/smart-playlist-dialog.js`, `static/js/library-criteria.js` (bridge only in this part). **Changed.** `static/index.html` (script tags; ribbon button `#saveSmartPlaylistBtn` inside `.pill-ribbon` next to `#pillClearAll`; view-menu row; both open the same dialog), `static/js/filter-bar.js` (button visibility), `static/js/init.js` (wiring), `static/js/keybinds.js` (new action `library.saveSmartPlaylist`, `default: null`, dispatched in `init.js` via `gm:keybind`), `static/js/view-state.js` (`smartPlaylist: { lastVisibility: "private" }`), `static/js/shared/ui.js` (`GM.ui.toast` optional `action: {label, onClick}`), `static/css/views/genres.css`, `static/css/components.css`.

**Specification.**

- `GM.libCriteria.fromLibrary()` builds a criteria from `filters` and the sort state: `search`; one single-value `is` condition per pill (`artist` to `albumartist`, `album`, `genre`); sort from `library_sort_map` and `sortDir`; `tiebreak: true`. `randomSeed` is excluded.
- Button visibility: shown only while a search, a pill or a non-default sort (default is Added descending) is active. Hidden otherwise. Update it inside `refreshFilterUI()` and wherever sort changes.
- Dialog (`GM.ui.modal`; full-screen under 560 px automatically):
  1. Name (required, trimmed); prefilled from the first pill value or "New smart playlist". Comment (optional).
  2. Visibility: segmented control (reuse `.view-menu-seg` styling) with Private and Public; preselect the stored `smartPlaylist.lastVisibility`, defaulting to Private on first use; store the choice on save.
  3. Rule summary: read-only pills from `GM.criteria.pillsHTML` and a match line "N tracks match now" using the Library's `totalMatching`.
  4. "Options" disclosure, collapsed: Limit (None, Count, Percent with a number field) and, **only when `capabilities.refresh_delay` is true**, "Keep list for" (Live, 1 hour, 6 hours, 1 day, 1 week, from `refresh_delay_options`) with a hint. On servers without it, show one muted line instead: "Keeping a list stable needs Navidrome <version> or newer". If the sort is Random the section opens by default; with the capability it shows "Random lists reshuffle on every refresh; keeping the list for a while keeps it stable", without it "Random lists reshuffle whenever the playlist is refreshed".
  5. Buttons: Cancel, Save. Save uses `.is-busy`; no caption swap. Errors from the API appear inline in the dialog.
- On success: toast "Saved <name>" with an action "Open" that stores the new id in `playlists.activeId` and navigates to `#playlists`.
- Plain-language description of "Keep list for", for the hint and tooltip: "Navidrome re-checks a smart playlist's rules every time it is opened. A random or recently-played list can therefore change often. Keeping the list for a period freezes the track list until that time passes."

**Acceptance.** A genre pill plus a sort saves a playlist that appears in Navidrome's UI with matching rules (tie-break present, no `order`), correct visibility, and a plausible track count; the Playlists tab lists it with the right badges; the dialog works on phone width; the keybind appears (unassigned) in Settings.

### Part F - Library data path on the criteria model (0.44.0)

**Goal.** Move the Library's reads onto the shared evaluator so later parts add fields without touching transport. **No visible change.**

**Changed.** `app/routes/criteria.py`, `app/navidrome_reader.py`, `static/js/library-criteria.js`, `static/js/table.js`, `static/js/selection-actions.js`, `static/js/combos.js`, `static/js/filter-bar.js`.

**Specification.**

- New POST endpoints (bodies carry the criteria JSON, avoiding URL-length limits): `/api/criteria/tracks` (`{criteria, page, page_size, random_seed}`, response as GET `/api/tracks` plus `skipped` and `sort_skipped`), `/api/criteria/facets` (`{criteria}`), `/api/criteria/suggest` (`{criteria, q, limit}`), `/api/criteria/suggest/category` (`{criteria, category}`), `/api/criteria/track-ids` (`{criteria, random_seed}` returning all ids in order, for select-all).
- Facets and suggestions keep today's rule: each list is narrowed by every condition **except those on its own field** (artist list ignores `albumartist` conditions, and so on).
- Reader: add criteria-based query functions; make `get_tracks`, `get_facets`, `get_suggestions`, `get_suggestion_category` build `Criteria.from_legacy(...)` and delegate, so Albums, Artists and the Rule List engine keep their GET endpoints and now share one evaluator. Make `_fold` an alias of `criteria.evaluate.fold`. Delete the duplicated sort and match code from `evaluate.py`/reader so exactly one implementation remains.
- Frontend: `GM.libCriteria.requestBody({page, page_size})` replaces `filterParams()`/`buildQuery()` at every call site listed in section 3.1. Select-all-matches may use `/api/criteria/track-ids`, keeping its current page-by-page fallback if simpler.
- Pills remain legacy objects `{type, value}` in this part; the bridge converts at the boundary.

**Acceptance.** Library behavior is indistinguishable: same results and order for every sort and direction, typing latency unchanged on the real library (record before/after timing in the CHANGELOG), suggestions and facet narrowing identical, select-all-matches, queue-all and tag editing unaffected. Re-run `tools/criteria_selftest.py` (parity now compares the reader's delegating functions against the pre-change expectations saved in the script).

### Part G - Field picker and condition pills, Tier 2 fields (0.45.0)

**Goal.** Users can add pills for any enabled field, edit operator and value, and exclude.

**New file.** `static/js/shared/condition-editor.js`. **Changed.** `static/js/state.js`, `static/js/library-criteria.js`, `static/js/filter-bar.js`, `static/js/init.js`, `static/js/genre-edit.js` and `combos.js` (only where they call `updateSaveEditAsRuleVisibility`), `static/index.html`, `static/css/components.css`, `static/css/views/genres.css`.

**Specification.**

- **Canonical pill shape** in the Library from this part on: `{field, op, values, negate}`. Legacy pills `{type, value}` in persisted view state and in callers (`addPill(type, value)`, `GM.filters.showArtist/showAlbum`, `applyGenreFilter`) are converted by `GM.libCriteria.canonicalize()` (artist to `albumartist`). `pillValues(type)` keeps working by reading canonical pills of that field with `is` and no negate. `GM.filters.showGenreInAlbums` and the Albums view keep their own legacy shape untouched.
- **Rule List compatibility.** "Save as Rule" (Library tools) accepts only legacy-eligible pills (field is one of the three, op `is`, one value, not negated). `GM.libCriteria.toLegacyPills()` returns null otherwise; in that case the Save-as-Rule control is hidden or disabled with an explanatory tooltip. Update `updateSaveEditAsRuleVisibility()` and the click handler in `init.js` accordingly.
- **Suggest popup.** Add a fourth category header "Filters" (neutral kind) after Genres, Artists and Albums. It is rendered client-side from the catalogue (no request). In the discovery view it appears collapsed; typing matches field labels and shows up to three matching fields under the header; clicking the header expands the full list grouped by catalogue group (Library, Ratings and favorites; more groups arrive in part J). Rows are keyboard stops under the existing contract (category headers and Back are stops; Enter drills or adds).
- **Adding a condition.** Choosing a field row creates a draft pill in the ribbon and opens the condition editor anchored to it. The draft joins `filters.pills` only when a valid value is committed; Esc or an outside click discards it. Committing calls the same path as `addPill` (`onFiltersChanged(true)`, which cancels the pending debounce, bug class 3).
- **Editing.** Clicking a pill body (or Enter/Space when focused) opens the editor for it. The "x" removes as today.
- **Condition editor.** Operator list per field type (section 6.2, only operators valid for the type); Include/Exclude segmented control, shown only when the chosen operator is negatable; value control by type: text input, number input (rating uses the star setter style via `GM.controls`), date input for `before`/`after`, day count for `in_last`, two inputs for `between`, Yes/No for booleans, none for `missing`. Inline validation; Apply and Cancel; Esc cancels. Popover on desktop, modal (full-screen under 560 px) on phones. Use `GM.ui.listNav` for list navigation; never consume Ctrl/Alt/Meta combos (bug class 8).
- **Pill rendering.** Reuse `GM.criteria.describe`. Color: `albumartist` amber, `album` green, `genre` teal (existing classes); every other field uses a new neutral kind class defined with existing tokens in `components.css`. Excluded pills carry a "not" prefix in the type tag; no new accent colors.
- Tier 2 fields from section 6.1 are active. All are locally evaluable, so no dashed pills yet.
- Persist canonical pills in the existing `genres.pills` view-state key (no new key). On load, drop pills whose field is not in the catalogue.

**Acceptance.** Each Tier 2 field can be added, edited, excluded where allowed, removed, and survives a reload; counter and list match expectations; the keyboard path works end to end; saving a playlist (part E dialog) from a mixed filter produces correct rules and reading it back in Navidrome matches the local preview count within the documented divergences; Rule List's Save-as-Rule still works for legacy-only filters and is disabled otherwise.

### Part H - Multi-value pills and extended Library sort (0.46.0)

**Goal.** One pill can hold many values (OR), and the Library sort menu offers locally computable extras.

**Changed.** `static/js/filter-bar.js`, `static/js/shared/condition-editor.js`, `static/js/library-criteria.js`, `static/index.html` (view menu), `static/js/view-state.js` (no schema change; `sortKey` accepts new keys), `static/js/init.js` (sort menu wiring), `static/css/components.css`, `static/css/views/genres.css`.

**Specification.**

- **Multi-value pills.** Applies to `is` and `contains` conditions. A "+" control (visible on hover and keyboard focus, always visible on touch) on the pill opens the suggest popup scoped to that field, headed "Add to <pill>"; picking a value appends it to the same pill. In the main suggest popup, Shift+Enter on a value adds it to an existing pill on the same field instead of creating a new pill. Duplicates (case-insensitive) are ignored. The label shows the first two values then "+N"; the condition editor lists every value as a removable chip; removing the last value removes the pill. Negated multi-value means none of the values. No limit on the number of values.
- **Library sort menu.** Keep the seven segmented keys. Add a "More sort options" disclosure in the same menu containing the locally computable keys: Rating and Album added (`albumdateadded`). Selecting one shows its name in the sort button label. Server-only keys are not offered here (decision 6).
- Save dialog needs no change: `fromLibrary()` already maps whatever sort key is active.

**Acceptance.** Three or more genres in one pill filter correctly (OR) and produce the nested `any` group in the saved rules; negation yields none-of; keyboard and touch both work; new sort keys sort correctly and persist across reload; rating sort places unrated tracks last in descending order.

### Part I - Edit round trip (0.47.0)

**Goal.** Load an existing smart playlist's rules into the Library, edit, and save back.

**New file.** `static/js/library-edit-mode.js` (`GM.libEdit`). **Changed.** `static/views/playlists.js` (enable the Edit rules action), `static/index.html` (banner `#libEditBanner` near `#commitBanner`; script tag), `static/js/view-state.js` (group `libraryEdit`), `static/js/init.js`, `static/js/filter-bar.js`, `static/css/views/genres.css`.

**Specification.**

- **Begin.** "Edit rules" on a smart playlist calls `GM.libEdit.begin(playlist)`: it saves the Library's current filter, sort and seed as a **stash**, loads the playlist's `criteria` as the working filter (search, canonical pills, preserved fragments as opaque pills that can be removed but not edited), keeps the playlist's `limit`, `refresh_delay`, secondary sort keys, `tiebreak`, `extras` and `preserved` in a held "options" object, and navigates to the Library. If an edit is already active, ask to discard it first.
- **Primary sort.** The Library sort menu edits only the first sort key. If the playlist's primary key is not a Library key (for example play count) the sort button shows "Playlist sort: <label>" until the user picks a Library key, which replaces the first key only.
- **Banner.** "Editing playlist <name>" with Save, Save as new, Discard. Save sends the new `criteria` (the backend expands it to a full update, so name, comment and visibility are untouched), waits for the evaluation barrier (the button stays busy; up to about 6 seconds on servers that do not reset the window) and shows the usual toast. Save as new opens the part E dialog prefilled from the held options. Discard (with a confirm when the criteria changed) restores the stash.
- **Single exit.** `GM.libEdit.exit({restore})` is the only way edit mode ends. Save, Discard, Clear all, a deleted playlist, and a failed load all call it. Clear all during edit mode clears the working criteria but keeps edit mode; Save is disabled while the criteria is empty.
- **Persistence.** The edit target, held options and stash persist in view state (`libraryEdit`) so a reload restores the banner and the working filter instead of leaving a ghost filter. Navigating to other tabs does not end edit mode; the Library shows the banner when revisited.
- Save as Rule (Rule List) is disabled while editing.
- Opaque fragments are re-emitted verbatim on save; a top-level-`any` playlist opens read-only for rules (banner offers only name/comment/visibility actions through the dialog).

**Acceptance.** Round trip: create in the Library, open in Playlists, Edit rules, change one pill, Save; Navidrome shows only that change. A playlist created by hand with a nested group edits without losing the group. Reload during edit restores the banner. Every exit path leaves no stale banner, filter or stash (test Save, Discard, Clear, reload, hash navigation, deleting the playlist from another tab).

### Part J - Tier 3 fields, dashed pills, server-only sorts (0.48.0)

**Goal.** The full Navidrome field vocabulary is available, with honest previews.

**Changed.** `app/criteria/fields.py` (flip `enabled` on the Tier 3 groups), `app/criteria/evaluate.py` (report skipped indexes; already planned), `static/js/shared/criteria.js`, `static/js/shared/condition-editor.js`, `static/js/shared/smart-playlist-dialog.js`, `static/js/filter-bar.js`, `static/css/components.css`, `static/css/views/genres.css`.

**Specification.**

- Fields and operators the server version cannot handle (section 3.5) are not offered; the picker ends with one muted line "N more fields need a newer Navidrome" built from the `unsupported` list. The picker gains groups: Listening, Album stats, Artist stats, File, Dates, Text and tags, ReplayGain, MusicBrainz, Advanced (with a "Custom tag…" entry asking for a field name validated as `[a-z0-9_]+`, and library id). Operators per type as in 6.2; decimal fields offer strict comparisons.
- `in_playlist`: the value control lists playlists from `/api/playlists`; the condition stores the playlist id and shows its name. A playlist that no longer exists renders as "Unknown playlist".
- **Dashed pills.** Any condition whose field has `local = false` renders with a dashed outline (`.is-preview-off`), a tooltip "Applies when the playlist is saved; not previewed here", and a small marker glyph. The Library list ignores these conditions (the backend treats them as true and reports their indexes in `skipped`). The ribbon counter reads "N tracks · K rules apply on save" when K > 0. The save dialog's summary repeats the notice.
- **Save dialog sorting.** Add "Then by" (up to two extra keys, direction each) listing every sortable field including server-only ones. The Library sort menu is unchanged (decision 6). When the dialog's primary sort comes from a server-only key set in edit mode, it is preserved.
- No cache enrichment is planned: dashed pills exist precisely so the cache snapshot is never asked to answer live statistics. (Optional later idea, out of scope: enrich the cache to preview stats, accepting staleness.)

**Acceptance.** A play-count rule saves and the resulting playlist in Navidrome matches expectations; the Library list does not change when a dashed pill is added, and the counter says so; custom tag and `in_playlist` rules round-trip; edit mode preserves dashed pills.

### Part K - Documentation, style guide, final QA (0.49.0)

**Changed.** `docs/DESIGN_SYSTEM.md` (condition pills, dashed variant, segmented control reuse, dialog, banner), `static/views/styleguide.js` (show the pill variants, the dialog and the banner; the style guide is a developer reference), the primer (new version 3.3.0 with a new section 9.12 "Smart playlists": the criteria model, endpoints, `GM.criteria`, `GM.libCriteria`, `GM.libEdit`, view-state keys, bug classes added in section 10), and this plan (final status, remove resolved unverified items).

**Final QA matrix** (record results in the CHANGELOG): desktop and phone; light and `body.no-transparency` glass fallback; keyboard-only walkthrough of add, edit, exclude, multi-value, save, edit round trip; reload at every state; Chrome, Firefox and Edge; a library-size timing check; all part acceptance lists re-run.

## 10 Risks and bug classes for this feature

1. **Preview versus result.** The cache is a snapshot and play statistics are not in it. Never present a locally computed count as authoritative for dashed conditions; the UI wording in parts E and J exists for this.
2. **Edit-mode state leaks** (bug classes 2 and 11 in the primer). Exactly one exit function; every entry and exit path tested; state persisted so reload cannot orphan it.
3. **Path semantics.** `filepath` must be MusicFolder-relative on both the local and Navidrome sides, with the separator verified in part A.
4. **Evaluator performance.** The Library re-filters on every keystroke; a slower evaluator will be felt immediately.
5. **Legacy compatibility.** Albums, Artists, the Rule List engine and saved rules keep the legacy GET parameters and pill shape. Do not change the shape of `rules.json` or the existing GET endpoints.
6. **Playlists tab behavior change.** The tab previously showed public playlists only; showing both also reveals existing private regular playlists. This was chosen deliberately; add a Smart/Private filter control only if the carousel becomes unwieldy.
7. **Smart playlist track counts** may be stale in the list until the playlist is accessed; always read counts from the detail response after a save or edit.
8. **Name collisions** between new classic-script globals and existing top-level names: use only `GM.*` namespaces.
9. **Default migrations.** The new keybind has no default, so no `DEFAULT_MIGRATIONS` row is needed; if a default is ever assigned, add the migration and bump `DEFAULTS_VERSION`.
10. **Native API stability.** The docstring of `app/navidrome_client.py` records that Navidrome's maintainers call the native `/api/*` API undocumented and unstable. Part A records the server version; a Navidrome upgrade can break `app/navidrome_native.py`. Keep all native-API knowledge inside that one module, include the server version in its error messages, and re-run `tools/probe_native_playlist.py` after upgrading Navidrome. Part C updates the client docstring to say the native API is used for playlist rules only.
11. **Version drift and evaluation lag.** Capabilities differ by Navidrome version (section 3.5), and on 0.61.2 an edit is not re-evaluated until the 5-second window passes. Never assume a fresh read reflects an edit: use the evaluation barrier, and never trust a native `songCount`.
12. **Documented divergences** (section 6.6) are expected; do not "fix" them by guessing Navidrome internals.

## 11 Verified facts log

Run 1 = `tools/probe_native_playlist.py` 0.39.1 against Navidrome 0.61.2 on 2026-10-02. Rows marked "stale" could not be verified because the probe read counts before Navidrome re-evaluated; probe v2 (0.39.2) settles them.

| Item | Result | Verified in |
|---|---|---|
| Server version | 0.61.2 (aa84e645), OpenSubsonic, Subsonic API 1.16.1 | run 1 |
| Native login | `POST /auth/login` with username and password returns `id`, `isAdmin`, `name`, `subsonicSalt`, `subsonicToken`, `token`, `username`; every response also carries a refreshed token header | run 1 |
| Token header | `x-nd-authorization: Bearer <token>` accepted; lifetime not tested (re-login on 401) | run 1 |
| List and paging | `GET /api/playlist` returns an array and `X-Total-Count`; `_start`, `_end`, `_sort`, `_order` work | run 1 |
| Record shape | keys listed in section 3.4; `rules` null for regular playlists; `evaluatedAt` null until first access | run 1 |
| Create | `POST /api/playlist` with rules as an object works; returns only `{"id"}`; rules stored as an object | run 1 |
| Update | `PUT` returns the full record; `sort`, `order`, `limit`, `limitPercent` stored verbatim | run 1 |
| Partial PUT | blanks omitted `name` and `comment`; keeps omitted `rules` and `public` (public only seen as false) | run 1 |
| Delete | 200 `{}`; reading the deleted id returns 500 | run 1 |
| `isMissing`, `isPresent` | rejected, 422 "Invalid request payload" (added in 0.62.0) | run 1 |
| `refreshDelay` | accepted (200) and silently dropped in both locations | run 1 |
| Evaluation timing | evaluates on first access after the 5 s window; a rules change does not reset the window on 0.61.2; stale iff `evaluatedAt` < `updatedAt`; Subsonic playlist entries carry `validUntil` | run 1 |
| `filepath` form | relative, forward slashes, for example `Dr. Feelgood/2006 - Down by the Jetty/1-16 - Stupidity.mp3`; `contains` on `filepath` evaluated correctly (18 tracks) | run 1 |
| Valid counts | `genre is Rock` 6555 entries (native 6942, genre count 6942); `genre isNot Rock` 5058 entries; `filepath contains "Dr. Feelgood"` 18 | run 1 |
| Native versus Subsonic count | differ for the same evaluation (6942 versus 6555); cause unknown | pending (v2) |
| `albumartist` and `artist` evaluate | PUT accepted and stored; evaluation stale | pending (v2) |
| Sort, global `order`, `limit`, `limitPercent` behavior | stored; evaluation stale | pending (v2) |
| Case sensitivity of `is` and `contains` | not tested | pending (v2) |
| `filepath` `startsWith`, forward versus backslash | accepted; evaluation stale | pending (v2) |
| Seconds from edit to visible new rules | not measured | pending (v2) |
| Subsonic `getPlaylists` lists smart playlists | yes, with `readonly: true`, `owner`, `songCount`, `validUntil`; `public` is omitted when false | run 1 |
| Subsonic `getPlaylist` triggers evaluation | yes | run 1 |
| Partial PUT, `refreshDelay` and `isMissing` on a newer server | not testable on 0.61.2; re-run the probe after any upgrade | pending |

### Still open after part K

Nothing in this log was added from the implementation work (parts B to K were tested against an in-memory fake Navidrome and the app's own self-test, never against a live server in that work). These stay **unverified** until `tools/probe_native_playlist.py` and `tools/check_playlist_api.py` (extended in 0.49.0) are run on the server in use, and their reports recorded here:

- every row marked "pending" above, and the `MIN_SERVER` value (`app/criteria/fields.py` says 0.64.0; the probe results behind it are not in this document);
- that a play count, last played, custom tag and in-playlist rule saved from the app evaluate in Navidrome as the pill says (part J acceptance), and that `check_playlist_api.py`'s new sections pass: multi-value any-of and none-of counts, negated year and date ranges, a hand-written playlist (nested group, limit, unknown keys) surviving an app edit, a top-level `any` reported as not editable;
- how Navidrome orders untagged numbers (year 0 versus none), which decides whether an untagged track should match "year at most 1990" or an excluded range (the app currently matches neither);
- that the real library's save-dialog count matches Navidrome's count within the documented divergences (section 6.6) for a mixed filter;
- the desktop and phone browsers not exercised (see section 13, QA).

## 12 Glossary

- **Criteria**: the app's filter model (section 5). **Rules**: Navidrome's smart-playlist JSON. **Condition**: one field/operator/values/negate unit. **Pill**: the Library's visual form of a condition. **Dashed pill**: a pill whose field Navidrome evaluates but the cache cannot. **Preserved fragment**: a rule the builder cannot represent, carried untouched. **Tie-break**: the album-order sort keys appended under every sort. **Keep list for**: the `refreshDelay` setting. **Stash**: the Library's own filter and sort saved while a playlist is being edited.

## 13 Delivered state (0.49.0)

Where this section and the files disagree, the files win.

### 13.1 What exists

| Area | Where | Notes |
|---|---|---|
| Filter model | `app/criteria/model.py`, `fields.py`, `nsp.py`, `evaluate.py` | 74 offered fields (14 previewable from the cache, the rest evaluated by Navidrome), custom tags, `labels` for every field in the catalogue payload |
| Native client and CRUD | `app/navidrome_native.py`, `app/routes/playlists.py` | full-field updates, evaluation barrier, `rules_editable` on `GET /api/playlists/{id}` |
| Library reads | `POST /api/criteria/tracks`, `track-ids`, `facets`, `suggest`, `suggest/category` | `browse` mode for the pill "Add to" popup; reader delegates to `evaluate.py` |
| Browser | `shared/criteria.js`, `shared/condition-editor.js`, `shared/smart-playlist-dialog.js`, `js/library-criteria.js`, `js/library-edit-mode.js`, `js/filter-bar.js` | see `docs/PRIMER_SECTION_9_12.md` |
| Tests and tools | `tools/criteria_selftest.py` (645 checks), `tools/check_playlist_api.py` (live Navidrome), `tools/probe_native_playlist.py` | the self-test keeps a frozen copy of the pre-0.44 filter as oracle |
| Docs | `docs/DESIGN_SYSTEM.md` (4, 4.1), `static/views/styleguide.js` (three smart-playlist sections), `docs/PRIMER_SECTION_9_12.md` | primer 3.3.0 text, to paste into the primer |

### 13.2 Where delivery differs from the part descriptions above

- **Whole catalogue in one go.** Part J enabled every Tier 3 field at once, including the Advanced group, `library_id` and the Playlists group; "Custom tag..." is an entry in the Filters list, not a field.
- **Custom tags are valid saved state.** Any `[a-z0-9_]+` name is accepted by the server and by the browser on reload; only ill-formed names are dropped.
- **Album added** sorts by the album's oldest track over the whole library (the part H text said "min date added of the album"; the first implementation used only the filtered tracks).
- **`browse` suggestions.** The scoped "Add to" popup needed a count-sorted mode with no random picks; the part H text did not foresee it.
- **Negated date ranges** are written as `before` / `after` (not `lt` / `gt`), so they read back as one condition.
- **Untagged numbers.** A track with no year (or no date added) matches neither Include nor Exclude. Treating it as 0 was tried and reverted: Navidrome's behaviour is unverified.
- **Save dialog sorting.** The first sort key is shown, not edited, so a server-only key set in edit mode is kept; "Then by" adds up to two more; any beyond three ride along.
- **Edit mode keeps playlist ids** in `in_playlist` rules and resolves names fresh whenever it displays them; a playlist being edited is left out of its own checklist.
- **Label catalogue.** `GET /api/criteria/fields` returns `labels` for every field (offered or not) so sorts and pills on a field the editor does not offer still read well.
- **`docs/SMART_PLAYLISTS.md` is not updated per delivery** (update policy, section 0).

### 13.3 QA record (part K)

Run on 2026-10-05 against the real app with an in-memory fake Navidrome and a DOM (jsdom). **No real browser or real Navidrome was used.**

- Backend: `tools/criteria_selftest.py` 645 checks, 0 failed.
- UI: three suites, about 330 checks in total: the filter and editor flows (parts G, H, J), the edit round trip (part I, plus Tier 3 and "Save as new" sort), and the final QA suite (style guide, accessibility audit, reload at ten saved states, edit mode through reload and hash navigation, glass fallback).
- Accessibility (automated proxy for the keyboard walkthrough): every control in the pill ribbon, the condition editor, the save dialog and the edit banner is a native `button`, `input` or `select` with an accessible name, none is removed from the tab order, no inline handlers, the operator list is a labelled listbox with `aria-activedescendant`, dashed pills carry text for screen readers. This is not a substitute for a manual keyboard and screen-reader pass.
- Reload: empty, search only, trailing-space search, legacy pills, every pill kind, random sort, extra sort keys, an in-playlist rule, an unknown sort key, junk pills, an open draft pill, and edit mode (reload while editing, then Save): each restores exactly or falls back safely, with no stray banner and no half pill.
- Timing (synthetic tracks, median of 11 runs): at 30,000 tracks every Library read is under 55 ms; at 100,000 tracks the slowest are rating sort (210 ms) and facets (181 ms), the typical list read 85 to 150 ms. Albums and the Rule List run on the same evaluator.
- Not done, because the tools were not available: Chrome, Firefox and Edge desktop, a real phone (390 px) and a tablet (820 px), a screen reader, a live Navidrome run of `check_playlist_api.py`, and a visual check of the glass fallback (only its behaviour was tested).
