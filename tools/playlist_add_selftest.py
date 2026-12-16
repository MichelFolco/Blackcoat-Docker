#!/usr/bin/env python3
"""Adding tracks to a regular playlist refuses duplicates (app/routes/playlists.py: POST /{id}/tracks). Stubs for
Navidrome only; nothing is contacted.

Run:  python tools/playlist_add_selftest.py
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import navidrome_client as nc, navidrome_native as nn  # noqa: E402
from app.routes import playlists as pl  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


pl.load_config = lambda: {"navidrome_url": "http://x", "navidrome_username": "Me", "navidrome_password": "p"}
STATE = {"smart": False, "owner": "me"}
ENTRIES = [{"id": "t1"}, {"id": "t2"}]
added_calls = []

nn.get_playlist = lambda *a: {"id": "p1", "name": "Mix", "owner": STATE["owner"], "comment": "", "public": False, "smart": STATE["smart"], "rules": None}
nc.get_playlist = lambda *a: {"id": "p1", "name": "Mix", "entry": ENTRIES}
nc.add_to_playlist = lambda url, u, p, pid, ids: added_calls.append((pid, list(ids)))

app = FastAPI()
app.include_router(pl.router)
http = TestClient(app)


def add(ids):
    return http.post("/api/playlists/p1/tracks", json={"track_ids": ids})


r = add(["t3", "t4"])
check("new songs are added", r.status_code == 200 and added_calls == [("p1", ["t3", "t4"])] and r.json()["added"] == 2 and r.json()["skipped"] == 0, (r.status_code, r.text))
added_calls.clear()
r = add(["t1", "t5", "t5", "t2"])
check("songs already in the playlist, and repeats inside the request, are skipped; the rest is added", r.status_code == 200 and added_calls == [("p1", ["t5"])] and r.json()["added"] == 1 and r.json()["skipped"] == 3, (added_calls, r.text))
added_calls.clear()
r = add(["t1"])
check("a single song already there is refused (409), nothing added", r.status_code == 409 and "Already in" in r.json()["detail"] and not added_calls, r.text)
r = add(["t1", "t2"])
check("all songs already there: refused (409), nothing added", r.status_code == 409 and not added_calls, r.text)
STATE["smart"] = True
check("a smart playlist still refuses additions (400)", add(["t9"]).status_code == 400 and not added_calls)
STATE["smart"] = False; STATE["owner"] = "other"
check("another user's playlist is still refused (403)", add(["t9"]).status_code == 403 and not added_calls)

print("\nAll playlist add checks passed." if not failures else f"\n{len(failures)} FAILED: {failures}")
sys.exit(1 if failures else 0)
