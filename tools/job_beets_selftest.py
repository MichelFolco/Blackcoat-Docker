#!/usr/bin/env python3
"""What beets did with each download: the folder-by-folder events of a quiet import (BeetMatchFilter), their mapping onto
finished jobs (JobManager.beets_outcome / apply_beets_results / refresh_review_status). Temp folders only.

Run:  python tools/job_beets_selftest.py
"""
from __future__ import annotations

import asyncio
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.downloads import beets_runner as br  # noqa: E402
from app.downloads import job_manager as jm  # noqa: E402
from app.downloads.job_manager import JobManager  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


# ── events for every folder of a quiet import
f = br.BeetMatchFilter()
for line in [
    "R:\\dl\\Good Album (10 items)", "", "  Match (97.5%):", "  Good Artist - Good Album", "  MusicBrainz, CD, 2020, US", 
    "R:\\dl\\Weak Album (5 items)", "  Match (61.2%):", "  Someone - Weak Album", "  Beatport, Digital Media, 2019", "Skipping.",
    "R:\\dl\\Silent Album (3 items)",
    "R:\\dl\\Disc Set\\Disc 1 (8 items)", "  Match (92.0%):", "  X - Disc Set", "  MusicBrainz, CD, 2001, GB",
]:
    f.feed(line)
f.flush()
ev = {e["path"]: e for e in f.events}
check("a folder with a printed match and no skip was matched", ev["R:\\dl\\Good Album"]["reason"] == "matched" and ev["R:\\dl\\Good Album"]["match"]["pct"] == 97.5, ev.get("R:\\dl\\Good Album"))
check("the match carries title and source", ev["R:\\dl\\Good Album"]["match"]["title"] == "Good Artist - Good Album" and "MusicBrainz" in ev["R:\\dl\\Good Album"]["match"]["source"])
check("a skip after a match is weak, not matched", ev["R:\\dl\\Weak Album"]["reason"] == "weak" and ev["R:\\dl\\Weak Album"]["match"]["pct"] == 61.2)
check("a folder with nothing printed is unknown", ev["R:\\dl\\Silent Album"]["reason"] == "unknown" and ev["R:\\dl\\Silent Album"]["match"] is None)
check("the last folder is settled when the output ends", ev["R:\\dl\\Disc Set\\Disc 1"]["reason"] == "matched")
check("one event per folder", len(f.events) == 4, len(f.events))

# ── mapping onto jobs
tmp = tempfile.mkdtemp()
root = os.path.join(tmp, "dl")


def job(folder, **kw):
    os.makedirs(os.path.join(root, folder), exist_ok=True)
    return {"id": folder, "phase": "complete", "folder": folder, "save_dir": root, "beets": {"status": "waiting"}, **kw}


out = JobManager.beets_outcome
good = job("Good Album")
r = out(good, [{"path": os.path.join(root, "Good Album"), "reason": "matched", "match": {"pct": 97.5, "title": "T", "source": "S"}}], [])
check("matched: percentage, title and source kept", (r["status"], r["pct"], r["title"], r["source"]) == ("matched", 97.5, "T", "S"), r)
disc = job("Disc Set")
r = out(disc, [{"path": os.path.join(root, "Disc Set", "Disc 1"), "reason": "matched", "match": {"pct": 92.0, "title": "X", "source": ""}},
               {"path": os.path.join(root, "Disc Set", "Disc 2"), "reason": "weak", "match": {"pct": 55.0, "title": "Y", "source": ""}}], [])
check("a multi-disc folder takes its worst outcome", r["status"] == "no_match" and r["pct"] == 55.0, r)
r = out(job("Other"), [{"path": os.path.join(root, "Different"), "reason": "weak", "match": None}], [])
check("events for other folders are not this job's", r is None)
sweep_src = os.path.join(root, "Dup Album")
dup = job("Dup Album")
r = out(dup, [{"path": sweep_src, "reason": "duplicate", "match": {"pct": 99.0, "title": "D", "source": ""}}],
        [{"src": sweep_src, "dest": os.path.join(tmp, "NM", "Dup Album"), "reason": "duplicate", "match": {"pct": 99.0, "title": "D", "source": ""}}])
check("swept duplicate: status, moved, destination, the match it had", (r["status"], r["moved"], r["dest"].endswith("Dup Album"), r["pct"]) == ("duplicate", True, True, 99.0), r)
r = out(job("Mystery"), [], [{"src": os.path.join(root, "Mystery"), "dest": os.path.join(tmp, "NM", "Mystery"), "reason": "silent", "match": None}])
check("swept with nothing printed: no match, reason silent", r["status"] == "no_match" and r["reason"] == "silent" and r["moved"], r)
r = out(job("Asis"), [{"path": os.path.join(root, "Asis"), "reason": "asis", "match": None}], [])
check("imported as-is", r["status"] == "as_is")
gone = job("Gone")
os.rmdir(os.path.join(root, "Gone"))
check("folder gone, nothing printed: imported", out(gone, [], [])["status"] == "imported")
check("folder still there, nothing said: still waiting", out(job("Waiting"), [], []) is None)
check("a job without a folder is left alone", out({"id": "x", "phase": "complete"}, [], []) is None)

# ── applying to the job list
history, sent = [], []
jm.storage.log_job_to_history = lambda j: history.append((j["id"], j["beets"]["status"]))


class Conn:
    async def broadcast(self, msg):
        sent.append(msg)


mgr = JobManager.__new__(JobManager)
mgr.connections = Conn()
jobs = {}
for j in (job("A1"), job("A2"), job("A3")):
    jobs[j["id"]] = j
jobs["A3"]["beets"] = {"status": "matched"}                       # settled earlier: not touched
jobs["R"] = {**job("Running"), "phase": "downloading"}
del jobs["R"]["beets"]
mgr.jobs = jobs
events = [{"path": os.path.join(root, "A1"), "reason": "matched", "match": {"pct": 90.0, "title": "t", "source": ""}},
          {"path": os.path.join(root, "A3"), "reason": "weak", "match": None},
          {"path": os.path.join(root, "Running"), "reason": "weak", "match": None}]
asyncio.run(mgr.apply_beets_results(events, []))
check("waiting jobs updated, settled and running jobs not", jobs["A1"]["beets"]["status"] == "matched" and jobs["A2"]["beets"]["status"] == "waiting"
      and jobs["A3"]["beets"]["status"] == "matched" and "beets" not in jobs["R"], {k: v.get("beets") for k, v in jobs.items()})
check("changes are saved to the history and broadcast", history == [("A1", "matched")] and [m["job_id"] for m in sent] == ["A1"] and sent[0]["type"] == "job_progress", (history, sent))

nm = os.path.join(tmp, "NM", "Dup Album")
os.makedirs(nm)
jobs["D"] = {**job("D"), "beets": {"status": "no_match", "moved": True, "dest": nm}}
history.clear(); sent.clear()
asyncio.run(mgr.refresh_review_status())
check("still in NO MATCH: unchanged", jobs["D"]["beets"]["status"] == "no_match" and not history)
os.rmdir(nm)
asyncio.run(mgr.refresh_review_status())
check("left NO MATCH: reviewed", jobs["D"]["beets"]["status"] == "reviewed" and history == [("D", "reviewed")], history)

print("\nAll download-card checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
