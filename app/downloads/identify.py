"""Identify files already in the library with beets (library re-identify).

The flow, and why each step exists:

1. PLAN. Navidrome track ids -> file paths -> beets items. Beets stores paths relative to its `directory`, so a
   Navidrome path is looked up in the beets database in both forms. Files under the download, scan or NO MATCH folders
   are "intake": they go through the ordinary NO MATCH review of their folder (beets may move them). Everything else
   is re-identified IN PLACE with the re-identify config (move and copy off).
   - A track in a multi-track album is matched on its own (`import -L -s`); a true singleton the same way.
   - A track that is the only member of its beets album is routed to album mode: beets 2.10 crashes in singleton
     mode there, deleting the row and leaving an empty "ghost" row behind (found in the spike).
   - In album mode the whole beets album is re-identified, so unselected tracks of it are included (the plan says so).
2. START, all under one beets lock held for the whole operation (an Auto ID run cannot sneak in between albums):
   a copy of library.db, and the genres currently in the files.
3. PER STEP: `beet update -M <query>` first, then the interactive `import -L -t`. Blackcoat writes genres into the
   files with mutagen and never into beets' database, so the database is stale; beets writes ALL of its own values back
   when it applies a match, which would undo genre edits. `update -M` re-reads the files (-M: never move them).
4. AFTER EACH STEP: the number of rows must be unchanged and no row may have an empty path. Otherwise library.db is
   restored from the copy and the operation stops. Files already retagged are fine: the next `update -M` of them
   brings the restored database back in line.
5. AT THE END: the genres in the files are compared with the start. If any differ, the files go on hold (tag commits
   are refused) until the user chooses to keep the old genres or the new ones.

Nothing here edits beets' database directly; only beets does, and only from a backup copy do we ever write to it.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import sqlite3
import tempfile
import time
import uuid
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List, Optional

from .. import beets_config_store as store
from .. import beets_lock
from . import host, settings, stale
from .config import DATA_DIR

logger = logging.getLogger(__name__)

try:
    from .procflags import NO_CONSOLE_KWARGS
except Exception:  # noqa: BLE001
    NO_CONSOLE_KWARGS = {}

OPS_DIR = Path(os.environ.get("GM_IDENTIFY_DIR") or Path(DATA_DIR) / "identify_ops")
DB_BACKUP_DIR = Path(os.environ.get("GM_BEETS_LIBRARY_BACKUP_DIR") or Path(DATA_DIR) / "beets_library_backups")
KEEP_DB_BACKUPS = 5
KEEP_OPS = 20
MAX_TRACKS = 2000

# Filled in by service.py (which owns the WebSocket hub and the session factory): broadcast(msg),
# library_changed(), make_session(...), begin_session(session).
hooks = SimpleNamespace(broadcast=None, library_changed=None, make_session=None, begin_session=None)

_ops: Dict[str, dict] = {}
_tasks: set = set()


class IdentifyError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


# ---- paths ------------------------------------------------------------------------------------
def _norm(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))


def _under(root: str, path: str) -> bool:
    r, p = _norm(root), _norm(path)
    return p == r or p.startswith(r.rstrip("\\/") + os.sep)


def _intake_roots() -> List[str]:
    cfg = settings.get_beets_settings()
    scan = settings.get_scan_paths()
    roots = [cfg["no_match_dir"], settings.get_save_dir(), scan.get("auto_folder"), scan.get("manual_folder")]
    return [r for r in roots if r]


def _connect(db: str) -> sqlite3.Connection:
    return sqlite3.connect(f"file:{Path(db).resolve().as_posix()}?mode=ro", uri=True)


def _decode(raw: Any) -> str:
    return raw.decode("utf-8", errors="surrogateescape") if isinstance(raw, (bytes, bytearray)) else str(raw)


def _forms(directory: str, path: str) -> List[str]:
    """The ways beets may have stored `path`: relative to its directory (forward or native slashes) or absolute."""
    forms: List[str] = []
    try:
        rel = os.path.relpath(path, directory)
    except ValueError:                      # another drive on Windows
        rel = ".."
    if not rel.startswith("..") and not os.path.isabs(rel):
        forms += [rel.replace("\\", "/"), rel]
    forms += [path, path.replace("\\", "/")]
    return list(dict.fromkeys(forms))


def _abs_of(directory: str, stored: str) -> str:
    return stored if os.path.isabs(stored) else os.path.join(directory, stored.replace("/", os.sep))


def _lookup_items(conn: sqlite3.Connection, directory: str, paths: List[str]) -> Dict[str, dict]:
    """path -> {item, album_id}. Paths beets does not know are absent."""
    by_form: Dict[str, str] = {}
    for p in paths:
        for form in _forms(directory, p):
            by_form.setdefault(form, p)
    found: Dict[str, dict] = {}
    forms = list(by_form)
    for i in range(0, len(forms), 200):
        chunk = forms[i:i + 200]
        # beets keeps `path` as a BLOB; a TEXT column would not match bytes, so offer both.
        values = [f.encode("utf-8", "surrogateescape") for f in chunk] + chunk
        marks = ",".join("?" * len(values))
        for item_id, album_id, raw in conn.execute(f"SELECT id, album_id, path FROM items WHERE path IN ({marks})", values):
            key = by_form.get(_decode(raw))
            if key is not None:
                found[key] = {"item": item_id, "album_id": album_id}
    return found


def _album_members(conn: sqlite3.Connection, directory: str, album_id: int) -> List[dict]:
    return [{"item": i, "path": _abs_of(directory, _decode(p))}
            for i, p in conn.execute("SELECT id, path FROM items WHERE album_id = ? ORDER BY id", (album_id,))]


# ---- planning ---------------------------------------------------------------------------------
def _context() -> dict:
    """Everything a plan or a run needs from the settings; raises IdentifyError(400) with the fix when it is missing."""
    cfg = settings.get_beets_settings()
    paths = store.resolve_paths(cfg)
    reid = paths.get("reid")
    if reid is None or not reid.exists():
        raise IdentifyError(400, "There is no re-identify config yet. Create it in Settings > Beets.")
    try:
        lib = store.library_info(paths)
    except store.BeetsConfigError as e:
        raise IdentifyError(400, str(e)) from e
    if not Path(lib["library"]).is_file():
        raise IdentifyError(400, f"The beets library database {lib['library']} does not exist.")
    return {"cfg": cfg, "reid": str(reid), "directory": lib["directory"], "db": lib["library"]}


def _plan_sync(track_ids: List[str], album_ids: List[str], mode: str) -> dict:
    ctx = _context()
    ids = list(dict.fromkeys(list(track_ids) + host.tracks_of_albums(album_ids)))
    if not ids:
        raise IdentifyError(400, "Nothing is selected.")
    if len(ids) > MAX_TRACKS:
        raise IdentifyError(400, f"That is {len(ids):,} tracks. Identify up to {MAX_TRACKS:,} at a time.")
    tracks = host.resolve_tracks(ids)
    by_path = {t["path"]: t for t in tracks}
    blockers: List[str] = []
    snap = beets_lock.snapshot()
    if snap["busy"]:
        blockers.append(f"beets is busy ({snap['kind']}). Try again when it finishes.")
    on_hold = beets_lock.hold_label(list(by_path))
    if on_hold:
        blockers.append(f"Some of these tracks are waiting for a genre decision ({on_hold}).")

    roots = _intake_roots()
    conn = _connect(ctx["db"])
    try:
        known = _lookup_items(conn, ctx["directory"], list(by_path))
        size: Dict[int, int] = {}
        album_ids_in_play = sorted({k["album_id"] for k in known.values() if k["album_id"]})
        for i in range(0, len(album_ids_in_play), 400):
            chunk = album_ids_in_play[i:i + 400]
            for aid, n in conn.execute(f"SELECT album_id, COUNT(*) FROM items WHERE album_id IN ({','.join('?' * len(chunk))}) GROUP BY album_id", chunk):
                size[aid] = n

        not_in_beets, intake, singles, album_groups, routed = [], {}, [], {}, []
        for path, t in by_path.items():
            hit = known.get(path)
            if hit is None:
                not_in_beets.append({"id": t["id"], "title": t["title"], "artist": t["artist"], "path": path})
            elif any(_under(r, path) for r in roots):
                intake.setdefault(os.path.dirname(path), []).append(t)
            elif not hit["album_id"]:
                singles.append((t, hit))
            elif mode == "track" and size.get(hit["album_id"], 0) > 1:
                singles.append((t, hit))
            else:
                if mode == "track":
                    routed.append(t["title"] or os.path.basename(path))
                album_groups.setdefault(hit["album_id"], []).append((t, hit))

        steps: List[dict] = []
        for folder, members in sorted(intake.items()):
            steps.append({"kind": "folder", "label": f"Review folder: {os.path.basename(folder) or folder}", "folder": folder,
                          "track_ids": [m["id"] for m in members], "paths": [m["path"] for m in members],
                          "note": "In a download or NO MATCH folder: beets may move these files."})
        extra = 0
        for album_id, members in sorted(album_groups.items()):
            everyone = _album_members(conn, ctx["directory"], album_id)
            extra += max(0, len(everyone) - len(members))
            name = members[0][0]["album"] or f"album {album_id}"
            steps.append({"kind": "album", "label": f"Album: {name}", "query": f"album_id:{album_id}",
                          "album_id": album_id, "track_ids": [m[0]["id"] for m in members],
                          "paths": [e["path"] for e in everyone],
                          "note": f"{len(everyone) - len(members)} more track(s) of this album are included." if len(everyone) > len(members) else ""})
        for t, hit in singles:
            steps.append({"kind": "singleton", "label": f"Track: {t['artist']} - {t['title']}".strip(" -"),
                          "query": f"id:{hit['item']}", "item": hit["item"], "track_ids": [t["id"]], "paths": [t["path"]], "note": ""})
    finally:
        conn.close()

    if not steps:
        blockers.append("None of these tracks are in the beets library at their current location. If this album was imported "
                        "before and its files were deleted by hand, clean up the library in Settings > Beets, then review "
                        "the folder in NO MATCH.")
    return {
        "ctx": ctx, "steps": steps, "blockers": blockers, "not_in_beets": not_in_beets, "routed_to_album": routed,
        "counts": {"tracks": len(ids), "found": len(by_path) - len(not_in_beets), "not_in_beets": len(not_in_beets),
                   "steps": len(steps), "intake_folders": sum(1 for s in steps if s["kind"] == "folder"),
                   "in_place": sum(1 for s in steps if s["kind"] != "folder"), "extra_tracks": extra},
        "mode": mode,
    }


def _public(plan: dict) -> dict:
    return {
        "blockers": plan["blockers"], "counts": plan["counts"], "mode": plan["mode"],
        "routed_to_album": plan["routed_to_album"], "not_in_beets": plan["not_in_beets"][:50],
        "steps": [{"kind": s["kind"], "label": s["label"], "note": s["note"], "tracks": len(s["paths"]), "track_ids": s["track_ids"]}
                  for s in plan["steps"]],
    }


async def plan(track_ids: List[str], album_ids: List[str], mode: str) -> dict:
    mode = mode if mode in ("track", "album") else ("album" if album_ids and not track_ids else "track")
    try:
        return _public(await asyncio.to_thread(_plan_sync, track_ids, album_ids, mode))
    except host.HostError as e:
        raise IdentifyError(400, str(e)) from e


# ---- safety net -------------------------------------------------------------------------------
def _backup_db(db: str, op_id: str) -> str:
    DB_BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    dest = DB_BACKUP_DIR / f"library_{time.strftime('%Y%m%d-%H%M%S')}_{op_id[:8]}.db"
    shutil.copy2(db, dest)
    for stale in sorted(DB_BACKUP_DIR.glob("library_*.db"), key=lambda p: p.stat().st_mtime, reverse=True)[KEEP_DB_BACKUPS:]:
        try:
            stale.unlink()
        except OSError:
            pass
    return str(dest)


def _restore_db(db: str, backup: str) -> None:
    fd, tmp = tempfile.mkstemp(prefix="library.", suffix=".restore", dir=str(Path(db).parent))
    os.close(fd)
    try:
        shutil.copy2(backup, tmp)
        os.replace(tmp, db)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def _count_rows(db: str) -> int:
    conn = _connect(db)
    try:
        return conn.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    finally:
        conn.close()


def _verify(db: str, expected_rows: int) -> Optional[str]:
    """None when the library looks right, else what is wrong."""
    conn = _connect(db)
    try:
        rows = conn.execute("SELECT COUNT(*) FROM items").fetchone()[0]
        ghosts = conn.execute("SELECT COUNT(*) FROM items WHERE path IS NULL OR length(path) = 0").fetchone()[0]
    finally:
        conn.close()
    if ghosts:
        return f"{ghosts} row(s) with an empty path were left in the library"
    if rows != expected_rows:
        return f"the library has {rows} items, it had {expected_rows}"
    return None


def _read_genres_map(paths: List[str]) -> Dict[str, List[str]]:
    out: Dict[str, List[str]] = {}
    for p in paths:
        try:
            out[p] = host.read_genres(p)
        except Exception:  # noqa: BLE001 - a file that cannot be read is simply not compared
            continue
    return out


def _genre_changes(before: Dict[str, List[str]], after: Dict[str, List[str]], names: Dict[str, dict]) -> List[dict]:
    changes = []
    for path, was in before.items():
        now = after.get(path)
        if now is None or sorted(g.lower() for g in was) == sorted(g.lower() for g in now):
            continue
        info = names.get(path, {})
        changes.append({"path": path, "track_id": info.get("id", ""), "title": info.get("title", os.path.basename(path)),
                        "artist": info.get("artist", ""), "before": was, "after": now})
    return changes


# ---- running ----------------------------------------------------------------------------------
def _persist(op: dict) -> None:
    try:
        OPS_DIR.mkdir(parents=True, exist_ok=True)
        public = {k: op[k] for k in ("id", "status", "error", "created", "finished", "steps_done", "steps_total", "labels",
                                     "genre_changes", "awaiting_decision", "decision", "backup", "restored", "warnings") if k in op}
        tmp = OPS_DIR / f"{op['id']}.json.tmp"
        tmp.write_text(json.dumps(public, indent=2), encoding="utf-8")
        os.replace(tmp, OPS_DIR / f"{op['id']}.json")
        for stale in sorted(OPS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[KEEP_OPS:]:
            stale.unlink(missing_ok=True)
    except OSError:
        logger.exception("identify: could not save the operation record")


def op_view(op: dict) -> dict:
    keys = ("id", "status", "error", "created", "finished", "steps_done", "steps_total", "labels", "genre_changes",
            "awaiting_decision", "decision", "backup", "restored", "warnings")
    return {k: op.get(k) for k in keys}


def load_pending() -> None:
    """After a restart: bring back operations still waiting for a genre decision, and keep their files on hold."""
    if not OPS_DIR.is_dir():
        return
    for f in OPS_DIR.glob("*.json"):
        try:
            op = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        _ops[op["id"]] = op
        if op.get("awaiting_decision"):
            op["hold"] = beets_lock.hold([c["path"] for c in op.get("genre_changes", [])], "genres of a library re-identify")


async def _quiet(beet: str, config: str, args: List[str]) -> tuple:
    try:
        proc = await asyncio.create_subprocess_exec(
            beet, "-c", config, *args, stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, **NO_CONSOLE_KWARGS)
    except FileNotFoundError:
        raise IdentifyError(500, "'beet' command not found. Is beets installed and on PATH?")
    out, _ = await proc.communicate()
    return proc.returncode, out.decode("utf-8", "ignore")


async def _interactive(op: dict, *, folder: str, config: str, args: Optional[List[str]], idx: int, label: str, paths: List[str]) -> int:
    session = hooks.make_session(
        folder, config, op["client_id"], command_args=args, lock_token=op["lock_token"], paths=paths,
        extra={"op_id": op["id"], "label": label, "step": idx, "total": op["steps_total"]}, notify_library=False)
    op["session"] = session
    try:
        await hooks.begin_session(session)
        await session.done.wait()
    finally:
        op["session"] = None
    return session.returncode if session.returncode is not None else -1


async def _execute(op: dict, plan_: dict) -> None:
    ctx, steps = plan_["ctx"], plan_["steps"]
    cfg, beet = ctx["cfg"], ctx["cfg"]["beet_command"]
    verified_rows = op["expected_rows"]
    try:
        for idx, step in enumerate(steps, 1):
            if op["cancelled"]:
                break
            await hooks.broadcast({"type": "identify_progress", "op_id": op["id"], "step": idx, "total": len(steps),
                                   "label": step["label"], "kind": step["kind"]})
            if step["kind"] == "folder":
                rc = await _interactive(op, folder=step["folder"], config=cfg["no_match_beet_config"], args=None,
                                        idx=idx, label=step["label"], paths=step["paths"])
            else:
                rc, text = await _quiet(beet, ctx["reid"], ["update", "-M", step["query"]])
                if rc != 0:
                    raise IdentifyError(500, f"beets could not read the current tags ({step['label']}): {text.strip()[-300:]}")
                args = ["import", "-L", "-t"] + (["-s"] if step["kind"] == "singleton" else []) + [step["query"]]
                rc = await _interactive(op, folder=ctx["directory"], config=ctx["reid"], args=args, idx=idx,
                                        label=step["label"], paths=step["paths"])
                problem = await asyncio.to_thread(_verify, ctx["db"], verified_rows)
                if problem:
                    await asyncio.to_thread(_restore_db, ctx["db"], op["backup"])
                    op["restored"] = True
                    raise IdentifyError(500, f"{step['label']}: {problem}. The library database was restored from the copy made before this run.")
            op["steps_done"] = idx
            if rc != 0 and not op["cancelled"]:
                raise IdentifyError(500, f"beets stopped with an error on: {step['label']}")
        op["status"] = "cancelled" if op["cancelled"] else "done"
    except IdentifyError as e:
        op["status"], op["error"] = "failed", e.detail
    except Exception as e:  # noqa: BLE001
        logger.exception("identify: unexpected failure")
        op["status"], op["error"] = "failed", str(e)
    await _finish(op, plan_)


async def _finish(op: dict, plan_: dict) -> None:
    try:
        paths = [p for s in plan_["steps"] for p in s["paths"]]
        after = await asyncio.to_thread(_read_genres_map, paths)
        op["genre_changes"] = _genre_changes(op["genres_before"], after, op["names"])
        op["awaiting_decision"] = bool(op["genre_changes"])
        if op["awaiting_decision"]:
            op["hold"] = beets_lock.hold([c["path"] for c in op["genre_changes"]], "genres of a library re-identify")
    except Exception:  # noqa: BLE001
        logger.exception("identify: could not compare genres")
        op["genre_changes"], op["awaiting_decision"] = [], False
    finally:
        beets_lock.release(op["lock_token"])          # after the hold exists, so nothing can write in between
    op["finished"] = time.time()
    _persist(op)
    await hooks.broadcast({"type": "identify_finished", "op_id": op["id"], "status": op["status"], "error": op.get("error"),
                           "awaiting_decision": op["awaiting_decision"], "genre_changes": len(op["genre_changes"]),
                           "restored": op.get("restored", False)})
    if op["status"] != "failed" or op.get("restored"):
        await hooks.library_changed(force=True, source="identify")


async def start(track_ids: List[str], album_ids: List[str], mode: str, client_id: str) -> dict:
    mode = mode if mode in ("track", "album") else ("album" if album_ids and not track_ids else "track")
    try:
        plan_ = await asyncio.to_thread(_plan_sync, track_ids, album_ids, mode)
    except host.HostError as e:
        raise IdentifyError(400, str(e)) from e
    if plan_["blockers"]:
        raise IdentifyError(409, plan_["blockers"][0])
    ctx, steps = plan_["ctx"], plan_["steps"]
    all_paths = [p for s in steps for p in s["paths"]]
    try:
        token = beets_lock.acquire("reid", f"{len(steps)} step(s)", paths=all_paths + [s["folder"] for s in steps if s["kind"] == "folder"])
    except beets_lock.BeetBusyError as e:
        raise IdentifyError(409, str(e)) from e
    op_id = uuid.uuid4().hex
    warnings: List[str] = []
    try:
        # Rows for files deleted by hand would make an album look like a duplicate of itself (see stale.py).
        cleanup = await asyncio.to_thread(stale.prune, ctx["reid"])
        warnings += [t for t in (cleanup["note"] if cleanup["removed"] else "", cleanup["error"]) if t]
        names = {t["path"]: t for t in host.resolve_tracks(list(dict.fromkeys(i for s in steps for i in s["track_ids"])))}
        before = await asyncio.to_thread(_read_genres_map, all_paths)
        backup = await asyncio.to_thread(_backup_db, ctx["db"], op_id)
        rows = await asyncio.to_thread(_count_rows, ctx["db"])
    except Exception as e:  # noqa: BLE001 - nothing started yet: give the lock back
        beets_lock.release(token)
        raise IdentifyError(500, f"Could not prepare the run: {e}") from e
    op = {"id": op_id, "status": "running", "error": None, "created": time.time(), "finished": None, "client_id": client_id,
          "steps_total": len(steps), "steps_done": 0, "labels": [s["label"] for s in steps], "lock_token": token,
          "genres_before": before, "names": names, "genre_changes": [], "awaiting_decision": False, "decision": None,
          "backup": backup, "expected_rows": rows, "restored": False, "cancelled": False, "session": None, "warnings": warnings}
    _ops[op_id] = op
    task = asyncio.create_task(_execute(op, plan_))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)
    await hooks.broadcast({"type": "identify_started", "op_id": op_id, "total": len(steps), "labels": op["labels"], "owner": client_id})
    return {"op_id": op_id, "steps": len(steps), "backup": backup}


async def cancel(op_id: str) -> dict:
    op = _ops.get(op_id)
    if not op or op["status"] != "running":
        raise IdentifyError(404, "That run is not active.")
    op["cancelled"] = True
    session = op.get("session")
    if session is not None:
        await session.cancel()
    return {"status": "cancelling"}


def get_op(op_id: str) -> dict:
    op = _ops.get(op_id)
    if not op:
        raise IdentifyError(404, "Unknown run.")
    return op_view(op)


def list_ops() -> List[dict]:
    return [op_view(o) for o in sorted(_ops.values(), key=lambda o: o.get("created") or 0, reverse=True)]


async def decide(op_id: str, action: str) -> dict:
    """Settle the genres a run changed: `keep` writes the old genres back (with a file backup first, like every tag
    write), `overwrite` accepts what beets wrote."""
    op = _ops.get(op_id)
    if not op or not op.get("awaiting_decision"):
        raise IdentifyError(404, "Nothing is waiting for a decision on that run.")
    if action not in ("keep", "overwrite"):
        raise IdentifyError(400, "Choose keep or overwrite.")
    failed: List[dict] = []
    if action == "keep":
        for c in op["genre_changes"]:
            try:
                await asyncio.to_thread(host.restore_genres, c.get("track_id", ""), c["path"], c["before"])
            except Exception as e:  # noqa: BLE001
                failed.append({"path": c["path"], "error": str(e)})
        if failed:
            op["genre_changes"] = [c for c in op["genre_changes"] if c["path"] in {f["path"] for f in failed}]
            _persist(op)
            return {"status": "partial", "failed": failed}
    op["awaiting_decision"], op["decision"] = False, action
    if op.get("hold") is not None:
        beets_lock.drop_hold(op["hold"])
        op["hold"] = None
    _persist(op)
    await hooks.broadcast({"type": "identify_decided", "op_id": op_id, "decision": action})
    if action == "keep":
        await hooks.library_changed(force=True, source="identify")
    return {"status": "ok", "decision": action}
