"""Beets config files: list, read, edit, restore. All writes go through app/beets_config_store.py."""
from __future__ import annotations

import os
import re
import subprocess
from typing import Any, List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .. import beets_config_store as store
from .. import beets_lock
from ..downloads import settings as downloads_settings

router = APIRouter(prefix="/api/beets", tags=["beets"])


class ChangesPayload(BaseModel):
    changes: List[dict] = Field(min_length=1)
    apply_to: List[str] = []          # extra profiles that get the same changes (the "apply to all profiles" choice)


class RawPayload(BaseModel):
    text: str


class RestorePayload(BaseModel):
    name: str


def _paths() -> dict:
    return store.resolve_paths(downloads_settings.get_beets_settings())


def _fail(e: store.BeetsConfigError) -> HTTPException:
    return HTTPException(status_code=e.status_code, detail=str(e))


@router.get("/profiles")
def list_profiles():
    return store.list_profiles(_paths())


@router.get("/profiles/{key}")
def read_profile(key: str):
    if key not in store.PROFILE_KEYS:
        raise HTTPException(status_code=404, detail=f"Unknown profile: {key}")
    try:
        return store.read_profile(key, _paths())
    except store.BeetsConfigError as e:
        raise _fail(e) from e


@router.post("/profiles/{key}/changes")
def apply_changes(key: str, payload: ChangesPayload):
    keys = [key] + [k for k in payload.apply_to if k != key]
    if any(k not in store.PROFILE_KEYS for k in keys):
        raise HTTPException(status_code=404, detail="Unknown profile.")
    try:
        return store.apply_changes(keys, _paths(), payload.changes)
    except store.BeetsConfigError as e:
        raise _fail(e) from e


@router.post("/profiles/{key}/raw")
def write_raw(key: str, payload: RawPayload):
    try:
        return store.write_raw(key, _paths(), payload.text)
    except store.BeetsConfigError as e:
        raise _fail(e) from e


@router.post("/profiles/reid/create")
def create_reid():
    paths = _paths()
    try:
        target = store.create_reid(paths)
    except store.BeetsConfigError as e:
        raise _fail(e) from e
    downloads_settings.set_beets_settings({"reid_beet_config": str(target)})
    return {"path": str(target)}


@router.get("/profiles/{key}/backups")
def list_backups(key: str):
    return {"backups": store.list_backups(key)}


@router.post("/profiles/{key}/restore")
def restore_backup(key: str, payload: RestorePayload):
    try:
        return store.restore_backup(key, _paths(), payload.name)
    except store.BeetsConfigError as e:
        raise _fail(e) from e


@router.post("/mbupdate")
def mbupdate():
    """Runs `beet mbupdate` with the Auto ID config: adds the library's albums to the MusicBrainz collection.
    Never passes --remove."""
    cfg = downloads_settings.get_beets_settings()
    cmd = [cfg["beet_command"]]
    if cfg["main_beet_config"]:
        cmd += ["-c", cfg["main_beet_config"]]
    try:
        token = beets_lock.acquire("mbupdate", "MusicBrainz collection", paths=[])
    except beets_lock.BeetBusyError as e:
        raise HTTPException(409, str(e))
    try:
        done = subprocess.run(cmd + ["mbupdate"], stdin=subprocess.DEVNULL, capture_output=True, timeout=900,
                              env={**os.environ, "PYTHONIOENCODING": "utf-8"},
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except FileNotFoundError:
        raise HTTPException(400, "'beet' command not found. Check the beet command on this tab.")
    except subprocess.TimeoutExpired:
        raise HTTPException(504, "beet mbupdate did not finish within 15 minutes.")
    finally:
        beets_lock.release(token)
    output = (done.stdout + done.stderr).decode("utf-8", errors="replace")
    output = re.sub(r"\x1b\[[0-9;]*m", "", output).strip()
    if "unknown command" in output:
        output = "The mbcollection plugin is not enabled in this beets config."
    return {"ok": done.returncode == 0 and "unknown command" not in output and "mbcollection plugin is not" not in output,
            "output": output[-4000:]}
