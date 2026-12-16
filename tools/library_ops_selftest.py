#!/usr/bin/env python3
"""NO MATCH browser, move into the library, duplicate lookup and hold-and-replace (app/downloads/library_ops.py,
service.py). beets, Navidrome and the music folder are faked with temp folders.

Run:  python tools/library_ops_selftest.py
"""
from __future__ import annotations

import asyncio
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
TMP = Path(tempfile.mkdtemp())
os.environ["GENRE_MANAGER_DATA"] = str(TMP / "data")
os.environ["GM_DOWNLOADS_DATA_DIR"] = str(TMP / "data")

from app import navidrome_reader as nr  # noqa: E402
from app.downloads import library_ops as lo, service  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print(("ok    " + name) if ok else ("FAIL  " + name + (f"  [{detail}]" if detail else "")))
    if not ok:
        failures.append(name)


NOMATCH, LIB = TMP / "nomatch", TMP / "music"
NOMATCH.mkdir(); LIB.mkdir()
lo.HOLD_DIR = str(TMP / "hold")
lo.settings.get_beets_settings = lambda: {"no_match_dir": str(NOMATCH), "main_beet_config": "", "beet_command": "beet", "no_match_beet_config": "x"}
lo.load_config = lambda: {"music_root": str(LIB)}
CALLS = []


async def fake_beet(cmd):
    CALLS.append(cmd)
    return 0, ""


lo._run_beet = fake_beet
lo.stale.prune = lambda cfg="": {"removed": 0, "error": ""}


def mk(base: Path, rel: str, data: bytes = b"x" * 10):
    p = base / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return p


def code(fn, *a, **k):
    try:
        fn(*a, **k)
    except lo.OpsError as e:
        return e.status
    return 200


# ── browsing
mk(NOMATCH, "Artist X - Album Y/01 a.mp3"); mk(NOMATCH, "Artist X - Album Y/02 b.mp3"); mk(NOMATCH, "Artist X - Album Y/cover.jpg")
mk(NOMATCH, "Multi/Disc 1/01.flac"); mk(NOMATCH, "loose.mp3")
b = lo.browse("")
names = {f["name"]: f for f in b["folders"]}
check("browse: folders with audio counts, loose files listed", names["Artist X - Album Y"]["audio"] == 2 and names["Artist X - Album Y"]["direct"] == 2
      and names["Multi"]["has_subfolders"] and names["Multi"]["direct"] == 0 and [f["name"] for f in b["files"]] == ["loose.mp3"], b)
check("browse: a level down has its parent", lo.browse("Multi")["parent"] == "" and lo.browse("Multi/Disc 1")["parent"] == "Multi")
for bad in ("..", "../x", "Multi/../..", "C:/Windows", "/etc"):
    check(f"path {bad!r} refused", code(lo.browse, bad) in (400, 404), bad)
check("root cannot be moved or deleted", code(lo.delete_folder, "") == 400 and code(lo.prepare_move, "", "A", "B") == 400)

# ── describe
d = lo.describe("Artist X - Album Y")
check("describe: names from 'Artist - Album', 2 files", d["artist"] == "Artist X" and d["album"] == "Album Y" and d["file_count"] == 2 and d["source"] == "folder name", d)

# ── move: new destination
r = lo.prepare_move("Artist X - Album Y", "Artist X", "Album Y")
check("move: folder lands in <library>/<Artist>/<Album>", r["status"] == "moved" and (LIB / "Artist X" / "Album Y" / "01 a.mp3").is_file() and not (NOMATCH / "Artist X - Album Y").exists(), r)
check("move: names are cleaned for the file system", lo.clean_name('AC/DC: "Back" ?') == "AC_DC_ _Back_" or "/" not in lo.clean_name("AC/DC"), lo.clean_name("AC/DC"))
r = asyncio.run(lo.add_in_place(str(LIB / "Artist X" / "Album Y"), singleton=False))
cmd = CALLS[-1]
check("beets add: in place, as-is, quiet", r["ok"] and all(f in cmd for f in ("-A", "-C", "-M", "-W", "-I", "-q")) and "-s" not in cmd and cmd[-1].endswith("Album Y"), cmd)

# ── move: destination exists
mk(NOMATCH, "Again/01 a.mp3", b"new"); mk(NOMATCH, "Again/03 c.mp3", b"new")
r = lo.prepare_move("Again", "Artist X", "Album Y")
check("move onto an existing folder: conflict with its files, nothing moved", r["status"] == "conflict" and r["existing"]["file_count"] == 2
      and (NOMATCH / "Again").is_dir() and r["suggested_album"] == "Album Y (2)", r)
r = lo.prepare_move("Again", "Artist X", "Album Y", "merge")
files = sorted(p.name for p in (LIB / "Artist X" / "Album Y").iterdir())
check("merge: both kept, a taken name gets (2)", r["status"] == "moved" and r["merged"] and "01 a (2).mp3" in files and "03 c.mp3" in files and "01 a.mp3" in files, files)
mk(NOMATCH, "Over/09 z.mp3")
r = lo.prepare_move("Over", "Artist X", "Album Y", "overwrite")
files = sorted(p.name for p in (LIB / "Artist X" / "Album Y").iterdir())
check("overwrite: the old folder is replaced", r["status"] == "moved" and files == ["09 z.mp3"], files)
mk(NOMATCH, "Other/01.mp3")
r = lo.prepare_move("Other", "Artist X", "Album Y (2)")
check("rename: another name just lands beside it", r["status"] == "moved" and (LIB / "Artist X" / "Album Y (2)" / "01.mp3").is_file())
check("missing artist or album refused", code(lo.prepare_move, "Multi", "", "A") == 400)
check("conflict choice validated", code(lo.prepare_move, "Multi", "A", "B", "destroy") == 400)

# ── busy beets blocks everything
from app import beets_lock  # noqa: E402
tok = beets_lock.acquire("import", "x")
check("move and delete refused while beets is busy", code(lo.prepare_move, "Multi", "A", "B") == 409 and code(lo.delete_folder, "Multi") == 409)
beets_lock.release(tok)

# ── delete
res = lo.delete_folder("Multi")
check("delete: permanent, reports what went", res["files"] == 1 and not (NOMATCH / "Multi").exists())
check("empty parents are tidied", not any(p.is_dir() and not any(p.iterdir()) for p in NOMATCH.iterdir()))

# ── duplicates
SNAP = [
    {"id": "t1", "track": "One", "artist": "Daft Punk", "album_artist": "Daft Punk", "album": "Discovery", "album_id": "a1", "path": "Daft Punk/Discovery/01 One.flac", "track_no": 1},
    {"id": "t2", "track": "Two", "artist": "Daft Punk", "album_artist": "Daft Punk", "album": "Discovery", "album_id": "a1", "path": "Daft Punk/Discovery/02 Two.flac", "track_no": 2},
    {"id": "t3", "track": "Hello", "artist": "Adele", "album_artist": "Adele", "album": "25 (Deluxe Edition)", "album_id": "a2", "path": "Adele/25/01 Hello.mp3", "track_no": 1},
    {"id": "t4", "track": "Hello", "artist": "Other", "album_artist": "Other", "album": "Cover Songs", "album_id": "a3", "path": "Other/Cover/01 Hello.mp3", "track_no": 1},
]
for t in SNAP:
    mk(LIB, t["path"], b"y" * 20)
nr.get_all_tracks = lambda config: SNAP
r = lo.find_duplicates("Daft Punk", "Discovery")
m = r["matches"][0]
check("duplicate: exact album match lists its files and formats", r["duplicate"] and r["exact"] and m["track_count"] == 2 and m["formats"] == ["FLAC"] and [f["name"] for f in m["files"]] == ["01 One.flac", "02 Two.flac"], r)
check("duplicate: case and punctuation do not matter, still exact by name", lo.find_duplicates("daft punk", "DISCOVERY!")["duplicate"])
r = lo.find_duplicates("Adele", "25")
check("duplicate: edition words make it 'similar', not exact", r["duplicate"] and not r["exact"] and r["matches"][0]["level"] == "similar", r)
check("duplicate: unknown album is none", not lo.find_duplicates("Daft Punk", "Homework")["duplicate"])
check("duplicate: single matches artist + title only", lo.find_duplicates("Adele", "", "track", ["Hello"])["matches"][0]["artist"] == "Adele"
      and len(lo.find_duplicates("Adele", "", "track", ["Hello"])["matches"]) == 1)
mk(LIB, "Brand New/Fresh Album/01.mp3")
r = lo.find_duplicates("Brand New", "Fresh Album")
check("duplicate: a folder on disk the library does not know yet", r["duplicate"] and r["matches"][0]["source"] == "disk", r)
check("accents and 'The' are ignored", lo.norm("The Beyoncé") == lo.norm("beyonce") and lo.norm("Rock & Roll") == lo.norm("rock and roll"))
check("edition words stripped", lo.norm("Abbey Road (2019 Remastered)") == lo.norm("Abbey Road") and lo.norm("Thriller - Special Edition") == lo.norm("Thriller"))

# ── hold, release, restore
nr.get_tracks_by_ids = lambda config, ids: [t for t in SNAP if t["id"] in set(ids)]
spec = lo.replace_spec(lo.find_duplicates("Daft Punk", "Discovery")["matches"])
check("replace spec carries ids only", spec["track_ids"] == ["t1", "t2"] and spec["state"] == "pending" and "files" not in spec)
r = lo.hold("job1", spec)
check("hold: old files set aside, library folder untouched until release", r["held"] == 2 and not (LIB / "Daft Punk/Discovery/01 One.flac").exists() and (Path(lo.HOLD_DIR) / "job1" / "manifest.json").is_file())
res = asyncio.run(lo.restore("job1"))
check("restore: files back, beets re-added in place", res["restored"] == 2 and (LIB / "Daft Punk/Discovery/01 One.flac").is_file() and not (Path(lo.HOLD_DIR) / "job1").exists() and CALLS[-1][-1].endswith("Discovery"), res)
lo.hold("job2", spec)
lo.release("job2")
check("release: gone for good, empty folders removed", not (LIB / "Daft Punk/Discovery").exists() and not (LIB / "Daft Punk").exists() and not (Path(lo.HOLD_DIR) / "job2").exists())

# ── service wrapper: held, then decided by the beets outcome
mk(LIB, "Daft Punk/Discovery/01 One.flac", b"old"); mk(LIB, "Daft Punk/Discovery/02 Two.flac", b"old")
SAVE = TMP / "dl"; mk(SAVE, "Daft Punk - Discovery/01.mp3")
jobs = service.job_manager.jobs
jobs.clear()
jobs["j"] = {"id": "j", "phase": "complete", "folder": "Daft Punk - Discovery", "save_dir": str(SAVE), "replace": dict(spec), "beets": {"status": "waiting"}}
published = []


async def fake_publish(js):
    published.extend(js)


service.job_manager._publish_changed = fake_publish
service.library_ops = lo
changed = []


async def fake_lib(force=False, source="import"):
    changed.append(source)


service._library_changed = fake_lib


async def core_ok(save_dir, automatic=False, only=None):
    assert not (LIB / "Daft Punk/Discovery/01 One.flac").exists()          # the old files are out of the way while beets runs
    jobs["j"]["beets"] = {"status": "matched"}
    return {"ok": True}


service._run_import = core_ok
asyncio.run(service.run_import(str(SAVE), only=str(SAVE / "Daft Punk - Discovery")))
check("overwrite import ok: old files deleted, job says replaced, Navidrome told again", jobs["j"]["replace"]["state"] == "replaced" and not (LIB / "Daft Punk/Discovery").exists() and changed == ["import"], (jobs["j"]["replace"], changed))

mk(LIB, "Daft Punk/Discovery/01 One.flac", b"old"); mk(LIB, "Daft Punk/Discovery/02 Two.flac", b"old")
jobs["j"] = {"id": "j", "phase": "complete", "folder": "Daft Punk - Discovery", "save_dir": str(SAVE), "replace": dict(spec), "beets": {"status": "waiting"}}


async def core_nomatch(save_dir, automatic=False, only=None):
    jobs["j"]["beets"] = {"status": "no_match"}
    return {"ok": True}


service._run_import = core_nomatch
asyncio.run(service.run_import(str(SAVE), only=str(SAVE / "Daft Punk - Discovery")))
check("overwrite import not matched: old files are back", jobs["j"]["replace"]["state"] == "kept" and (LIB / "Daft Punk/Discovery/01 One.flac").read_bytes() == b"old")

mk(LIB, "Daft Punk/Discovery/01 One.flac", b"old")
jobs["j"] = {"id": "j", "phase": "complete", "folder": "Daft Punk - Discovery", "save_dir": str(SAVE), "replace": dict(spec), "beets": {"status": "waiting"}}


async def core_boom(save_dir, automatic=False, only=None):
    raise service.ServiceError(409, "busy")


service._run_import = core_boom
try:
    asyncio.run(service.run_import(str(SAVE), only=str(SAVE / "Daft Punk - Discovery")))
except service.ServiceError:
    pass
check("import that could not start puts the old files back", (LIB / "Daft Punk/Discovery/01 One.flac").is_file() and jobs["j"]["replace"]["state"] == "kept")

# ── Clear finished
jm = service.job_manager
jm.jobs.clear()
def J(i, phase, status=None, moved=False):
    jm.jobs[i] = {"id": i, "phase": phase, "folder": i, "save_dir": "x", "beets": ({"status": status, "moved": moved} if status else {})}
J("matched", "complete", "matched"); J("imported", "complete", "imported"); J("reviewed", "partial", "reviewed"); J("asis", "complete", "as_is")
J("nm_moved", "complete", "no_match", True); J("dup_moved", "complete", "duplicate", True)
J("nm_here", "complete", "no_match", False); J("waiting", "complete", "waiting"); J("failed", "complete", "failed"); J("unres", "complete", "unresolved")
J("running", "downloading"); J("err", "error")
n = asyncio.run(jm.clear_completed())
check("clear finished removes everything that needs nothing more", n == 6 and set(jm.jobs) == {"nm_here", "waiting", "failed", "unres", "running", "err"}, (n, sorted(jm.jobs)))
check("clearing again with nothing clearable removes none", asyncio.run(jm.clear_completed()) == 0)

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
