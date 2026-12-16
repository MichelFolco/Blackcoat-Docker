#!/usr/bin/env python3
"""Album and artist lists (app/navidrome_reader.py: _album_rows, get_artist_rows) are built once per library state and
handed out as copies; country-based lists are never kept; update_cached_tracks_fields patches many tracks in one pass.
A fake library only.

Run:  python tools/rows_cache_selftest.py
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import navidrome_reader as nr  # noqa: E402
from app.criteria.model import Condition  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


def track(i):
    return {"id": str(i), "track": f"Song {i}", "artist": f"Artist {i % 7}", "album_artist": f"Artist {i % 7}", "album": f"Album {i % 20}",
            "album_id": f"al{i % 20}", "year": 1990 + i % 20, "genres": [f"Genre {i % 3}"], "track_no": i % 10, "disc_no": 1,
            "added": f"2025-01-{1 + i % 28:02d}", "path": f"/m/{i}.flac", "rating": 0, "starred": False, "play_count": i % 5,
            "labels": [], "album_rating": 0, "album_starred": False}


nr._CACHE.clear()
nr._CACHE.extend(track(i) for i in range(400))
nr._LAST_REFRESH = time.time()
nr._bump_gen()
nr._RESULTS.clear()

built = {"albums": 0, "artists": 0}
real_albums, real_artists = nr._build_album_rows, nr._build_artist_rows
nr._build_album_rows = lambda *a, **k: (built.__setitem__("albums", built["albums"] + 1), real_albums(*a, **k))[1]
nr._build_artist_rows = lambda *a, **k: (built.__setitem__("artists", built["artists"] + 1), real_artists(*a, **k))[1]
cfg = {}

# ---------------------------------------------------------------- albums
a1 = nr._album_rows(cfg)
a2 = nr._album_rows(cfg)
check("the same album list is built once", built["albums"] == 1 and a1 == a2, built)
check("…and equals an uncached build", a1 == real_albums(cfg))
a1.sort(key=lambda r: r["year"] or 0)
a1[0]["album"] = "TAMPERED"
check("a caller sorting or editing its copy does not touch the next caller's", nr._album_rows(cfg) == a2 and nr._album_rows(cfg)[0]["album"] != "TAMPERED")
page = nr.get_albums(cfg, page=2, page_size=5)
check("get_albums pages from the kept list", built["albums"] == 1 and len(page["albums"]) == 5 and page["total"] == len(real_albums(cfg)) and page["albums"] == real_albums(cfg)[5:10], built)
nr._album_rows(cfg, sort="year", direction="desc")
check("another sort is another list", built["albums"] == 2)
nr._album_rows(cfg, artists=["Artist 1"])
nr._album_rows(cfg, search="album 1")
nr._album_rows(cfg, genres=["Genre 1"])
check("each filter is its own list", built["albums"] == 5, built)
cond = Condition(field="year", op="gt", values=[2000])
nr._album_rows(cfg, conds=[cond])
nr._album_rows(cfg, conds=[Condition(field="year", op="gt", values=[2000])])
check("a condition list is kept by what it says", built["albums"] == 6, built)
nr._album_rows(cfg, conds=[Condition(field="year", op="gt", values=[2005])])
check("…and another value is another list", built["albums"] == 7, built)
nr._album_rows(cfg, sort="random", random_seed="a")
nr._album_rows(cfg, sort="random", random_seed="b")
nr._album_rows(cfg, sort="random", random_seed="a")
check("a random order is kept per seed", built["albums"] == 9, built)
before = built["albums"]
nr._album_rows(cfg, sort="country")
nr._album_rows(cfg, sort="country")
check("a list sorted by country is never kept (origins arrive in the background)", built["albums"] == before + 2, built["albums"] - before)
country = Condition(field="country", op="is", values=["Sweden"])
before = built["albums"]
try:
    nr._album_rows(cfg, conds=[country]); nr._album_rows(cfg, conds=[country])
    check("a country filter is never kept", built["albums"] == before + 2, built["albums"] - before)
except Exception as e:  # noqa: BLE001
    check("a country filter is never kept", False, repr(e))

before = built["albums"]
nr.update_cached_album_annotation("al3", rating=5)
rows = nr._album_rows(cfg)
check("an album's new rating shows at once", built["albums"] == before + 1 and next(r for r in rows if r["album_id"] == "al3")["rating"] == 5)
before = built["albums"]
nr.bump_cached_play_count("3")
nr._album_rows(cfg)
check("a play count change rebuilds it", built["albums"] == before + 1)

# ---------------------------------------------------------------- artists
r1 = nr.get_artist_rows(cfg)
r2 = nr.get_artist_rows(cfg)
check("the artist list is built once", built["artists"] == 1 and r1 == r2 and len(r1) == 7, built)
check("…and equals an uncached build", r1 == real_artists(cfg))
r1[0].update({"country": "X"})
r1[0]["genres"].append("TAMPERED")
check("a caller adding to its rows does not touch the next caller's", "country" not in nr.get_artist_rows(cfg)[0] and "TAMPERED" not in nr.get_artist_rows(cfg)[0]["genres"])
nr._RESULT_TTL_S, saved = 0.0, nr._RESULT_TTL_S
nr.get_artist_rows(cfg)
check("the artist list does not depend on the clock (no expiry)", built["artists"] == 1, built)
nr._RESULT_TTL_S = saved
nr.update_cached_genres({"0": ["Zydeco"]})
rows = nr.get_artist_rows(cfg)
check("a genre change rebuilds it", built["artists"] == 2 and any("Zydeco" in r["genres"] for r in rows))

# ---------------------------------------------------------------- one pass for many tracks
nr._CACHE.clear()
nr._CACHE.extend(track(i) for i in range(5000))
nr._bump_gen()
gen0 = nr._GEN
updates = {str(i): {"track": f"New {i}", "album": "Moved"} for i in range(0, 5000, 10)}
updates["nope"] = {"track": "x"}
updates["7"] = {}
nr.update_cached_tracks_fields(updates)
byid = {t["id"]: t for t in nr._CACHE}
check("every named track is patched", all(byid[i]["track"] == f"New {i}" and byid[i]["album"] == "Moved" for i in updates if i.isdigit() and updates[i]), None)
check("others and empty patches are untouched", byid["1"]["track"] == "Song 1" and byid["7"]["track"] == "Song 7")
check("one change counts once for the caches", nr._GEN == gen0 + 1, nr._GEN - gen0)
nr.update_cached_tracks_fields({})
check("nothing to patch changes nothing", nr._GEN == gen0 + 1)
big = {str(i): {"track": "y"} for i in range(0, 5000, 10)}
t0 = time.perf_counter(); nr.update_cached_tracks_fields(big); batch = time.perf_counter() - t0
t0 = time.perf_counter()
for i in range(0, 5000, 100):
    nr.update_cached_track_fields(str(i), {"track": "z"})
single = (time.perf_counter() - t0) / 50 * 500
print(f"      (500 edits in a 5000-track cache: one pass {batch * 1000:.1f} ms; one by one ~{single * 1000:.0f} ms)")

nr._build_album_rows, nr._build_artist_rows = real_albums, real_artists
print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
