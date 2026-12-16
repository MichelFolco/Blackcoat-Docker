"""
Settings persistence.

Stores config as a plain JSON file in the data folder (app/paths.py) (matches the pattern used
in stash_dlp / YTMusicWeb). No database needed for this — it's a handful of
paths and a list of extensions.

navidrome_db_path: direct filesystem path to Navidrome's own SQLite file
(navidrome.db). Used ONLY by navidrome_client.get_paths_from_db() to read
the `media_file.path` column directly, bypassing the Subsonic API for path
data specifically. This exists because real-world testing (see
MIGRATION_PLAN.md Phase 1 session log) found the Subsonic API's `path`
field unreliable for ~99% of tracks on a real library — it synthesizes a
canonical-looking path from tag metadata rather than reliably returning the
actual stored value, and Navidrome's own `DefaultReportRealPath` setting
did not resolve it for the endpoints this app uses. Every other field
(title, artist, album, year, genres) comes from the API as normal; this is
a narrowly-scoped exception for `path` only, not a general move to reading
Navidrome's database directly.
"""
from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import List

from .paths import DATA_DIR

CONFIG_PATH = Path(os.environ.get("GENRE_MANAGER_CONFIG", DATA_DIR / "config.json"))

DEFAULT_CONFIG = {
    "music_root": "",
    "backup_root": "",
    "extensions": ["mp3", "flac", "m4a"],
    "navidrome_url": "",
    "navidrome_username": "",
    "navidrome_password": "",
    "navidrome_auto_scan": False,
    "navidrome_full_scan": False,
    "navidrome_db_path": "",
    # Optional Last.fm API key: album descriptions Navidrome could not find (app/lastfm.py).
    "lastfm_api_key": "",
    "fanart_api_key": "",
    "dj_provider": "navidrome",
    "dj_preference": "balanced",
    "dj_strength": 40,
    "fanart_client_key": "",
    "audiomuse_api_token": "",
    # Optional ListenBrainz popularity (app/listenbrainz.py): off until switched on; the token is optional.
    "listenbrainz_enabled": False,
    "listenbrainz_token": "",
    # Folder of pictures for playlists (empty = data/playlist_images/). See app/playlist_images.py.
    "playlist_image_dir": "",
    # Default state of the "back up files before writing" toggle on the
    # Rule List commit/review screen — a per-run choice in the UI, this is
    # just what the toggle starts at. Rule-List-Feature-Plan.md §4.
    "rule_list_backup_default": True,
    # Discovery-mode floors for the filter bar's random pop-down (empty
    # search, no active pills only — see navidrome_reader.get_suggestions).
    # Exposed in Settings → Debug. "Various Artists" is excluded from that
    # same discovery view unconditionally and is not configurable.
    "discovery_artist_min_tracks": 10,
    "discovery_album_min_tracks": 3,
}

_lock = threading.Lock()


def load_config() -> dict:
    with _lock:
        if not CONFIG_PATH.exists():
            return dict(DEFAULT_CONFIG)
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
        except (json.JSONDecodeError, OSError):
            return dict(DEFAULT_CONFIG)
        merged = dict(DEFAULT_CONFIG)
        merged.update(data)
        # Drop settings retired by the Navidrome/Mutagen migration so an
        # older config.json cannot resurrect removed beets-only options.
        for retired in (
            "beets_db_path",
            "auto_update_on_startup",
            "library_update_args",
            "library_import_args",
        ):
            merged.pop(retired, None)
        return merged


def save_config(config: dict) -> dict:
    with _lock:
        CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(config, f, indent=2)
        return config


def get_extensions() -> List[str]:
    return load_config().get("extensions", DEFAULT_CONFIG["extensions"])
