from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .. import navidrome_client, navidrome_reader
from ..library_sync import sync as library_sync
from ..config import load_config

router = APIRouter(prefix="/api/navidrome", tags=["navidrome"])


class ScanPayload(BaseModel):
    # None -> fall back to the configured navidrome_full_scan default.
    # Explicit True/False overrides it for this one call.
    full: Optional[bool] = None
    # Optional overrides so Settings can "Test" values before they're saved.
    # Omitted fields fall back to the persisted config.
    url: Optional[str] = None
    username: Optional[str] = None
    password: Optional[str] = None


@router.post("/scan")
def trigger_scan(payload: ScanPayload = ScanPayload()):
    config = load_config()
    full = payload.full if payload.full is not None else bool(config.get("navidrome_full_scan"))
    url = payload.url if payload.url is not None else config.get("navidrome_url", "")
    username = payload.username if payload.username is not None else config.get("navidrome_username", "")
    password = payload.password if payload.password is not None else config.get("navidrome_password", "")
    try:
        result = navidrome_client.trigger_scan(url, username, password, full=full)
    except navidrome_client.NavidromeError as e:
        raise HTTPException(status_code=400, detail=str(e))
    library_sync.nudge()
    return result


@router.get("/scan/status")
def scan_status():
    config = load_config()
    try:
        return navidrome_client.get_scan_status(
            config.get("navidrome_url", ""),
            config.get("navidrome_username", ""),
            config.get("navidrome_password", ""),
        )
    except navidrome_client.NavidromeError as e:
        raise HTTPException(status_code=400, detail=str(e))

@router.post("/library/reload")
async def reload_library_cache():
    """Rebuild the in-memory library cache (the operation run at startup) and tell every open client."""
    try:
        result = await library_sync.reload("manual")
        return {"ok": True, "count": result["count"], "changed": result["changed"]}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/library/status")
def library_status():
    return library_sync.snapshot()
