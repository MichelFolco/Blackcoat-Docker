from __future__ import annotations

import os
import shutil
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from typing import List

from .. import validators
from ..beets_config import BeetsConfigError, add_to_global_ignorelist
from ..config import DEFAULT_CONFIG, load_config, save_config

router = APIRouter(prefix="/api/settings", tags=["settings"])


class SettingsPayload(BaseModel):
    music_root: str = ""
    backup_root: str = ""
    extensions: List[str] = DEFAULT_CONFIG["extensions"]
    navidrome_url: str = Field(min_length=1)
    navidrome_username: str = Field(min_length=1)
    navidrome_password: str = Field(min_length=1)
    navidrome_db_path: str = ""
    lastfm_api_key: str = ""
    fanart_api_key: str = ""
    fanart_client_key: str = ""
    audiomuse_api_token: str = ""
    listenbrainz_enabled: bool = False
    listenbrainz_token: str = ""
    navidrome_auto_scan: bool = False
    navidrome_full_scan: bool = False
    rule_list_backup_default: bool = True
    discovery_artist_min_tracks: int = Field(default=DEFAULT_CONFIG["discovery_artist_min_tracks"], ge=0)
    discovery_album_min_tracks: int = Field(default=DEFAULT_CONFIG["discovery_album_min_tracks"], ge=0)


@router.get("")
def get_settings():
    return load_config()


@router.post("")
def update_settings(payload: SettingsPayload):
    data = payload.model_dump()
    # save_config rewrites the whole file, so sections this form does not
    # own would vanish. `downloads` belongs to app/downloads/settings.py.
    downloads = load_config().get("downloads")
    if downloads is not None:
        data["downloads"] = downloads
    # Same for the playlist image folder: it is set from the playlist picture dialog, not from this form.
    data["playlist_image_dir"] = load_config().get("playlist_image_dir", "")
    # The AudioMuse address has no field on this form (config.json only).
    if load_config().get("audiomuse_url"):
        data["audiomuse_url"] = load_config()["audiomuse_url"]
    # And the Auto DJ choices, which belong to the panel on the queue.
    old = load_config()
    data.update({k: old[k] for k in ("dj_provider", "dj_choice", "dj_preference", "dj_favorite", "dj_unplayed", "dj_strength", "dj_weights", "dj_batch") if k in old})
    return save_config(data)


@router.post("/validate")
def validate_settings(payload: SettingsPayload):
    return {
        "music_root": validators.validate_music_root(payload.music_root),
        "backup_root": validators.validate_backup_root(payload.backup_root),
    }


@router.get("/setup-check")
def setup_check():
    """First-run help: what is set up and what is missing, in plain words. Core items (music folder, Navidrome login and
    database) are `fail` when wrong; the download tools are `warn` because the library side works without them."""
    import importlib.util
    from .. import navidrome_client

    cfg = load_config()
    checks = []

    def add(cid, label, status, detail="", hint=""):
        checks.append({"id": cid, "label": label, "status": status, "detail": detail, "hint": hint})

    root = (cfg.get("music_root") or "").strip()
    if not root:
        add("music_root", "Music folder", "fail", "Not set.", "Enter the folder Navidrome reads your music from (General tab).")
    elif not Path(root).is_dir():
        add("music_root", "Music folder", "fail", f"Folder not found: {root}", "Check the path; it must exist on this computer.")
    else:
        add("music_root", "Music folder", "ok", root)

    url = (cfg.get("navidrome_url") or "").strip()
    user = (cfg.get("navidrome_username") or "").strip()
    pwd = cfg.get("navidrome_password") or ""
    if not (url and user and pwd):
        add("navidrome", "Navidrome login", "fail", "URL, username or password missing.", "Fill them in (General tab) and press Test.")
    else:
        try:
            navidrome_client._call(url, "ping", user, pwd)
            version = None
            try:
                version = navidrome_client.get_server_version(url, user, pwd)
            except Exception:
                pass
            add("navidrome", "Navidrome login", "ok", f"Connected to {url}" + (f" (Navidrome {'.'.join(str(n) for n in version)})" if version else ""))
        except Exception as e:
            add("navidrome", "Navidrome login", "fail", str(e), "Is Navidrome running? Is the URL (default http://127.0.0.1:4533) and the login right?")

    db = (cfg.get("navidrome_db_path") or "").strip()
    if not db:
        add("navidrome_db", "Navidrome database", "fail", "Path not set.", "Point it at navidrome.db inside Navidrome's data folder (see README).")
    elif not Path(db).is_file():
        add("navidrome_db", "Navidrome database", "fail", f"File not found: {db}", "Check the path to navidrome.db.")
    elif not os.access(db, os.R_OK):
        add("navidrome_db", "Navidrome database", "fail", "The file exists but cannot be read.", "Run Blackcoat as the same Windows user that can open that folder.")
    else:
        add("navidrome_db", "Navidrome database", "ok", db)

    if importlib.util.find_spec("yt_dlp"):
        try:
            import yt_dlp
            add("yt_dlp", "yt-dlp (Downloads)", "ok", f"Version {getattr(yt_dlp.version, '__version__', 'unknown')}")
        except Exception:
            add("yt_dlp", "yt-dlp (Downloads)", "ok", "Installed")
    else:
        add("yt_dlp", "yt-dlp (Downloads)", "warn", "Not installed.", "Rebuild with: docker compose up -d --build")

    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg:
        add("ffmpeg", "ffmpeg (Downloads, loudness)", "ok", ffmpeg)
    else:
        add("ffmpeg", "ffmpeg (Downloads, loudness)", "warn", "Not found on PATH. Without it the Downloads tab cannot convert audio and the player normalizes with its older live meter.", "Install it (README), then restart Blackcoat from the tray icon.")

    beet = ((cfg.get("downloads") or {}).get("beet_command") or "beet").strip()
    found = shutil.which(beet) or (beet if Path(beet).is_file() else "")
    if found:
        add("beets", "beets (Auto ID)", "ok", found)
    else:
        add("beets", "beets (Auto ID)", "warn", f"Command not found: {beet}", "Only needed for Auto ID after downloads. Rebuild with: docker compose up -d --build")

    return {"checks": checks, "ready": all(c["status"] != "fail" for c in checks)}


class LastgenreIgnorePayload(BaseModel):
    genres: List[str]


@router.post("/lastgenre-ignore")
def add_lastgenre_ignore(payload: LastgenreIgnorePayload):
    if not payload.genres:
        raise HTTPException(status_code=400, detail="No genres provided.")
    # The Auto ID config from the Beets tab when set, else beets' own default location.
    from ..beets_config_store import resolve_paths
    from ..downloads import settings as downloads_settings
    path = resolve_paths(downloads_settings.get_beets_settings())["intake"]
    try:
        return add_to_global_ignorelist(payload.genres, path)
    except BeetsConfigError as e:
        raise HTTPException(status_code=e.status_code, detail=str(e)) from e


def _configured_backup_root() -> Path:
    backup_root = load_config().get("backup_root") or ""
    if not backup_root:
        raise HTTPException(status_code=400, detail="No backup folder is configured in Settings.")
    p = Path(backup_root)
    if not p.is_dir():
        raise HTTPException(status_code=400, detail="The configured backup folder doesn't exist.")
    return p


@router.get("/backup-info")
def get_backup_info():
    """Total size and file count of the configured backup folder."""
    p = _configured_backup_root()
    size_bytes = 0
    file_count = 0
    for root, _dirs, files in os.walk(p):
        for name in files:
            try:
                size_bytes += (Path(root) / name).stat().st_size
                file_count += 1
            except OSError:
                continue  # file vanished mid-walk, or unreadable — skip it, don't fail the whole count
    return {"size_bytes": size_bytes, "file_count": file_count, "path": str(p)}


@router.post("/backup-delete-all")
def delete_all_backups():
    """Empties the backup folder (deletes its contents, keeps the folder itself).

    This is a one-way door: the backup folder is the only copy of pre-edit
    originals (first-backup-wins — see mutagen_writer.backup_file), so this
    permanently gives up the ability to revert any past commit.
    """
    p = _configured_backup_root()
    freed_bytes = 0
    deleted_count = 0
    for entry in p.iterdir():
        try:
            if entry.is_dir() and not entry.is_symlink():
                for root, _dirs, files in os.walk(entry):
                    for name in files:
                        try:
                            freed_bytes += (Path(root) / name).stat().st_size
                        except OSError:
                            pass
                shutil.rmtree(entry, ignore_errors=True)
            else:
                freed_bytes += entry.stat().st_size
                entry.unlink()
            deleted_count += 1
        except OSError:
            continue  # best-effort — report what actually got removed
    return {"deleted_count": deleted_count, "freed_bytes": freed_bytes}
