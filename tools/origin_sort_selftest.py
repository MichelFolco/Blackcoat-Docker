#!/usr/bin/env python3
"""Hand-picked regions (Québec, Scotland: country table, flags) and the Play count sort of the Albums and Artists tabs.

Run:  python tools/origin_sort_selftest.py
"""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ["GENRE_MANAGER_DATA"] = tempfile.mkdtemp()

from app import artist_origin as ao, navidrome_reader as nr  # noqa: E402
from app.routes import artists as ar  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print(("ok    " + name) if ok else ("FAIL  " + name + (f"  [{detail}]" if detail else "")))
    if not ok:
        failures.append(name)


check("Québec and Scotland are in the country list", ao.country_name("ca-qc") == "Québec" and ao.country_name("GB-SCT") == "Scotland")
check("they are valid origins, not 'unspecific'", ao._valid("CA-QC") and ao._valid("GB-SCT"))
ao.set_override("Test Artist", "gb-sct", "Glasgow")
check("an artist can be set to Scotland by hand", ao.origin_for("Test Artist")["country"] == "Scotland" and ao.origin_for("Test Artist")["country_code"] == "GB-SCT")
try:
    ao.set_override("Test Artist", "GB-XXX")
    check("unknown region refused", False)
except ValueError:
    check("unknown region refused", True)
for code in ("ca-qc", "gb-sct"):
    svg = ROOT / "static" / "flags" / f"{code}.svg"
    check(f"flag file {code}.svg", svg.is_file() and svg.read_text(encoding="utf-8").lstrip().startswith("<svg"))

albums = [{"album": "A", "artist": "x", "year": 1, "track_count": 1, "rating": 0, "added": "", "plays": 5},
          {"album": "B", "artist": "x", "year": 1, "track_count": 1, "rating": 0, "added": "", "plays": 50},
          {"album": "C", "artist": "x", "year": 1, "track_count": 1, "rating": 0, "added": ""}]
got = [r["album"] for r in sorted(albums, key=nr._album_sort_key("plays"), reverse=True)]
check("albums sort by play count, missing counts as 0", got == ["B", "A", "C"], got)

rows = [{"artist": "Low", "plays": 2}, {"artist": "High", "plays": 90}, {"artist": "None"}]
got = [r["artist"] for r in ar._sorted(rows, "plays", "desc", "")]
check("artists sort by play count", got == ["High", "Low", "None"], got)

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
