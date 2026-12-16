"""
tools/origin_filter_selftest.py - checks Country / Area filters and the condition filters of the Albums and Artists tabs.
No Navidrome and no MusicBrainz needed: a small fake library and a fake origin store.

    python tools/origin_filter_selftest.py

Covers: Country / Area on Library tracks, album rows and artist rows (any-of, exclude, Unknown, Various Artists left
out), multi-value conditions on artist / album / genre in Albums and Artists, suggestion and value lists, the Albums
Country sort, and that smart-playlist rules leave app-only fields out. Exits 1 if anything fails.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import artist_origin, navidrome_reader as R  # noqa: E402
from app.criteria import Condition, Criteria, EmptyCriteria, evaluate as E, nsp  # noqa: E402

FAILS, PASSED = [], [0]


def check(name, cond, detail=""):
    if cond:
        PASSED[0] += 1
    else:
        FAILS.append(name)
        print(f"FAIL  {name}" + (f"  -- {detail}" if detail else ""))


def track(i, artist, album, genres, album_artist=None, year=2000):
    return {"id": f"t{i}", "track": f"Song {i}", "artist": artist, "album_artist": album_artist if album_artist is not None else artist,
            "album": album, "year": year, "genres": genres, "path": "", "added": "2026-01-01T00:00:00Z", "cover_art": "",
            "rating": 0, "starred": False, "album_id": f"al-{album}", "artist_id": "", "album_artist_id": "", "album_rating": 0,
            "album_starred": False, "labels": [], "disc_no": 1, "track_no": i, "play_count": 0}


LIBRARY = [
    track(1, "Alpha", "A1", ["Rock"]), track(2, "Alpha", "A1", ["Rock", "Punk"]),
    track(3, "Bravo", "B1", ["Jazz"]), track(4, "Charlie", "C1", ["Rock"]),
    track(5, "Delta", "D1", ["Pop"]), track(6, "Echo", "Mixtape", ["Pop"], album_artist="Various Artists"),
    track(7, "Foxtrot", "F1", ["Jazz", "Pop"]),
]

# Alpha: Canada (Montreal), Bravo: France (Paris, begin Lyon), Charlie: Canada (manual), Delta and Foxtrot: unknown.
artist_origin.store.data["overrides"] = {
    "alpha": {"country_code": "CA", "area": "Montreal"},
    "charlie": {"country_code": "CA", "area": ""},
    "bravo": {"country_code": "FR", "area": "Paris"},
}
artist_origin.store.touch = lambda *a, **k: None   # never write a file


def prepare():
    R._CACHE[:] = [dict(t) for t in LIBRARY]
    R._LAST_REFRESH = 1.0


def cond(field, values, op="is", negate=False):
    return Condition(field=field, op=op, values=values, negate=negate)


def ids(conds, search=""):
    return sorted(t["id"] for t in E.evaluate(Criteria(search=search, conditions=conds), list(R._CACHE)).tracks)


prepare()

# ---- Library tracks
check("tracks: country is Canada", ids([cond("country", ["Canada"])]) == ["t1", "t2", "t4"])
check("tracks: country any of", ids([cond("country", ["Canada", "France"])]) == ["t1", "t2", "t3", "t4"])
check("tracks: country exclude", ids([cond("country", ["Canada"], negate=True)]) == ["t3", "t5", "t7"], ids([cond("country", ["Canada"], negate=True)]))
check("tracks: Unknown", ids([cond("country", ["Unknown"])]) == ["t5", "t7"])
check("tracks: Various Artists never matches a country", "t6" not in ids([cond("country", ["Unknown"])]) and "t6" not in ids([cond("country", ["Canada"], negate=True)]))
check("tracks: area is", ids([cond("area", ["Montreal"])]) == ["t1", "t2"])
check("tracks: area contains", ids([cond("area", ["mont"], op="contains")]) == ["t1", "t2"])
check("tracks: area missing", ids([cond("area", [], op="missing")]) == ["t4", "t5", "t7"])
check("tracks: country and genre", ids([cond("country", ["Canada"]), cond("genre", ["Punk"])]) == ["t2"])
check("tracks: or inside one pill", ids([cond("genre", ["Jazz", "Punk"])]) == ["t2", "t3", "t7"])
try:
    Condition(field="country", op="missing", values=[])
    check("country has no missing operator", False)
except ValueError:
    check("country has no missing operator", True)

# ---- smart playlist rules
rules = nsp.to_rules(Criteria(conditions=[cond("country", ["Canada"]), cond("genre", ["Rock"])]))
check("rules leave out Country", "country" not in json.dumps(rules) and "Rock" in json.dumps(rules))
try:
    nsp.to_rules(Criteria(conditions=[cond("area", ["Paris"])]))
    check("rules refuse an app-only playlist", False)
except EmptyCriteria:
    check("rules refuse an app-only playlist", True)

# ---- Albums
def albums(conds, sort="album", direction="asc", search=""):
    return [(r["album"], r["artist"]) for r in R.get_albums(R_CONFIG, search=search, conds=conds, sort=sort, direction=direction)["albums"]]


R_CONFIG = {}
check("albums: country", albums([cond("country", ["Canada"])]) == [("A1", "Alpha"), ("C1", "Charlie")], albums([cond("country", ["Canada"])]))
check("albums: artist any of", albums([cond("albumartist", ["Alpha", "Bravo"])]) == [("A1", "Alpha"), ("B1", "Bravo")])
check("albums: artist exclude", [a for a, _ in albums([cond("albumartist", ["Alpha"], negate=True)])] == ["B1", "C1", "D1", "F1", "Mixtape"])
check("albums: genre any of", [a for a, _ in albums([cond("genre", ["Punk", "Jazz"])])] == ["A1", "B1", "F1"])
check("albums: album contains", albums([cond("album", ["mix"], op="contains")]) == [("Mixtape", "Various Artists")])
check("albums: Various Artists out of Unknown", ("Mixtape", "Various Artists") not in albums([cond("country", ["Unknown"])]))
check("albums: area", albums([cond("area", ["Paris", "Lyon"])]) == [("B1", "Bravo")])
check("albums: sort by country, unknown last", [a for a, _ in albums([], sort="country")] == ["A1", "C1", "B1", "D1", "F1", "Mixtape"], albums([], sort="country"))
check("albums: sort by country desc", [a for a, _ in albums([], sort="country", direction="desc")][0] in ("D1", "F1", "Mixtape"))
# the pool of the suggest popup honours the conditions, and Country / Area come back as sections
sug = R.get_suggestions(R_CONFIG, scope="albums", conds=[cond("genre", ["Rock"])], q="", limit=5)
check("album suggestions: countries", [i["name"] for i in sug["countries"]["items"]] == ["Canada"], sug["countries"])
check("album suggestions: chosen value not offered again", "Rock" not in [i["name"] for i in sug["genres"]["items"]])
cat = R.get_suggestion_category(R_CONFIG, "country", scope="albums", conds=[])
check("album category: country counts albums", {i["name"]: i["count"] for i in cat["items"]} == {"Canada": 2, "Unknown": 2, "France": 1}, cat)
vals = R.query_album_values(R_CONFIG, "area", conds=[])
check("album values: area", {i["value"] for i in vals["items"]} == {"Montreal", "Paris"}, vals)

# ---- Library suggestions
sug = R.query_suggestions(R_CONFIG, Criteria(conditions=[cond("genre", ["Rock"])]), q="", limit=5)
check("track suggestions: countries", [i["name"] for i in sug["countries"]["items"]] == ["Canada"] and sug["countries"]["items"][0]["count"] == 3, sug["countries"])
check("track suggestions: areas", [i["name"] for i in sug["areas"]["items"]] == ["Montreal"], sug["areas"])
cat = R.query_suggestion_category(R_CONFIG, Criteria(), "country")
check("track category: country", {i["name"]: i["count"] for i in cat["items"]} == {"Canada": 3, "France": 1, "Unknown": 2}, cat)
check("track values: country", {i["value"] for i in R.query_values(R_CONFIG, Criteria(), "country")["items"]} == {"Canada", "France", "Unknown"})

# ---- Artists
from app.routes import artists as A  # noqa: E402

A._index_rows = lambda config: {}
A.load_config = lambda: {}
rows = A._enriched_rows({})
names = lambda cs, search="": sorted(r["artist"] for r in A._filter(rows, search, cs))  # noqa: E731
check("artists: country any of", names([cond("country", ["Canada", "France"])]) == ["Alpha", "Bravo", "Charlie"])
check("artists: country exclude", names([cond("country", ["Canada"], negate=True)]) == ["Bravo", "Delta", "Foxtrot"], names([cond("country", ["Canada"], negate=True)]))
check("artists: Unknown excludes Various Artists", names([cond("country", ["Unknown"])]) == ["Delta", "Foxtrot"])
check("artists: genre pills are ANDed", names([cond("genre", ["Rock"]), cond("genre", ["Punk"])]) == ["Alpha"])
check("artists: genre inside one pill is any-of", names([cond("genre", ["Punk", "Pop"])]) == ["Alpha", "Delta", "Foxtrot", "Various Artists"], names([cond("genre", ["Punk", "Pop"])]))
check("artists: artist contains", names([cond("albumartist", ["ar"], op="contains")]) == ["Charlie", "Various Artists"], names([cond("albumartist", ["ar"], op="contains")]))
legacy = A._conditions(["Alpha", "Bravo"], ["Rock", "Punk"], ["Canada"], [], [])
check("artists: legacy params become conditions", [(c.field, c.values) for c in legacy] == [("albumartist", ["Alpha", "Bravo"]), ("country", ["Canada"]), ("genre", ["Rock"]), ("genre", ["Punk"])], legacy)
counts = A._pool_counts({}, [cond("genre", ["Rock"])])
check("artists: pool counts follow the conditions", counts["country"] == {"Canada": 2} and set(counts["artist"]) == {"Alpha", "Charlie"}, counts)
sugg = A.suggest_artists(q="", artist=[], genre=[], country=[], area=[], cond=[json.dumps({"field": "country", "op": "is", "values": ["Canada"], "negate": False})], limit=6, browse=True)
check("artists: chosen value not offered again", "Canada" not in [i["name"] for i in sugg["countries"]["items"]], sugg["countries"])

print(f"{PASSED[0]} passed, {len(FAILS)} failed")
sys.exit(1 if FAILS else 0)
