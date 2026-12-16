"""Similar artists from ListenBrainz (Labs), split into those in the library and those not.

Opt-in (`listenbrainz_enabled`): only the MusicBrainz artist id is sent. The Labs API is unversioned, so it is
kept behind this one module. Answers are cached in data/listenbrainz_similar.json for 30 days.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

from . import artist_origin, navidrome_reader
from .paths import DATA_DIR

log = logging.getLogger(__name__)

API_URL = "https://labs.api.listenbrainz.org/similar-artists/json"
ALGORITHM = "session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30"
CACHE_PATH = DATA_DIR / "listenbrainz_similar.json"
TTL = 30 * 24 * 3600
# Relevance: a match counts when its score is at least RATIO of the artist's best match; each row then keeps
# at most LIMIT of them, but never fewer than MIN (so a row is not left bare when the scores fall off fast).
RATIO = 0.3
LIMIT = 10
MIN = 5
_SPLIT = re.compile(r"\s*;\s*|\s+/\s+|\s+•\s+|\s+(?:feat\.?|ft\.?|featuring)\s+", re.IGNORECASE)
_lock = threading.Lock()


class SimilarError(Exception):
    pass


def _key(name: str) -> str:
    """A name reduced for matching: no accents, case, punctuation or leading "The"."""
    text = "".join(c for c in unicodedata.normalize("NFKD", name or "") if not unicodedata.combining(c)).casefold()
    text = re.sub(r"^the\s+", "", text.replace("&", " and ").strip())
    return "".join(c for c in text if c.isalnum()) or text


def find_mbid(config: dict, artist: str, index_row: dict) -> str:
    mbid = artist_origin.clean_mbid(index_row.get("musicBrainzId"))
    if not mbid:
        with artist_origin.store.lock:
            mbid = artist_origin.clean_mbid((artist_origin.store.data["mbids"].get(artist.strip().lower()) or {}).get("mbid"))
    if not mbid:
        for path in navidrome_reader.get_artist_paths(config, artist)[:5]:
            mbid = artist_origin.clean_mbid(navidrome_reader.artist_mbid_from_file(config, path))
            if mbid:
                break
    return mbid


def _rows(payload) -> list:
    out = []
    for item in payload if isinstance(payload, list) else []:
        if not isinstance(item, dict):
            continue
        if isinstance(item.get("data"), list):
            out += _rows(item["data"])
        elif item.get("artist_mbid") and item.get("name") and item.get("score") is not None:
            out.append({"mbid": item["artist_mbid"], "name": item["name"], "score": item["score"]})
    return out


def _request(mbid: str):
    url = f"{API_URL}?{urllib.parse.urlencode({'artist_mbids': mbid, 'algorithm': ALGORITHM})}"
    req = urllib.request.Request(url, headers={"User-Agent": "Blackcoat (self-hosted)"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


_cache = None       # mbid -> {"ts", "rows"}, loaded once; saved by flush()
_dirty = False


def _load() -> dict:
    global _cache
    if _cache is None:
        try:
            _cache = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            _cache = {}
    return _cache


def flush() -> None:
    global _dirty
    with _lock:
        if not _dirty:
            return
        try:
            CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
            tmp = CACHE_PATH.with_suffix(".tmp")
            tmp.write_text(json.dumps(_load()), encoding="utf-8")
            tmp.replace(CACHE_PATH)
            _dirty = False
        except OSError as e:
            log.warning("Could not save the similar-artists cache: %s", e)


def cached(mbid: str):
    """The stored rows of an artist (best first), or None when never fetched. Never touches the network."""
    with _lock:
        hit = _load().get(mbid)
        return hit["rows"] if hit else None


def is_fresh(mbid: str) -> bool:
    with _lock:
        hit = _load().get(mbid)
        return bool(hit and time.time() - hit["ts"] < TTL)


def fetch(mbid: str, save: bool = True) -> list:
    """Similar artists of one artist, best first. `save=False` leaves the file to a later flush() (batch jobs)."""
    global _dirty
    with _lock:
        hit = _load().get(mbid)
        if hit and time.time() - hit["ts"] < TTL:
            return hit["rows"]
    try:
        rows = sorted(_rows(_request(mbid)), key=lambda r: -r["score"])
    except urllib.error.HTTPError as e:
        if hit:
            return hit["rows"]
        raise SimilarError("ListenBrainz is busy (too many requests)." if e.code == 429 else f"ListenBrainz answered with error {e.code}.") from e
    except (OSError, ValueError) as e:
        if hit:
            return hit["rows"]
        raise SimilarError(f"ListenBrainz could not be reached ({str(e)[:120] or type(e).__name__}).") from e
    with _lock:
        _load()[mbid] = {"ts": time.time(), "rows": rows}
        _dirty = True
    if save:
        flush()
    return rows


def library_lookup(index: dict, tracks: list):
    """(names, ids): the library's artists by matching key and by MusicBrainz id, each -> {name, id}.
    `index`: Navidrome's artist rows by lower-case name; `tracks`: the library snapshot."""
    names, ids = {}, {}
    for r in index.values():
        entry = {"name": r["name"], "id": r.get("id", "")}
        names[_key(r["name"])] = entry
        rid = artist_origin.clean_mbid(r.get("musicBrainzId"))
        if rid:
            ids[rid] = entry
    for t in tracks:
        for field, id_field in (("album_artist", "album_artist_id"), ("artist", "artist_id")):
            full = t.get(field) or ""
            if not full:
                continue
            names.setdefault(_key(full), {"name": full, "id": t.get(id_field) or ""})
            for part in _SPLIT.split(full):
                if part and part != full:
                    names.setdefault(_key(part), {"name": part, "id": ""})
    return names, ids


def split(rows: list, artist: str, mbid: str, index: dict, tracks: list) -> dict:
    """`index`: Navidrome's artist rows by lower-case name; `tracks`: the library snapshot."""
    names, ids = library_lookup(index, tracks)
    top = max((r["score"] for r in rows), default=0)
    library, missing, seen = [], [], {_key(artist)}
    for r in rows:                      # rows are best first
        key = _key(r["name"])
        owned = ids.get(r["mbid"]) or names.get(key)
        if r["mbid"] == mbid or key in seen:
            continue
        seen.add(key)
        (library if owned else missing).append((r["score"], owned or {"name": r["name"], "mbid": r["mbid"]}))

    def keep(items):
        picked = [x for s, x in items if s >= top * RATIO][:LIMIT]
        return picked if len(picked) >= MIN else [x for _, x in items[:MIN]]

    return {"library": keep(library), "missing": keep(missing)}
