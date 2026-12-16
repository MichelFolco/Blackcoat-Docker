# Artists tab

One card per album artist (an album's artist, else the track artist), built from the library cache: counts never depend on the active filters. Toolbar, selection bar, paging and saved state are the Albums tab's (`views/artists.js`, `createFilterField` with `scope: "artists"`).

## API (`app/routes/artists.py`)

- `GET /api/artists`: `search`, `artist`, `genre`, `country`, `area` (repeatable), `page`, `page_size`, `sort` (name, albums, tracks, rating, added, country, random), `dir`, `random_seed`. Artist, country and area pills match any of their values, genre pills must all hold. Search matches name, country, area and founded-in area. The pill value `Unknown` selects artists with no origin. The response carries `origin`: lookup progress.
- `GET /api/artists/suggest`, `/suggest/category`: typeahead; each type is counted against the other types' pills.
- `GET /api/artists/origin/status`, `/origin/countries`, `POST /api/artists/origin/override`.
- `POST /api/queue/play-artists`: every album of each artist, albums newest first.

## Filters (0.70.3)

Pills are criteria conditions (`GET /api/artists?cond=<json>` per pill; the old `artist`/`genre`/`country`/`area` values still work). Fields: Artist, Genre, Country, Area (`criteria/evaluate.py`, `ARTIST_ROW_KEYS`). Editor value lists: `GET /api/artists/values`. Country and Area are catalogue fields flagged `app_only` and also filter the Library and Albums; Various Artists never matches them.

## Country and Area (`app/artist_origin.py`)

- Navidrome has no origin field. MusicBrainz artist records carry `country`, `area` and `begin-area`; all three are kept. Country is resolved from the record's `country`, else the ISO code of its area or begin-area, else by walking the area's "part of" parents (cached by area id). `XW`, `XE`, `XU` are not countries.
- Match by MusicBrainz id only, never by name: the artist index of Navidrome (`musicBrainzId`), else the `MUSICBRAINZ_ALBUMARTISTID` tag of one of the artist's files. No id: the artist is Unknown until set by hand ("Set country..." in the Actions menu), which always wins.
- A background task looks artists up at one request per second, re-checks after 180 days, looks for a missing id again after 7 days, and pauses 90 s when MusicBrainz answers 503. Results are in `artist_origin.json` beside `config.json`. The tab re-reads itself while lookups are pending.
- MusicBrainz asks for a contact in the user agent: set `musicbrainz_contact` (an e-mail or URL) in `config.json`.

## Pictures from the artist's folder (0.67.1)

- `app/artist_art.py` finds Jellyfin / Kodi style images in the artist's folder in the library: `folder`, `poster`, `cover`, `default`, `artist` (picture); `backdrop`, `fanart`, `background`, `art` with an optional number, plus the `backdrops/`, `extrafanart/` and `fanart/` subfolders (backdrops); `banner`; `logo`, `clearlogo`; `thumb`, `landscape`; `clearart`. Extensions: jpg, jpeg, png, webp, gif.
- The folder is the directory above the artist's albums whose name matches the artist (letters and digits compared, so "AC/DC" finds `AC_DC`). If no folder matches, there are no images: a folder without the artist's name may be an album folder, whose `folder.jpg` is a cover. `music_root` must be set. Folder scans are cached for 30 s.
- `GET /api/artists/detail` carries `local_art` (a URL per image, or null). `GET /api/artists/local-art?artist=&kind=&n=` serves one: the file is found again from the artist's name, never from a path in the request.
- Screen (`details/artist.js`, `shared/detail.js` options `backdrop`, `banner`, `logo`): the folder picture replaces the Navidrome picture (which becomes its fallback); the first backdrop replaces the blurred cover bloom; the banner sits above the title; a loaded logo replaces the title text visually (the text stays for screen readers); the Pictures section lists the rest and opens a picture full size. Each element appears only once its image has loaded.

## Failed lookups and background re-reads (0.67.2)

- A lookup that fails for a reason other than a rate limit is stored as `status: error` with its message and counts as `failed`, not `pending`; it is tried again after 6 hours. Ids are validated (`clean_mbid`): a tag holding several ids uses the first.
- The Artists tab re-reads itself every 3 s while lookups run and every 20 s while some are due but idle. A read identical to the last draws nothing; when only the text lines differ and the artists and their order are the same (a country arrived), the lines are patched in place. A different order (sorted by Country) redraws.
