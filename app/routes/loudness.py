"""Track loudness for the player's normalization (app/loudness.py)."""
from __future__ import annotations

from typing import List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .. import loudness, navidrome_reader
from ..config import load_config

router = APIRouter(prefix="/api", tags=["loudness"])


def _path(track_id: str):
    try:
        return navidrome_reader.get_track_path(load_config(), track_id)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


def _album_paths(track_id: str) -> list:
    """The files of the album this track is on (grouped by Navidrome's album id, else by album and album artist)."""
    config = load_config()
    track = navidrome_reader.get_track_by_id(config, track_id)
    if track is None:
        return []
    snap = navidrome_reader.get_all_tracks(config)
    aid = track.get("album_id")
    if aid:
        same = [t for t in snap if t.get("album_id") == aid]
    else:
        same = [t for t in snap if t.get("album") == track.get("album") and t.get("album_artist") == track.get("album_artist")]
    root = config.get("music_root", "")
    out = []
    for t in same:
        try:
            out.append(navidrome_reader._resolve_path(root, t["path"]))
        except Exception:  # noqa: BLE001
            continue
    return out


@router.get("/tracks/{track_id}/loudness")
def track_loudness(track_id: str, measure: bool = True, scope: str = "track"):
    """{available, lufs, peak, cached}. `measure=false` answers only from what is already known (no waiting). `scope=album`
    answers for the whole album (never waits: lufs is null until every track of it is measured, which is then started in the
    background)."""
    if not loudness.available():
        return {"available": False, "reason": "ffmpeg is not installed"}
    if scope == "album":
        paths = _album_paths(track_id)
        if not paths:
            raise HTTPException(status_code=404, detail="Track not found")
        return {"available": True, "scope": "album", **loudness.album_summary(paths)}
    path = _path(track_id)
    if path is None:
        raise HTTPException(status_code=404, detail="Track not found")
    hit = loudness.cached(path)
    if hit:
        return {"available": True, "cached": True, **hit}
    if not measure:
        return {"available": True, "lufs": None}
    try:
        return {"available": True, **loudness.get(path)}
    except loudness.LoudnessError as e:
        return {"available": True, "lufs": None, "reason": str(e)}


class WarmPayload(BaseModel):
    ids: List[str] = []


@router.post("/loudness/warm")
def warm(payload: WarmPayload):
    """Measure these tracks in the background (the next ones in the queue), so their gain is known when they start."""
    config = load_config()
    paths = []
    for tid in payload.ids[:6]:
        try:
            p = navidrome_reader.get_track_path(config, tid)
        except navidrome_reader.NavidromeReaderError:
            p = None
        if p:
            paths.append(p)
    return {"queued": loudness.warm(paths)}


class ScanAction(BaseModel):
    action: str = "start"            # "start" | "stop"


class AutoScan(BaseModel):
    enabled: bool = False


def _scan_info() -> dict:
    """What the Settings panel shows: the pass (running, progress) and how much of the library is measured."""
    info = {"available": loudness.available(), "auto": loudness.auto_scan_enabled(), **loudness.scan_status(), "measured": None, "library": None}
    try:
        paths = loudness.library_paths()
        have = loudness.measured_paths()
        info["library"] = len(paths)
        info["measured"] = sum(1 for p in paths if p in have)
    except Exception:  # noqa: BLE001 - library not loaded yet
        pass
    return info


@router.get("/loudness/scan")
def scan_info():
    return _scan_info()


@router.post("/loudness/scan")
def scan_action(payload: ScanAction):
    if not loudness.available():
        raise HTTPException(status_code=501, detail="ffmpeg is not installed.")
    if payload.action == "stop":
        loudness.scan_stop()
    else:
        loudness.scan_start()
    return _scan_info()


@router.post("/loudness/scan/auto")
def scan_auto(payload: AutoScan):
    """Switch the pass on or off for good: on starts it now and again at every app start (after a delay)."""
    loudness.set_auto_scan(payload.enabled)
    if payload.enabled and loudness.available():
        loudness.scan_start()
    elif not payload.enabled:
        loudness.scan_stop()
    return _scan_info()
