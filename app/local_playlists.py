"""
Local copies of smart playlists whose rules Navidrome cannot keep in full.

Navidrome has no Country or Area field, so a saved smart playlist leaves those rules out. When that happens (or when
Navidrome refuses the rules), the complete criteria are written here, on the machine running the Blackcoat, so the
filter is not lost. One JSON file per playlist in `data/local_playlists/` (override with the
GENRE_MANAGER_LOCAL_PLAYLISTS environment variable).

File name: `<slug>__<key>.json`. `key` is the Navidrome playlist id when there is one, else a random id, so saving the
same playlist again overwrites its copy instead of piling up files.
"""
from __future__ import annotations

import json
import os
import re
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional

from .paths import DATA_DIR
from .criteria import fields as F
from .criteria.model import Criteria

LOCAL_DIR = Path(os.environ.get("GENRE_MANAGER_LOCAL_PLAYLISTS", DATA_DIR / "local_playlists"))

_lock = threading.Lock()
_SLUG_RE = re.compile(r"[^a-z0-9]+")


def _slug(name: str) -> str:
    s = _SLUG_RE.sub("-", (name or "").lower()).strip("-")
    return (s or "playlist")[:40]


def _key_ok(key: str) -> bool:
    return bool(key) and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", key) is not None


def app_only_conditions(criteria: Criteria) -> list:
    """The conditions of `criteria` that only this app can evaluate (Country, Area)."""
    out = []
    for c in criteria.conditions:
        fd = F.get_field(c.field)
        if fd and fd.app_only:
            out.append(c)
    return out


def _find(key: str) -> Optional[Path]:
    if not LOCAL_DIR.is_dir() or not _key_ok(key):
        return None
    for p in LOCAL_DIR.glob(f"*__{key}.json"):
        return p
    return None


def save(criteria: Criteria, name: str, comment: str = "", public: bool = False, navidrome_id: str = "",
         reason: str = "app_only", detail: str = "") -> dict:
    """Write (or overwrite) the local copy. Returns {file, path, dropped, reason} for the API response.
    `reason` is "app_only" (Navidrome kept the other rules) or "rejected" (Navidrome refused the playlist)."""
    key = navidrome_id if _key_ok(navidrome_id) else uuid.uuid4().hex[:12]
    dropped = app_only_conditions(criteria)
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with _lock:
        LOCAL_DIR.mkdir(parents=True, exist_ok=True)
        old = _find(key)
        created = now
        if old is not None:
            try:
                created = json.loads(old.read_text(encoding="utf-8")).get("created", now)
            except (OSError, ValueError):
                pass
        path = LOCAL_DIR / f"{_slug(name)}__{key}.json"
        data = {
            "name": name, "comment": comment, "public": bool(public),
            "navidrome_id": navidrome_id or None,
            "reason": reason, "detail": detail,
            "created": created, "updated": now,
            "not_saved_to_navidrome": [c.model_dump() for c in dropped],
            "criteria": criteria.to_wire(),
        }
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
        if old is not None and old != path:     # the playlist was renamed
            try:
                old.unlink()
            except OSError:
                pass
    return {"file": path.name, "path": str(path.resolve()), "dropped": len(dropped), "reason": reason}


def remove(navidrome_id: str) -> bool:
    """Delete the copy of a playlist that no longer needs one (its rules now fit in Navidrome). True if one existed."""
    with _lock:
        p = _find(navidrome_id)
        if p is None:
            return False
        try:
            p.unlink()
        except OSError:
            return False
        return True


def list_copies() -> List[dict]:
    out: List[dict] = []
    if not LOCAL_DIR.is_dir():
        return out
    for p in sorted(LOCAL_DIR.glob("*__*.json")):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        out.append({"file": p.name, "path": str(p.resolve()), "name": d.get("name", ""), "navidrome_id": d.get("navidrome_id"),
                    "reason": d.get("reason", ""), "updated": d.get("updated", ""),
                    "dropped": len(d.get("not_saved_to_navidrome") or [])})
    return out


_FILE_RE = re.compile(r"[a-z0-9-]+__[A-Za-z0-9_-]{1,64}\.json")


def read(file: str) -> Optional[dict]:
    """The stored copy named `file` (a name from list_copies, never a path), or None."""
    if not _FILE_RE.fullmatch(file or ""):
        return None
    p = LOCAL_DIR / file
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    d["file"] = file
    return d


def delete(file: str) -> bool:
    if not _FILE_RE.fullmatch(file or ""):
        return False
    with _lock:
        try:
            (LOCAL_DIR / file).unlink()
        except OSError:
            return False
    return True
