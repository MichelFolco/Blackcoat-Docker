#!/usr/bin/env python3
"""Stale beets library rows (app/downloads/stale.py): finding rows whose file is gone, removing them with `beet remove`,
the safeguards (drive offline, mostly missing, wrong row count afterwards), the preview/prune routes and the flags the
quiet import is given. Temp folders, a SQLite "library" and a `beet` stand-in only.

Run:  python tools/stale_selftest.py
"""
from __future__ import annotations

import json
import os
import sqlite3
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="gm_stale_"))
os.environ["GENRE_MANAGER_CONFIG"] = str(TMP / "config.json")
os.environ["GENRE_MANAGER_QUEUE"] = str(TMP / "queue.json")
os.environ["GM_DOWNLOADS_DATA_DIR"] = str(TMP)
os.environ["GM_BEETS_BACKUP_DIR"] = str(TMP / "cfg_backups")
os.environ["GM_BEETS_LIBRARY_BACKUP_DIR"] = str(TMP / "db_backups")
sys.path.insert(0, str(ROOT))

from app import beets_lock  # noqa: E402
from app.downloads import beets_runner, settings, stale  # noqa: E402

LIB, DB, LOG = TMP / "lib", TMP / "library.db", TMP / "beet_calls.log"
MODE = TMP / "mode.txt"
failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


FAKE = r'''
import os, re, sqlite3, sys
args = sys.argv[1:]
cfg = args[1] if args[:1] == ["-c"] else None
if cfg:
    args = args[2:]
db = os.environ["GM_FAKE_DB"]
tmp = os.path.dirname(db)
open(os.path.join(tmp, "beet_calls.log"), "a", encoding="utf-8").write(" ".join(args) + "\n")
mode = open(os.path.join(tmp, "mode.txt"), encoding="utf-8").read().strip() if os.path.exists(os.path.join(tmp, "mode.txt")) else ""
if args[:2] == ["remove", "-f"]:
    ids = [int(a.split(":")[1]) for a in args[2:] if a != ","]
    conn = sqlite3.connect(db)
    if mode == "greedy":
        conn.execute("DELETE FROM items")
    elif mode == "fail":
        sys.exit(1)
    else:
        conn.executemany("DELETE FROM items WHERE id = ?", [(i,) for i in ids])
    conn.commit()
    conn.close()
    sys.exit(0)
sys.exit(0)
'''


def world(present, missing_rel, extra_missing=0):
    LIB.mkdir(parents=True, exist_ok=True)
    if DB.exists():
        DB.unlink()
    conn = sqlite3.connect(DB)
    conn.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, album_id INTEGER, path BLOB)")
    n = 0
    for rel in present:
        n += 1
        (LIB / rel).parent.mkdir(parents=True, exist_ok=True)
        (LIB / rel).write_bytes(b"x")
        conn.execute("INSERT INTO items VALUES (?, 1, ?)", (n, rel.encode()))
    for rel in missing_rel:
        n += 1
        conn.execute("INSERT INTO items VALUES (?, 2, ?)", (n, rel.encode()))
    conn.execute("INSERT INTO items VALUES (?, 3, ?)", (n + 1, str(LIB / "Abs" / "gone.mp3").encode()))     # an absolute path
    n += 1
    for i in range(extra_missing):
        n += 1
        conn.execute("INSERT INTO items VALUES (?, 4, ?)", (n, f"Gone/{i}.mp3".encode()))
    conn.commit()
    conn.close()
    LOG.write_text("", encoding="utf-8")
    MODE.write_text("", encoding="utf-8")


def rows():
    c = sqlite3.connect(DB)
    try:
        return [r[0] for r in c.execute("SELECT id FROM items ORDER BY id")]
    finally:
        c.close()


def calls():
    return [l for l in LOG.read_text(encoding="utf-8").splitlines() if l]


# ── set up the fake beet and a config naming the library
py = TMP / "fake_beet.py"
py.write_text(FAKE, encoding="utf-8")
os.environ["GM_FAKE_DB"] = str(DB)
if os.name == "nt":
    wrapper = TMP / "fake_beet.cmd"
    wrapper.write_text(f'@"{sys.executable}" "{py}" %*\r\n', encoding="utf-8")
else:
    wrapper = TMP / "fake_beet"
    wrapper.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{py}" "$@"\n', encoding="utf-8")
    wrapper.chmod(0o755)
main = TMP / "main.yaml"
main.write_text(f"directory: {LIB.as_posix()}\nlibrary: {DB.as_posix()}\n", encoding="utf-8")
(TMP / "config.json").write_text(json.dumps({"music_root": str(LIB), "backup_root": str(TMP / "bk")}), encoding="utf-8")
settings.set_beets_settings({"beet_command": str(wrapper), "main_beet_config": str(main)})

# ── finding
world(["A/01.mp3", "A/02.mp3"], ["B/01.mp3", "B/02.mp3"])
f = stale.find(str(LIB), str(DB))
check("find: rows whose file is gone, relative and absolute paths", [m["id"] for m in f["missing"]] == [3, 4, 5] and f["total"] == 5 and not f["refused"], f)
check("preview: counts and a sample, nothing removed", stale.preview()["stale"] == 3 and rows() == [1, 2, 3, 4, 5])

# ── pruning
r = stale.prune(str(main))
check("prune: only the missing rows go, with a copy of the database made first", rows() == [1, 2] and r["removed"] == 3 and r["stale"] == 3 and list((TMP / "db_backups").glob("library_*_prune.db")), (rows(), r))
check("prune: beet is asked with an OR query and no file deletion", calls() == ["remove -f id:3 , id:4 , id:5"], calls())
check("prune: says what it did", "Removed 3 library entries" in r["note"], r)
LOG.write_text("", encoding="utf-8")
r = stale.prune(str(main))
check("prune: nothing stale, beet is not called", r["removed"] == 0 and not r["note"] and calls() == [])

# ── safeguards
world(["A/01.mp3"], ["B/01.mp3"])
orig_dir = main.read_text(encoding="utf-8")
main.write_text(f"directory: {(TMP / 'unplugged').as_posix()}\nlibrary: {DB.as_posix()}\n", encoding="utf-8")
r = stale.prune(str(main))
check("drive offline: the music folder is missing, nothing is removed", rows() == [1, 2, 3] and "not reachable" in r["note"] and calls() == [], r)
main.write_text(orig_dir, encoding="utf-8")
world(["A/01.mp3"], [], extra_missing=40)
r = stale.prune(str(main))
check("mostly missing: refused as a likely offline drive", len(rows()) == 42 and "offline" in r["note"] and calls() == [], r)
world(["A/01.mp3", "A/02.mp3"], ["B/01.mp3"])
MODE.write_text("greedy", encoding="utf-8")
r = stale.prune(str(main))
check("wrong row count afterwards: the copy is put back", rows() == [1, 2, 3, 4] and r["removed"] == 0 and "put back" in r["error"], (rows(), r))
world(["A/01.mp3"], ["B/01.mp3"])
MODE.write_text("fail", encoding="utf-8")
r = stale.prune(str(main))
check("beet fails: reported, nothing lost, never raises", rows() == [1, 2, 3] and "could not remove" in r["error"], r)
MODE.write_text("", encoding="utf-8")
settings.set_beets_settings({"main_beet_config": str(TMP / "nothing.yaml")})
r = stale.prune("")
check("no config naming the library: nothing happens", r == {"stale": 0, "removed": 0, "note": "", "error": ""}, r)
settings.set_beets_settings({"main_beet_config": str(main)})

# ── the routes
from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402

http = TestClient(app)
world(["A/01.mp3"], ["B/01.mp3", "B/02.mp3"])
body = http.get("/api/downloads/beets/stale").json()
check("GET /beets/stale", body["stale"] == 3 and body["available"] and body["total"] == 4, body)
token = beets_lock.acquire("import", "x")
check("POST /beets/stale/prune is refused while beets is busy", http.post("/api/downloads/beets/stale/prune").status_code == 409)
beets_lock.release(token)
body = http.post("/api/downloads/beets/stale/prune").json()
check("POST /beets/stale/prune removes and releases the lock", body["removed"] == 3 and rows() == [1] and not beets_lock.is_busy(), body)

# ── the quiet import
cmd = beets_runner.build_import_command("D:/dl")
check("quiet import: -q and -I (no incremental), folder last", cmd[-3:] == ["-q", "-I", "D:/dl"] and cmd[-4] == "import", cmd)

print("\nAll stale-library checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
