"""What For you saves.

data/foryou_layout.json   the user's shelves in order (type, on/off, title, parameters) and the page settings.
                          Server side, so every device shows the same page.
data/foryou_state.json    today's picks per shelf (so a reload never reshuffles), a per-shelf refresh counter, and what each
                          shelf showed lately (so a small library does not repeat itself). Safe to delete.
"""
from __future__ import annotations

import copy
import json
import logging
import os
import threading
import uuid
from datetime import date, timedelta
from typing import List, Tuple

from ..paths import DATA_DIR
from .model import Param
from .shelves import BY_ID

logger = logging.getLogger(__name__)

LAYOUT_PATH = DATA_DIR / "foryou_layout.json"
STATE_PATH = DATA_DIR / "foryou_state.json"
MAX_SHELVES = 40
SUBTITLE_MAX = 160
SEEN_DAYS = 45

SETTINGS_PARAMS = (
    Param("favorites", "What counts as a favorite", "choice", "starred_rated_top", (
        ("starred_rated_top", "Starred, rated 4+, or most played"), ("starred_rated", "Starred or rated 4+"), ("starred", "Starred only"))),
    Param("hide_empty", "Hide shelves with nothing to show", "bool", True),
)

# Shelves a new user starts with. The rest of the types wait in the store. Default instances use the type id as their id.
DEFAULT_TYPES = ("continue_listening", "dj_stations", "instant_mixes", "dormant_favorites", "loved_albums", "never_played", "never_played_tracks",
                 "your_sound", "sounds_like_artist", "discover_link")

_LOCK = threading.RLock()
_state_cache: dict | None = None


def _read(path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _write(path, data: dict) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, path)
    except OSError:
        logger.exception("Could not save %s", path.name)


# ---- layout -----------------------------------------------------------------------------------------

def default_layout() -> List[dict]:
    return [{"id": t, "type": t, "enabled": True, "title": "", "subtitle": "", "params": BY_ID[t].normalize({})} for t in DEFAULT_TYPES]


def normalize_settings(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    return {p.key: p.coerce(raw.get(p.key)) for p in SETTINGS_PARAMS}


def normalize_layout(raw) -> List[dict]:
    """Keep only known shelf types, fill in defaults, make ids unique. Never raises on odd input."""
    out, ids = [], set()
    for row in (raw if isinstance(raw, list) else [])[:MAX_SHELVES]:
        if not isinstance(row, dict) or row.get("type") not in BY_ID:
            continue
        iid = str(row.get("id") or "").strip()[:24]
        if not iid or iid in ids:
            iid = uuid.uuid4().hex[:6]
        ids.add(iid)
        out.append({"id": iid, "type": row["type"], "enabled": bool(row.get("enabled", True)),
                    "title": str(row.get("title") or "").strip()[:60],
                    "subtitle": str(row.get("subtitle") or "").strip()[:SUBTITLE_MAX], "params": BY_ID[row["type"]].normalize(row.get("params"))})
    return out


def read_layout() -> Tuple[List[dict], dict]:
    with _LOCK:
        data = _read(LAYOUT_PATH)
    if "layout" not in data:
        return default_layout(), normalize_settings({})
    return normalize_layout(data["layout"]), normalize_settings(data.get("settings"))


def save_layout(layout, settings) -> Tuple[List[dict], dict]:
    layout, settings = normalize_layout(layout), normalize_settings(settings)
    with _LOCK:
        _write(LAYOUT_PATH, {"version": 1, "layout": layout, "settings": settings})
    return layout, settings


def reset_layout() -> Tuple[List[dict], dict]:
    with _LOCK:
        try:
            LAYOUT_PATH.unlink()
        except OSError:
            pass
    return default_layout(), normalize_settings({})


# ---- daily state ------------------------------------------------------------------------------------

def _state(day: str) -> dict:
    """The state for `day`, loaded once. A new day drops yesterday's picks and keeps the memory of what was shown."""
    global _state_cache
    if _state_cache is None:
        data = _read(STATE_PATH)
        _state_cache = {"day": data.get("day", ""), "results": data.get("results") or {}, "surfaced": data.get("surfaced") or {},
                        "salts": data.get("salts") or {}}
    st = _state_cache
    if st["day"] != day:
        st["day"], st["results"] = day, {}
        keep = (date.fromisoformat(day) - timedelta(days=SEEN_DAYS)).isoformat()
        st["surfaced"] = {i: {k: d for k, d in seen.items() if d >= keep} for i, seen in st["surfaced"].items()}
    return st


def _save() -> None:
    _write(STATE_PATH, _state_cache)


def snapshot(day: str) -> dict:
    with _LOCK:
        return copy.deepcopy(_state(day))


def put_result(day: str, iid: str, entry: dict, shown_keys: List[str]) -> None:
    with _LOCK:
        st = _state(day)
        st["results"][iid] = entry
        seen = st["surfaced"].setdefault(iid, {})
        for k in shown_keys:
            seen[k] = day
        _save()


def bump_salt(day: str, iid: str) -> int:
    with _LOCK:
        st = _state(day)
        st["salts"][iid] = int(st["salts"].get(iid, 0)) + 1
        st["results"].pop(iid, None)
        _save()
        return st["salts"][iid]


def forget(iids) -> None:
    """Drop the saved picks of shelves that were removed or changed."""
    with _LOCK:
        if _state_cache is None:
            return
        for i in iids:
            _state_cache["results"].pop(i, None)
