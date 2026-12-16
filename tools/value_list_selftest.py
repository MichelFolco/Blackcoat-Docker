#!/usr/bin/env python3
"""Value lists for the filter editor (POST /api/criteria/values): Artist, Genre, Album and Label values drawn only from
the tracks (Library) or albums (Albums tab) that the OTHER filters leave, most common first, narrowed by the typed text.
A fake library only.

Run:  python tools/value_list_selftest.py
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import navidrome_reader as nr  # noqa: E402
from app.routes import criteria as cr  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


def T(i, artist, album, genres, labels, year=2000):
    return {"id": i, "title": i, "artist": artist, "album_artist": artist, "album": album, "genres": genres, "labels": labels, "year": year,
            "disc_no": 1, "track_no": 1, "added": "2026-01-01T00:00:00Z", "path": f"/m/{artist}/{album}/{i}.mp3", "rating": 0, "starred": False,
            "play_count": 0, "duration": 100, "album_rating": 0, "album_starred": False, "bitrate": 0}


LIB = [
    T("1", "Björk", "Homogenic", ["Electronic", "Trip Hop"], ["One Little Indian"], 1997),
    T("2", "Björk", "Homogenic", ["Electronic", "Trip Hop"], ["One Little Indian"], 1997),
    T("3", "Björk", "Vespertine", ["Electronic"], ["One Little Indian", "Elektra"], 2001),
    T("4", "Aphex Twin", "Syro", ["Electronic", "IDM"], ["Warp Records"], 2014),
    T("5", "Boards of Canada", "Geogaddi", ["IDM"], ["Warp Records"], 2002),
    T("6", "Miles Davis", "Kind of Blue", ["Jazz"], ["Columbia"], 1959),
    T("7", "Miles Davis", "Bitches Brew", ["Jazz"], ["Columbia"], 1970),
    T("8", "Loose", "Untitled", [], [], 2020),
]
nr._snapshot = lambda: list(LIB)
nr._LAST_REFRESH = 1.0   # the library cache counts as loaded; its state is the fixed fake above
cr.load_config = lambda: {"music_root": "/m"}
app = FastAPI()
app.include_router(cr.router)
http = TestClient(app)


def values(field, **extra):
    r = http.post("/api/criteria/values", json={"field": field, **extra})
    return r.status_code, r.json()


def names(body):
    return [(i["value"], i["count"]) for i in body["items"]]


# ── Library: tracks
code, b = values("genre")
check("genres: every genre in the library, most common first, counted in tracks", code == 200 and names(b)[:2] == [("Electronic", 4), ("IDM", 2)] and ("Jazz", 2) in names(b) and b["total"] == 4, b)
code, b = values("recordlabel")
check("labels: multi-valued, counted once per track", names(b)[0] == ("One Little Indian", 3) and ("Elektra", 1) in names(b) and b["total"] == 4, b)
code, b = values("albumartist")
check("artists: album artists by track count", names(b)[0] == ("Björk", 3) and "Loose" in [n for n, _ in names(b)], b)
code, b = values("album")
check("albums", ("Homogenic", 2) in names(b) and b["total"] == 7, b)
code, b = values("artist")
check("track artists work too", ("Miles Davis", 2) in names(b))

# scoped by the other filters
cond = {"field": "genre", "op": "is", "values": ["Jazz"]}
code, b = values("recordlabel", criteria={"conditions": [cond]})
check("scoped: labels only from tracks the other filters keep", names(b) == [("Columbia", 2)], b)
code, b = values("albumartist", criteria={"conditions": [{"field": "recordlabel", "op": "is", "values": ["Warp Records"]}]})
check("scoped: artists on one label", sorted(n for n, _ in names(b)) == ["Aphex Twin", "Boards of Canada"], b)
code, b = values("genre", criteria={"conditions": [{"field": "albumartist", "op": "is", "values": ["Nobody"]}]})
check("scoped: nothing left means an empty list, not an error", code == 200 and b == {"items": [], "total": 0}, b)

# typed text
code, b = values("albumartist", q="bj")
check("typed text: accents and capitals are ignored", [n for n, _ in names(b)] == ["Björk"], b)
code, b = values("albumartist", q="oa")
check("typed text: matches anywhere, a prefix match ranks first", [n for n, _ in names(b)] == ["Boards of Canada"], b)
code, b = values("album", q="b")
check("typed text: starts-with first, then by count", [n for n, _ in names(b)][0] == "Bitches Brew" and "Kind of Blue" in [n for n, _ in names(b)], b)
code, b = values("genre", limit=2)
check("limit: the list is cut, total still says how many exist", len(b["items"]) == 2 and b["total"] == 4, b)

# ── Albums tab: albums
code, b = values("recordlabel", scope="albums")
check("albums scope: labels counted in albums", ("One Little Indian", 2) in names(b) and ("Warp Records", 2) in names(b), b)
code, b = values("recordlabel", scope="albums", genres=["Jazz"])
check("albums scope: narrowed by the tab's genre pill", names(b) == [("Columbia", 2)], b)
code, b = values("recordlabel", scope="albums", conds=[{"field": "year", "op": "gt", "values": [2000]}])
check("albums scope: narrowed by its other conditions", sorted(n for n, _ in names(b)) == ["Elektra", "One Little Indian", "Warp Records"] and dict(names(b))["Warp Records"] == 2, b)
code, b = values("artist", scope="albums")
check("albums scope: a field an album row has no value for is refused", code == 400, (code, b))

# ── bad requests
r = http.post("/api/criteria/values", json={"field": "title"})
check("a field without a value list is a 422", r.status_code == 422)

print("\nAll value-list checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
