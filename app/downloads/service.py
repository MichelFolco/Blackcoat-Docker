"""Runtime state of the downloads package: the WebSocket hub, the job
manager, the auto-ID loop, and the beets actions the router exposes.

Everything here is process-wide singletons, created at import, started from
the app lifespan (`startup()`) and stopped with it (`shutdown()`).
"""
from __future__ import annotations

import asyncio
import logging
import os

from .. import beets_lock
from . import host, identify, library_ops, nomatch_session, settings
from .beets_runner import count_unmatched, imported_albums, run_beet_import
from .job_manager import ConnectionManager, JobManager

logger = logging.getLogger(__name__)

connections = ConnectionManager()
job_manager = JobManager(connections=connections)

_auto_task: asyncio.Task | None = None
_auto_queue: asyncio.Queue | None = None      # ids of finished downloads waiting for their turn with beets
_background: set = set()          # strong refs, or fire-and-forget tasks can be collected mid-run
AUTO_RETRY_SECONDS = 3.0          # how often a queued download looks again while beets is busy with something else


class ServiceError(Exception):
    """A request that cannot be served; the router maps it to an HTTP status."""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _spawn(coro) -> None:
    task = asyncio.create_task(coro)
    _background.add(task)
    task.add_done_callback(_background.discard)


async def startup() -> None:
    global _auto_task, _auto_queue
    leftovers = library_ops.pending_holds()
    if leftovers:
        logger.warning("downloads: %d overwrite download(s) left old files in data/replace_hold (the app stopped mid-import); "
                       "check them by hand, they are not restored automatically", len(leftovers))
    identify.load_pending()          # operations still waiting for a genre decision keep their files on hold
    try:
        await job_manager.start()
    except Exception:
        logger.exception("downloads: job_manager.start() failed")
    _auto_queue = asyncio.Queue()
    job_manager.on_download_complete = _on_download_complete
    _auto_task = asyncio.create_task(_auto_identify_worker())
    await queue_waiting_jobs()       # downloads still waiting from before the app was restarted


async def shutdown() -> None:
    global _auto_task
    if _auto_task is not None:
        _auto_task.cancel()
        try:
            await _auto_task
        except (asyncio.CancelledError, Exception):
            pass
        _auto_task = None


# ── library follow-up ────────────────────────────────────────────
async def _library_changed(force: bool = False, source: str = "import", albums: list | None = None) -> None:
    """Tells Navidrome (if auto-scan is on, or always with `force`) and every client that files moved."""
    try:
        info = await asyncio.to_thread(host.after_library_change, force)
    except Exception as e:  # noqa: BLE001 - never let this break a finished job
        info = {"triggered": False, "error": str(e)}
    await connections.broadcast({"type": "library_changed", "source": source, "navidrome_scan": info, "albums": albums or []})


# ── quiet import (Auto ID and "scan folder") ─────────────────────
def _replace_candidates(save_dir: str, only: str | None) -> list:
    """Finished downloads, inside what is about to be imported, that were started with "Download and overwrite"."""
    target = only or save_dir
    out = []
    for job in job_manager.jobs.values():
        spec = job.get("replace")
        if not spec or spec.get("state") != "pending" or job.get("phase") not in ("complete", "partial"):
            continue
        if not job.get("folder") or not job.get("save_dir"):
            continue
        folder = os.path.join(job["save_dir"], job["folder"])
        if os.path.isdir(folder) and job_manager._within(folder, target):
            out.append(job)
    return out


async def _hold_replacements(save_dir: str, only: str | None) -> list:
    """Puts the old files of every overwrite download about to be imported aside (nothing is deleted yet)."""
    held = []
    for job in _replace_candidates(save_dir, only):
        try:
            r = await asyncio.to_thread(library_ops.hold, job["id"], job["replace"])
        except Exception:  # noqa: BLE001 - never block the import itself
            logger.exception("downloads: could not hold the old files aside for %s", job.get("id"))
            job["replace"] = {**job["replace"], "state": "failed", "note": "The existing files could not be set aside; the new album was imported as a normal download."}
            continue
        job["replace"] = {**job["replace"], "state": "held" if r["held"] else "nothing"}
        if r["held"]:
            held.append(job["id"])
    return held


async def _finish_replacements(held: list) -> None:
    """After the import: imported -> the old files are deleted for good; anything else -> they come back."""
    for job_id in held:
        job = job_manager.jobs.get(job_id)
        status = ((job or {}).get("beets") or {}).get("status")
        note = ""
        try:
            if status in ("matched", "imported", "as_is"):
                await asyncio.to_thread(library_ops.release, job_id)
                state = "replaced"
            else:
                info = await library_ops.restore(job_id)
                state, note = "kept", info.get("note", "")
        except Exception:  # noqa: BLE001
            logger.exception("downloads: could not finish replacing for %s", job_id)
            state, note = "failed", "The old files are in data/replace_hold; see the log."
        if job is not None:
            job["replace"] = {**job["replace"], "state": state, **({"note": note} if note else {})}
            try:
                await job_manager._publish_changed([job])
            except Exception:  # noqa: BLE001
                logger.exception("downloads: could not publish the replace result")


async def run_import(save_dir: str, automatic: bool = False, only: str | None = None) -> dict:
    """The quiet import (see _run_import) with "Download and overwrite" around it: the old files of such a download are set
    aside just before beets runs and deleted only if the new one went in, put back otherwise."""
    if beets_lock.is_busy():
        raise ServiceError(409, f"beets is already busy ({beets_lock.current_kind()})")
    held = await _hold_replacements(save_dir, only)
    try:
        payload = await _run_import(save_dir, automatic, only)
    except BaseException:
        await _finish_replacements(held)            # no import happened: nothing replaces the old files
        raise
    await _finish_replacements(held)
    if held:
        await _library_changed()                    # the old files are gone now: Navidrome must scan again
    return payload


async def _run_import(save_dir: str, automatic: bool = False, only: str | None = None) -> dict:
    """Runs the quiet import and returns the payload that is ALSO broadcast.

    One shape for the HTTP response and the `beet_finished` event:
    {type, ok, error?, returncode, stderr, unmatched_count, skipped_count,
    automatic}. `error` is set only when the run could not complete (beet
    missing, crashed reader); a non-zero exit is ok=false with `returncode`.
    A request that cannot start (busy, bad folder) is a ServiceError instead
    and broadcasts nothing. `only` is one folder inside `save_dir` (a download that has just finished).
    """
    if beets_lock.is_busy():
        raise ServiceError(409, f"beets is already busy ({beets_lock.current_kind()})")

    await connections.broadcast({"type": "beet_started", "save_dir": save_dir, "automatic": automatic, "only": only or ""})

    async def on_line(line: str):
        await connections.broadcast({"type": "beet_output", "line": line})

    result = await run_beet_import(save_dir, on_line=on_line, only=only)
    if result.get("busy"):
        # Lost the race between the check above and the runner's acquire.
        raise ServiceError(409, result["error"])

    if "error" in result:
        payload = {
            "type": "beet_finished", "ok": False, "error": result["error"],
            "returncode": None, "stderr": "", "unmatched_count": count_unmatched(save_dir),
            "skipped_count": 0, "automatic": automatic,
        }
    else:
        payload = {
            "type": "beet_finished", "ok": result["returncode"] == 0,
            "returncode": result["returncode"], "stderr": result.get("stderr", ""),
            "unmatched_count": count_unmatched(save_dir),
            "skipped_count": result.get("skipped_count", 0), "swept_count": result.get("swept_count", 0), "swept_reasons": result.get("swept_reasons", {}),
            "automatic": automatic,
        }
    if "error" not in result:
        try:
            await job_manager.apply_beets_results(result.get("events", []), result.get("swept_items", []))
            await job_manager.refresh_review_status()
        except Exception:
            logger.exception("downloads: could not update the download cards from the beets run")
    await connections.broadcast(payload)
    if payload["ok"]:
        await _library_changed(albums=imported_albums(result.get("events", [])) if "error" not in result else [])
    return payload


# ── Auto ID: each finished download goes to beets on its own ───────
async def _on_download_complete(job: dict) -> None:
    """A download finished (JobManager.on_download_complete): with Identify automatically on, line it up for beets."""
    if settings.get_auto_beet_start():
        await _queue_job(job)


async def _queue_job(job: dict) -> bool:
    if (job.get("phase") not in ("complete", "partial") or not job.get("folder") or not job.get("save_dir")
            or _auto_queue is None or (job.get("beets") or {}).get("status", "waiting") not in ("waiting", "unresolved", "failed")):
        return False
    await job_manager.set_beets(job, {"status": "queued"})
    _auto_queue.put_nowait(job["id"])
    return True


async def queue_waiting_jobs() -> int:
    """Lines up every finished download still waiting for beets (app restart, or Identify automatically switched on)."""
    if not settings.get_auto_beet_start():
        return 0
    n = 0
    for job in sorted(job_manager.jobs.values(), key=lambda j: j.get("added_at", "")):
        if (job.get("beets") or {}).get("status") == "waiting" and await _queue_job(job):
            n += 1
    return n


async def _auto_identify_worker() -> None:
    """Runs beets on finished downloads one at a time, in the order they finished."""
    while True:
        job_id = await _auto_queue.get()
        try:
            await _identify_job(job_id)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("downloads: automatic identification failed")
            job = job_manager.jobs.get(job_id)
            if job is not None and (job.get("beets") or {}).get("status") in ("queued", "identifying"):
                await job_manager.set_beets(job, {"status": "failed", "error": "Something went wrong inside the app; see its log."})


async def _identify_job(job_id: str) -> None:
    job = job_manager.jobs.get(job_id)
    if job is None or (job.get("beets") or {}).get("status") != "queued":
        return                                      # removed, or a manual run already dealt with it
    folder = os.path.join(job["save_dir"], job["folder"])
    while beets_lock.is_busy():                     # a review, a re-identify or an import is under way: wait for it
        await asyncio.sleep(AUTO_RETRY_SECONDS)
        if (job.get("beets") or {}).get("status") != "queued":
            return
        if not settings.get_auto_beet_start():
            await job_manager.set_beets(job, {"status": "waiting"})
            return
    if not settings.get_auto_beet_start():
        await job_manager.set_beets(job, {"status": "waiting"})
        return
    if not os.path.isdir(folder):                   # nothing left to import: it was moved or imported meanwhile
        await job_manager.set_beets(job, job_manager.beets_outcome(job, [], []) or {"status": "imported"})
        return
    await job_manager.set_beets(job, {"status": "identifying"})
    try:
        payload = await run_import(job["save_dir"], automatic=True, only=folder)
    except ServiceError:                            # lost the race for beets: try again in a moment
        await job_manager.set_beets(job, {"status": "queued"})
        await asyncio.sleep(AUTO_RETRY_SECONDS)
        _auto_queue.put_nowait(job_id)
        return
    if (job.get("beets") or {}).get("status") == "identifying":     # the run said nothing about this folder
        if payload.get("error") or not payload.get("ok"):
            detail = payload.get("error") or (payload.get("stderr") or "").strip()[-200:] or f"beets exited with code {payload.get('returncode')}"
            await job_manager.set_beets(job, {"status": "failed", "error": detail})
        else:
            await job_manager.set_beets(job, {"status": "unresolved"})


# ── interactive NO MATCH ─────────────────────────────────────────
async def _nomatch_event(session, event_type: str, **fields) -> None:
    await connections.broadcast({
        "type": event_type, "session_id": session.session_id, "owner": session.owner, **session.extra, **fields,
    })


def make_session(folder: str, config_path: str, owner: str, *, command_args=None, lock_token=None, extra=None,
                 paths=None, notify_library: bool = True) -> nomatch_session.NoMatchSession:
    """A NO MATCH-style interactive session whose events go to every client. `notify_library=False` is for the
    steps of a longer operation, which tells Navidrome once at the very end instead."""
    async def on_finished(rc: int):
        await _nomatch_event(session, "beet_nomatch_finished", returncode=rc)
        try:
            await job_manager.refresh_review_status()
        except Exception:
            logger.exception("downloads: could not update the download cards after the review")
        if notify_library:
            await _library_changed()

    session = nomatch_session.NoMatchSession(
        on_output=lambda text: _nomatch_event(session, "beet_nomatch_output", line=text),
        on_prompt=lambda text: _nomatch_event(session, "beet_nomatch_prompt", text=text),
        on_finished=on_finished,
        folder=folder, beet_config=config_path, owner=owner,
        command_args=command_args, lock_token=lock_token, extra=extra, paths=paths,
    )
    return session


async def begin_session(session: nomatch_session.NoMatchSession) -> None:
    """Start the process and tell everyone. Raises ServiceError for the usual refusals."""
    try:
        await session.start()
    except beets_lock.BeetBusyError as e:
        raise ServiceError(409, str(e))
    except FileNotFoundError:
        raise ServiceError(500, "'beet' command not found. Is beets installed and on PATH?")
    except ValueError as e:
        raise ServiceError(400, str(e))
    except Exception as e:  # noqa: BLE001
        raise ServiceError(500, str(e))
    await connections.broadcast({
        "type": "beet_nomatch_started", "no_match_dir": session.folder, "session_id": session.session_id,
        "owner": session.owner, **session.extra,
    })


async def start_nomatch(folder: str, client_id: str) -> dict:
    cfg = settings.get_beets_settings()
    if not folder:
        raise ServiceError(400, "No NO MATCH folder is configured. Set it in the beets settings.")
    if not cfg["no_match_beet_config"]:
        raise ServiceError(400, "No NO MATCH beets config is configured. Set it in the beets settings.")
    if not os.path.isdir(folder):
        raise ServiceError(400, "Selected folder does not exist.")
    if beets_lock.is_busy():
        raise ServiceError(409, f"beets is already busy ({beets_lock.current_kind()})")
    session = make_session(folder, cfg["no_match_beet_config"], client_id)
    await begin_session(session)
    return {"status": "started", "folder": folder, "session_id": session.session_id, "owner": session.owner}


# The identify feature needs the hub and the session factory but must not import this module.
identify.hooks.broadcast = connections.broadcast
identify.hooks.library_changed = _library_changed
identify.hooks.make_session = make_session
identify.hooks.begin_session = begin_session
