#!/usr/bin/env python3
"""Removing a track from a static playlist (app/routes/playlists.py: POST /{id}/tracks/remove and the
`playlist_position` the playlist response carries). Stubs for Navidrome only; nothing is contacted.

Run:  python tools/playlist_remove_selftest.py
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import navidrome_client as nc, navidrome_native as nn, navidrome_reader as nr  # noqa: E402
from app.routes import playlists as pl  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


pl.load_config = lambda: {"navidrome_url": "http://x", "navidrome_username": "Me", "navidrome_password": "p"}
STATE = {"smart": False, "owner": "me"}
ENTRIES = [{"id": "t1"}, {"id": "t2"}, {"id": "gone"}, {"id": "t1"}, {"id": "t3"}]      # t1 twice; "gone" is not in the library cache
removed_calls = []


def native_rec(*a):
    return {"id": "p1", "name": "Mix", "owner": STATE["owner"], "comment": "", "public": False, "smart": STATE["smart"], "rules": None}


nn.get_playlist = native_rec
nc.get_playlist = lambda *a: {"id": "p1", "name": "Mix", "owner": STATE["owner"], "songCount": len(ENTRIES), "duration": 100, "entry": ENTRIES}
nc.remove_from_playlist = lambda url, u, p, pid, positions: removed_calls.append((pid, list(positions)))
nr.get_tracks_by_ids = lambda config, ids: [{"id": i, "track": i.upper(), "title": i} for i in dict.fromkeys(ids) if i != "gone"]

app = FastAPI()
app.include_router(pl.router)
http = TestClient(app)

body = http.get("/api/playlists/p1").json()
check("the playlist response gives each track its place in the playlist (skipped entries leave gaps)", [(t["id"], t["playlist_position"]) for t in body["tracks"]] == [("t1", 0), ("t2", 1), ("t1", 3), ("t3", 4)] and body["missing"] == 1, body.get("tracks"))


def remove(items):
    return http.post("/api/playlists/p1/tracks/remove", json={"items": items})


removed_calls.clear()
r = remove([{"position": 3, "track_id": "t1"}])
check("removes the entry at that position (the second copy of a song stays or goes as asked)", r.status_code == 200 and removed_calls == [("p1", [3])] and r.json()["removed"] == 1 and r.json()["track_count"] == 4, (r.status_code, removed_calls, r.text))
removed_calls.clear()
r = remove([{"position": 4, "track_id": "t3"}, {"position": 1, "track_id": "t2"}, {"position": 1, "track_id": "t2"}])
check("several at once: sorted, each position once", r.status_code == 200 and removed_calls == [("p1", [1, 4])] and r.json()["removed"] == 2, (removed_calls, r.text))
removed_calls.clear()
r = remove([{"position": 1, "track_id": "t1"}])
check("a different song at that position means the playlist changed: refused, nothing removed", r.status_code == 409 and "changed" in r.json()["detail"] and not removed_calls, r.text)
r = remove([{"position": 9, "track_id": "t1"}])
check("a position past the end is refused the same way", r.status_code == 409 and not removed_calls)
check("an empty request is a 422", remove([]).status_code == 422 and remove([{"position": -1, "track_id": "t1"}]).status_code == 422 and not removed_calls)
STATE["smart"] = True
r = remove([{"position": 0, "track_id": "t1"}])
check("a smart playlist cannot be edited by hand", r.status_code == 400 and not removed_calls, r.text)
STATE["smart"], STATE["owner"] = False, "someone-else"
r = remove([{"position": 0, "track_id": "t1"}])
check("another user's playlist is read-only", r.status_code == 403 and not removed_calls, r.text)

print("\nAll playlist-removal checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
