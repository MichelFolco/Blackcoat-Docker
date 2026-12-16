"""
Navidrome API client: library scan triggers (Subsonic) plus, as of the
Navidrome-migration project, read/query calls used to pull the full track
list into navidrome_reader's in-memory cache.

Navidrome caches tag data in its own DB, so genre edits written by this app
don't show up in Navidrome until it rescans the files. `GET /rest/startScan`
(admin-only) kicks that off; `getScanStatus` polls it.

Uses Subsonic *token* auth (t = md5(password + salt), s = random salt per
request) rather than sending the plaintext password on the wire, even though
the password itself is stored in plain config.json the same way the other
paths are (matches this app's existing settings-storage pattern). The read
calls added below reuse this same auth scheme rather than switching to
Navidrome's native `/api/*` JWT-based API — the native API is explicitly
documented by the Navidrome maintainers as undocumented/unstable and not
meant for third-party use, so Subsonic remains the right choice of protocol
even though (see get_all_songs docstring) the specific *endpoints* used
within Subsonic were revised after real-world testing. The one exception is
smart-playlist rules, which Subsonic cannot read or write: that is isolated in
navidrome_native.py, the only module that talks to the native API.

No extra dependency needed for this — urllib is stdlib.

Path data is a deliberate exception to "use the Subsonic API" — see
get_paths_from_db()'s docstring below for why.
"""
from __future__ import annotations

import hashlib
import json
import re
import secrets
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Optional

APP_NAME = "Blackcoat"
API_VERSION = "1.16.1"
TIMEOUT_SECONDS = 10


class NavidromeError(Exception):
    pass


class NavidromeNotFoundError(NavidromeError):
    """Navidrome answered, but has nothing for the requested id (HTTP 404)."""


def _auth_params(username: str, password: str) -> dict:
    salt = secrets.token_hex(6)
    token = hashlib.md5((password + salt).encode("utf-8")).hexdigest()
    return {"u": username, "t": token, "s": salt, "v": API_VERSION, "c": APP_NAME, "f": "json"}


def _call(base_url: str, endpoint: str, username: str, password: str, extra: Optional[dict] = None) -> dict:
    if not base_url or not username or not password:
        raise NavidromeError(
            "Navidrome URL, username, and password must all be configured in Settings first."
        )
    params = _auth_params(username, password)
    if extra:
        params.update(extra)
    url = f"{base_url.rstrip('/')}/rest/{endpoint}?{urllib.parse.urlencode(params, doseq=True)}"   # doseq: a list value repeats the parameter

    try:
        with urllib.request.urlopen(url, timeout=TIMEOUT_SECONDS) as resp:
            raw = resp.read().decode("utf-8")
    except urllib.error.URLError as e:
        raise NavidromeError(f"Could not reach Navidrome at {base_url}: {e.reason}") from e
    except TimeoutError as e:
        raise NavidromeError(f"Navidrome at {base_url} timed out") from e

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as e:
        raise NavidromeError(f"Navidrome returned an unreadable response: {e}") from e

    payload = data.get("subsonic-response", {})
    if payload.get("status") != "ok":
        err = payload.get("error", {})
        raise NavidromeError(err.get("message") or "Navidrome rejected the request — check the URL and credentials.")
    return payload


def trigger_scan(base_url: str, username: str, password: str, full: bool = False) -> dict:
    extra = {"fullScan": "true"} if full else {}
    payload = _call(base_url, "startScan", username, password, extra)
    status = payload.get("scanStatus", {})
    return {
        "scanning": status.get("scanning", True),
        "scan_type": "full" if full else "quick",
        "count": status.get("count"),
    }


def get_scan_status(base_url: str, username: str, password: str) -> dict:
    payload = _call(base_url, "getScanStatus", username, password)
    status = payload.get("scanStatus", {})
    # `lastScan` (when the last scan finished) is what lets a poller notice a scan it never saw running.
    return {
        "scanning": status.get("scanning", False),
        "count": status.get("count"),
        "folder_count": status.get("folderCount"),
        "last_scan": status.get("lastScan") or None,
    }


def scrobble(
    base_url: str, username: str, password: str, track_id: str, now_playing: bool = False
) -> dict:
    """Calls Navidrome's /scrobble endpoint, which doubles as both the
    "now playing" indicator AND the actual playcount-incrementing call,
    distinguished only by the submission flag:

    - now_playing=True  -> submission=false: tells Navidrome "this track is
      playing right now", so it shows up live in Navidrome's own UI/activity
      feed. Does NOT affect playcount.
    - now_playing=False (default) -> submission=true: registers a completed
      play. This is the ONLY thing that moves Navidrome's playcount.

    Per Navidrome's own docs, hitting /rest/stream never counts as a play —
    streaming and play-tracking are deliberately decoupled in the
    (Open)Subsonic spec, so this app's local-disk streaming in streaming.py
    needs no changes for either call; both are purely additive side-channels
    fired by the frontend (now_playing at playback start, submission once a
    track crosses the caller's own listened-enough threshold).
    """
    submission = "false" if now_playing else "true"
    _call(base_url, "scrobble", username, password, {"id": track_id, "submission": submission})
    return {"scrobbled": True, "track_id": track_id, "now_playing": now_playing}


def set_starred(
    base_url: str, username: str, password: str, track_id: str, starred: bool
) -> dict:
    endpoint = "star" if starred else "unstar"
    _call(base_url, endpoint, username, password, {"id": track_id})
    return {"starred": bool(starred), "track_id": track_id}


def set_album_starred(
    base_url: str, username: str, password: str, album_id: str, starred: bool
) -> dict:
    """Star / unstar a Navidrome ALBUM (Subsonic `star`/`unstar` take `albumId`), so the
    state matches what Navidrome's own UI shows for the album, not for one of its tracks."""
    endpoint = "star" if starred else "unstar"
    try:
        _call(base_url, endpoint, username, password, {"albumId": album_id})
    except NavidromeError as e:
        # Star / unstar are idempotent, so a request that timed out or never reached a busy server (a scan or a library
        # refresh keeps Navidrome occupied) is safe to repeat once. A refusal (unknown id, bad credentials) is not.
        if "timed out" not in str(e) and "Could not reach" not in str(e):
            raise
        _call(base_url, endpoint, username, password, {"albumId": album_id})
    return {"starred": bool(starred), "album_id": album_id}


def set_album_rating(
    base_url: str, username: str, password: str, album_id: str, rating: int
) -> dict:
    """Rate a Navidrome ALBUM. Subsonic `setRating` accepts any song/album/artist id."""
    rating = max(0, min(5, int(rating)))
    _call(base_url, "setRating", username, password, {"id": album_id, "rating": rating})
    return {"rating": rating, "album_id": album_id}


def set_rating(
    base_url: str, username: str, password: str, track_id: str, rating: int
) -> dict:
    rating = max(0, min(5, int(rating)))
    _call(base_url, "setRating", username, password, {"id": track_id, "rating": rating})
    return {"rating": rating, "track_id": track_id}


# ---------------------------------------------------------------------------
# Read/query calls (added for navidrome_reader.py's in-memory cache pull)
# ---------------------------------------------------------------------------

SONG_PAGE_SIZE = 500


# getAlbum calls in flight at once while the library is read. Navidrome serves them side by side; a handful is
# several times faster than one by one without loading a small home server.
ALBUM_FETCH_WORKERS = 6


def _album_songs(base_url: str, username: str, password: str, album: dict) -> list:
    """One album's songs, stamped with the album-level fields (see get_all_songs)."""
    album_id = album.get("id")
    album_payload = _call(base_url, "getAlbum", username, password, {"id": album_id})
    album_detail = album_payload.get("album", {})
    album_songs = album_detail.get("song", [])
    # Album-level annotations come with getAlbum at no extra cost. Stamped onto each song so
    # navidrome_reader can carry them; the underscore keys are ours, not part of the Subsonic response.
    album_rating = album_detail.get("userRating") or album.get("userRating") or 0
    album_starred = bool(album_detail.get("starred") or album.get("starred"))
    # OpenSubsonic `recordLabels` ([{"name": ...}]): the album's label(s), carried like the annotations above.
    album_labels = [str(l.get("name") or "").strip() for l in (album_detail.get("recordLabels") or []) if isinstance(l, dict) and str(l.get("name") or "").strip()]
    # OpenSubsonic `version` is the album comment tag (MUSICBRAINZ ALBUM COMMENT); Navidrome appends it to the album name.
    album_version = str(album_detail.get("version") or album.get("version") or "").strip()
    for s in album_songs:
        s["_album_id"] = album_id
        s["_album_rating"] = album_rating
        s["_album_starred"] = album_starred
        s["_album_labels"] = album_labels
        s["_album_version"] = album_version
    return album_songs


def get_all_songs(
    base_url: str,
    username: str,
    password: str,
    page_size: int = SONG_PAGE_SIZE,
    progress_cb: Optional[callable] = None,
) -> list:
    """Pull every song in the library by walking the browse hierarchy —
    `getAlbumList2` (paginated) then `getAlbum` per album for its track
    list — NOT `search3`.

    Reversed from the original Session 3 decision (see MIGRATION_PLAN.md
    Phase 1 section for the full writeup). `search3`'s empty-query "browse
    all" pattern looked right on paper — it's Navidrome's own documented,
    officially-optimized full-library-sync mechanism — but real-world
    testing against the user's live library found it returning a stale
    path for a renamed file even after a completed full rescan, while a
    direct SQL query against Navidrome's own `media_file` table (and the
    Navidrome web UI itself) both showed the correct, current path. This
    matches a known Navidrome bug class (e.g. navidrome/navidrome#3105:
    search results diverge from `media_file` on the same query, even on a
    freshly-scanned library) — `search3` sits behind a separate search
    index that can drift from the canonical table it's supposed to mirror.
    `getAlbumList2`/`getAlbum` are "browse" endpoints that read from that
    canonical table directly (the same path the Navidrome web UI itself
    browses through), so they don't have this failure mode.

    Trade-off, worth knowing about: this makes far more HTTP round-trips
    than `search3` did — one `getAlbumList2` call per page of albums, plus
    one `getAlbum` call per *album* (not per song) — so a ~10k-track /
    ~1000-album library means roughly 1000+ requests instead of ~20. Slower
    per-refresh, but correct, which matters more here than raw pull speed.

    The getAlbum calls of a page of albums run ALBUM_FETCH_WORKERS at a time; the songs are still collected in
    album order, so the result is the same as reading them one by one.
    """
    songs: list = []
    pool = ThreadPoolExecutor(max_workers=ALBUM_FETCH_WORKERS, thread_name_prefix="navidrome-albums")
    try:
        return _read_albums(base_url, username, password, page_size, progress_cb, songs, pool)
    finally:
        pool.shutdown(wait=True, cancel_futures=True)


def _read_albums(base_url, username, password, page_size, progress_cb, songs, pool) -> list:
    offset = 0
    while True:
        extra = {"type": "alphabeticalByArtist", "size": page_size, "offset": offset}
        payload = _call(base_url, "getAlbumList2", username, password, extra)
        result = payload.get("albumList2", {})
        albums = result.get("album", [])
        if not albums:
            break
        with_id = [a for a in albums if a.get("id")]
        for album_songs in pool.map(lambda a: _album_songs(base_url, username, password, a), with_id):   # in album order
            songs.extend(album_songs)
            if progress_cb:
                progress_cb(len(songs))
        if len(albums) < page_size:
            break
        offset += page_size
    return songs


def get_artists_index(base_url: str, username: str, password: str) -> list[dict]:
    """Subsonic `getArtists`: every artist Navidrome knows, flattened (id, name, albumCount, coverArt).
    Used to resolve an artist NAME to its Navidrome id when a track carries no artist id."""
    payload = _call(base_url, "getArtists", username, password)
    out: list[dict] = []
    for idx in payload.get("artists", {}).get("index", []):
        out.extend(idx.get("artist", []))
    return out


def get_artist(base_url: str, username: str, password: str, artist_id: str) -> dict:
    """Subsonic `getArtist`: the artist's own record (name, albumCount, starred, userRating, coverArt)."""
    return _call(base_url, "getArtist", username, password, {"id": artist_id}).get("artist", {})


def get_artist_info(base_url: str, username: str, password: str, artist_id: str, similar: int = 12) -> dict:
    """Subsonic `getArtistInfo2`: biography (HTML-ish text), musicBrainzId, lastFmUrl, image URLs and
    similar artists that exist in the library. Empty when no metadata agent (Last.fm / Spotify) is configured."""
    return _call(
        base_url, "getArtistInfo2", username, password,
        {"id": artist_id, "count": similar, "includeNotPresent": "false"},
    ).get("artistInfo2", {})


def get_album_info(base_url: str, username: str, password: str, album_id: str) -> dict:
    """Subsonic `getAlbumInfo2`: the album description (`notes`, HTML-ish text), musicBrainzId and lastFmUrl.
    Empty when no metadata agent (Last.fm / Spotify) is configured."""
    return _call(base_url, "getAlbumInfo2", username, password, {"id": album_id}).get("albumInfo", {})


def set_artist_starred(base_url: str, username: str, password: str, artist_id: str, starred: bool) -> dict:
    """Star / unstar a Navidrome ARTIST (Subsonic `star`/`unstar` take `artistId`)."""
    _call(base_url, "star" if starred else "unstar", username, password, {"artistId": artist_id})
    return {"starred": bool(starred), "artist_id": artist_id}


def set_artist_rating(base_url: str, username: str, password: str, artist_id: str, rating: int) -> dict:
    """Rate a Navidrome ARTIST (`setRating` accepts any song/album/artist id)."""
    rating = max(0, min(5, int(rating)))
    _call(base_url, "setRating", username, password, {"id": artist_id, "rating": rating})
    return {"rating": rating, "artist_id": artist_id}


def get_similar_songs(
    base_url: str, username: str, password: str, track_id: str, count: int = 5
) -> list[str]:
    """AutoDJ v1 stub source (see docs/QUEUE_DESIGN.md §8): Subsonic's
    getSimilarSongs2 returns tracks similar to `track_id` per Navidrome's own
    similarity data. Returns track ids only — queue_store doesn't need the
    rest of the tag payload, navidrome_reader's cache already has it."""
    payload = _call(base_url, "getSimilarSongs2", username, password, {"id": track_id, "count": count})
    songs = payload.get("similarSongs2", {}).get("song", [])
    return [s["id"] for s in songs if s.get("id")]


def get_random_songs(base_url: str, username: str, password: str, count: int = 10) -> list[str]:
    """Subsonic getRandomSongs: track ids only. Used by the Navidrome DJ as a top-up when similarity is thin."""
    payload = _call(base_url, "getRandomSongs", username, password, {"size": count})
    songs = payload.get("randomSongs", {}).get("song", [])
    return [s["id"] for s in songs if s.get("id")]


def get_cover_art(
    base_url: str, username: str, password: str, cover_id: str, size: Optional[int] = None
) -> tuple:
    """Fetch album art via Subsonic `getCoverArt`. Returns (image_bytes,
    content_type).

    Unlike every other call in this module this endpoint returns raw image
    bytes rather than a JSON envelope, so it can't go through `_call()`. On
    failure Navidrome may still answer 200 with a JSON/XML error body, so the
    content type is checked rather than trusting the status code alone.
    `size` asks Navidrome to resize (and cache) server-side — far cheaper
    than shipping a full-resolution embedded cover to a 42px player frame.
    """
    if not base_url or not username or not password:
        raise NavidromeError(
            "Navidrome URL, username, and password must all be configured in Settings first."
        )
    params = _auth_params(username, password)
    params["id"] = cover_id
    if size:
        params["size"] = int(size)
    url = f"{base_url.rstrip('/')}/rest/getCoverArt?{urllib.parse.urlencode(params)}"

    try:
        with urllib.request.urlopen(url, timeout=TIMEOUT_SECONDS) as resp:
            content_type = resp.headers.get_content_type()
            body = resp.read()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise NavidromeNotFoundError("No cover art for this item") from e
        raise NavidromeError(f"Navidrome returned HTTP {e.code} for cover art") from e
    except urllib.error.URLError as e:
        raise NavidromeError(f"Could not reach Navidrome at {base_url}: {e.reason}") from e
    except TimeoutError as e:
        raise NavidromeError(f"Navidrome at {base_url} timed out") from e

    if not content_type.startswith("image/") or not body:
        raise NavidromeNotFoundError("Navidrome did not return an image")
    return body, content_type


# ---------------------------------------------------------------------------
# Direct SQLite path read — a deliberate, narrowly-scoped exception to
# "everything goes through the Subsonic API"
# ---------------------------------------------------------------------------


class NavidromeDbError(Exception):
    pass


def get_paths_from_db(db_path: str) -> dict:
    """Read `id -> path` straight from Navidrome's own navidrome.db, bypassing
    the Subsonic API entirely for this one field.

    Why this exists (full investigation in MIGRATION_PLAN.md Phase 1 session
    log — this is the short version): real-world testing against a live
    ~10,147-track library found that every Subsonic endpoint tried —
    `search3`, `getAlbumList2`/`getAlbum`, even a direct `getSong` by-ID
    lookup — reported a stale/synthesized `path` for ~99% of tracks (10,044
    of 10,147), while `media_file.path` in the database, checked directly via
    SQL, matched reality every time — confirmed independently against actual
    files on disk, Navidrome's own web UI, and Navidrome's own streaming log
    (which showed it resolving the *correct* path internally to actually
    serve the audio, completely independent of what the API reported for the
    same track). The mismatch persisted across a full rescan, a full Windows
    service restart, a manual WAL checkpoint, a complete from-scratch
    database rebuild, and Navidrome's own `DefaultReportRealPath` config
    setting (confirmed via boot log as actually applied) — none of which
    should have left a genuinely stale value unchanged, which points to the
    Subsonic API's `path` field being synthesized from tag metadata for
    these endpoints rather than reliably reflecting the stored value (this
    matches a documented Navidrome behavior for other browse endpoints:
    "returns a simulated directory tree, using the format:
    /Artist/Album/01 - Song.mp3").

    Every OTHER field this app reads (title, artist, album, year, genres)
    comes from the Subsonic API as normal and has shown no such issue — this
    is a narrow, single-column exception, not a wholesale move to querying
    Navidrome's database. Deliberately reads only `id, path` from a single
    table; does not touch genre/artist join tables or anything else, to keep
    the undocumented-schema surface area this app depends on as small as
    possible.

    Opens read-only via a `file:...?mode=ro` URI so this never contends for
    a write lock against the live Navidrome service. Raises NavidromeDbError
    on any failure (missing file, locked, schema surprise) rather than
    silently returning an empty/partial mapping — a caller getting no path
    data at all should fail loudly, not proceed with an empty cache.
    """
    if not db_path:
        raise NavidromeDbError("navidrome_db_path is not configured")
    uri = f"file:{db_path}?mode=ro"
    try:
        conn = sqlite3.connect(uri, uri=True)
    except sqlite3.Error as exc:
        raise NavidromeDbError(f"Could not open Navidrome database at {db_path}: {exc}") from exc
    try:
        cur = conn.execute("SELECT id, path FROM media_file")
        return {row[0]: row[1] for row in cur.fetchall()}
    except sqlite3.Error as exc:
        raise NavidromeDbError(f"Query against Navidrome database failed: {exc}") from exc
    finally:
        conn.close()


def get_album_names_from_db(db_path: str) -> dict:
    """Read `id -> album` (the stored album tag, without Navidrome's appended album comment / version) from navidrome.db.
    Best effort: returns {} on any failure, and the caller falls back to stripping the version from the API name."""
    if not db_path:
        return {}
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    except sqlite3.Error:
        return {}
    try:
        return {row[0]: row[1] for row in conn.execute("SELECT id, album FROM media_file") if row[1]}
    except sqlite3.Error:
        return {}
    finally:
        conn.close()


def get_playlists(base_url: str, username: str, password: str) -> list[dict]:
    """Subsonic getPlaylists: the caller's own playlists PLUS other users' public ones (Navidrome
    follows the Subsonic spec here). Callers filter on the `public` flag themselves."""
    payload = _call(base_url, "getPlaylists", username, password)
    return payload.get("playlists", {}).get("playlist", []) or []


def get_playlist(base_url: str, username: str, password: str, playlist_id: str) -> dict:
    """Subsonic getPlaylist: playlist header plus `entry` (its songs, in playlist order)."""
    payload = _call(base_url, "getPlaylist", username, password, {"id": playlist_id})
    return payload.get("playlist", {}) or {}


def add_to_playlist(base_url: str, username: str, password: str, playlist_id: str, song_ids: list[str]) -> None:
    """Subsonic updatePlaylist with one songIdToAdd per track: appends to the end of a regular playlist."""
    _call(base_url, "updatePlaylist", username, password, {"playlistId": playlist_id, "songIdToAdd": list(song_ids)})


def remove_from_playlist(base_url: str, username: str, password: str, playlist_id: str, positions: list[int]) -> None:
    """Subsonic updatePlaylist with one songIndexToRemove per entry: removes the entries at those 0-based positions
    of a regular playlist (positions, not song ids, because a song can be in a playlist twice)."""
    _call(base_url, "updatePlaylist", username, password, {"playlistId": playlist_id, "songIndexToRemove": [int(i) for i in positions]})


_VERSION_CACHE: dict = {}


def get_server_version(base_url: str, username: str, password: str) -> Optional[tuple]:
    """Navidrome's version as (major, minor, patch) from Subsonic `ping` (`serverVersion`, for example
    "0.64.2 (10114574)"), cached for five minutes. None when it cannot be read; callers then assume the newest."""
    key = (base_url, username)
    hit = _VERSION_CACHE.get(key)
    if hit and time.time() - hit[0] < 300:
        return hit[1]
    try:
        payload = _call(base_url, "ping", username, password)
    except NavidromeError:
        return None
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", str(payload.get("serverVersion", "")))
    version = tuple(int(x) for x in m.groups()) if m else None
    _VERSION_CACHE[key] = (time.time(), version)
    return version
