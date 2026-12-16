#!/usr/bin/env python3
"""Names of the albums a beets import added (beets_runner.imported_albums) and of the albums a library refresh brought in
(navidrome_reader.added_albums), the data behind the toasts that name them.

Run:  python tools/import_albums_selftest.py
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import navidrome_reader as nr  # noqa: E402
from app.downloads.beets_runner import BeetMatchFilter, imported_albums  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


events = [
    {"path": "a", "reason": "matched", "match": {"pct": 98.0, "title": "Daft Punk - Discovery", "source": "MusicBrainz, CD, 2001, FR, Virgin"}},
    {"path": "b", "reason": "weak", "match": {"pct": 60.0, "title": "Someone - Else", "source": "MusicBrainz, 2005"}},
    {"path": "c", "reason": "asis", "match": None},
    {"path": "d", "reason": "duplicate", "match": {"pct": 99.0, "title": "Old - Album", "source": "MusicBrainz, 1999"}},
    {"path": "e", "reason": "matched", "match": {"pct": 95.0, "title": "Daft Punk - Discovery", "source": "MusicBrainz, CD, 2001, FR, Virgin"}},     # the same album again
    {"path": "f", "reason": "matched", "match": {"pct": 91.0, "title": "Boards of Canada - Music Has the Right to Children - Remaster", "source": "Bandcamp, Digital Media"}},
    {"path": "g", "reason": "unknown", "match": None},
    {"path": "h", "reason": "matched", "match": {"pct": 90.0, "title": "Just A Title", "source": ""}},
]
got = imported_albums(events)
check("only applied matches count (skipped, as-is, duplicate and unknown are left out), each album once",
      [(a["artist"], a["album"]) for a in got] == [("Daft Punk", "Discovery"), ("Boards of Canada", "Music Has the Right to Children - Remaster"), ("", "Just A Title")], str(got))
check("the year comes from the match's source line, empty when it has none", got[0]["year"] == "2001" and got[1]["year"] == "" and got[2]["year"] == "")
check("no events -> no albums", imported_albums([]) == [] and imported_albums(None) == [])

# end to end through the real output filter: a matched folder, then a skipped one
f = BeetMatchFilter()
for line in ["/music/dl/Discovery (14 items)", "Match (96.2%):", "Daft Punk - Discovery", "MusicBrainz, CD, 2001, FR, Virgin", "/music/dl/Other (9 items)", "Skipping."]:
    f.feed(line)
f.flush()
check("beets output -> the matched folder is named, the skipped one is not",
      [(a["artist"], a["album"], a["year"]) for a in imported_albums(f.events)] == [("Daft Punk", "Discovery", "2001")], str(f.events))

# added albums of a library refresh
nr._CACHE[:] = [
    {"id": "t1", "album_id": "A1", "album": "Discovery", "album_artist": "Daft Punk", "artist": "Daft Punk", "year": 2001},
    {"id": "t2", "album_id": "A1", "album": "Discovery", "album_artist": "Daft Punk", "artist": "Daft Punk", "year": 2001},
    {"id": "t3", "album_id": "A2", "album": "Comp", "album_artist": "", "artist": "Someone", "year": 0},
    {"id": "t4", "album_id": "A3", "album": "Old", "album_artist": "X", "artist": "X", "year": 1990},
]
a = nr.added_albums({"A1", "A2"})
check("added albums: one entry per album with a track id for the cover", sorted(x["album"] for x in a) == ["Comp", "Discovery"] and all(x["track_id"] for x in a), str(a))
check("added albums: the album artist, else the track artist; year as text, empty when unknown", {x["album"]: (x["artist"], x["year"]) for x in a} == {"Discovery": ("Daft Punk", "2001"), "Comp": ("Someone", "")})
check("added albums: at most the limit, none for no ids", len(nr.added_albums({"A1", "A2", "A3"}, limit=2)) == 2 and nr.added_albums(set()) == [])

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
