#!/usr/bin/env python3
"""Every device has its own queue (app/queue_store.py sessions, app/routes/queue.py X-Client-Id / ?client_id=).
Temp folder; nothing real is touched.

Run:  python tools/queue_sessions_selftest.py
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import queue_store as qs  # noqa: E402
from app.routes import queue as q  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


tmp = Path(tempfile.mkdtemp(prefix="gm_queue_sessions_"))
qs.QUEUE_PATH = tmp / "queue.json"
qs.SESSIONS_DIR = tmp / "queue_sessions"
qs._continuation_provider = None   # no Auto DJ, no Navidrome

A, B, C = "a" * 32, "b" * 32, "c" * 32

# --- isolation ---------------------------------------------------------------------------------------------
qs.add(A, ["t1", "t2", "t3"])
check("a new session starts empty", qs.get_state(B)["items"] == [] and qs.get_state(B)["revision"] == 0)
check("a session keeps what was added to it", [i["track_id"] for i in qs.get_state(A)["items"]] == ["t1", "t2", "t3"])
qs.add(A, ["t4"])
rev_b = qs.add(B, ["x1"])["revision"]
check("revisions count per session", qs.get_state(A)["revision"] == 2 and rev_b == 1)
try:
    qs.remove(B, qs.get_state(B)["items"][0]["id"], expected_revision=rev_b)
    ok = True
except qs.RevisionMismatch:
    ok = False
check("edits in A never make B's destructive ops stale", ok)
qs.set_shuffle(A, True)
check("shuffle is per session", qs.get_state(A)["shuffle"] and not qs.get_state(B)["shuffle"])
qs.set_autoplay(B, False)
check("Auto DJ is per session", qs.get_state(A)["autoplay"] and not qs.get_state(B)["autoplay"])

# two devices playing at once: each advances only its own queue (the old double skip)
qs.set_shuffle(A, False)
qs.replace(A, ["a1", "a2", "a3"])
qs.replace(B, ["b1", "b2", "b3"])
qs.advance(A)
qs.advance(B)
qs.advance(A)
check("two devices advancing do not skip each other's tracks",
      qs.get_state(A)["current"]["track_id"] == "a2" and qs.get_state(B)["current"]["track_id"] == "b1")
check("one file per session", sorted(p.name for p in qs.SESSIONS_DIR.glob("*.json")) == [f"{A}.json", f"{B}.json"])

# --- ids ----------------------------------------------------------------------------------------------------
for bad in ("../evil", "short", "x" * 65, "has space!!", ""):
    try:
        qs.get_state(bad)
        ok = False
    except ValueError:
        ok = True
    check(f"the store refuses id {bad[:12]!r}", ok)

# --- migration ----------------------------------------------------------------------------------------------
legacy = {"current": None, "history": [], "items": [{"id": "l1", "track_id": "old1", "source": "x", "added_by": "user",
          "added_at": "", "position": 0, "context_id": None, "is_automatic": False}], "autoplay": True, "shuffle": False, "revision": 7}
qs.QUEUE_PATH.write_text(json.dumps(legacy), encoding="utf-8")
check("the default session does not adopt the old queue", qs.get_state(qs.DEFAULT_SESSION)["items"] == [] and qs.QUEUE_PATH.exists())
first = qs.get_state(C)
check("the first device to connect adopts queue.json", [i["track_id"] for i in first["items"]] == ["old1"] and first["revision"] == 7)
check("the old file is kept as queue.json.migrated", not qs.QUEUE_PATH.exists() and (tmp / "queue.json.migrated").exists())
check("the next new device starts empty", qs.get_state("d" * 32)["items"] == [])

# --- housekeeping -------------------------------------------------------------------------------------------
def age(session, days):
    t = time.time() - days * 86400
    os.utime(qs._path(session), (t, t))

qs.add("old" + "0" * 10, ["t"])
qs.add("keep" + "0" * 9, ["t"])
age("old" + "0" * 10, qs.SESSION_IDLE_DAYS + 1)
age("keep" + "0" * 9, qs.SESSION_IDLE_DAYS + 1)
removed = qs.prune(keep=["keep" + "0" * 9])
check("idle sessions are deleted, a connected one is kept", removed == ["old" + "0" * 10] and qs._path("keep" + "0" * 9).exists(), removed)

for f in qs.SESSIONS_DIR.glob("*.json"):
    f.unlink()
for n in range(qs.MAX_SESSIONS + 5):
    sid = f"cap{n:03d}" + "0" * 8
    qs.add(sid, ["t"])
    age(sid, 1 + (qs.MAX_SESSIONS + 5 - n) / 100)   # higher n = more recent
removed = qs.prune()
left = {p.stem for p in qs.SESSIONS_DIR.glob("*.json")}
check("the number of sessions is capped, oldest go first", len(left) == qs.MAX_SESSIONS and len(removed) == 5 and "cap000" + "0" * 8 not in left and f"cap{qs.MAX_SESSIONS + 4:03d}" + "0" * 8 in left)

# --- routes and sockets -------------------------------------------------------------------------------------
for f in qs.SESSIONS_DIR.glob("*.json"):
    f.unlink()
app = FastAPI()
app.include_router(q.router)
http = TestClient(app)
ha, hb = {"X-Client-Id": A}, {"X-Client-Id": B}

http.post("/api/queue/add", json={"track_ids": ["r1", "r2"]}, headers=ha)
ga = http.get("/api/queue", headers=ha).json()
gb = http.get("/api/queue", headers=hb).json()
check("REST: each X-Client-Id sees its own queue", len(ga["items"]) == 2 and gb["items"] == [])
check("REST: no id means the shared default session", http.get("/api/queue").json()["items"] == [])
http.post("/api/queue/add", json={"track_ids": ["d1"]})
check("REST: default session is separate from the devices", len(http.get("/api/queue", headers=ha).json()["items"]) == 2)
r = http.get("/api/queue", headers={"X-Client-Id": "../x"})
check("REST: a malformed id is refused (400)", r.status_code == 400, r.status_code)
r = http.post("/api/queue/clear", json={"expected_revision": 999}, headers=ha)
check("REST: 409 is checked against the caller's own revision", r.status_code == 409 and r.json()["detail"]["revision"] == ga["revision"], r.text[:100])

with http.websocket_connect(f"/api/queue/stream?client_id={A}") as wa, http.websocket_connect(f"/api/queue/stream?client_id={A}") as wa2, \
        http.websocket_connect(f"/api/queue/stream?client_id={B}") as wb:
    check("sockets are grouped by session", q.manager.active_sessions() >= {A, B})
    http.post("/api/queue/add", json={"track_ids": ["w1"]}, headers=ha)
    ma, ma2 = wa.receive_json(), wa2.receive_json()
    check("WebSocket: every tab of the device gets the event", ma["state"]["items"][-1]["track_id"] == "w1" and ma2["revision"] == ma["revision"])
    http.post("/api/queue/add", json={"track_ids": ["w2"]}, headers=hb)
    mb = wb.receive_json()
    check("WebSocket: B's own event is B's alone (A's w1 never reached B)", [i["track_id"] for i in mb["state"]["items"]] == ["w2"])
    # A must have received nothing from B's edit: its next message is the next A edit
    http.post("/api/queue/add", json={"track_ids": ["w3"]}, headers=ha)
    ma = wa.receive_json()
    check("WebSocket: A did not receive B's event", [i["track_id"] for i in ma["state"]["items"]][-2:] == ["w1", "w3"])

try:
    with http.websocket_connect("/api/queue/stream?client_id=../x"):
        ok = False
except Exception:
    ok = True
check("WebSocket: a malformed id is refused", ok)
check("closed sockets leave the session list", A not in q.manager.active_sessions())

# --- devices: names, list, moving a queue ------------------------------------------------------------------
for f in qs.SESSIONS_DIR.glob("*.json"):
    f.unlink()
qs.replace(A, ["a1", "a2", "a3"])
qs.advance(A)                                  # current a1, upcoming a2 a3
qs.replace(B, ["b1"])
rev_a = qs.get_state(A)["revision"]
check("naming a device is not a queue edit", qs.set_name(A, "  Desktop   PC ") == "Desktop PC" and qs.get_state(A)["revision"] == rev_a and "name" not in qs.get_state(A))
check("names are capped", len(qs.set_name(B, "x" * 100)) == qs.NAME_MAX)
rows = {r["id"]: r for r in qs.list_sessions(active=[A])}
check("the list shows name, count, now playing, online", rows[A]["name"] == "Desktop PC" and rows[A]["count"] == 2 and rows[A]["current_track_id"] == "a1" and rows[A]["online"] and not rows[B]["online"])

n = qs.transfer(A, B, "add")
check("add: current + upcoming go to the end of the target", n == 3 and [i["track_id"] for i in qs.get_state(B)["items"]] == ["b1", "a1", "a2", "a3"])
qs.transfer(A, B, "next")
check("next: they go in front of what the target had", [i["track_id"] for i in qs.get_state(B)["items"]][:3] == ["a1", "a2", "a3"])
qs.set_autoplay(A, False)
qs.transfer(A, B, "replace")
check("replace: the target's upcoming queue becomes the sender's", [i["track_id"] for i in qs.get_state(B)["items"]] == ["a1", "a2", "a3"])
check("the sender is untouched", qs.get_state(A)["current"]["track_id"] == "a1" and len(qs.get_state(A)["items"]) == 2)
qs.advance(B)
check("the receiver's own current track is not replaced by a transfer", qs.get_state(B)["current"]["track_id"] == "a1")
for bad, exc in (((A, A, "add"), ValueError), ((A, B, "bogus"), ValueError), ((A, "e" * 32, "add"), qs.QueueItemNotFound)):
    try:
        qs.transfer(*bad)
        ok = False
    except exc:
        ok = True
    check(f"transfer refuses {bad[1][:4]}/{bad[2]}", ok)
qs.set_name("f" * 32, "Empty one")
try:
    qs.transfer("f" * 32, A, "add")
    ok = False
except ValueError:
    ok = True
check("an empty queue cannot be sent", ok)

http = TestClient(app)
r = http.get("/api/queue/devices", headers=ha).json()
check("REST: devices list marks this device", r["self"] == A and [d["id"] for d in r["devices"] if d["self"]] == [A])
check("REST: rename", http.put("/api/queue/device", json={"name": "Phone"}, headers=hb).json() == {"name": "Phone"} and qs.list_sessions()[0]["name"] in ("Phone", "Desktop PC", "Empty one"))
r = http.post("/api/queue/transfer", json={"source": A, "target": B, "mode": "add"}, headers=ha)
check("REST: send mine here", r.status_code == 200 and r.json()["sent"] == 3, r.text[:100])
r = http.post("/api/queue/transfer", json={"source": A, "target": B, "mode": "add"}, headers={"X-Client-Id": C})
check("REST: a third device cannot move two others' queues (403)", r.status_code == 403)
r = http.post("/api/queue/transfer", json={"source": B, "target": A, "mode": "replace"}, headers=ha)
check("REST: bring theirs here", r.status_code == 200 and len(r.json()["state"]["items"]) >= 1, r.text[:100])
check("REST: unknown target is 404", http.post("/api/queue/transfer", json={"source": A, "target": "9" * 32, "mode": "add"}, headers=ha).status_code == 404)
check("REST: bad mode is 400", http.post("/api/queue/transfer", json={"source": A, "target": B, "mode": "x"}, headers=ha).status_code == 400)
check("REST: empty queue is 422", http.post("/api/queue/transfer", json={"source": "f" * 32, "target": A, "mode": "add"}, headers={"X-Client-Id": "f" * 32}).status_code == 422)
check("REST: same device both ends is 400", http.post("/api/queue/transfer", json={"source": A, "target": A, "mode": "add"}, headers=ha).status_code == 400)
check("REST: cannot remove the device in use (400)", http.delete(f"/api/queue/devices/{A}", headers=ha).status_code == 400)
with http.websocket_connect(f"/api/queue/stream?client_id={B}"):
    check("REST: cannot remove a connected device (409)", http.delete(f"/api/queue/devices/{B}", headers=ha).status_code == 409)
check("REST: remove an offline device", http.delete(f"/api/queue/devices/{B}", headers=ha).status_code == 200 and not qs.session_exists(B))
check("REST: removing it again is 404", http.delete(f"/api/queue/devices/{B}", headers=ha).status_code == 404)
check("the default session cannot be removed", http.delete("/api/queue/devices/default", headers=ha).status_code == 400)

print("\nAll queue session checks passed." if not failures else f"\n{len(failures)} FAILED: {failures}")
sys.exit(1 if failures else 0)
