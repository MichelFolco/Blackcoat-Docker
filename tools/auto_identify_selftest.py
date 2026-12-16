#!/usr/bin/env python3
"""Automatic identification of each finished download (app/downloads/service.py: _on_download_complete, _identify_job).

A download that finishes is queued for beets, imported on its own (only its folder), one at a time and in the order
they finished; the card status goes queued -> identifying -> the outcome. Also: the sweep stays inside that folder,
a busy beets makes it wait, switching the option off hands the download back, a failed run says why.
Temp folders and a `beet` stand-in only.

Run:  python tools/auto_identify_selftest.py
"""
from __future__ import annotations

import asyncio
import os
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="gm_autoid_"))
os.environ["GENRE_MANAGER_CONFIG"] = str(TMP / "config.json")
os.environ["GENRE_MANAGER_QUEUE"] = str(TMP / "queue.json")
os.environ["GM_DOWNLOADS_DATA_DIR"] = str(TMP)
os.environ["GM_BEETS_BACKUP_DIR"] = str(TMP / "cfg_backups")
os.environ["GM_BEETS_LIBRARY_BACKUP_DIR"] = str(TMP / "db_backups")
os.environ["GM_FAKE_LOG"] = str(TMP / "beet.log")
sys.path.insert(0, str(ROOT))

from app import beets_lock  # noqa: E402
from app.downloads import service, settings  # noqa: E402

SAVE, NOMATCH, LOG = TMP / "dl", TMP / "nomatch", TMP / "beet.log"
failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


FAKE = r'''
import os, shutil, sys, time
args = sys.argv[1:]
if args[:1] == ["-c"]:
    args = args[2:]
if args[:1] != ["import"]:
    sys.exit(0)
target = args[-1]
name = os.path.basename(target)
log = open(os.environ["GM_FAKE_LOG"], "a", encoding="utf-8")
log.write("start %.3f %s | %s\n" % (time.time(), target, " ".join(args[:-1]))); log.flush()
if "Slow" in name:
    time.sleep(0.4)
if "Matchy" in name or "Slow" in name:
    print(target + " (3 items)", flush=True)
    print("Match (91.0%):", flush=True)
    print("Artist - Album", flush=True)
    shutil.rmtree(target)                       # beets moved the files away
log.write("end %.3f %s\n" % (time.time(), target)); log.flush()
sys.exit(3 if "Fail" in name else 0)
'''

py = TMP / "fake_beet.py"
py.write_text(FAKE, encoding="utf-8")
if os.name == "nt":
    wrapper = TMP / "fake_beet.cmd"
    wrapper.write_text(f'@"{sys.executable}" "{py}" %*\r\n', encoding="utf-8")
else:
    wrapper = TMP / "fake_beet"
    wrapper.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{py}" "$@"\n', encoding="utf-8")
    wrapper.chmod(0o755)
SAVE.mkdir()
settings.set_save_dir(str(SAVE))
settings.set_beets_settings({"beet_command": str(wrapper), "no_match_dir": str(NOMATCH), "main_beet_config": ""})
settings.set_auto_beet_start(True)
service.AUTO_RETRY_SECONDS = 0.05
jm = service.job_manager


def add_job(jid, folder, phase="complete"):
    d = SAVE / folder
    d.mkdir(exist_ok=True)
    (d / "01.mp3").write_bytes(b"x")
    jm.jobs[jid] = {"id": jid, "phase": phase, "save_dir": str(SAVE), "folder": folder, "added_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                    "beets": {"status": "waiting"}}
    return jm.jobs[jid]


def status(job):
    return (job.get("beets") or {}).get("status")


async def until(job, wanted, timeout=8.0):
    end = time.time() + timeout
    while time.time() < end:
        if status(job) in wanted:
            return True
        await asyncio.sleep(0.02)
    return False


def log_lines():
    return LOG.read_text(encoding="utf-8").splitlines() if LOG.exists() else []


async def main():
    service._auto_queue = asyncio.Queue()
    jm.on_download_complete = service._on_download_complete
    worker = asyncio.create_task(service._auto_identify_worker())
    try:
        # ── one download: queued at once, then the outcome; beets is given that folder only
        a = add_job("a", "Matchy One")
        sibling = SAVE / "Sibling Folder"
        sibling.mkdir()
        (sibling / "02.mp3").write_bytes(b"x")
        await service._on_download_complete(a)
        check("a finished download is queued for beets at once", status(a) == "queued", status(a))
        check("... and ends up matched", await until(a, {"matched"}), status(a))
        starts = [l for l in log_lines() if l.startswith("start")]
        check("beets is run on that download's folder only, without the incremental memory", len(starts) == 1 and starts[0].split("|")[0].endswith(str(SAVE / "Matchy One") + " ") and "-q -I" in starts[0], starts)
        check("the other folder in the download directory is left alone", (sibling / "02.mp3").exists())

        # ── two at once: one at a time, in the order they finished
        LOG.write_text("", encoding="utf-8")
        s1, s2 = add_job("s1", "Slow One"), add_job("s2", "Slow Two")
        await service._on_download_complete(s1)
        await service._on_download_complete(s2)
        check("both are queued", status(s1) == "queued" and status(s2) == "queued")
        ok = await until(s1, {"matched"}) and await until(s2, {"matched"})
        events = []
        for l in log_lines():
            kind, _t, rest = l.split(" ", 2)
            events.append(kind + ":" + os.path.basename(rest.split(" | ")[0].strip()))
        check("they run one after the other, first finished first", ok and events == ["start:Slow One", "end:Slow One", "start:Slow Two", "end:Slow Two"], events)

        # ── a run that leaves the files: the sweep takes that folder to NO MATCH, the sibling stays
        sl = add_job("sl", "Silent One")
        await service._on_download_complete(sl)
        check("beets said nothing and left the files: moved to NO MATCH, card says so", await until(sl, {"no_match"}) and sl["beets"]["moved"] is True and not (SAVE / "Silent One").exists(), sl["beets"])
        check("the fresh folder next to it is not swept", (sibling / "02.mp3").exists())

        # ── no NO MATCH folder: failed run says why, quiet run says the files are still there
        settings.set_beets_settings({"no_match_dir": ""})
        f = add_job("f", "Fail One")
        await service._on_download_complete(f)
        check("a failing run is reported with its exit code", await until(f, {"failed"}) and "code 3" in f["beets"]["error"], f.get("beets"))
        u = add_job("u", "Quiet One")
        await service._on_download_complete(u)
        check("a run that changes nothing is 'unresolved', not left as identifying", await until(u, {"unresolved"}), status(u))
        settings.set_beets_settings({"no_match_dir": str(NOMATCH)})

        # ── beets busy with something else: wait, then go
        token = beets_lock.acquire("review", "x")
        b = add_job("b", "Matchy Busy")
        await service._on_download_complete(b)
        await asyncio.sleep(0.3)
        check("while beets is busy the download stays queued", status(b) == "queued", status(b))
        beets_lock.release(token)
        check("... and is identified once beets is free", await until(b, {"matched"}), status(b))

        # ── option switched off while queued: handed back; switched on: picked up again
        token = beets_lock.acquire("review", "x")
        w = add_job("w", "Matchy Wait")
        await service._on_download_complete(w)
        settings.set_auto_beet_start(False)
        check("switching the option off hands a queued download back", await until(w, {"waiting"}), status(w))
        beets_lock.release(token)
        await asyncio.sleep(0.2)
        check("... and nothing runs on it", status(w) == "waiting" and (SAVE / "Matchy Wait").exists())
        n = await service.queue_waiting_jobs()
        check("with the option off nothing is queued", n == 0 and status(w) == "waiting")
        settings.set_auto_beet_start(True)
        n = await service.queue_waiting_jobs()
        check("switching it on queues what is waiting", n >= 1 and status(w) in ("queued", "identifying", "matched"), (n, status(w)))
        check("... and it is identified", await until(w, {"matched"}), status(w))

        # ── a folder that is gone by the time its turn comes
        token = beets_lock.acquire("review", "x")
        g = add_job("g", "Matchy Gone")
        await service._on_download_complete(g)
        import shutil
        shutil.rmtree(SAVE / "Matchy Gone")
        beets_lock.release(token)
        check("a folder that left meanwhile counts as imported", await until(g, {"imported"}), status(g))

        # ── what is not queued
        before = len(log_lines())
        e = add_job("e", "Matchy Error", phase="error")
        await service._on_download_complete(e)
        settings.set_auto_beet_start(False)
        d = add_job("d", "Matchy Off")
        await service._on_download_complete(d)
        await asyncio.sleep(0.2)
        check("a failed download and an 'off' option queue nothing", status(e) == "waiting" and status(d) == "waiting" and len(log_lines()) == before)
        settings.set_auto_beet_start(True)
    finally:
        worker.cancel()
        try:
            await worker
        except (asyncio.CancelledError, Exception):
            pass


asyncio.run(main())
print("\nAll automatic-identification checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
