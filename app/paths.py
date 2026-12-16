"""
Where the app keeps everything it writes: ONE folder, `data/` in the project root (override: GENRE_MANAGER_DATA).

    data/config.json            settings (Navidrome login, folders, downloads section)
    data/config.example.json    a filled-in sample of it
    data/queue.json, queue_sessions/        play queues, one file per device
    data/rules.json             Genre Rule List
    data/artist_origin.json     artist country / area
    data/local_playlists/, playlist_images/, playlist_images.json
    data/download_history.jsonl, skip_notes.json, cookies.txt, _app_settings.json
    data/identify_ops/, beets_library_backups/, beets_config_backups/
    data/logs/                  launcher and server logs

To move or back up an installation, copy this folder. Updating the program = replace everything except `data/`.

Files left at the project root by versions before 0.70.79 are moved into `data/` the first time the app starts
(never overwriting a file that is already there). Only when the default folder is used.
"""
from __future__ import annotations

import logging
import os
import shutil
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
_DEFAULT = PROJECT_ROOT / "data"
DATA_DIR = Path(os.environ.get("GENRE_MANAGER_DATA") or _DEFAULT)

# Names that used to live in the project root (files and folders).
LEGACY_NAMES = (
    "config.json", "queue.json", "queue.json.migrated", "queue_sessions", "rules.json", "artist_origin.json",
    "local_playlists", "playlist_images", "playlist_images.json",
    "download_history.jsonl", "skip_notes.json", "cookies.txt", "_app_settings.json", "_app_settings.json.migrated",
    "identify_ops", "beets_library_backups", "beets_config_backups", "logs",
)

log = logging.getLogger(__name__)


def migrate_legacy() -> list:
    """Move the legacy files into DATA_DIR. Returns the names moved."""
    moved = []
    if DATA_DIR != _DEFAULT:
        return moved
    for name in LEGACY_NAMES:
        old, new = PROJECT_ROOT / name, DATA_DIR / name
        if not old.exists() or new.exists():
            continue
        try:
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            shutil.move(str(old), str(new))
            moved.append(name)
        except OSError as e:
            log.warning("could not move %s into %s: %s", old, DATA_DIR, e)
    if moved:
        log.info("moved into %s: %s", DATA_DIR, ", ".join(moved))
    return moved


def ensure() -> Path:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    return DATA_DIR


migrate_legacy()
