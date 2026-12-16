"""The now-playing toast (app/now_playing_toast.py): shown on the PC that runs the server, for a browser on that same PC."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .. import navidrome_client, navidrome_reader, now_playing_toast
from ..config import load_config

router = APIRouter(prefix="/api/now-playing", tags=["now-playing"])

_LOCAL = {"127.0.0.1", "::1", "localhost"}


def _require_local(request: Request) -> None:
    """The toast appears on this PC's screen, so only a browser on this PC may ask for one (a phone playing music must not
    pop a toast up on the desktop)."""
    host = request.client.host if request.client else ""
    if host not in _LOCAL:
        raise HTTPException(status_code=403, detail="Only a browser on the PC that runs Blackcoat can show the toast.")


class TrackToast(BaseModel):
    track_id: str


@router.get("/status")
def status(request: Request):
    ok, why = now_playing_toast.support()
    host = request.client.host if request.client else ""
    local = host in _LOCAL
    if ok and not local:
        ok, why = False, "Open Blackcoat in a browser on the PC itself (http://localhost\u2026) to use this."
    return {"supported": ok, "reason": why}


@router.post("/toast")
def toast(payload: TrackToast, request: Request):
    _require_local(request)
    config = load_config()
    track = navidrome_reader.get_track_by_id(config, payload.track_id)
    if track is None:
        raise HTTPException(status_code=404, detail="Track not found")
    image = None
    try:
        image, _ = navidrome_client.get_cover_art(
            config.get("navidrome_url", ""), config.get("navidrome_username", ""), config.get("navidrome_password", ""),
            track.get("cover_art") or payload.track_id, size=200)
    except navidrome_client.NavidromeError:
        image = None                            # no cover: the toast shows a note glyph
    queued, why = now_playing_toast.show(track.get("track") or "", track.get("album") or "", track.get("year"),
                                         track.get("artist") or track.get("album_artist") or "", image)
    if not queued:
        raise HTTPException(status_code=501, detail=why)
    return {"status": "shown"}


@router.post("/test")
def test(request: Request):
    """A sample toast, for the Settings button."""
    _require_local(request)
    queued, why = now_playing_toast.show("Test toast", "Blackcoat", 2026, "Now playing", None)
    if not queued:
        raise HTTPException(status_code=501, detail=why)
    return {"status": "shown"}
