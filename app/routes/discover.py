"""Discover (app/discover.py): suggestions of artists not in the library, ranked across the artists you listen to."""
from __future__ import annotations

from fastapi import APIRouter, Query
from fastapi.responses import Response
from pydantic import BaseModel

from .. import artist_origin, discover, listenbrainz, navidrome_reader, similar_artists
from ..config import load_config
from . import artists as artist_routes

router = APIRouter(prefix="/api/artists/discover", tags=["discover"])


MIN_LISTENED = 10      # fewer listened-to artists than this: the whole library is used instead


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
        if not mbid:
            continue
        seed = {"name": name, "mbid": mbid, "plays": r.get("plays") or 0, "starred": bool(r.get("starred")),
                "rating": r.get("rating") or 0, "genres": r.get("genres") or []}
        out["everyone"].append(seed)
        if heard:
            out["listened"].append(seed)
    return out


@router.get("")
def discover_list(based: str = Query("listening"), genre: str = Query(""), deep: float = Query(0.0), hidden: str = Query("")):
    config = load_config()
    if not listenbrainz.enabled(config):
        return {"enabled": False}
    try:
        info = _seeds(config)
        index = artist_routes._index_rows(config)
        tracks = navidrome_reader._snapshot()
    except navidrome_reader.NavidromeReaderError as e:
        return {"enabled": True, "error": str(e)}
    fallback = based == "listening" and len(info["listened"]) < MIN_LISTENED and bool(info["everyone"])
    pool = discover.cap_seeds(info["everyone"] if fallback or based == "library" else info["listened"])
    discover.start(pool)
    chosen = discover.select(pool, "library" if fallback else based, genre)
    names, ids = similar_artists.library_lookup(index, tracks)
    hidden_ids = discover.hidden_mbids()
    items, analysed, candidates = discover.rank(chosen, names, ids, deep, hidden_ids)
    token = (config.get("listenbrainz_token") or "").strip()
    discover.start_popularity(candidates, token)
    items, analysed, _ = discover.rank(chosen, names, ids, deep, hidden_ids, discover.listeners(candidates))
    counts = {}
    for s in pool:
        for g in s["genres"]:
            counts[g] = counts.get(g, 0) + 1
    return {
        "enabled": True, "items": items,
        "hidden": discover.hidden_list() if hidden.lower() in ("1", "true") else [], "hidden_count": len(hidden_ids),
        "genres": [g for g, _ in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0].lower()))[:40]],
        "status": {"seeds": len(chosen), "analysed": analysed, "artists": info["artists"], "heard": info["heard"],
                   "with_id": len(info["everyone"]), "fallback": fallback,
                   **discover.status(), **discover.pop_status(token)},
    }


@router.post("/refresh")
def discover_refresh():
    config = load_config()
    if not listenbrainz.enabled(config):
        return {"started": False}
    info = _seeds(config)
    return {"started": discover.start(discover.cap_seeds(info["listened"] if len(info["listened"]) >= MIN_LISTENED else info["everyone"]), force=True)}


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
