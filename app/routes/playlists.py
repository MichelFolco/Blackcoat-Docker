from __future__ import annotations

import threading
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, ValidationError

from .. import local_playlists, navidrome_client, navidrome_native, navidrome_reader
from .. import playlist_images, playlist_order
from ..config import load_config, save_config
from ..criteria import Criteria, EmptyCriteria, evaluate, fields as F, nsp
from ..criteria.model import Condition

router = APIRouter(prefix="/api/playlists", tags=["playlists"])


def _creds(config: dict) -> tuple[str, str, str]:
    return (
        config.get("navidrome_url", ""),
        config.get("navidrome_username", ""),
        config.get("navidrome_password", ""),
    )


def _me(config: dict) -> str:
    return (config.get("navidrome_username") or "").strip().lower()


def _summary(p: dict, native: Optional[dict] = None, me: str = "") -> dict:
    """Header of a playlist from a Subsonic dict, plus the native flags when known. `mine` is true for playlists
    the configured account owns (only those can be renamed, hidden or deleted)."""
    return {
        "id": p.get("id", ""),
        "name": p.get("name") or "(unnamed)",
        "owner": p.get("owner") or "",
        "comment": p.get("comment") or "",
        "song_count": p.get("songCount") or 0,
        "duration": p.get("duration") or 0,
        "changed": p.get("changed") or "",
        "public": bool(native["public"]) if native else bool(p.get("public")),
        "smart": bool(native and native["smart"]),
        "static": bool(native) and not native["smart"],     # a regular Navidrome playlist, confirmed by its record (unknown counts as not static)
        "mine": bool(me) and (p.get("owner") or "").strip().lower() == me,
    }


def _summary_native(rec: dict, song_count: int, me: str = "") -> dict:
    return {
        "id": rec["id"], "name": rec["name"] or "(unnamed)", "owner": rec["owner"], "comment": rec["comment"],
        "song_count": song_count, "duration": rec["duration"], "changed": rec["updated_at"],
        "public": rec["public"], "smart": rec["smart"], "static": not rec["smart"], "mine": bool(me) and rec["owner"].strip().lower() == me,
    }


# ---------------------------------------------------------------------------
# Errors and validation
# ---------------------------------------------------------------------------

def _native_http(e: Exception) -> HTTPException:
    if isinstance(e, navidrome_native.NativeNotFoundError):
        return HTTPException(status_code=404, detail="Playlist not found")
    status = getattr(e, "status", 0)
    return HTTPException(status_code=502 if status in (0, 500, 502, 503, 504) else 400, detail=str(e))


def _first_error(e: ValidationError) -> str:
    err = e.errors()[0]
    where = ".".join(str(x) for x in err.get("loc", ()) if x != "__root__")
    msg = str(err.get("msg", "invalid")).removeprefix("Value error, ")
    return f"{where}: {msg}" if where else msg


def _require_supported(config: dict) -> None:
    v = navidrome_client.get_server_version(*_creds(config))
    if v and v < F.MIN_SERVER:
        need = ".".join(str(n) for n in F.MIN_SERVER)
        raise HTTPException(status_code=422, detail=f"Smart playlists need Navidrome {need} or newer; this server is {'.'.join(str(n) for n in v)}.")


def _region_snapshot(config: dict, criteria: Criteria) -> tuple[Criteria, int]:
    """For a playlist whose only rules are Country / Area (Navidrome has no such field): the same criteria with those
    rules replaced by "album artist is one of" the artists in the library that match them today, and how many that is.
    A snapshot: an artist added to the library later is not in the playlist until it is saved again."""
    region = local_playlists.app_only_conditions(criteria)
    matches = evaluate.build_artist_matcher(region)
    names = sorted({r["artist"] for r in navidrome_reader.get_artist_rows(config) if matches({"artist": r["artist"]})},
                   key=str.lower)
    if not names:
        raise HTTPException(status_code=422, detail="No artist in the library matches that Country / Area filter, so there is nothing to save.")
    rest = [c for c in criteria.conditions if c not in region]
    return (criteria.model_copy(update={"conditions": rest + [Condition(field="albumartist", op="is", values=names)]}), len(names))


def _parse(config: dict, data: dict) -> tuple[Criteria, dict, int]:
    """The criteria model, the Navidrome rules built from it, and the artist count when a Country / Area-only playlist
    had to be saved as that artist list (else 0). Other Country / Area rules are left out of the rules, which is why
    callers keep the criteria for a local copy."""
    _require_supported(config)
    try:
        criteria = Criteria.from_wire(data)
        try:
            return criteria, nsp.to_rules(criteria), 0
        except EmptyCriteria:
            if criteria.search.strip() or criteria.preserved or not local_playlists.app_only_conditions(criteria):
                raise
            snap, count = _region_snapshot(config, criteria)
            return criteria, nsp.to_rules(snap), count
    except ValidationError as e:
        raise HTTPException(status_code=422, detail=_first_error(e))
    except EmptyCriteria as e:
        raise HTTPException(status_code=422, detail=str(e))


def _rules_from(config: dict, data: dict) -> dict:
    return _parse(config, data)[1]


def _dedupe(ids: List[str]) -> List[str]:
    """Blank ids dropped, repeats dropped, first occurrence kept in order: manual playlists never hold a song twice."""
    seen: set[str] = set()
    out: List[str] = []
    for t in ids:
        if t and t not in seen:
            seen.add(t)
            out.append(t)
    return out


_CHUNK = 100                                          # songs per Subsonic call (each is a query parameter of the URL)
_ADD_LOCKS: dict[str, threading.Lock] = {}
_ADD_LOCKS_GUARD = threading.Lock()


def _add_lock(playlist_id: str) -> threading.Lock:
    """One lock per playlist: two adds at once (double click, two devices) must not both pass the duplicate check."""
    with _ADD_LOCKS_GUARD:
        return _ADD_LOCKS.setdefault(playlist_id, threading.Lock())


def _append(creds: tuple, playlist_id: str, ids: List[str]) -> None:
    for i in range(0, len(ids), _CHUNK):
        navidrome_client.add_to_playlist(*creds, playlist_id, ids[i:i + _CHUNK])


def _save_local(criteria: Criteria, name: str, comment: str, public: bool, navidrome_id: str = "",
                reason: str = "app_only", detail: str = "") -> dict:
    """Write the local copy; a disk problem is reported in the result instead of failing the playlist save."""
    try:
        return local_playlists.save(criteria, name, comment, public, navidrome_id, reason, detail)
    except OSError as e:
        return {"error": str(e), "dropped": len(local_playlists.app_only_conditions(criteria)), "reason": reason}


def _rejected(e: navidrome_native.NavidromeNativeError) -> bool:
    """Navidrome answered and refused the rules (not a network, login or missing-playlist problem)."""
    return getattr(e, "status", 0) in (400, 422)


def _refused(copy: dict, e: Exception) -> HTTPException:
    where = f" A local copy was saved on the Blackcoat machine: {copy['path']}" if copy.get("path") else " The local copy could not be written either."
    return HTTPException(status_code=422, detail=f"Navidrome refused these rules ({e}).{where}")


def _criteria_wire(rules: Optional[dict]) -> Optional[dict]:
    if not rules:
        return None
    try:
        return nsp.from_rules(rules).to_wire()
    except (ValueError, ValidationError):
        return None


class PlaylistCreate(BaseModel):
    name: str
    comment: str = ""
    public: bool = False
    criteria: Optional[dict] = None
    track_ids: Optional[List[str]] = None      # regular playlist only: songs to start with (repeats are dropped)
    standard_copy: Optional[str] = None        # smart playlist only: name of a regular playlist to ALSO create from today's matches


class PlaylistTracks(BaseModel):
    track_ids: List[str]


class PlaylistRemoveItem(BaseModel):
    position: int          # 0-based place in the playlist, as get_playlist reports it (`playlist_position`)
    track_id: str          # the song expected there: a playlist that changed meanwhile is refused, not edited blindly


class PlaylistRemove(BaseModel):
    items: List[PlaylistRemoveItem]


class PlaylistUpdate(BaseModel):
    name: Optional[str] = None
    comment: Optional[str] = None
    public: Optional[bool] = None
    criteria: Optional[dict] = None


def _saved(config: dict, rec: dict) -> dict:
    """Response after a create or an update: wait for Navidrome to evaluate smart rules, then report what a client sees."""
    creds = _creds(config)
    pending = False
    count = 0
    if rec["smart"]:
        try:
            entries, rec, pending = navidrome_native.ensure_evaluated(*creds, rec["id"])
        except (navidrome_native.NavidromeNativeError, navidrome_client.NavidromeError) as e:
            raise _native_http(e) if isinstance(e, navidrome_native.NavidromeNativeError) else HTTPException(status_code=400, detail=str(e))
        count = len(entries)
    return {"playlist": _summary_native(rec, count, _me(config)), "track_count": count, "evaluation_pending": pending,
            "criteria": _criteria_wire(rec["rules"])}


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get("")
def list_playlists():
    """Every playlist the account can see: its own (private and public) and other users' public ones.
    Counts and durations come from Subsonic (what clients can play); the native record adds `public` and `smart`."""
    config = load_config()
    try:
        raw = navidrome_client.get_playlists(*_creds(config))
    except navidrome_client.NavidromeError as e:
        raise HTTPException(status_code=400, detail=str(e))
    types_known = True
    try:
        native = {p["id"]: p for p in navidrome_native.list_playlists(*_creds(config))}
    except navidrome_native.NavidromeNativeError:
        native, types_known = {}, False          # flags unavailable: still list the playlists (public as Subsonic reports it, none static or smart)
    me = _me(config)
    items = [_summary(p, native.get(p.get("id")), me) for p in raw]
    items.sort(key=lambda p: p["name"].lower())
    return {"playlists": items, "types_known": types_known}


def _local_ids(config: dict, data: dict) -> List[str]:
    """Tracks a local copy holds today: its full criteria (Country and Area included) evaluated on the library cache."""
    try:
        return _dedupe(navidrome_reader.query_playlist_track_ids(config, Criteria.from_wire(data.get("criteria") or {})))
    except (ValidationError, navidrome_reader.NavidromeReaderError):
        return []


def _local_summary(d: dict, count: int) -> dict:
    return {"id": "local:" + d["file"], "file": d["file"], "name": d.get("name") or "(unnamed)", "owner": "", "comment": d.get("comment") or "",
            "song_count": count, "duration": 0, "changed": d.get("updated", ""), "public": False, "smart": True, "static": False, "mine": False,
            "local": True, "navidrome_id": d.get("navidrome_id"), "reason": d.get("reason", "")}


@router.get("/local")
def list_local_copies():
    """Local copies of smart playlists whose rules Navidrome could not keep in full (see local_playlists.py), as playlist
    headers with the track count their full rules give today."""
    config = load_config()
    items = []
    for c in local_playlists.list_copies():
        d = local_playlists.read(c["file"])
        if d:
            items.append(_local_summary(d, len(_local_ids(config, d))))
    items.sort(key=lambda p: p["name"].lower())
    return {"folder": str(local_playlists.LOCAL_DIR.resolve()), "playlists": items}


@router.get("/local/{file}")
def get_local_copy(file: str):
    """One local copy opened like a playlist: header, its rules and the tracks they match now (evaluated here, with
    Country / Area). `rules_editable` is true when the Navidrome playlist it belongs to exists to save the edit to."""
    config = load_config()
    d = local_playlists.read(file)
    if not d:
        raise HTTPException(status_code=404, detail="Local playlist not found")
    ids = _local_ids(config, d)
    by_id = {t["id"]: t for t in navidrome_reader.get_tracks_by_ids(config, ids)}
    tracks = [by_id[i] for i in ids if i in by_id]
    nid = d.get("navidrome_id")
    exists = False
    if nid:
        try:
            navidrome_native.get_playlist(*_creds(config), nid)
            exists = True
        except navidrome_native.NavidromeNativeError:
            exists = False
    return {"playlist": _local_summary(d, len(ids)), "tracks": tracks, "missing": len(ids) - len(tracks),
            "criteria": d.get("criteria"), "rules_editable": exists, "navidrome_exists": exists}


@router.delete("/local/{file}")
def delete_local_copy(file: str):
    if not local_playlists.delete(file):
        raise HTTPException(status_code=404, detail="Local playlist not found")
    return {"deleted": file}


# ---------------------------------------------------------------------------
# Playlist pictures (app/playlist_images.py). Declared before the /{playlist_id} routes so "images" is not read as an id.
# ---------------------------------------------------------------------------

class ImageFolder(BaseModel):
    path: str = ""


class ImageSet(BaseModel):
    url: Optional[str] = None       # download this address into the image folder and use it
    file: Optional[str] = None      # use this picture of the image folder (path relative to it, e.g. "cats/tabby.png")
    subfolder: str = ""             # where a downloaded picture is saved (relative to the image folder)


class PlaylistOrder(BaseModel):
    ids: List[str] = []


@router.get("/order")
def get_order():
    """Card order of the Playlists tab (playlist ids); empty = by name."""
    return {"ids": playlist_order.get()}


@router.put("/order")
def put_order(body: PlaylistOrder):
    return {"ids": playlist_order.put(body.ids)}


@router.delete("/order")
def reset_order():
    playlist_order.reset()
    return {"ids": []}


@router.get("/images")
def list_images(sub: str = ""):
    """The image folder: its subfolders and pictures at one level (`sub` is relative to the folder, "" = top).
    Files are served by /images/file/{path}."""
    config = load_config()
    d = playlist_images.folder(config)
    listing = playlist_images.list_dir(sub, config)
    if listing is None:
        if sub:
            raise HTTPException(status_code=404, detail="That folder is not in the image folder")
        listing = {"sub": "", "parent": None, "folders": [], "images": []}
    return {"folder": str(d), "is_default": playlist_images.is_default(config), "exists": d.is_dir(), **listing}


@router.put("/images/folder")
def set_image_folder(body: ImageFolder):
    """Choose the image folder (created when missing). An empty path goes back to the default."""
    config = load_config()
    path = body.path.strip()
    if path:
        try:
            Path(path).mkdir(parents=True, exist_ok=True)
        except OSError as e:
            raise HTTPException(status_code=422, detail=f"That folder cannot be used: {e}")
    config["playlist_image_dir"] = path
    save_config(config)
    return list_images("")


@router.get("/images/file/{name:path}")
def image_file(name: str):
    p = playlist_images.file_path(name)
    if p is None:
        raise HTTPException(status_code=404, detail="Image not found")
    return FileResponse(p, headers={"Cache-Control": "private, max-age=3600"})


def _image_target(config: dict, playlist_id: str) -> bool:
    """Check the playlist may get a picture. True for a regular or smart playlist of Navidrome, False for a local copy."""
    if playlist_id.startswith("local:"):
        if not local_playlists.read(playlist_id[6:]):
            raise HTTPException(status_code=404, detail="Local playlist not found")
        return False
    try:
        rec = navidrome_native.get_playlist(*_creds(config), playlist_id)
    except navidrome_native.NavidromeNativeError as e:
        raise _native_http(e)
    if rec["owner"].strip().lower() != _me(config):
        raise HTTPException(status_code=403, detail="That playlist belongs to another user")
    return True


_CTYPE = {".jpg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp"}


def _use_image(config: dict, playlist_id: str, name: str, in_navidrome: bool) -> dict:
    path = playlist_images.file_path(name, config)
    if path is None:
        raise HTTPException(status_code=404, detail="Image not found in the image folder")
    playlist_images.assign(playlist_id, name, config)
    sent = False
    if in_navidrome:
        sent = navidrome_native.upload_playlist_image(*_creds(config), playlist_id, path.read_bytes(), path.name, _CTYPE.get(path.suffix.lower(), "image/jpeg"))
    return {"image": {"name": name}, "navidrome_uploaded": sent}


@router.post("/{playlist_id}/image")
def set_playlist_image(playlist_id: str, body: ImageSet):
    config = load_config()
    in_navidrome = _image_target(config, playlist_id)
    try:
        if body.url:
            data, hint = playlist_images.download(body.url)
            name = playlist_images.save_bytes(data, hint, config, body.subfolder)
        elif body.file:
            name = body.file
        else:
            raise HTTPException(status_code=422, detail="Give an address or a file of the image folder")
    except playlist_images.ImageError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _use_image(config, playlist_id, name, in_navidrome)


@router.post("/{playlist_id}/image/upload")
async def upload_playlist_image(playlist_id: str, request: Request, filename: str = "", subfolder: str = ""):
    """A picture chosen on the user's own device: the raw file is the request body. It is saved in the image folder."""
    config = load_config()
    in_navidrome = _image_target(config, playlist_id)
    data = await request.body()
    try:
        name = playlist_images.save_bytes(data, filename, config, subfolder)
    except playlist_images.ImageError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _use_image(config, playlist_id, name, in_navidrome)


@router.delete("/{playlist_id}/image")
def remove_playlist_image(playlist_id: str):
    """Back to the generated cover. The file stays in the image folder."""
    config = load_config()
    in_navidrome = _image_target(config, playlist_id)
    had = playlist_images.clear(playlist_id)
    if in_navidrome:
        navidrome_native.delete_playlist_image(*_creds(config), playlist_id)
    return {"removed": had}


@router.post("")
def create_playlist(body: PlaylistCreate):
    """Create a playlist. With `criteria` it is a smart playlist (rules built by the criteria model); without, a regular
    one, optionally filled with `track_ids`. A smart playlist can also ask (`standard_copy`) for a regular playlist made
    from the tracks its rules match right now. Rules Navidrome cannot keep (Country, Area) are written to a local copy
    on this machine and reported in `local_copy`."""
    config = load_config()
    creds = _creds(config)
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="A playlist needs a name")
    comment = body.comment.strip()

    if body.criteria is None:
        ids = _dedupe(body.track_ids or [])
        try:
            rec = navidrome_native.create_playlist(*creds, name, comment, body.public, None)
        except navidrome_native.NavidromeNativeError as e:
            raise _native_http(e)
        if ids:
            try:
                _append(creds, rec["id"], ids)
            except navidrome_client.NavidromeError as e:
                try:
                    navidrome_native.delete_playlist(*creds, rec["id"])      # no half-made playlist left behind
                except navidrome_native.NavidromeNativeError:
                    pass
                raise HTTPException(status_code=400, detail=str(e))
        return {"playlist": _summary_native(rec, len(ids), _me(config)), "track_count": len(ids),
                "skipped": len(body.track_ids or []) - len(ids), "evaluation_pending": False, "criteria": None}

    criteria, rules, snapshot = _parse(config, body.criteria)
    try:
        rec = navidrome_native.create_playlist(*creds, name, comment, body.public, rules)
    except navidrome_native.NavidromeNativeError as e:
        if _rejected(e):
            raise _refused(_save_local(criteria, name, comment, body.public, reason="rejected", detail=str(e)), e)
        raise _native_http(e)
    out = _saved(config, rec)
    if local_playlists.app_only_conditions(criteria):
        out["local_copy"] = _save_local(criteria, name, comment, body.public, rec["id"])
    if snapshot:
        out["region_snapshot"] = snapshot
    copy_name = (body.standard_copy or "").strip()
    if copy_name:
        try:
            ids = _dedupe(navidrome_reader.query_playlist_track_ids(config, criteria))
            if not ids:
                out["standard_error"] = "No track matches right now, so no standard playlist was made."
            else:
                std = navidrome_native.create_playlist(*creds, copy_name, comment, body.public, None)
                try:
                    _append(creds, std["id"], ids)
                except navidrome_client.NavidromeError:
                    try:
                        navidrome_native.delete_playlist(*creds, std["id"])
                    except navidrome_native.NavidromeNativeError:
                        pass
                    raise
                out["standard"] = {"playlist": _summary_native(std, len(ids), _me(config)), "track_count": len(ids)}
        except (navidrome_native.NavidromeNativeError, navidrome_client.NavidromeError, navidrome_reader.NavidromeReaderError) as e:
            out["standard_error"] = str(e) or "The standard playlist could not be made."
    return out


@router.put("/{playlist_id}")
def update_playlist(playlist_id: str, body: PlaylistUpdate):
    """Change name, comment, visibility and/or rules. Fields left out keep their current value (the full set is
    always sent to Navidrome, which blanks omitted fields on older versions)."""
    config = load_config()
    creds = _creds(config)
    try:
        current = navidrome_native.get_playlist(*creds, playlist_id)
    except navidrome_native.NavidromeNativeError as e:
        raise _native_http(e)
    name = current["name"] if body.name is None else body.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="A playlist needs a name")
    comment = current["comment"] if body.comment is None else body.comment.strip()
    public = current["public"] if body.public is None else body.public
    rules = None
    criteria = None
    snapshot = 0
    if body.criteria is not None:
        if not current["smart"]:
            raise HTTPException(status_code=400, detail="Rules can only be set on a smart playlist")
        criteria, rules, snapshot = _parse(config, body.criteria)
    try:
        rec = navidrome_native.update_playlist(*creds, playlist_id, name, comment, public, rules)
    except navidrome_native.NavidromeNativeError as e:
        if rules is not None and _rejected(e):
            raise _refused(_save_local(criteria, name, comment, public, playlist_id, reason="rejected", detail=str(e)), e)
        raise _native_http(e)
    if rules is None:
        return {"playlist": _summary_native(rec, 0, _me(config)), "track_count": None, "evaluation_pending": False, "criteria": _criteria_wire(rec["rules"])}
    out = _saved(config, rec)
    if local_playlists.app_only_conditions(criteria):
        out["local_copy"] = _save_local(criteria, name, comment, public, playlist_id)
        if snapshot:
            out["region_snapshot"] = snapshot
    else:
        local_playlists.remove(playlist_id)       # everything fits in Navidrome now: the copy is redundant
    return out


@router.post("/{playlist_id}/tracks")
def add_tracks(playlist_id: str, body: PlaylistTracks):
    """Append tracks to the end of one of the account's own regular playlists (smart playlists fill themselves;
    other users' playlists are read-only)."""
    config = load_config()
    creds = _creds(config)
    ids = [t for t in body.track_ids if t]
    if not ids:
        raise HTTPException(status_code=422, detail="No tracks to add")
    try:
        rec = navidrome_native.get_playlist(*creds, playlist_id)
    except navidrome_native.NavidromeNativeError as e:
        raise _native_http(e)
    if rec["smart"]:
        raise HTTPException(status_code=400, detail="A smart playlist fills itself from its rules; tracks cannot be added by hand")
    if rec["owner"].strip().lower() != _me(config):
        raise HTTPException(status_code=403, detail="That playlist belongs to another user")
    # Duplicates are refused: a song already in the playlist (or repeated in this request) is skipped, the rest is added.
    # The check and the add run under one lock per playlist, so two simultaneous adds cannot both pass the check.
    with _add_lock(playlist_id):
        try:
            present = {e.get("id") for e in (navidrome_client.get_playlist(*creds, playlist_id).get("entry", []) or [])}
        except navidrome_client.NavidromeError as e:
            raise HTTPException(status_code=400, detail=str(e))
        fresh = [t for t in _dedupe(ids) if t not in present]
        skipped = len(ids) - len(fresh)
        if not fresh:
            raise HTTPException(status_code=409, detail=f"Already in “{rec['name']}”." if len(ids) == 1 else f"All of those tracks are already in “{rec['name']}”.")
        try:
            _append(creds, playlist_id, fresh)
        except navidrome_client.NavidromeError as e:
            raise HTTPException(status_code=400, detail=str(e))
    return {"playlist_id": playlist_id, "name": rec["name"], "added": len(fresh), "skipped": skipped}


@router.post("/{playlist_id}/tracks/remove")
def remove_tracks(playlist_id: str, body: PlaylistRemove):
    """Remove tracks from one of the account's own regular playlists. Each item names a position AND the song that
    must be there, so a playlist edited elsewhere since it was loaded is refused (409) instead of losing the wrong track."""
    config = load_config()
    creds = _creds(config)
    positions = sorted({i.position for i in body.items})
    if not body.items or positions[0] < 0:
        raise HTTPException(status_code=422, detail="No tracks to remove")
    try:
        rec = navidrome_native.get_playlist(*creds, playlist_id)
    except navidrome_native.NavidromeNativeError as e:
        raise _native_http(e)
    if rec["smart"]:
        raise HTTPException(status_code=400, detail="A smart playlist fills itself from its rules; change the rules instead")
    if rec["owner"].strip().lower() != _me(config):
        raise HTTPException(status_code=403, detail="That playlist belongs to another user")
    try:
        entries = navidrome_client.get_playlist(*creds, playlist_id).get("entry", []) or []
    except navidrome_client.NavidromeError as e:
        raise HTTPException(status_code=400, detail=str(e))
    for item in body.items:
        if item.position >= len(entries) or entries[item.position].get("id") != item.track_id:
            raise HTTPException(status_code=409, detail="The playlist changed since it was loaded. Reload it and try again.")
    try:
        navidrome_client.remove_from_playlist(*creds, playlist_id, positions)
    except navidrome_client.NavidromeError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"playlist_id": playlist_id, "name": rec["name"], "removed": len(positions), "track_count": len(entries) - len(positions)}


@router.delete("/{playlist_id}")
def delete_playlist(playlist_id: str):
    config = load_config()
    try:
        navidrome_native.delete_playlist(*_creds(config), playlist_id)
    except navidrome_native.NavidromeNativeError as e:
        raise _native_http(e)
    playlist_images.clear(playlist_id)
    return {"deleted": playlist_id}


@router.get("/{playlist_id}/cover")
def playlist_cover(playlist_id: str, size: int = Query(300, ge=32, le=1200)):
    """Playlist cover (Navidrome builds one from the tracks' art, id `pl-<id>`), proxied so credentials stay
    on the server. 404 when there is none; the browser then keeps its placeholder tile."""
    config = load_config()
    own = playlist_images.assigned_path(playlist_id)        # a picture chosen here wins over Navidrome's generated cover
    if own is not None:
        body, content_type = playlist_images.render(own, size)
        return Response(content=body, media_type=content_type, headers={"Cache-Control": "private, max-age=86400"})
    if playlist_id.startswith("local:"):
        raise HTTPException(status_code=404, detail="No cover")
    try:
        body, content_type = navidrome_client.get_cover_art(*_creds(config), f"pl-{playlist_id}", size=size)
    except navidrome_client.NavidromeError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    return Response(content=body, media_type=content_type, headers={"Cache-Control": "private, max-age=86400"})


@router.get("/{playlist_id}")
def get_playlist(playlist_id: str):
    """Playlist header + its tracks in playlist order. For a smart playlist the response also carries `criteria`
    (the rules in the app's own model, null if they cannot be read) and `rules_editable`.

    Tracks are the library-cache versions (same dicts as /api/tracks) so the shared player, favorites and
    rating controls work on them unchanged. Entries the cache doesn't know (added since the last library
    reload) can't be streamed through /api/tracks/{id}/stream, so they are counted in `missing` instead."""
    config = load_config()
    try:
        raw = navidrome_client.get_playlist(*_creds(config), playlist_id)
    except navidrome_client.NavidromeError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not raw:
        raise HTTPException(status_code=404, detail="Playlist not found")
    try:
        native = navidrome_native.get_playlist(*_creds(config), playlist_id)
    except navidrome_native.NavidromeNativeError:
        native = None
    placed = [(pos, e["id"]) for pos, e in enumerate(raw.get("entry", []) or []) if e.get("id")]
    ids = [i for _pos, i in placed]
    by_id = {t["id"]: t for t in navidrome_reader.get_tracks_by_ids(config, ids)}
    # `playlist_position` is the entry's place in the playlist (what removing a track names); it differs from the
    # row number when entries missing from the library cache are skipped.
    tracks = [{**by_id[i], "playlist_position": pos} for pos, i in placed if i in by_id]
    rules = native["rules"] if native else None
    return {"playlist": _summary(raw, native, _me(config)), "tracks": tracks, "missing": len(ids) - len(tracks),
            "criteria": _criteria_wire(rules),
            # False when the rules can be shown but not edited rule by rule (a top-level `any`)
            "rules_editable": bool(rules) and not nsp.is_top_level_any(rules)}
