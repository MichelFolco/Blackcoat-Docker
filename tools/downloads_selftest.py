#!/usr/bin/env python3
"""Self-test for the downloads package and the shared beets lock.

    python tools/downloads_selftest.py

Starts the real app on a free port with a temporary config and a fake `beet`
executable, so nothing touches your library, your beets setup or Navidrome.
Checks: path-scoped lock rules, settings migration and survival of Genre
Manager's own settings save, quiet-import payload and lock, NO MATCH session
ids / ownership / take-over / snapshot / cancel, the localhost gate on the
native folder picker, the folder listing, and that tag commits are refused
only for files a beets job covers.

Needs the `websockets` package (installed with uvicorn[standard]); prints a
SKIPPED line and exits 0 without it.
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.error
import urllib.request
import warnings
from pathlib import Path

warnings.filterwarnings("ignore", category=DeprecationWarning)   # websockets 17 warns on sync connect()

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

try:
    from websockets.sync.client import connect as ws_connect
except Exception:  # noqa: BLE001
    print("SKIPPED: the websockets package is not installed")
    sys.exit(0)

FAKE_BEET_PY = '''import sys, time
args = sys.argv[1:]
if args[:1] == ["-c"]:
    args = args[2:]
if args[:2] == ["import", "-q"]:
    folder = args[-1]
    print("Match (91.0%):", flush=True)
    print("Artist - Album", flush=True)
    if "slow" in folder:
        time.sleep(2)
    sys.exit(3 if "fail" in folder else 0)
if args[:2] == ["import", "-t"]:
    print(args[2] + " (3 items)", flush=True)
    sys.stdout.write("? Apply, More candidates, Skip, Use as-is, aBort?")
    sys.stdout.flush()
    answer = sys.stdin.readline().strip()
    print("")
    print("got: " + answer, flush=True)
    sys.exit(0)
sys.exit(2)
'''

TMP = Path(tempfile.mkdtemp(prefix="gm_downloads_selftest_"))
CONFIG = TMP / "config.json"
os.environ["GENRE_MANAGER_CONFIG"] = str(CONFIG)
os.environ["GENRE_MANAGER_QUEUE"] = str(TMP / "queue.json")
os.environ["GM_DOWNLOADS_DATA_DIR"] = str(TMP)
os.environ["GM_BEETS_BACKUP_DIR"] = str(TMP / "beets_backups")

PASSED: list = []
FAILED: list = []


def check(name):
    def deco(fn):
        try:
            fn()
            PASSED.append(name)
            print(f"ok    {name}")
        except Exception:  # noqa: BLE001
            FAILED.append(name)
            print(f"FAIL  {name}\n{traceback.format_exc()}")
        return fn
    return deco


def make_fake_beet() -> str:
    py = TMP / "fake_beet.py"
    py.write_text(FAKE_BEET_PY, encoding="utf-8")
    if os.name == "nt":
        wrapper = TMP / "fake_beet.cmd"
        wrapper.write_text(f'@"{sys.executable}" "{py}" %*\r\n', encoding="utf-8")
    else:
        wrapper = TMP / "fake_beet"
        wrapper.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{py}" "$@"\n', encoding="utf-8")
        wrapper.chmod(0o755)
    return str(wrapper)


# ── tiny HTTP helper (stdlib only) ───────────────────────────────
class Api:
    def __init__(self, base):
        self.base = base

    def call(self, method, path, body=None, timeout=20):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method,
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, json.loads(raw)
            except ValueError:
                return e.code, raw.decode(errors="ignore")

    def get(self, path):
        return self.call("GET", path)

    def post(self, path, body=None):
        return self.call("POST", path, body or {})


def recv_until(ws, wanted, timeout=10):
    end = time.time() + timeout
    seen = []
    while time.time() < end:
        try:
            msg = json.loads(ws.recv(timeout=max(0.1, end - time.time())))
        except TimeoutError:
            break
        seen.append(msg)
        if msg.get("type") == wanted:
            return msg, seen
    raise AssertionError(f"never saw {wanted!r}; got {[m.get('type') for m in seen]}")


def wait_idle(api):
    for _ in range(100):
        if not api.get("/api/downloads/beets/status")[1]["lock"]["busy"]:
            return
        time.sleep(0.1)
    raise AssertionError("beets lock never released")


# ── in-process: lock rules ───────────────────────────────────────
from app import beets_lock as L  # noqa: E402


@check("lock: path scoping, writers and token-safe release")
def _():
    base = str(TMP / "lib")
    assert L._overlap([base], [base + os.sep + "x" + os.sep + "1.mp3"])
    assert not L._overlap([base], [base + "x" + os.sep + "1.mp3"])
    assert L._overlap(None, ["/a"]) and not L._overlap(None, [])
    t = L.acquire("import", "d", [base])
    try:
        assert L.conflict([base + os.sep + "a.mp3"]) and L.conflict([str(TMP / "other" / "a.mp3")]) is None
        try:
            L.begin_write([base + os.sep + "a.mp3"])
            raise AssertionError("writer on a covered file must be refused")
        except L.BeetBusyError:
            pass
        w = L.begin_write([str(TMP / "other" / "a.mp3")])    # unrelated file is fine
        L.end_write(w)
        try:
            L.acquire("nomatch", "x")
            raise AssertionError("second job must be refused")
        except L.BeetBusyError:
            pass
    finally:
        L.release(t)
    t1 = L.acquire("a")
    L.release(t1)
    t2 = L.acquire("b")
    L.release(t1)                       # late release from the old holder
    assert L.is_busy() and L.current_kind() == "b"
    L.release(t2)
    with L.writing([str(TMP / "z.mp3")]):
        try:
            L.acquire("global")
            raise AssertionError("a job with no declared paths must wait for writers")
        except L.BeetBusyError:
            pass
    assert not L.is_busy()


# ── in-process: commit guard ─────────────────────────────────────
@check("commit: refused only for files a beets job covers")
def _():
    from fastapi import HTTPException
    from app import navidrome_reader
    from app.routes import commit as commit_route

    CONFIG.write_text(json.dumps({"music_root": str(TMP / "lib"), "backup_root": str(TMP / "bk")}), encoding="utf-8")
    covered = TMP / "dl" / "a.mp3"
    free = TMP / "lib" / "b.mp3"
    paths = {"t1": str(covered), "t2": str(free)}
    navidrome_reader.get_track_path = lambda cfg, tid: paths.get(tid)
    navidrome_reader.get_tracks_by_ids = lambda cfg, ids: []
    token = L.acquire("import", str(TMP / "dl"), [str(TMP / "dl")])
    try:
        try:
            commit_route.commit_changes(commit_route.CommitPayload(changes=[commit_route.TrackDiff(track_id="t1", add=["Rock"])]))
            raise AssertionError("commit on a covered file must be refused")
        except HTTPException as e:
            assert e.status_code == 409, e.status_code
        out = commit_route.commit_changes(commit_route.CommitPayload(changes=[commit_route.TrackDiff(track_id="t2", add=["Rock"])]))
        assert out["results"][0]["success"] is False       # "not found" from the stub, but it ran
    finally:
        L.release(token)


# ── in-process: folder picker gate and listing ───────────────────
class _Req:
    def __init__(self, host):
        self.client = type("C", (), {"host": host})()


@check("browse-folder: remote callers get a 400 before Tk is touched")
def _():
    from fastapi import HTTPException
    from app.downloads import router as dr
    try:
        asyncio.run(dr.browse_folder(_Req("203.0.113.9")))
        raise AssertionError("expected HTTPException")
    except HTTPException as e:
        assert e.status_code == 400 and "same machine" in e.detail
    assert dr._is_loopback("127.0.0.1") and dr._is_loopback("::1") and not dr._is_loopback("100.64.0.5")


@check("fs/dirs: folders only, sorted, parent link")
def _():
    from fastapi import HTTPException
    from app.downloads import router as dr
    root = TMP / "tree"
    (root / "B_dir").mkdir(parents=True)
    (root / "a_dir").mkdir()
    (root / "file.txt").write_text("x")
    out = asyncio.run(dr.fs_dirs(path=str(root)))
    assert [d["name"] for d in out["dirs"]] == ["a_dir", "B_dir"] and out["parent"] == str(TMP)
    try:
        asyncio.run(dr.fs_dirs(path=str(root / "nope")))
        raise AssertionError("expected 404")
    except HTTPException as e:
        assert e.status_code == 404


@check("import_navi_suit: copies settings and history, never overwrites, refuses a wrong folder")
def _():
    sys.path.insert(0, str(ROOT / "tools"))
    import import_navi_suit as ins
    old, new = TMP / "old_ns", TMP / "new_gm"
    (old / "backend").mkdir(parents=True)
    new.mkdir()
    (old / "_app_settings.json").write_text('{"save_dir": "X"}', encoding="utf-8")
    (old / "download_history.jsonl").write_text('{"id": "1"}\n', encoding="utf-8")
    out = ins.run(old, new)
    assert (new / "_app_settings.json").read_text(encoding="utf-8") == '{"save_dir": "X"}' and (new / "download_history.jsonl").exists(), out
    (old / "_app_settings.json").write_text('{"save_dir": "CHANGED"}', encoding="utf-8")
    again = "\n".join(ins.run(old, new))
    assert "already waiting" in again and "already has a download_history" in again, again
    assert (new / "_app_settings.json").read_text(encoding="utf-8") == '{"save_dir": "X"}', "must not overwrite"
    (new / "_app_settings.json").unlink()
    (new / "config.json").write_text('{"downloads": {"save_dir": "Y"}}', encoding="utf-8")
    assert "already has a `downloads` section" in "\n".join(ins.run(old, new))
    assert not (new / "_app_settings.json").exists()
    try:
        ins.run(TMP / "tree", new)
        raise AssertionError("expected a refusal for a folder that is not Navi Suit")
    except SystemExit as e:
        assert "does not look like" in str(e)


# ── real server ──────────────────────────────────────────────────
def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_server():
    # A legacy Navi Suit settings file, to be imported once on first use.
    (TMP / "_app_settings.json").write_text(json.dumps({
        "save_dir": str(TMP / "dl_ok"), "auto_beet_start": False, "scan_manual_folder": str(TMP / "nomatch"),
    }), encoding="utf-8")
    CONFIG.write_text(json.dumps({"music_root": "", "backup_root": ""}), encoding="utf-8")
    (TMP / "dl_ok").mkdir(exist_ok=True)
    (TMP / "dl_fail").mkdir(exist_ok=True)
    (TMP / "dl_slow").mkdir(exist_ok=True)
    (TMP / "nomatch").mkdir(exist_ok=True)
    port = free_port()
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=ROOT, env=dict(os.environ, PYTHONUNBUFFERED="1"),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )
    api = Api(f"http://127.0.0.1:{port}")
    for _ in range(150):
        try:
            if api.get("/api/version")[0] == 200:
                return proc, api, port
        except Exception:  # noqa: BLE001
            time.sleep(0.1)
    proc.kill()
    raise SystemExit("server did not start:\n" + proc.stdout.read().decode(errors="ignore"))


proc, api, port = start_server()


def ws(client_id):
    return ws_connect(f"ws://127.0.0.1:{port}/api/downloads/ws?client_id={client_id}", open_timeout=5)


try:
    beet = make_fake_beet()

    @check("settings: legacy file imported once, then Blackcoat's own save keeps it")
    def _():
        status, body = api.get("/api/downloads/settings")
        assert status == 200 and body["save_dir"] == str(TMP / "dl_ok"), body
        assert not (TMP / "_app_settings.json").exists() and (TMP / "_app_settings.json.migrated").exists()
        assert api.post("/api/downloads/settings", {
            "save_dir": str(TMP / "dl_ok"), "beet_command": beet,
            "no_match_dir": str(TMP / "nomatch"), "no_match_beet_config": str(TMP / "nm.yaml"),
        })[0] == 200
        status, _body = api.post("/api/settings", {
            "navidrome_url": "http://x", "navidrome_username": "u", "navidrome_password": "p",
        })
        assert status == 200, _body
        status, body = api.get("/api/downloads/settings")
        assert body["no_match_dir"] == str(TMP / "nomatch") and body["beet_command"] == beet, body
        assert json.loads(CONFIG.read_text(encoding="utf-8"))["downloads"]["no_match_dir"] == str(TMP / "nomatch")
        status, body = api.post("/api/downloads/settings", {"save_dir": "x", "auto_beet_idle_seconds": 1})
        assert "auto_beet_idle_seconds" not in body        # the timer is gone: each download is identified as it finishes
        api.post("/api/downloads/settings", {"save_dir": str(TMP / "dl_ok")})

    @check("import: HTTP body equals the broadcast, failures are not HTTP 500")
    def _():
        w = ws("viewer1")
        assert recv_until(w, "hello")[0]["client_id"] == "viewer1"
        status, body = api.post("/api/downloads/beets/import", {"save_dir": str(TMP / "dl_ok")})
        assert status == 200 and body["ok"] is True and body["returncode"] == 0 and "error" not in body
        event, _seen = recv_until(w, "beet_finished")
        assert body == event
        recv_until(w, "library_changed")
        w.close()
        status, body = api.post("/api/downloads/beets/import", {"save_dir": str(TMP / "dl_fail")})
        assert status == 200 and body["ok"] is False and body["returncode"] == 3 and "error" not in body
        api.post("/api/downloads/settings", {"save_dir": str(TMP / "dl_ok"), "beet_command": "definitely-not-beet"})
        status, body = api.post("/api/downloads/beets/import", {"save_dir": str(TMP / "dl_ok")})
        assert status == 200 and body["ok"] is False and "not found" in body["error"], body
        api.post("/api/downloads/settings", {"save_dir": str(TMP / "dl_ok"), "beet_command": beet})

    @check("lock: a running import blocks a second import and NO MATCH (409)")
    def _():
        import threading
        out = {}
        t = threading.Thread(target=lambda: out.update(r=api.post("/api/downloads/beets/import", {"save_dir": str(TMP / "dl_slow")})))
        t.start()
        for _i in range(60):
            lock = api.get("/api/downloads/beets/status")[1]["lock"]
            if lock["busy"]:
                break
            time.sleep(0.05)
        assert lock["busy"] and lock["kind"] == "import", lock
        assert api.post("/api/downloads/beets/import", {"save_dir": str(TMP / "dl_slow")})[0] == 409
        assert api.post("/api/downloads/beets/nomatch/start", {"client_id": "x"})[0] == 409
        t.join()
        assert out["r"][0] == 200
        wait_idle(api)

    @check("NO MATCH: session id, ownership, take-over, snapshot, finish")
    def _():
        a, b = ws("ownera"), ws("ownerb")
        assert recv_until(a, "hello")[0]["client_id"] == "ownera"
        assert recv_until(b, "hello")[0]["nomatch"] is None
        status, started = api.post("/api/downloads/beets/nomatch/start", {"client_id": "ownera"})
        assert status == 200 and started["owner"] == "ownera", started
        sid = started["session_id"]
        pa, _s = recv_until(a, "beet_nomatch_prompt")
        pb, _s = recv_until(b, "beet_nomatch_prompt")
        assert pa["session_id"] == pb["session_id"] == sid
        c = ws("latecomer")
        hello, _s = recv_until(c, "hello")
        assert hello["nomatch"]["session_id"] == sid and "Apply" in hello["nomatch"]["last_prompt"]
        assert any("(3 items)" in line for line in hello["nomatch"]["output"])
        c.close()
        base = {"text": "s", "session_id": sid}
        ans = "/api/downloads/beets/nomatch/answer"
        assert api.post(ans, {**base, "client_id": "ownerb"})[0] == 403
        assert api.post(ans, {**base, "session_id": "stale", "client_id": "ownera"})[0] == 409
        assert api.post("/api/downloads/beets/nomatch/cancel", {"session_id": sid, "client_id": "ownerb"})[0] == 403
        assert api.post("/api/downloads/beets/nomatch/takeover", {"session_id": sid, "client_id": "ownerb"})[0] == 200
        assert recv_until(a, "beet_nomatch_owner")[0]["owner"] == "ownerb"
        assert api.post(ans, {**base, "client_id": "ownera"})[0] == 403
        assert api.post(ans, {**base, "client_id": "ownerb"})[0] == 200
        fin, seen = recv_until(b, "beet_nomatch_finished")
        assert fin["returncode"] == 0 and fin["session_id"] == sid
        assert any(m.get("type") == "beet_nomatch_output" and "got: s" in m.get("line", "") for m in seen)
        wait_idle(api)
        assert api.get("/api/downloads/beets/nomatch/session")[1]["session"] is None
        assert api.post(ans, {**base, "client_id": "ownerb"})[0] == 400
        a.close()
        b.close()

    @check("NO MATCH: cancel ends the session and frees the lock")
    def _():
        status, started = api.post("/api/downloads/beets/nomatch/start", {"client_id": "canceller"})
        assert status == 200
        time.sleep(0.6)
        assert api.post("/api/downloads/beets/nomatch/cancel", {"session_id": started["session_id"], "client_id": "canceller"})[0] == 200
        wait_idle(api)
        assert api.get("/api/downloads/beets/nomatch/session")[1]["session"] is None

    @check("NO MATCH: unconfigured start is a 400, not a crash")
    def _():
        api.post("/api/downloads/settings", {"save_dir": str(TMP / "dl_ok"), "no_match_beet_config": ""})
        status, body = api.post("/api/downloads/beets/nomatch/start", {"client_id": "x"})
        assert status == 400 and "config" in body["detail"], (status, body)
    @check("beets config routes: list, read masked, edit several files, refuse while busy, re-identify profile, restore")
    def _():
        fixtures = ROOT / "tools" / "fixtures"
        main, nm = TMP / "beets_main.yaml", TMP / "beets_nm.yaml"
        shutil.copy(fixtures / "config_main.yaml", main)
        shutil.copy(fixtures / "config_nomatch.yaml", nm)
        assert api.post("/api/downloads/settings", {
            "save_dir": str(TMP / "dl_ok"), "beet_command": beet, "main_beet_config": str(main),
            "no_match_beet_config": str(nm), "reid_beet_config": "",
        })[0] == 200
        status, listing = api.get("/api/beets/profiles")
        assert status == 200 and [p["exists"] for p in listing["profiles"]] == [True, True, False], listing
        assert "plugin:lastgenre" in listing["drift"]["interactive"]
        status, prof = api.get("/api/beets/profiles/intake")
        assert prof["data"]["beatport4"]["password"] == "********" and "xxxxx" not in prof["text"], prof["data"]["beatport4"]

        status, out = api.post("/api/beets/profiles/intake/changes", {
            "changes": [{"path": ["import", "move"], "value": False}], "apply_to": ["interactive", "reid"]})
        res = {r["key"]: r for r in out["results"]}
        assert status == 200 and res["intake"]["changed"] and res["interactive"]["changed"] and "skipped" in res["reid"], out
        assert "move: false" in main.read_text(encoding="utf-8") and "move: false" in nm.read_text(encoding="utf-8")
        assert api.get("/api/beets/profiles/intake/backups")[1]["backups"], "a backup must exist"
        assert api.post("/api/beets/profiles/intake/changes", {"changes": [{"path": ["a"]}]})[0] == 400
        assert api.post("/api/beets/profiles/intake/raw", {"text": "import: [oops"})[0] == 400

        import threading
        slow = {}
        t = threading.Thread(target=lambda: slow.update(r=api.post("/api/downloads/beets/import", {"save_dir": str(TMP / "dl_slow")})))
        t.start()
        for _i in range(60):
            if api.get("/api/downloads/beets/status")[1]["lock"]["busy"]:
                break
            time.sleep(0.05)
        status, body = api.post("/api/beets/profiles/intake/changes", {"changes": [{"path": ["import", "move"], "value": True}]})
        assert status == 409 and "busy" in body["detail"], (status, body)
        t.join()
        wait_idle(api)

        status, made = api.post("/api/beets/profiles/reid/create", {})
        assert status == 200 and Path(made["path"]).exists(), made
        assert api.get("/api/downloads/settings")[1]["reid_beet_config"] == made["path"]
        assert [p["exists"] for p in api.get("/api/beets/profiles")[1]["profiles"]] == [True, True, True]
        assert api.post("/api/beets/profiles/reid/create", {})[0] == 400, "must not overwrite"

        first = api.get("/api/beets/profiles/intake/backups")[1]["backups"][-1]["name"]
        assert api.post("/api/beets/profiles/intake/restore", {"name": first})[0] == 200
        assert "move: yes" in main.read_text(encoding="utf-8")
        assert api.post("/api/beets/profiles/intake/restore", {"name": "../x"})[0] == 400

        status, out = api.post("/api/settings/lastgenre-ignore", {"genres": ["Zork Metal"]})
        assert status == 200 and out["added"] == ["Zork Metal"], (status, out)
        assert "Zork Metal" in main.read_text(encoding="utf-8")
        assert api.get("/api/settings")[1].get("downloads", {}).get("reid_beet_config") == made["path"], "Blackcoat settings must keep the downloads section"
    @check("identify routes: refuse without a re-identify config, unknown runs are 404")
    def _():
        api.post("/api/downloads/settings", {"save_dir": str(TMP / "dl_ok"), "reid_beet_config": ""})
        status, body = api.post("/api/downloads/identify/plan", {"track_ids": ["t1"]})
        assert status == 400 and "Settings > Beets" in body["detail"], (status, body)
        status, body = api.post("/api/downloads/identify/start", {"track_ids": ["t1"], "client_id": "x"})
        assert status == 400, (status, body)
        assert api.get("/api/downloads/identify/ops") == (200, {"ops": []})
        assert api.get("/api/downloads/identify/ops/nope")[0] == 404
        assert api.post("/api/downloads/identify/ops/nope/genres", {"action": "keep"})[0] == 404
        assert api.post("/api/downloads/identify/ops/nope/cancel", {})[0] == 404
finally:
    proc.kill()

print(f"\n{len(PASSED)} passed, {len(FAILED)} failed")
sys.exit(1 if FAILED else 0)
