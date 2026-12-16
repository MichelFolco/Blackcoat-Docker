"""Stale rows in the beets library: items whose file no longer exists.

Why this matters. Deleting an album's files by hand (then rescanning Navidrome) leaves its rows in beets' library.db.
Download the album again and beets finds those rows, calls the new copy a duplicate and, with `duplicate_action: skip`,
skips it without writing a single tag or moving a file: the quiet import "fails to match", a NO MATCH review "succeeds"
but changes nothing, and Identify cannot find the files (beets knows only the old, missing paths).

Before beets runs (Auto ID import, NO MATCH review, library re-identify) the rows whose files are gone are removed with
`beet remove -f` (the database is only ever changed by beets itself; no file is touched). Safeguards, because a wrong
guess would drop good rows:
- the music directory must exist (an unplugged drive makes every file look missing);
- when more than half of the library, and more than MAX_UNSURE rows, look missing the run is refused as "drive offline";
- a copy of library.db is made first, and the row count is checked afterwards (the copy is restored when it is wrong).
Everything here is blocking: call it from a thread, while holding the beets lock. Nothing raises.
"""
from __future__ import annotations

import logging
import os
import shutil
import sqlite3
import subprocess
import time
from pathlib import Path
from typing import Dict, List, Optional

from .. import beets_config_store as store
from . import settings
from .config import DATA_DIR

logger = logging.getLogger(__name__)

try:
    from .procflags import NO_CONSOLE_KWARGS
except Exception:  # noqa: BLE001
    NO_CONSOLE_KWARGS = {}

BACKUP_DIR = Path(os.environ.get("GM_BEETS_LIBRARY_BACKUP_DIR") or Path(DATA_DIR) / "beets_library_backups")
KEEP_BACKUPS = 5
CHUNK = 100             # ids per `beet remove` call (Windows limits a command line to ~32k characters)
MAX_UNSURE = 25
SAMPLE = 15


def _decode(raw) -> str:
    return raw.decode("utf-8", errors="surrogateescape") if isinstance(raw, (bytes, bytearray)) else str(raw)


def _absolute(directory: str, stored: str) -> str:
    return stored if os.path.isabs(stored) else os.path.join(directory, stored.replace("/", os.sep))


def _connect(db: str) -> sqlite3.Connection:
    return sqlite3.connect(f"file:{Path(db).resolve().as_posix()}?mode=ro", uri=True)


def library() -> Optional[dict]:
    """{directory, library} of the beets library, or None when Blackcoat has no config naming both."""
    try:
        info = store.library_info(store.resolve_paths(settings.get_beets_settings()))
    except Exception:  # noqa: BLE001 - no config yet: nothing to check
        return None
    return info if info.get("library") and os.path.isfile(info["library"]) else None


def find(directory: str, db: str) -> dict:
    """{total, missing: [{id, path}], refused}: rows whose file is gone. `refused` is a sentence when the result
    cannot be trusted (drive offline) and nothing should be removed."""
    out: Dict = {"total": 0, "missing": [], "refused": ""}
    if not os.path.isdir(directory):
        out["refused"] = f"The music folder {directory} is not reachable (is the drive connected?), so nothing was checked."
        return out
    try:
        conn = _connect(db)
        try:
            rows = conn.execute("SELECT id, path FROM items").fetchall()
        finally:
            conn.close()
    except sqlite3.Error as e:
        out["refused"] = f"The beets library could not be read: {e}"
        return out
    out["total"] = len(rows)
    for item_id, raw in rows:
        if not raw:
            continue
        path = _absolute(directory, _decode(raw))
        if not os.path.exists(path):
            out["missing"].append({"id": item_id, "path": path})
    n = len(out["missing"])
    if n > MAX_UNSURE and n > out["total"] * 0.5:
        out["refused"] = (f"{n} of {out['total']} library files look missing, which suggests a drive that is offline or a moved "
                          "folder. Nothing was removed.")
        out["missing"] = []
    return out


def _backup(db: str) -> str:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    dest = BACKUP_DIR / f"library_{time.strftime('%Y%m%d-%H%M%S')}_prune.db"
    shutil.copy2(db, dest)
    for old in sorted(BACKUP_DIR.glob("library_*.db"), key=lambda p: p.stat().st_mtime, reverse=True)[KEEP_BACKUPS:]:
        try:
            old.unlink()
        except OSError:
            pass
    return str(dest)


def _count(db: str) -> int:
    conn = _connect(db)
    try:
        return conn.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    finally:
        conn.close()


def _remove_command(beet: str, config: str, ids: List[int]) -> List[str]:
    query: List[str] = []
    for i in ids:
        if query:
            query.append(",")           # a lone comma between two queries means OR
        query.append(f"id:{i}")
    return [beet] + (["-c", config] if config else []) + ["remove", "-f"] + query


def preview() -> dict:
    """What a clean-up would remove, without removing anything."""
    lib = library()
    if lib is None:
        return {"available": False, "stale": 0, "total": 0, "sample": [], "note": "No beets config naming `directory` and `library` was found."}
    found = find(lib["directory"], lib["library"])
    return {"available": not found["refused"], "stale": len(found["missing"]), "total": found["total"],
            "sample": [m["path"] for m in found["missing"][:SAMPLE]], "note": found["refused"]}


def prune(config: str = "") -> dict:
    """Removes the stale rows. `config` is the beets config the caller is about to run with ("" for beets' default).
    Returns {stale, removed, note, error}; `note` is a sentence worth showing when something was removed."""
    result = {"stale": 0, "removed": 0, "note": "", "error": ""}
    try:
        lib = library()
        if lib is None:
            return result
        found = find(lib["directory"], lib["library"])
        if found["refused"]:
            result["note"] = found["refused"]
            return result
        missing = found["missing"]
        result["stale"] = len(missing)
        if not missing:
            return result
        db = lib["library"]
        backup = _backup(db)
        beet = settings.get_beets_settings()["beet_command"]
        ids = [m["id"] for m in missing]
        for i in range(0, len(ids), CHUNK):
            proc = subprocess.run(_remove_command(beet, config, ids[i:i + CHUNK]), stdin=subprocess.DEVNULL, capture_output=True,
                                  timeout=300, **NO_CONSOLE_KWARGS)
            if proc.returncode != 0:
                tail = (proc.stdout + proc.stderr).decode("utf-8", "ignore").strip()[-200:]
                result["error"] = f"beets could not remove stale entries: {tail}"
                break
        after = _count(db)
        removed = found["total"] - after
        if after > found["total"] or removed > len(ids):
            shutil.copy2(backup, db)
            result["error"] = (f"The library had {after} items after the clean-up instead of at most {found['total']} and at least "
                               f"{found['total'] - len(ids)}; the copy made before it was put back.")
            return result
        result["removed"] = removed
        if removed:
            result["note"] = (f"Removed {removed} library entr{'y' if removed == 1 else 'ies'} whose files no longer exist, "
                              "so they cannot be mistaken for duplicates.")
    except Exception as e:  # noqa: BLE001 - a clean-up that fails must never stop the import that follows
        logger.exception("stale: clean-up failed")
        result["error"] = str(e)
    return result
