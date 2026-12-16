"""Why a folder ended up in NO MATCH after the leftover sweep (beets_runner.sweep_leftovers).

One JSON file in the data folder, keyed by the folder's path inside NO MATCH. The review panel shows the note on
the card of that folder. Entries whose folder no longer exists (reviewed and imported, deleted) are dropped when
the notes are read, so the file does not grow.
"""
from __future__ import annotations

import json
import os
import threading

from .config import DATA_DIR

PATH = os.path.join(DATA_DIR, "skip_notes.json")
_lock = threading.Lock()

REASON_TEXT = {
    "duplicate": "Already in your library, so beets skipped it (duplicate action: skip).",
    "weak": "No strong match, so the quiet import skipped it.",
    "silent": "beets printed nothing for this folder. Usually it is recorded as already imported "
              "(incremental) or its files could not be read.",
}


def _read() -> list:
    try:
        with open(PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def _write(notes: list) -> None:
    tmp = PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(notes, f, ensure_ascii=False, indent=1)
    os.replace(tmp, PATH)


def record(items: list) -> None:
    """items: [{path, rel, reason, match}]. A newer note for the same path replaces the older one."""
    if not items:
        return
    with _lock:
        by_path = {n["path"]: n for n in _read() if os.path.exists(n.get("path", ""))}
        for it in items:
            by_path[it["path"]] = {
                "path": it["path"], "rel": it["rel"], "reason": it["reason"],
                "text": REASON_TEXT.get(it["reason"], ""), "match": it.get("match"),
            }
        try:
            _write(list(by_path.values()))
        except OSError:
            pass    # notes are a convenience; the sweep itself already succeeded


def load() -> list:
    with _lock:
        notes = _read()
        live = [n for n in notes if os.path.exists(n.get("path", ""))]
        if len(live) != len(notes):
            try:
                _write(live)
            except OSError:
                pass
        return live
