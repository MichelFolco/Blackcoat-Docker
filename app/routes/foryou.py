"""For you: the shelf catalog, the user's layout, the page and one shelf at a time. The logic lives in app/foryou/."""
from __future__ import annotations

import logging
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from .. import audiomuse, navidrome_reader
from ..config import load_config
from ..audiomuse import client as am
from ..foryou import clustering, engine, store
from ..foryou.library import Library, fav_from_settings
from ..foryou.model import ShelfUnavailable
from ..foryou.shelves import SHELVES
from .queue import client_session

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/foryou", tags=["foryou"])


class LayoutRow(BaseModel):
    id: str = ""
    type: str
    enabled: bool = True
    title: str = ""
    subtitle: str = ""
    params: dict = Field(default_factory=dict)
    data: object = None


class LayoutBody(BaseModel):
    layout: List[LayoutRow]
    settings: dict = Field(default_factory=dict)


class CountsBody(BaseModel):
    """What the Customize drawer shows live: how many tracks a favorite definition selects, how many artists have enough tracks."""
    fav_hearted: bool = False
    fav_rating: int = Field(3, ge=0, le=5)
    fav_top: int = Field(0, ge=0, le=100)
    min_tracks: int = Field(1, ge=1, le=100)


class SetBody(BaseModel):
    shelf: str
    set: str


def _library_guard(fn):
    try:
        return fn()
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=503, detail=str(e))


@router.get("/catalog")
def catalog():
    """Every shelf type (for the store), with whether it can work right now, and the page settings."""
    am_ok = audiomuse.service.available()
    types = []
    for t in SHELVES:
        d = t.describe()
        d["available"] = not (t.requires == "audiomuse" and not am_ok)
        d["reason"] = "" if d["available"] else "Needs AudioMuse."
        types.append(d)
    return {"types": types, "settings": [p.describe() for p in store.SETTINGS_PARAMS]}


@router.post("/counts")
def counts(body: CountsBody):
    """Live counts for Customize (library tracks rated 1-2 are left out, as on the page)."""
    def run():
        lib = Library(navidrome_reader.get_all_tracks(load_config()), fav_from_settings(body.model_dump()))
        artists = lib.artists()
        return {"tracks_qualify": len(lib.loved_tracks()), "tracks_total": len(lib.tracks),
                "artists_qualify": sum(1 for r in artists if len(r["tracks"]) >= body.min_tracks), "artists_total": len(artists)}
    return _library_guard(run)


@router.get("/layout")
def get_layout():
    layout, settings = store.read_layout()
    return {"layout": layout, "settings": settings}


@router.put("/layout")
def put_layout(body: LayoutBody):
    before, _ = store.read_layout()
    layout, settings = store.save_layout([r.model_dump() for r in body.layout], body.settings)
    notice = _sync_schedule(before, layout)
    old = {r["id"]: r for r in before}
    store.forget([r["id"] for r in layout if old.get(r["id"]) and old[r["id"]]["params"] != r["params"]] + [i for i in old if i not in {r["id"] for r in layout}])
    return {"layout": layout, "settings": settings, "notice": notice}


@router.post("/layout/reset")
def reset_layout():
    before, _ = store.read_layout()
    layout, settings = store.reset_layout()
    return {"layout": layout, "settings": settings, "notice": _sync_schedule(before, layout)}


def _sync_schedule(before: List[dict], after: List[dict]) -> str:
    """Keep AudioMuse's clustering schedule in line with the AudioMuse playlists shelf. Only when its setting changed, and
    a failure never fails the save: the user gets a sentence instead."""
    if clustering.wanted_schedule(before) == clustering.wanted_schedule(after) or not audiomuse.service.available():
        return ""
    try:
        clustering.sync_schedule(after)
    except am.AudioMuseError as e:
        logger.warning("AudioMuse schedule not updated: %s", e)
        return f"The shelf was saved, but AudioMuse's schedule was not updated: {e}"
    return ""


@router.get("/clustering")
def clustering_status(final: bool = False):
    """Progress of AudioMuse's clustering. state: running | busy | idle | done | failed (done and failed only with final=true)."""
    try:
        return clustering.status(final)
    except am.AudioMuseError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.post("/clustering/start")
def clustering_start():
    try:
        return clustering.start()
    except am.AudioMuseError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.get("/page")
def page(hour: int = Query(None, ge=0, le=23), session: str = Depends(client_session)):
    """Every enabled shelf in order. Shelves that call AudioMuse come back as status "pending"."""
    shelves = _library_guard(lambda: engine.build(load_config(), hour=hour, session=session))
    tracks = navidrome_reader.get_all_tracks(load_config())
    unrated = not any(t.get("rating") or t.get("starred") or t.get("album_starred") for t in tracks)
    return {"shelves": shelves, "settings": store.read_layout()[1], "unrated": unrated, "audiomuse": audiomuse.service.available()}


@router.get("/shelf/{shelf_id}")
def shelf(shelf_id: str, hour: int = Query(None, ge=0, le=23), refresh: bool = False, session: str = Depends(client_session)):
    """One shelf, built now (AudioMuse included). refresh=true picks again."""
    rows = _library_guard(lambda: engine.build(load_config(), hour=hour, only=shelf_id, refresh=refresh, session=session))
    if not rows:
        raise HTTPException(status_code=404, detail="No such shelf.")
    return rows[0]


@router.post("/set")
def start_set(body: SetBody):
    """Build and return one DJ set of a DJ Sets shelf (the set is read from the saved layout, never from the request)."""
    layout, settings = store.read_layout()
    inst = next((r for r in layout if r["id"] == body.shelf and r["type"] == "dj_sets"), None)
    spec = next((x for x in (inst or {}).get("data") or [] if x["id"] == body.set), None)
    if not spec:
        raise HTTPException(status_code=404, detail="This set no longer exists. Reload the page.")
    try:
        result = _library_guard(lambda: engine.start_set(load_config(), spec, settings, body.shelf))
    except HTTPException:
        raise
    except ShelfUnavailable as e:
        raise HTTPException(status_code=409, detail=str(e))
    except Exception as e:
        logger.exception("For you set failed")
        raise HTTPException(status_code=502, detail=str(e) or "The set could not be started.")
    if not result["lead"]:
        raise HTTPException(status_code=404, detail="The set found nothing to play.")
    return result
