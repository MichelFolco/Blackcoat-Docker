"""Per-track loudness (EBU R128, integrated LUFS and true peak), measured once with ffmpeg and remembered.

The player uses it to play every track at a fixed gain that brings it to the same loudness, from its first second. (The earlier
approach, a live level meter in the browser, could only react after the music had started, so each new track began at the
previous track's volume.) A file is measured once: the result is kept in data/loudness.db with the file's size and modification
time, so a changed or replaced file is measured again.

ffmpeg is the one dependency (the Downloads tab needs it too). Without it `available()` is False and the player falls back to its
live meter.
"""
from __future__ import annotations

import os
import queue
import re
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
from typing import Callable, Optional

from .downloads.procflags import NO_CONSOLE_KWARGS
from .paths import DATA_DIR

DB_PATH = DATA_DIR / "loudness.db"
ANALYZE_TIMEOUT_S = 180
_MAX_PARALLEL = 2                       # ffmpeg runs at once; the music keeps playing, so stay gentle

_db_lock = threading.Lock()
_slots = threading.Semaphore(_MAX_PARALLEL)
_inflight: dict[str, threading.Event] = {}
_inflight_lock = threading.Lock()


class LoudnessError(Exception):
    """A measurement that did not work. permanent: the file itself cannot be measured (silent, no audio), so it is remembered
    and not tried again until it changes. Anything else (ffmpeg missing or failing, timeout) is retried on the next pass."""

    def __init__(self, message: str, permanent: bool = False):
        super().__init__(message)
        self.permanent = permanent


def _tail(stderr: str) -> str:
    """The last meaningful line of ffmpeg's output, for the reason shown in Settings."""
    lines = [l.strip() for l in (stderr or "").splitlines() if l.strip() and not l.lstrip().startswith("[Parsed_ebur128")]
    for l in reversed(lines):
        if re.search(r"error|invalid|no such|unrecognized|not found|unable|cannot|denied|does not contain", l, re.I):
            return l[:160]
    return lines[-1][:160] if lines else "no output"


def ffmpeg_path() -> Optional[str]:
    return shutil.which("ffmpeg")


def available() -> bool:
    return ffmpeg_path() is not None


# ---- parsing ffmpeg's ebur128 summary -------------------------------------------------------------------------------
_I = re.compile(r"^\s*I:\s+(-?(?:\d+(?:\.\d+)?|inf))\s+LUFS", re.M)
_PEAK = re.compile(r"True peak:\s*\n\s*Peak:\s+(-?(?:\d+(?:\.\d+)?|inf))\s+dBFS", re.M)


_DURATION = re.compile(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)")


def parse_duration(stderr: str) -> Optional[float]:
    """The file's length in seconds from ffmpeg's header line (\"Duration: 00:03:41.00\"), or None."""
    m = _DURATION.search(stderr)
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)) if m else None


def parse_ebur128(stderr: str) -> Optional[dict]:
    """{lufs, peak} from the Summary block at the end of ffmpeg's output, or None (no audio, silence, no summary)."""
    cut = stderr.rfind("Summary:")
    if cut < 0:
        return None
    tail = stderr[cut:]
    mi, mp = _I.search(tail), _PEAK.search(tail)
    if not mi or "inf" in mi.group(1):
        return None
    lufs = float(mi.group(1))
    if lufs <= -69.9:                   # the measurement floor: silence
        return None
    peak = None
    if mp and "inf" not in mp.group(1):
        peak = float(mp.group(1))
    return {"lufs": lufs, "peak": peak}


def _low_priority(cmd: list) -> tuple[list, dict]:
    """The command and spawn flags for a background measurement: below normal priority, so the music, the browser and a game do
    not notice it (Windows: a priority class; elsewhere: nice when it exists)."""
    kwargs = dict(NO_CONSOLE_KWARGS)
    if sys.platform == "win32":
        kwargs["creationflags"] = kwargs.get("creationflags", 0) | 0x00004000          # BELOW_NORMAL_PRIORITY_CLASS
    elif shutil.which("nice"):
        cmd = ["nice", "-n", "10"] + cmd
    return cmd, kwargs


def measure(path: str, low_priority: bool = False) -> dict:
    """Runs ffmpeg over the whole file. Raises LoudnessError (ffmpeg missing, unreadable file, silent file)."""
    ff = ffmpeg_path()
    if not ff:
        raise LoudnessError("ffmpeg is not installed.")
    # Explicit input and output labels: the graph is valid on every ffmpeg version (an unlabeled graph combined with -map is not).
    cmd = [ff, "-hide_banner", "-nostats", "-nostdin", "-vn", "-sn", "-dn", "-i", path,
           "-filter_complex", "[0:a:0]ebur128=peak=true[out]", "-map", "[out]", "-f", "null", "-"]
    kwargs = dict(NO_CONSOLE_KWARGS)
    if low_priority:
        cmd, kwargs = _low_priority(cmd)
    with _slots:
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, errors="replace", timeout=ANALYZE_TIMEOUT_S, **kwargs)
        except subprocess.TimeoutExpired as e:
            raise LoudnessError("ffmpeg took too long on this file.") from e
        except OSError as e:
            raise LoudnessError(f"ffmpeg could not start ({e}).") from e
    res = parse_ebur128(r.stderr or "")
    if res is None:
        if r.returncode == 0 and "Summary:" in (r.stderr or ""):
            raise LoudnessError("Silent audio.", permanent=True)
        raise LoudnessError(f"ffmpeg could not measure this file: {_tail(r.stderr)}")
    res["duration"] = parse_duration(r.stderr or "")
    return res


# ---- the cache -------------------------------------------------------------------------------------------------------
MEASURE_REV = "2"                       # raised when the measuring changes, so failures remembered by an older version are retried
_rev_checked = False


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(str(DB_PATH), timeout=10)
    con.execute("CREATE TABLE IF NOT EXISTS loudness (path TEXT PRIMARY KEY, mtime_ns INTEGER, size INTEGER, lufs REAL, peak REAL, at REAL)")
    con.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
    if "duration" not in {r[1] for r in con.execute("PRAGMA table_info(loudness)")}:        # databases made before album mode
        con.execute("ALTER TABLE loudness ADD COLUMN duration REAL")
    global _rev_checked
    if not _rev_checked:
        row = con.execute("SELECT value FROM meta WHERE key = 'rev'").fetchone()
        if not row or row[0] != MEASURE_REV:
            con.execute("DELETE FROM loudness WHERE lufs IS NULL")
            con.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('rev', ?)", (MEASURE_REV,))
            con.commit()
        _rev_checked = True
    return con


def _stat(path: str) -> Optional[tuple[int, int]]:
    try:
        st = os.stat(path)
        return st.st_mtime_ns, st.st_size
    except OSError:
        return None


def cached(path: str) -> Optional[dict]:
    """The remembered measurement of this file, if the file has not changed since."""
    sig = _stat(path)
    if sig is None:
        return None
    with _db_lock:
        con = _connect()
        try:
            row = con.execute("SELECT mtime_ns, size, lufs, peak, duration FROM loudness WHERE path = ?", (path,)).fetchone()
        finally:
            con.close()
    if row and (row[0], row[1]) == sig and row[2] is not None:
        return {"lufs": row[2], "peak": row[3], "duration": row[4]}
    return None


def failed(path: str) -> bool:
    """True when this exact file (same size and time) was tried and could not be measured (silent, broken): not tried again until it changes."""
    sig = _stat(path)
    if sig is None:
        return False
    with _db_lock:
        con = _connect()
        try:
            row = con.execute("SELECT mtime_ns, size, lufs FROM loudness WHERE path = ?", (path,)).fetchone()
        finally:
            con.close()
    return bool(row and (row[0], row[1]) == sig and row[2] is None)


def _store_failure(path: str, sig: tuple[int, int]) -> None:
    with _db_lock:
        con = _connect()
        try:
            con.execute("INSERT OR REPLACE INTO loudness (path, mtime_ns, size, lufs, peak, at) VALUES (?,?,?,NULL,NULL,?)",
                        (path, sig[0], sig[1], time.time()))
            con.commit()
        finally:
            con.close()


def measured_paths() -> set[str]:
    with _db_lock:
        con = _connect()
        try:
            return {r[0] for r in con.execute("SELECT path FROM loudness WHERE lufs IS NOT NULL")}
        finally:
            con.close()


def get_flag(key: str, default: str = "") -> str:
    with _db_lock:
        con = _connect()
        try:
            row = con.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        finally:
            con.close()
    return row[0] if row else default


def set_flag(key: str, value: str) -> None:
    with _db_lock:
        con = _connect()
        try:
            con.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (key, value))
            con.commit()
        finally:
            con.close()


def _store(path: str, sig: tuple[int, int], res: dict) -> None:
    with _db_lock:
        con = _connect()
        try:
            con.execute("INSERT OR REPLACE INTO loudness (path, mtime_ns, size, lufs, peak, at, duration) VALUES (?,?,?,?,?,?,?)",
                        (path, sig[0], sig[1], res["lufs"], res.get("peak"), time.time(), res.get("duration")))
            con.commit()
        finally:
            con.close()


def get(path: str, measure_fn: Callable[[str], dict] = None) -> dict:
    """Cached loudness, measured now when not known. Two callers asking for the same file share one measurement."""
    hit = cached(path)
    if hit:
        return dict(hit, cached=True)
    sig = _stat(path)
    if sig is None:
        raise LoudnessError("File not found.")
    if failed(path):
        raise LoudnessError("Silent audio.", permanent=True)
    with _inflight_lock:
        ev = _inflight.get(path)
        mine = ev is None
        if mine:
            ev = _inflight[path] = threading.Event()
    if not mine:
        ev.wait(ANALYZE_TIMEOUT_S + 5)
        hit = cached(path)
        if hit:
            return dict(hit, cached=True)
        raise LoudnessError("The measurement did not finish.")
    try:
        res = (measure_fn or measure)(path)
        _store(path, sig, res)
        return dict(res, cached=False)
    except LoudnessError as e:
        if e.permanent:                                 # a silent file is remembered; a failing ffmpeg is not the file's fault
            _store_failure(path, sig)
        raise
    finally:
        with _inflight_lock:
            _inflight.pop(path, None)
        ev.set()


# ---- look-ahead: the player asks for the next tracks so they are ready when they start ------------------------------
_warm_q: "queue.Queue[str]" = queue.Queue(maxsize=200)
_warm_thread: Optional[threading.Thread] = None
_warm_lock = threading.Lock()


def _warm_loop():
    while True:
        path = _warm_q.get()
        try:
            if not cached(path):
                get(path)
        except Exception:  # noqa: BLE001 - a file that cannot be measured is simply skipped
            pass


def warm(paths: list[str]) -> int:
    """Queues files for measurement in the background (one at a time, in order). Returns how many were queued."""
    global _warm_thread
    if not available():
        return 0
    n = 0
    for p in paths:
        if not p or cached(p):
            continue
        try:
            _warm_q.put_nowait(p)
            n += 1
        except queue.Full:
            break
    with _warm_lock:
        if n and (_warm_thread is None or not _warm_thread.is_alive()):
            _warm_thread = threading.Thread(target=_warm_loop, name="loudness-warm", daemon=True)
            _warm_thread.start()
    return n


# ---- measuring the whole library in the background ------------------------------------------------------------------
# One file at a time, below normal priority, with a short pause between files; stoppable at any moment (the file being measured
# finishes first). Already measured files and files known to be unmeasurable are skipped, so a second run only does what is new.
_scan = {"running": False, "total": 0, "done": 0, "failed": 0, "current": "", "reason": "", "stop": threading.Event(), "thread": None}
_scan_lock = threading.Lock()
PAUSE_BETWEEN_FILES_S = 0.4


def library_paths() -> list[str]:
    """Every track file of the library, as paths on disk."""
    from . import navidrome_reader
    from .config import load_config
    cfg = load_config()
    root = cfg.get("music_root", "")
    out = []
    for t in navidrome_reader.get_all_tracks(cfg):
        try:
            out.append(navidrome_reader._resolve_path(root, t["path"]))
        except Exception:  # noqa: BLE001
            continue
    return out


def scan_status() -> dict:
    with _scan_lock:
        return {"running": _scan["running"], "total": _scan["total"], "done": _scan["done"], "failed": _scan["failed"], "current": _scan["current"], "reason": _scan["reason"]}


def scan_start(list_paths: Callable[[], list[str]] = None, measure_fn: Callable[[str], dict] = None, pause: float = None, delay: float = 0.0) -> bool:
    """Starts the background pass. False when one is already running or ffmpeg is missing."""
    if not available() and measure_fn is None:
        return False
    with _scan_lock:
        if _scan["running"]:
            return False
        _scan.update(running=True, total=0, done=0, failed=0, current="", reason="")
        _scan["stop"] = threading.Event()
        stop = _scan["stop"]
        t = threading.Thread(target=_scan_run, args=(stop, list_paths or library_paths, measure_fn, PAUSE_BETWEEN_FILES_S if pause is None else pause, delay),
                             name="loudness-scan", daemon=True)
        _scan["thread"] = t
    t.start()
    return True


def scan_stop() -> None:
    with _scan_lock:
        _scan["stop"].set()


def _scan_run(stop, list_paths, measure_fn, pause, delay):
    try:
        if delay and stop.wait(delay):
            return
        try:
            paths = list_paths()
        except Exception:  # noqa: BLE001 - the library is not loaded (yet)
            return
        have = measured_paths()
        todo = [p for p in paths if p not in have and not failed(p)]
        with _scan_lock:
            _scan["total"] = len(todo)
        for p in todo:
            if stop.is_set():
                break
            with _scan_lock:
                _scan["current"] = os.path.basename(p)
            try:
                get(p, measure_fn or (lambda q: measure(q, low_priority=True)))
            except Exception as e:  # noqa: BLE001 - LoudnessError or anything unexpected: counted, the last reason is shown
                with _scan_lock:
                    _scan["failed"] += 1
                    _scan["reason"] = str(e) or e.__class__.__name__
            with _scan_lock:
                _scan["done"] += 1
            if pause and stop.wait(pause):
                break
    finally:
        with _scan_lock:
            _scan["running"] = False
            _scan["current"] = ""


def auto_scan_enabled() -> bool:
    return get_flag("auto_scan", "0") == "1"


def set_auto_scan(on: bool) -> None:
    set_flag("auto_scan", "1" if on else "0")


def autostart() -> None:
    """At app start: when the background pass is switched on, begin it after a delay (the library cache loads first, the music comes first)."""
    try:
        if auto_scan_enabled() and available():
            scan_start(delay=90.0)
    except Exception:  # noqa: BLE001 - housekeeping
        pass


# ---- album loudness ---------------------------------------------------------------------------------------------------
UNKNOWN_DURATION_S = 240.0          # weight of a track whose length was not recorded (measured before 0.73.0)


def album_loudness(entries: list[dict]) -> Optional[dict]:
    """The loudness of a whole album from its tracks' measurements: the energy mean weighted by length (what measuring the
    album as one long file gives, near enough), and the highest peak. entries: dicts with lufs, peak, duration."""
    import math
    rows = [e for e in entries if e and e.get("lufs") is not None]
    if not rows:
        return None
    total = sum(float(e.get("duration") or UNKNOWN_DURATION_S) for e in rows)
    energy = sum(float(e.get("duration") or UNKNOWN_DURATION_S) * 10 ** (e["lufs"] / 10) for e in rows) / total
    peaks = [e["peak"] for e in rows if e.get("peak") is not None]
    return {"lufs": 10 * math.log10(energy), "peak": max(peaks) if peaks else None}


def album_summary(paths: list[str]) -> dict:
    """{lufs, peak, complete, measured, total}: the album's loudness when every one of its files is measured (lufs is None
    otherwise), and the files still to measure are queued in the background so the next play has it."""
    entries, missing = [], []
    for p in paths:
        hit = cached(p)
        if hit:
            entries.append(hit)
        elif not failed(p):
            missing.append(p)
    total = len(paths)
    if missing:
        warm(missing)
        return {"lufs": None, "peak": None, "complete": False, "measured": len(entries), "total": total}
    res = album_loudness(entries)
    return {"lufs": res["lufs"] if res else None, "peak": res["peak"] if res else None, "complete": True, "measured": len(entries), "total": total}
