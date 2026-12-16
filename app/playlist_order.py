"""The order of the playlist cards in the Playlists tab: a list of playlist ids in `data/playlist_order.json`.
Playlists missing from the list (new ones) are placed after the listed ones by the client; ids of deleted playlists are harmless."""
from __future__ import annotations

import json
import os
import threading
from typing import List

from .paths import DATA_DIR

PATH = DATA_DIR / "playlist_order.json"
MAX_IDS = 5000
_lock = threading.Lock()


def get() -> List[str]:
    try:
        d = json.loads(PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    ids = d.get("ids") if isinstance(d, dict) else None
    return [i for i in ids if isinstance(i, str)] if isinstance(ids, list) else []


def put(ids: List[str]) -> List[str]:
    clean: List[str] = []
    seen: set = set()
    for i in ids:
        if isinstance(i, str) and i and i not in seen and len(i) <= 200:
            seen.add(i)
            clean.append(i)
        if len(clean) >= MAX_IDS:
            break
    with _lock:
        PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps({"ids": clean}), encoding="utf-8")
        os.replace(tmp, PATH)
    return clean


def reset() -> None:
    with _lock:
        try:
            PATH.unlink()
        except OSError:
            pass
