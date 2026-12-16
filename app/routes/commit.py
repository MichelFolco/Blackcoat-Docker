from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Dict, List

from .. import beets_lock, mutagen_writer, navidrome_client, navidrome_reader
from ..library_sync import sync as library_sync
from ..config import load_config

router = APIRouter(prefix="/api", tags=["commit"])


class TrackDiff(BaseModel):
    # str, not int: Navidrome ids are opaque strings (MD5/UUID), not beets'
    # integer primary keys. See navidrome_reader.py's module docstring.
    track_id: str
    add: List[str] = []
    remove: List[str] = []
    tags: Dict[str, str] = {}


class CommitPayload(BaseModel):
    changes: List[TrackDiff]


@router.post("/tracks/commit")
def commit_changes(payload: CommitPayload):
    config = load_config()
    music_root = config["music_root"]
    backup_root = config["backup_root"]

    if not (music_root and backup_root):
        raise HTTPException(
            status_code=400,
            detail="Music root and backup folder must both be configured in Settings first.",
        )

    if not payload.changes:
        return {"results": []}

    # Declare the files this commit will write. If a beets job (import, NO
    # MATCH, re-identify) is working on any of them the commit is refused
    # up front; beets would otherwise rewrite the tags or its own database
    # underneath us. Files beets is not touching are never blocked.
    try:
        with beets_lock.writing(_write_paths(config, [c.track_id for c in payload.changes])):
            return _commit(config, payload, music_root, backup_root)
    except beets_lock.BeetBusyError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e


def _write_paths(config: dict, track_ids: List[str]) -> List[str]:
    paths: List[str] = []
    for track_id in track_ids:
        try:
            path = navidrome_reader.get_track_path(config, track_id)
        except Exception:  # noqa: BLE001 - the commit itself reports a missing cache or track
            continue
        if path:
            paths.append(path)
    return paths


def _commit(config: dict, payload: CommitPayload, music_root: str, backup_root: str) -> dict:
    track_ids = [c.track_id for c in payload.changes]
    try:
        tracks_by_id: Dict[str, dict] = {
            t["id"]: t for t in navidrome_reader.get_tracks_by_ids(config, track_ids)
        }
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    results = []
    genre_updates: Dict[str, List[str]] = {}
    field_updates: Dict[str, Dict[str, str]] = {}
    for change in payload.changes:
        track = tracks_by_id.get(change.track_id)
        if not track:
            results.append(
                {"id": change.track_id, "success": False, "error": "Track not found in Navidrome library"}
            )
            continue

        # mutagen_writer.commit_track() resolves track["path"] against
        # music_root itself, but its resolver is only a defensive fallback
        # for an already-relative path (see resolve_source_path's
        # docstring) — the primary contract as of this phase is to hand it
        # an already-resolved absolute path, since that resolver doesn't do
        # the slash-normalization navidrome_reader's own _resolve_path does
        # (Navidrome can report forward-slash-relative paths even on a
        # Windows MusicFolder). get_track_path() does that normalization,
        # so it's used here and substituted onto the track dict — an
        # absolute path passed as track["path"] makes mutagen_writer's own
        # `music_root / path` join a no-op (pathlib's `/` returns the
        # right-hand side unchanged when it's already absolute), so nothing
        # is resolved twice.
        resolved_path = navidrome_reader.get_track_path(config, change.track_id)
        track_for_write = dict(track, path=resolved_path or track["path"])

        # Genres are case-insensitive and shown with capitalized words: an added genre takes the library's existing
        # spelling (any case) or, if it is new, the capitalized form. That is what gets written to the file.
        change.add = [navidrome_reader.canonical_genre(g) for g in change.add if (g or "").strip()]

        tag_updates = {
            k: v for k, v in change.tags.items()
            if k in mutagen_writer.EDITABLE_TAG_KEYS
        }
        result = mutagen_writer.commit_track_edits(
            track_for_write, change.add, change.remove, tag_updates, music_root, backup_root
        )
        results.append(result)
        if result.get("genres") is not None:
            genre_updates[change.track_id] = result["genres"]
        if result.get("results"):
            cache_patch = {}
            field_map = {"title": "track", "artist": "artist", "album": "album"}
            for key, cache_key in field_map.items():
                if result["results"].get(key) is True and key in tag_updates:
                    cache_patch[cache_key] = tag_updates[key]
            if cache_patch:
                field_updates[change.track_id] = cache_patch

    # Reflect successful edits in the in-memory cache right away, rather
    # than waiting on Navidrome's own rescan plus the next full
    # refresh_cache() call — see navidrome_reader.update_cached_genres().
    if genre_updates:
        navidrome_reader.update_cached_genres(genre_updates)
    if field_updates:
        navidrome_reader.update_cached_tracks_fields(field_updates)   # one pass for all of them

    navidrome_scan = None
    if config.get("navidrome_auto_scan") and any(r.get("success") for r in results):
        # Best-effort: a scan-trigger failure shouldn't make an otherwise
        # successful commit look like it failed. Surface it separately so
        # the frontend can note it without alarming the user about their files.
        try:
            navidrome_scan = navidrome_client.trigger_scan(
                config.get("navidrome_url", ""),
                config.get("navidrome_username", ""),
                config.get("navidrome_password", ""),
                full=bool(config.get("navidrome_full_scan")),
            )
            navidrome_scan["triggered"] = True
            library_sync.nudge()
        except navidrome_client.NavidromeError as e:
            navidrome_scan = {"triggered": False, "error": str(e)}

    return {"results": results, "navidrome_scan": navidrome_scan}
