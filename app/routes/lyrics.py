"""Lyrics API (see app/lyrics.py). All under /api/lyrics."""
from __future__ import annotations

import asyncio
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .. import lyrics
from ..config import load_config

router = APIRouter(prefix="/api/lyrics", tags=["lyrics"])


def _http(e: lyrics.LyricsError) -> HTTPException:
    return HTTPException(status_code=e.status, detail=str(e))


class TextBody(BaseModel):
    text: str


class OffsetBody(BaseModel):
    offset_ms: int = 0


class BulkBody(BaseModel):
    limit: Optional[int] = None


# fixed paths first, so "coverage" and "bulk" are never read as a track id
@router.get("/coverage")
async def coverage(force: bool = False):
    try:
        return await asyncio.to_thread(lyrics.coverage, load_config(), force)
    except lyrics.LyricsError as e:
        raise _http(e)


@router.post("/bulk/start")
async def bulk_start(body: BulkBody = BulkBody()):
    try:
        return lyrics.bulk.start(body.limit)
    except lyrics.LyricsError as e:
        raise _http(e)


@router.get("/bulk/status")
def bulk_status():
    return lyrics.bulk.status()


@router.post("/bulk/stop")
def bulk_stop():
    return lyrics.bulk.stop()


@router.get("/{track_id}")
async def get_lyrics(track_id: str, fetch: bool = True, refresh: bool = False):
    """`fetch` allows asking LRCLIB when nothing local has lyrics; `refresh` ignores the cache and asks again."""
    try:
        return await asyncio.to_thread(lyrics.lookup, load_config(), track_id, fetch, refresh)
    except lyrics.LyricsError as e:
        raise _http(e)


@router.put("/{track_id}")
async def put_lyrics(track_id: str, body: TextBody):
    """The person's own lyrics (LRC with time codes, or plain text) saved as the track's sidecar file."""
    try:
        return await asyncio.to_thread(lyrics.save_text, load_config(), track_id, body.text)
    except lyrics.LyricsError as e:
        raise _http(e)


@router.post("/{track_id}/save")
async def save_cached(track_id: str):
    try:
        return await asyncio.to_thread(lyrics.save_cached, load_config(), track_id)
    except lyrics.LyricsError as e:
        raise _http(e)


@router.put("/{track_id}/offset")
def put_offset(track_id: str, body: OffsetBody):
    return {"offset_ms": lyrics.set_offset(track_id, body.offset_ms)}


@router.delete("/{track_id}")
async def delete_lyrics(track_id: str):
    try:
        return await asyncio.to_thread(lyrics.remove, load_config(), track_id)
    except lyrics.LyricsError as e:
        raise _http(e)
