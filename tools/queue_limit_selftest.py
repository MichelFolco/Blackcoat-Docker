#!/usr/bin/env python3
"""The queue refuses to take the whole library by accident (app/routes/queue.py: MAX_BATCH per action, MAX_QUEUE in total).
queue_store is stubbed; nothing is written.

Run:  python tools/queue_limit_selftest.py
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.routes import queue as q  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


calls = []
queued = {"n": 0}
q.queue_store.get_state = lambda session: {"items": [{}] * queued["n"], "revision": 1}
q.queue_store.add = lambda session, ids, **k: calls.append(("add", len(ids))) or {"ok": True}
q.queue_store.play_next = lambda session, ids, **k: calls.append(("next", len(ids))) or {"ok": True}
q.queue_store.play_list = lambda session, ids, **k: calls.append(("play", len(ids))) or {"ok": True}
q.queue_store.replace = lambda session, ids, **k: calls.append(("replace", len(ids))) or {"ok": True}
q.navidrome_reader.get_tracks_by_ids = lambda cfg, ids: []
q.load_config = lambda: {}

app = FastAPI()
app.include_router(q.router)
http = TestClient(app)
ids = lambda n: [f"t{i}" for i in range(n)]

r = http.post("/api/queue/add", json={"track_ids": ids(q.MAX_BATCH)})
check("a batch at the limit is accepted", r.status_code == 200 and calls == [("add", q.MAX_BATCH)], (r.status_code, r.text[:80]))
calls.clear()
r = http.post("/api/queue/add", json={"track_ids": ids(q.MAX_BATCH + 1)})
check("one more than the limit is refused (413) with a message", r.status_code == 413 and "limited" in r.json()["detail"] and not calls, r.text[:120])
check("play-next is guarded too", http.post("/api/queue/play-next", json={"track_ids": ids(q.MAX_BATCH + 1)}).status_code == 413)
check("replace is guarded too", http.post("/api/queue/replace", json={"track_ids": ids(q.MAX_BATCH + 1)}).status_code == 413)
check("play-ids is guarded too", http.post("/api/queue/play-ids", json={"track_ids": ids(q.MAX_BATCH + 1)}).status_code == 413 and not calls)
queued["n"] = q.MAX_QUEUE - 1
r = http.post("/api/queue/add", json={"track_ids": ids(2)})
check("appending past the total queue limit is refused (413)", r.status_code == 413 and not calls, r.text[:120])
r = http.post("/api/queue/replace", json={"track_ids": ids(5)})
check("replacing is not limited by what is queued", r.status_code == 200 and calls == [("replace", 5)], (r.status_code, r.text[:80]))

print("\nAll queue limit checks passed." if not failures else f"\n{len(failures)} FAILED: {failures}")
sys.exit(1 if failures else 0)
