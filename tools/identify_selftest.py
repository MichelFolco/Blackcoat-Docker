#!/usr/bin/env python3
"""Self-test for app/downloads/identify.py (identify files already in the library with beets).

    python tools/identify_selftest.py

Everything is fake and temporary: a SQLite "beets library", a `beet` stand-in that edits it (and can crash on purpose,
the way beets 2.10 does for a one-track album in singleton mode), stubbed Navidrome lookups. Real asyncio, real
interactive sessions, real beets_lock. Checks planning and routing, the lock held across all steps, the commands beets
is given, verification and restore after a crash, cancel, and the genre decision with its hold on the files.
"""
from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import sys
import tempfile
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="gm_identify_"))
os.environ["GENRE_MANAGER_CONFIG"] = str(TMP / "config.json")
os.environ["GENRE_MANAGER_QUEUE"] = str(TMP / "queue.json")
os.environ["GM_DOWNLOADS_DATA_DIR"] = str(TMP)
os.environ["GM_BEETS_BACKUP_DIR"] = str(TMP / "cfg_backups")
os.environ["GM_BEETS_LIBRARY_BACKUP_DIR"] = str(TMP / "db_backups")
os.environ["GM_IDENTIFY_DIR"] = str(TMP / "ops")
sys.path.insert(0, str(ROOT))

from app import beets_lock  # noqa: E402
from app.downloads import host, identify, nomatch_session, service, settings  # noqa: E402

LIB = TMP / "lib"
DB = TMP / "library.db"
LOG = TMP / "beet_calls.log"
GHOST_IDS = TMP / "ghost_ids.txt"
GENRE_FLAG = TMP / "write_genres.flag"

FAKE = r'''
import os, re, sqlite3, sys
args = sys.argv[1:]
cfg = args[1]
args = args[2:]
text = open(cfg, encoding="utf-8").read()
db = re.search(r"^library:\s*(.+)$", text, re.M).group(1).strip()
directory = re.search(r"^directory:\s*(.+)$", text, re.M).group(1).strip()
tmp = os.path.dirname(db)
with open(os.path.join(tmp, "beet_calls.log"), "a", encoding="utf-8") as f:
    f.write(" ".join(args) + "\n")
if args[0] == "update":
    sys.exit(0)
assert args[0] == "import" and "-L" in args
query = args[-1]
conn = sqlite3.connect(db)
field, _, value = query.partition(":")
rows = conn.execute("SELECT id, path FROM items WHERE %s = ?" % ("album_id" if field == "album_id" else "id"), (int(value),)).fetchall()
print(directory + "/" + (rows[0][1].decode() if rows else "?"), flush=True)
print("  Match (93.9%):", flush=True)
sys.stdout.write("\u279c [A]pply, More candidates, Skip, aBort?")
sys.stdout.flush()
answer = sys.stdin.readline().strip().lower()
print("")
if answer == "a":
    ghost = os.path.join(tmp, "ghost_ids.txt")
    if field == "id" and os.path.exists(ghost) and str(value) in open(ghost).read().split():
        conn.execute("DELETE FROM items WHERE id = ?", (int(value),))
        conn.execute("INSERT INTO items (id, path) VALUES (?, NULL)", (900 + int(value),))
        conn.commit()
        print("Traceback: NotFoundError: No matching Album found", flush=True)
        sys.exit(1)
    for i, p in rows:
        conn.execute("UPDATE items SET mb_albumid = 'mb-' || id WHERE id = ?", (i,))
        if os.path.exists(os.path.join(tmp, "write_genres.flag")):
            open(os.path.join(directory, p.decode()) + ".genres", "w", encoding="utf-8").write("Pop;Rock")
    conn.commit()
print("done", flush=True)
'''

PASSED, FAILED = [], []
CALLS: list = []        # every event the app broadcast
LIBRARY_CHANGED = [0]


check_tests: list = []


def test(name):
    def wrap(fn):
        async def run():
            try:
                await fn()
                PASSED.append(name)
                print(f"ok    {name}")
            except Exception:  # noqa: BLE001
                FAILED.append(name)
                print(f"FAIL  {name}\n{traceback.format_exc()}")
        check_tests.append(run)
        return fn
    return wrap


# ---- the fake world ------------------------------------------------------------------------------
ITEMS = [  # id, album_id, relative path, title, navidrome id
    (1, 1, "Alpha/01.mp3", "A1", "t1"), (2, 1, "Alpha/02.mp3", "A2", "t2"), (3, 1, "Alpha/03.mp3", "A3", "t3"),
    (4, 2, "Solo/01.mp3", "S1", "t4"),
    (5, None, "Singles/x.mp3", "X", "t5"),
    (6, 3, "_NO MATCH/Foo/01.mp3", "F1", "t6"), (7, 3, "_NO MATCH/Foo/02.mp3", "F2", "t7"),
]
NAV = {tid: str(LIB / rel) for _i, _a, rel, _t, tid in ITEMS}
NAV["t8"] = str(LIB / "Other" / "z.mp3")          # known to Navidrome, not to beets


def build_world():
    LIB.mkdir(parents=True, exist_ok=True)
    if DB.exists():
        DB.unlink()
    conn = sqlite3.connect(DB)
    conn.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, album_id INTEGER, path BLOB, title TEXT, mb_albumid TEXT)")
    for i, a, rel, t, _tid in ITEMS:
        conn.execute("INSERT INTO items VALUES (?,?,?,?,NULL)", (i, a, rel.encode(), t))
    conn.commit()
    conn.close()
    for p in list(LIB.rglob("*.genres")):
        p.unlink()
    for _i, _a, rel, _t, _tid in ITEMS:
        (LIB / rel).parent.mkdir(parents=True, exist_ok=True)
        (LIB / rel).touch()                      # the audio file itself exists (a missing one is a stale row, see stale.py)
        Path(str(LIB / rel) + ".genres").write_text("Techno", encoding="utf-8")
    LOG.write_text("", encoding="utf-8")
    for f in (GHOST_IDS, GENRE_FLAG):
        f.unlink(missing_ok=True)


def install_stubs():
    wrapper = TMP / ("fake_beet.cmd" if os.name == "nt" else "fake_beet")
    py = TMP / "fake_beet.py"
    py.write_text(FAKE, encoding="utf-8")
    if os.name == "nt":
        wrapper.write_text(f'@"{sys.executable}" "{py}" %*\r\n', encoding="utf-8")
    else:
        wrapper.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{py}" "$@"\n', encoding="utf-8")
        wrapper.chmod(0o755)
    reid = TMP / "reid.yaml"
    reid.write_text(f"directory: {LIB.as_posix()}\nlibrary: {DB.as_posix()}\nimport:\n    move: no\n", encoding="utf-8")
    nm = TMP / "nm.yaml"
    nm.write_text("import:\n    move: yes\n", encoding="utf-8")
    (TMP / "config.json").write_text(json.dumps({"music_root": str(LIB), "backup_root": str(TMP / "bk")}), encoding="utf-8")
    settings.set_beets_settings({"beet_command": str(wrapper), "reid_beet_config": str(reid), "no_match_beet_config": str(nm),
                                 "no_match_dir": str(LIB / "_NO MATCH")})
    settings.set_save_dir(str(TMP / "downloads"))

    host.resolve_tracks = lambda ids: [{"id": i, "path": NAV[i], "title": i.upper(), "artist": "Art", "album": "Alb", "album_id": ""} for i in ids if i in NAV]
    host.tracks_of_albums = lambda album_ids: {"A1": ["t1", "t2", "t3"]}.get(album_ids[0], []) if album_ids else []
    host.read_genres = lambda p: [g for g in Path(p + ".genres").read_text(encoding="utf-8").split(";") if g]
    RESTORED.clear()

    def restore(track_id, path, genres):
        RESTORED.append((track_id, path, list(genres)))
        Path(path + ".genres").write_text(";".join(genres), encoding="utf-8")
    host.restore_genres = restore

    async def collect(msg):
        CALLS.append(msg)

    async def changed(**_kw):
        LIBRARY_CHANGED[0] += 1
    identify.hooks.broadcast = collect
    identify.hooks.library_changed = changed
    service.connections.broadcast = collect


RESTORED: list = []


def calls():
    return [l for l in LOG.read_text(encoding="utf-8").splitlines() if l]


async def drive(answers, op_id=None, timeout=20):
    """Answer interactive prompts until the operation ends. `answers` is a list used in order (default 'a')."""
    end = asyncio.get_event_loop().time() + timeout
    n = 0
    samples = []
    while asyncio.get_event_loop().time() < end:
        op = identify._ops[op_id] if op_id else None
        if op is not None and op["status"] != "running":
            return samples
        samples.append(beets_lock.is_busy())
        s = nomatch_session.get_active()
        if s is not None and s.last_prompt:
            await s.submit_answer(answers[n] if n < len(answers) else "a")
            n += 1
        await asyncio.sleep(0.03)
    raise AssertionError("operation did not finish: " + str(identify._ops[op_id]["status"]))


# ---- tests -------------------------------------------------------------------------------------
@test("plan: tracks in a multi-track album and true singletons are matched one by one")
async def _():
    build_world()
    p = await identify.plan(["t1", "t5"], [], "track")
    kinds = [s["kind"] for s in p["steps"]]
    assert sorted(kinds) == ["singleton", "singleton"], p
    assert p["counts"]["found"] == 2 and p["counts"]["in_place"] == 2 and p["blockers"] == [], p


@test("plan: a one-track album is routed to album mode, never singleton")
async def _():
    p = await identify.plan(["t4"], [], "track")
    assert [s["kind"] for s in p["steps"]] == ["album"] and p["routed_to_album"] == ["T4"], p


@test("plan: album mode takes the whole beets album and says how many extra tracks come with it")
async def _():
    p = await identify.plan(["t1"], [], "album")
    assert p["steps"][0]["kind"] == "album" and p["counts"]["extra_tracks"] == 2 and "2 more" in p["steps"][0]["note"], p
    p = await identify.plan([], ["A1"], "album")                         # selecting the album itself
    assert p["counts"]["extra_tracks"] == 0 and p["counts"]["tracks"] == 3, p


@test("plan: files in a NO MATCH folder go to the folder review; unknown files are reported")
async def _():
    p = await identify.plan(["t6", "t7", "t8", "t1"], [], "track")
    folder = [s for s in p["steps"] if s["kind"] == "folder"]
    assert len(folder) == 1 and folder[0]["tracks"] == 2 and "move" in folder[0]["note"], p
    assert p["counts"]["intake_folders"] == 1 and p["counts"]["in_place"] == 1
    assert [n["id"] for n in p["not_in_beets"]] == ["t8"], p


@test("plan: refuses with the fix when the config or library is missing, and while beets is busy or a decision waits")
async def _():
    t = beets_lock.acquire("import", "x")
    try:
        p = await identify.plan(["t1"], [], "track")
        assert any("busy" in b for b in p["blockers"]), p
    finally:
        beets_lock.release(t)
    h = beets_lock.hold([NAV["t1"]], "genres of a library re-identify")
    try:
        p = await identify.plan(["t1"], [], "track")
        assert any("genre decision" in b for b in p["blockers"]), p
    finally:
        beets_lock.drop_hold(h)
    saved = settings.get_beets_settings()["reid_beet_config"]
    settings.set_beets_settings({"reid_beet_config": ""})
    try:
        await identify.plan(["t1"], [], "track")
        raise AssertionError("expected an error")
    except identify.IdentifyError as e:
        assert e.status_code == 400 and "Settings > Beets" in e.detail
    finally:
        settings.set_beets_settings({"reid_beet_config": saved})
    try:
        await identify.plan([], [], "track")
        raise AssertionError("expected an error")
    except identify.IdentifyError as e:
        assert e.status_code == 400


@test("run: update first, the right beets arguments, one lock for the whole operation, no genre change = no dialog")
async def _():
    build_world()
    CALLS.clear()
    r = await identify.start(["t1", "t5"], [], "track", "me")
    op = identify._ops[r["op_id"]]
    assert beets_lock.is_busy() and beets_lock.snapshot()["kind"] == "reid"
    samples = await drive(["a", "a"], r["op_id"])
    assert all(samples), "the lock must be held between the two steps"
    assert op["status"] == "done" and op["steps_done"] == 2 and not op["awaiting_decision"], op
    log = calls()
    updates = [l for l in log if l.startswith("update")]
    imports = [l for l in log if l.startswith("import")]
    assert sorted(updates) == ["update -M id:1", "update -M id:5"], log
    assert sorted(imports) == ["import -L -t -s id:1", "import -L -t -s id:5"], log
    assert log.index("update -M id:1") < log.index("import -L -t -s id:1"), "the files must be re-read first"
    assert not beets_lock.is_busy(), "the lock must be released at the end"
    kinds = [m["type"] for m in CALLS]
    assert kinds.count("identify_progress") == 2 and "identify_finished" in kinds and "beet_nomatch_started" in kinds
    started = [m for m in CALLS if m["type"] == "beet_nomatch_started"][0]
    assert started["op_id"] == r["op_id"] and started["owner"] == "me" and started["total"] == 2, started
    conn = sqlite3.connect(DB)
    assert conn.execute("SELECT mb_albumid FROM items WHERE id = 1").fetchone()[0] == "mb-1"
    conn.close()
    assert LIBRARY_CHANGED[0] >= 1


@test("run: an album step uses album_id and no -s; a library backup was made")
async def _():
    build_world()
    r = await identify.start(["t1"], [], "album", "me")
    await drive(["a"], r["op_id"])
    assert "import -L -t album_id:1" in calls() and "update -M album_id:1" in calls(), calls()
    backups = list((TMP / "db_backups").glob("library_*.db"))
    assert backups and identify._ops[r["op_id"]]["backup"] == str(max(backups, key=lambda p: p.stat().st_mtime))


@test("run: a crash that leaves a ghost row restores the database and stops")
async def _():
    build_world()
    GHOST_IDS.write_text("5", encoding="utf-8")
    r = await identify.start(["t5", "t1"], [], "track", "me")
    await drive(["a", "a"], r["op_id"])
    op = identify._ops[r["op_id"]]
    assert op["status"] == "failed" and op["restored"] is True and "empty path" in op["error"], op
    conn = sqlite3.connect(DB)
    rows = conn.execute("SELECT id, path FROM items ORDER BY id").fetchall()
    conn.close()
    assert len(rows) == len(ITEMS) and all(p for _i, p in rows) and rows[4][0] == 5, rows
    assert not beets_lock.is_busy()
    assert not any("update -M id:1" in c for c in calls()), "later steps must not run after a failure"


@test("run: the chosen answers reach beets; aBort leaves the library alone and the run continues")
async def _():
    build_world()
    r = await identify.start(["t1", "t5"], [], "track", "me")
    await drive(["b", "a"], r["op_id"])
    op = identify._ops[r["op_id"]]
    assert op["status"] == "done"
    conn = sqlite3.connect(DB)
    got = dict(conn.execute("SELECT id, mb_albumid FROM items WHERE id IN (1, 5)").fetchall())
    conn.close()
    # which of the two steps came first is not fixed; exactly one of them was applied
    assert sorted(v is not None for v in got.values()) == [False, True], got


@test("run: cancel stops the current step, skips the rest and releases the lock")
async def _():
    build_world()
    r = await identify.start(["t1", "t5"], [], "track", "me")
    for _ in range(200):
        s = nomatch_session.get_active()
        if s is not None and s.last_prompt:
            break
        await asyncio.sleep(0.03)
    await identify.cancel(r["op_id"])
    await drive([], r["op_id"])
    op = identify._ops[r["op_id"]]
    assert op["status"] == "cancelled" and op["steps_done"] < 2 and not beets_lock.is_busy(), op
    assert len([c for c in calls() if c.startswith("import")]) == 1


@test("genres: a change is detected, the files go on hold, keep restores them, the hold ends")
async def _():
    build_world()
    GENRE_FLAG.write_text("1", encoding="utf-8")
    RESTORED.clear()
    r = await identify.start(["t5"], [], "track", "me")
    await drive(["a"], r["op_id"])
    op = identify._ops[r["op_id"]]
    assert op["awaiting_decision"] and len(op["genre_changes"]) == 1, op
    ch = op["genre_changes"][0]
    assert ch["before"] == ["Techno"] and ch["after"] == ["Pop", "Rock"] and ch["track_id"] == "t5", ch
    # the file is on hold: tag commits are refused until someone decides, other files are not
    try:
        beets_lock.begin_write([NAV["t5"]])
        raise AssertionError("commit on a held file must be refused")
    except beets_lock.BeetBusyError as e:
        assert "hold" in str(e)
    w = beets_lock.begin_write([NAV["t1"]])
    beets_lock.end_write(w)
    assert any("genre decision" in b for b in (await identify.plan(["t5"], [], "track"))["blockers"])
    # a restart keeps the hold
    saved = {k: v for k, v in identify._ops.items()}
    identify._ops.clear()
    beets_lock.drop_hold(op["hold"])
    identify.load_pending()
    assert beets_lock.hold_label([NAV["t5"]]), "load_pending must put the files back on hold"
    op = identify._ops[r["op_id"]]
    res = await identify.decide(r["op_id"], "keep")
    assert res["status"] == "ok" and RESTORED == [("t5", NAV["t5"], ["Techno"])], (res, RESTORED)
    assert not beets_lock.hold_label([NAV["t5"]]) and not op["awaiting_decision"] and op["decision"] == "keep"
    assert Path(NAV["t5"] + ".genres").read_text(encoding="utf-8") == "Techno"
    try:
        await identify.decide(r["op_id"], "keep")
        raise AssertionError("a settled run cannot be decided twice")
    except identify.IdentifyError as e:
        assert e.status_code == 404
    _ = saved


@test("genres: overwrite accepts the new genres and writes nothing")
async def _():
    build_world()
    GENRE_FLAG.write_text("1", encoding="utf-8")
    RESTORED.clear()
    r = await identify.start(["t5"], [], "track", "me")
    await drive(["a"], r["op_id"])
    res = await identify.decide(r["op_id"], "overwrite")
    assert res["decision"] == "overwrite" and RESTORED == [] and not beets_lock.hold_label([NAV["t5"]])
    try:
        await identify.decide(r["op_id"], "maybe")
        raise AssertionError("expected a refusal")
    except identify.IdentifyError as e:
        assert e.status_code == 404         # the run is already settled, so there is nothing to decide


@test("start: refuses while beets is busy and never leaves the lock held")
async def _():
    build_world()
    t = beets_lock.acquire("import", "x")
    try:
        await identify.start(["t1"], [], "track", "me")
        raise AssertionError("expected 409")
    except identify.IdentifyError as e:
        assert e.status_code == 409
    finally:
        beets_lock.release(t)
    assert not beets_lock.is_busy()


async def main():
    install_stubs()
    for run in check_tests:
        await run()
    print(f"\n{len(PASSED)} passed, {len(FAILED)} failed")
    return 1 if FAILED else 0


sys.exit(asyncio.run(main()))
