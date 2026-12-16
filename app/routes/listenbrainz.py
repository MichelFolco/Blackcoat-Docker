"""ListenBrainz popularity: status and a manual "fetch now" (app/listenbrainz.py)."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException

from .. import listenbrainz
from ..config import load_config

router = APIRouter(prefix="/api/listenbrainz", tags=["listenbrainz"])


@router.get("/status")
def get_status():
    return listenbrainz.status(load_config())


@router.post("/sync")
def start_sync():
    config = load_config()
    if not listenbrainz.enabled(config):
        raise HTTPException(status_code=400, detail="Turn on ListenBrainz popularity in Settings first.")
    started = listenbrainz.start_sync(config)
    return {"started": started, **listenbrainz.status(config)}
