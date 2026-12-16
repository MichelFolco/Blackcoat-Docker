"""Paths and defaults for the downloads package."""
from __future__ import annotations

import os
from pathlib import Path

from ..paths import DATA_DIR as _DATA

PROJECT_ROOT = Path(__file__).resolve().parents[2]

# Where this package keeps its mutable files (download history, and the
# legacy Navi Suit settings file it imports once). The data folder (app/paths.py), next to
# config.json and queue.json; GM_DOWNLOADS_DATA_DIR overrides it (the
# self-test points it at a temp folder).
DATA_DIR = os.environ.get("GM_DOWNLOADS_DATA_DIR", str(_DATA))

HISTORY_LOG_PATH = os.path.join(DATA_DIR, "download_history.jsonl")
LEGACY_SETTINGS_PATH = os.path.join(DATA_DIR, "_app_settings.json")

# Empty = "use the user's Downloads folder" (see settings.get_save_dir).
DEFAULT_SAVE_DIR = ""

BEET_COMMAND_DEFAULT = "beet"
