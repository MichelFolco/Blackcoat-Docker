"""
Read path for Blackcoat, backed by Navidrome instead of beets' library.db.

Architecture (decided in MIGRATION_PLAN.md §2, do not re-litigate here):
Navidrome's Subsonic API has no arbitrary WHERE-clause equivalent, and this
app's filtering/faceting (search x artist x album x genre, mutual narrowing)
was originally real SQL against beets' library.db. Rather than pushing
filters to Navidrome per-request, this module pulls the full track list into
an in-process cache (on startup, and after each scan/commit — wiring for
that happens in Phase 4) and runs the *same* filter/facet/sort logic that
`beets_db.py` used, just against a Python list instead of SQLite. This was
chosen as the smallest behavioral diff from working code.

Track-list pull mechanism: walks the browse hierarchy —
`navidrome_client.get_all_songs()` calls `getAlbumList2` (paginated) then
`getAlbum` per album for its track list. This was **not** the original
choice. Session 3 picked Subsonic `search3` with an empty query, reasoning
that it was Navidrome's own documented, officially-optimized "browse all"
pattern. Real-world verification against the user's live ~10k-track
library found `search3` returning a stale path for a renamed file even
after a completed full rescan, while a direct SQL query against
Navidrome's own `media_file` table (and the Navidrome web UI itself, which
browses rather than searches) both showed the correct, current path. This
matches a known Navidrome bug class (navidrome/navidrome#3105: search
results diverge from `media_file` on the same query, even freshly
scanned) — `search3` sits behind a separate search index that can drift
from the canonical table. `getAlbumList2`/`getAlbum` read from that
canonical table directly, avoiding the failure mode, at the cost of far
more HTTP round-trips per refresh (see `get_all_songs`'s docstring in
navidrome_client.py for the trade-off). Rejected Navidrome's native
`/api/song` endpoint for the same reason as before: maintainer-documented
as undocumented/unstable, not intended for third-party clients.

Path data specifically is the one exception to "everything comes from the
Subsonic API." See navidrome_client.get_paths_from_db()'s docstring for the
full investigation — short version: every Subsonic endpoint tried reported
a stale/synthesized path for ~99% of a real ~10k-track library, while
direct SQL against Navidrome's own database (`media_file.path`) matched
reality every time, independently confirmed against real files, Navidrome's
web UI, and Navidrome's own streaming log. So `refresh_cache()` below pulls
metadata (title/artist/album/year/genres) from `getAlbumList2`/`getAlbum` as
normal, then separately pulls `id -> path` via direct SQL and overlays it
onto the cache, overwriting whatever path the API response carried. This is
a narrow, single-field exception, not a move to reading Navidrome's database
generally — no other function in this module touches SQL.

Genre data: Navidrome exposes multi-value genres natively via the
OpenSubsonic `genres` array on each song (`[{"name": "Rock"}, ...]`), so
reading from Navidrome does NOT require parsing a delimited string the way
`beets_db.py` had to. `genre_utils.parse_genre_string` is only used here as a
legacy fallback for the (should be rare/nonexistent) case where Navidrome
reports a song with no `genres` array but a legacy singular `genre` string.

Track IDs: Navidrome IDs are opaque strings (MD5 hashes or UUIDs), not the
integer primary keys beets_db.py dealt with. Every function below takes/
returns `id` as `str`, not `int`. This is a deliberate, unavoidable
signature change from `beets_db.py` — routes/tracks.py and routes/commit.py
will need their `track_id: int` path/body params changed to `str` when
they're wired up in Phase 4 (not done in this file).

Track details panel: per §2, this reads live from mutagen + os.stat rather
than from the Navidrome cache, since Navidrome doesn't reliably expose
everything the details panel shows (MusicBrainz IDs, encoder, bit depth).
Mutagen tag-key coverage varies by format — see get_track_details for
per-format notes and caveats (MP4 advanced-tag support is the weakest and
is flagged as best-effort, consistent with the MP4 uncertainty already
flagged in MIGRATION_PLAN.md §6 for the write path).
"""
from __future__ import annotations

import os
import threading
import time
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path
from typing import Callable, Dict, List, Optional

import mutagen

from . import navidrome_client
from .criteria import evaluate as _ev
from .criteria import fields as _F
from .criteria.model import Condition, Criteria, sort_from_library
from .genre_utils import canonical_genre_map, canonicalize_genres, parse_genre_string


class NavidromeReaderError(Exception):
    pass


# ---------------------------------------------------------------------------
# In-memory cache
# ---------------------------------------------------------------------------

_CACHE: List[dict] = []
_GENRE_CANON: Dict[str, str] = {}   # lower-case genre -> canonical spelling (rebuilt with the cache)
_CACHE_LOCK = threading.Lock()
_LAST_REFRESH: Optional[float] = None
_GEN = 0   # bumped (under _CACHE_LOCK) by every change to the cache; the result caches below compare against it


def _bump_gen() -> None:
    """Call with _CACHE_LOCK held, after any change to _CACHE or to a track in it."""
    global _GEN
    _GEN += 1


def _resolve_path(music_root: str, relative_path: str) -> str:
    """Join a Navidrome-reported, MusicFolder-relative path with the
    configured music_root (per Phase 0 decision: music_root must equal
    Navidrome's MusicFolder value on this single-machine setup).

    Splits on both "/" and "\\" before rejoining with the OS's own separator,
    since it's not yet confirmed (Phase 1 verification step, still open)
    whether Navidrome reports paths with forward slashes or native Windows
    backslashes from a Windows MusicFolder — this handles either.
    """
    if not music_root:
        raise NavidromeReaderError("music_root is not configured")
    if not relative_path:
        raise NavidromeReaderError("Track has no path reported by Navidrome")
    parts = [p for p in relative_path.replace("\\", "/").split("/") if p]
    return str(Path(music_root).joinpath(*parts))


def _strip_album_version(album: str, version: str) -> str:
    """Navidrome appends the album comment tag to the album name as " (comment)"; the stored album name never has it."""
    suffix = f" ({version})" if version else ""
    if suffix and album.endswith(suffix) and len(album) > len(suffix):
        return album[: -len(suffix)]
    return album


def _song_to_track(song: dict) -> dict:
    genres = [g.get("name", "").strip() for g in song.get("genres", []) if g.get("name", "").strip()]
    if not genres and song.get("genre"):
        # Legacy fallback only — see module docstring. Shouldn't normally
        # trigger since Navidrome's OpenSubsonic `genres` array is the
        # primary source.
        genres = parse_genre_string(song["genre"])
    return {
        "id": song.get("id"),
        "track": song.get("title") or "",
        "artist": song.get("artist") or "",

        # Navidrome 0.61+ exposes the clean album artist via OpenSubsonic's
        # `displayAlbumArtist` / `albumArtists`, and leaves the classic
        # `albumArtist` key absent when a track has multiple credited artists.
        # Reading only the classic key made collaborative tracks fall back to
        # their own per-track artist — splitting one album into N "albums."
        "album_artist": (
            song.get("displayAlbumArtist")
            or ((song.get("albumArtists") or [{}])[0].get("name"))
            or song.get("albumArtist")
            or song.get("artist")
            or ""
        ),
        "album": _strip_album_version(song.get("album") or "", song.get("_album_version") or ""),
        "year": song.get("year"),
        "genres": genres,
        # Placeholder — deliberately NOT trusted from the API response.
        # refresh_cache() overwrites this with a value read directly from
        # Navidrome's database. See module docstring / get_paths_from_db().
        "path": "",
        "added": song.get("created") or "",
        # Subsonic's opaque art handle for this song (e.g. "mf-<id>" /
        # "al-<id>"). Used by the /cover proxy; falls back to the song id
        # itself when absent.
        "cover_art": song.get("coverArt") or "",
        # Bug 5 (prior fix): carry the user's own rating and star state
        # through from the Subsonic response. userRating is 0-5 (absent =
        # unrated → 0); starred is a timestamp when set, absent when not.
        "rating": song.get("userRating") or 0,
        "starred": bool(song.get("starred")),
        # Album identity + annotations (Albums tab). `album_id` is the Navidrome album these songs were
        # pulled from; rating/starred here are the ALBUM's own, distinct from the per-track ones above.
        "album_id": song.get("_album_id") or song.get("albumId") or "",
        # Navidrome artist ids (OpenSubsonic `artists[]` / `albumArtists[]`, classic `artistId`). Let the artist
        # detail screen address the exact artist instead of guessing from a name. Empty on a cache built
        # before this field existed: reload the library once to fill it in.
        "artist_id": ((song.get("artists") or [{}])[0].get("id")) or song.get("artistId") or "",
        "album_artist_id": ((song.get("albumArtists") or [{}])[0].get("id")) or song.get("artistId") or "",
        "album_rating": song.get("_album_rating") or 0,
        "album_starred": bool(song.get("_album_starred")),
        # Record label(s) of the album (OpenSubsonic `recordLabels`, stamped on by navidrome_client.get_all_songs).
        # Absent on a cache built before this field existed: reload the library once to fill it in.
        "labels": list(song.get("_album_labels") or []),
        # Playback order inside an album (disc, then track).
        "disc_no": _int_or_zero(song.get("discNumber")),
        "track_no": _int_or_zero(song.get("track")),
        # Times the user has played the track (Subsonic omits it when 0). Lets the Library filter on play count.
        # Absent on a cache built before this field existed: reload the library once to fill it in.
        "play_count": _int_or_zero(song.get("playCount")),
        "last_played": (str(song.get("played")) if song.get("played") else None),   # when Navidrome last saw it played (For you: dormant favorites)
        # MusicBrainz recording id (OpenSubsonic `musicBrainzId`): what ListenBrainz popularity is looked up by.
        # Absent on a cache built before this field existed: reload the library once to fill it in.
        "mbid": (song.get("musicBrainzId") or "").strip().lower(),
    }


def _int_or_zero(value) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def refresh_cache(config: dict) -> int:
    """Pull the full track list from Navidrome and rebuild the in-memory
    cache. Intended call sites (wired up in Phase 4, not here): app startup
    and after each scan/commit.

    Metadata (title/artist/album/year/genres) comes from the Subsonic API
    (getAlbumList2/getAlbum). `path` is then overlaid from a direct SQL read
    of Navidrome's own database — see module docstring for why. If a track
    from the API pull has no corresponding row in the direct-SQL path
    lookup (shouldn't normally happen, since they're reading the same
    underlying library, but real-world Navidrome behavior has already
    surprised us once this project), it's kept in the cache with an empty
    path rather than dropped — get_track_path()/get_track_details() will
    raise clearly when asked to resolve it, rather than this function
    silently shrinking the cache.
    """
    songs = navidrome_client.get_all_songs(
        config.get("navidrome_url", ""),
        config.get("navidrome_username", ""),
        config.get("navidrome_password", ""),
    )
    tracks = [_song_to_track(s) for s in songs]

    paths_by_id = navidrome_client.get_paths_from_db(config.get("navidrome_db_path", ""))
    for t in tracks:
        t["path"] = paths_by_id.get(t["id"], "")

    # The album name is the stored tag, read from the database: the API name carries the album comment tag.
    names_by_id = navidrome_client.get_album_names_from_db(config.get("navidrome_db_path", ""))
    for t in tracks:
        t["album"] = names_by_id.get(t["id"]) or t["album"]

    # Genres are case-insensitive: "rock" and "Rock" are one genre, shown with capitalized words.
    cmap = canonical_genre_map(g for t in tracks for g in t["genres"])
    for t in tracks:
        t["genres"] = canonicalize_genres(t["genres"], cmap)

    global _LAST_REFRESH
    with _CACHE_LOCK:
        _GENRE_CANON.clear()
        _GENRE_CANON.update(cmap)
        _CACHE.clear()
        _CACHE.extend(tracks)
        _LAST_REFRESH = time.time()
        _bump_gen()
    _ev.clear_search_cache()
    for t in tracks:
        _ev.search_text(t)   # fold every title once now, in this background load, not in the first search someone types
    return len(tracks)


def is_populated() -> bool:
    """True once refresh_cache() has succeeded at least once in this process."""
    with _CACHE_LOCK:
        return _LAST_REFRESH is not None


def library_fingerprint() -> dict:
    """What the cache holds, cheaply comparable: track ids, album ids and an order-independent signature of
    the fields the views show (play counts are left out: every scrobble would look like a library change).
    Used to tell whether a reload actually changed anything, and how many tracks / albums arrived."""
    with _CACHE_LOCK:
        ids = frozenset(t["id"] for t in _CACHE)
        albums = frozenset(a for a in (t.get("album_id") for t in _CACHE) if a)
        sig = 0
        for t in _CACHE:
            sig = (sig + hash((
                t["id"], t.get("track"), t.get("artist"), t.get("album_artist"), t.get("album"), t.get("year"),
                tuple(t.get("genres") or ()), t.get("album_id"), t.get("rating"), t.get("starred"),
                t.get("album_rating"), t.get("album_starred"), t.get("path"), tuple(t.get("labels") or ()),
            ))) & 0xFFFFFFFFFFFF
    return {"ids": ids, "albums": albums, "sig": sig}


def added_albums(album_ids, limit: int = 6) -> list:
    """The albums (by Navidrome album id) as [{album, artist, year, track_id}] for the toast that announces new music: the album artist,
    the year and one of its tracks, whose cover stands for the album. At most `limit`, in no particular order."""
    wanted = set(album_ids)
    out, seen = [], set()
    if not wanted:
        return out
    with _CACHE_LOCK:
        for t in _CACHE:
            aid = t.get("album_id")
            if aid in wanted and aid not in seen:
                seen.add(aid)
                out.append({"album": t.get("album") or "", "artist": t.get("album_artist") or t.get("artist") or "",
                            "year": str(t.get("year") or ""), "track_id": t["id"]})
                if len(out) >= limit:
                    break
    return out


def canonical_genre(name: str) -> str:
    """The spelling the library shows for `name` (existing genre, any case) or its capitalized form if it is new."""
    with _CACHE_LOCK:
        return canonicalize_genres([name], _GENRE_CANON)[0] if (name or "").strip() else ""


def update_cached_genres(updates: Dict[str, List[str]]) -> None:
    """Patch specific tracks' genres in the in-memory cache in place, by id.

    Added in Phase 4 for routes/commit.py: after a successful mutagen write,
    the edit is real on disk immediately, but Navidrome itself won't know
    about it until its own (separate, best-effort) rescan completes and
    something calls refresh_cache() again — which could be a while. Calling
    a full refresh_cache() right after commit would also be wrong even if it
    were fast enough to call synchronously: it re-pulls from Navidrome,
    which hasn't rescanned yet, so it would just overwrite the cache with
    the *pre-edit* genres. Patching the specific committed id/genres pair
    directly is the only way to make the UI reflect the edit before
    Navidrome's rescan catches up. Only `genres` is touched — a genre-only
    edit doesn't change title/artist/album/path, so there's nothing else in
    the cached record to update. Silently no-ops for any id no longer in
    the cache (e.g. a stale request racing a fresh refresh_cache() call).
    """
    if not updates:
        return
    with _CACHE_LOCK:
        for t in _CACHE:
            if t["id"] in updates:
                t["genres"] = canonicalize_genres(updates[t["id"]], _GENRE_CANON)
        _bump_gen()


def update_cached_album_annotation(album_id: str, rating: Optional[int] = None, starred: Optional[bool] = None) -> None:
    """Patch an album's own rating / star in the cache after Navidrome accepted the change, so the Albums
    grid (pagination, filtering, re-render) reflects it without waiting for the next full refresh."""
    if not album_id:
        return
    with _CACHE_LOCK:
        for t in _CACHE:
            if t.get("album_id") == album_id:
                if rating is not None:
                    t["album_rating"] = rating
                if starred is not None:
                    t["album_starred"] = starred
        _bump_gen()


def update_cached_track_fields(track_id: str, fields: Dict[str, str]) -> None:
    """Patch a single track's title/artist/album in the in-memory cache in
    place, by id — the editable-tags counterpart to update_cached_genres()
    above, same reasoning: the list/filter/sort view should reflect a
    successful edit immediately rather than waiting on Navidrome's own
    rescan. `fields` uses the cache's own key names ("track" for title,
    "artist", "album") — NOT the mutagen easy-tag key names ("title" etc.),
    since callers (routes/tracks.py) already know both and do that mapping
    at the call site. Deliberately does NOT patch `year`: the cache's year
    field is expected to be a Navidrome-shaped value used by _sort_key_fn's
    numeric sort, while an edited "date" tag could be any free-text date
    string (e.g. "2003-05-12") — patching it here risked silently breaking
    sort with no corresponding benefit, since year isn't filtered/searched
    on the way title/artist/album are. It will simply catch up on
    Navidrome's next rescan like any other unhandled field. Silently no-ops
    for an id no longer in the cache.
    """
    if not fields:
        return
    with _CACHE_LOCK:
        for t in _CACHE:
            if t["id"] == track_id:
                t.update(fields)
                break
        _bump_gen()


def update_cached_tracks_fields(updates: Dict[str, Dict[str, str]]) -> None:
    """update_cached_track_fields() for many tracks in one pass over the cache (a commit of 500 edited tracks was 500
    passes, each holding the lock that every read waits on). `updates`: track id -> fields, as above."""
    updates = {tid: f for tid, f in updates.items() if f}
    if not updates:
        return
    with _CACHE_LOCK:
        for t in _CACHE:
            patch = updates.get(t["id"])
            if patch:
                t.update(patch)
        _bump_gen()


def bump_cached_play_count(track_id: str) -> None:
    """+1 on a track's cached play count after Navidrome accepted a scrobble, so a play-count filter on the Library
    reflects what was just played without a reload. No-ops for an id not in the cache or a cache without the field."""
    with _CACHE_LOCK:
        for t in _CACHE:
            if t["id"] == track_id:
                if isinstance(t.get("play_count"), int):
                    t["play_count"] += 1
                t["last_played"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
                break
        _bump_gen()


def _snapshot_gen():
    """(copy of the cache, its generation) taken together, so a result built from the copy is filed under the
    generation it was computed from."""
    with _CACHE_LOCK:
        if _LAST_REFRESH is None:
            raise NavidromeReaderError(
                "The library has not been loaded yet. It is read from Navidrome in the background after the app starts and this page then updates by itself; if it does not, check the Navidrome settings."
            )
        return list(_CACHE), _GEN


def _snapshot() -> List[dict]:
    return _snapshot_gen()[0]


def _current_gen() -> int:
    with _CACHE_LOCK:
        if _LAST_REFRESH is None:
            raise NavidromeReaderError(
                "The library has not been loaded yet. It is read from Navidrome in the background after the app starts and this page then updates by itself; if it does not, check the Navidrome settings."
            )
        return _GEN


# Library results (filter + sort over the whole cache) are kept per query, so paging, Select all and Queue all of one
# list cost one evaluation, not one per request. An entry dies when the cache changes (generation) or after
# _RESULT_TTL_S: conditions such as "added in the last N days" depend on the clock, not on the cache.
_RESULT_MAX = 12
_RESULT_TTL_S = 30.0
_RESULTS: "OrderedDict[tuple, tuple]" = OrderedDict()   # key -> (generation, expires_at, EvalResult)
_RESULTS_LOCK = threading.Lock()


def _memo(key: tuple, build, ttl: float = _RESULT_TTL_S):
    """build() once per cache generation (and per `ttl` seconds; float("inf") for results that do not depend on the
    clock). Shares the LRU above with the track results. The value is shared between callers: hand out copies."""
    now = time.monotonic()
    gen = _current_gen()      # taken before building: a cache change meanwhile only makes the entry stale early
    with _RESULTS_LOCK:
        hit = _RESULTS.get(key)
        if hit is not None and hit[0] == gen and hit[1] > now:
            _RESULTS.move_to_end(key)
            return hit[2]
    value = build()
    with _RESULTS_LOCK:
        _RESULTS[key] = (gen, now + ttl, value)
        _RESULTS.move_to_end(key)
        while len(_RESULTS) > _RESULT_MAX:
            _RESULTS.popitem(last=False)
    return value


def _evaluate_cached(config: dict, criteria: Criteria, random_seed: str, group_albums: bool):
    """Same result as _ev.evaluate() on the current cache. The returned object is shared: callers must not modify it
    or its lists (slice or copy first)."""
    root = _music_root(config)
    key = (criteria.model_dump_json(), random_seed or "", root, bool(group_albums))
    now = time.monotonic()
    gen = _current_gen()
    with _RESULTS_LOCK:
        hit = _RESULTS.get(key)
        if hit is not None and hit[0] == gen and hit[1] > now:
            _RESULTS.move_to_end(key)
            return hit[2]
    snapshot, gen = _snapshot_gen()
    res = _ev.evaluate(criteria, snapshot, random_seed=random_seed, music_root=root, group_albums=group_albums)
    with _RESULTS_LOCK:
        _RESULTS[key] = (gen, now + _RESULT_TTL_S, res)
        _RESULTS.move_to_end(key)
        while len(_RESULTS) > _RESULT_MAX:
            _RESULTS.popitem(last=False)
    return res


# ---------------------------------------------------------------------------
# Filter / facet / sort logic — ported from beets_db.py, same shapes,
# operating on the in-memory list instead of SQL.
# ---------------------------------------------------------------------------


def _matches(track: dict, search: str, artist: str, album: str, genre: str) -> bool:
    """Legacy substring-matcher, kept for rules saved before pills existed.
    Note: uses per-track `artist`, deliberately NOT album_artist, so old
    saved rules don't silently change meaning."""
    if search:
        s = search.lower()
        if (
            s not in track["track"].lower()
            and s not in track["artist"].lower()
            and s not in track["album"].lower()
        ):
            return False
    if artist and artist.lower() not in track["artist"].lower():
        return False
    if album and album.lower() not in track["album"].lower():
        return False
    if genre:
        g = genre.lower()
        if not any(g == x.lower() for x in track["genres"]):
            return False
    return True


# Case- and accent-insensitive form used for free-text search and suggestions: "Beyoncé" -> "beyonce".
# One implementation, shared with the criteria evaluator. Pills stay exact-match; only what the user TYPES is folded.
_fold = _ev.fold


def _clean(values: Optional[List[str]]) -> List[str]:
    return [v for v in (values or []) if v and v.strip()]


@lru_cache(maxsize=256)
def _cached_predicate(search: str, artists: tuple, albums: tuple, genres: tuple) -> Callable[[dict], bool]:
    return _ev.build_matcher(Criteria.from_legacy(search, list(artists), list(albums), list(genres))).test


def _legacy_predicate(search: str = "", artists: Optional[List[str]] = None, albums: Optional[List[str]] = None,
                      genres: Optional[List[str]] = None) -> Callable[[dict], bool]:
    """The filter test for free text plus artist/album/genre pills, built by the criteria evaluator. Cached, so the
    Rule List engine (one call per track per rule) and the Albums grid pay for the compile once."""
    return _cached_predicate(search or "", tuple(artists or ()), tuple(albums or ()), tuple(genres or ()))


def _matches_pills(
    track: dict,
    search: str = "",
    artists: Optional[List[str]] = None,
    albums: Optional[List[str]] = None,
    genres: Optional[List[str]] = None,
) -> bool:
    """Pill filter: free-text `search` (substring over track/album_artist/album) AND every pill. Pills are exact,
    case-insensitive matches and ALL of them must hold. An `artist` pill matches the track's ALBUM artist (#5).
    Kept for callers that filter one track at a time (Rule List engine); the logic lives in criteria/evaluate.py."""
    return _legacy_predicate(search, artists, albums, genres)(track)


def _sort_tracks(tracks: List[dict], sort: str, sort_dir: str, random_seed: str = "") -> None:
    """In-place sort by a Library sort key ("added", "track", "track_no", "artist", "album", "year", "random"; any
    other key sorts by artist). Random uses a client-provided seed so pagination keeps one ordering. The album
    order stays the tie-break under every key but random."""
    _ev.sort_tracks(tracks, sort_from_library(sort, sort_dir), True, random_seed=random_seed)


def order_track_ids(config: dict, track_ids: List[str], sort: str, sort_dir: str = "asc", random_seed: str = "") -> List[str]:
    """Return `track_ids` (duplicates dropped, first occurrence wins) in the order the track table shows for
    this sort. Ids the cache doesn't know keep their relative order at the end."""
    seen: set = set()
    unique = [i for i in track_ids if not (i in seen or seen.add(i))]
    by_id = {t["id"]: t for t in get_tracks_by_ids(config, unique)}
    known = [by_id[i] for i in unique if i in by_id]
    _sort_tracks(known, sort, sort_dir, random_seed=random_seed)
    return [t["id"] for t in known] + [i for i in unique if i not in by_id]


def _music_root(config: dict) -> str:
    return (config or {}).get("music_root", "") or ""


def query_tracks(config: dict, criteria: Criteria, random_seed: str = "", page: int = 1, page_size: int = 50,
                 group_albums: bool = False) -> dict:
    """One page of the tracks matching `criteria`, in its sort order (the Library list). Besides the page, reports
    how many conditions/rules and whether a sort key the cache cannot evaluate was skipped (dashed pills)."""
    res = _evaluate_cached(config, criteria, random_seed, group_albums)
    offset = max(0, (page - 1) * page_size)
    return {
        "tracks": res.tracks[offset: offset + page_size],
        "total": len(res.tracks),
        "page": page,
        "page_size": page_size,
        "skipped": res.skipped,
        "skipped_preserved": res.skipped_preserved,
        "sort_skipped": res.sort_skipped,
    }


def query_track_ids(config: dict, criteria: Criteria, random_seed: str = "", group_albums: bool = False) -> dict:
    """Every matching track id, in sort order (queue all, select all)."""
    res = _evaluate_cached(config, criteria, random_seed, group_albums)
    return {
        "ids": [t["id"] for t in res.tracks],
        "total": len(res.tracks),
        "skipped": res.skipped,
        "skipped_preserved": res.skipped_preserved,
        "sort_skipped": res.sort_skipped,
    }


def query_playlist_track_ids(config: dict, criteria: Criteria, random_seed: str = "") -> List[str]:
    """Track ids a playlist saved from `criteria` would hold: sort order AND the playlist's limit applied. Country and
    Area rules count (the cache evaluates them), so a standard playlist made this way keeps them."""
    snapshot, _gen = _snapshot_gen()
    res = _ev.evaluate(criteria, snapshot, random_seed=random_seed, music_root=_music_root(config), apply_limit=True)
    return [t["id"] for t in res.tracks]


def get_tracks(
    config: dict,
    search: str = "",
    artists: Optional[List[str]] = None,
    albums: Optional[List[str]] = None,
    genres: Optional[List[str]] = None,
    sort: str = "artist",
    sort_dir: str = "asc",
    random_seed: str = "",
    page: int = 1,
    page_size: int = 50,
) -> dict:
    criteria = Criteria.from_legacy(search, artists, albums, genres)
    criteria.sort = sort_from_library(sort, sort_dir)
    r = query_tracks(config, criteria, random_seed=random_seed, page=page, page_size=page_size)
    return {k: r[k] for k in ("tracks", "total", "page", "page_size")}


def query_facets(config: dict, criteria: Criteria) -> dict:
    """Mutual-narrowing facets: each list is narrowed by the search text and every condition except those on its
    own field. The artist list is built from album artists, matching what an artist pill filters on (#5)."""
    snapshot = _snapshot()
    root = _music_root(config)

    def pool(own_field: str):
        test = _ev.build_matcher(criteria, root, skip_fields=(own_field,)).test
        return (t for t in snapshot if test(t))

    artist_set = {t["album_artist"] for t in pool("albumartist") if t["album_artist"]}
    album_set = {t["album"] for t in pool("album") if t["album"]}
    genre_set = set()
    for t in pool("genre"):
        genre_set.update(t["genres"])
    return {
        "artists": sorted(artist_set, key=str.lower),
        "albums": sorted(album_set, key=str.lower),
        "genres": sorted(genre_set, key=str.lower),
    }


def get_facets(
    config: dict,
    search: str = "",
    artists: Optional[List[str]] = None,
    albums: Optional[List[str]] = None,
    genres: Optional[List[str]] = None,
) -> dict:
    return query_facets(config, Criteria.from_legacy(search, artists, albums, genres))


ALBUM_SORTS = ("album", "artist", "year", "tracks", "rating", "added", "plays", "country")


def _album_sort_key(sort: str, country_of: Optional[Callable[[dict], str]] = None):
    """Sort key for the album grid. Text sorts are case-insensitive; every key falls back to album, then artist,
    so equal values keep a stable, predictable order (also when the direction is reversed). `country_of` gives an
    album's artist country ("" when unknown); the Country sort puts unknown last when ascending."""
    if sort not in ALBUM_SORTS or (sort == "country" and country_of is None):
        sort = "album"

    def key(r: dict):
        primary = {
            "album": lambda: (r["album"] or "").lower(),
            "artist": lambda: (r["artist"] or "").lower(),
            "year": lambda: r["year"] or 0,
            "tracks": lambda: r["track_count"],
            "rating": lambda: r["rating"] or 0,
            "added": lambda: r["added"] or "",
            "plays": lambda: r.get("plays") or 0,       # total plays of the album's tracks
            "country": lambda: (lambda c: (not c, _fold(c)))(country_of(r)),
        }[sort]()
        return (primary, (r["album"] or "").lower(), (r["artist"] or "").lower())

    return key


def _album_rows(
    config: dict,
    search: str = "",
    artists: Optional[List[str]] = None,
    albums: Optional[List[str]] = None,
    genres: Optional[List[str]] = None,
    sort: str = "album",
    direction: str = "asc",
    random_seed: str = "",
    conds: Optional[List[Condition]] = None,
) -> List[dict]:
    """_build_album_rows(), kept per filter until the library changes (a page flip or a second look at the same list
    no longer groups every track again). The caller gets its own list of its own row dicts: some sort the list in
    place. Sorting or filtering by country is not kept: origins arrive in the background, not with the library."""
    origin = sort == "country" or any(getattr(_F.get_field(c.field), "origin", False) for c in conds or ())
    if origin:
        return _build_album_rows(config, search, artists, albums, genres, sort, direction, random_seed, conds)
    key = ("albums", search or "", tuple(artists or ()), tuple(albums or ()), tuple(genres or ()), sort, direction,
           random_seed if sort == "random" else "", tuple(c.model_dump_json() for c in conds or ()))
    rows = _memo(key, lambda: _build_album_rows(config, search, artists, albums, genres, sort, direction, random_seed, conds))
    return [dict(r) for r in rows]


def _build_album_rows(
    config: dict,
    search: str = "",
    artists: Optional[List[str]] = None,
    albums: Optional[List[str]] = None,
    genres: Optional[List[str]] = None,
    sort: str = "album",
    direction: str = "asc",
    random_seed: str = "",
    conds: Optional[List[Condition]] = None,
) -> List[dict]:
    """The full, sorted album list for a filter: one row per (album, album_artist) — #5: a compilation
    is one row, not N. Each row also carries the union of its tracks' genres (#6), for the album-scoped
    suggest popup's genre counts, plus the album's own Navidrome id / rating / star (taken from its first
    track). Shared by get_albums() (paged for the grid) and the queue-all path (unpaged)."""
    snapshot = _snapshot()
    test = _legacy_predicate(search, artists, albums, genres)
    matches = [t for t in snapshot if test(t)]
    groups: Dict[tuple, dict] = {}
    for t in matches:
        if not t["album"]:
            continue
        key = (t["album"], t["album_artist"])
        g = groups.get(key)
        if g is None:
            g = {
                "album": t["album"],
                "artist": t["album_artist"],
                "year": t["year"],
                "track_count": 0,
                "cover_track_id": t["id"],
                "album_id": t.get("album_id", ""),
                "added": t.get("added") or "",   # newest track's date, for "recently added" (see below)
                "rating": t.get("album_rating", 0),
                "starred": bool(t.get("album_starred", False)),
                "genres": set(),          # #6
                "labels": set(),          # record label(s), for the Label filter
                "plays": 0,               # total plays of its tracks, for the Play count filter
            }
            groups[key] = g
        g["track_count"] += 1
        g["plays"] += t.get("play_count") or 0
        if (t.get("added") or "") > g["added"]:
            g["added"] = t["added"]
        if not g["year"] and t["year"]:
            g["year"] = t["year"]
        g["genres"].update(t["genres"])    # #6
        g["labels"].update(t.get("labels") or ())
    rows = list(groups.values())
    for r in rows:
        r["genres"] = sorted(r["genres"])  # #6: sets → JSON-friendly lists
        r["labels"] = sorted(r["labels"])
    if conds:   # album-level conditions (year, added, rating, loved, track count, play count ...)
        keep = _ev.build_album_matcher(conds)
        rows = [r for r in rows if keep(r)]
    if sort == "random":
        rows.sort(key=lambda r: _ev.random_sort_key(
            str(r.get("album_id") or f"{r.get('album', '')}\0{r.get('artist', '')}"),
            random_seed,
        ))
    else:
        country_of = None
        if sort == "country":
            lookup = _ev.origin_lookup()

            def country_of(r: dict) -> str:
                found = lookup(r.get("artist") or "", _F.ORIGIN_COUNTRY)
                return "" if not found or found == ["Unknown"] else found[0]
        rows.sort(key=_album_sort_key(sort, country_of), reverse=(direction == "desc"))
    return rows


def get_albums(
    config: dict,
    search: str = "",
    artists: Optional[List[str]] = None,
    albums: Optional[List[str]] = None,
    genres: Optional[List[str]] = None,
    page: int = 1,
    page_size: int = 100,
    sort: str = "album",
    direction: str = "asc",
    random_seed: str = "",
    conds: Optional[List[Condition]] = None,
) -> dict:
    """One page of the album list (#3), same shape as get_tracks(). `conds`: album-level conditions (Albums tab)."""
    rows = _album_rows(config, search, artists, albums, genres, sort, direction, random_seed, conds)
    total = len(rows)
    offset = max(0, (page - 1) * page_size)
    page_rows = rows[offset: offset + page_size]
    return {"albums": page_rows, "total": total, "page": page, "page_size": page_size}


def _album_tracks_in_order(snapshot: List[dict], album: str, album_artist: str) -> List[dict]:
    """Every track of one album (identity = album + album artist, exactly as the grid groups them),
    in playback order: disc, then track number, then title as a stable tie-break for untagged files.
    Deliberately NOT restricted by the active filter pills — playing a card plays the whole album."""
    tracks = [t for t in snapshot if t["album"] == album and t["album_artist"] == album_artist]
    tracks.sort(key=lambda t: (t.get("disc_no") or 0, t.get("track_no") or 0, (t["track"] or "").lower()))
    return tracks


def get_album_tracks(config: dict, album: str, album_artist: str) -> List[dict]:
    return _album_tracks_in_order(_snapshot(), album, album_artist)


def get_album_detail(config: dict, album: str, album_artist: str) -> Optional[dict]:
    """Everything the album detail screen shows, in one payload: the album's identity and annotations
    (taken from its first track, like the grid rows) plus its tracks in disc/track order. Like playing a
    card, this is NOT restricted by the active filter pills. None when no such album is in the cache."""
    tracks = _album_tracks_in_order(_snapshot(), album, album_artist)
    if not tracks:
        return None
    first = tracks[0]
    genres = sorted({g for t in tracks for g in t["genres"]})
    year = next((t["year"] for t in tracks if t["year"]), None)
    return {
        "album": album,
        "artist": album_artist,
        "year": year,
        "album_id": first.get("album_id", ""),
        "artist_id": first.get("album_artist_id", ""),
        "rating": first.get("album_rating", 0),
        "starred": bool(first.get("album_starred", False)),
        "cover_track_id": first["id"],
        "genres": genres,
        "labels": sorted({l for t in tracks for l in (t.get("labels") or [])}),
        "track_count": len(tracks),
        "disc_count": len({t.get("disc_no") or 1 for t in tracks}),
        "added": max((t.get("added") or "" for t in tracks), default=""),
        "tracks": tracks,
    }


def get_artist_paths(config: dict, name: str) -> List[str]:
    """Library-relative paths of the artist's tracks: those with them as album artist, else those credited to
    them. For finding the artist's folder (artist_art.py)."""
    low = (name or "").strip().lower()
    snapshot = _snapshot()
    paths = [t["path"] for t in snapshot if t.get("path") and (t.get("album_artist") or "").strip().lower() == low]
    if not paths:
        paths = [t["path"] for t in snapshot if t.get("path") and (t.get("artist") or "").strip().lower() == low]
    return paths


def get_artist_local(config: dict, name: str) -> dict:
    """The library-side half of the artist detail screen: the artist's albums (newest first), counts, year
    range and the genres they are tagged with, all from the cache. An artist is matched as ALBUM artist first
    (what the Albums grid groups by); when that finds nothing (a featured / track-only artist) the albums are
    those containing a track credited to them."""
    snapshot = _snapshot()
    rows = _album_rows(config, artists=[name])
    if not rows:
        low = name.lower()
        keys = {(t["album"], t["album_artist"]) for t in snapshot if t["album"] and (t.get("artist") or "").lower() == low}
        rows = [r for r in _album_rows(config) if (r["album"], r["artist"]) in keys]
    rows.sort(key=lambda r: (-(r["year"] or 0), (r["album"] or "").lower()))
    keys = {(r["album"], r["artist"]) for r in rows}
    tracks = [t for t in snapshot if (t["album"], t["album_artist"]) in keys]
    genre_counts: Dict[str, int] = {}
    for t in tracks:
        for g in t["genres"]:
            genre_counts[g] = genre_counts.get(g, 0) + 1
    years = [r["year"] for r in rows if r["year"]]
    first_id = next((t.get("artist_id") or t.get("album_artist_id") for t in tracks if t.get("album_artist_id") or t.get("artist_id")), "")
    return {
        "albums": rows,
        "track_count": len(tracks),
        "year_min": min(years) if years else None,
        "year_max": max(years) if years else None,
        "genres": [g for g, _ in sorted(genre_counts.items(), key=lambda kv: (-kv[1], kv[0].lower()))[:10]],
        "artist_id": first_id,
        "added": max((t.get("added") or "" for t in tracks), default=""),
    }


def get_artist_rows(config: dict) -> List[dict]:
    """_build_artist_rows(), kept until the library changes. The caller gets its own rows (the Artists tab adds the
    origin, rating and picture to them)."""
    rows = _memo(("artist_rows",), lambda: _build_artist_rows(config), ttl=float("inf"))
    return [{**r, "genres": list(r["genres"])} for r in rows]


def _build_artist_rows(config: dict) -> List[dict]:
    """One row per album artist (an album's artist, else the track artist), from the whole library: the
    Artists tab's list before filtering. Counts are never narrowed by a filter, so an artist's numbers stay
    the same whichever pills are on. `sample_path` is one of the artist's files, for reading tags it holds."""
    groups: Dict[str, dict] = {}
    for t in _snapshot():
        name = (t.get("album_artist") or t.get("artist") or "").strip()
        if not name:
            continue
        g = groups.get(name.lower())
        if g is None:
            g = groups[name.lower()] = {
                "artist": name, "artist_id": t.get("album_artist_id") or t.get("artist_id") or "",
                "albums": set(), "track_count": 0, "genre_counts": {}, "added": "", "plays": 0,
                "cover_track_id": t["id"], "_cover_key": (-1, ""), "sample_path": t.get("path") or "",
            }
        g["track_count"] += 1
        g["plays"] += t.get("play_count") or 0
        if t.get("album"):
            g["albums"].add((t["album"], t.get("album_artist") or ""))
        for genre in t["genres"]:
            g["genre_counts"][genre] = g["genre_counts"].get(genre, 0) + 1
        if (t.get("added") or "") > g["added"]:
            g["added"] = t["added"]
        key = (t.get("year") or 0, t.get("added") or "")       # the cover is the newest album's
        if key > g["_cover_key"]:
            g["_cover_key"], g["cover_track_id"] = key, t["id"]
    rows = []
    for g in groups.values():
        counts = g.pop("genre_counts")
        g.pop("_cover_key")
        g["albums"] = len(g["albums"])
        g["genres"] = [x for x, _ in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0].lower()))]
        rows.append(g)
    return rows


def artist_mbid_from_file(config: dict, relative_path: str) -> str:
    """The MusicBrainz album-artist id written in one of an artist's files ('' when absent or unreadable)."""
    try:
        audio = mutagen.File(_resolve_path(_music_root(config), relative_path), easy=True)
    except Exception:  # noqa: BLE001 - missing file, unreadable tags, music_root unset
        return ""
    if audio is None or not getattr(audio, "tags", None):
        return ""
    for key in ("musicbrainz_albumartistid", "musicbrainz_artistid"):
        values = audio.tags.get(key) or []
        if values:
            return str(values[0]).strip()
    return ""


def get_artists_track_ids(config: dict, names: List[str]) -> dict:
    """Track ids of every album of the given artists (the caller's order): per artist, albums newest first,
    each album in disc/track order. Unknown artists are skipped."""
    snapshot = _snapshot()
    ids: List[str] = []
    found = 0
    for name in names:
        low = (name or "").strip().lower()
        tracks = [t for t in snapshot if (t.get("album_artist") or t.get("artist") or "").strip().lower() == low]
        if not tracks:
            continue
        found += 1
        tracks.sort(key=lambda t: (-(t.get("year") or 0), (t.get("album") or "").lower(), t.get("disc_no") or 0, t.get("track_no") or 0, (t["track"] or "").lower()))
        ids.extend(t["id"] for t in tracks)
    return {"track_ids": ids, "artist_count": found}


def get_albums_track_ids(config: dict, albums: List[dict]) -> dict:
    """Track ids for an explicit list of albums ([{album, artist}], the caller's order), each album's
    tracks in disc/track order. Unknown albums are skipped and reported back."""
    snapshot = _snapshot()
    ids: List[str] = []
    found = 0
    for a in albums:
        tracks = _album_tracks_in_order(snapshot, a.get("album", ""), a.get("artist", ""))
        if tracks:
            found += 1
            ids.extend(t["id"] for t in tracks)
    return {"track_ids": ids, "album_count": found}


def get_filtered_albums_track_ids(
    config: dict,
    search: str = "",
    artists: Optional[List[str]] = None,
    albums: Optional[List[str]] = None,
    genres: Optional[List[str]] = None,
    sort: str = "album",
    direction: str = "asc",
    random_seed: str = "",
    conds: Optional[List[Condition]] = None,
) -> dict:
    """Track ids of EVERY album in the filtered list (all pages), albums in the grid's order and each
    album's tracks in disc/track order."""
    snapshot = _snapshot()
    rows = _album_rows(config, search, artists, albums, genres, sort, direction, random_seed, conds)
    ids: List[str] = []
    for r in rows:
        ids.extend(t["id"] for t in _album_tracks_in_order(snapshot, r["album"], r["artist"]))
    return {"track_ids": ids, "album_count": len(rows)}

# ---------------------------------------------------------------------------
# Album-scoped suggest popup. Same shape as the track-scoped one, but
# the pool is the album list and counts are album counts. Album items carry
# no count (each is exactly one album). Isolated into its own function so
# the working track-scope path is untouched.
# ---------------------------------------------------------------------------

def _album_pool(config: dict, artists, albums, genres, conds=None) -> List[dict]:
    return get_albums(
        config, artists=artists, albums=albums, genres=genres, conds=conds,
        page=1, page_size=10**9,
    )["albums"]


def _origin_counts(rows: List[dict], name_key: str):
    """(country -> n, area -> n) over rows, each row counted once per value. Rows whose album artist is no single
    artist (empty, Various Artists) are left out, as they are by the Country and Area filters themselves."""
    lookup = _ev.origin_lookup()
    countries: Dict[str, int] = {}
    areas: Dict[str, int] = {}
    for r in rows:
        name = r.get(name_key) or ""
        found = lookup(name, _F.ORIGIN_COUNTRY)
        if found is None:
            continue
        for v in found:
            countries[v] = countries.get(v, 0) + 1
        for v in lookup(name, _F.ORIGIN_AREA) or ():
            areas[v] = areas.get(v, 0) + 1
    return countries, areas


def _chosen_conds(conds: Optional[List[Condition]], field: str) -> List[str]:
    """Values already picked as plain "is" conditions on a field (the suggest popups never offer them again)."""
    out: List[str] = []
    for c in conds or ():
        if c.field == field and c.op == "is" and not c.negate:
            out.extend(str(v) for v in c.values)
    return out


def _album_scope_counts(album_rows: List[dict]):
    artist_n: Dict[str, int] = {}
    album_names: set = set()
    genre_n: Dict[str, int] = {}
    for row in album_rows:
        aa = (row.get("artist") or "").strip()
        if aa:
            artist_n[aa] = artist_n.get(aa, 0) + 1
        al = (row.get("album") or "").strip()
        if al:
            album_names.add(al)
        for g in row.get("genres", []):
            genre_n[g] = genre_n.get(g, 0) + 1
    return artist_n, album_names, genre_n


def _album_suggestions(config, q, artists, albums, genres, limit, conds=None, browse=False):
    ql = _fold(q.strip())
    any_pills = bool(_clean(artists) or _clean(albums) or _clean(genres) or conds)
    random_mode = (not ql) and (not any_pills) and not browse

    pool = _album_pool(config, artists, albums, genres, conds)
    artist_n, album_names, genre_n = _album_scope_counts(pool)
    country_n, area_n = _origin_counts(pool, "artist")
    artists = list(_clean(artists)) + _chosen_conds(conds, "albumartist")
    albums = list(_clean(albums)) + _chosen_conds(conds, "album")
    genres = list(_clean(genres)) + _chosen_conds(conds, "genre")

    import random

    def section(counts, chosen):
        skip = {c.lower() for c in _clean(chosen)}
        rows = [
            (name, n) for name, n in counts.items()
            if name.lower() not in skip and (not ql or ql in _fold(name))
        ]
        if random_mode:
            random.shuffle(rows)
        else:
            rows.sort(key=lambda r: (not _fold(r[0]).startswith(ql), -r[1], r[0].lower()))
        items = [{"name": n, "count": c} for n, c in rows[: (3 if not (ql or browse) else limit)]]
        return {"items": items, "total": len(rows)}

    def album_section(chosen):
        skip = {c.lower() for c in _clean(chosen)}
        names = [n for n in album_names if n.lower() not in skip and (not ql or ql in _fold(n))]
        if random_mode:
            random.shuffle(names)
        else:
            names.sort()
        return {
            "items": [{"name": n} for n in names[: (3 if not (ql or browse) else limit)]],
            "total": len(names),
        }

    return {
        "artists": section(artist_n, artists),
        "albums": album_section(albums),
        "genres": section(genre_n, genres),
        "countries": section(country_n, _chosen_conds(conds, "country")),
        "areas": section(area_n, _chosen_conds(conds, "area")),
        "random_pick": None,
    }


def _album_suggestion_category(config, category, artists, albums, genres, conds=None):
    pool = _album_pool(config, artists, albums, genres, conds)
    artist_n, album_names, genre_n = _album_scope_counts(pool)

    if category == "album":
        chosen = list(_clean(albums)) + _chosen_conds(conds, "album")
        names = sorted(n for n in album_names if n.lower() not in {x.lower() for x in _clean(chosen)})
        items = [{"name": n} for n in names]
    else:
        if category == "artist":
            chosen = list(_clean(artists)) + _chosen_conds(conds, "albumartist"); counts = artist_n
        elif category == "genre":
            chosen = list(_clean(genres)) + _chosen_conds(conds, "genre"); counts = genre_n
        else:   # country | area
            country_n, area_n = _origin_counts(pool, "artist")
            chosen = _chosen_conds(conds, category); counts = country_n if category == "country" else area_n
        rows = [(n, c) for n, c in counts.items() if n.lower() not in {x.lower() for x in _clean(chosen)}]
        rows.sort(key=lambda r: (-r[1], r[0].lower()))
        items = [{"name": n, "count": c} for n, c in rows]

    return {"items": items, "total": len(items)}

def _chosen(criteria: Criteria, field: str) -> List[str]:
    """Values already picked as plain "is" pills on a field: the suggest popup never offers them again."""
    out: List[str] = []
    for c in criteria.conditions:
        if c.field == field and c.op == "is" and not c.negate:
            out.extend(str(v) for v in c.values)
    return out


def _suggest_pool(config: dict, criteria: Criteria) -> List[dict]:
    """Tracks the suggest popup draws from: those passing every committed condition. The typed text is separate
    (the `q` argument), so the criteria's own search text is ignored here."""
    test = _ev.build_matcher(criteria, _music_root(config), use_search=False).test
    return [t for t in _snapshot() if test(t)]


def get_suggestions(
    config: dict,
    q: str = "",
    artists: Optional[List[str]] = None,
    albums: Optional[List[str]] = None,
    genres: Optional[List[str]] = None,
    limit: int = 6,
    scope: str = "tracks",
    conds: Optional[List[Condition]] = None,
    browse: bool = False,
) -> dict:
    """Typeahead for the filter bar: artists, albums and genres whose name
    contains `q`, drawn ONLY from tracks that already satisfy every current
    pill. #5: artist suggestions count by album artist. #6: scope="albums"
    swaps the pool to the album list and counts in albums; scope="tracks"
    (default) goes through the criteria path."""
    if scope == "albums":
        return _album_suggestions(config, q, artists, albums, genres, limit, conds, browse)
    return query_suggestions(config, Criteria.from_legacy("", artists, albums, genres), q=q, limit=limit, browse=browse)


def query_suggestions(config: dict, criteria: Criteria, q: str = "", limit: int = 6, browse: bool = False) -> dict:
    """Track-scoped typeahead for a criteria (same shape as get_suggestions).

    `browse` is for a popup that always wants the most common values (adding to a pill): no random discovery picks,
    and up to `limit` rows per section even before anything is typed."""
    in_scope = _suggest_pool(config, criteria)
    artists = _chosen(criteria, "albumartist")
    albums = _chosen(criteria, "album")
    genres = _chosen(criteria, "genre")
    ql = _fold(q.strip())
    any_pills = bool(criteria.conditions)

    artist_n, album_n, album_artists, genre_n = _suggestion_counts(in_scope)
    country_n, area_n = _origin_counts(in_scope, "album_artist")

    VARIOUS_ARTISTS_NAMES = {"various artists", "various"}
    artist_min_tracks = int(config.get("discovery_artist_min_tracks", 10) or 0)
    album_min_tracks = int(config.get("discovery_album_min_tracks", 3) or 0)

    def section(
        counts: Dict[str, int],
        chosen: Optional[List[str]],
        with_sub: bool = False,
        random_empty: bool = False,
        min_tracks: int = 0,
        exclude: Optional[set] = None,
    ) -> dict:
        skip = {c.lower() for c in _clean(chosen)}
        if exclude:
            skip |= exclude
        rows = [
            (name, n) for name, n in counts.items()
            if name.lower() not in skip
            and (not ql or ql in _fold(name))
            and n >= min_tracks
        ]
        if random_empty:
            import random
            random.shuffle(rows)
        else:
            rows.sort(key=lambda r: (not _fold(r[0]).startswith(ql), -r[1], r[0].lower()))
        items = []
        item_limit = limit if (ql or browse) else 3
        for name, n in rows[:item_limit]:
            item = {"name": name, "count": n}
            if with_sub:
                who = album_artists.get(name, set())
                if len(who) == 1:
                    item["sub"] = next(iter(who))
            items.append(item)
        return {"items": items, "total": len(rows)}

    discovery = not ql
    random_empty = discovery and not any_pills and not browse
    result = {
        "artists": section(
            artist_n, artists, random_empty=random_empty,
            min_tracks=artist_min_tracks if random_empty else 0,
            exclude=VARIOUS_ARTISTS_NAMES if random_empty else None,
        ),
        "albums": section(
            album_n, albums, with_sub=True, random_empty=random_empty,
            min_tracks=album_min_tracks if random_empty else 0,
        ),
        "genres": section(genre_n, genres, random_empty=random_empty, min_tracks=50 if random_empty else 0),
        "countries": section(country_n, _chosen(criteria, "country")),
        "areas": section(area_n, _chosen(criteria, "area")),
    }

    if random_empty:
        import random
        candidates = []
        for type_name, counts, chosen, min_tracks in (
            ("genre", genre_n, genres, 50),
            ("artist", artist_n, artists, artist_min_tracks),
            ("album", album_n, albums, album_min_tracks),
        ):
            skip = {c.lower() for c in _clean(chosen)}
            if type_name == "artist":
                skip |= VARIOUS_ARTISTS_NAMES
            eligible = [
                name for name, count in counts.items()
                if name.lower() not in skip and count >= min_tracks
            ]
            if eligible:
                candidates.append((type_name, eligible))
        if candidates:
            type_name, eligible = random.choice(candidates)
            result["random_pick"] = {"type": type_name, "name": random.choice(eligible)}
        else:
            result["random_pick"] = None
    else:
        result["random_pick"] = None

    return result


def _suggestion_counts(in_scope: List[dict]):
    """Per-name track counts for artists/albums/genres within an already-
    pill-filtered pool. #5: artist counts use album artist, matching what
    the artist pill now filters on."""
    artist_n: Dict[str, int] = {}
    album_n: Dict[str, int] = {}
    album_artists: Dict[str, set] = {}
    genre_n: Dict[str, int] = {}
    for t in in_scope:
        if t["album_artist"]:
            artist_n[t["album_artist"]] = artist_n.get(t["album_artist"], 0) + 1
        if t["album"]:
            album_n[t["album"]] = album_n.get(t["album"], 0) + 1
            album_artists.setdefault(t["album"], set()).add(t["album_artist"])
        for g in set(t["genres"]):
            genre_n[g] = genre_n.get(g, 0) + 1
    return artist_n, album_n, album_artists, genre_n


def get_suggestion_category(
    config: dict,
    category: str,
    artists: Optional[List[str]] = None,
    albums: Optional[List[str]] = None,
    genres: Optional[List[str]] = None,
    scope: str = "tracks",
    conds: Optional[List[Condition]] = None,
) -> dict:
    """Full expansion of one suggest section. #5: artist category counts by
    album artist. #6: scope="albums" uses the album pool."""
    if scope == "albums":
        return _album_suggestion_category(config, category, artists, albums, genres, conds)
    return query_suggestion_category(config, Criteria.from_legacy("", artists, albums, genres), category)


# ---- value lists for the filter editor (Artist, Genre, Album, Label) ---------------------------------------------
# field -> (key on a library track, key on an album row, multi-valued). The editor's text box lists these values.
VALUE_FIELDS = {
    "albumartist": ("album_artist", "artist", False),
    "artist": ("artist", None, False),
    "album": ("album", "album", False),
    "genre": ("genres", "genres", True),
    "recordlabel": ("labels", "labels", True),
}


def _ranked_values(counts: Dict[str, int], q: str, limit: int) -> dict:
    ql = _fold(q.strip())
    rows = [(name, n) for name, n in counts.items() if not ql or ql in _fold(name)]
    rows.sort(key=lambda r: (not _fold(r[0]).startswith(ql), -r[1], r[0].lower()))
    return {"items": [{"value": name, "count": n} for name, n in rows[:limit]], "total": len(rows)}


def _count_values(rows: List[dict], key: str, multi: bool) -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for r in rows:
        raw = r.get(key)
        for v in (set(raw or []) if multi else [raw]):
            v = (v or "").strip()
            if v:
                counts[v] = counts.get(v, 0) + 1
    return counts


def query_values(config: dict, criteria: Criteria, field: str, q: str = "", limit: int = 40) -> dict:
    """Values of `field` that occur in the tracks passing every condition of `criteria` (the OTHER filters; the caller
    leaves out the one being edited), counted in tracks and narrowed by the typed text `q`."""
    if field in ("country", "area"):
        country_n, area_n = _origin_counts(_suggest_pool(config, criteria), "album_artist")
        return _ranked_values(country_n if field == "country" else area_n, q, limit)
    spec = VALUE_FIELDS.get(field)
    if spec is None:
        raise NavidromeReaderError(f"There is no value list for {field}.")
    return _ranked_values(_count_values(_suggest_pool(config, criteria), spec[0], spec[2]), q, limit)


def query_album_values(config: dict, field: str, q: str = "", limit: int = 40, artists=None, albums=None, genres=None, conds=None) -> dict:
    """Same for the Albums tab: values in the albums that pass its pills and conditions, counted in albums."""
    if field in ("country", "area"):
        pool = _album_pool(config, artists or [], albums or [], genres or [], conds or [])
        country_n, area_n = _origin_counts(pool, "artist")
        return _ranked_values(country_n if field == "country" else area_n, q, limit)
    spec = VALUE_FIELDS.get(field)
    if spec is None or spec[1] is None:
        raise NavidromeReaderError(f"There is no value list for {field}.")
    pool = _album_pool(config, artists or [], albums or [], genres or [], conds or [])
    return _ranked_values(_count_values(pool, spec[1], spec[2]), q, limit)


def query_suggestion_category(config: dict, criteria: Criteria, category: str) -> dict:
    """Every value of one suggest section within the pool the criteria leaves (track scope)."""
    in_scope = _suggest_pool(config, criteria)
    artist_n, album_n, album_artists, genre_n = _suggestion_counts(in_scope)

    if category in ("country", "area"):
        country_n, area_n = _origin_counts(in_scope, "album_artist")
        counts = country_n if category == "country" else area_n
        chosen, with_sub = _chosen(criteria, category), False
    else:
        counts, chosen, with_sub = {
            "artist": (artist_n, _chosen(criteria, "albumartist"), False),
            "album": (album_n, _chosen(criteria, "album"), True),
            "genre": (genre_n, _chosen(criteria, "genre"), False),
        }[category]
    skip = {c.lower() for c in _clean(chosen)}
    rows = [(name, n) for name, n in counts.items() if name.lower() not in skip]
    rows.sort(key=lambda r: (-r[1], r[0].lower()))

    items = []
    for name, n in rows:
        item = {"name": name, "count": n}
        if with_sub:
            who = album_artists.get(name, set())
            if len(who) == 1:
                item["sub"] = next(iter(who))
        items.append(item)
    return {"items": items, "total": len(items)}


_GENRE_COUNTS: tuple = (-1, [])   # (generation, rows) of the last get_genre_counts()


def get_genre_counts(config: dict) -> List[dict]:
    """Distinct genre values with an exact-match track count for each. Kept until the cache changes."""
    global _GENRE_COUNTS
    gen = _current_gen()
    cached = _GENRE_COUNTS
    if cached[0] == gen:
        return cached[1]
    snapshot, gen = _snapshot_gen()
    counts: dict = {}
    for t in snapshot:
        for g in set(t["genres"]):
            counts[g] = counts.get(g, 0) + 1
    rows = sorted(
        ({"name": name, "count": count} for name, count in counts.items()),
        key=lambda g: g["name"].lower(),
    )
    _GENRE_COUNTS = (gen, rows)
    return rows


def get_tracks_by_exact_genre(config: dict, genre_name: str, limit: int = 5000) -> dict:
    """#5: sorted by album artist, matching the grid grouping."""
    snapshot = _snapshot()
    matches = [t for t in snapshot if genre_name in t["genres"]]
    matches.sort(key=lambda t: ((t["album_artist"] or "").lower(), (t["album"] or "").lower()))
    total = len(matches)
    return {"tracks": matches[:limit], "total": total}


def get_track_by_id(config: dict, track_id: str) -> Optional[dict]:
    snapshot = _snapshot()
    for t in snapshot:
        if t["id"] == track_id:
            return t
    return None


def get_all_tracks(config: dict) -> List[dict]:
    """Full unfiltered snapshot — used by rules_engine's pipeline."""
    return _snapshot()


def get_tracks_by_ids(config: dict, track_ids: List[str]) -> List[dict]:
    if not track_ids:
        return []
    id_set = set(track_ids)
    snapshot = _snapshot()
    return [t for t in snapshot if t["id"] in id_set]


def get_track_path(config: dict, track_id: str) -> Optional[str]:
    """Lightweight lookup used by the audio streaming endpoint."""
    track = get_track_by_id(config, track_id)
    if track is None:
        return None
    return _resolve_path(config.get("music_root", ""), track["path"])


# ---------------------------------------------------------------------------
# Track details panel — reads live from mutagen + os.stat, not the cache.
# ---------------------------------------------------------------------------


def _fmt_size(num_bytes) -> str:
    if not num_bytes:
        return ""
    n = float(num_bytes)
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} GB"


def _fmt_duration(seconds) -> str:
    if not seconds:
        return ""
    total = int(round(float(seconds)))
    m, s = divmod(total, 60)
    h, m = divmod(m, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def _fmt_timestamp(ts) -> str:
    if not ts:
        return ""
    try:
        from datetime import datetime

        return datetime.fromtimestamp(float(ts)).strftime("%Y-%m-%d %H:%M")
    except (ValueError, OSError, OverflowError):
        return ""


def _fmt_channels(ch) -> str:
    if not ch:
        return ""
    ch = int(ch)
    label = {1: "Mono", 2: "Stereo"}.get(ch, f"{ch}-channel")
    return f"{ch} ({label})" if ch in (1, 2) else label


def _easy_get(easy_tags, *keys) -> Optional[str]:
    if easy_tags is None:
        return None
    for key in keys:
        try:
            val = easy_tags.get(key)
        except Exception:  # noqa: BLE001
            val = None
        if val:
            return val[0] if isinstance(val, list) else str(val)
    return None


def get_track_details(config: dict, track_id: str) -> Optional[dict]:
    """Track details panel — reads live from mutagen + os.stat."""
    track = get_track_by_id(config, track_id)
    if track is None:
        return None

    path = _resolve_path(config.get("music_root", ""), track["path"])
    p = Path(path)
    if not p.exists():
        raise NavidromeReaderError(f"File not found on disk: {path}")

    audio = mutagen.File(path, easy=True)
    if audio is None:
        raise NavidromeReaderError(f"mutagen could not read: {path}")
    easy_tags = audio.tags
    info = audio.info

    st = p.stat()
    folder, filename = str(p.parent), p.name

    file_section = {}
    if filename:
        file_section["Filename"] = filename
    if folder:
        file_section["Folder"] = folder
    if p.suffix:
        file_section["Format"] = p.suffix.lstrip(".").upper()
    size = _fmt_size(st.st_size)
    if size:
        file_section["Size"] = size
    if track.get("added"):
        file_section["Added"] = track["added"]
    modified = _fmt_timestamp(st.st_mtime)
    if modified:
        file_section["Modified"] = modified

    spec_section = {}
    bitrate = getattr(info, "bitrate", None)
    if bitrate:
        spec_section["Bitrate"] = f"{int(bitrate) // 1000} kbps"
    samplerate = getattr(info, "sample_rate", None)
    if samplerate:
        spec_section["Sample rate"] = f"{float(samplerate) / 1000:.1f} kHz"
    bitdepth = getattr(info, "bits_per_sample", None)
    if bitdepth:
        spec_section["Bit depth"] = f"{int(bitdepth)}-bit"
    channels = _fmt_channels(getattr(info, "channels", None))
    if channels:
        spec_section["Channels"] = channels
    duration = _fmt_duration(getattr(info, "length", None))
    if duration:
        spec_section["Duration"] = duration
    encoder = _easy_get(easy_tags, "encodedby", "encoder")
    if encoder:
        spec_section["Encoder"] = encoder

    editable_fields = [
        ("title", "Title"),
        ("artist", "Artist"),
        ("albumartist", "Album artist"),
        ("album", "Album"),
        ("date", "Year"),
        ("tracknumber", "Track"),
        ("discnumber", "Disc"),
        ("composer", "Composer"),
        ("organization", "Label"),
        ("catalognumber", "Catalog #"),
    ]
    editable = []
    for key, label in editable_fields:
        lookup_keys = {
            "albumartist": ("albumartist", "album artist"),
            "date": ("date", "year", "originaldate"),
            "organization": ("organization", "label"),
        }.get(key, (key,))
        editable.append(
            {"key": key, "label": label, "value": _easy_get(easy_tags, *lookup_keys) or ""}
        )

    metadata_section = {}
    if track["genres"]:
        metadata_section["Genre"] = ", ".join(track["genres"])
    comments = _easy_get(easy_tags, "comment", "description")
    if comments:
        metadata_section["Comments"] = comments

    advanced_section = {}
    advanced_keys = {
        "musicbrainz_trackid": "MB Track ID",
        "musicbrainz_albumid": "MB Album ID",
        "musicbrainz_artistid": "MB Artist ID",
        "musicbrainz_albumartistid": "MB Album Artist ID",
        "musicbrainz_releasetrackid": "MB Release Track ID",
        "musicbrainz_releasegroupid": "MB Release Group ID",
        "acoustid_id": "AcoustID",
        "releasetype": "Album type",
        "releasestatus": "Album status",
        "releasecountry": "Country",
        "media": "Media",
        "language": "Language",
    }
    for key, label in advanced_keys.items():
        val = _easy_get(easy_tags, key)
        if val:
            advanced_section[label] = val

    return {
        "id": track["id"],
        "path": path,
        "file": file_section,
        "spec": spec_section,
        "metadata": metadata_section,
        "editable": editable,
        "advanced": advanced_section,
    }
