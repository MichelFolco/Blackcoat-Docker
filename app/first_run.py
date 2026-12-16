"""Docker-only first-run setup. Fills empty settings only; never overwrites user files."""
from __future__ import annotations

import json
import logging
import os
import shutil
import time
import urllib.error
import urllib.request
from pathlib import Path

from .config import load_config, save_config
from .paths import DATA_DIR

log = logging.getLogger(__name__)
TEMPLATES = Path(__file__).parent / "templates" / "beets"
MARKER = DATA_DIR / "setup_done"
NAVIDROME_URL = "http://navidrome:4533"


def _create_admin(user: str, password: str) -> bool:
    """True when the account was created; False when Navidrome already has users or stays unreachable."""
    body = json.dumps({"username": user, "password": password}).encode()
    for _ in range(30):
        request = urllib.request.Request(NAVIDROME_URL + "/auth/createAdmin", body, {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=5):
                return True
        except urllib.error.HTTPError as exc:
            log.warning("Navidrome account not created (HTTP %s): enter its login in Settings.", exc.code)
            return False
        except OSError:
            time.sleep(2)   # still starting
    log.warning("Navidrome did not answer; setup will retry at the next start.")
    return False


def run() -> None:
    if not os.environ.get("BLACKCOAT_DOCKER") or MARKER.exists():
        return
    (DATA_DIR / "beets").mkdir(parents=True, exist_ok=True)
    for template in TEMPLATES.glob("*.yaml"):
        if not (DATA_DIR / template.name).exists():
            shutil.copyfile(template, DATA_DIR / template.name)

    config = load_config()

    def fill(section: dict, values: dict) -> None:
        for key, value in values.items():
            if not section.get(key):
                section[key] = value

    fill(config, {"music_root": "/music", "backup_root": "/backups", "navidrome_db_path": "/data/navidrome.db"})
    downloads = config.get("downloads") or {}
    fill(downloads, {
        "save_dir": "/downloads",
        "beet_command": "beet",
        "main_beet_config": str(DATA_DIR / "config.yaml"),
        "no_match_beet_config": str(DATA_DIR / "config_NoMatchFolder.yaml"),
        "reid_beet_config": str(DATA_DIR / "config_ReID.yaml"),
        "no_match_dir": "/music/_NO MATCH",
    })
    config["downloads"] = downloads

    done = bool(config.get("navidrome_url"))
    password = os.environ.get("NAVIDROME_ADMIN_PASSWORD", "")
    if not done and password and _create_admin("admin", password):
        config.update(navidrome_url=NAVIDROME_URL, navidrome_username="admin", navidrome_password=password)
        done = True
    save_config(config)
    if done:
        MARKER.touch()
