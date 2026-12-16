"""HTTP and WebSocket API of the downloads package, all under /api/downloads."""
from __future__ import annotations

import asyncio
import ipaddress
import os
import string
import sys
from typing import Optional

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from .. import beets_lock
from . import album_search, cookies, host, identify, library_ops, nomatch_session, service, settings, skip_notes, stale
from .beets_runner import count_unmatched

router = APIRouter(prefix="/api/downloads", tags=["downloads"])


def _is_loopback(host: str | None) -> bool:
    if not host:
        return False
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _http(e: service.ServiceError) -> HTTPException:
    return HTTPException(status_code=e.status_code, detail=e.detail)


class EnqueueRequest(BaseModel):
    url: str
    save_dir: str = ""
    artist: str = ""      # confirmed in the review dialog; empty = work it out
    album: str = ""
    thumb: str = ""                      # cover shown on the queue card
    replace_matches: list[dict] = []     # "Download and overwrite": the duplicate matches the person was shown (library_ops.find_duplicates)


class DuplicateRequest(BaseModel):
    artist: str = ""
    album: str = ""
    kind: str = "playlist"               # "track" = a single (matched on artist + title)
    tracks: list[str] = []


class OwnedRequest(BaseModel):
    artist: str = ""
    titles: list[str] = []


class PathRequest(BaseModel):
    path: str


class MoveRequest(BaseModel):
    path: str
    artist: str
    album: str
    conflict: str = ""                   # "", "merge" or "overwrite"
    client_id: str = ""


class MatchRequest(BaseModel):
    path: str
    client_id: str = ""


class PreviewRequest(BaseModel):
    url: str


class CookieSettingsRequest(BaseModel):
    cookie_mode: Optional[str] = None
    cookie_browser: Optional[str] = None
    cookie_profile: Optional[str] = None


class CookieFileRequest(BaseModel):
    text: str


class SettingsRequest(BaseModel):
    save_dir: str
    auto_beet_start: bool | None = None
    beet_command: str | None = None
    main_beet_config: str | None = None
    no_match_dir: str | None = None
    no_match_beet_config: str | None = None
    reid_beet_config: str | None = None


class ImportRequest(BaseModel):
    save_dir: str = ""


class FolderRequest(BaseModel):
    folder: str
    client_id: str = ""


class StartRequest(BaseModel):
    client_id: str = ""


class ScanPathsRequest(BaseModel):
    auto_folder: str = ""
    manual_folder: str = ""
    history: list[str] = []


class AnswerRequest(BaseModel):
    text: str
    session_id: str = ""
    client_id: str = ""


class ControlRequest(BaseModel):
    session_id: str = ""
    client_id: str = ""


class IdentifyRequest(BaseModel):
    track_ids: list[str] = []
    album_ids: list[str] = []
    mode: str = ""                  # "track" or "album"; empty picks track for tracks, album for albums
    client_id: str = ""


class GenreDecision(BaseModel):
    action: str                     # "keep" or "overwrite"


def _settings_payload() -> dict:
    return {
        "save_dir": settings.get_save_dir(),
        "auto_beet_start": settings.get_auto_beet_start(),
        **settings.get_beets_settings(),
    }


# ── download jobs ────────────────────────────────────────────────
@router.get("/jobs")
async def get_jobs():
    return service.job_manager.get_state()


@router.post("/jobs")
async def enqueue_job(req: EnqueueRequest):
    url = req.url.strip()
    save_dir = req.save_dir.strip() or settings.get_save_dir()
    if not url or not save_dir:
        raise HTTPException(status_code=400, detail="Missing URL or directory")
    replace = library_ops.replace_spec(req.replace_matches) if req.replace_matches else None
    job = await service.job_manager.enqueue(url, save_dir, req.artist, req.album, replace=replace, thumb=req.thumb.strip()[:600])
    return {"status": "queued", "job_id": job["id"]}


def _ops_http(e: library_ops.OpsError) -> HTTPException:
    return HTTPException(status_code=e.status, detail=e.detail)


@router.post("/duplicates")
async def check_duplicates(req: DuplicateRequest):
    """What the library (and the music folder on disk) already holds for the artist and album, or the single, about to be downloaded."""
    return await asyncio.to_thread(library_ops.find_duplicates, req.artist, req.album, req.kind, req.tracks)


# ── NO MATCH folder: browse, move into the library, match, delete ─────────────────────────────────
@router.get("/nomatch/browse")
async def nomatch_browse(path: str = ""):
    try:
        return await asyncio.to_thread(library_ops.browse, path)
    except library_ops.OpsError as e:
        raise _ops_http(e)


@router.get("/nomatch/describe")
async def nomatch_describe(path: str):
    try:
        return await asyncio.to_thread(library_ops.describe, path)
    except library_ops.OpsError as e:
        raise _ops_http(e)


@router.post("/nomatch/move")
async def nomatch_move(req: MoveRequest):
    """Moves a NO MATCH folder to <music folder>/<Artist>/<Album> and adds it to beets in place, without matching.
    A destination that already exists comes back as {status: "conflict"} until the request names merge or overwrite."""
    try:
        r = await asyncio.to_thread(library_ops.prepare_move, req.path, req.artist, req.album, req.conflict)
    except library_ops.OpsError as e:
        raise _ops_http(e)
    if r["status"] != "moved":
        return r
    r["beets"] = await library_ops.add_in_place(r["dest"], singleton=r["merged"])
    await service._library_changed(source="move")
    try:
        await service.job_manager.refresh_review_status()
    except Exception:  # noqa: BLE001 - the cards catch up on the next event
        pass
    return r


@router.post("/nomatch/delete")
async def nomatch_delete(req: PathRequest):
    try:
        r = await asyncio.to_thread(library_ops.delete_folder, req.path)
    except library_ops.OpsError as e:
        raise _ops_http(e)
    try:
        await service.job_manager.refresh_review_status()
    except Exception:  # noqa: BLE001
        pass
    return r


@router.post("/nomatch/match")
async def nomatch_match(req: MatchRequest):
    """The manual beets review for one folder of the NO MATCH folder (the same session as Review, on that folder only)."""
    try:
        root = library_ops.no_match_root()
        folder = library_ops.resolve(req.path, root)
        return await service.start_nomatch(folder, req.client_id)
    except library_ops.OpsError as e:
        raise _ops_http(e)
    except service.ServiceError as e:
        raise _http(e)


def _cookies_payload(refresh: bool = False) -> dict:
    resolved = cookies.resolve()
    return {
        **settings.get_cookie_settings(),
        "profiles": cookies.discover_profiles(refresh=refresh),
        "browsers": [{"id": k, "label": v, "firefox_family": k in cookies.FIREFOX_FAMILY} for k, v in cookies.BROWSERS.items()],
        "file": cookies.file_status(),
        "active": {"kind": resolved["kind"], "label": resolved["label"]},
        "platform": "windows" if sys.platform.startswith("win") else "mac" if sys.platform == "darwin" else "linux",
    }


@router.get("/cookies")
async def get_cookies(refresh: bool = False):
    """The YouTube login settings, the browser profiles found (and whether each is signed in to YouTube), the saved
    cookies.txt and what downloads use right now."""
    return await asyncio.to_thread(_cookies_payload, refresh)


@router.post("/cookies/settings")
async def set_cookie_settings(req: CookieSettingsRequest):
    if req.cookie_mode is not None and req.cookie_mode not in settings.COOKIE_MODES:
        raise HTTPException(status_code=400, detail="Unknown cookie mode")
    if req.cookie_browser and req.cookie_browser.strip().lower() not in cookies.BROWSERS:
        raise HTTPException(status_code=400, detail="Unknown browser")
    settings.set_cookie_settings(req.model_dump())
    return await asyncio.to_thread(_cookies_payload)


@router.post("/cookies/file")
async def upload_cookie_file(req: CookieFileRequest):
    """Saves a Netscape cookies.txt (exported from a browser) as the app's cookie file."""
    try:
        await asyncio.to_thread(cookies.save_cookie_file, req.text)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return await asyncio.to_thread(_cookies_payload)


@router.delete("/cookies/file")
async def remove_cookie_file():
    await asyncio.to_thread(cookies.delete_cookie_file)
    return await asyncio.to_thread(_cookies_payload)


@router.post("/cookies/test")
async def test_cookies():
    """Loads the current cookie source like a download would (no network) and says if it holds a YouTube login."""
    return await asyncio.to_thread(cookies.test_source)


@router.post("/jobs/preview")
async def preview_job(req: PreviewRequest):
    """Artist, album and track list for a link, for the review dialog shown before a download starts."""
    url = req.url.strip()
    if not url:
        raise HTTPException(status_code=400, detail="Missing URL")
    try:
        return await asyncio.to_thread(service.job_manager.fetch_details, url)
    except Exception as e:  # noqa: BLE001 - yt-dlp raises many types; the dialog shows the message
        raise HTTPException(status_code=422, detail=str(e).replace("ERROR: ", "")[:300])


def _search_http(e: album_search.AlbumSearchError) -> HTTPException:
    return HTTPException(status_code=e.status_code, detail=e.detail)


@router.get("/album-search/artists")
async def album_search_artists(q: str = ""):
    """Artists matching a name on YouTube Music: [{id, name, subscribers, thumb}]."""
    try:
        return {"artists": await asyncio.to_thread(album_search.search_artists, q)}
    except album_search.AlbumSearchError as e:
        raise _search_http(e)


@router.get("/album-search/albums")
async def album_search_albums(artist_id: str):
    """Every album, EP and single of one artist (the `id` from /album-search/artists)."""
    try:
        return await asyncio.to_thread(album_search.artist_albums, artist_id)
    except album_search.AlbumSearchError as e:
        raise _search_http(e)


@router.post("/album-search/owned")
async def album_search_owned(req: OwnedRequest):
    """Which of these album titles the library already holds for the artist: {owned: {title: "exact" | "similar"}}."""
    return {"owned": await asyncio.to_thread(library_ops.owned_albums, req.artist, req.titles)}


@router.get("/album-search/link")
async def album_search_link(album_id: str):
    """The playlist URL to download one album, for the URL box."""
    try:
        return await asyncio.to_thread(album_search.album_link, album_id)
    except album_search.AlbumSearchError as e:
        raise _search_http(e)


@router.post("/jobs/clear")
async def clear_jobs():
    removed = await service.job_manager.clear_completed()
    return {"status": "cleared", "removed": removed}


@router.post("/jobs/load-history")
async def load_history():
    count = await service.job_manager.reload_history()
    return {"status": "loaded", "count": count}


@router.delete("/jobs/{job_id}")
async def delete_job(job_id: str):
    await service.job_manager.delete_job(job_id)
    return {"status": "deleted"}


@router.get("/yt-dlp-version")
async def yt_dlp_version():
    try:
        import yt_dlp
        return {"yt_dlp_version": getattr(yt_dlp.version, "__version__", "unknown")}
    except Exception:
        return {"yt_dlp_version": "not installed"}


# ── settings and folders ─────────────────────────────────────────
@router.get("/settings")
async def get_settings():
    return _settings_payload()


@router.post("/settings")
async def set_settings(req: SettingsRequest):
    settings.set_save_dir(req.save_dir)
    if req.auto_beet_start is not None:
        settings.set_auto_beet_start(req.auto_beet_start)
        if req.auto_beet_start:
            await service.queue_waiting_jobs()      # what finished while it was off is identified now
    beets_values = {
        k: getattr(req, k)
        for k in settings.BEETS_TEXT_KEYS
        if getattr(req, k) is not None
    }
    if beets_values:
        settings.set_beets_settings(beets_values)
    return _settings_payload()


@router.get("/browse-folder")
async def browse_folder(request: Request, mode: str = "auto"):
    # The dialog opens on the machine running the server. For a browser on
    # another device (a phone over Tailscale) it would pop up on a screen
    # nobody is looking at and hang the request, so only a loopback caller
    # may use it. Everyone else uses /fs/dirs.
    if not _is_loopback(request.client.host if request.client else None):
        raise HTTPException(
            status_code=400,
            detail="Browse only works when the browser is on the same machine as the server.",
        )
    # Imported after the gate so a remote caller gets the 400 even without Tk.
    try:
        import tkinter as tk
        from tkinter import filedialog
    except ImportError:
        raise HTTPException(status_code=500, detail="The native folder picker needs Tk, which is not installed.")

    def pick_folder():
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        try:
            title = "Select folder for automatic beets ID" if mode == "auto" else "Select folder for manual beets ID"
            return filedialog.askdirectory(title=title) or ""
        finally:
            root.destroy()

    try:
        folder = await asyncio.to_thread(pick_folder)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"Could not open folder picker: {e}")
    return {"folder": folder}


@router.get("/fs/dirs")
async def fs_dirs(path: str = ""):
    """Sub-folders of `path` for a browser-side folder picker (folders only).

    Empty path: the drive roots on Windows, "/" elsewhere. Works from any
    device, unlike /browse-folder.
    """
    path = (path or "").strip()
    if not path:
        if os.name == "nt":
            roots = [f"{d}:/" for d in string.ascii_uppercase if os.path.isdir(f"{d}:/")]
        else:
            roots = ["/"]
        return {"path": "", "parent": None, "dirs": [{"name": r, "path": r} for r in roots]}

    folder = os.path.abspath(os.path.expanduser(path))
    if not os.path.isdir(folder):
        raise HTTPException(status_code=404, detail=f"Folder does not exist: {folder}")
    try:
        names = sorted(
            (n for n in os.listdir(folder) if os.path.isdir(os.path.join(folder, n))),
            key=str.lower,
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail=f"No permission to read: {folder}")
    except OSError as e:
        raise HTTPException(status_code=500, detail=str(e))

    parent = os.path.dirname(folder.rstrip("\\/"))
    if not parent or parent == folder:
        parent = ""  # at a root: "up" goes back to the root list
    return {
        "path": folder,
        "parent": parent,
        "dirs": [{"name": n, "path": os.path.join(folder, n)} for n in names],
    }


@router.get("/scan-folder-list")
async def scan_folder_list(mode: str = "auto"):
    if mode not in {"auto", "manual"}:
        raise HTTPException(status_code=400, detail="Invalid folder mode")
    paths = settings.get_scan_paths()
    folder = (paths.get("auto_folder") if mode == "auto" else paths.get("manual_folder")) or ""
    folder = os.path.abspath(os.path.expanduser(folder.strip())) if folder else ""
    if not folder:
        raise HTTPException(status_code=400, detail=f"No {mode} ID folder is configured")
    if not os.path.isdir(folder):
        raise HTTPException(status_code=404, detail=f"Folder does not exist: {folder}")

    entries = []
    for current, dirs, files in os.walk(folder):
        dirs.sort(key=str.lower)
        files.sort(key=str.lower)
        rel_dir = os.path.relpath(current, folder)
        rel_dir = "" if rel_dir == "." else rel_dir
        if rel_dir:
            entries.append({"type": "folder", "path": rel_dir})
        for name in files:
            rel_path = os.path.join(rel_dir, name) if rel_dir else name
            try:
                size = os.path.getsize(os.path.join(current, name))
            except OSError:
                size = None
            entries.append({"type": "file", "path": rel_path, "size": size})
    return {"mode": mode, "folder": folder, "entries": entries, "count": len(entries)}


@router.get("/scan-paths")
async def get_scan_paths():
    return settings.get_scan_paths()


@router.post("/scan-paths")
async def set_scan_paths(req: ScanPathsRequest):
    return settings.set_scan_paths(req.auto_folder, req.manual_folder, req.history)


@router.post("/scan-paths/remember")
async def remember_scan_path(req: FolderRequest):
    return settings.remember_scan_path(req.folder)


# ── beets ────────────────────────────────────────────────────────
@router.get("/beets/status")
async def beets_status():
    """Lock state plus the active NO MATCH session, if any."""
    session = nomatch_session.get_active()
    return {"lock": beets_lock.snapshot(), "nomatch": session.snapshot() if session else None}


@router.post("/beets/import")
async def beets_import(req: ImportRequest):
    save_dir = req.save_dir.strip() or settings.get_save_dir()
    if not save_dir:
        raise HTTPException(status_code=400, detail="No save directory set")
    try:
        # Same dict that was broadcast as `beet_finished`. A failed run is
        # ok=false with `error`, not an HTTP 500 plus a second, different event.
        return await service.run_import(save_dir, automatic=False)
    except service.ServiceError as e:
        raise _http(e)


@router.get("/beets/unmatched-count")
async def unmatched_count():
    """Files waiting in the folder the quiet import scans: the Auto ID folder when set, else the save folder."""
    folder = settings.get_scan_paths().get("auto_folder") or settings.get_save_dir()
    return {"count": await asyncio.to_thread(count_unmatched, folder), "folder": folder}


@router.get("/beets/nomatch-count")
async def nomatch_count():
    return {"count": await asyncio.to_thread(count_unmatched, settings.get_beets_settings()["no_match_dir"])}


@router.get("/beets/nomatch/notes")
async def nomatch_notes():
    """Why folders the leftover sweep moved into NO MATCH were skipped (shown on their review cards)."""
    return {"notes": await asyncio.to_thread(skip_notes.load)}


@router.get("/beets/stale")
async def stale_preview():
    """Library entries whose files no longer exist (they make a re-downloaded album look like a duplicate)."""
    return await asyncio.to_thread(stale.preview)


@router.post("/beets/stale/prune")
async def stale_prune():
    """Removes those entries from the beets library (a copy of the database is made first; no file is touched)."""
    try:
        token = beets_lock.acquire("cleanup", "stale library entries")
    except beets_lock.BeetBusyError as e:
        raise HTTPException(status_code=409, detail=str(e))
    try:
        return await asyncio.to_thread(stale.prune, settings.get_beets_settings()["main_beet_config"])
    finally:
        beets_lock.release(token)


@router.post("/beets/nomatch/start")
async def nomatch_start(req: StartRequest | None = None):
    folder = settings.get_beets_settings()["no_match_dir"]
    try:
        return await service.start_nomatch(folder, req.client_id if req else "")
    except service.ServiceError as e:
        raise _http(e)


@router.post("/beets/manual/start")
async def manual_start(req: FolderRequest):
    folder = req.folder.strip()
    try:
        result = await service.start_nomatch(folder, req.client_id)
    except service.ServiceError as e:
        raise _http(e)
    settings.remember_scan_path(folder)
    paths = settings.get_scan_paths()
    settings.set_scan_paths(paths["auto_folder"], folder, paths["history"])
    return result


@router.get("/beets/nomatch/session")
async def nomatch_session_state():
    session = nomatch_session.get_active()
    return {"session": session.snapshot() if session else None}


def _session_or_http(session_id: str):
    try:
        return nomatch_session.require_session(session_id)
    except nomatch_session.SessionError as e:
        raise HTTPException(status_code=e.status_code, detail=str(e))


def _owned_session(session_id: str, client_id: str):
    session = _session_or_http(session_id)
    try:
        session.authorize(client_id)
    except nomatch_session.SessionError as e:
        raise HTTPException(status_code=e.status_code, detail=str(e))
    return session


@router.post("/beets/nomatch/answer")
async def nomatch_answer(req: AnswerRequest):
    session = _owned_session(req.session_id, req.client_id)
    await session.submit_answer(req.text)
    return {"status": "ok"}


@router.post("/beets/nomatch/cancel")
async def nomatch_cancel(req: ControlRequest):
    session = _owned_session(req.session_id, req.client_id)
    await session.cancel()
    return {"status": "cancelling"}


@router.post("/beets/nomatch/takeover")
async def nomatch_takeover(req: ControlRequest):
    session = _session_or_http(req.session_id)
    if not req.client_id:
        raise HTTPException(status_code=400, detail="client_id is required")
    session.take_over(req.client_id)
    await service.connections.broadcast({
        "type": "beet_nomatch_owner", "session_id": session.session_id, "owner": session.owner,
    })
    return {"status": "ok", "owner": session.owner}


# ── identify files already in the library ────────────────────────
def _identify_http(e: identify.IdentifyError) -> HTTPException:
    return HTTPException(status_code=e.status_code, detail=e.detail)


@router.post("/identify/plan")
async def identify_plan(req: IdentifyRequest):
    try:
        return await identify.plan(req.track_ids, req.album_ids, req.mode)
    except identify.IdentifyError as e:
        raise _identify_http(e)


@router.post("/identify/start")
async def identify_start(req: IdentifyRequest):
    try:
        return await identify.start(req.track_ids, req.album_ids, req.mode, req.client_id)
    except identify.IdentifyError as e:
        raise _identify_http(e)


@router.get("/identify/ops")
async def identify_ops():
    return {"ops": identify.list_ops()}


@router.get("/identify/ops/{op_id}")
async def identify_op(op_id: str):
    try:
        return identify.get_op(op_id)
    except identify.IdentifyError as e:
        raise _identify_http(e)


@router.post("/identify/ops/{op_id}/cancel")
async def identify_cancel(op_id: str):
    try:
        return await identify.cancel(op_id)
    except identify.IdentifyError as e:
        raise _identify_http(e)


@router.post("/identify/ops/{op_id}/genres")
async def identify_genres(op_id: str, req: GenreDecision):
    try:
        return await identify.decide(op_id, req.action)
    except identify.IdentifyError as e:
        raise _identify_http(e)


# ── events ───────────────────────────────────────────────────────
@router.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    connections = service.connections
    client_id = await connections.connect(ws, ws.query_params.get("client_id", ""))
    session = nomatch_session.get_active()
    await connections.send_to(ws, {
        "type": "hello", "client_id": client_id,
        "nomatch": session.snapshot() if session else None,
        **host.library_state(),
    })
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        connections.disconnect(ws)
    except Exception:
        connections.disconnect(ws)
