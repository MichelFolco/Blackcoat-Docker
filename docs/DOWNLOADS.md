# Downloads (yt-dlp queue, beets auto-ID, NO MATCH)

Formerly the standalone Navi Suit app (1.6.x), merged in as `app/downloads/` in 0.59.0. The Downloads tab (queue, history, Beets card) arrived in 0.60.0; reviewing unmatched files (NO MATCH) in the browser arrived in 0.61.0.

## Boundaries

Blackcoat touches the package in three places only: `router.router` (mounted in `app/main.py`), `service.startup()` / `service.shutdown()` (app lifespan) and the `downloads` section of `config.json`. The package reaches back through `app/beets_lock.py` and `downloads/host.py` (what to do after beets changed files: ask Navidrome to rescan when auto-scan is on). Nothing else in `app/` imports from it.

## Files

| File | Role |
|---|---|
| `router.py` | HTTP and WebSocket API, all under `/api/downloads` |
| `service.py` | WebSocket hub, job manager, auto-ID loop, quiet import, NO MATCH start |
| `job_manager.py`, `storage.py` | yt-dlp queue and `download_history.jsonl` |
| `beets_runner.py` | `beet [-c main_config] import -q <folder>` and the unmatched counter |
| `nomatch_session.py` | interactive `beet -c <no_match_config> import -t <folder>` |
| `settings.py` | stored under `downloads` in `config.json` |
| `host.py` | the seam back to Navidrome |
| `album_search.py` | album search: artist name -> artists -> every album -> playlist URL, through `ytmusicapi` (cached 10 min) |

## Settings (`downloads` in config.json)

`save_dir`, `scan_auto_folder`, `scan_manual_folder`, `scan_path_history`, `auto_beet_start`, `beet_command` (default `beet`), `main_beet_config` (empty = beets' default config), `no_match_dir`, `no_match_beet_config`, `reid_beet_config` (the library re-identify profile, created from the Beets tab). (`auto_beet_idle_seconds` was removed in 0.70.0; a stored value is ignored.) No machine-specific path lives in code.

Migration: if `config.json` has no `downloads` section and `_app_settings.json` (the old Navi Suit file) is in the project folder, it is imported once and renamed `_app_settings.json.migrated`. Copy `download_history.jsonl` into the project folder too.

Gotcha: `save_config` rewrites the whole file, so `routes/settings.py` carries `downloads` over when the main Settings form is saved. Any new code that replaces the config must do the same.

## The shared beets lock (`app/beets_lock.py`)

At most one beets job (import, NO MATCH, later re-identify). Jobs declare the paths they touch; a job with no paths counts as touching everything. Tag commits (`POST /api/tracks/commit`, `POST /api/rules/commit`) declare their files with `beets_lock.writing(...)`. A commit on a file a beets job covers, or a job over files a commit is writing, is refused with HTTP 409. Commits on other files are never blocked, so an open NO MATCH session does not stop genre edits elsewhere. Release with the token from `acquire()`: a late release from a dead job must not clear a newer holder.

## API (`/api/downloads`)

- Jobs: `GET/POST /jobs`, `POST /jobs/clear`, `POST /jobs/load-history`, `DELETE /jobs/{id}`, `GET /yt-dlp-version`.
- Album search (YouTube Music, via `ytmusicapi`): `GET /album-search/artists?q=`, `GET /album-search/albums?artist_id=` (albums and singles, newest first), `POST /album-search/owned` (`{artist, titles}` -> which titles the library holds, `exact` or `similar`, one pass over the library; the music folder on disk is not read, so an unscanned download shows as missing until the review dialog's duplicate check), `GET /album-search/link?album_id=` (the `music.youtube.com/playlist?list=` URL for the URL box). Failures are 502 with a readable detail, a missing package is 501.
- Settings and folders: `GET/POST /settings`, `GET /scan-paths`, `POST /scan-paths`, `POST /scan-paths/remember`, `GET /scan-folder-list?mode=auto|manual`, `GET /fs/dirs?path=` (folder listing for a browser picker, any device), `GET /browse-folder` (native Tk dialog, loopback callers only; others get a 400).
- Beets: `GET /beets/status` (lock and active session), `POST /beets/import` (quiet import; the response equals the `beet_finished` event), `GET /beets/unmatched-count`, `GET /beets/nomatch-count`, `POST /beets/manual/start` (a chosen folder), `POST /beets/nomatch/start`, `GET /beets/nomatch/session`, `POST /beets/nomatch/answer|cancel|takeover`.
- Events: WebSocket `/api/downloads/ws?client_id=<id>`. First message `hello` (`client_id`, `nomatch` snapshot or null). Then job events, `beet_started`, `beet_output`, `beet_finished`, `beet_nomatch_started|output|prompt|owner|finished`, `library_changed`.

## NO MATCH sessions

Each session has a `session_id` and an `owner` (the client id that started it; a browser keeps its id in `sessionStorage` so a reload keeps ownership). Everyone receives output and prompts; only the owner may answer or cancel (403 otherwise); a stale `session_id` is a 409; `takeover` hands ownership over. A page that connects mid-session rebuilds from the `hello` snapshot (recent output, pending prompt). Ownership prevents two browsers racing to answer the same prompt; it is not authentication.

## Errors

`error` appears in `beet_finished` only when the run could not complete (beets missing, reader crash). A non-zero exit is `ok: false` with `returncode`. A request that cannot start is an HTTP error (400 config, 409 busy) and broadcasts nothing.

## Checks

`python tools/downloads_selftest.py` (also run by `tools/check_all.py`) starts the app on a free port with a temporary config and a fake `beet`.

## Frontend (0.60.0)

| File | Role |
|---|---|
| `static/js/downloads.js` | The store, `GM.downloads`: one WebSocket (opened at page load, reconnects with backoff, re-fetches everything on reconnect), the jobs, beets status, settings, and the header pill (`#downloadsPill`). Progress keeps arriving while another tab is open. |
| `static/views/downloads.js`, `css/views/downloads.css` | Explore > Download: search and results on the page; a `ui.drawer` (Queue button) holds identification and the jobs grouped as Needs you / In progress / Done. The header pill opens it (`gm:dl-queue`). Folders are set in Settings > Downloads. |
| `static/js/shared/folder-picker.js` | `GM.ui.folderPicker()`, the shared folder chooser (server-side listing, works from a phone). |
| `static/js/downloads-settings.js` | Settings > Downloads: the save folder. Saved by the main "Validate & Save" (after `/api/settings`, which keeps the `downloads` section). The beets options moved to Settings > Beets in 0.62.0. |

The browser keeps one value: `sessionStorage` key `gm.downloads.clientId`, a random per-tab id sent with the WebSocket so a reload keeps ownership of a NO MATCH session. It is not app data.

Header pill: hidden when idle; "N downloads" or "Beets working" (with the busy bar) while active; "NO MATCH open" in the primary tone while a session exists. Click opens the Downloads tab.

`tools/downloads_smoke.mjs` (via `check_all.py`) drives the store, view, picker and settings fields in jsdom with a stubbed fetch and WebSocket.

## NO MATCH review panel (0.61.0)

| File | Role |
|---|---|
| `static/js/nomatch-model.js` | Pure parser and model: beets output -> album blocks of cards, prompt -> option buttons. No DOM. |
| `static/js/nomatch-panel.js`, `css/views/nomatch.css` | The full-screen panel (`GM.nomatchPanel.open/close`). The stylesheet is linked in `index.html` because the panel lives on `<body>`. |
| `static/js/downloads.js` | Owns the live model in `state.review`, so output is collected while the panel is closed and a reload rebuilds it from the server snapshot. |

Behaviour:
- **Start** from the Beets card: "Review unmatched" (the NO MATCH folder) or "Review a folder...". The device that starts the session opens the panel; other devices get the header pill ("NO MATCH open") and can open it read-only.
- **Prompts become buttons.** Each beets option is a button (Apply primary, Skip / Use as-is / More soft, aBort danger), sending the option's shortcut key. Shortcut keys work in the panel (press A for Apply). During a candidate list each candidate card has a **Use** button that sends its number; Enter alone sends the default. Free-text prompts (artist, album, release id) show their question and the answer field.
- **Ownership.** Only the owner can answer or cancel; a non-owner sees the same cards, no buttons, and a Take over button. The header pill says "Answer needed" when beets is waiting on this device.
- **Closing the panel** (x or Escape) does not end the session; Cancel session does, after a confirmation.

Gotcha (parser): beets 2.10 wraps a long prompt over two lines. The first line arrives as ordinary output and only the unfinished last line arrives as the prompt, so `pushPrompt()` looks back up to four lines for the line that opened the prompt (it starts with the arrow, or `?` in older beets) and joins them. The data source line (`MusicBrainz`, `Beatport`) is deliberately kept on every candidate: for electronic music it is what separates two candidates with the same title.

`tools/nomatch_model_test.mjs` checks the parser against the real transcripts from the library re-identify spike.

## Beets settings (0.62.0)

Settings > Beets edits the beets config files themselves. Three profiles, each a real file the user also edits by hand:

| Profile | File setting | Used for |
|---|---|---|
| Auto ID (`intake`) | `main_beet_config`, or beets' own default config | the quiet import |
| NO MATCH review (`interactive`) | `no_match_beet_config` | the interactive review |
| Library re-identify (`reid`) | `reid_beet_config` | re-identify files already in the library (phase 5) |

**The single writer: `app/beets_config_store.py`.** Everything that changes a beets config goes through it (the Beets tab, the lastgenre ignorelist button in the genre panel). It keeps comments, key order and line endings (round-trip YAML), refuses while a beets job runs (409), copies the old file to `beets_config_backups/` first (newest 20 per profile), parses the result again before an atomic replace, and shows secrets (password, token, api key keys) as `********`: a mask that comes back unchanged is never written. Gotcha: ruamel reads YAML 1.2, so `yes`/`no` arrive as text; the browser coerces by field type.

**API (`/api/beets`)**: `GET /profiles` (paths, which exist, shared sections that differ from Auto ID, backup folder), `GET /profiles/{key}` (data and YAML text, secrets masked), `POST /profiles/{key}/changes` (`{changes: [{path, value | delete | add/remove}], apply_to}`), `POST /profiles/{key}/raw` (replace the file from YAML text), `POST /profiles/reid/create`, `GET /profiles/{key}/backups`, `POST /profiles/{key}/restore`.

**Re-identify profile.** "Create from the Auto ID config" copies it and sets: move and copy off, write on, incremental off, quiet off, timid on, `none_rec_action: ask`, `lastgenre` and `edit` plugins removed, `lastgenre.auto` and MusicBrainz genres off, MusicBrainz data-source mismatch penalty 0.1, strong threshold 0.10. These are the results of the library re-identify spike. It never overwrites an existing file.

**The tab.** Runtime options on top (beets command, the three config files, NO MATCH folder, Auto ID on/off and delay), then the profile switcher, drift note, sections with labelled controls from `static/js/beets-schema.js` (import behaviour, matching, paths and fields, plugins, plugin options), and "Advanced: the YAML file" with a raw editor and backup restore. Only changed fields are sent. Sections marked shared (plugins, paths, plugin options) can apply to the other profiles too; plugin toggles are add/remove, so they never overwrite another profile's plugin list. A key the schema does not know is never lost: it stays in the file and shows in the raw editor.

`tools/beets_config_selftest.py` runs the writer on sanitized copies of real configs (`tools/fixtures/`); the route checks are in `tools/downloads_selftest.py`; the tab is covered by `tools/downloads_smoke.mjs`.

## Identify from the library (0.63.0)

Select tracks (Library selection menu), albums (Albums tab selection menu) or open an album's detail screen and choose **Identify with beets**. A dialog shows the plan before anything starts; beets then asks about every match in the review panel.

Code: `app/downloads/identify.py` (plan and run), `static/js/identify.js` (dialogs), `static/js/downloads.js` and `nomatch-panel.js` (progress, step label, Cancel run). API under `/api/downloads/identify/`: `POST plan`, `POST start`, `GET ops`, `GET ops/{id}`, `POST ops/{id}/cancel`, `POST ops/{id}/genres {action: keep|overwrite}`. Events: `identify_started`, `identify_progress`, `identify_finished`, `identify_decided`; the review events of a run carry `op_id`, `label`, `step`, `total`.

**What a run does**
1. **Plan.** Navidrome track -> file path -> beets item. Beets stores paths relative to its `directory`, so each path is looked up in the beets database in its relative, native and absolute forms (read-only). Files under the save, scan or NO MATCH folders are *intake*: they go through the ordinary folder review and beets may move them. Everything else is re-identified in place with the re-identify config (move and copy off).
2. **Granularity.** Tracks are matched one by one by default (`import -L -t -s id:N`); true singletons always. A track that is the only member of its beets album is routed to album mode, because beets 2.10 crashes in singleton mode there (the spike: the row is deleted and an empty "ghost" row is left behind). Album mode (`import -L -t album_id:N`) re-identifies the whole beets album, so the plan reports the extra tracks it pulls in.
3. **Start.** One beets lock is held for the whole run, so an Auto ID run cannot slip in between albums. Before the first step: a copy of `library.db` (newest 5 kept in `beets_library_backups/`) and the genres currently in the files.
4. **Every step starts with `beet update -M <query>`.** Blackcoat writes genres into the files with mutagen and never into beets' database, so that database is stale. Beets writes all of its own values back when a match is applied, which would silently undo genre edits. `update -M` re-reads the files first (`-M`: never move them).
5. **After each library step:** the row count must be unchanged and no row may have an empty path; otherwise `library.db` is restored from the copy, the run stops and the error says so. Files already retagged are fine: the next `update -M` brings a restored database back in line.
6. **At the end:** the genres in the files are compared with the start. If any differ, those files go **on hold** (`beets_lock.hold`: tag commits on them get a 409) and the finished event asks for a decision: *Keep previous genres* writes the old genres back (with the usual file backup), *Use new genres* accepts what beets wrote. The hold survives a restart (`identify_ops/*.json`, reloaded at startup). With the re-identify profile (genre plugins off) this normally does not trigger.

**Refused up front:** beets busy; tracks waiting for a genre decision; no re-identify config or no `directory` / `library` in it; the library database missing; and, in the dialog, selected tracks that still have unsaved genre edits (those live in the browser). Tracks that are not in the beets library are skipped and listed.

**Cancel run** (panel) stops after the step in progress and skips the rest; steps already applied are kept.

`tools/identify_selftest.py` runs all of this against a fake beets library and a fake `beet` that edits it (and crashes on purpose); the dialogs are in `tools/downloads_smoke.mjs`.

## Retired and removed (0.64.0)

- The stand-alone Navi Suit is retired: see `docs/NAVI_SUIT_MIGRATION.md` and `tools/import_navi_suit.py`.
- Removed, unused since the Navidrome and mutagen migration: `app/beets_db.py`, `app/beets_writer.py`, `app/library_update.py`, `app/routes/library.py`. `config.py` still drops the retired keys `beets_db_path`, `library_update_args` and `library_import_args` when it reads an old `config.json`. Comments in `navidrome_reader.py` and `mutagen_writer.py` that say "ported from beets_db.py / beets_writer.py" describe where the code came from; the files are in the 0.58.0 zip and the history.

## Library refresh after an import (0.65.0)

- Navidrome scans asynchronously, so the cache is never reloaded at the moment files land. `app/library_sync.py` polls `getScanStatus` (every 10 s, every 1 s after a scan was requested) and reloads the cache when a scan has finished, whoever started it.
- Events on the downloads WebSocket: `library_refreshing`, `library_refreshed` (`changed`, `added_tracks`, `added_albums`, `removed_tracks`, `library_stamp`), `library_refresh_failed`. `hello` carries `library_stamp` so a reconnecting page knows it missed a reload.
- With Navidrome auto-scan off nothing scans, so nothing reloads until a scan is started (the toast offers "Scan now"). Navidrome's own file watcher also works: the poll sees its scans.
- Files waiting / In NO MATCH are re-read (debounced 0.4 s) on `job_finished`, `beet_finished`, `beet_nomatch_finished`, `identify_finished` and `library_changed`.

## Leftover sweep (0.65.2)

- NO MATCH is not a place beets moves things to: with `quiet_fallback: asis` an unmatched album is imported as-is and the `paths` template files it under `_NO MATCH`. An album beets *skips* (a duplicate under `duplicate_action: skip`, a folder recorded by `incremental`, a file it cannot read) stays where it was.
- After a quiet import that exits 0, `sweep_leftovers()` (`beets_runner.py`, still under the beets lock) moves any audio left in the Auto ID / save folder to `no_match_dir`, keeping the relative path; name clashes get ` (2)`. Only that configured folder is swept, never a folder named in the request. With no `no_match_dir` set it only reports the leftovers. The review then shows them. A duplicate reviewed under `duplicate_action: skip` is skipped again: set the NO MATCH profile to `ask` to decide on it.
- Items touched in the last 120 s are skipped (still downloading or converting). The result is `swept_count` on `beet_finished`.

## Skip reasons and match info on review cards (0.65.3)

- `BeetMatchFilter` keeps one event per folder beets skipped: `duplicate` (beets prints "This album is already in the library!" before "Skipping."), `weak` ("Skipping." alone) or `asis`, with the match block beets printed for it (`pct`, `title`, `source`). Beets logs an `incremental` skip only at debug level, so a swept folder beets never mentioned is recorded as `silent`: most likely incremental or unreadable files.
- `sweep_leftovers()` attaches the reason to each folder it moves and stores it in `skip_notes.json` (data folder), keyed by the folder's path in NO MATCH; notes whose folder is gone are dropped on read. `GET /beets/nomatch/notes` serves them; `beet_finished` carries `swept_reasons` (counts).
- The review panel shows a note card under the path line of the block whose folder (or a folder inside it) has a note (`GM.nomatch.noteFor`). Candidate cards share `matchDetails()` with the best-match card.

## Download names and the review dialog (0.66.0)

- yt-dlp reports the uploader of every track on YouTube Music's auto-generated artist channels as "Artist - Topic". `naming.guess()` turns the flat playlist result into `{artist, album}`: strips "- Topic" (any dash, any case), the "Album -" / "Single -" / "EP -" title prefixes, and an "Artist - " repeat at the start of the album. For a single track it prefers the artist and album YouTube Music reports.
- Adding a link calls `POST /jobs/preview` (same yt-dlp read the job does), shows the result in an editable dialog, then `POST /jobs` with `artist` and `album`. Empty values mean "work it out"; confirmed values win. If the preview fails the dialog still opens, empty, with the error.
- The job folder is `Artist - Album` (characters Windows refuses replaced, `%` escaped for yt-dlp). Tags: TALB = album, TPE2 = album artist, TPE1 = the artist YouTube Music reports for the track, else the album artist. The raw uploader is never used.

## YouTube login for age-restricted tracks (0.68.0, changed in 0.69.1)

- `app/downloads/cookies.py` chooses the cookie source (`cookie_mode` in the downloads settings): `auto` (default), `browser`, `file`, `off`. Auto uses the most recently used Firefox-family profile signed in to YouTube, else the uploaded `cookies.txt` (data folder), else the legacy `app/cookies.txt`.
- Firefox keeps cookies unencrypted in `cookies.sqlite`: the app copies the database (and its WAL) and looks for `SAPISID`, `__Secure-3PSID`, `__Secure-1PSID` or `LOGIN_INFO` on youtube.com to tell whether a profile is signed in, so it works while the browser is open. yt-dlp has no Waterfox option; Waterfox, LibreWolf, Floorp and Zen are passed to its Firefox reader as a profile folder (`cookiesfrombrowser = ("firefox", <folder>, None, None)`). Chrome-based browsers go by name and are unreliable on Windows, where only the browser can decrypt its cookies. Profile folders are searched in the usual places per OS; others can be entered by hand.
- API: `GET /cookies` (settings, profiles with sign-in state, saved file, what is in use), `POST /cookies/settings`, `POST /cookies/file` (a Netscape cookies.txt, validated: 7 tab-separated fields, YouTube cookies present; stored 0600 in the data folder), `DELETE /cookies/file`, `POST /cookies/test` (loads the source as a download would, no network).
- A job that fails with an age or sign-in message gets a hint: no login set up, or the login in use may have expired. If the cookies cannot be loaded, the download runs without them and the error says so.
- The login is a second attempt (0.69.1). A download and a preview run without it; a track refused for age or sign-in is repeated once with the login (`playlist_items` selects the refused entries, found by video id in the error line; a single link is repeated whole). Reason: cookies sent with every request made YouTube answer "The page needs to be reloaded" even for tracks that need none, and heavy account use through yt-dlp risks a ban. If the retry still fails with that message, the job says to export a fresh cookies.txt from a private window (YouTube rotates the cookies of a session that stays open).

## Status of a download after identification (0.69.0)

- A job records where its files go (`folder`, `save_dir`) and, once finished (complete or partial), `beets: {status: "waiting"}`. After each quiet import `JobManager.apply_beets_results()` maps the run onto the jobs still waiting: a folder reported by beets (`BeetMatchFilter.events`: `matched`, `weak`, `duplicate`, `asis`, `unknown`) or moved by the leftover sweep belongs to the job whose folder contains it (disc subfolders included; the worst outcome of several wins). A job's folder that is gone with nothing printed counts as `imported`; one still there with nothing said stays `waiting`.
- `beets` = `{status, pct, title, source, reason, dest, moved, at}`; statuses `waiting`, `matched`, `no_match`, `duplicate`, `as_is`, `imported`, `reviewed`. It is saved to the history (the later record replaces the earlier) and sent as `job_progress`.
- `matched` means beets printed a match and did not skip the folder: it prints nothing more after applying one. `reviewed`: a job moved to NO MATCH whose folder is no longer there after a NO MATCH session (`refresh_review_status`); the app cannot tell whether the review matched it or removed it.

## Stale library entries (0.69.2)

- Files deleted by hand leave their rows in beets' `library.db`. Download the album again and beets calls the new copy a duplicate and, with `duplicate_action: skip`, skips it silently: the quiet import "fails to match", a NO MATCH review applies nothing (no tags, no move), and Identify finds no tracks in the library (beets knows only the old paths).
- `app/downloads/stale.py` finds rows whose file is gone and removes them with `beet remove -f id:N , id:M ...` (never `-d`: no file is touched). It runs under the beets lock before the Auto ID import, before a NO MATCH review starts, and once at the start of a library re-identify; Settings > Beets > Library clean-up shows the count and does it on demand (`GET /beets/stale`, `POST /beets/stale/prune`).
- Safeguards: the music directory must exist; more than half of the library (and more than 25 rows) missing is refused as an offline drive; a copy of `library.db` is made first and put back when the row count afterwards is impossible. A clean-up that fails never stops the import that follows.
- The quiet import now runs with `-I` (no incremental). Beets remembers every imported folder path, so an album downloaded again into the same folder name was skipped without a message. Leftovers are swept to NO MATCH after each run, so nothing needs that memory. `incremental` in the Auto ID config no longer has an effect on downloads.

## Auto ID per download (0.70.0)

- "Identify each download as soon as it finishes" (`auto_beet_start`) replaces the idle timer. `JobManager.on_download_complete` is awaited each time a job ends complete or partial; `service._on_download_complete` then sets the card's `beets.status` to `queued` and puts the job id on `_auto_queue`.
- One worker (`_auto_identify_worker`) takes the ids in order and runs the quiet import on that job's folder only: `run_import(save_dir, automatic=True, only=<folder>)` -> `beet import -q -I <folder>`. The leftover sweep covers that folder alone and skips the usual 120 s settle wait (the download has just ended). Statuses: `queued` -> `identifying` -> the outcome (`matched`, `no_match`, `duplicate`, `as_is`, `imported`), or `unresolved` (beets ran, files still there) / `failed` (run error, with its text).
- Beets busy with a review, a re-identify or a manual import: the job stays `queued` and the worker looks again every 3 s. Switching the option off hands a queued job back to `waiting`; switching it on (or restarting the app) queues what is waiting. A restart turns `queued` / `identifying` back into `waiting`.
- Gotcha: `apply_beets_results` settles every job in `OPEN_STATUSES`, so a manual "Scan and import" also resolves queued downloads; the worker skips a job that is no longer `queued`.



## Album search (0.70.94, prototype)

The search bar above the link box finds an artist, lists the best match's albums (marked when already in the library) and puts the chosen album's playlist link in the link box; Add then opens the usual review dialog. `ytmusicapi` is unofficial and reverse-engineered: pin it loosely (`requirements.txt`) and upgrade it with `update_ytdlp.bat` when the search stops answering. Gotcha: the artist page carries only a preview of the albums; the full list needs the `params` token of the section, which `album_search._section` follows. The playlist URL needs a second call per album (`get_album`), made only when an album is clicked. Check: `python tools/album_search_selftest.py` (fake client, no network).


## Beets plugins and the starter config (0.70.97)

`setup.bat` (optional beets step) runs `pip install beets pylast requests beets-beatport4 beets-filetote`. `lastgenre` and `fetchart` are built into beets but need `pylast` and `requests`; `beatport4` and `filetote` are separate packages. `chroma` is deliberately not installed (it needs the `fpcalc` binary). When no beets `config.yaml` exists, setup asks for the music folder and runs `tools/make_beets_config.py`, which fills `data/beets_config.starter.yaml` and writes it to beets' config folder; it never overwrites. Gotcha: `beatport4` is listed but commented out in the starter, because it needs a Beatport login.


## NO MATCH cleanup and the tab layout (0.70.98)

`emptydirs.audio_dirs` is taken before a NO MATCH session starts; when it ends (any exit code) `prune_emptied` deletes each of those folders that now has no audio beneath it, with its lyrics and images (`shutil.rmtree`, inside the NO MATCH folder only). `library_ops.prepare_move` and `delete_folder` do the same for the parents of the folder that left (`prune_audioless_ancestors`). Gotcha: only folders that held audio before are eligible, so a folder dropped there without tracks stays. The download folder keeps the old rule (only truly empty folders go). Layout: `.dl-layout` is a two-column grid (`.dl-side` with two `.dl-card`s, then `.dl-queue`), one column under 1000px.

## Named albums in the import toasts (0.74.1)
`beets_runner.imported_albums(events)` lists the albums beets imported with an applied match (`[{artist, album, year}]`; the year is read from the match's source line, empty when absent; skipped, as-is, duplicate and unknown folders are not listed). `service` sends them with `library_changed`; `downloads.js` shows them in the "Import finished" toast. When Navidrome has scanned them, `library_refreshed` carries `added_album_list` (`navidrome_reader.added_albums`: album, artist, year and a track id for the cover), shown with covers by `library-sync.js`. The toast's `items` option (`static/js/shared/ui.js`) draws the rows on desktop and plain lines on a phone.
