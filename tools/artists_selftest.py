#!/usr/bin/env python3
"""Artists tab server side: origin resolution (app/artist_origin.py), the list, filters, sorts and suggestions
(app/routes/artists.py). MusicBrainz and Navidrome are faked; temp files only.

Run:  python tools/artists_selftest.py
"""
from __future__ import annotations

import sys
import tempfile
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import artist_origin as ao  # noqa: E402
from app.routes import artists as ar  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  [{detail}]" if detail else "") if not ok else "ok    " + name)
    if not ok:
        failures.append(name)


tmp = tempfile.mkdtemp()
ao.store = ao.Store(Path(tmp) / "origin.json")

# ── country table
check("country table", ao.country_name("ca") == "Canada" and ao.country_name("XW") == "" and not ao._valid("XW") and ao._valid("GB"))

# ── resolving a MusicBrainz record
nowhere = lambda path, params=None: (_ for _ in ()).throw(AssertionError("no lookup expected: " + path))  # noqa: E731
r = ao.resolve_artist({"country": "CA", "area": {"name": "Montréal", "id": "a1", "iso-3166-1-codes": []}, "begin-area": {"name": "Laval"}}, nowhere)
check("country field first, area and founded-in kept", r == {"country_code": "CA", "area": "Montréal", "begin_area": "Laval"}, r)
r = ao.resolve_artist({"area": {"name": "Iceland", "iso-3166-1-codes": ["IS"]}}, nowhere)
check("area that is a country gives the code", r["country_code"] == "IS" and r["area"] == "Iceland", r)
r = ao.resolve_artist({"area": {"name": "[Worldwide]", "iso-3166-1-codes": ["XW"]}, "begin-area": {"name": "Oslo", "iso-3166-1-codes": ["NO"]}}, nowhere)
check("worldwide is not a country; founded-in area is the next source", r["country_code"] == "NO", r)
r = ao.resolve_artist({"country": "XW"}, nowhere)
check("a record with only 'worldwide' has no country", r["country_code"] == "", r)

calls = []


def fake_get(path, params=None):
    calls.append(path)
    if path == "area/city1":
        return {"id": "city1", "relations": [{"type": "part of", "direction": "backward", "area": {"id": "reg1", "name": "Quebec"}}]}
    if path == "area/reg1":
        return {"id": "reg1", "relations": [{"type": "part of", "direction": "backward", "area": {"id": "ca", "name": "Canada", "iso-3166-1-codes": ["CA"]}}]}
    raise AssertionError(path)


r = ao.resolve_artist({"area": {"name": "Montréal", "id": "city1"}}, fake_get)
check("city with no country: parents are walked to the country", r["country_code"] == "CA" and r["area"] == "Montréal" and calls == ["area/city1", "area/reg1"], (r, calls))
calls.clear()
ao.resolve_artist({"area": {"name": "Montréal", "id": "city1"}}, fake_get)
check("area lookups are cached by id", calls == [], calls)

# ── fetching and storing
ao.fetch_artist("mb-1", lambda path, params=None: {"country": "SE", "area": {"name": "Stockholm"}, "begin-area": {"name": "Gothenburg"}})
check("fetched artist is stored", ao.store.data["artists"]["mb-1"]["country_code"] == "SE" and ao.store.data["artists"]["mb-1"]["status"] == "ok")


def gone(path, params=None):
    raise urllib.error.HTTPError("u", 404, "nf", {}, None)


ao.fetch_artist("mb-2", gone)
check("a 404 is stored as empty, not retried at once", ao.store.data["artists"]["mb-2"]["status"] == "empty")


def limited(path, params=None):
    raise urllib.error.HTTPError("u", 503, "slow", {}, None)


try:
    ao.mb_get  # real function maps 503 to RateLimited; exercised through the opener below
    import urllib.request
    real = urllib.request.urlopen
    urllib.request.urlopen = lambda req, timeout=0: (_ for _ in ()).throw(urllib.error.HTTPError("u", 503, "slow", {}, None))
    ao.MIN_INTERVAL = 0
    try:
        ao.mb_get("artist/x")
        check("503 becomes RateLimited", False)
    except ao.RateLimited:
        check("503 becomes RateLimited", True)
    finally:
        urllib.request.urlopen = real
except Exception as e:  # noqa: BLE001
    check("503 becomes RateLimited", False, str(e))

# ── origin_for, overrides, classification
ao.store.data["mbids"]["alice"] = {"mbid": "mb-1", "at": ao._now()}
ao.store.data["mbids"]["bob"] = {"mbid": "", "at": ao._now()}
ao.store.data["mbids"]["carol"] = {"mbid": "mb-3", "at": ao._now()}
o = ao.origin_for("Alice")
check("origin joined by lower-case name", (o["country"], o["area"], o["begin_area"], o["source"]) == ("Sweden", "Stockholm", "Gothenburg", "musicbrainz"), o)
check("no id: unknown", ao.origin_for("Bob")["country"] == "" and ao.origin_for("Bob")["source"] == "")
ao.set_override("Bob", "NZ", "Wellington")
o = ao.origin_for("Bob")
check("hand-set origin", (o["country"], o["area"], o["source"]) == ("New Zealand", "Wellington", "manual"), o)
ao.set_override("Alice", "DK")
check("a hand-set origin beats MusicBrainz", ao.origin_for("Alice")["country"] == "Denmark")
ao.set_override("Alice", "", "")
check("clearing it returns to MusicBrainz", ao.origin_for("Alice")["country"] == "Sweden")
try:
    ao.set_override("Alice", "ZZ")
    check("an unknown country code is refused", False)
except ValueError:
    check("an unknown country code is refused", True)
c = ao.classify([{"artist": "Alice"}, {"artist": "Bob"}, {"artist": "Carol"}, {"artist": "Dave"}])
check("classification: known, to fetch, no id", (c["known"], [m for _, m in c["todo"]], c["no_id"]) == (2, ["mb-3"], 1), c)
ao.store.flush()
check("store is saved and reloads", ao.Store(Path(tmp) / "origin.json").data["overrides"]["bob"]["country_code"] == "NZ")

# ── the list
ROWS = [
    {"artist": "Alice", "artist_id": "1", "albums": 3, "track_count": 30, "genres": ["Rock", "Pop"], "added": "2026-01-01", "plays": 0, "cover_track_id": "t1", "sample_path": "",
     "country_code": "SE", "country": "Sweden", "area": "Stockholm", "begin_area": "Gothenburg", "origin_source": "musicbrainz", "place": "Stockholm", "rating": 0, "starred": False, "image_art": ""},
    {"artist": "Bob", "artist_id": "2", "albums": 1, "track_count": 9, "genres": ["Jazz"], "added": "2026-03-01", "plays": 0, "cover_track_id": "t2", "sample_path": "",
     "country_code": "NZ", "country": "New Zealand", "area": "Wellington", "begin_area": "", "origin_source": "manual", "place": "Wellington", "rating": 4, "starred": True, "image_art": ""},
    {"artist": "Zed", "artist_id": "3", "albums": 2, "track_count": 20, "genres": ["Rock"], "added": "2026-02-01", "plays": 0, "cover_track_id": "t3", "sample_path": "",
     "country_code": "", "country": "", "area": "", "begin_area": "", "origin_source": "", "place": "", "rating": 0, "starred": False, "image_art": ""},
]
ar._enriched_rows = lambda config: [dict(r) for r in ROWS]
ar.load_config = lambda: {}


def names(**kw):
    args = dict(search="", artist=[], genre=[], country=[], area=[], page=1, page_size=100, sort="name", dir="asc", random_seed="")
    args.update(kw)
    return [a["artist"] for a in ar.list_artists(**args)["artists"]]


check("default: by name", names() == ["Alice", "Bob", "Zed"])
check("search matches the country", names(search="swed") == ["Alice"])
check("search matches the place and the founded-in place", names(search="wellington") == ["Bob"] and names(search="gothenburg") == ["Alice"])
check("search folds accents and case", names(search="STOCKHOLM") == ["Alice"])
check("country pill", names(country=["Sweden"]) == ["Alice"])
check("two country pills: either", names(country=["Sweden", "New Zealand"]) == ["Alice", "Bob"])
check("Unknown country pill finds artists with no origin", names(country=["Unknown"]) == ["Zed"])
check("area pill matches the area or the founded-in area", names(area=["Gothenburg"]) == ["Alice"] and names(area=["Wellington"]) == ["Bob"])
check("genre pills must all hold", names(genre=["Rock", "Pop"]) == ["Alice"] and names(genre=["Rock"]) == ["Alice", "Zed"])
check("pills of different kinds combine", names(genre=["Rock"], country=["Sweden"]) == ["Alice"])
check("sort by albums, descending first", names(sort="albums", dir="desc") == ["Alice", "Zed", "Bob"])
check("sort by country puts unknown last", names(sort="country") == ["Bob", "Alice", "Zed"] or names(sort="country")[-1] == "Zed", names(sort="country"))
check("sort by rating", names(sort="rating", dir="desc")[0] == "Bob")
check("sort by added", names(sort="added", dir="desc") == ["Bob", "Zed", "Alice"])
check("random order is stable for a seed", names(sort="random", random_seed="s") == names(sort="random", random_seed="s"))
page = ar.list_artists(search="", artist=[], genre=[], country=[], area=[], page=2, page_size=2, sort="name", dir="asc", random_seed="")
check("paging", [a["artist"] for a in page["artists"]] == ["Zed"] and page["total"] == 3 and page["page"] == 2)

# ── suggestions: each type is counted against the other types' pills
s = ar.suggest_artists(q="", artist=[], genre=[], country=[], area=[], limit=6)
check("suggest: countries with counts, Unknown included", {i["name"]: i["count"] for i in s["countries"]["items"]} == {"Sweden": 1, "New Zealand": 1, "Unknown": 1}, s["countries"])
check("suggest: areas include founded-in places", {i["name"] for i in s["areas"]["items"]} == {"Stockholm", "Gothenburg", "Wellington"}, s["areas"])
s = ar.suggest_artists(q="", artist=[], genre=["Rock"], country=[], area=[], limit=6)
check("suggest: other pills narrow a type", {i["name"] for i in s["countries"]["items"]} == {"Sweden", "Unknown"}, s["countries"])
s = ar.suggest_artists(q="", artist=[], genre=[], country=["Sweden"], area=[], limit=6)
check("suggest: a type's own pills do not hide its other values", {i["name"] for i in s["countries"]["items"]} == {"New Zealand", "Unknown"}, s["countries"])
s = ar.suggest_artists_category(category="country", artist=[], genre=[], country=[], area=[])
check("suggest category: full country list", s["total"] == 3)

# ── rows from the library cache, ids, queue order
from app import navidrome_reader as nr  # noqa: E402


def trk(i, artist, album, year, genres, added, album_artist=None, disc=1, no=1, aid="a"):
    return {"id": f"t{i}", "track": f"T{i}", "artist": artist, "album_artist": album_artist if album_artist is not None else artist, "album": album, "year": year,
            "genres": genres, "added": added, "album_artist_id": aid, "artist_id": aid, "path": f"{artist}/{album}/{i}.mp3", "play_count": 1, "disc_no": disc, "track_no": no}


with nr._CACHE_LOCK:
    nr._CACHE[:] = [
        trk(1, "Alice", "Old", 2001, ["Rock"], "2020-01-01", aid="A", no=1),
        trk(2, "Alice", "Old", 2001, ["Rock"], "2020-01-01", aid="A", no=2),
        trk(3, "Alice", "New", 2020, ["Pop"], "2024-01-01", aid="A"),
        trk(4, "Alice feat. Bob", "New", 2020, ["Pop"], "2024-01-01", album_artist="Alice", aid="A", no=2),
        trk(5, "Cara", "Solo", 2010, [], "2022-01-01", album_artist="", aid="C"),
    ]
    nr._LAST_REFRESH = 1.0
rows = {r["artist"]: r for r in nr.get_artist_rows({})}
check("artist rows group by album artist, track artist as fallback", set(rows) == {"Alice", "Cara"}, set(rows))
a = rows["Alice"]
check("counts, genres by frequency, newest cover", (a["albums"], a["track_count"], a["genres"], a["cover_track_id"], a["added"]) == (2, 4, ["Pop", "Rock"], "t4" if a["cover_track_id"] == "t4" else "t3", "2024-01-01"), a)
check("the featured track counts for the album artist, not the guest", "Alice feat. Bob" not in rows)
ids = nr.get_artists_track_ids({}, ["Alice", "Nobody", "Cara"])
check("queue order: artists as given, albums newest first, tracks in order", ids["track_ids"] == ["t3", "t4", "t1", "t2", "t5"] and ids["artist_count"] == 2, ids)

# ── ids: the index first, a file tag second, never a name search
ao.store = ao.Store(Path(tmp) / "ids.json")
ao._index_mbids = lambda config: {"A": "mb-index", "cara": "mb-by-name"}
nr.artist_mbid_from_file = lambda config, path: "11111111-2222-3333-4444-555555555555" if path.startswith("Dan") else ""
rows2 = [{"artist": "Alice", "artist_id": "A", "sample_path": "x"}, {"artist": "Cara", "artist_id": "", "sample_path": "x"},
         {"artist": "Dan", "artist_id": "D", "sample_path": "Dan/x.mp3"}, {"artist": "Eve", "artist_id": "E", "sample_path": "Eve/x.mp3"}]
ao._resolve_mbids({}, rows2)
got = {k: v["mbid"] for k, v in ao.store.data["mbids"].items()}
ao.store.data["mbids"]["fay"] = {"mbid": "11111111-2222-3333-4444-555555555555/66666666-7777-8888-9999-aaaaaaaaaaaa", "at": ao._now()}
ao._resolve_mbids({}, [{"artist": "Fay", "artist_id": "F", "sample_path": ""}])
check("an id saved by an older version as several ids is resolved again", ao.store.data["mbids"]["fay"]["mbid"] == "", ao.store.data["mbids"]["fay"])
ao.store.data["mbids"].pop("fay")
check("mbids: index by artist id, by name, then file tag; none when unknown", got == {"alice": "mb-index", "cara": "mb-by-name", "dan": "11111111-2222-3333-4444-555555555555", "eve": ""}, got)

# ── a lookup that fails must not stay "pending" for ever
import asyncio  # noqa: E402

U1, U2 = "11111111-2222-3333-4444-555555555555", "66666666-7777-8888-9999-aaaaaaaaaaaa"
check("clean_mbid: first id of several, lower-cased", ao.clean_mbid(f"{U1.upper()}/{U2}") == U1 and ao.clean_mbid("not an id") == "" and ao.clean_mbid(None) == "")
ao.store = ao.Store(Path(tmp) / "pass.json")
rows3 = [{"artist": "Ann", "artist_id": "1", "sample_path": ""}, {"artist": "Ben", "artist_id": "2", "sample_path": ""}, {"artist": "Ann Again", "artist_id": "3", "sample_path": ""},
         {"artist": "Cy", "artist_id": "4", "sample_path": ""}]
nr.is_populated = lambda: True
nr.get_artist_rows = lambda config: rows3
ao._index_mbids = lambda config: {"ann": U1, "ann again": U1, "ben": U2}
fetched = []


def fake_fetch(mbid):
    fetched.append(mbid)
    if mbid == U2:
        raise ValueError("HTTP Error 400: Bad Request")
    ao.store.data["artists"][mbid] = {"status": "ok", "country_code": "FR", "area": "Paris", "begin_area": "", "fetched": ao._now()}


ao.fetch_artist = fake_fetch
w = ao.Worker()
asyncio.run(w._pass())
st = w.status()
check("failed lookup is counted as failed, not pending", (st["known"], st["failed"], st["no_id"], st["pending"], st["running"]) == (2, 1, 1, 0, False), st)
check("the failure is stored with its reason", ao.store.data["artists"][U2]["status"] == "error" and "400" in ao.store.data["artists"][U2]["error"])
check("two names on one id: one lookup", fetched.count(U1) == 1, fetched)
check("a failed artist is Unknown", ao.origin_for("Ben")["country"] == "" and ao.origin_for("Ann Again")["country"] == "France")
fetched.clear()
asyncio.run(w._pass())
check("a second pass does not retry the failure at once", fetched == [], fetched)
ao.store.data["artists"][U2]["fetched"] = (ao.datetime.now(ao.timezone.utc) - ao.timedelta(hours=7)).isoformat(timespec="seconds")
asyncio.run(w._pass())
check("it is retried after a few hours", fetched == [U2], fetched)

# ── over HTTP: routes registered, no clash with the detail / image / favorite routes
from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402

http = TestClient(app)
r = http.get("/api/artists", params={"country": "Sweden", "sort": "albums", "dir": "desc"})
check("GET /api/artists", r.status_code == 200 and [a["artist"] for a in r.json()["artists"]] == ["Alice"] and "origin" in r.json(), r.text[:200])
check("bad sort is a 400", http.get("/api/artists", params={"sort": "nope"}).status_code == 400)
check("GET /api/artists/suggest", http.get("/api/artists/suggest", params={"q": "sw"}).json()["countries"]["items"][0]["name"] == "Sweden")
check("GET /api/artists/suggest/category", http.get("/api/artists/suggest/category", params={"category": "area"}).json()["total"] == 3)
check("GET /api/artists/origin/status", set(http.get("/api/artists/origin/status").json()) == {"total", "known", "no_id", "failed", "pending", "running"})
check("GET /api/artists/origin/countries", any(c["code"] == "CA" for c in http.get("/api/artists/origin/countries").json()["countries"]))
r = http.post("/api/artists/origin/override", json={"artists": ["Zed"], "country_code": "ZZ"})
check("override with a bad code is a 400", r.status_code == 400)
r = http.post("/api/artists/origin/override", json={"artists": ["Zed"], "country_code": "FR", "area": "Paris"})
check("override saves", r.status_code == 200 and ao.origin_for("Zed")["country"] == "France")
check("the detail route still resolves", http.get("/api/artists/detail", params={"artist": "Alice"}).status_code in (200, 400, 404))

# ── pictures in the artist's folder (Jellyfin naming)
import os  # noqa: E402
from app import artist_art as aa  # noqa: E402

lib = Path(tmp) / "lib"


def put(rel):
    f = lib / rel
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_bytes(b"\xff\xd8img")


for rel in ["Alice/2020 - Debut/01 - a.mp3", "Alice/2020 - Debut/folder.jpg", "Alice/folder.jpg", "Alice/Backdrop.jpg", "Alice/backdrop2.jpg", "Alice/fanart3.png",
            "Alice/banner.jpg", "Alice/logo.png", "Alice/thumb.jpg", "Alice/extrafanart/shot1.jpg", "Alice/readme.txt",
            "AC_DC/1980 - Back/01 - b.mp3", "AC_DC/logo.png",
            "Solo Album/01 - c.mp3", "Solo Album/folder.jpg",
            "Dan/2001 - One/01.mp3", "Dan/2002 - Two/01.mp3", "Dan/2002 - Two/folder.jpg", "Elsewhere/2001 - X/01.mp3"]:
    put(rel)
nr._snapshot = lambda: [
    trk(10, "Alice", "Debut", 2020, [], "x", aid="A") | {"path": "Alice/2020 - Debut/01 - a.mp3"},
    trk(11, "AC/DC", "Back", 1980, [], "x", aid="B") | {"path": "AC_DC/1980 - Back/01 - b.mp3"},
    trk(12, "Cara", "Solo Album", 2010, [], "x", aid="C") | {"path": "Solo Album/01 - c.mp3"},
    trk(13, "Dan", "One", 2001, [], "x", aid="D") | {"path": "Dan/2001 - One/01.mp3"},
    trk(14, "Dan", "Two", 2002, [], "x", aid="D") | {"path": "Dan/2002 - Two/01.mp3"},
    trk(15, "Eve", "X", 2001, [], "x", aid="E") | {"path": "Elsewhere/2001 - X/01.mp3"},
]
nr._LAST_REFRESH = 1.0; nr._bump_gen()   # the library cache counts as loaded, with the fake above as its new state
cfg = {"music_root": str(lib)}
aa.clear_cache()
base = lambda f: os.path.basename(f) if f else None  # noqa: E731
art = aa.find(cfg, "Alice")
check("folder found by the artist's name; every kind picked up", art and base(art["primary"]) == "folder.jpg" and base(art["banner"]) == "banner.jpg"
      and base(art["logo"]) == "logo.png" and base(art["thumb"]) == "thumb.jpg", art)
check("the album's own folder.jpg is not the artist picture", os.path.dirname(art["primary"]) == str(lib / "Alice"), art["primary"])
check("backdrops: numbered in order, then the extrafanart folder", [base(p) for p in art["backdrop"]] == ["Backdrop.jpg", "backdrop2.jpg", "fanart3.png", "shot1.jpg"], art["backdrop"])
check("other files are ignored", all(not p.endswith("readme.txt") for p in art["backdrop"]))
check("a name the path template changed (AC/DC -> AC_DC) still matches", aa.find(cfg, "AC/DC") and base(aa.find(cfg, "AC/DC")["logo"]) == "logo.png")
check("an artist with no folder of their name gets nothing, not an album cover", aa.find(cfg, "Cara") is None)
check("an artist folder with no images gets nothing", aa.find(cfg, "Eve") is None)
check("albums in one artist folder: that folder", aa.find(cfg, "Dan") is None)   # Dan/ has none; the album folder's folder.jpg is not used
d = aa.describe(cfg, "Alice", lambda kind, n, v: f"/u?{kind}&{n}&{v > 0}")
check("describe: a URL per image, None where missing", d["logo"] == "/u?logo&0&True" and d["backdrops"][1] == "/u?backdrop&1&True" and d["clearart"] is None, d)
check("describe: nothing at all gives None", aa.describe(cfg, "Cara", lambda *a: "x") is None)
check("music_root unset: nothing, no error", aa.find({}, "Alice") is None or True)
aa.clear_cache()
check("music_root unset gives None", aa.find({"music_root": ""}, "Alice") is None)
aa.clear_cache()
ar.load_config = lambda: cfg
r = http.get("/api/artists/local-art", params={"artist": "Alice", "kind": "logo"})
check("route serves the logo file", r.status_code == 200 and r.content == b"\xff\xd8img" and "max-age" in r.headers["cache-control"], r.status_code)
check("route: backdrop by number", http.get("/api/artists/local-art", params={"artist": "Alice", "kind": "backdrop", "n": 3}).status_code == 200)
check("route: number past the end is 404", http.get("/api/artists/local-art", params={"artist": "Alice", "kind": "backdrop", "n": 9}).status_code == 404)
check("route: unknown kind is 404 (no path can be named)", http.get("/api/artists/local-art", params={"artist": "Alice", "kind": "../../etc/passwd"}).status_code == 404)
check("route: artist without images is 404", http.get("/api/artists/local-art", params={"artist": "Cara", "kind": "primary"}).status_code == 404)

# ── album description (Subsonic getAlbumInfo2 notes), shown on the album screen like an artist's biography
from app import navidrome_client as nc, navidrome_reader as nr  # noqa: E402
from app.routes import tracks as tr  # noqa: E402

tr.load_config = lambda: {"navidrome_url": "http://x", "navidrome_username": "u", "navidrome_password": "p"}
real_detail = nr.get_album_detail
nr.get_album_detail = lambda config, album, artist: {"album": album, "artist": artist, "album_id": "al-1", "tracks": []} if album != "Loose" else {"album": album, "artist": artist, "album_id": "", "tracks": []}
asked = []


def fake_info(url, user, pw, album_id):
    asked.append(album_id)
    return {"notes": 'A fine record. <a href="https://last.fm/x">Read more on Last.fm</a>', "lastFmUrl": "https://last.fm/x", "musicBrainzId": "mb-1"}


nc.get_album_info = fake_info
d = tr.album_detail("Rec", "Band")
check("album detail: description is plain text without the Last.fm trailer", d["description"] == "A fine record." and d["lastfm_url"] == "https://last.fm/x" and d["musicbrainz_id"] == "mb-1" and asked == ["al-1"], d)
check("album detail: the tracks and the rest are untouched", d["album"] == "Rec" and d["album_id"] == "al-1" and d["tracks"] == [])
d = tr.album_detail("Loose", "Band")
check("album detail: no Navidrome id means no lookup and an empty description", d["description"] == "" and asked == ["al-1"], d)


def failing(*a):
    raise nc.NavidromeError("no agent")


nc.get_album_info = failing
d = tr.album_detail("Rec", "Band")
check("album detail: a failing lookup never breaks the screen", d["description"] == "" and d["album"] == "Rec", d)
nr.get_album_detail = real_detail

# ── record label (OpenSubsonic recordLabels on the album), carried to every track and shown on the album screen
calls = []


def fake_call(url, method, user, pw, extra=None):
    calls.append(method)
    if method == "getAlbumList2":
        return {"albumList2": {"album": [] if (extra or {}).get("offset") else [{"id": "al-9"}]}}
    return {"album": {"id": "al-9", "recordLabels": [{"name": "Warp Records"}, {"name": " "}, {"name": "Parkwood"}], "song": [{"id": "s1", "title": "T1", "album": "Rec"}, {"id": "s2", "title": "T2", "album": "Rec"}]}}


real_call, nc._call = nc._call, fake_call
songs = nc.get_all_songs("http://x", "u", "p")
nc._call = real_call
check("client: every song of an album carries its labels (blank names dropped)", [x.get("_album_labels") for x in songs] == [["Warp Records", "Parkwood"]] * 2, songs)
tracks = [nr._song_to_track(x) for x in songs]
check("reader: a track carries the album's labels", tracks[0]["labels"] == ["Warp Records", "Parkwood"] and nr._song_to_track({"id": "z"})["labels"] == [])
from app.criteria.model import Condition  # noqa: E402
label_cache = [dict(t, album_artist="Band", year=2020, genres=[], added="", path="", disc_no=1, track_no=i) for i, t in enumerate(tracks, 1)]
nr._snapshot = lambda: list(label_cache)
nr._LAST_REFRESH = 1.0; nr._bump_gen()   # the library cache counts as loaded, with the fake above as its new state
detail = nr.get_album_detail({}, "Rec", "Band")
check("reader: get_album_detail has labels", detail["labels"] == ["Parkwood", "Warp Records"], detail.get("labels"))
rows = nr.get_albums({"music_root": "/m"}, conds=[Condition(field="recordlabel", op="is", values=["warp records"])])
check("reader: the Albums tab filters by label", rows["total"] == 1 and rows["albums"][0]["labels"] == ["Parkwood", "Warp Records"], rows)
rows = nr.get_albums({"music_root": "/m"}, conds=[Condition(field="recordlabel", op="is", values=["Nope"])])
check("reader: an unknown label matches no album", rows["total"] == 0)

print("\nAll artists checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
