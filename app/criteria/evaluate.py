"""
Local evaluation of a Criteria against the Library's track cache (Smart Playlists plan, part B).

This is the PREVIEW. Navidrome is the only authority for what a saved smart playlist contains. The evaluator covers
the fields the cache holds (catalogue `local = True`); a condition on any other field is skipped (treated as true)
and reported in `EvalResult.skipped`, so the UI can show it as a dashed "applies on save" pill.

Single implementation: navidrome_reader (Library list, facets, suggestions, Albums, Rule List) delegates here for
filtering and sorting. Parity rule: for criteria built from the Library's legacy filter (search plus
artist/album/genre pills) and a Library sort, evaluate() returns exactly the tracks, in exactly the order, that the
reader's pre-0.44 code produced. tools/criteria_selftest.py keeps a frozen copy of that code and checks this.

Known, accepted divergences from Navidrome (docs/SMART_PLAYLISTS.md section 6.6): text matching here is accent- and
case-folded and `is` is case-insensitive (Navidrome's `is` on a tag such as genre is case-sensitive); date
before/after boundaries may differ by a day; untagged track and disc numbers sort by the app's rule.

This module must not import navidrome_reader (the reader imports this module).
"""
from __future__ import annotations

import hashlib
import re
import unicodedata
import dataclasses
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from typing import Callable, Dict, List, Optional

from . import fields as F
from .model import Condition, Criteria, SortKey


@lru_cache(maxsize=65536)
def fold(text: str) -> str:
    """Case- and accent-insensitive form: "Beyonce" and "Beyoncé" both fold to "beyonce". Cached because a search
    re-folds every track field on each keystroke and the same strings repeat."""
    return "".join(c for c in unicodedata.normalize("NFD", text or "") if not unicodedata.combining(c)).lower()


# What the search box looks at (title, album artist, album), folded and joined once per track instead of folded
# again on every keystroke. Keyed by track id and valid only while the three source strings are the very same
# objects, so an edit to one of them (the cache is patched in place) recomputes it. Cleared on every library reload.
_SEARCH_TEXT: Dict[str, tuple] = {}
_SEARCH_TEXT_MAX = 500_000


def clear_search_cache() -> None:
    _SEARCH_TEXT.clear()


def search_text(t: dict) -> str:
    a, b, c = t.get("track") or "", t.get("album_artist") or "", t.get("album") or ""
    tid = t.get("id")
    hit = _SEARCH_TEXT.get(tid)
    if hit is not None and hit[0] is a and hit[1] is b and hit[2] is c:
        return hit[3]
    text = fold(a) + "\x00" + fold(b) + "\x00" + fold(c)   # \x00 never occurs in a search: no match spans two fields
    if len(_SEARCH_TEXT) >= _SEARCH_TEXT_MAX:
        _SEARCH_TEXT.clear()
    _SEARCH_TEXT[tid] = (a, b, c, text)
    return text


@dataclass
class EvalResult:
    tracks: List[dict]
    skipped: List[int] = field(default_factory=list)   # indexes of conditions the cache cannot evaluate
    skipped_preserved: int = 0                         # opaque rules carried from other clients
    sort_skipped: bool = False                         # a sort key could not be applied locally


# ---------------------------------------------------------------------------
# Conditions
# ---------------------------------------------------------------------------

def _relative_path(path: str, music_root: str) -> str:
    """MusicFolder-relative, forward-slash form of a cache path (the form Navidrome's `filepath` uses)."""
    p = (path or "").replace("\\", "/")
    root = (music_root or "").replace("\\", "/").rstrip("/")
    if root and p.lower().startswith(root.lower() + "/"):
        p = p[len(root) + 1:]
    return p.lstrip("/")


def _parse_dt(text) -> Optional[datetime]:
    if not text:
        return None
    s = re.sub(r"(\.\d{6})\d+", r"\1", str(text).strip().replace("Z", "+00:00"))
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


parse_timestamp = _parse_dt      # public name: Navidrome's timestamps (7 fractional digits) parsed tolerantly


def origin_lookup() -> Callable[[str, str], Optional[List[str]]]:
    """A function (album artist, F.ORIGIN_COUNTRY | F.ORIGIN_AREA) -> the artist's countries or areas as a list, or None
    when the name is no single artist (empty, "Various Artists"): such rows never match a Country or Area condition,
    negated or not. An artist with no known origin reads ["Unknown"] as a country and [] as an area. Memoised per
    lookup function, so one request asks the origin store once per artist, not once per track."""
    from .. import artist_origin   # lazy: artist_origin imports navidrome_reader, which imports this module
    memo: Dict[str, tuple] = {}

    def lookup(name: str, key: str) -> Optional[List[str]]:
        low = (name or "").strip().lower()
        if not low or low in F.VARIOUS_ARTISTS:
            return None
        got = memo.get(low)
        if got is None:
            o = artist_origin.origin_for(name.strip())
            got = memo[low] = ([o["country"]] if o["country"] else ["Unknown"], sorted({o["area"], o["begin_area"]} - {""}))
        return got[0] if key == F.ORIGIN_COUNTRY else got[1]
    return lookup


def _compile(cond: Condition, music_root: str, now: datetime, fd: Optional[F.FieldDef] = None,
             name_key: str = "album_artist") -> Optional[Callable[[dict], bool]]:
    """A predicate for one condition, or None when the cache cannot evaluate its field. `fd` overrides the catalogue
    entry (the Albums and Artists tabs evaluate the same conditions against their own rows). `name_key` is the row key
    that holds the album artist's name, which Country and Area are looked up by."""
    fd = fd or F.get_field(cond.field)
    if fd is None or not fd.local or not fd.cache_key:
        return None
    if fd.cache_key in F.ORIGIN_KEYS:
        # Country / Area: not stored on the row. Look the artist's origin up, then run the ordinary tag operators on it.
        inner = _compile(cond, music_root, now, dataclasses.replace(fd, cache_key="_v"), name_key)
        if inner is None:
            return None
        lookup, which = origin_lookup(), fd.cache_key

        def origin_pred(row: dict) -> bool:
            vals = lookup(row.get(name_key) or "", which)
            return False if vals is None else inner({"_v": vals})
        return origin_pred
    key, op, vals, neg = fd.cache_key, cond.op, cond.values, cond.negate

    def finish(positive: Callable[[dict], Optional[bool]]) -> Callable[[dict], bool]:
        # `None` means "unknown" (no value to compare): such tracks never match, negated or not.
        def pred(t: dict) -> bool:
            r = positive(t)
            return False if r is None else (r != neg)
        return pred

    if fd.type == "text":
        if cond.field == "filepath":
            get = lambda t: _relative_path(t.get("path") or "", music_root)  # noqa: E731
        else:
            get = lambda t: t.get(key) or ""  # noqa: E731
        if op == "is":
            # Values are stored trimmed, so a tag with stray spaces (" Live") is trimmed too: a pill picked from the
            # suggestions must find the track it came from.
            want = {v.lower() for v in vals}
            return finish(lambda t: get(t).strip().lower() in want)
        if op == "contains":
            want_f = [fold(v) for v in vals]
            return finish(lambda t: (lambda h: any(w in h for w in want_f))(fold(get(t))))
        if op == "starts_with":
            w = fold(vals[0])
            return finish(lambda t: fold(get(t)).startswith(w))
        if op == "ends_with":
            w = fold(vals[0])
            return finish(lambda t: fold(get(t)).endswith(w))
        if op == "missing":
            return finish(lambda t: not get(t).strip())

    if fd.type == "tags":
        if op == "is":
            want = {v.lower() for v in vals}
            return finish(lambda t: any(g.lower() in want for g in (t.get(key) or [])))
        if op == "contains":
            want_f = [fold(v) for v in vals]
            return finish(lambda t: any(w in fold(g) for g in (t.get(key) or []) for w in want_f))
        if op == "missing":
            return finish(lambda t: not (t.get(key) or []))

    if fd.type in ("number", "decimal"):
        def num(t):
            v = t.get(key)
            return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None
        if op == "is":
            return finish(lambda t: None if num(t) is None else num(t) in vals)
        if op == "gt":
            return finish(lambda t: None if num(t) is None else num(t) > vals[0])
        if op == "lt":
            return finish(lambda t: None if num(t) is None else num(t) < vals[0])
        if op == "between":
            return finish(lambda t: None if num(t) is None else vals[0] <= num(t) <= vals[1])
        if op == "missing":
            return finish(lambda t: num(t) in (None, 0))

    if fd.type == "date":
        def when(t):
            return _parse_dt(t.get(key))
        if op == "in_last":
            span = timedelta(days=vals[0])
            return finish(lambda t: None if when(t) is None else (now - when(t)) <= span)
        d0 = date.fromisoformat(vals[0]) if op in ("before", "after", "between") else None
        d1 = date.fromisoformat(vals[1]) if op == "between" else None
        if op == "before":
            return finish(lambda t: None if when(t) is None else when(t).date() < d0)
        if op == "after":
            return finish(lambda t: None if when(t) is None else when(t).date() > d0)
        if op == "between":
            return finish(lambda t: None if when(t) is None else d0 <= when(t).date() <= d1)

    if fd.type == "bool" and op == "is":
        return finish(lambda t: bool(t.get(key)) == vals[0])

    return None


# ---------------------------------------------------------------------------
# Sorting
# ---------------------------------------------------------------------------

def _album_order_key(track: dict):
    """Tie-break under every sort: album artist, album, disc, track number, title (copy of the reader's)."""
    n = track.get("track_no") or 0
    return (
        (track.get("album_artist") or "").lower(),
        (track.get("album") or "").lower(),
        track.get("disc_no") or 1,
        n == 0, n,
        (track.get("track") or "").lower(),
    )


def _random_sort_key(value: str, seed: str) -> int:
    digest = hashlib.sha256(f"{seed}\0{value}".encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big")


album_order_key = _album_order_key
random_sort_key = _random_sort_key


def _sort_key_fn(field_key: str, album_added: Optional[Dict[tuple, str]]) -> Optional[Callable[[dict], object]]:
    """Key function for one sort field, matching the reader's `_sort_key_fn`; None if not locally sortable."""
    if field_key == "title":
        return lambda t: (t.get("track") or "").lower()
    if field_key == "artist":
        return lambda t: (t.get("artist") or "").lower()
    if field_key == "albumartist":
        return lambda t: (t.get("album_artist") or "").lower()
    if field_key == "album":
        return lambda t: ((t.get("album") or "").lower(), (t.get("album_artist") or "").lower())
    if field_key == "year":
        return lambda t: (t.get("year") is None, t.get("year") or 0)
    if field_key == "dateadded":
        return lambda t: (t.get("added") or "").lower()
    if field_key == "tracknumber":
        def track_no(t):
            n = t.get("track_no") or 0
            return (n == 0, n, t.get("disc_no") or 0, (t.get("album") or "").lower(), (t.get("track") or "").lower())
        return track_no
    if field_key == "discnumber":
        return lambda t: t.get("disc_no") or 0
    if field_key == "rating":
        return lambda t: t.get("rating") or 0
    if field_key == "playcount":
        return lambda t: t.get("play_count") or 0
    if field_key == "popularity":
        # ListenBrainz listeners; a track with no answer counts as -1 (last when most popular comes first).
        from .. import listenbrainz   # lazy: the sort is rare and the cache file is only read when it is used
        def users(t):
            n = listenbrainz.user_count(t.get("mbid") or "")
            return -1 if n is None else n
        return users
    if field_key == "albumdateadded" and album_added is not None:
        return lambda t: album_added.get(((t.get("album_artist") or "").lower(), (t.get("album") or "").lower()), "")
    return None


def _album_added_map(tracks) -> Dict[tuple, str]:
    """(album artist, album) -> the earliest date added among the album's tracks ("" when none has a date)."""
    out: Dict[tuple, str] = {}
    for t in tracks:
        ident = ((t.get("album_artist") or "").lower(), (t.get("album") or "").lower())
        added = t.get("added") or ""
        cur = out.get(ident)
        if cur is None or (added and (not cur or added < cur)):
            out[ident] = added
    return out


def _album_ident(t: dict) -> tuple:
    """Identity of a track's album for grouping. A track with no album tag is its own block."""
    album = (t.get("album") or "").lower()
    return ((t.get("album_artist") or "").lower(), album) if album else ("", "", str(t.get("id", "")))


def _group_by_album(tracks: List[dict], randomized: bool, random_seed: str) -> None:
    """In-place: every album becomes one block, its tracks in disc then track-number order. The order of the blocks
    is the order the albums already had: an album sits where its FIRST track sat in the sorted list, i.e. at its best
    value in the sort direction (highest for descending, lowest for ascending). Random order shuffles whole albums."""
    rank: Dict[tuple, int] = {}
    for n, t in enumerate(tracks):
        ident = _album_ident(t)
        if ident not in rank:
            rank[ident] = _random_sort_key("\0".join(ident), random_seed) if randomized else n

    def key(t: dict):
        n = t.get("track_no") or 0
        ident = _album_ident(t)
        return (rank[ident], ident, t.get("disc_no") or 1, n == 0, n, (t.get("track") or "").lower())
    tracks.sort(key=key)


def sort_tracks(tracks: List[dict], sort: List[SortKey], tiebreak: bool = True, random_seed: str = "",
                album_source=None, group_albums: bool = False) -> bool:
    """In-place sort. Returns True when some sort key could not be applied locally.

    `album_source` is every track the album dates are read from (the whole library): an album is as old as its
    oldest track, not as the oldest track that happens to pass the filter. Defaults to `tracks` itself.

    Same two-pass idea as the reader: Python's sort is stable (also with reverse=True), so the album order applied
    first remains the tie-break under whatever key follows. Several keys are applied last-key-first.

    `group_albums` (the Library's "Group by album" switch) runs last and is independent of the sort: whatever the key,
    each album's tracks end up together in ascending disc/track order and the key (or the random seed) orders the
    albums as blocks."""
    if sort and sort[0].field == "random":
        tracks.sort(key=lambda t: _random_sort_key(str(t.get("id", "")), random_seed))
        if group_albums:
            _group_by_album(tracks, True, random_seed)
        return False

    album_added: Optional[Dict[tuple, str]] = None
    if any(k.field == "albumdateadded" for k in sort):
        album_added = _album_added_map(tracks if album_source is None else album_source)

    skipped = False
    if tiebreak:
        tracks.sort(key=_album_order_key)
    for k in reversed(sort):
        fn = _sort_key_fn(k.field, album_added)
        if fn is None:
            skipped = True
            continue
        tracks.sort(key=fn, reverse=(k.dir == "desc"))
    if group_albums:
        _group_by_album(tracks, False, random_seed)
    return skipped


# ---------------------------------------------------------------------------
# Matcher and evaluate
# ---------------------------------------------------------------------------

@dataclass
class Matcher:
    test: Callable[[dict], bool]          # True when a track passes the search and every locally evaluable condition
    skipped: List[int] = field(default_factory=list)   # indexes of conditions the cache cannot evaluate


# The Albums and Artists tabs filter ROWS (see navidrome_reader._album_rows and routes/artists._enriched_rows) with the same
# conditions the Library uses. field -> key in the row. Fields the cache cannot answer per track (album track count,
# album play count) are answered here from the row. Country and Area are looked up from the row's album artist.
ALBUM_ROW_KEYS: Dict[str, str] = {
    "albumartist": "artist", "album": "album", "genre": "genres", "year": "year", "dateadded": "added",
    "recordlabel": "labels", "albumrating": "rating", "albumloved": "starred", "albumsongcount": "track_count", "albumplaycount": "plays",
    "country": F.ORIGIN_COUNTRY, "area": F.ORIGIN_AREA,
}
ARTIST_ROW_KEYS: Dict[str, str] = {
    "albumartist": "artist", "genre": "genres", "country": F.ORIGIN_COUNTRY, "area": F.ORIGIN_AREA,
}


def build_row_matcher(conditions: List[Condition], keys: Dict[str, str], now: Optional[datetime] = None,
                      skip_fields=()) -> Callable[[dict], bool]:
    """One predicate over rows (albums or artists): every condition must match; several values on one condition mean
    any of them. A condition on a field the rows cannot be filtered by is ignored. `skip_fields` leaves out every
    condition on those fields (a suggestion list is narrowed by everything except its own field)."""
    now = now or datetime.now(timezone.utc)
    skip = {str(f).lower() for f in skip_fields}
    preds: List[Callable[[dict], bool]] = []
    for cond in conditions:
        if cond.field in skip:
            continue
        key, base = keys.get(cond.field), F.get_field(cond.field)
        if key is None or base is None:
            continue
        p = _compile(cond, "", now, dataclasses.replace(base, cache_key=key, local=True), "artist")
        if p is not None:
            preds.append(p)
    return lambda row: all(p(row) for p in preds)


def build_album_matcher(conditions: List[Condition], now: Optional[datetime] = None, skip_fields=()) -> Callable[[dict], bool]:
    """One predicate over album rows: every condition must match. A condition on a field albums cannot be filtered by
    is ignored."""
    return build_row_matcher(conditions, ALBUM_ROW_KEYS, now, skip_fields)


def build_artist_matcher(conditions: List[Condition], now: Optional[datetime] = None, skip_fields=()) -> Callable[[dict], bool]:
    """One predicate over Artists-tab rows (see ARTIST_ROW_KEYS)."""
    return build_row_matcher(conditions, ARTIST_ROW_KEYS, now, skip_fields)


def build_matcher(criteria: Criteria, music_root: str = "", now: Optional[datetime] = None,
                  skip_fields=(), use_search: bool = True) -> Matcher:
    """One predicate for the filter part of a criteria (search AND every condition).

    `skip_fields` leaves out every condition on those fields: the Library's facet lists are narrowed by everything
    except their own field. `use_search=False` ignores the criteria's search text: the suggest popup takes the typed
    text separately and only narrows by the committed conditions.
    Conditions the cache cannot evaluate are not in the predicate and are listed in `Matcher.skipped`."""
    now = now or datetime.now(timezone.utc)
    skip = {str(f).lower() for f in skip_fields}
    preds: List[Callable[[dict], bool]] = []
    skipped: List[int] = []
    for i, cond in enumerate(criteria.conditions):
        if cond.field in skip:
            continue
        p = _compile(cond, music_root, now)
        if p is None:
            skipped.append(i)
        else:
            preds.append(p)

    search = fold(criteria.search) if (use_search and criteria.search) else ""
    if search:
        def test(t: dict) -> bool:
            if search not in search_text(t):
                return False
            for p in preds:
                if not p(t):
                    return False
            return True
    elif not preds:
        def test(t: dict) -> bool:
            return True
    elif len(preds) == 1:
        test = preds[0]
    else:
        def test(t: dict) -> bool:
            for p in preds:
                if not p(t):
                    return False
            return True
    return Matcher(test=test, skipped=skipped)


def evaluate(criteria: Criteria, snapshot: List[dict], random_seed: str = "", music_root: str = "",
             now: Optional[datetime] = None, apply_limit: bool = False, group_albums: bool = False) -> EvalResult:
    """Tracks of `snapshot` matching `criteria`, in the criteria's sort order. The snapshot is not modified.
    `apply_limit` also applies the playlist limit (the save dialog uses it; the Library list does not)."""
    m = build_matcher(criteria, music_root, now)
    test = m.test
    out: List[dict] = [t for t in snapshot if test(t)]

    sort_skipped = sort_tracks(out, criteria.sort, criteria.tiebreak, random_seed=random_seed, album_source=snapshot,
                               group_albums=group_albums)

    if apply_limit and criteria.limit.mode != "none" and out:
        if criteria.limit.mode == "count":
            out = out[: criteria.limit.value]
        else:
            out = out[: max(1, int(len(out) * criteria.limit.value / 100))]
    return EvalResult(tracks=out, skipped=m.skipped, skipped_preserved=len(criteria.preserved), sort_skipped=sort_skipped)
