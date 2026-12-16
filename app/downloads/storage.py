"""Persistent download history.

Same JSONL-append-log approach as the original YTMusicWeb
(download_history.txt) - one JSON object per line, keyed by job id when
reloaded into the in-memory ledger. Kept as a flat log file rather than
a real DB since stash_dlp's own history/storage.py shows this project
family favors simple, inspectable-in-a-text-editor persistence over a
database for this scale of data.
"""
import json
import os

from .config import HISTORY_LOG_PATH


def log_job_to_history(job: dict) -> None:
    try:
        with open(HISTORY_LOG_PATH, "a", encoding="utf-8") as f:
            f.write(json.dumps(job, ensure_ascii=False) + "\n")
    except Exception:
        pass


def load_history() -> dict:
    """Returns {job_id: job_dict} for every completed/error entry ever
    logged. Later lines win if a job id appears more than once (e.g. a
    completed entry logged after an earlier error for the same id)."""
    jobs: dict = {}
    if not os.path.exists(HISTORY_LOG_PATH):
        return jobs
    try:
        with open(HISTORY_LOG_PATH, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    job = json.loads(line)
                    if "id" in job:
                        jobs[job["id"]] = job
                except Exception:
                    pass
    except Exception:
        pass
    return jobs


def delete_jobs_from_history(job_ids) -> None:
    """Rewrites the history log with every line belonging to job_ids
    removed. Used by the 'Clear' button - unlike the old behavior
    (view-only, in-memory), this is a real, permanent deletion from
    disk. Malformed lines are dropped defensively rather than crashing
    the whole rewrite."""
    job_ids = set(job_ids)
    if not job_ids or not os.path.exists(HISTORY_LOG_PATH):
        return
    try:
        kept_lines = []
        with open(HISTORY_LOG_PATH, "r", encoding="utf-8") as f:
            for line in f:
                stripped = line.strip()
                if not stripped:
                    continue
                try:
                    job = json.loads(stripped)
                except Exception:
                    continue
                if job.get("id") in job_ids:
                    continue
                kept_lines.append(stripped + "\n")
        with open(HISTORY_LOG_PATH, "w", encoding="utf-8") as f:
            f.writelines(kept_lines)
    except Exception:
        pass
