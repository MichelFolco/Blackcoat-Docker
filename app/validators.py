"""
Validation checks backing the Settings modal's per-field Test buttons and
the global Validate & Save.
"""
from __future__ import annotations

import os
from pathlib import Path


def validate_music_root(path: str) -> dict:
    if not path:
        return {"ok": False, "message": "Path is required"}
    p = Path(path)
    if not p.exists():
        return {"ok": False, "message": "Folder not found"}
    if not p.is_dir():
        return {"ok": False, "message": "Not a folder"}
    if not os.access(p, os.R_OK):
        return {"ok": False, "message": "Folder is not readable"}
    return {"ok": True, "message": "Folder found and readable"}


def validate_backup_root(path: str) -> dict:
    if not path:
        return {"ok": False, "message": "Path is required"}
    p = Path(path)
    if not p.exists():
        try:
            p.mkdir(parents=True, exist_ok=True)
        except OSError as e:
            return {"ok": False, "message": f"Could not create folder: {e}"}
    if not p.is_dir():
        return {"ok": False, "message": "Not a folder"}
    if not os.access(p, os.W_OK):
        return {"ok": False, "message": "Folder is not writable"}
    return {"ok": True, "message": "Folder found and writable"}
