"""
Field catalogue and operator table for the criteria model (Smart Playlists plan, part B).

This module is data plus tiny helpers. It knows nothing about Navidrome's HTTP API or about the track cache
beyond the cache key each local field reads. Everything the UI needs to render a filter (labels, groups, which
operators a field accepts, whether the Library can preview it) is served from here by GET /api/criteria/fields,
so adding a field is one entry in this file and no UI code.

Terms:
  local        the Library can evaluate this field from its track cache (the preview). Fields that are not local
               are still valid in a saved smart playlist; Navidrome evaluates them, the Library skips them.
  enabled      shown in the picker. Disabled fields are still KNOWN, so rules created elsewhere round-trip.
  sort_local   the Library can sort by it locally.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

# Smart playlists are built and tested against Navidrome 0.64.x (probe, docs/SMART_PLAYLISTS.md section 11):
# isMissing/isPresent, per-playlist refreshDelay, album-level fields and "a rules change re-evaluates on the
# next access" all work from there. Below this version the feature is refused with one clear message.
MIN_SERVER: Tuple[int, int, int] = (0, 64, 0)

GROUPS: List[str] = [
    "Library", "Ratings and favorites", "Listening", "Album stats", "Artist stats", "File", "Dates",
    "Text and tags", "ReplayGain", "MusicBrainz", "Advanced", "Playlists", "Special",
]

# Album-order tie-break appended under every sort (matches navidrome_reader._album_order_key).
TIEBREAK: Tuple[str, ...] = ("albumartist", "album", "discnumber", "tracknumber", "title")

# Library sort key -> catalogue field. Served to the browser; the browser never hard-codes it.
LIBRARY_SORT_MAP: Dict[str, str] = {
    "added": "dateadded",
    "track": "title",
    "track_no": "tracknumber",
    "artist": "artist",
    "album": "album",
    "year": "year",
    "rating": "rating",
    "album_added": "albumdateadded",
    "plays": "playcount",
    "popularity": "popularity",
    "random": "random",
}

REFRESH_DELAY_OPTIONS: List[dict] = [
    {"value": "", "label": "Live"},
    {"value": "1h", "label": "1 hour"},
    {"value": "6h", "label": "6 hours"},
    {"value": "1d", "label": "1 day"},
    {"value": "1w", "label": "1 week"},
]

# Cache keys of the two origin fields. They are not stored on tracks: the evaluator derives them from the album artist.
ORIGIN_COUNTRY = "_country"
ORIGIN_AREA = "_area"
ORIGIN_KEYS = (ORIGIN_COUNTRY, ORIGIN_AREA)
# Album artists that are not one artist: never given a country or an area (so never "Unknown" either).
VARIOUS_ARTISTS = frozenset({"various artists", "various"})

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
REFRESH_RE = re.compile(r"^(\d+[wdhms])+$")
CUSTOM_NAME_RE = re.compile(r"^[a-z0-9_]+$")


# ---------------------------------------------------------------------------
# Operators
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class OpDef:
    id: str
    label: str
    symbol: str
    arity: str          # "many" (one or more values), "0", "1", "2"
    negatable: bool     # Navidrome has an exact complement (see nsp.py)


OPS: Dict[str, OpDef] = {o.id: o for o in (
    OpDef("is", "is", "=", "many", True),
    OpDef("contains", "contains", "contains", "many", True),
    OpDef("starts_with", "starts with", "starts with", "1", False),
    OpDef("ends_with", "ends with", "ends with", "1", False),
    OpDef("gt", "greater than", ">", "1", False),
    OpDef("lt", "less than", "<", "1", False),
    OpDef("between", "between", "between", "2", True),
    OpDef("before", "before", "before", "1", False),
    OpDef("after", "after", "after", "1", False),
    OpDef("in_last", "in the last (days)", "in the last", "1", True),
    OpDef("missing", "is missing", "missing", "0", True),     # negate = "is present"
    OpDef("in_playlist", "in playlist", "in playlist", "many", True),
)}


# ---------------------------------------------------------------------------
# Fields
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class FieldDef:
    key: str                      # the rules field name, lowercase
    label: str
    group: str
    type: str                     # text | tags | number | decimal | date | bool | playlist | special
    integer: bool = False         # number fields only: whole numbers; the UI shows > and < as "at least" / "at most"
    cache_key: Optional[str] = None
    local: bool = False
    sortable: bool = True
    sort_local: bool = False
    enabled: bool = False
    can_be_missing: bool = False  # number fields that accept the "missing" operator
    custom: bool = False
    app_only: bool = False        # only this app can evaluate it (Country, Area); Navidrome cannot, so a saved smart playlist leaves it out
    origin: bool = False          # read from the artist origin store (app/artist_origin.py) through the row's album artist


def ops_for(fd: FieldDef) -> List[str]:
    t = fd.type
    if t == "text":
        return ["is", "contains", "starts_with", "ends_with", "missing"]
    if t == "tags":
        # Country is never empty (an artist without an origin reads "Unknown"), so "missing" would match nothing.
        return ["is", "contains"] if fd.key == "country" else ["is", "contains", "missing"]
    if t in ("number", "decimal"):
        return ["is", "gt", "lt", "between"] + (["missing"] if fd.can_be_missing else [])
    if t == "date":
        return ["before", "after", "in_last", "between"]
    if t == "bool":
        return ["is"]
    if t == "playlist":
        return ["in_playlist"]
    return []


def _build() -> Dict[str, FieldDef]:
    out: Dict[str, FieldDef] = {}

    def add(key, label, group, type_, **kw):
        out[key] = FieldDef(key=key, label=label, group=group, type=type_, **kw)

    # --- Tier 2: the Library cache holds these (enabled, local) -----------------------------------------------
    L = dict(local=True, enabled=True)
    add("albumartist", "Artist", "Library", "text", cache_key="album_artist", sort_local=True, **L)
    add("artist", "Track artist", "Library", "text", cache_key="artist", sort_local=True, **L)
    add("album", "Album", "Library", "text", cache_key="album", sort_local=True, **L)
    add("title", "Title", "Library", "text", cache_key="track", sort_local=True, **L)
    add("genre", "Genre", "Library", "tags", cache_key="genres", sortable=False, **L)
    add("year", "Year", "Library", "number", integer=True, cache_key="year", sort_local=True, **L)
    add("recordlabel", "Label", "Library", "tags", cache_key="labels", sortable=False, **L)   # Navidrome's `recordlabel` tag
    # Where the album artist comes from (MusicBrainz or set by hand, app/artist_origin.py). Navidrome has no such
    # field, so these filter the Library, Albums and Artists views only and are left out of saved smart playlists.
    add("country", "Country", "Library", "tags", cache_key=ORIGIN_COUNTRY, sortable=False, local=True, enabled=True, app_only=True, origin=True)
    add("area", "Area", "Library", "tags", cache_key=ORIGIN_AREA, sortable=False, local=True, enabled=True, app_only=True, origin=True)
    add("dateadded", "Date added", "Library", "date", cache_key="added", sort_local=True, **L)
    add("filepath", "Path", "Library", "text", cache_key="path", sortable=False, **L)
    add("tracknumber", "Track number", "Library", "number", integer=True, cache_key="track_no", sort_local=True, **L)
    add("discnumber", "Disc number", "Library", "number", integer=True, cache_key="disc_no", sort_local=True, **L)
    add("rating", "Rating", "Ratings and favorites", "number", integer=True, cache_key="rating", sort_local=True, **L)
    add("loved", "Loved", "Ratings and favorites", "bool", cache_key="starred", sortable=False, **L)
    add("albumrating", "Album rating", "Ratings and favorites", "number", integer=True, cache_key="album_rating", sortable=False, **L)
    add("albumloved", "Album loved", "Ratings and favorites", "bool", cache_key="album_starred", sortable=False, **L)

    # --- Tier 3: Navidrome evaluates these; the Library cannot preview them (local=False: dashed pills) ----------
    # Listeners on ListenBrainz (app/listenbrainz.py). Sort only: Navidrome has no such field, so a saved playlist leaves it out.
    add("popularity", "Popularity (ListenBrainz)", "Listening", "number", integer=True, sortable=False, sort_local=True)
    add("playcount", "Play count", "Listening", "number", integer=True, cache_key="play_count", sort_local=True, **L)   # in the cache since 0.52.0: filters the Library live
    add("lastplayed", "Last played", "Listening", "date", enabled=True)
    add("dateloved", "Date loved", "Listening", "date", enabled=True)
    add("daterated", "Date rated", "Listening", "date", enabled=True)
    add("averagerating", "Average rating", "Listening", "decimal", enabled=True)

    add("albumplaycount", "Album play count", "Album stats", "number", integer=True, enabled=True)
    add("albumlastplayed", "Album last played", "Album stats", "date", enabled=True)
    add("albumdateloved", "Album date loved", "Album stats", "date", enabled=True)
    add("albumdaterated", "Album date rated", "Album stats", "date", enabled=True)
    add("albumdateadded", "Album date added", "Album stats", "date", sort_local=True, enabled=True)   # sortable locally: min date added of the album
    add("albumdatemodified", "Album date modified", "Album stats", "date", enabled=True)
    add("albumduration", "Album duration (s)", "Album stats", "decimal", enabled=True)
    add("albumsongcount", "Album track count", "Album stats", "number", integer=True, enabled=True)
    add("albumsize", "Album size (bytes)", "Album stats", "number", integer=True, enabled=True)

    add("artistrating", "Artist rating", "Artist stats", "number", integer=True, enabled=True)
    add("artistloved", "Artist loved", "Artist stats", "bool", enabled=True)
    add("artistplaycount", "Artist play count", "Artist stats", "number", integer=True, enabled=True)
    add("artistlastplayed", "Artist last played", "Artist stats", "date", enabled=True)
    add("artistdateloved", "Artist date loved", "Artist stats", "date", enabled=True)
    add("artistdaterated", "Artist date rated", "Artist stats", "date", enabled=True)

    add("duration", "Duration (s)", "File", "decimal", enabled=True)
    add("size", "File size (bytes)", "File", "number", integer=True, enabled=True)
    add("bitrate", "Bitrate", "File", "number", integer=True, enabled=True)
    add("bitdepth", "Bit depth", "File", "number", integer=True, can_be_missing=True, enabled=True)
    add("samplerate", "Sample rate", "File", "number", integer=True, enabled=True)
    add("channels", "Channels", "File", "number", integer=True, enabled=True)
    add("codec", "Codec", "File", "text", enabled=True)
    add("filetype", "File type", "File", "text", enabled=True)
    add("bpm", "BPM", "File", "number", integer=True, can_be_missing=True, enabled=True)
    add("hascoverart", "Has cover art", "File", "bool", enabled=True)
    add("datemodified", "Date modified", "File", "date", enabled=True)
    add("missing", "File is missing", "File", "bool", enabled=True)

    add("date", "Recording date", "Dates", "date", enabled=True)
    add("originalyear", "Original year", "Dates", "number", integer=True, enabled=True)
    add("originaldate", "Original date", "Dates", "date", enabled=True)
    add("releaseyear", "Release year", "Dates", "number", integer=True, enabled=True)
    add("releasedate", "Release date", "Dates", "date", enabled=True)

    for key, label in (("comment", "Comment"), ("lyrics", "Lyrics"), ("discsubtitle", "Disc subtitle"),
                       ("albumcomment", "Album comment"), ("catalognumber", "Catalog number"),
                       ("sorttitle", "Sort title"), ("sortalbum", "Sort album"), ("sortartist", "Sort artist"),
                       ("sortalbumartist", "Sort album artist"), ("explicitstatus", "Explicit status")):
        add(key, label, "Text and tags", "text", enabled=True)
    add("compilation", "Compilation", "Text and tags", "bool", enabled=True)

    for key, label in (("rgtrackgain", "ReplayGain track gain (dB)"), ("rgtrackpeak", "ReplayGain track peak"),
                       ("rgalbumgain", "ReplayGain album gain (dB)"), ("rgalbumpeak", "ReplayGain album peak")):
        add(key, label, "ReplayGain", "decimal", can_be_missing=True, enabled=True)

    for key, label in (("mbz_album_id", "MusicBrainz album ID"), ("mbz_album_artist_id", "MusicBrainz album artist ID"),
                       ("mbz_artist_id", "MusicBrainz artist ID"), ("mbz_recording_id", "MusicBrainz recording ID"),
                       ("mbz_release_track_id", "MusicBrainz release track ID"),
                       ("mbz_release_group_id", "MusicBrainz release group ID")):
        add(key, label, "MusicBrainz", "text", enabled=True)

    add("library_id", "Library ID", "Advanced", "number", integer=True, enabled=True)
    add("playlist", "Playlist", "Playlists", "playlist", sortable=False, enabled=True)

    # Sort-only pseudo field.
    add("random", "Random", "Special", "special", sort_local=True)
    return out


FIELDS: Dict[str, FieldDef] = _build()


def get_field(key: str) -> Optional[FieldDef]:
    """A catalogue field, or a custom tag / role field (any lowercase name Navidrome knows from the files,
    for example `mood` or `composer`), which is treated as text. None if the name is not even well formed."""
    k = (key or "").strip().lower()
    if k in FIELDS:
        return FIELDS[k]
    if CUSTOM_NAME_RE.match(k):
        return FieldDef(key=k, label=k, group="Advanced", type="text", custom=True, sortable=False)
    return None


def field_to_dict(fd: FieldDef) -> dict:
    return {
        "key": fd.key, "label": fd.label, "group": fd.group, "type": fd.type, "integer": fd.integer,
        "enabled": fd.enabled, "local": fd.local, "sortable": fd.sortable, "sort_local": fd.sort_local,
        "app_only": fd.app_only, "ops": ops_for(fd),
    }


def catalogue_payload() -> dict:
    """What GET /api/criteria/fields returns (without the server version, which the route adds)."""
    return {
        "fields": [field_to_dict(f) for f in FIELDS.values() if f.enabled or f.sort_local],
        "labels": {f.key: f.label for f in FIELDS.values()},     # every field, so a rule or sort on a not-yet-offered one still reads well
        "groups": GROUPS,
        "ops": [{"id": o.id, "label": o.label, "symbol": o.symbol, "arity": o.arity, "negatable": o.negatable}
                for o in OPS.values()],
        "library_sort_map": LIBRARY_SORT_MAP,
        "refresh_delay_options": REFRESH_DELAY_OPTIONS,
        "tiebreak": list(TIEBREAK),
    }
