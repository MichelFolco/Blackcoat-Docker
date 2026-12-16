#!/usr/bin/env python3
"""Queue persistence (app/queue_store.py): state is kept in memory and written shortly after the last change; the
file is read again only when it changed behind our back; what clients are sent is a snapshot with only what they
use. Fake sessions in a temp folder.

Run:  python tools/queue_persistence_selftest.py
"""
from __future__ import annotations

import json
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import logging  # noqa: E402

from app import queue_store as qs  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


tmp = Path(tempfile.mkdtemp(prefix="gm_queue_persist_"))
qs.QUEUE_PATH = tmp / "queue.json"
qs.SESSIONS_DIR = tmp / "queue_sessions"
qs._continuation_provider = None
qs._entries.clear()

A, B, C = "a" * 32, "b" * 32, "c" * 32


def on_disk(session):
    return json.loads(qs._path(session).read_text(encoding="utf-8"))


# ---------------------------------------------------------------- write-behind
qs.add(A, ["t1"])
check("a new session's file exists at once", qs._path(A).exists() and len(on_disk(A)["items"]) == 1)

writes = {"n": 0}
real_write = qs._write_now


def counting_write(entry):
    writes["n"] += 1
    return real_write(entry)


loads = {"n": 0}
real_load = qs.json.load


def counting_load(*a, **k):
    loads["n"] += 1
    return real_load(*a, **k)


qs._write_now = counting_write
qs.json.load = counting_load
for i in range(20):
    qs.add(A, [f"b{i}"])
check("a burst of 20 changes writes nothing yet", writes["n"] == 0 and len(on_disk(A)["items"]) == 1, writes)
check("…and reads nothing", loads["n"] == 0, loads)
check("memory has them all", len(qs.get_state(A)["items"]) == 21)
time.sleep(qs._FLUSH_DELAY_S + 0.4)
check("the burst becomes one write by itself", writes["n"] == 1 and len(on_disk(A)["items"]) == 21, writes)
check("still no read", loads["n"] == 0)
qs.add(A, ["x"])
qs.flush()
check("flush() writes at once", len(on_disk(A)["items"]) == 22 and writes["n"] == 2, writes)
qs.flush()
check("flush() with nothing pending writes nothing", writes["n"] == 2)
raw = qs._path(A).read_text(encoding="utf-8")
check("the file is compact", "\n" not in raw and ", " not in raw[:200])
first = on_disk(A)["items"][0]
check("the file keeps the full item", {"added_at", "added_by", "position", "context_id"} <= set(first), set(first))
qs._write_now = real_write
qs.json.load = real_load

# ---------------------------------------------------------------- round trip
before = qs.get_state(A)
qs.set_shuffle(A, True)
qs.advance(A)
qs.flush()
live = qs.get_state(A)
qs._entries.clear()                 # as after a restart
again = qs.get_state(A)
check("state survives a restart", again == live and again["shuffle"] is True and again["current"] is not None)
check("the shuffle's restore order survives too", len(qs._load_raw(A)["pre_shuffle"]) > 0)

# ---------------------------------------------------------------- what clients get
state = qs.add(B, ["u1", "u2"])
check("wire items carry only what clients use", all(set(i) == {"id", "track_id", "source", "is_automatic"} for i in state["items"]), state["items"][0])
qs.advance(B)
qs.advance(B)
s = qs.get_state(B)
check("wire history is ids only", s["history"] and all(set(h) == {"id", "track_id"} for h in s["history"]), s["history"])
check("wire current is slim", s["current"] and set(s["current"]) == {"id", "track_id", "source", "is_automatic"}, s["current"])
snap = qs.add(B, ["v1"])
n = len(snap["items"])
qs.add(B, ["v2"])
qs.remove(B, qs.get_state(B)["items"][0]["id"], qs.get_state(B)["revision"])
check("a returned state does not change when the queue does", len(snap["items"]) == n)
nxt = qs.peek_next(B)
check("peek_next is a slim item", nxt is not None and set(nxt) == {"id", "track_id", "source", "is_automatic"})
check("the stored history keeps full items", set(qs._load_raw(B)["history"][0]) >= {"added_at", "added_by"})

# ---------------------------------------------------------------- the file changed behind our back
qs.add(C, ["c1"])
qs.add(C, ["c2"])                    # pending (dirty), file still has 1
qs.flush()
data = on_disk(C)
data["items"] = data["items"][:1]
data["revision"] = 99
time.sleep(0.01)
qs._path(C).write_text(json.dumps(data), encoding="utf-8")
check("an edited file is read again", qs.get_state(C)["revision"] == 99 and len(qs.get_state(C)["items"]) == 1)
qs.add(C, ["c3"])
qs.flush()
check("…and the next change builds on it", on_disk(C)["revision"] == 100 and len(on_disk(C)["items"]) == 2)

qs.add(C, ["c4"])                    # pending
qs._path(C).unlink()
check("a deleted file means a fresh, empty session", qs.get_state(C)["items"] == [] and qs.get_state(C)["revision"] == 0)
time.sleep(qs._FLUSH_DELAY_S + 0.4)
check("a pending write does not bring a deleted file back", not qs._path(C).exists())

# ---------------------------------------------------------------- deleting a device, listing devices
D = "d" * 32
qs.add(D, ["d1"])
qs.add(D, ["d2"])                    # pending
rows = {r["id"]: r for r in qs.list_sessions()}
check("the device list sees pending changes", rows[D]["count"] == 2, rows.get(D))
qs.add(D, ["d3"])                    # pending again
check("delete_session removes it", qs.delete_session(D) and not qs._path(D).exists())
time.sleep(qs._FLUSH_DELAY_S + 0.4)
check("…and a pending write does not recreate it", not qs._path(D).exists())

# ---------------------------------------------------------------- housekeeping still sees real file times
import os  # noqa: E402
E, E2 = "e" * 32, "1" * 32
aged = time.time() - (qs.SESSION_IDLE_DAYS + 1) * 86400
qs.add(E, ["e1"])
qs.flush()
os.utime(qs._path(E), (aged, aged))
qs.add(E2, ["e1"])
qs.add(E2, ["e2"])                   # pending: this session is being used right now
os.utime(qs._path(E2), (aged, aged))
removed = qs.prune()
check("an idle session is pruned (its memory copy too)", E in removed and str(qs._path(E)) not in qs._entries, removed)
check("a session with a pending change is in use, not idle", E2 not in removed and qs._path(E2).exists())

# ---------------------------------------------------------------- a failing disk
F = "f" * 32
qs.add(F, ["f1"])
qs.add(F, ["f2"])                    # pending
calls = {"n": 0}


def failing(entry):
    calls["n"] += 1
    raise OSError("disk full")


logging.disable(logging.CRITICAL)   # the failure is logged on purpose
qs._write_now = failing
qs.flush()
logging.disable(logging.NOTSET)
entry = qs._entries[str(qs._path(F))]
check("a failed write is kept for retry, not raised", calls["n"] == 1 and entry.dirty)
qs._write_now = real_write
qs.flush()
check("…and written once the disk works", not entry.dirty and len(on_disk(F)["items"]) == 2)

# ---------------------------------------------------------------- threads
G = "9" * 32
errors = []


def worker(k):
    try:
        for i in range(40):
            qs.add(G, [f"w{k}-{i}"])
            if i % 10 == 0:
                qs.flush()
    except Exception as e:  # noqa: BLE001
        errors.append(e)


threads = [threading.Thread(target=worker, args=(k,)) for k in range(4)]
[t.start() for t in threads]
[t.join() for t in threads]
qs.flush()
final = on_disk(G)
check("four threads adding at once lose nothing", not errors and len(final["items"]) == 160 and final["revision"] == 160, (errors, len(final["items"]), final["revision"]))
check("…and positions stay in order", [i["position"] for i in final["items"]] == list(range(160)))

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
