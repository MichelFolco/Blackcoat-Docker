"""Settings for the downloads package, stored under `downloads` in config.json.

Same keys the standalone app kept in `_app_settings.json`: save_dir, scan
folders and history, auto_beet_start, and the beets runtime options.

Gotchas:
- `app.config.save_config` rewrites the whole file, so every write here is
  read-modify-write on the full config. `routes/settings.py` carries the
  `downloads` section over when Blackcoat's own Settings are saved.
- First read with no `downloads` section imports the old `_app_settings.json`
  from the project folder (if it is there) and renames it to
  `_app_settings.json.migrated`, so the import happens once.
"""
from __future__ import annotations

import json
import os
import threading

from .. import config as gm_config
from .config import (
    BEET_COMMAND_DEFAULT, DEFAULT_SAVE_DIR,
    LEGACY_SETTINGS_PATH,
)

MAX_SCAN_PATH_HISTORY = 25
BEETS_TEXT_KEYS = ("beet_command", "main_beet_config", "no_match_dir", "no_match_beet_config", "reid_beet_config")

_lock = threading.RLock()


def _import_legacy() -> dict:
    """The old Navi Suit settings file, if present. Renamed after reading."""
    if not os.path.exists(LEGACY_SETTINGS_PATH):
        return {}
    try:
        with open(LEGACY_SETTINGS_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        return {}
    if not isinstance(data, dict):
        return {}
    try:
        os.replace(LEGACY_SETTINGS_PATH, LEGACY_SETTINGS_PATH + ".migrated")
    except OSError:
        pass
    return data


def _load() -> dict:
    with _lock:
        cfg = gm_config.load_config()
        section = cfg.get("downloads")
        if isinstance(section, dict):
            return dict(section)
        data = _import_legacy()
        cfg["downloads"] = data
        gm_config.save_config(cfg)
        return dict(data)


def _save(data: dict) -> None:
    with _lock:
        cfg = gm_config.load_config()
        cfg["downloads"] = data
        gm_config.save_config(cfg)


def _default_save_dir() -> str:
    if DEFAULT_SAVE_DIR:
        return DEFAULT_SAVE_DIR
    home = os.path.expanduser("~")
    downloads = os.path.join(home, "Downloads")
    return downloads if os.path.isdir(downloads) else home


def get_save_dir() -> str:
    save_dir = _load().get("save_dir", "")
    return save_dir if save_dir else _default_save_dir()


def set_save_dir(raw_path: str) -> str:
    path = (raw_path or "").strip()
    with _lock:
        data = _load()
        data["save_dir"] = path
        _save(data)
    return path


def _history(data: dict) -> list:
    history = data.get("scan_path_history", [])
    if not isinstance(history, list):
        return []
    return [str(p) for p in history if str(p).strip()]


def get_scan_paths() -> dict:
    data = _load()
    return {
        "auto_folder": str(data.get("scan_auto_folder", "") or ""),
        "manual_folder": str(data.get("scan_manual_folder", "") or ""),
        "history": _history(data)[:MAX_SCAN_PATH_HISTORY],
        "auto_beet_start": bool(data.get("auto_beet_start", False)),
    }


def set_scan_paths(auto_folder: str, manual_folder: str, history=None) -> dict:
    with _lock:
        data = _load()
        auto_folder = (auto_folder or "").strip()
        manual_folder = (manual_folder or "").strip()
        combined: list = []
        for path in list(history or []) + [auto_folder, manual_folder] + _history(data):
            path = str(path or "").strip()
            if path and path not in combined:
                combined.append(path)
        data["scan_auto_folder"] = auto_folder
        data["scan_manual_folder"] = manual_folder
        data["scan_path_history"] = combined[:MAX_SCAN_PATH_HISTORY]
        _save(data)
        return {
            "auto_folder": auto_folder,
            "manual_folder": manual_folder,
            "history": combined[:MAX_SCAN_PATH_HISTORY],
            "auto_beet_start": bool(data.get("auto_beet_start", False)),
        }


def remember_scan_path(path: str) -> dict:
    with _lock:
        data = _load()
        path = (path or "").strip()
        history = _history(data)
        if path:
            history = [path] + [p for p in history if p != path]
        data["scan_path_history"] = history[:MAX_SCAN_PATH_HISTORY]
        _save(data)
        return {
            "auto_folder": str(data.get("scan_auto_folder", "") or ""),
            "manual_folder": str(data.get("scan_manual_folder", "") or ""),
            "history": history[:MAX_SCAN_PATH_HISTORY],
        }


def get_auto_beet_start() -> bool:
    return bool(_load().get("auto_beet_start", False))


def set_auto_beet_start(enabled: bool) -> bool:
    with _lock:
        data = _load()
        data["auto_beet_start"] = bool(enabled)
        _save(data)
    return bool(enabled)


# ── beets runtime options ────────────────────────────────────────
# An empty string counts as "not set", so clearing a field falls back cleanly.
# Only the command has a built-in default; folders and configs are yours.

_FALLBACKS = {
    "beet_command": BEET_COMMAND_DEFAULT,
    "main_beet_config": "",
    "no_match_dir": "",
    "no_match_beet_config": "",
    "reid_beet_config": "",
}


def get_beets_settings() -> dict:
    data = _load()
    out = {}
    for key in BEETS_TEXT_KEYS:
        value = str(data.get(key, "") or "").strip()
        out[key] = value or _FALLBACKS[key]
    return out


def set_beets_settings(values: dict) -> dict:
    """Saves only the keys present in `values`; unknown keys are ignored."""
    with _lock:
        data = _load()
        for key in BEETS_TEXT_KEYS:
            if key in values and values[key] is not None:
                data[key] = str(values[key]).strip()
        _save(data)
    return get_beets_settings()


# ── YouTube login (cookies.py) ───────────────────────────────────

COOKIE_MODES = ("auto", "browser", "file", "off")


def get_cookie_settings() -> dict:
    data = _load()
    mode = str(data.get("cookie_mode", "auto") or "auto")
    return {
        "cookie_mode": mode if mode in COOKIE_MODES else "auto",
        "cookie_browser": str(data.get("cookie_browser", "firefox") or "firefox").strip().lower(),
        "cookie_profile": str(data.get("cookie_profile", "") or "").strip(),
    }


def set_cookie_settings(values: dict) -> dict:
    with _lock:
        data = _load()
        if values.get("cookie_mode") in COOKIE_MODES:
            data["cookie_mode"] = values["cookie_mode"]
        if values.get("cookie_browser") is not None:
            data["cookie_browser"] = str(values["cookie_browser"]).strip().lower()
        if values.get("cookie_profile") is not None:
            data["cookie_profile"] = str(values["cookie_profile"]).strip()
        _save(data)
    return get_cookie_settings()


def get_beet_command() -> str:
    return get_beets_settings()["beet_command"]
