#!/usr/bin/env python3
"""Search text (app/criteria/evaluate.py: search_text): the search box finds exactly what the per-field folding found
before, an edited title is found under its new name at once, and the cache is bounded and clearable.

Run:  python tools/search_text_selftest.py
"""
from __future__ import annotations

import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.criteria import evaluate as ev  # noqa: E402
from app.criteria.model import Criteria  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


random.seed(7)
WORDS = ["Beyoncé", "beyonce", "Sigur Rós", "Motörhead", "ÆON", "naïve", "Zoë", "Mötley Crüe", "AC/DC", "Björk", "x", "Ünder", "über", "straße", "İstanbul", "Plain"]


def phrase():
    return " ".join(random.choice(WORDS) for _ in range(random.randint(1, 3)))


tracks = [{"id": str(i), "track": phrase(), "album_artist": phrase(), "album": phrase(), "genres": [], "artist": "a"} for i in range(3000)]
tracks.append({"id": "none", "track": None, "album_artist": "", "album": None})


def old_match(t, text):
    s = ev.fold(text)
    return s in ev.fold(t.get("track") or "") or s in ev.fold(t.get("album_artist") or "") or s in ev.fold(t.get("album") or "")


queries = ["beyonce", "BEYONCÉ", "sigur", "ros", "motor", "aeon", "naive", "zoe", "crue", "ac/dc", "bjork", "under", "uber", "strasse", "istanbul", "plain x", "e", "rós", "ü", "  ", "zzzz", "beyonce beyonce"]
bad = []
for q in queries:
    if not q.strip():
        continue
    matcher = ev.build_matcher(Criteria(search=q))
    for t in tracks:
        if matcher.test(t) != old_match(t, q):
            bad.append((q, t["id"]))
check("every search finds what per-field folding found, on 3000 tracks x %d searches" % len(queries), not bad, bad[:3])

# Not across fields: a search is never matched by the end of one field plus the start of the next.
t = {"id": "z1", "track": "abc", "album_artist": "def", "album": "ghi"}
check("a search does not span two fields", not ev.build_matcher(Criteria(search="cdef")).test(t) and ev.build_matcher(Criteria(search="abc")).test(t))

# Edited in place (the library cache is patched this way): found under the new name at once.
t = {"id": "e1", "track": "Old Name", "album_artist": "A", "album": "B"}
m_old, m_new = ev.build_matcher(Criteria(search="old name")), ev.build_matcher(Criteria(search="new name"))
check("before the edit", m_old.test(t) and not m_new.test(t))
t["track"] = "New Name"
check("after the edit the new name is found and the old one is not", m_new.test(t) and not m_old.test(t))
t["album_artist"] = "Sigur Rós"
check("a changed album artist is found too", ev.build_matcher(Criteria(search="sigur ros")).test(t))

# The cache.
ev.clear_search_cache()
check("clear_search_cache empties it", not ev._SEARCH_TEXT)
for t in tracks[:100]:
    ev.search_text(t)
check("it fills as tracks are searched", len(ev._SEARCH_TEXT) >= 99)
ev.clear_search_cache()
saved = ev._SEARCH_TEXT_MAX
ev._SEARCH_TEXT_MAX = 50
for t in tracks[:200]:
    ev.search_text(t)
check("it stays bounded", len(ev._SEARCH_TEXT) <= 50, len(ev._SEARCH_TEXT))
ev._SEARCH_TEXT_MAX = saved

# Timing (not a check): 50k tracks, a search that matches little.
big = [{"id": str(i), "track": f"Song {random.randint(0, 10**6)}", "album_artist": f"Artist {i % 3000}", "album": f"Album {i % 6000}"} for i in range(50000)]
m = ev.build_matcher(Criteria(search="song 12"))
t0 = time.perf_counter(); n1 = sum(1 for t in big if m.test(t)); cold = time.perf_counter() - t0
t0 = time.perf_counter(); n2 = sum(1 for t in big if m.test(t)); warm = time.perf_counter() - t0
print(f"      (50k tracks: first search {cold * 1000:.0f} ms, next searches {warm * 1000:.0f} ms)")
check("repeat searches give the same answer", n1 == n2)

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
