"""What For you saves.

data/foryou_layout.json   the user's shelves in order (type, on/off, title, parameters) and the page settings.
                          Server side, so every device shows the same page.
data/foryou_state.json    the saved picks per shelf (kept until the user rerolls them), a per-shelf refresh counter, and what each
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
from .library import fav_from_settings   # noqa: F401  (re-exported for the engine and routes)
from .model import Param
from .shelves import BY_ID

logger = logging.getLogger(__name__)

LAYOUT_PATH = DATA_DIR / "foryou_layout.json"
STATE_PATH = DATA_DIR / "foryou_state.json"
MAX_SHELVES = 40
SUBTITLE_MAX = 160
SEEN_DAYS = 45

# Page settings. The first three are the Global favorite definition: any one of them makes a track a favorite.
SETTINGS_PARAMS = (
    Param("fav_hearted", "♥ Hearted tracks", "bool", False),
    Param("fav_rating", "Minimum rating", "choice", 3, ((0, "Off"), (3, "3 stars"), (4, "4 stars"), (5, "5 stars"))),
    Param("fav_top", "Most played", "choice", 0, ((0, "Off"), (10, "Top 10%"), (20, "Top 20%"), (30, "Top 30%"))),
    Param("hide_empty", "Hide shelves with nothing to show", "bool", True),
    Param("preview", "Tracks shown per track shelf", "int", 5, min=3, max=12),
    Param("tint", "Tint strength (%)", "int", 13, min=0, max=25),
)

# Shelves a new user starts with. The rest of the types wait in the store. Default instances use the type id as their id.
# Recently Added and Hearted Albums come before Backlog: an album shown above is not repeated below, and a new or hearted album
# is a more specific reason to play it than "never played".
DEFAULT_TYPES = ("dj_sets", "mood_mixes", "recently_added", "forgotten_gems", "hearted_albums", "backlog", "sonic_fingerprint", "sounds_like_artist")

# Shelf types renamed in 1.6.0 (None: the shelf was removed). A saved layout keeps working: rows are moved to the new type.
LEGACY_TYPES = {"dormant_favorites": "forgotten_gems", "never_played": "backlog", "loved_albums": "hearted_albums", "fresh_arrivals": "recently_added",
                "dj_stations": "dj_sets", "your_sound": "sonic_fingerprint", "instant_mixes": "mood_mixes", "never_played_tracks": None, "deep_cuts": None, "continue_listening": None, "discover_link": None}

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
    return [{"id": t, "type": t, "enabled": True, "title": "", "subtitle": "", "params": BY_ID[t].normalize({}), "data": BY_ID[t].normalize_data(None)} for t in DEFAULT_TYPES]


def normalize_settings(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    return {p.key: p.coerce(raw.get(p.key)) for p in SETTINGS_PARAMS}


def normalize_layout(raw) -> List[dict]:
    """Keep only known shelf types, fill in defaults, make ids unique. Never raises on odd input."""
    out, ids = [], set()
    for row in (raw if isinstance(raw, list) else [])[:MAX_SHELVES]:
        if not isinstance(row, dict):
            continue
        row = dict(row)
        old = row.get("type")
        if old in LEGACY_TYPES:
            row["type"] = LEGACY_TYPES[old]
        if row.get("type") not in BY_ID:
            continue
        iid = str(row.get("id") or "").strip()[:24]
        if iid == old and old != row["type"]:
            iid = row["type"]
        if not iid or iid in ids:
            iid = uuid.uuid4().hex[:6]
        ids.add(iid)
        out.append({"id": iid, "type": row["type"], "enabled": bool(row.get("enabled", True)),
                    "title": str(row.get("title") or "").strip()[:60],
                    "subtitle": str(row.get("subtitle") or "").strip()[:SUBTITLE_MAX], "params": BY_ID[row["type"]].normalize(row.get("params")),
                    "data": BY_ID[row["type"]].normalize_data(row.get("data"))})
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


# ---- saved picks ------------------------------------------------------------------------------------

def _state(day: str) -> dict:
    """The state, loaded once. Picks stay until refreshed; a new day only prunes the old memory of what was shown."""
    global _state_cache
    if _state_cache is None:
        data = _read(STATE_PATH)
        _state_cache = {"day": data.get("day", ""), "results": data.get("results") or {}, "surfaced": data.get("surfaced") or {},
                        "salts": data.get("salts") or {}}
    st = _state_cache
    if st["day"] != day:
        st["day"] = day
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
