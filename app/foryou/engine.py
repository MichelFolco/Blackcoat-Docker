"""Builds the For you page from the layout.

Order of work, per shelf, in layout order:
    cached pick for today (daily shelves)  ->  else compute  ->  drop what an earlier shelf already shows  ->  cut to `count`.
Heavy shelves (AudioMuse) are not computed by the page request: they come back as "pending" and the browser asks for them
one by one, in layout order, so each sees what the shelves above it show.
"""
from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timezone
from typing import Dict, List, Optional

from .. import audiomuse, navidrome_reader
from ..audiomuse import client as am
from . import store
from .library import Library
from .model import Ctx, ShelfType, ShelfUnavailable
from .shelves import BY_ID, part_of_day

logger = logging.getLogger(__name__)


def _unavailable(t: ShelfType) -> str:
    if t.requires == "audiomuse" and not audiomuse.service.available():
        return "AudioMuse is not reachable. Check its settings."
    return ""


def _identity(it: dict) -> str:
    return it["key"]


def _claims(it: dict) -> set:
    """What showing this item uses up for the shelves below: an album uses its tracks, so no track shelf repeats them."""
    if it["kind"] == "album":
        return {it["key"]} | {"t:" + i for i in it["track_ids"]}
    if it["kind"] in ("track", "artist"):
        return {it["key"]}
    return set()   # mixes, stations and links are actions, not things to be seen once


def _finish(items: List[dict], lib: Library) -> List[dict]:
    out = []
    for it in items:
        ids = it.get("track_ids")
        if ids:
            ids = [i for i in ids if i in lib.by_id]
            if not ids:
                continue
            it = {**it, "track_ids": ids, "lead": lib.by_id[ids[0]]}
        out.append(it)
    return out


ITEM_SHAPE = 2   # raise when an item gains a field, so picks saved earlier today are built again (1.5.7: artists got image_art)


def _sig(t: ShelfType, params: dict, settings: dict, part: str) -> str:
    raw = json.dumps([t.id, params, settings.get("favorites"), part, ITEM_SHAPE], sort_keys=True)
    return hashlib.sha1(raw.encode()).hexdigest()[:12]


def _pick(items: List[dict], count: Optional[int], seen: Dict[str, str]) -> List[dict]:
    """Cut to `count`, preferring what this shelf has not shown lately. With a small library the stale ones fill the rest."""
    if not count:
        return items
    fresh = [i for i in items if i["key"] not in seen]
    stale = sorted((i for i in items if i["key"] in seen), key=lambda i: seen[i["key"]])
    return (fresh + stale)[:count]


def _payload(inst: dict, t: ShelfType, status: str, items=None, title: str = "", message: str = "", quiet: bool = False) -> dict:
    """`quiet`: unavailable because an optional service is off; the page hides it and Customize explains."""
    return {"id": inst["id"], "type": t.id, "name": t.name, "title": inst["title"] or title or t.name, "description": inst.get("subtitle") or t.description,
            "category": t.category, "template": inst["params"].get("item") or t.template, "rotation": t.rotation, "refresh": t.refresh, "status": status,
            "message": message, "quiet": quiet, "params": inst["params"], "items": items or []}


def _resolve(inst: dict, t: ShelfType, lib: Library, config: dict, settings: dict, st: dict, day: str, hour: int,
             claimed: set, allow_heavy: bool, session: str = "") -> dict:
    why = _unavailable(t)
    if why:
        return _payload(inst, t, "unavailable", message=why, quiet=True)
    iid, params = inst["id"], inst["params"]
    part = part_of_day(hour) if t.by_part else ""
    sig = _sig(t, params, settings, part)
    cached = st["results"].get(iid) if t.rotation == "D" else None
    fresh = not (cached and cached.get("sig") == sig)
    if fresh:
        if t.heavy and not allow_heavy:
            return _payload(inst, t, "pending")
        seed = f"{day}|{iid}|{st['salts'].get(iid, 0)}"
        try:
            res = t.build(Ctx(config=config, lib=lib, params=params, settings=settings, seed=seed, hour=hour, session=session))
        except ShelfUnavailable as e:
            return _payload(inst, t, "unavailable", message=str(e))
        except am.AudioMuseError as e:
            return _payload(inst, t, "error", message=str(e))
        except Exception:
            logger.exception("For you shelf %s failed", t.id)
            return _payload(inst, t, "error", message="This shelf could not be built. See the log.")
        pool, title, note = res.items, res.title, res.note
    else:
        pool, title, note = cached["items"], cached.get("title", ""), cached.get("note", "")
    pool = [i for i in pool if _identity(i) not in claimed]
    if fresh:
        items = _pick(pool, params.get("count"), st["surfaced"].get(iid, {}) if t.rotation == "D" else {})
    else:
        items = pool   # today's saved pick: only what other shelves now show is removed, nothing is re-chosen
    if fresh and t.rotation == "D" and items:
        store.put_result(day, iid, {"sig": sig, "items": items, "title": title, "note": note}, [i["key"] for i in items])
    items = _finish(items, lib)
    if not items:
        return _payload(inst, t, "empty", title=title, message=note or t.empty_text)
    return _payload(inst, t, "ready", items, title)


def build(config: dict, hour: Optional[int] = None, only: Optional[str] = None, refresh: bool = False, session: str = "") -> List[dict]:
    """The page: every enabled shelf in order. With `only`, build up to and including that shelf and return just it
    (heavy ones allowed): this is how the browser fills in the pending shelves."""
    now = datetime.now(timezone.utc)
    day = datetime.now().date().isoformat()
    hour = datetime.now().hour if hour is None or not 0 <= hour <= 23 else hour
    layout, settings = store.read_layout()
    if only and refresh:
        store.bump_salt(day, only)
    lib = Library(navidrome_reader.get_all_tracks(config), settings["favorites"], now)
    st = store.snapshot(day)
    claimed: set = set()
    out = []
    for inst in layout:
        if not inst["enabled"]:
            continue
        t = BY_ID[inst["type"]]
        target = inst["id"] == only
        payload = _resolve(inst, t, lib, config, settings, st, day, hour, claimed, allow_heavy=target, session=session)
        if payload["status"] == "ready":
            for it in payload["items"]:
                claimed |= _claims(it)
        if only:
            if target:
                return [payload]
            continue
        out.append(payload)
    return [] if only else out


def station(config: dict, preset: str, size: int) -> dict:
    from .shelves import start_station
    layout, settings = store.read_layout()
    lib = Library(navidrome_reader.get_all_tracks(config), settings["favorites"])
    seed = f"{datetime.now().isoformat()}|{preset}"
    ids = start_station(config, lib, preset, size, seed)
    tracks = lib.known(ids)
    return {"track_ids": [t["id"] for t in tracks], "lead": tracks[0] if tracks else None}
