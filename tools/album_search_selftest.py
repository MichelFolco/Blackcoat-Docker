#!/usr/bin/env python3
"""Album search (app/downloads/album_search.py + /api/downloads/album-search/*): a fake YouTube Music client stands in for
the network. Checks the artist list, the full discography (params token followed, singles kept apart, newest first), the
download link, the cache, and that failures are readable errors, not crashes.

Run:  python tools/album_search_selftest.py
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.downloads import album_search as a  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


class Fake:
    calls = []

    def search(self, q, filter=None, limit=20):
        Fake.calls.append(("search", q))
        return [{"browseId": "UC1", "artist": "Daft Punk", "subscribers": "5M", "thumbnails": [{"url": "s"}, {"url": "big"}]},
                {"artist": "no id"}]

    def get_artist(self, aid):
        Fake.calls.append(("artist", aid))
        return {"name": "Daft Punk",
                "albums": {"browseId": aid, "params": "P1", "results": [{"browseId": "MPREb_a", "title": "Preview", "year": "2013"}]},
                "singles": {"results": [{"browseId": "MPREb_s", "title": "Get Lucky", "year": "2013", "type": "Single"}]}}

    def get_artist_albums(self, aid, params, limit=None):
        Fake.calls.append(("albums", params))
        return [{"browseId": "MPREb_1", "title": "Homework", "year": "1997", "type": "Album"},
                {"browseId": "MPREb_2", "title": "Discovery", "year": "2001", "type": "Album", "isExplicit": True},
                {"browseId": "MPREb_3", "title": "Random Access Memories", "year": "2013", "type": "Album"}]

    def get_album(self, bid):
        Fake.calls.append(("album", bid))
        if bid == "none":
            return {"title": "X"}
        return {"title": "Discovery", "audioPlaylistId": "OLAK5uy_x", "year": "2001", "trackCount": 14, "artists": [{"name": "Daft Punk"}]}


a._client = Fake()

arts = a.search_artists("Daft Punk")
check("artists: entries without an id are dropped, the largest thumbnail is used", len(arts) == 1 and arts[0]["thumb"] == "big" and arts[0]["id"] == "UC1")
a.search_artists("daft punk")
check("artists: a repeated query is served from the cache", sum(1 for c in Fake.calls if c[0] == "search") == 1)
check("artists: an empty query asks nothing", a.search_artists("  ") == [])

r = a.artist_albums("UC1")
titles = [x["title"] for x in r["albums"]]
check("albums: the params token is followed (full list, not the preview)", titles == ["Random Access Memories", "Discovery", "Homework"], str(titles))
check("albums: singles stay in their own list", [x["title"] for x in r["singles"]] == ["Get Lucky"])
check("albums: explicit flag and type survive", r["albums"][1]["explicit"] is True and r["albums"][0]["type"] == "Album")

link = a.album_link("MPREb_2")
check("link: the audio playlist becomes a music.youtube.com URL", link["url"] == "https://music.youtube.com/playlist?list=OLAK5uy_x" and link["track_count"] == 14 and link["artist"] == "Daft Punk")
try:
    a.album_link("none")
    check("link: an album without a playlist is refused", False)
except a.AlbumSearchError as e:
    check("link: an album without a playlist is a 404", e.status_code == 404)
try:
    a.artist_albums("")
    check("albums: a missing id is refused", False)
except a.AlbumSearchError as e:
    check("albums: a missing id is a 400", e.status_code == 400)


class Broken(Fake):
    def search(self, *args, **kw):
        raise ConnectionError("offline")


a._cache.clear()
a._client = Broken()
try:
    a.search_artists("x")
    check("network failure: a readable error", False)
except a.AlbumSearchError as e:
    check("network failure: a readable 502, not a crash", e.status_code == 502 and "offline" in e.detail)

# covers: the smallest image of at least 120 px first, then the others largest to smallest; none = empty list
tc = a._thumb_candidates({"thumbnails": [{"url": "u60", "width": 60}, {"url": "u544", "width": 544}, {"url": "u226", "width": 226}, {"url": "u120", "width": 120}]})
check("covers: a sharp-enough small image first, the rest as fallbacks", tc == ["u120", "u544", "u226", "u60"], str(tc))
check("covers: only tiny images -> largest first; none -> empty", a._thumb_candidates({"thumbnails": [{"url": "a", "width": 40}, {"url": "b", "width": 60}]}) == ["b", "a"] and a._thumb_candidates({}) == [])

# library markers
from app.downloads import library_ops as lo  # noqa: E402

snap = [{"album_artist": "Daft Punk", "artist": "Daft Punk", "album": "Discovery"},
        {"album_artist": "Daft Punk", "artist": "Daft Punk", "album": "Homework (Deluxe Edition)"},
        {"album_artist": "Other", "artist": "Other", "album": "Random Access Memories"}]
o = lo.owned_albums("Daft Punk", ["Discovery", "discovery", "Homework", "Random Access Memories", "Alive 2007"], snapshot=snap)
check("owned: exact, case-insensitive exact, similar (edition word), other artists and missing titles left out",
      o == {"Discovery": "exact", "discovery": "exact", "Homework": "similar"}, str(o))
check("owned: an empty artist or list asks nothing", lo.owned_albums("", ["x"], snapshot=snap) == {} and lo.owned_albums("Daft Punk", [], snapshot=snap) == {})

# HTTP layer
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from app.downloads import router as dr  # noqa: E402

app = FastAPI()
app.include_router(dr.router)
c = TestClient(app)
a._client = Fake()
a._cache.clear()
check("http: /album-search/artists", c.get("/api/downloads/album-search/artists", params={"q": "daft"}).json()["artists"][0]["name"] == "Daft Punk")
check("http: /album-search/albums", len(c.get("/api/downloads/album-search/albums", params={"artist_id": "UC1"}).json()["albums"]) == 3)
check("http: /album-search/link", c.get("/api/downloads/album-search/link", params={"album_id": "MPREb_2"}).json()["url"].endswith("OLAK5uy_x"))
lo.owned_albums = lambda artist, titles, snapshot=None: {titles[0]: "exact"}
check("http: /album-search/owned", c.post("/api/downloads/album-search/owned", json={"artist": "x", "titles": ["T"]}).json() == {"owned": {"T": "exact"}})
a._client = Broken()
a._cache.clear()
check("http: an upstream failure is a 502 with a detail", c.get("/api/downloads/album-search/artists", params={"q": "z"}).status_code == 502)

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
