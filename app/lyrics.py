"""
Lyrics for a track, with time codes.

Where a track's lyrics come from, in this order (the first that has any wins):
  1. a sidecar file next to the audio (`.lrc`, `.elrc`, `.txt`): local, and the one the person can edit by hand
  2. Navidrome's own lyrics (OpenSubsonic getLyricsBySongId; 0.63+ reads sidecar files and embedded tags)
  3. this app's cache (data/lyrics/<track id>.json): an earlier LRCLIB answer, or a remembered miss
  4. LRCLIB (https://lrclib.net, free, no key): artist, title, album and duration are sent; only when `fetch` is true
A synced LRCLIB answer whose duration is within MAX_DURATION_DIFF seconds of the audio file is written to a sidecar `.lrc`
next to it (Navidrome serves it after its next scan). Plain-only or doubtful answers are cached and shown, never written,
until the person saves them. Nothing here contacts LRCLIB unless `fetch` is true.

Lines are {t: seconds or None, text}; t is None for unsynced lyrics. The person's own timing correction (offset_ms, positive =
lyrics later) is kept separately in data/lyrics_offsets.json and applied by the client.
Everything here is blocking: run it in a thread.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import List, Optional

from . import navidrome_client, navidrome_reader
from .config import load_config
from .paths import DATA_DIR, PROJECT_ROOT

log = logging.getLogger(__name__)

LYRICS_DIR = DATA_DIR / "lyrics"
OFFSETS_PATH = DATA_DIR / "lyrics_offsets.json"
LRCLIB_URL = "https://lrclib.net/api"
MAX_DURATION_DIFF = 2.0           # seconds: a longer difference is a different edit of the song
MISS_TTL = 7 * 24 * 3600          # a remembered miss is not asked again for a week unless the person asks
SIDECAR_EXTS = (".lrc", ".elrc", ".txt")
HTTP_TIMEOUT = 12

_lock = threading.Lock()


class LyricsError(Exception):
    def __init__(self, message: str, status: int = 500):
        super().__init__(message)
        self.status = status


def _user_agent() -> str:
    try:
        v = (PROJECT_ROOT / "VERSION").read_text(encoding="utf-8").strip()
    except OSError:
        v = "dev"
    return f"Blackcoat/{v} (self-hosted music manager)"


# ── LRC ──────────────────────────────────────────────────────────────────────────────────────────

_STAMP = re.compile(r"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]")
_META = re.compile(r"^\s*\[([a-zA-Z]{2,8}):(.*)\]\s*$")
_WORD_TAG = re.compile(r"<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>")


def _seconds(m: "re.Match") -> float:
    frac = m.group(3)
    return int(m.group(1)) * 60 + int(m.group(2)) + (int(frac) / (10 ** len(frac)) if frac else 0.0)


def parse(text: str) -> dict:
    """LRC (also enhanced LRC: word tags are dropped, the line keeps its start) or plain text ->
    {synced, lines: [{t, text}], meta}. A [offset:+ms] tag is applied (the LRC convention: + shows lyrics sooner)."""
    meta: dict = {}
    synced_lines: List[dict] = []
    plain_lines: List[str] = []
    for raw in (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = raw.rstrip()
        mm = _META.match(line)
        if mm and not _STAMP.match(line):
            meta[mm.group(1).lower()] = mm.group(2).strip()
            continue
        stamps = list(_STAMP.finditer(line))
        if stamps and line.lstrip().startswith("["):
            # leading run of [mm:ss.xx] tags, then the text
            end = 0
            lead = []
            for s in stamps:
                if line[end:s.start()].strip():
                    break
                lead.append(s)
                end = s.end()
            body = _WORD_TAG.sub("", line[end:]).strip()
            for s in lead:
                synced_lines.append({"t": _seconds(s), "text": body})
        else:
            plain_lines.append(_WORD_TAG.sub("", line).strip())
    if synced_lines:
        try:
            off = float(str(meta.get("offset", "0")).replace("+", "")) / 1000.0
        except ValueError:
            off = 0.0
        if off:
            for ln in synced_lines:
                ln["t"] = max(0.0, ln["t"] - off)
        synced_lines.sort(key=lambda x: x["t"])
        return {"synced": True, "lines": synced_lines, "meta": meta}
    while plain_lines and not plain_lines[0]:
        plain_lines.pop(0)
    while plain_lines and not plain_lines[-1]:
        plain_lines.pop()
    return {"synced": False, "lines": [{"t": None, "text": t} for t in plain_lines], "meta": meta}


def _stamp(t: float) -> str:
    cs = int(round(t * 100))
    return f"[{cs // 6000:02d}:{(cs // 100) % 60:02d}.{cs % 100:02d}]"


def to_lrc(lines: List[dict], meta: Optional[dict] = None) -> str:
    head = [f"[{k}:{v}]" for k, v in (meta or {}).items() if v]
    body = [f"{_stamp(l['t'])}{l['text']}" for l in lines if l.get("t") is not None]
    return "\n".join(head + body) + "\n"


# ── files ────────────────────────────────────────────────────────────────────────────────────────

def audio_path(config: dict, track: dict) -> str:
    if not track.get("path"):
        return ""
    return navidrome_reader._resolve_path((config.get("music_root") or "").strip(), track["path"])


def _read_text(path: str) -> str:
    with open(path, "rb") as f:
        data = f.read(2_000_000)
    for enc in ("utf-8-sig", "utf-16", "cp1252"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def sidecar_files(path: str) -> List[str]:
    base = os.path.splitext(path)[0]
    return [base + e for e in SIDECAR_EXTS if os.path.isfile(base + e)]


def from_sidecar(path: str) -> Optional[dict]:
    if not path:
        return None
    for f in sidecar_files(path):
        try:
            p = parse(_read_text(f))
        except OSError:
            continue
        if p["lines"]:
            return {"source": "sidecar", "synced": p["synced"], "lines": p["lines"], "file": os.path.basename(f)}
    return None


def write_sidecar(path: str, text_or_lrc: str, synced: bool, overwrite: bool = False) -> str:
    """Writes `<audio base>.lrc` (synced) or `.txt` (plain) beside the audio file; returns the file name."""
    if not path or not os.path.isdir(os.path.dirname(path)):
        raise LyricsError("The audio file is not reachable, so the lyrics cannot be saved next to it.", 409)
    dest = os.path.splitext(path)[0] + (".lrc" if synced else ".txt")
    if os.path.exists(dest) and not overwrite:
        return os.path.basename(dest)
    tmp = dest + ".part"
    try:
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(text_or_lrc)
        os.replace(tmp, dest)
    except OSError as e:
        raise LyricsError(f"Could not write {os.path.basename(dest)}: {e}", 500)
    return os.path.basename(dest)


# ── cache and offsets ────────────────────────────────────────────────────────────────────────────

def _cache_path(track_id: str) -> str:
    return str(LYRICS_DIR / (re.sub(r"[^A-Za-z0-9_-]", "_", track_id)[:80] + ".json"))


def cache_get(track_id: str) -> Optional[dict]:
    try:
        with open(_cache_path(track_id), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def cache_put(track_id: str, data: dict) -> None:
    with _lock:
        LYRICS_DIR.mkdir(parents=True, exist_ok=True)
        tmp = _cache_path(track_id) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        os.replace(tmp, _cache_path(track_id))


def cache_delete(track_id: str) -> None:
    try:
        os.remove(_cache_path(track_id))
    except OSError:
        pass


def _offsets() -> dict:
    try:
        with open(OFFSETS_PATH, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def get_offset(track_id: str) -> int:
    v = _offsets().get(track_id, 0)
    return int(v) if isinstance(v, (int, float)) else 0


def set_offset(track_id: str, offset_ms: int) -> int:
    offset_ms = max(-60000, min(60000, int(offset_ms)))
    with _lock:
        d = _offsets()
        if offset_ms:
            d[track_id] = offset_ms
        else:
            d.pop(track_id, None)
        OFFSETS_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = str(OFFSETS_PATH) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f)
        os.replace(tmp, OFFSETS_PATH)
    return offset_ms


# ── Navidrome ────────────────────────────────────────────────────────────────────────────────────

def from_navidrome(config: dict, track_id: str) -> Optional[dict]:
    """OpenSubsonic getLyricsBySongId: the synced set when there is one, else the first plain set."""
    try:
        payload = navidrome_client._call(config.get("navidrome_url", ""), "getLyricsBySongId",
                                         config.get("navidrome_username", ""), config.get("navidrome_password", ""), {"id": track_id})
    except navidrome_client.NavidromeError:
        return None
    sets = ((payload.get("lyricsList") or {}).get("structuredLyrics")) or []
    sets = sorted((s for s in sets if s.get("line")), key=lambda s: not s.get("synced"))
    if not sets:
        return None
    s = sets[0]
    off = (s.get("offset") or 0) / 1000.0 if s.get("synced") else 0.0
    if s.get("synced"):
        lines = [{"t": max(0.0, (ln.get("start") or 0) / 1000.0 + off), "text": (ln.get("value") or "").strip()} for ln in s["line"]]
    else:
        lines = [{"t": None, "text": (ln.get("value") or "").strip()} for ln in s["line"]]
    return {"source": "navidrome", "synced": bool(s.get("synced")), "lines": lines, "file": None}


# ── LRCLIB ───────────────────────────────────────────────────────────────────────────────────────

def _http_json(url: str):
    """(status, parsed JSON or None). Network problems raise LyricsError."""
    req = urllib.request.Request(url, headers={"User-Agent": _user_agent(), "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return 404, None
        raise LyricsError(f"LRCLIB answered HTTP {e.code}.", 502)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise LyricsError(f"Could not reach LRCLIB: {getattr(e, 'reason', e)}", 502)


def audio_duration(path: str) -> Optional[float]:
    if not path or not os.path.isfile(path):
        return None
    try:
        import mutagen
        f = mutagen.File(path)
        return float(f.info.length) if f is not None and f.info and f.info.length else None
    except Exception:  # noqa: BLE001 - unreadable file: ask without a duration
        return None


def lrclib_lookup(artist: str, title: str, album: str, duration: Optional[float]) -> Optional[dict]:
    """The best LRCLIB record for this track: {id, synced, plain, instrumental, duration, diff}, or None.
    Exact lookup first (needs the duration), then a search; a record counts only when its duration is within
    MAX_DURATION_DIFF of ours (when ours is known)."""
    def ok(rec) -> bool:
        return duration is None or rec.get("duration") is None or abs(float(rec["duration"]) - duration) <= MAX_DURATION_DIFF

    def shape(rec):
        d = rec.get("duration")
        return {"id": rec.get("id"), "synced": rec.get("syncedLyrics") or None, "plain": rec.get("plainLyrics") or None,
                "instrumental": bool(rec.get("instrumental")), "duration": d,
                "diff": (abs(float(d) - duration) if d is not None and duration is not None else None)}

    if duration is not None and artist and title:
        q = urllib.parse.urlencode({"track_name": title, "artist_name": artist, "album_name": album or "", "duration": int(round(duration))})
        status, rec = _http_json(f"{LRCLIB_URL}/get?{q}")
        if status == 200 and isinstance(rec, dict) and ok(rec):
            return shape(rec)
    if not title:
        return None
    q = urllib.parse.urlencode({"track_name": title, "artist_name": artist or ""})
    status, recs = _http_json(f"{LRCLIB_URL}/search?{q}")
    if status != 200 or not isinstance(recs, list):
        return None
    good = [r for r in recs if isinstance(r, dict) and ok(r) and (r.get("syncedLyrics") or r.get("plainLyrics") or r.get("instrumental"))]
    if not good:
        return None

    def rank(r):
        d = r.get("duration")
        diff = abs(float(d) - duration) if d is not None and duration is not None else 99.0
        return (0 if r.get("syncedLyrics") else 1, diff)
    return shape(sorted(good, key=rank)[0])


# ── the lookup ───────────────────────────────────────────────────────────────────────────────────

def _result(track_id: str, found: bool = False, **kw) -> dict:
    base = {"track_id": track_id, "found": found, "source": "none", "synced": False, "instrumental": False, "lines": [],
            "saved": False, "can_save": False, "file": None, "match": None, "fetched": False, "reason": None,
            "offset_ms": get_offset(track_id)}
    base.update(kw)
    return base


def lookup(config: dict, track_id: str, fetch: bool = True, refresh: bool = False) -> dict:
    track = navidrome_reader.get_track_by_id(config, track_id)
    if track is None:
        raise LyricsError("Unknown track.", 404)
    path = audio_path(config, track)

    if not refresh:
        hit = from_sidecar(path)
        if hit:
            return _result(track_id, True, source="sidecar", synced=hit["synced"], lines=hit["lines"], saved=True, file=hit["file"])
        hit = from_navidrome(config, track_id)
        if hit:
            return _result(track_id, True, source="navidrome", synced=hit["synced"], lines=hit["lines"], saved=True)
        c = cache_get(track_id)
        if c:
            if c.get("miss"):
                if time.time() - c.get("fetched", 0) < MISS_TTL:
                    return _result(track_id, False, reason="no_match" if fetch else "not_fetched")
            elif c.get("instrumental"):
                return _result(track_id, True, source="cache", instrumental=True, saved=False)
            elif c.get("lines"):
                return _result(track_id, True, source="cache", synced=c["synced"], lines=c["lines"], saved=bool(c.get("saved")),
                               can_save=not c.get("saved"), match=c.get("match"))
    if not fetch:
        return _result(track_id, False, reason="not_fetched")

    artist = track.get("artist") or track.get("album_artist") or ""
    rec = lrclib_lookup(track.get("album_artist") or artist, track.get("track") or "", track.get("album") or "", audio_duration(path))
    if rec is None and track.get("album_artist") and track.get("artist") and track["artist"] != track["album_artist"]:
        rec = lrclib_lookup(track["artist"], track.get("track") or "", track.get("album") or "", audio_duration(path))
    now = time.time()
    if rec is None:
        cache_put(track_id, {"miss": True, "fetched": now})
        return _result(track_id, False, fetched=True, reason="no_match")
    match = {"id": rec["id"], "duration_diff": rec["diff"]}
    if rec["instrumental"] and not (rec["synced"] or rec["plain"]):
        cache_put(track_id, {"instrumental": True, "fetched": now, "match": match})
        return _result(track_id, True, source="lrclib", instrumental=True, fetched=True, match=match)
    if rec["synced"]:
        p = parse(rec["synced"])
        if p["synced"]:
            saved = False
            try:
                meta = {"ti": track.get("track", ""), "ar": artist, "al": track.get("album", ""), "by": "lrclib.net"}
                write_sidecar(path, to_lrc(p["lines"], meta), True)
                saved = True
            except LyricsError as e:
                log.warning("lyrics: not saved for %s: %s", track_id, e)
            cache_put(track_id, {"synced": True, "lines": p["lines"], "fetched": now, "match": match, "saved": saved})
            return _result(track_id, True, source="lrclib", synced=True, lines=p["lines"], saved=saved, can_save=not saved,
                           file=(os.path.splitext(os.path.basename(path))[0] + ".lrc") if saved else None, match=match, fetched=True)
    if rec["plain"]:
        p = parse(rec["plain"])
        cache_put(track_id, {"synced": False, "lines": p["lines"], "fetched": now, "match": match, "saved": False})
        return _result(track_id, True, source="lrclib", synced=False, lines=p["lines"], can_save=True, match=match, fetched=True)
    cache_put(track_id, {"miss": True, "fetched": now})
    return _result(track_id, False, fetched=True, reason="no_match")


def save_text(config: dict, track_id: str, text: str) -> dict:
    """The person's own lyrics (pasted or synced by hand) become the sidecar file."""
    track = navidrome_reader.get_track_by_id(config, track_id)
    if track is None:
        raise LyricsError("Unknown track.", 404)
    p = parse(text)
    if not p["lines"]:
        raise LyricsError("There are no lyrics in that text.", 422)
    path = audio_path(config, track)
    meta = {"ti": track.get("track", ""), "ar": track.get("album_artist") or track.get("artist", ""), "al": track.get("album", "")}
    name = write_sidecar(path, to_lrc(p["lines"], meta) if p["synced"] else "\n".join(l["text"] for l in p["lines"]) + "\n", p["synced"], overwrite=True)
    cache_delete(track_id)
    if p["synced"]:                       # a plain .txt left beside the new synced .lrc is now redundant
        for f in sidecar_files(path):
            if f.lower().endswith(".txt"):
                try:
                    os.remove(f)
                except OSError:
                    pass
    return lookup(config, track_id, fetch=False)


def save_cached(config: dict, track_id: str) -> dict:
    """Save a cached (plain or unsaved) LRCLIB answer as the sidecar file."""
    track = navidrome_reader.get_track_by_id(config, track_id)
    c = cache_get(track_id)
    if track is None or not c or not c.get("lines"):
        raise LyricsError("There is nothing to save for this track.", 404)
    path = audio_path(config, track)
    meta = {"ti": track.get("track", ""), "ar": track.get("album_artist") or track.get("artist", ""), "al": track.get("album", ""), "by": "lrclib.net"}
    write_sidecar(path, to_lrc(c["lines"], meta) if c.get("synced") else "\n".join(l["text"] for l in c["lines"]) + "\n", bool(c.get("synced")), overwrite=True)
    c["saved"] = True
    cache_put(track_id, c)
    return lookup(config, track_id, fetch=False)


def remove(config: dict, track_id: str) -> dict:
    track = navidrome_reader.get_track_by_id(config, track_id)
    if track is None:
        raise LyricsError("Unknown track.", 404)
    removed = []
    for f in sidecar_files(audio_path(config, track)):
        try:
            os.remove(f)
            removed.append(os.path.basename(f))
        except OSError as e:
            raise LyricsError(f"Could not delete {os.path.basename(f)}: {e}", 500)
    cache_put(track_id, {"miss": True, "fetched": time.time()})     # do not fetch it again at once
    return {"removed": removed}


# ── library coverage and bulk fetch ──────────────────────────────────────────────────────────────

_cov_cache: dict = {"at": 0.0, "data": None}


def _has_stamps(path: str) -> bool:
    try:
        with open(path, "rb") as f:
            return bool(_STAMP.search(f.read(4096).decode("utf-8", errors="ignore")))
    except OSError:
        return False


def coverage(config: dict, force: bool = False) -> dict:
    if not force and _cov_cache["data"] is not None and time.time() - _cov_cache["at"] < 60:
        return _cov_cache["data"]
    tracks = navidrome_reader.get_all_tracks(config)
    synced = plain = missing = unreachable = misses = 0
    for t in tracks:
        p = audio_path(config, t)
        if not p or not os.path.isdir(os.path.dirname(p)):
            unreachable += 1
            continue
        files = sidecar_files(p)
        if any(f.lower().endswith((".lrc", ".elrc")) and _has_stamps(f) for f in files):
            synced += 1
        elif files:
            plain += 1
        else:
            missing += 1
            c = cache_get(t["id"])
            if c and c.get("miss") and time.time() - c.get("fetched", 0) < MISS_TTL:
                misses += 1
    data = {"total": len(tracks), "synced": synced, "plain": plain, "missing": missing, "known_misses": misses, "unreachable": unreachable,
            "note": "Counts sidecar files only; lyrics embedded in tags or kept by Navidrome are not counted."}
    _cov_cache.update(at=time.time(), data=data)
    return data


class BulkFetch:
    """One background run at a time: asks LRCLIB for every track without a sidecar file and without a recent miss,
    one request per second, and stops when asked, when finished, or after 5 network failures in a row."""

    def __init__(self):
        self.state = self._idle()
        self._task: Optional[asyncio.Task] = None
        self._stop = False

    @staticmethod
    def _idle() -> dict:
        return {"running": False, "total": 0, "done": 0, "saved": 0, "plain": 0, "already": 0, "missed": 0, "errors": 0, "current": "", "error": "", "finished": False}

    def status(self) -> dict:
        return dict(self.state)

    def start(self, limit: Optional[int] = None, pause: float = 1.0) -> dict:
        if self._task and not self._task.done():
            raise LyricsError("A fetch is already running.", 409)
        config = load_config()
        todo = []
        for t in navidrome_reader.get_all_tracks(config):
            p = audio_path(config, t)
            if not p or not os.path.isdir(os.path.dirname(p)) or sidecar_files(p):
                continue
            c = cache_get(t["id"])
            if c and (c.get("lines") or c.get("instrumental") or (c.get("miss") and time.time() - c.get("fetched", 0) < MISS_TTL)):
                continue
            todo.append(t)
        if limit:
            todo = todo[:limit]
        self._stop = False
        self.state = {**self._idle(), "running": True, "total": len(todo)}
        self._task = asyncio.get_running_loop().create_task(self._run(config, todo, pause))
        return self.status()

    def stop(self) -> dict:
        self._stop = True
        return self.status()

    async def _run(self, config: dict, todo: List[dict], pause: float) -> None:
        failures = 0
        try:
            for t in todo:
                if self._stop:
                    break
                self.state["current"] = f"{t.get('artist', '')} \u2013 {t.get('track', '')}"
                try:
                    r = await asyncio.to_thread(lookup, config, t["id"], True, False)
                    failures = 0
                    if r["source"] in ("sidecar", "navidrome"):
                        self.state["already"] += 1                  # Navidrome already serves lyrics for it: nothing is fetched
                    elif r["found"] and r["synced"]:
                        self.state["saved" if r["saved"] else "plain"] += 1
                    elif r["found"]:
                        self.state["plain"] += 1
                    else:
                        self.state["missed"] += 1
                except LyricsError as e:
                    self.state["errors"] += 1
                    failures += 1
                    if failures >= 5:
                        self.state["error"] = str(e)
                        break
                self.state["done"] += 1
                await asyncio.sleep(pause)
        finally:
            self.state.update(running=False, finished=True, current="")
            _cov_cache["data"] = None


bulk = BulkFetch()
