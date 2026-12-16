#!/usr/bin/env python3
"""Library result cache (navidrome_reader._evaluate_cached) and the cached genre counts: a repeated query is served
without a new evaluation, and every kind of cache change (reload, genre patch, field patch, album rating, play count)
makes the next query recompute. A fake library only.

Run:  python tools/result_cache_selftest.py
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import navidrome_reader as nr  # noqa: E402
from app.criteria import evaluate as ev  # noqa: E402
from app.criteria.model import Criteria, sort_from_library  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


def track(i):
    return {"id": str(i), "track": f"Song {i}", "artist": f"Artist {i % 5}", "album_artist": f"Artist {i % 5}",
            "album": f"Album {i % 7}", "album_id": f"al{i % 7}", "year": 2000 + i % 20, "genres": [f"Genre {i % 3}"],
            "track_no": i % 10, "disc_no": 1, "added": f"2025-01-{1 + i % 28:02d}", "path": f"/m/{i}.flac",
            "rating": 0, "starred": False, "play_count": 0, "labels": []}


nr._CACHE.clear()
nr._CACHE.extend(track(i) for i in range(200))
nr._LAST_REFRESH = time.time()
nr._RESULTS.clear()

calls = {"n": 0}
real_evaluate = ev.evaluate


def counting(*a, **k):
    calls["n"] += 1
    return real_evaluate(*a, **k)


ev.evaluate = counting
cfg = {"music_root": "/m"}
crit = Criteria().model_copy(update={"sort": sort_from_library("artist", "asc")})

p1 = nr.query_tracks(cfg, crit, page=1, page_size=50)
p2 = nr.query_tracks(cfg, crit, page=2, page_size=50)
ids = nr.query_track_ids(cfg, crit)
check("three reads of one query evaluate once", calls["n"] == 1, calls["n"])
check("pages are different slices of one ordering", p1["tracks"][0]["id"] != p2["tracks"][0]["id"] and p1["total"] == 200 == ids["total"])
check("page 1 + page 2 match the head of the id list", [t["id"] for t in p1["tracks"] + p2["tracks"]] == ids["ids"][:100])

nr.query_tracks(cfg, crit.model_copy(update={"search": "song 1"}), page=1, page_size=50)
check("a different query evaluates again", calls["n"] == 2, calls["n"])
nr.query_tracks(cfg, crit, page=1, page_size=50, group_albums=True)
check("group_albums is part of the key", calls["n"] == 3, calls["n"])
nr.query_tracks(cfg, crit, random_seed="a", page=1, page_size=50)
check("random seed is part of the key", calls["n"] == 4, calls["n"])


def recomputes(label, mutate):
    before = calls["n"]
    nr.query_tracks(cfg, crit, page=1, page_size=50)
    warm = calls["n"] == before
    mutate()
    nr.query_tracks(cfg, crit, page=1, page_size=50)
    check(f"{label}: warm before, recomputed after", warm and calls["n"] == before + 1, (warm, calls["n"] - before))


nr.query_tracks(cfg, crit, page=1, page_size=50)
recomputes("genre patch", lambda: nr.update_cached_genres({"0": ["Jazz"]}))
recomputes("track field patch", lambda: nr.update_cached_track_fields("1", {"track": "Renamed"}))
recomputes("album annotation", lambda: nr.update_cached_album_annotation("al1", rating=5))
recomputes("play count", lambda: nr.bump_cached_play_count("2"))
recomputes("cache reload", lambda: (nr._CACHE.__setitem__(slice(None), [track(i) for i in range(10)]), nr._bump_gen()))

# The patch is visible, not served stale.
nr.update_cached_genres({"0": ["Zydeco"]})
page = nr.query_tracks(cfg, crit, page=1, page_size=500)
hit = [t for t in page["tracks"] if t["id"] == "0"]
check("a patched genre shows in the next result", bool(hit) and hit[0]["genres"] == ["Zydeco"], hit)

# Entries expire (clock-relative conditions).
nr._RESULTS.clear()
nr._RESULT_TTL_S, saved = 0.0, nr._RESULT_TTL_S
before = calls["n"]
nr.query_tracks(cfg, crit, page=1, page_size=50)
nr.query_tracks(cfg, crit, page=1, page_size=50)
check("expired entries are recomputed", calls["n"] == before + 2, calls["n"] - before)
nr._RESULT_TTL_S = saved

# Bounded.
for i in range(20):
    nr.query_tracks(cfg, crit.model_copy(update={"search": f"s{i}"}), page=1, page_size=10)
check("the result cache stays bounded", len(nr._RESULTS) <= nr._RESULT_MAX, len(nr._RESULTS))

# Genre counts.
rows = nr.get_genre_counts(cfg)
check("genre counts are reused until the cache changes", nr.get_genre_counts(cfg) is rows)
nr.update_cached_genres({"3": ["Brand New"]})
check("genre counts update after a genre patch", any(g["name"] == "Brand New" for g in nr.get_genre_counts(cfg)))

# Unpopulated cache still raises.
nr._LAST_REFRESH = None
try:
    nr.query_tracks(cfg, crit)
    check("an unpopulated cache raises", False)
except nr.NavidromeReaderError:
    check("an unpopulated cache raises", True)

ev.evaluate = real_evaluate
print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
