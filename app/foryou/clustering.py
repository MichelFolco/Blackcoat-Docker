"""AudioMuse clustering for the "AudioMuse playlists" shelf: start a run, report its progress, keep the automatic schedule.

Blackcoat does not run anything itself. A run is AudioMuse's /api/clustering/start; its progress is read from
/api/active_tasks; the automatic schedule is one entry in AudioMuse's own cron (/api/cron), so it keeps running while
Blackcoat is closed. Blackcoat only owns the entry named SCHEDULE_NAME and never touches any other schedule.
"""
from __future__ import annotations

import logging
from typing import List, Optional

from ..audiomuse import client as am

logger = logging.getLogger(__name__)

SCHEDULE_NAME = "Blackcoat For you clustering"
SUFFIX = "_automatic"          # AudioMuse names the playlists it generates <name>_automatic

# Shelf setting -> five-field cron expression ({h} = hour, minute is always 0). AudioMuse's cron runs on its own server clock.
FREQUENCIES = {
    "daily": "0 {h} * * *",
    "every3": "0 {h} */3 * *",
    "weekly": "0 {h} * * 0",
    "twice": "0 {h} 1,15 * *",
    "monthly": "0 {h} 1 * *",
}


def _kind(task: dict) -> str:
    t = str(task.get("task_type") or "").lower()
    return "clustering" if "cluster" in t else t


def _message(task: dict) -> str:
    d = task.get("details")
    if isinstance(d, dict):
        for k in ("message", "status_message"):
            if isinstance(d.get(k), str) and d[k].strip():
                return d[k].strip()[:200]
    return ""


def _progress(task: dict) -> Optional[int]:
    try:
        return max(0, min(100, int(round(float(task.get("progress"))))))
    except (TypeError, ValueError):
        return None


def start() -> dict:
    """{"started": True} for a new run, {"started": False} when one is already going."""
    return {"started": am.clustering_start()}


def status(final: bool = False) -> dict:
    """state: running (a clustering run), busy (AudioMuse runs something else, `busy_with` names it), idle.
    With `final`, an idle AudioMuse is asked how the last run ended: state done or failed, with the reason."""
    task = am.active_task()
    if task and task.get("status") not in ("SUCCESS", "FAILURE", "REVOKED"):
        if _kind(task) == "clustering":
            return {"state": "running", "progress": _progress(task), "message": _message(task), "busy_with": ""}
        return {"state": "busy", "progress": None, "message": "", "busy_with": _kind(task) or "another task"}
    if not final:
        return {"state": "idle", "progress": None, "message": "", "busy_with": ""}
    last = am.last_task()
    if _kind(last) != "clustering":
        return {"state": "idle", "progress": None, "message": "", "busy_with": ""}
    ok = last.get("status") == "SUCCESS"
    return {"state": "done" if ok else "failed", "progress": 100 if ok else _progress(last),
            "message": "" if ok else (_message(last) or "AudioMuse stopped the clustering run."), "busy_with": ""}


def wanted_schedule(layout: List[dict]) -> Optional[dict]:
    """The automatic-update setting of the page's AudioMuse playlists shelf (the first one), or None when it is not on the page."""
    for inst in layout:
        if inst["type"] == "automatic_playlists":
            return {"auto_update": inst["params"].get("auto_update", "off"), "hour": inst["params"].get("hour", 3)}
    return None


def sync_schedule(layout: List[dict]) -> None:
    """Make AudioMuse's cron match the shelf: one enabled entry for a frequency, disabled for Never or when the shelf is gone.
    Raises am.AudioMuseError; the caller turns that into a notice, because a saved layout must not fail over it."""
    params = wanted_schedule(layout)
    freq = (params or {}).get("auto_update", "off")
    mine = next((r for r in am.cron_list() if r.get("name") == SCHEDULE_NAME and r.get("task_type") == "clustering"), None)
    if freq not in FREQUENCIES:
        if mine and mine.get("enabled"):
            am.cron_save({**_keep(mine), "enabled": False})
        return
    expr = FREQUENCIES[freq].format(h=int(params.get("hour", 3)))
    if mine:
        if mine.get("cron_expr") != expr or not mine.get("enabled"):
            am.cron_save({**_keep(mine), "cron_expr": expr, "enabled": True})
    else:
        am.cron_save({"name": SCHEDULE_NAME, "task_type": "clustering", "cron_expr": expr, "enabled": True})


def _keep(row: dict) -> dict:
    out = {"id": row.get("id"), "name": row.get("name"), "task_type": row.get("task_type"), "cron_expr": row.get("cron_expr")}
    if isinstance(row.get("options"), dict):
        out["options"] = row["options"]
    return out
