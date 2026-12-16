"""The one seam between the downloads package and the rest of Blackcoat:
what to do after beets changed files in the library.

Kept separate so the package does not import Navidrome modules anywhere else.
"""
from __future__ import annotations

import logging

from .. import mutagen_writer, navidrome_client, navidrome_reader
from ..library_sync import sync as library_sync
from ..config import load_config

logger = logging.getLogger(__name__)


def after_library_change(force: bool = False) -> dict:
    """Asks Navidrome to rescan, if auto-scan is on in Settings, or whatever the setting says when `force` is set
    (an identify run rewrote tags in place: the library cannot show the result without a scan).

    Best-effort, like the commit pipeline: a failed scan trigger must not make
    a finished beets job look failed. The library cache is NOT reloaded here:
    Navidrome scans asynchronously, so a reload right now would read the old
    data; library_sync reloads it once the scan has finished. The returned dict goes out as the
    `library_changed` event.
    """
    config = load_config()
    if not force and not config.get("navidrome_auto_scan"):
        return {"triggered": False, "reason": "auto-scan is off"}
    try:
        info = navidrome_client.trigger_scan(
            config.get("navidrome_url", ""),
            config.get("navidrome_username", ""),
            config.get("navidrome_password", ""),
            full=bool(config.get("navidrome_full_scan")),
        )
        info = dict(info or {})
        info["triggered"] = True
        library_sync.nudge()    # reload the cache as soon as the scan is done
        return info
    except navidrome_client.NavidromeError as e:
        logger.warning("Navidrome scan after a beets job failed: %s", e)
        return {"triggered": False, "error": str(e)}


def library_state() -> dict:
    """{stamp, refreshing}: lets a client that (re)connects tell whether it missed a library reload."""
    return {"library_stamp": library_sync.stamp, "library_refreshing": library_sync.refreshing}


class HostError(Exception):
    """Something Blackcoat itself could not do (Navidrome unreachable, no backup folder...)."""


def resolve_tracks(track_ids: list) -> list:
    """Navidrome track ids -> [{id, path, title, artist, album, album_id}], with each path made absolute the
    same way the commit pipeline does. Unknown ids are left out."""
    config = load_config()
    try:
        tracks = navidrome_reader.get_tracks_by_ids(config, list(track_ids))
    except navidrome_reader.NavidromeReaderError as e:
        raise HostError(str(e)) from e
    out = []
    for t in tracks:
        try:
            path = navidrome_reader.get_track_path(config, t["id"])
        except Exception:  # noqa: BLE001 - a track without a usable path cannot be identified
            path = None
        if path:
            out.append({"id": t["id"], "path": path, "title": t.get("track", ""), "artist": t.get("artist", ""),
                        "album": t.get("album", ""), "album_id": t.get("album_id", "")})
    return out


def tracks_of_albums(album_ids: list) -> list:
    """Navidrome album ids -> the ids of every track in them (from the library cache)."""
    wanted = {str(a) for a in album_ids if a}
    if not wanted:
        return []
    try:
        return [t["id"] for t in navidrome_reader.get_all_tracks(load_config()) if str(t.get("album_id") or "") in wanted]
    except navidrome_reader.NavidromeReaderError as e:
        raise HostError(str(e)) from e


def read_genres(path: str) -> list:
    return mutagen_writer.read_genres(path)


def restore_genres(track_id: str, path: str, genres: list) -> None:
    """Write `genres` back into the file (after a backup, like every other tag write) and into the cache."""
    config = load_config()
    music_root, backup_root = config.get("music_root") or "", config.get("backup_root") or ""
    if not backup_root:
        raise HostError("No backup folder is configured in Settings, so the old genres cannot be restored safely.")
    mutagen_writer.backup_file(path, music_root, backup_root)
    mutagen_writer.write_genres(path, list(genres))
    if track_id:
        navidrome_reader.update_cached_genres({track_id: list(genres)})
