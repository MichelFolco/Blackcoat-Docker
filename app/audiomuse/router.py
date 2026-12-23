from __future__ import annotations

import random
from typing import List, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from .. import navidrome_reader
from ..config import load_config
from .. import promptgen
from . import client, service

router = APIRouter()


def _require_audiomuse() -> None:
    if not service.available():
        raise HTTPException(status_code=404, detail="Not Found")     # indistinguishable from a route that does not exist


@router.get("/api/capabilities")
async def capabilities() -> dict:
    """Which optional integrations are up. Read once by the browser; names only, no addresses."""
    return {"audiomuse": service.available()}


@router.get("/api/audiomuse/status")
async def status() -> dict:
    _require_audiomuse()
    return service.status()


@router.post("/api/audiomuse/redetect")
async def redetect() -> dict:
    """Runs the check once more (after starting AudioMuse without restarting Blackcoat). Reload the page afterwards."""
    await service.detect_once()
    return {"audiomuse": service.available()}


def _library_tracks(fetch) -> dict:
    """Runs an AudioMuse call that returns track ids, and answers with the library's tracks in the same order."""
    try:
        ids = fetch()
    except client.AudioMuseError as e:
        raise HTTPException(status_code=502, detail=str(e))
    by_id = {t["id"]: t for t in navidrome_reader.get_tracks_by_ids(load_config(), ids)} if ids else {}
    tracks = [by_id[i] for i in ids if i in by_id]
    return {"tracks": tracks, "missing": len(ids) - len(tracks)}


_GENRES_TTL = 600.0
_genre_memo: dict = {"at": 0.0, "genres": []}


def _query_genres() -> List[str]:
    """The library's genres that are fit to be a word in a text-search query (the Mood Mixes shelf's list), kept ten minutes."""
    import time
    if time.monotonic() - _genre_memo["at"] > _GENRES_TTL or not _genre_memo["genres"]:
        from ..foryou import moods
        from ..foryou.library import Library
        lib = Library(navidrome_reader.get_all_tracks(load_config()))
        _genre_memo.update(at=time.monotonic(), genres=[g.lower() for g in moods.qualifying_genres(lib.genre_stats())])
    return _genre_memo["genres"]


@router.get("/api/audiomuse/prompts")
def prompts(kind: Literal["instant", "text"] = "instant", count: int = Query(20, ge=1, le=50)) -> dict:
    """Random ideas for the Instant Playlist box (kind=instant: prompts; artist prompts use artists from the library) or the Text Search
    box (kind=text: queries from the generator behind the Mood Mixes shelf)."""
    _require_audiomuse()
    if kind == "text":
        from ..foryou import moods
        genres, rng, out = _query_genres(), random.Random(), []
        for _ in range(count * 10):
            spec = moods.single(rng, genres)
            if spec and spec["query"] not in out:
                out.append(spec["query"])
            if len(out) >= count:
                break
        return {"prompts": out}
    artists = [r["artist"] for r in navidrome_reader.get_artist_rows(load_config()) if r.get("artist")]
    return {"prompts": promptgen.random_prompts(count, artists)}


@router.post("/api/audiomuse/fingerprint")
def fingerprint(count: int = Query(50, ge=1, le=200)) -> dict:
    """AudioMuse's Sonic Fingerprint (tracks near what is listened to most)."""
    _require_audiomuse()
    return _library_tracks(lambda: client.sonic_fingerprint(count))


@router.get("/api/audiomuse/similar")
def similar(track_id: str = Query(..., min_length=1), count: int = Query(50, ge=1, le=200)) -> dict:
    """AudioMuse's Similar Songs for one library track."""
    _require_audiomuse()
    return _library_tracks(lambda: client.similar_tracks(track_id, count))


class TextQuery(BaseModel):
    query: str = Field(min_length=1, max_length=300)


@router.post("/api/audiomuse/text-search")
def text_search(body: TextQuery, count: int = Query(50, ge=1, le=200)) -> dict:
    """AudioMuse's Text Search: tracks that sound like the description."""
    _require_audiomuse()
    query = body.query.strip()
    if not query:
        raise HTTPException(status_code=422, detail="Describe what you want to hear.")
    return _library_tracks(lambda: client.text_search(query, count))


@router.post("/api/audiomuse/instant")
def instant_playlist(body: TextQuery, count: int = Query(50, ge=1, le=200)) -> dict:
    """AudioMuse's Instant Playlist: a plain-language request, answered by its LLM."""
    _require_audiomuse()
    query = body.query.strip()
    if not query:
        raise HTTPException(status_code=422, detail="Describe the playlist you want.")
    return _library_tracks(lambda: client.instant_playlist(query, count))


@router.get("/api/audiomuse/path")
def song_path(start_id: str = Query(..., min_length=1), end_id: str = Query(..., min_length=1),
              count: int = Query(50, ge=2, le=200)) -> dict:
    """AudioMuse's Song Path between two library tracks."""
    _require_audiomuse()
    if start_id == end_id:
        raise HTTPException(status_code=422, detail="Pick two different songs.")
    return _library_tracks(lambda: client.song_path(start_id, end_id, count))


@router.get("/api/audiomuse/similar-artists")
def similar_artists(artist: str = Query(..., min_length=1), count: int = Query(24, ge=1, le=100)) -> dict:
    """AudioMuse's Similar Artists: names only; the tab reads their cards from the library's own artist list."""
    _require_audiomuse()
    try:
        return {"artists": client.similar_artists(artist, count)}
    except client.AudioMuseError as e:
        raise HTTPException(status_code=502, detail=str(e))


class ArtistMix(BaseModel):
    artists: List[str] = Field(min_length=1, max_length=101)     # the seed artist first


def _pick_across(pools: List[List[str]], count: int) -> List[str]:
    """Up to `count` random ids, taken one per pool per round, so a large discography does not crowd out the others.
    The first pool (the seed artist) is always served first; the result is shuffled."""
    pools = [random.sample(p, len(p)) for p in pools if p]
    if not pools:
        return []
    pools[1:] = random.sample(pools[1:], len(pools) - 1)
    picked: dict = {}                                              # an ordered set: a track is never taken twice
    for depth in range(max(len(p) for p in pools)):
        for pool in pools:
            if depth < len(pool) and len(picked) < count:
                picked[pool[depth]] = None
        if len(picked) >= count:
            break
    out = list(picked)
    random.shuffle(out)
    return out


@router.post("/api/audiomuse/artist-songs")
def artist_songs(body: ArtistMix, count: int = Query(50, ge=1, le=200)) -> dict:
    """Random library tracks by the given artists, for the Similar Artists play and queue buttons."""
    _require_audiomuse()
    config = load_config()
    pools = [navidrome_reader.get_artists_track_ids(config, [name])["track_ids"] for name in body.artists]
    return {"track_ids": _pick_across(pools, count)}


class Ingredient(BaseModel):
    id: str = Field(min_length=1)          # a track id, or an artist's name
    type: Literal["song", "artist"]
    op: Literal["ADD", "SUBTRACT"]


class Mix(BaseModel):
    items: List[Ingredient] = Field(min_length=1, max_length=20)


@router.post("/api/audiomuse/alchemy")
def alchemy(body: Mix, count: int = Query(50, ge=1, le=200)) -> dict:
    """AudioMuse's Song Alchemy."""
    _require_audiomuse()
    if not any(i.op == "ADD" for i in body.items):
        raise HTTPException(status_code=422, detail="Add at least one song or artist.")
    return _library_tracks(lambda: client.alchemy([i.model_dump() for i in body.items], count))
