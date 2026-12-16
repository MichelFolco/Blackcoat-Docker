"""Track popularity from ListenBrainz: how many different people have listened to a recording (`total_user_count`).

Uses the batch endpoint POST /1/popularity/recording, which takes MusicBrainz RECORDING ids (the `musicBrainzId` Navidrome
reports for a song, written by beets as the MB Track ID) and answers, in order, `total_listen_count` and `total_user_count`
(null for a recording it has no data on). No artist id is needed. The documentation does not say whether this endpoint wants a
user token; one can be set in Settings and is then sent as `Authorization: Token ...`.

Opt-in (Settings > Playback): nothing is sent unless `listenbrainz_enabled` is on, and what is sent is only recording ids.

Answers are kept in data/listenbrainz_popularity.json: a count for 30 days, "no data" for 7. `sync()` fills the cache for every
library track that has an id and no fresh answer, in a background thread, politely (one request at a time, a pause between them,
a wait on HTTP 429). A request the server refuses as invalid (400) is split in halves until the bad id is alone, which is then
cached as "no data".
"""
from __future__ import annotations

import json
import logging
import threading
import time
import urllib.error
import urllib.request
from typing import Dict, Iterable, List, Optional

from .paths import DATA_DIR, PROJECT_ROOT

log = logging.getLogger(__name__)

API_URL = "https://api.listenbrainz.org/1/popularity/recording"
CACHE_PATH = DATA_DIR / "listenbrainz_popularity.json"
BATCH = 50                       # the documentation caps a request at MAX_ITEMS_PER_GET without giving the number
HIT_TTL = 30 * 24 * 3600
MISS_TTL = 7 * 24 * 3600
PAUSE_S = 1.0                    # between two requests
HTTP_TIMEOUT = 20

_lock = threading.Lock()
_entries: Optional[Dict[str, dict]] = None      # mbid -> {"u": users|None, "l": listens|None, "ts": float}
_dirty = False


class ListenBrainzError(Exception):
    """The service could not be asked or refused to answer (network, token, server): says nothing about the recordings."""


class _BadRequest(ListenBrainzError):
    """HTTP 400: some id in the batch is not valid."""


def _load() -> Dict[str, dict]:
    global _entries
    if _entries is None:
        try:
            data = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
            _entries = data.get("entries", {}) if isinstance(data, dict) else {}
        except (OSError, ValueError):
            _entries = {}
    return _entries


def _save() -> None:
    global _dirty
    with _lock:
        entries = _load()
        try:
            CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
            tmp = CACHE_PATH.with_suffix(".tmp")
            tmp.write_text(json.dumps({"v": 1, "entries": entries}), encoding="utf-8")
            tmp.replace(CACHE_PATH)
            _dirty = False
        except OSError as e:
            log.warning("Could not save the ListenBrainz cache: %s", e)


def user_count(mbid: str) -> Optional[int]:
    """Listeners the cache holds for a recording; None when unknown (never asked, or ListenBrainz has no data)."""
    if not mbid:
        return None
    with _lock:
        e = _load().get(mbid.strip().lower())
    return e.get("u") if e else None


def _fresh(entry: Optional[dict], now: float) -> bool:
    if not entry:
        return False
    return now - entry.get("ts", 0) < (HIT_TTL if entry.get("u") is not None else MISS_TTL)


def stale_ids(mbids: Iterable[str], now: Optional[float] = None) -> List[str]:
    """The distinct ids (lowercase) with no fresh answer in the cache, in the order given."""
    now = now or time.time()
    seen, out = set(), []
    with _lock:
        entries = _load()
        for m in mbids:
            m = (m or "").strip().lower()
            if m and m not in seen:
                seen.add(m)
                if not _fresh(entries.get(m), now):
                    out.append(m)
    return out


def _user_agent() -> str:
    try:
        v = (PROJECT_ROOT / "VERSION").read_text(encoding="utf-8").strip()
    except OSError:
        v = "dev"
    return f"Blackcoat/{v} (self-hosted music manager)"


def _post(mbids: List[str], token: str) -> List[dict]:
    headers = {"Content-Type": "application/json", "User-Agent": _user_agent()}
    if token:
        headers["Authorization"] = f"Token {token}"
    req = urllib.request.Request(API_URL, data=json.dumps({"recording_mbids": mbids}).encode("utf-8"), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        if e.code == 400:
            raise _BadRequest("ListenBrainz refused the ids") from e
        if e.code == 429:
            wait = 30.0
            try:
                wait = float(e.headers.get("Retry-After") or e.headers.get("X-RateLimit-Reset-In") or wait)
            except (TypeError, ValueError):
                pass
            time.sleep(min(max(wait, 1.0), 120.0))
            raise ListenBrainzError("rate limited") from e
        if e.code in (401, 403):
            raise ListenBrainzError("ListenBrainz wants a user token for this request: add one in Settings") from e
        raise ListenBrainzError(f"ListenBrainz answered HTTP {e.code}") from e
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise ListenBrainzError(f"ListenBrainz could not be reached: {e}") from e
    if not isinstance(data, list):
        raise ListenBrainzError("ListenBrainz sent an unexpected answer")
    return data


def _store(batch: List[str], rows: List[dict]) -> None:
    now = time.time()
    got = {str(r.get("recording_mbid", "")).lower(): r for r in rows if isinstance(r, dict)}
    with _lock:
        entries = _load()
        for m in batch:
            r = got.get(m) or {}
            u, l = r.get("total_user_count"), r.get("total_listen_count")
            entries[m] = {"u": int(u) if isinstance(u, (int, float)) else None,
                          "l": int(l) if isinstance(l, (int, float)) else None, "ts": now}


def fetch(batch: List[str], token: str = "") -> None:
    """Ask for one batch and cache the answers. A 400 splits the batch until the invalid id stands alone ("no data")."""
    try:
        _store(batch, _post(batch, token))
    except _BadRequest:
        if len(batch) == 1:
            _store(batch, [])
        else:
            mid = len(batch) // 2
            time.sleep(PAUSE_S)
            fetch(batch[:mid], token)
            time.sleep(PAUSE_S)
            fetch(batch[mid:], token)


class Syncer:
    """Background filler. One run at a time; `status()` is what Settings shows."""

    def __init__(self) -> None:
        self._thread: Optional[threading.Thread] = None
        self.total = 0          # ids that needed an answer when the run started
        self.done = 0
        self.error = ""
        self.finished_at = 0.0

    @property
    def running(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

    def start(self, mbids: List[str], token: str = "") -> bool:
        """Begin filling the cache for `mbids` (those without a fresh answer). False when a run is already going."""
        todo = stale_ids(mbids)
        with _lock:
            if self.running:
                return False
            self.total, self.done, self.error = len(todo), 0, ""
            self._thread = threading.Thread(target=self._run, args=(todo, token), name="listenbrainz-sync", daemon=True)
            self._thread.start()
        return True

    def _run(self, todo: List[str], token: str) -> None:
        try:
            for i in range(0, len(todo), BATCH):
                batch = todo[i:i + BATCH]
                for attempt in range(3):
                    try:
                        fetch(batch, token)
                        break
                    except ListenBrainzError as e:
                        if attempt == 2 or "rate limited" not in str(e):
                            raise
                self.done = min(self.total, i + len(batch))
                _save()
                time.sleep(PAUSE_S)
        except ListenBrainzError as e:
            self.error = str(e)
            log.warning("ListenBrainz sync stopped: %s", e)
        except Exception as e:  # noqa: BLE001
            self.error = f"unexpected: {e}"
            log.exception("ListenBrainz sync failed")
        finally:
            _save()
            self.finished_at = time.time()

    def status(self) -> dict:
        with _lock:
            known = sum(1 for e in _load().values() if e.get("u") is not None)
            cached = len(_load())
        return {"running": self.running, "total": self.total, "done": self.done, "error": self.error,
                "finished_at": self.finished_at, "with_data": known, "cached": cached}


syncer = Syncer()


def enabled(config: dict) -> bool:
    return bool(config.get("listenbrainz_enabled"))


def library_mbids() -> List[str]:
    """The recording id of every library track that has one (needs the library to have been loaded)."""
    from . import navidrome_reader   # lazy: navidrome_reader imports the criteria engine, which may import this module
    return [t.get("mbid") or "" for t in navidrome_reader._snapshot()]


def start_sync(config: dict) -> bool:
    """Fill the cache for the whole library, when the feature is on and no run is going. True when a run started."""
    if not enabled(config):
        return False
    try:
        ids = library_mbids()
    except Exception:  # noqa: BLE001 - library not loaded yet
        return False
    return syncer.start(ids, (config.get("listenbrainz_token") or "").strip())


def status(config: dict) -> dict:
    out = {"enabled": enabled(config), **syncer.status(), "tracks_with_id": 0, "tracks": 0}
    try:
        from . import navidrome_reader
        snap = navidrome_reader._snapshot()
        out["tracks"] = len(snap)
        out["tracks_with_id"] = sum(1 for t in snap if t.get("mbid"))
    except Exception:  # noqa: BLE001
        pass
    return out
