#!/usr/bin/env python3
"""Bring the data of the old stand-alone Navi Suit over to Blackcoat.

    python tools/import_navi_suit.py "C:\\path\\to\\old\\navi_suit"

Copies two files from the old Navi Suit folder into the Blackcoat folder, and never overwrites anything:
  _app_settings.json      Blackcoat imports it once, at its first start, into the `downloads` section of
                          config.json (and renames it `_app_settings.json.migrated`). Skipped when config.json
                          already has a `downloads` section.
  download_history.jsonl  the list of past downloads (skipped when Blackcoat already has one).

Then delete the old folder whenever you like. Blackcoat does not read from it again.
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def run(old: Path, dest: Path = ROOT) -> list:
    """Returns a list of lines describing what was done."""
    report = []
    if not old.is_dir():
        raise SystemExit(f"Not a folder: {old}")
    if not (old / "backend").is_dir() and not (old / "_app_settings.json").exists() and not (old / "download_history.jsonl").exists():
        raise SystemExit(f"{old} does not look like a Navi Suit folder (no backend, settings or history found).")

    settings_src, settings_dst = old / "_app_settings.json", dest / "_app_settings.json"
    config = dest / "config.json"
    has_section = False
    if config.exists():
        try:
            has_section = isinstance(json.loads(config.read_text(encoding="utf-8")).get("downloads"), dict)
        except (OSError, ValueError):
            has_section = False
    if not settings_src.exists():
        report.append("settings: the old folder has no _app_settings.json; nothing to copy.")
    elif has_section:
        report.append("settings: config.json already has a `downloads` section, so the old settings were not copied. "
                      "Remove that section first if you want to import them again.")
    elif settings_dst.exists():
        report.append("settings: _app_settings.json is already waiting in this folder; it will be imported at the next start.")
    else:
        shutil.copy2(settings_src, settings_dst)
        report.append("settings: copied _app_settings.json. Blackcoat imports it at its next start.")

    history_src, history_dst = old / "download_history.jsonl", dest / "download_history.jsonl"
    if not history_src.exists():
        report.append("history: the old folder has no download_history.jsonl; nothing to copy.")
    elif history_dst.exists():
        report.append("history: this folder already has a download_history.jsonl, so the old one was not copied.")
    else:
        shutil.copy2(history_src, history_dst)
        report.append("history: copied download_history.jsonl.")

    report.append("next: start Blackcoat, open Settings > Beets and check the config file paths and the NO MATCH folder.")
    return report


def main(argv: list) -> int:
    if len(argv) != 1:
        print(__doc__)
        return 2
    for line in run(Path(argv[0]).expanduser()):
        print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
