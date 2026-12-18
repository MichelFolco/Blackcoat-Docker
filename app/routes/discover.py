"""Discover (app/discover.py): suggestions of artists not in the library, ranked across the artists you listen to."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .. import artist_origin, discover, listenbrainz, navidrome_reader, similar_artists
from ..config import load_config
from ..criteria import evaluate
from ..criteria.model import Criteria
from . import artists as artist_routes

router = APIRouter(prefix="/api/artists/discover", tags=["discover"])


def _seeds(config: dict) -> dict:
    """The artists with a MusicBrainz id (`everyone`), those of them you listen to (`listened`), and counts for the status line."""
    index = artist_routes._index_rows(config)
    out = {"listened": [], "everyone": [], "heard": 0, "artists": 0}
    for r in artist_routes._enriched_rows(config):
        out["artists"] += 1
        heard = (r.get("plays") or 0) > 0 or bool(r.get("starred")) or (r.get("rating") or 0) > 0
        out["heard"] += heard
        name = r["artist"]
        mbid = artist_origin.clean_mbid((index.get(name.lower()) or {}).get("musicBrainzId"))
        if not mbid:
            with artist_origin.store.lock:
                mbid = artist_origin.clean_mbid((artist_origin.store.data["mbids"].get(name.lower()) or {}).get("mbid"))
        seed = {"name": name, "mbid": mbid, "plays": r.get("plays") or 0, "starred": bool(r.get("starred")),
                "rating": r.get("rating") or 0, "genres": r.get("genres") or [],
                "image_art": r.get("image_art"), "cover_track_id": r.get("cover_track_id")}
        out["everyone"].append(seed)
        if heard:
            out["listened"].append(seed)
    return out


class Query_(BaseModel):
    criteria: Criteria = Field(default_factory=Criteria)
    preset: Literal["", "listening", "starred", "top"] = ""
    deep: float = 0.0
    hidden: bool = False
    retry: bool = False
    source: Literal["listenbrainz", "audiomuse"] = "listenbrainz"


@router.post("")
def discover_list(body: Query_):
    """The filtered tracks choose the seed artists; the suggestions themselves are never filtered."""
    config = load_config()
    if not listenbrainz.enabled(config):
        return {"enabled": False}
    try:
        info = _seeds(config)
        index = artist_routes._index_rows(config)
        tracks = navidrome_reader._snapshot()
        test = evaluate.build_matcher(body.criteria, navidrome_reader._music_root(config)).test
        matched = [t for t in tracks if test(t)]
    except navidrome_reader.NavidromeReaderError as e:
        return {"enabled": True, "error": str(e)}
    names_in = {str(t.get("album_artist") or t.get("artist") or "").casefold() for t in matched}
    pool = [s for s in (info["listened"] if body.preset == "listening" else info["everyone"]) if s["name"].casefold() in names_in]
    pool = discover.select(pool, body.preset or "library")
    if body.preset:   # the count follows the preset
        chosen_names = {s["name"].casefold() for s in pool}
        matched = [t for t in matched if str(t.get("album_artist") or t.get("artist") or "").casefold() in chosen_names]
    names, ids = similar_artists.library_lookup(index, tracks)
    hidden_ids = discover.hidden_mbids()
    token = (config.get("listenbrainz_token") or "").strip()
    am_reason = discover.am_state(len(pool))
    source = "audiomuse" if body.source == "audiomuse" and not am_reason else "listenbrainz"
    am_running = False
    seeds = discover.cap_seeds([s for s in pool if s["mbid"]])
    if source == "audiomuse":      # ListenBrainz is asked about the artists AudioMuse finds, not about the selection itself
        seeds, am_running = discover.neighbours(pool, info["everyone"])
    discover.start(seeds, force=body.retry)
    _, _, candidates = discover.rank(seeds, names, ids, body.deep, hidden_ids)
    discover.start_popularity(candidates, token)
    items, _, _ = discover.rank(seeds, names, ids, body.deep, hidden_ids, discover.listeners(candidates))
    return {
        "enabled": True, "items": items, "tracks": len(matched), "seeds": len(pool), "source": source, "am_reason": am_reason,
        "hidden": discover.hidden_list() if body.hidden else [], "hidden_count": len(hidden_ids),
        "status": {**discover.status(), **discover.pop_status(token), "am_running": am_running},
    }


class HidePayload(BaseModel):
    mbid: str
    name: str = ""


@router.post("/hide")
def discover_hide(payload: HidePayload):
    mbid = artist_origin.clean_mbid(payload.mbid)
    if mbid:
        discover.hide(mbid, payload.name.strip() or mbid)
    return {"ok": bool(mbid)}


@router.post("/unhide")
def discover_unhide(payload: HidePayload):
    discover.unhide(artist_origin.clean_mbid(payload.mbid))
    return {"ok": True}


@router.get("/image")
def discover_image(mbid: str = Query(...)):
    body = discover.image(load_config(), mbid)
    if not body:
        return Response(status_code=404)
    return Response(content=body, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=604800"})
