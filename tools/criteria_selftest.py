"""
tools/criteria_selftest.py - checks the criteria package (Smart Playlists plan, part B). No Navidrome needed.

    python tools/criteria_selftest.py

Covers: the field catalogue, validation, Criteria -> rules, rules -> Criteria (including rules written by hand or
by other clients), lossless round trips, the local evaluator, and PARITY with the Library's filter, sort, facets and
suggestions as they behaved before they moved onto the criteria model (0.44.0). The old reader code is kept below as a
frozen oracle; the reader's delegating functions and the criteria query functions are compared against it, and the
HTTP endpoints are exercised when fastapi is installed. Exits 1 if anything fails. Plain asserts, no pytest.
"""
from __future__ import annotations

import json
import random
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.criteria import Condition, Criteria, EmptyCriteria, Limit, Preserved, SortKey  # noqa: E402
from app.criteria import evaluate as E, fields as F, nsp  # noqa: E402
from app.criteria.model import sort_from_library  # noqa: E402

FAILS = []
PASSED = [0]
SKIPPED = []


def check(name, cond, detail=""):
    if cond:
        PASSED[0] += 1
    else:
        FAILS.append(name)
        print(f"FAIL  {name}" + (f"  -- {detail}" if detail else ""))


def raises(name, fn):
    try:
        fn()
    except ValueError:
        PASSED[0] += 1
        return
    except Exception as e:  # wrong exception type
        FAILS.append(name)
        print(f"FAIL  {name}  -- raised {type(e).__name__}, expected ValueError")
        return
    FAILS.append(name)
    print(f"FAIL  {name}  -- did not raise")


def C(field, op, values=None, negate=False):
    return Condition(field=field, op=op, values=list(values or []), negate=negate)


NOW = datetime(2026, 10, 2, 12, 0, 0, tzinfo=timezone.utc)


# ---------------------------------------------------------------------------
# 1. Catalogue
# ---------------------------------------------------------------------------

def test_catalogue():
    for fd in F.FIELDS.values():
        for op in F.ops_for(fd):
            check(f"catalogue: {fd.key} op {op} is defined", op in F.OPS)
        if fd.local:
            check(f"catalogue: previewable field {fd.key} is enabled and has a cache key", fd.enabled and bool(fd.cache_key))
        elif fd.enabled:
            check(f"catalogue: server-only field {fd.key} has no cache key (it is never guessed from the cache)", fd.cache_key is None)
    for lib_key, field in F.LIBRARY_SORT_MAP.items():
        check(f"catalogue: library sort {lib_key} -> {field} exists and sorts locally", field in F.FIELDS and F.FIELDS[field].sort_local)
    for f in F.TIEBREAK:
        check(f"catalogue: tiebreak field {f} exists", f in F.FIELDS)
    payload = F.catalogue_payload()
    check("catalogue: payload is JSON-serialisable", bool(json.dumps(payload)))
    keys = {f["key"] for f in payload["fields"]}
    check("catalogue: payload lists the picker fields and the sort-only ones", {"genre", "year", "albumdateadded", "random"} <= keys)
    check("catalogue: payload lists the Tier 3 fields, flagged as not previewable",
          {"bitrate", "lastplayed", "playlist", "library_id", "mbz_album_id"} <= keys
          and all(not f["local"] for f in payload["fields"] if f["key"] in ("bitrate", "lastplayed", "playlist"))
          and all(f["local"] for f in payload["fields"] if f["key"] in ("genre", "year", "rating")))
    check("catalogue: custom tag name accepted", F.get_field("mood") is not None and F.get_field("mood").custom)
    check("catalogue: malformed name rejected", F.get_field("not valid!") is None)


# ---------------------------------------------------------------------------
# 2. Validation
# ---------------------------------------------------------------------------

def test_validation():
    check("validation: simple genre condition", C("genre", "is", ["Rock"]).values == ["Rock"])
    check("validation: field name is lowercased", C("Genre", "is", ["Rock"]).field == "genre")
    check("validation: number strings are coerced", C("year", "gt", ["1999"]).values == [1999])
    check("validation: filepath backslashes become forward slashes", C("filepath", "starts_with", ["Artist\\Album"]).values == ["Artist/Album"])
    check("validation: custom tag is text", C("mood", "contains", ["chill"]).field == "mood")
    raises("validation: unknown field", lambda: C("not valid!", "is", ["x"]))
    raises("validation: operator does not apply (gt on a tag)", lambda: C("genre", "gt", ["x"]))
    raises("validation: unknown operator", lambda: C("genre", "sounds_like", ["x"]))
    raises("validation: between needs two values", lambda: C("year", "between", [1990]))
    raises("validation: between lower value first", lambda: C("year", "between", [1999, 1990]))
    raises("validation: starts_with cannot be negated", lambda: C("title", "starts_with", ["a"], negate=True))
    raises("validation: gt cannot be negated", lambda: C("year", "gt", [1999], negate=True))
    raises("validation: empty text value", lambda: C("genre", "is", ["  "]))
    raises("validation: bad date", lambda: C("dateadded", "before", ["2026-13-45"]))
    raises("validation: date format", lambda: C("dateadded", "before", ["10/02/2026"]))
    raises("validation: yes/no field needs a bool", lambda: C("loved", "is", ["yes"]))
    raises("validation: in_last needs a positive number", lambda: C("dateadded", "in_last", [0]))
    raises("validation: integer field rejects a fraction", lambda: C("year", "is", [1999.5]))
    raises("validation: missing takes no value", lambda: C("genre", "missing", ["x"]))
    raises("validation: missing not offered for rating", lambda: C("rating", "missing"))
    raises("validation: percent limit above 100", lambda: Limit(mode="percent", value=101))
    raises("validation: count limit of zero", lambda: Limit(mode="count", value=0))
    raises("validation: refresh delay format", lambda: Criteria(search="x", refresh_delay="1 day"))
    check("validation: refresh delay normalised", Criteria(search="x", refresh_delay=" 1D ").refresh_delay == "1d")
    check("validation: bpm accepts missing (can_be_missing)", C("bpm", "missing").op == "missing")
    try:
        nsp.to_rules(Criteria())
        check("validation: empty criteria is refused", False)
    except EmptyCriteria:
        check("validation: empty criteria is refused", True)


# ---------------------------------------------------------------------------
# 3. Criteria -> rules
# ---------------------------------------------------------------------------

def test_to_rules():
    c = Criteria(
        search="live",
        conditions=[C("genre", "is", ["Rock", "Metal"]), C("year", "between", [1981, 1990]), C("rating", "gt", [3])],
        sort=[SortKey(field="dateadded", dir="desc")],
    )
    expected = {
        "all": [
            {"any": [{"contains": {"title": "live"}}, {"contains": {"albumartist": "live"}}, {"contains": {"album": "live"}}]},
            {"any": [{"is": {"genre": "Rock"}}, {"is": {"genre": "Metal"}}]},
            {"inTheRange": {"year": [1981, 1990]}},
            {"gt": {"rating": 3}},
            {"is": {"missing": False}},
        ],
        "sort": "-dateadded,albumartist,album,discnumber,tracknumber,title",
    }
    check("to_rules: worked example from the plan", nsp.to_rules(c) == expected, json.dumps(nsp.to_rules(c)))
    check("to_rules: never emits the global order field", "order" not in nsp.to_rules(c))

    r = nsp.to_rules(Criteria(conditions=[C("genre", "is", ["Rock", "Pop"], negate=True)], exclude_missing=False))
    check("to_rules: negated several values = one isNot each", r["all"] == [{"isNot": {"genre": "Rock"}}, {"isNot": {"genre": "Pop"}}], str(r))
    r = nsp.to_rules(Criteria(conditions=[C("year", "between", [1980, 1989], negate=True)], exclude_missing=False))
    check("to_rules: negated between = below low or above high", r["all"] == [{"any": [{"lt": {"year": 1980}}, {"gt": {"year": 1989}}]}], str(r))
    r = nsp.to_rules(Criteria(conditions=[C("genre", "missing")], exclude_missing=False))
    check("to_rules: missing", r["all"] == [{"isMissing": {"genre": True}}])
    r = nsp.to_rules(Criteria(conditions=[C("genre", "missing", negate=True)], exclude_missing=False))
    check("to_rules: present", r["all"] == [{"isMissing": {"genre": False}}])
    r = nsp.to_rules(Criteria(conditions=[C("dateadded", "in_last", [30], negate=True)], exclude_missing=False))
    check("to_rules: notInTheLast", r["all"] == [{"notInTheLast": {"dateadded": 30}}])
    r = nsp.to_rules(Criteria(conditions=[C("loved", "is", [True])], exclude_missing=False))
    check("to_rules: booleans stay booleans", r["all"] == [{"is": {"loved": True}}])
    r = nsp.to_rules(Criteria(conditions=[C("playlist", "in_playlist", ["abc"])], exclude_missing=False))
    check("to_rules: inPlaylist by id", r["all"] == [{"inPlaylist": {"id": "abc"}}])

    r = nsp.to_rules(Criteria(search="x", sort=[SortKey(field="random")], limit=Limit(mode="count", value=20), refresh_delay="1d"))
    check("to_rules: random sort gets no tie-break", r["sort"] == "random")
    check("to_rules: limit and refreshDelay", r["limit"] == 20 and r["refreshDelay"] == "1d" and "limitPercent" not in r)
    r = nsp.to_rules(Criteria(search="x", limit=Limit(mode="percent", value=10)))
    check("to_rules: limitPercent", r["limitPercent"] == 10 and "limit" not in r)
    r = nsp.to_rules(Criteria(search="x", sort=[SortKey(field="album")]))
    check("to_rules: tie-break skips a field already sorted on", r["sort"] == "album,albumartist,discnumber,tracknumber,title", r["sort"])
    r = nsp.to_rules(Criteria(search="x", tiebreak=False))
    check("to_rules: no sort and no tie-break emits no sort key", "sort" not in r)
    r = nsp.to_rules(Criteria(conditions=[C("missing", "is", [True])]))
    check("to_rules: explicit missing condition suppresses the guard", {"is": {"missing": False}} not in r["all"])
    r = nsp.to_rules(Criteria(search="x", extras={"sort": "ignored", "custom": 1}))
    check("to_rules: extras never override emitted keys", r["sort"] != "ignored" and r["custom"] == 1)


# ---------------------------------------------------------------------------
# 4. Round trips
# ---------------------------------------------------------------------------

def sample_tracks(n=400, seed=7):
    rnd = random.Random(seed)
    artists = ["The Cure", "Beyoncé", "BEYONCE", "Dr. Feelgood", "Björk", "Sigur Rós", "Hey Spiro!", "ABBA", "Zeal & Ardor"]
    albums = ["Disintegration", "Lemonade", "Down by the Jetty", "Vespertine", "Takk...", "Hey Spiro!", "Arrival", "Live at Leeds", "Greatest Hits"]
    genres = ["Rock", "Pop", "Metal", "Alternative Rock", "Jazz", "Electronic", "rock"]
    out = []
    for i in range(n):
        aa = rnd.choice(artists)
        year = rnd.choice([None, 1957, 1976, 1982, 1989, 1999, 2006, 2015, 2024])
        added = f"2026-0{rnd.randint(1, 9)}-{rnd.randint(10, 28)}T{rnd.randint(10, 23)}:{rnd.randint(10, 59)}:00Z"
        out.append({
            "id": f"t{i:04d}", "track": rnd.choice(["Symposium", "Stupidity", "Live Forever", "Pictures of You", "Ça va", "Intro", "Hello", "Mother", "Unnamed"]) + (f" {i % 7}" if i % 3 else ""),
            "artist": aa if rnd.random() < 0.8 else rnd.choice(artists), "album_artist": aa, "album": rnd.choice(albums),
            "year": year, "genres": rnd.sample(genres, rnd.choice([0, 1, 1, 2, 3])),
            "path": f"/music/{aa}/{year or 'x'}/{i:02d}.mp3", "added": added,
            "rating": rnd.choice([0, 0, 0, 1, 3, 4, 5]), "starred": rnd.random() < 0.1,
            "album_rating": rnd.choice([0, 0, 4]), "album_starred": rnd.random() < 0.1,
            "disc_no": rnd.choice([None, 0, 1, 1, 2]), "track_no": rnd.choice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
        })
    return out


def roundtrip_cases():
    """(name, criteria, exact) - exact: from_rules(to_rules(c)) must equal c, not just reach a fixpoint."""
    return [
        ("legacy pills with search", Criteria(search="live", conditions=[C("albumartist", "is", ["The Cure"]), C("album", "is", ["Disintegration"]), C("genre", "is", ["Rock"])],
                                              sort=[SortKey(field="album")]), True),
        ("multi-value genre, range, rating", Criteria(conditions=[C("genre", "is", ["Rock", "Metal", "Jazz"]), C("year", "between", [1981, 1990]), C("rating", "gt", [3])],
                                                       sort=[SortKey(field="year", dir="desc")]), True),
        ("negated several values", Criteria(conditions=[C("genre", "is", ["Rock", "Pop"], negate=True), C("title", "contains", ["live", "demo"], negate=True)]), True),
        ("negated between and in_last", Criteria(conditions=[C("year", "between", [1980, 1989], negate=True), C("dateadded", "in_last", [30], negate=True), C("dateadded", "in_last", [365])]), True),
        ("missing and present", Criteria(conditions=[C("genre", "missing"), C("album", "missing", negate=True), C("bpm", "missing")]), True),
        ("dates and booleans", Criteria(conditions=[C("dateadded", "before", ["2026-06-01"]), C("dateadded", "after", ["2025-01-01"]), C("dateadded", "between", ["2025-01-01", "2026-06-01"]),
                                                    C("loved", "is", [True]), C("albumloved", "is", [False])]), True),
        ("limit, refresh delay, random", Criteria(search="x", sort=[SortKey(field="random")], limit=Limit(mode="count", value=25), refresh_delay="1d"), False),
        ("percent limit", Criteria(conditions=[C("loved", "is", [True])], limit=Limit(mode="percent", value=10)), True),
        ("preserved fragment and extras", Criteria(conditions=[C("genre", "is", ["Rock"])], preserved=[Preserved(rule={"inPlaylist": {"path": "other.nsp"}})], extras={"foo": 1}), True),
        ("explicit sort, no tie-break, no guard", Criteria(conditions=[C("albumdateadded", "in_last", [30])], sort=[SortKey(field="albumdateadded", dir="desc"), SortKey(field="album"),
                                                          SortKey(field="discnumber"), SortKey(field="tracknumber")], tiebreak=False, exclude_missing=False), True),
        ("tie-break only", Criteria(conditions=[C("genre", "is", ["Rock"])]), True),
        ("sort on a tie-break field", Criteria(conditions=[C("genre", "is", ["Rock"])], sort=[SortKey(field="album", dir="desc")]), True),
        ("custom tag and role", Criteria(conditions=[C("mood", "is", ["chill"]), C("composer", "contains", ["bach"])]), True),
        ("filepath", Criteria(conditions=[C("filepath", "starts_with", ["Hey Spiro!/2024"]), C("filepath", "contains", ["Symposium"])]), True),
        ("playlist references", Criteria(conditions=[C("playlist", "in_playlist", ["a1", "b2"]), C("playlist", "in_playlist", ["c3"], negate=True)]), True),
        ("search only", Criteria(search="symposium"), True),
    ]


def test_roundtrip():
    tracks = sample_tracks()
    for name, c, exact in roundtrip_cases():
        rules = nsp.to_rules(c)
        c2 = nsp.from_rules(rules)
        if exact:
            check(f"roundtrip exact: {name}", c2 == c, f"\n   in : {c.to_wire()}\n   out: {c2.to_wire()}\n   rules: {json.dumps(rules)}")
        check(f"roundtrip fixpoint: {name}", nsp.to_rules(c2) == rules and nsp.from_rules(nsp.to_rules(c2)) == c2)
        r1 = [t["id"] for t in E.evaluate(c, tracks, random_seed="s", music_root="/music", now=NOW).tracks]
        r2 = [t["id"] for t in E.evaluate(c2, tracks, random_seed="s", music_root="/music", now=NOW).tracks]
        check(f"roundtrip evaluates identically: {name}", r1 == r2)
    wire = Criteria(search="a", conditions=[C("genre", "is", ["Rock"])]).to_wire()
    check("wire: JSON round trip", Criteria.from_wire(json.loads(json.dumps(wire))) == Criteria.from_wire(wire))


# ---------------------------------------------------------------------------
# 5. Rules from elsewhere
# ---------------------------------------------------------------------------

def test_foreign_rules():
    c = nsp.from_rules({"any": [{"is": {"genre": "Rock"}}, {"is": {"genre": "Pop"}}], "sort": "-year"})
    check("foreign: top-level any is kept whole", not c.conditions and len(c.preserved) == 1 and c.exclude_missing is False)
    check("foreign: top-level any re-emitted under all", nsp.to_rules(c)["all"] == [{"any": [{"is": {"genre": "Rock"}}, {"is": {"genre": "Pop"}}]}])

    ex2 = {"name": "80s", "public": True, "comment": "c",
           "all": [{"any": [{"is": {"loved": True}}, {"gt": {"rating": 3}}]}, {"inTheRange": {"year": [1981, 1990]}}],
           "sort": "year", "order": "desc", "limit": 25}
    c = nsp.from_rules(ex2)
    check("foreign: docs example 2 conditions", len(c.conditions) == 1 and c.conditions[0].op == "between" and len(c.preserved) == 1)
    check("foreign: global order folded into the key direction", [(k.field, k.dir) for k in c.sort] == [("year", "desc")])
    check("foreign: limit read", c.limit.mode == "count" and c.limit.value == 25)
    out = nsp.to_rules(c)
    check("foreign: record keys are not carried as rules", "name" not in out and "public" not in out and "comment" not in out)
    check("foreign: re-emitted year range kept", {"inTheRange": {"year": [1981, 1990]}} in out["all"])
    check("foreign: re-emitted mixed group kept verbatim", {"any": [{"is": {"loved": True}}, {"gt": {"rating": 3}}]} in out["all"])
    check("foreign: sort re-emitted as per-key direction", out["sort"] == "-year" and "order" not in out)

    ex5 = {"name": "2000s", "all": [{"inTheRange": {"year": [2000, 2009]}}], "sort": "-year,-rating,title", "limit": 200}
    c = nsp.from_rules(ex5)
    check("foreign: docs example 5 sort", [(k.field, k.dir) for k in c.sort] == [("year", "desc"), ("rating", "desc"), ("title", "asc")] and not c.tiebreak)
    check("foreign: docs example 5 identical on re-emit", nsp.to_rules(c) == {"all": [{"inTheRange": {"year": [2000, 2009]}}], "sort": "-year,-rating,title", "limit": 200})

    ex8 = {"all": [{"inTheLast": {"albumdateadded": 30}}], "sort": "-albumdateadded,album,discnumber,tracknumber"}
    c = nsp.from_rules(ex8)
    check("foreign: docs example 8 is not mistaken for a tie-break", not c.tiebreak and len(c.sort) == 4)
    check("foreign: docs example 8 identical on re-emit", nsp.to_rules(c) == ex8)

    c = nsp.from_rules({"all": [{"gt": {"playCount": -1}}], "sort": "playCount, lastPlayed"})
    check("foreign: spaces and mixed case in sort and field", [(k.field, k.dir) for k in c.sort] == [("playcount", "asc"), ("lastplayed", "asc")] and c.conditions[0].field == "playcount")

    c = nsp.from_rules({"all": [{"inTheLast": {"lastPlayed": 30}}], "sort": "random", "limit": 20, "refreshDelay": "1d"})
    check("foreign: docs example 9", c.refresh_delay == "1d" and c.limit.value == 20 and c.sort[0].field == "random" and not c.tiebreak)

    weird = {"all": [{"weird": {"x": 1}}, {"is": {"genre": "Rock"}}]}
    c = nsp.from_rules(weird)
    check("foreign: unknown operator preserved, rest understood", len(c.preserved) == 1 and len(c.conditions) == 1)
    check("foreign: unknown operator re-emitted verbatim", {"weird": {"x": 1}} in nsp.to_rules(c)["all"])

    c = nsp.from_rules({"all": [{"inPlaylist": {"path": "x.nsp"}}, {"notInPlaylist": {"id": "abc"}}]})
    check("foreign: inPlaylist by path preserved, by id understood",
          len(c.preserved) == 1 and c.conditions[0].field == "playlist" and c.conditions[0].negate)

    c = nsp.from_rules({"all": [{"isMissing": {"genre": False}}, {"isPresent": {"genre": True}}, {"isPresent": {"genre": False}}, {"isMissing": {"genre": True}}]})
    check("foreign: isMissing/isPresent mapping", [x.negate for x in c.conditions] == [True, True, False, False])

    c = nsp.from_rules({"all": [{"is": {"genre": "Rock"}}, {"is": {"genre": "Pop"}}]})
    check("foreign: two positive conditions on one field stay separate (both required)", len(c.conditions) == 2)

    c = nsp.from_rules({"all": [{"is": {"genre": "Rock"}}], "sort": "bad name!,year"})
    check("foreign: malformed sort is carried, not lost", c.extras.get("sort") == "bad name!,year" and nsp.to_rules(c)["sort"] == "bad name!,year")

    c = nsp.from_rules({"all": [{"is": {"genre": "Rock"}}], "limit": 10, "limitPercent": 20})
    check("foreign: limit and limitPercent together both survive", nsp.to_rules(c).get("limit") == 10 and nsp.to_rules(c).get("limitPercent") == 20)

    c = nsp.from_rules({"all": [{"is": {"genre": "Rock"}}, {"is": {"missing": False}}]})
    check("foreign: the missing-file guard is recognised and stripped", c.exclude_missing and len(c.conditions) == 1)

    check("foreign: empty rules read as empty criteria", nsp.from_rules({}).is_empty())
    raises("foreign: rules must be an object", lambda: nsp.from_rules([]))


# ---------------------------------------------------------------------------
# 6. Evaluator
# ---------------------------------------------------------------------------

def ids(c, tracks, **kw):
    return [t["id"] for t in E.evaluate(c, tracks, now=NOW, **kw).tracks]


def test_evaluator():
    def T(i, **kw):
        base = {"id": i, "track": "", "artist": "", "album_artist": "", "album": "", "year": None, "genres": [], "path": "", "added": "",
                "rating": 0, "starred": False, "album_rating": 0, "album_starred": False, "disc_no": None, "track_no": 0}
        base.update(kw)
        return base
    ts = [
        T("a", track="Symposium", album_artist="Hey Spiro!", artist="Hey Spiro!", album="Hey Spiro!", year=2024, genres=["Rock", "Pop"], path="/music/Hey Spiro!/2024/01.mp3",
          added="2026-09-30T10:00:00Z", rating=4, starred=True, album_rating=5, album_starred=True, track_no=3, labels=["Warp Records"]),
        T("b", track="Ça va", album_artist="Beyoncé", artist="Beyoncé", album="Lemonade", year=2016, genres=["Pop"], path="/music/Beyoncé/2016/02.mp3",
          added="2026-05-01T10:00:00Z", rating=0, starred=False, labels=["Columbia", "Parkwood"]),
        T("c", track="Intro", album_artist="Dr. Feelgood", artist="Guest", album="Down by the Jetty", year=None, genres=[], path="C:\\Music\\Dr. Feelgood\\1975\\03.mp3",
          added="2025-01-15T10:00:00Z", rating=5),
        T("d", track="live forever", album_artist="Dr. Feelgood", artist="Dr. Feelgood", album="", year=1999, genres=["rock"], path="/music/x/04.mp3", added=""),
    ]
    def q(*conds, **kw):
        return ids(Criteria(conditions=list(conds), tiebreak=False, **kw), ts, music_root="/music")

    check("eval: genre is (case-insensitive, any genre)", q(C("genre", "is", ["ROCK"])) == ["a", "d"])
    check("eval: genre is several values = any", q(C("genre", "is", ["Rock", "Pop"])) == ["a", "b", "d"])
    check("eval: genre is negated several = none", q(C("genre", "is", ["Rock", "Pop"], negate=True)) == ["c"])
    check("eval: genre contains", q(C("genre", "contains", ["roc"])) == ["a", "d"])
    check("eval: genre missing / present", q(C("genre", "missing")) == ["c"] and q(C("genre", "missing", negate=True)) == ["a", "b", "d"])
    check("eval: label is (any of the album's labels, case-insensitive)", q(C("recordlabel", "is", ["parkwood"])) == ["b"] and q(C("recordlabel", "is", ["Warp Records", "Columbia"])) == ["a", "b"])
    check("eval: label contains folds case", q(C("recordlabel", "contains", ["WARP"])) == ["a"])
    check("eval: label missing / present", q(C("recordlabel", "missing")) == ["c", "d"] and q(C("recordlabel", "missing", negate=True)) == ["a", "b"])
    rows = [{"album": "X", "artist": "A", "labels": ["Warp Records"]}, {"album": "Y", "artist": "B", "labels": []}, {"album": "Z", "artist": "C", "labels": ["Columbia", "Parkwood"]}]
    keep = E.build_album_matcher([C("recordlabel", "is", ["Parkwood"])])
    check("eval: the Albums tab filters album rows by label", [r["album"] for r in rows if keep(r)] == ["Z"])
    check("eval: albumartist is (case-insensitive)", q(C("albumartist", "is", ["dr. feelgood"])) == ["c", "d"])
    check("eval: artist is uses the per-track artist", q(C("artist", "is", ["Guest"])) == ["c"])
    check("eval: title contains folds accents and case", q(C("title", "contains", ["CA VA"])) == ["b"])
    check("eval: title starts/ends with", q(C("title", "starts_with", ["live"])) == ["d"] and q(C("title", "ends_with", ["forever"])) == ["d"])
    check("eval: album missing", q(C("album", "missing")) == ["d"])
    check("eval: year gt / lt / between", q(C("year", "gt", [2000])) == ["a", "b"] and q(C("year", "lt", [2000])) == ["d"]
          and q(C("year", "between", [1999, 2016])) == ["b", "d"])
    check("eval: year unknown never matches, even negated", q(C("year", "between", [1999, 2016], negate=True)) == ["a"])
    check("eval: year is", q(C("year", "is", [2016, 1999])) == ["b", "d"])
    check("eval: rating gt 3", q(C("rating", "gt", [3])) == ["a", "c"])
    check("eval: loved / albumloved", q(C("loved", "is", [True])) == ["a"] and q(C("albumloved", "is", [False])) == ["b", "c", "d"])
    check("eval: albumrating is", q(C("albumrating", "is", [5])) == ["a"])
    check("eval: tracknumber is", q(C("tracknumber", "is", [3])) == ["a"])
    check("eval: dateadded in_last (30 days from 2026-10-02)", q(C("dateadded", "in_last", [30])) == ["a"])
    check("eval: dateadded in_last negated keeps only dated tracks", q(C("dateadded", "in_last", [30], negate=True)) == ["b", "c"])
    check("eval: dateadded before / after", q(C("dateadded", "before", ["2026-01-01"])) == ["c"] and q(C("dateadded", "after", ["2026-05-01"])) == ["a"])
    check("eval: dateadded between inclusive", q(C("dateadded", "between", ["2025-01-15", "2026-05-01"])) == ["b", "c"])
    check("eval: filepath is relative to music_root, forward slashes", q(C("filepath", "starts_with", ["Hey Spiro!/2024"])) == ["a"])
    ids_win = ids(Criteria(conditions=[C("filepath", "contains", ["Dr. Feelgood/1975"])], tiebreak=False), ts, music_root="C:\\Music")
    check("eval: Windows-style cache path is normalised", ids_win == ["c"], str(ids_win))
    check("eval: search folds and matches title, album artist, album", ids(Criteria(search="BEYONCE", tiebreak=False), ts) == ["b"] and ids(Criteria(search="jetty", tiebreak=False), ts) == ["c"])

    r = E.evaluate(Criteria(conditions=[C("genre", "is", ["Rock"]), C("bitrate", "gt", [5]), C("mood", "is", ["x"])], tiebreak=False,
                            preserved=[Preserved(rule={"weird": {}})], sort=[SortKey(field="lastplayed")]), ts, now=NOW)
    check("eval: non-local conditions are skipped and reported", r.skipped == [1, 2] and [t["id"] for t in r.tracks] == ["a", "d"])
    check("eval: preserved rules counted", r.skipped_preserved == 1)
    check("eval: non-local sort key reported", r.sort_skipped is True)

    r = E.evaluate(Criteria(search="", conditions=[C("year", "gt", [0])], limit=Limit(mode="count", value=2), sort=[SortKey(field="year")], tiebreak=False), ts, now=NOW, apply_limit=True)
    check("eval: count limit applied only on request", len(r.tracks) == 2 and len(E.evaluate(Criteria(conditions=[C("year", "gt", [0])], limit=Limit(mode="count", value=2)), ts, now=NOW).tracks) == 3)
    r = E.evaluate(Criteria(conditions=[C("year", "gt", [0])], limit=Limit(mode="percent", value=10)), ts, now=NOW, apply_limit=True)
    check("eval: percent limit returns at least one track", len(r.tracks) == 1)

    before = [t["id"] for t in ts]
    E.evaluate(Criteria(search="a", sort=[SortKey(field="year", dir="desc")]), ts, now=NOW)
    check("eval: the snapshot is not reordered", [t["id"] for t in ts] == before)

    r = E.evaluate(Criteria(conditions=[C("genre", "missing", negate=True)], sort=[SortKey(field="albumdateadded")], tiebreak=False), ts, now=NOW)
    check("eval: album-level sort works locally", r.sort_skipped is False)
    r = E.evaluate(Criteria(conditions=[C("year", "gt", [0])], sort=[SortKey(field="rating", dir="desc")], tiebreak=False), ts, now=NOW)
    check("eval: rating sort descending", [t["id"] for t in r.tracks] == ["a", "b", "d"] or [t["id"] for t in r.tracks][0] == "a", str([t["id"] for t in r.tracks]))


# ---------------------------------------------------------------------------
# 7. Parity with the Library's filter, sort, facets and suggestions as they were before 0.44.0
# ---------------------------------------------------------------------------
# FROZEN ORACLE: a verbatim copy of navidrome_reader's filter and sort code from 0.43.0. Do not "improve" it; it is
# the definition of "no visible change". The reader and the evaluator must keep agreeing with it.

import hashlib  # noqa: E402
import unicodedata  # noqa: E402


def _old_fold(text):
    return "".join(c for c in unicodedata.normalize("NFD", text or "") if not unicodedata.combining(c)).lower()


def _old_clean(values):
    return [v for v in (values or []) if v and v.strip()]


def _old_search_hit(track, search):
    s = _old_fold(search)
    return s in _old_fold(track["track"]) or s in _old_fold(track["album_artist"]) or s in _old_fold(track["album"])


def _old_matches_pills(track, search="", artists=None, albums=None, genres=None):
    if search and not _old_search_hit(track, search):
        return False
    aa = track.get("album_artist", "").lower()
    if any(x.lower() != aa for x in _old_clean(artists)):
        return False
    al = track["album"].lower()
    if any(x.lower() != al for x in _old_clean(albums)):
        return False
    if genres:
        have = {g.lower() for g in track["genres"]}
        if any(x.lower() not in have for x in _old_clean(genres)):
            return False
    return True


_OLD_SORT_KEYS = {"track": "track", "track_no": "track_no", "artist": "artist", "album": "album", "year": "year", "added": "added"}


def _old_sort_key_fn(sort):
    key = _OLD_SORT_KEYS.get(sort, "artist")

    def sort_key(track):
        value = track.get(key)
        if key == "year":
            return (value is None, value or 0)
        if key == "track_no":
            n = value or 0
            return (n == 0, n, track.get("disc_no") or 0, (track.get("album") or "").lower(), (track.get("track") or "").lower())
        if key == "album":
            return ((track.get("album") or "").lower(), (track.get("album_artist") or "").lower())
        return (value or "").lower()

    return sort_key


def _old_album_order_key(track):
    n = track.get("track_no") or 0
    return ((track.get("album_artist") or "").lower(), (track.get("album") or "").lower(), track.get("disc_no") or 1, n == 0, n,
            (track.get("track") or "").lower())


def _old_random_sort_key(value, seed):
    return int.from_bytes(hashlib.sha256(f"{seed}\0{value}".encode("utf-8")).digest()[:8], "big")


def _old_sort_tracks(tracks, sort, sort_dir, random_seed=""):
    if sort == "random":
        tracks.sort(key=lambda t: _old_random_sort_key(str(t.get("id", "")), random_seed))
        return
    tracks.sort(key=_old_album_order_key)
    tracks.sort(key=_old_sort_key_fn(sort), reverse=(sort_dir.lower() == "desc"))


def _old_facets(snapshot, search, artists, albums, genres):
    artist_set = {t["album_artist"] for t in snapshot if t["album_artist"] and _old_matches_pills(t, search, None, albums, genres)}
    album_set = {t["album"] for t in snapshot if t["album"] and _old_matches_pills(t, search, artists, None, genres)}
    genre_set = set()
    for t in snapshot:
        if _old_matches_pills(t, search, artists, albums, None):
            genre_set.update(t["genres"])
    return {"artists": sorted(artist_set, key=str.lower), "albums": sorted(album_set, key=str.lower), "genres": sorted(genre_set, key=str.lower)}


def _old_category(snapshot, category, artists, albums, genres):
    pool = [t for t in snapshot if _old_matches_pills(t, "", artists, albums, genres)]
    counts = {"artist": {}, "album": {}, "genre": {}}
    for t in pool:
        if t["album_artist"]:
            counts["artist"][t["album_artist"]] = counts["artist"].get(t["album_artist"], 0) + 1
        if t["album"]:
            counts["album"][t["album"]] = counts["album"].get(t["album"], 0) + 1
        for g in set(t["genres"]):
            counts["genre"][g] = counts["genre"].get(g, 0) + 1
    chosen = {"artist": artists, "album": albums, "genre": genres}[category]
    skip = {c.lower() for c in _old_clean(chosen)}
    rows = sorted(((n, c) for n, c in counts[category].items() if n.lower() not in skip), key=lambda r: (-r[1], r[0].lower()))
    return [(n, c) for n, c in rows]


PARITY_SEARCHES = ["", "bey", "ROCK", "é", "live", "zzz", "led ", " "]
PARITY_PILLS = [
    ([], [], []), (["The Cure"], [], []), (["beyonce"], [], []), ([], ["Lemonade"], []), ([], [], ["Rock"]), ([], [], ["rock", "Pop"]),
    (["Dr. Feelgood"], ["Greatest Hits"], ["Metal"]), (["The Cure", "ABBA"], [], []), ([], [], ["nothing"]), ([""], [" "], [""]),
]
PARITY_SORTS = ["added", "track", "track_no", "artist", "album", "year", "random", "bogus"]


def _seed_reader(R, tracks):
    import time
    saved = (list(R._CACHE), R._LAST_REFRESH)
    R._CACHE[:] = tracks
    R._LAST_REFRESH = time.time()
    R._cached_predicate.cache_clear()
    return saved


def _restore_reader(R, saved):
    R._CACHE[:] = saved[0]
    R._LAST_REFRESH = saved[1]
    R._cached_predicate.cache_clear()


def test_parity():
    try:
        from app import navidrome_reader as R
    except Exception as e:  # mutagen missing, etc.
        SKIPPED.append(f"parity with navidrome_reader (could not import it: {e})")
        return
    tracks = sample_tracks(500, seed=11)
    saved = _seed_reader(R, tracks)
    try:
        cfg = {"music_root": "/music"}
        ids = lambda ts: [t["id"] for t in ts]  # noqa: E731
        eval_bad = reader_bad = page_bad = checked = 0
        for search in PARITY_SEARCHES:
            for artists, albums, genres in PARITY_PILLS:
                # filter: oracle == evaluator == reader's per-track function
                expected_set = [t for t in tracks if _old_matches_pills(t, search, artists, albums, genres)]
                reader_set = [t for t in tracks if R._matches_pills(t, search, artists, albums, genres)]
                if ids(reader_set) != ids(expected_set):
                    reader_bad += 1
                for sort in PARITY_SORTS:
                    for direction in ("asc", "desc"):
                        expected = list(expected_set)
                        _old_sort_tracks(expected, sort, direction, random_seed="seed-1")
                        crit = Criteria.from_legacy(search, artists, albums, genres)
                        crit.sort = sort_from_library(sort, direction)
                        got = E.evaluate(crit, tracks, random_seed="seed-1").tracks
                        via_reader = R.get_tracks(cfg, search, artists, albums, genres, sort=sort, sort_dir=direction,
                                                  random_seed="seed-1", page=2, page_size=40)
                        checked += 1
                        if ids(got) != ids(expected):
                            eval_bad += 1
                            if eval_bad <= 3:
                                print(f"      evaluator mismatch: search={search!r} pills={artists, albums, genres} sort={sort} {direction}")
                        if ids(via_reader["tracks"]) != ids(expected[40:80]) or via_reader["total"] != len(expected):
                            page_bad += 1
                            if page_bad <= 3:
                                print(f"      get_tracks mismatch: search={search!r} pills={artists, albums, genres} sort={sort} {direction}")
        check(f"parity: {checked} filter + sort combinations: evaluator matches the pre-0.44 reader exactly", eval_bad == 0, f"{eval_bad} mismatches")
        check("parity: reader _matches_pills (now delegating) matches the pre-0.44 filter", reader_bad == 0, f"{reader_bad} mismatches")
        check("parity: reader get_tracks (now delegating) matches, page and total included", page_bad == 0, f"{page_bad} mismatches")

        # _sort_tracks wrapper
        bad = 0
        for sort in PARITY_SORTS:
            for direction in ("asc", "desc"):
                a, b = list(tracks), list(tracks)
                _old_sort_tracks(a, sort, direction, "s")
                R._sort_tracks(b, sort, direction, random_seed="s")
                bad += ids(a) != ids(b)
        check("parity: reader _sort_tracks matches the pre-0.44 sort for every key and direction", bad == 0)
        check("parity: _fold is the same function behaviour", all(R._fold(s) == E.fold(s) == _old_fold(s) for s in ["Beyoncé", "ÅNGSTRÖM", "", "Ça va", "plain"]))

        # facets and suggestion categories
        fbad = cbad = 0
        for search in ["", "bey", "ROCK", "live", "zzz"]:
            for artists, albums, genres in PARITY_PILLS:
                if R.get_facets(cfg, search, artists, albums, genres) != _old_facets(tracks, search, artists, albums, genres):
                    fbad += 1
        for artists, albums, genres in PARITY_PILLS:
            for cat in ("artist", "album", "genre"):
                got = [(i["name"], i["count"]) for i in R.get_suggestion_category(cfg, cat, artists, albums, genres)["items"]]
                if got != _old_category(tracks, cat, artists, albums, genres):
                    cbad += 1
        check("parity: facets (each list narrowed by the others only) match the pre-0.44 reader", fbad == 0, f"{fbad} mismatches")
        check("parity: suggestion categories (pool, counts, order, chosen values hidden) match", cbad == 0, f"{cbad} mismatches")

        # typeahead with typed text: every item must come from the old pool and contain the folded text
        sbad = 0
        for artists, albums, genres in PARITY_PILLS:
            for q in ("ro", "bey", "live", "zz"):
                res = R.get_suggestions(cfg, q=q, artists=artists, albums=albums, genres=genres, limit=50)
                for key, cat in (("artists", "artist"), ("albums", "album"), ("genres", "genre")):
                    want = [(n, c) for n, c in _old_category(tracks, cat, artists, albums, genres) if _old_fold(q) in _old_fold(n)]
                    want.sort(key=lambda r: (not _old_fold(r[0]).startswith(_old_fold(q)), -r[1], r[0].lower()))
                    if [(i["name"], i["count"]) for i in res[key]["items"]] != want or res[key]["total"] != len(want):
                        sbad += 1
        check("parity: typeahead with typed text matches the pre-0.44 reader", sbad == 0, f"{sbad} mismatches")
    finally:
        _restore_reader(R, saved)


# ---------------------------------------------------------------------------
# 7b. Field matrix (0.45.0 Tier 2, 0.48.0 Tier 3): every field the condition editor offers, with every operator
# ---------------------------------------------------------------------------

def _sample_values(fd, op):
    if op == "missing":
        return []
    if fd.type == "bool":
        return [True]
    if fd.type == "playlist":
        return ["pl-1"]
    if fd.type in ("text", "tags"):
        return ["a"]
    if fd.type == "date":
        return [30] if op == "in_last" else (["2001-01-01", "2020-12-31"] if op == "between" else ["2010-06-15"])
    if fd.key in ("rating", "albumrating"):
        return [1, 4] if op == "between" else [3]
    return [1980, 1990] if op == "between" else [3]


def test_tier2_matrix():
    tracks = sample_tracks(300, seed=5)
    # App-only fields (Country, Area) are previewed here but have no Navidrome rule: tools/origin_filter_selftest.py covers them.
    editable = [fd for fd in F.FIELDS.values() if fd.enabled and fd.type != "special" and F.ops_for(fd) and not fd.app_only]
    local_n = sum(1 for fd in editable if fd.local)
    check("fields: every enabled, non-special field is offered (16 previewable, the rest evaluated by Navidrome)", local_n == 16 and len(editable) > 60, (local_n, len(editable)))
    check("fields: every catalogue group except Special has at least one offered field",
          {fd.group for fd in editable} == set(F.GROUPS) - {"Special"}, sorted(set(F.GROUPS) - {fd.group for fd in editable}))
    combos = bad = 0
    for fd in editable:
        for op in F.ops_for(fd):
            for negate in (False, True):
                if negate and not F.OPS[op].negatable:
                    continue
                if fd.type == "bool" and negate:
                    continue
                combos += 1
                try:
                    c = Criteria(conditions=[Condition(field=fd.key, op=op, values=_sample_values(fd, op), negate=negate)])
                    rules = nsp.to_rules(c)
                    back = nsp.from_rules(rules)
                    res = E.evaluate(c, tracks, now=NOW, music_root="/music")
                    same = back.conditions == c.conditions and nsp.to_rules(back) == rules
                    # a previewable field is evaluated here; any other is skipped (reported by index, never guessed)
                    local = (res.skipped == []) if fd.local else (res.skipped == [0] and len(res.tracks) == len(tracks))
                    if not (same and local):
                        bad += 1
                        print(f"      field problem: {fd.key} {op} negate={negate} same={same} skipped_ok={local} rules={json.dumps(rules)}")
                except Exception as e:  # noqa: BLE001
                    bad += 1
                    print(f"      tier 2 error: {fd.key} {op} negate={negate}: {e}")
    check(f"fields: {combos} field/operator/negate combinations validate, preview or skip correctly, and survive the rules round trip", bad == 0 and combos > 300, f"{bad} problems, {combos} combos")

    # an excluded condition is the exact complement of the included one (missing/present, contains, between, in_last)
    pairs = [("genre", "contains", ["rock"]), ("year", "between", [1980, 1990]), ("title", "is", ["a"]), ("dateadded", "in_last", [400]),
             ("album", "missing", [])]
    # Part B rule: a track with no value to compare (no year, no added date) matches neither Include nor Exclude.
    known = {"year": lambda t: t.get("year") is not None, "dateadded": lambda t: bool(t.get("added"))}
    comp_bad = 0
    for field, op, vals in pairs:
        inc = {t["id"] for t in E.evaluate(Criteria(conditions=[Condition(field=field, op=op, values=vals)]), tracks, now=NOW).tracks}
        exc = {t["id"] for t in E.evaluate(Criteria(conditions=[Condition(field=field, op=op, values=vals, negate=True)]), tracks, now=NOW).tracks}
        pool = {t["id"] for t in tracks if known.get(field, lambda t: True)(t)}
        if inc & exc or inc | exc != pool:
            comp_bad += 1
            print(f"      not a complement: {field} {op}")
    check("tier 2: Exclude is the exact complement of Include among tracks that have a value", comp_bad == 0, comp_bad)
    d = Criteria(conditions=[Condition(field="dateadded", op="between", values=["2001-01-01", "2020-12-31"], negate=True)])
    check("tier 2: a negated date range is written as before / after and read back as the same condition",
          nsp.to_rules(d)["all"][0] == {"any": [{"before": {"dateadded": "2001-01-01"}}, {"after": {"dateadded": "2020-12-31"}}]}
          and nsp.from_rules(nsp.to_rules(d)).conditions == d.conditions)


# ---------------------------------------------------------------------------
# 7c. Multi-value conditions and the extended Library sort (0.46.0)
# ---------------------------------------------------------------------------

def test_multivalue_and_sort():
    tracks = sample_tracks(400, seed=9)
    ids = lambda ts: [t["id"] for t in ts]  # noqa: E731
    all_ids = {t["id"] for t in tracks}

    # any-of / none-of over three values, on a tag field and on a text field
    for field, op, vals in (("genre", "is", ["Rock", "Pop", "Metal"]), ("genre", "contains", ["ro", "me", "ja"]),
                            ("albumartist", "is", ["The Cure", "ABBA", "Beyonce"]), ("title", "contains", ["live", "love", "night"])):
        singles = [set(ids(E.evaluate(Criteria(conditions=[C(field, op, [v])]), tracks).tracks)) for v in vals]
        inc = set(ids(E.evaluate(Criteria(conditions=[C(field, op, vals)]), tracks).tracks))
        exc = set(ids(E.evaluate(Criteria(conditions=[C(field, op, vals, negate=True)]), tracks).tracks))
        check(f"multi-value: {field} {op} x{len(vals)} matches the union of the single values", inc == set().union(*singles))
        check(f"multi-value: {field} {op} x{len(vals)} excluded is none of the values", inc.isdisjoint(exc) and (inc | exc) == all_ids,
              f"{len(inc)} + {len(exc)} of {len(all_ids)}")
        c = Criteria(conditions=[C(field, op, vals, negate=True)])
        rules = nsp.to_rules(c)
        check(f"multi-value: {field} {op} none-of survives the rules round trip", nsp.from_rules(rules).conditions == c.conditions and nsp.to_rules(nsp.from_rules(rules)) == rules)
        c = Criteria(conditions=[C(field, op, vals)])
        rules = nsp.to_rules(c)
        check(f"multi-value: {field} {op} any-of writes one nested any group and reads back whole",
              rules["all"][0].get("any") is not None and len(rules["all"][0]["any"]) == 3 and nsp.from_rules(rules).conditions == c.conditions)
    many = [f"g{i}" for i in range(40)]
    check("multi-value: no limit on the number of values", len(Criteria(conditions=[C("genre", "is", many)]).conditions[0].values) == 40)

    # Library sort keys
    check("sort map: rating and album_added are served", F.LIBRARY_SORT_MAP["rating"] == "rating" and F.LIBRARY_SORT_MAP["album_added"] == "albumdateadded")
    base = [
        {"id": "u", "track": "u", "album": "X", "album_artist": "A", "artist": "A", "added": "", "rating": 0, "disc_no": 1, "track_no": 1, "genres": [], "year": 2000},
        {"id": "r5", "track": "r5", "album": "X", "album_artist": "A", "artist": "A", "added": "2020-01-01T00:00:00Z", "rating": 5, "disc_no": 1, "track_no": 2, "genres": [], "year": 2000},
        {"id": "r3", "track": "r3", "album": "Y", "album_artist": "A", "artist": "A", "added": "2021-06-01T00:00:00Z", "rating": 3, "disc_no": 1, "track_no": 1, "genres": [], "year": 2001},
        {"id": "r1", "track": "r1", "album": "Z", "album_artist": "B", "artist": "B", "added": "2019-03-01T00:00:00Z", "rating": 1, "disc_no": 1, "track_no": 1, "genres": [], "year": 2002},
    ]
    def order(key, d, search="", tr=base):
        c = Criteria(search=search); c.sort = sort_from_library(key, d)
        return ids(E.evaluate(c, tr).tracks)
    check("sort rating desc: best first, unrated last", order("rating", "desc") == ["r5", "r3", "r1", "u"], order("rating", "desc"))
    check("sort rating asc: unrated first", order("rating", "asc") == ["u", "r1", "r3", "r5"], order("rating", "asc"))
    check("sort rating: ties keep the album order", order("rating", "desc", tr=[dict(base[2], id="t2", track="t2", track_no=2, rating=3)] + base) == ["r5", "r3", "t2", "r1", "u"])
    # album X is as old as its oldest dated track (2020), even when the untagged track "u" leads the album
    check("sort album_added desc: newest album first (Y 2021, X 2020, Z 2019)", order("album_added", "desc") == ["r3", "u", "r5", "r1"], order("album_added", "desc"))
    # the album date comes from the whole library, not from the tracks that pass the filter
    check("sort album_added: a filtered list still uses the whole album's date",
          order("album_added", "desc", search="r") == ["r3", "r5", "r1"] and order("album_added", "asc", search="r") == ["r1", "r5", "r3"])
    only_y = [dict(base[1], id="n1", track="n1", album="N", added="2024-01-01T00:00:00Z"), dict(base[1], id="n2", track="n2", album="N", added="2018-01-01T00:00:00Z", track_no=3),
              dict(base[2])]
    check("sort album_added: an album uses its OLDEST track's date", order("album_added", "desc", search="n", tr=only_y + [dict(base[2], id="z", track="z", album="Y", added="2010-01-01T00:00:00Z")]) == ["n1", "n2"])
    check("sort: unknown Library keys still fall back to artist", order("bogus", "asc") == order("artist", "asc"))


# ---------------------------------------------------------------------------
# 7d. Edit round trip (0.47.0): what editing a playlist made elsewhere must not lose
# ---------------------------------------------------------------------------

def test_edit_roundtrip():
    hand = {"all": [{"is": {"genre": "Rock"}}, {"any": [{"is": {"albumartist": "The Cure"}}, {"contains": {"title": "love"}}]},
                    {"gt": {"year": 1979}}, {"any": [{"lt": {"year": 1970}}, {"gt": {"year": 1990}}]}],
            "sort": "-playcount,title", "limit": 50, "refreshDelay": "1d", "foo": {"bar": 1}}
    c = nsp.from_rules(hand)
    check("edit: a nested group becomes ONE preserved rule, other rules stay conditions",
          len(c.preserved) == 1 and c.preserved[0].rule == hand["all"][1] and [x.field for x in c.conditions] == ["genre", "year", "year"], [x.field for x in c.conditions])
    check("edit: no 'file is not missing' guard is invented for a playlist that had none", c.exclude_missing is False)
    out = nsp.to_rules(c)
    srt = lambda rules: sorted(json.dumps(x, sort_keys=True) for x in rules["all"])  # noqa: E731
    check("edit: unchanged criteria writes the same rules (same set of rules, sort, limit, refresh, unknown keys)",
          srt(out) == srt(hand) and out["sort"] == "-playcount,title" and out["limit"] == 50 and out["refreshDelay"] == "1d" and out["foo"] == {"bar": 1}, out)
    # the browser sends the wire form back: model_dump -> model_validate must not change anything
    again = Criteria.from_wire(json.loads(json.dumps(c.to_wire())))
    check("edit: the criteria survives the browser (JSON) round trip", nsp.to_rules(again) == out)
    # one UI edit: add a condition; everything else untouched
    again.conditions.append(C("genre", "is", ["Metal"]))
    out2 = nsp.to_rules(again)
    check("edit: adding one condition adds exactly one rule", srt(out2) == sorted(srt(hand) + [json.dumps({"is": {"genre": "Metal"}}, sort_keys=True)]), out2["all"])
    # removing the opaque pill drops that rule only
    again.preserved = []
    out3 = nsp.to_rules(again)
    check("edit: removing the opaque rule drops it and nothing else", json.dumps(hand["all"][1], sort_keys=True) not in srt(out3) and len(out3["all"]) == len(out2["all"]) - 1)
    # primary sort replaced, the rest kept (what the Library sort menu does)
    again.sort = [SortKey(field="year", dir="desc")] + again.sort[1:]
    check("edit: replacing the first sort key keeps the second", nsp.to_rules(again)["sort"] == "-year,title", nsp.to_rules(again)["sort"])
    # a UI-made playlist is stable under open + save
    ui_made = Criteria(search="x", conditions=[C("genre", "is", ["Rock", "Pop"]), C("year", "between", [1980, 1990])], sort=[SortKey(field="dateadded", dir="desc")])
    r = nsp.to_rules(ui_made)
    check("edit: a playlist made in the Library is byte-for-byte stable when opened and saved again", nsp.to_rules(Criteria.from_wire(nsp.from_rules(r).to_wire())) == r)
    # top-level any
    check("edit: a top-level any is detected (and an all, or an all+any, is not)",
          nsp.is_top_level_any({"any": [{"is": {"genre": "a"}}]}) and nsp.is_top_level_any({"ANY": [], "sort": "title"})
          and not nsp.is_top_level_any({"all": [{"is": {"genre": "a"}}]}) and not nsp.is_top_level_any({"all": [], "any": []}) and not nsp.is_top_level_any(None))
    ta = nsp.from_rules({"any": [{"is": {"genre": "a"}}, {"is": {"genre": "b"}}]})
    check("edit: a top-level any comes back as one preserved rule and writes back unchanged",
          len(ta.preserved) == 1 and not ta.conditions and nsp.to_rules(ta)["all"] == [{"any": [{"is": {"genre": "a"}}, {"is": {"genre": "b"}}]}]
          and not nsp.is_top_level_any(nsp.to_rules(ta)))
    payload = F.catalogue_payload()
    check("edit: the catalogue carries a label for every field, offered or not (sort and pill labels)",
          payload["labels"].get("playcount") == "Play count" and set(payload["labels"]) == set(F.FIELDS), payload["labels"].get("playcount"))


# ---------------------------------------------------------------------------
# 7e. Tier 3 (0.48.0): rules only Navidrome can evaluate, custom tags, in_playlist, server-only sorts
# ---------------------------------------------------------------------------

def test_tier3():
    try:
        from app import navidrome_reader as R
    except Exception as e:
        SKIPPED.append(f"tier 3 reader checks (could not import the reader: {e})")
        R = None
    tracks = sample_tracks(400, seed=13)
    ids = lambda ts: [t["id"] for t in ts]  # noqa: E731
    all_ids = ids(tracks)

    # custom tags: any well-formed name is a text field Navidrome evaluates
    cc = Criteria(conditions=[C("mood", "is", ["calm", "tense"])])
    r = nsp.to_rules(cc)
    check("tier 3: a custom tag writes ordinary rules and reads back whole",
          r["all"][0] == {"any": [{"is": {"mood": "calm"}}, {"is": {"mood": "tense"}}]} and nsp.from_rules(r).conditions == cc.conditions)
    check("tier 3: a custom tag offers the text operators", set(F.ops_for(F.get_field("mood"))) == {"is", "contains", "starts_with", "ends_with", "missing"})
    for bad in ("Bad Name", "a-b", "", "x y", "mööd"):
        try:
            Condition(field=bad, op="is", values=["a"])
            check(f"tier 3: custom tag name {bad!r} is refused", False)
        except Exception:  # noqa: BLE001
            check(f"tier 3: custom tag name {bad!r} is refused", True)
    check("tier 3: a custom tag name is lowercased", Condition(field="MooD", op="is", values=["a"]).field == "mood")

    # play count is in the cache (play_count), so it filters the Library like any local number field; a track whose
    # cache entry has no count yet (cache built before the field existed) never matches, negated or not
    pc = [{**t, "play_count": n} for t, n in zip(tracks, [0, 3, 9, 12] + [0] * len(tracks))]
    pc[-1] = {k: v for k, v in pc[-1].items() if k != "play_count"}
    for op, vals, want in (("gt", [3], {9, 12}), ("lt", [3], {0}), ("is", [3], {3}), ("between", [3, 9], {3, 9})):
        res = E.evaluate(Criteria(conditions=[C("playcount", op, vals)]), pc)
        got = {t["play_count"] for t in res.tracks}
        check(f"play count: {op} {vals} filters the Library list and is not skipped", got <= want and (not want or got) and res.skipped == [], (got, res.skipped))
    res = E.evaluate(Criteria(conditions=[C("playcount", "is", [3], negate=True)]), pc)
    check("play count: negated, a track without a count never matches", all("play_count" in t for t in res.tracks))

    # Group by album: whatever the sort, an album is one block in disc/track order; the sort (or seed) orders the blocks
    def tk(i, album, n, disc=1, **kw):
        return {"id": f"g{i}", "track": f"t{i}", "album": album, "album_artist": "A", "artist": "A", "track_no": n, "disc_no": disc,
                "rating": 0, "play_count": 0, "added": "2026-01-01T00:00:00Z", **kw}
    gt = [tk(1, "X", 2, rating=5, play_count=1), tk(2, "Y", 1, rating=1, play_count=9), tk(3, "X", 1, rating=2, play_count=0),
          tk(4, "Z", 1, rating=3, play_count=4), tk(5, "Y", 2, rating=4, play_count=2), tk(6, "X", 1, disc=2, rating=1), tk(7, "", 0)]
    def grouped(sort, seed="s", **kw):
        out = list(gt)
        E.sort_tracks(out, sort, True, random_seed=seed, group_albums=True, **kw)
        return out
    def blocks(out):
        seen = []
        for t in out:
            if not seen or seen[-1] != t["album"] or t["album"] == "":
                seen.append(t["album"])
        return seen
    for label, sort in (("rating desc", [SortKey(field="rating", dir="desc")]), ("playcount desc", [SortKey(field="playcount", dir="desc")]),
                        ("title asc", [SortKey(field="title", dir="asc")]), ("random", [SortKey(field="random", dir="asc")])):
        out = grouped(sort)
        b = blocks(out)
        check(f"group albums: {label}: each album is one block", len([a for a in b if a]) == len({a for a in b if a}), b)
        for album in ("X", "Y", "Z"):
            ids_ = [t["id"] for t in out if t["album"] == album]
            want = [t["id"] for t in sorted([t for t in gt if t["album"] == album], key=lambda t: (t["disc_no"], t["track_no"]))]
            check(f"group albums: {label}: album {album} in disc/track order", ids_ == want, ids_)
    check("group albums: rating desc orders blocks by each album's best track", [a for a in blocks(grouped([SortKey(field="rating", dir="desc")])) if a] == ["X", "Y", "Z"])
    check("group albums: play count desc orders blocks by each album's most played track", [a for a in blocks(grouped([SortKey(field="playcount", dir="desc")])) if a] == ["Y", "Z", "X"])
    check("group albums: random is stable for a seed and reshuffles albums for another", [t["id"] for t in grouped([SortKey(field="random", dir="asc")], seed="a")] == [t["id"] for t in grouped([SortKey(field="random", dir="asc")], seed="a")]
          and any([t["id"] for t in grouped([SortKey(field="random", dir="asc")], seed=s)] != [t["id"] for t in grouped([SortKey(field="random", dir="asc")], seed="a")] for s in "bcdefgh"))
    plain = list(gt); E.sort_tracks(plain, [SortKey(field="playcount", dir="desc")], True)
    check("sort: play count descending orders tracks by their count", [t["play_count"] for t in plain] == sorted([t["play_count"] for t in gt], reverse=True))

    # not previewable: ignored by the Library list, reported by index, negated or not
    res = E.evaluate(Criteria(conditions=[C("bitrate", "gt", [5])]), tracks)
    check("tier 3: a bitrate rule leaves the Library list unchanged and is reported", sorted(ids(res.tracks)) == sorted(all_ids) and res.skipped == [0])
    res = E.evaluate(Criteria(conditions=[C("bitrate", "gt", [5], negate=False), C("genre", "is", ["Rock"]), C("mood", "is", ["x"], negate=True)]), tracks)
    only_rock = E.evaluate(Criteria(conditions=[C("genre", "is", ["Rock"])]), tracks)
    check("tier 3: mixed rules: only the previewable one filters, the other two are reported by index",
          ids(res.tracks) == ids(only_rock.tracks) and res.skipped == [0, 2], res.skipped)
    res = E.evaluate(Criteria(conditions=[C("playlist", "in_playlist", ["pl1"], negate=True), C("lastplayed", "in_last", [30])]), tracks)
    check("tier 3: in-playlist and last-played rules are reported, nothing is guessed", res.skipped == [0, 1] and len(res.tracks) == len(tracks))
    res = E.evaluate(Criteria(conditions=[C("bitrate", "gt", [5])], preserved=[Preserved(rule={"any": [{"is": {"x": 1}}]})]), tracks)
    check("tier 3: kept rules are counted apart from conditions", res.skipped == [0] and res.skipped_preserved == 1)

    # decimal fields: strict comparisons, fractional values
    for op, vals in (("gt", [3.5]), ("lt", [4.25]), ("between", [3.5, 4.5]), ("is", [4.0])):
        c = Criteria(conditions=[C("averagerating", op, vals)])
        check(f"tier 3: decimal field averagerating {op} {vals} validates and round trips", nsp.from_rules(nsp.to_rules(c)).conditions == c.conditions)
    check("tier 3: a decimal field keeps its fraction", Criteria(conditions=[C("averagerating", "gt", [3.5])]).conditions[0].values == [3.5])
    try:
        Condition(field="year", op="gt", values=[1999.5])
        check("tier 3: a whole-number field refuses a fraction", False)
    except Exception:  # noqa: BLE001
        check("tier 3: a whole-number field refuses a fraction", True)

    # in_playlist: any-of / none-of by id, written and read back
    for neg in (False, True):
        c = Criteria(conditions=[C("playlist", "in_playlist", ["a", "b", "c"], negate=neg)])
        rr = nsp.to_rules(c)
        check(f"tier 3: in_playlist x3 negate={neg} round trips as one condition", nsp.from_rules(rr).conditions == c.conditions and nsp.to_rules(nsp.from_rules(rr)) == rr)

    # sorting by server-only keys
    srt = Criteria(conditions=[C("genre", "is", ["Rock"])], sort=[SortKey(field="playcount", dir="desc"), SortKey(field="lastplayed", dir="asc")])
    out = nsp.to_rules(srt)
    check("tier 3: server-only sort keys are written with their directions, then the album-order tie-break",
          out["sort"].startswith("-playcount,lastplayed,albumartist,album"), out["sort"])
    back = nsp.from_rules(out)
    check("tier 3: and read back as the same two keys", [(k.field, k.dir) for k in back.sort] == [("playcount", "desc"), ("lastplayed", "asc")] and back.tiebreak)
    res = E.evaluate(srt, tracks)
    check("tier 3: the Library flags a sort it cannot apply and keeps the other order stable", res.sort_skipped is True and ids(res.tracks) == ids(only_rock.tracks))
    sortable = [f for f in F.FIELDS.values() if f.enabled and f.sortable and f.type != "special"]
    check("tier 3: dozens of fields are offered to sort by (including server-only ones)", len(sortable) > 50 and any(not f.sort_local for f in sortable), len(sortable))
    check("tier 3: unsortable fields (tags, flags, playlist, path) are not offered",
          all(F.FIELDS[k].sortable is False for k in ("genre", "loved", "albumloved", "playlist", "filepath")))

    # facets and suggestions ignore rules the cache cannot answer
    if R is not None:
        saved = _seed_reader(R, tracks)
        try:
            cfg = {"music_root": "/music"}
            base = R.query_facets(cfg, Criteria(conditions=[C("genre", "is", ["Rock"])]))
            with_t3 = R.query_facets(cfg, Criteria(conditions=[C("genre", "is", ["Rock"]), C("bitrate", "gt", [5]), C("mood", "is", ["x"], negate=True)]))
            check("tier 3: facets do not narrow by rules the cache cannot evaluate", base == with_t3)
            a = R.query_suggestions(cfg, Criteria(conditions=[C("bitrate", "gt", [5])]), q="ro", limit=10)
            b = R.query_suggestions(cfg, Criteria(), q="ro", limit=10)
            check("tier 3: suggestions do not narrow by rules the cache cannot evaluate", a == b)
            page = R.query_tracks(cfg, Criteria(conditions=[C("bitrate", "gt", [5]), C("lastplayed", "in_last", [3])]))
            check("tier 3: the list reports how many rules apply on save", page["total"] == len(tracks) and page["skipped"] == [0, 1])
        finally:
            _restore_reader(R, saved)


# ---------------------------------------------------------------------------
# 8. Criteria query functions (0.44.0) and the HTTP endpoints
# ---------------------------------------------------------------------------

def test_queries():
    try:
        from app import navidrome_reader as R
    except Exception as e:
        SKIPPED.append(f"criteria queries (could not import the reader: {e})")
        return
    tracks = sample_tracks(400, seed=21)
    saved = _seed_reader(R, tracks)
    cfg = {"music_root": "/music"}
    ids = lambda ts: [t["id"] for t in ts]  # noqa: E731
    try:
        crit = Criteria(conditions=[C("genre", "is", ["Rock", "Pop"]), C("year", "between", [1980, 2010]), C("bitrate", "gt", [3])],
                        sort=[SortKey(field="year", dir="desc")])
        page = R.query_tracks(cfg, crit, page=1, page_size=25)
        full = E.evaluate(crit, tracks).tracks
        check("query_tracks: page, total and order come from the evaluator", ids(page["tracks"]) == ids(full[:25]) and page["total"] == len(full))
        check("query_tracks: reports the condition the cache cannot evaluate", page["skipped"] == [2] and page["sort_skipped"] is False)
        r = R.query_tracks(cfg, Criteria(search="x", sort=[SortKey(field="lastplayed")]))
        check("query_tracks: reports a sort key the cache cannot apply", r["sort_skipped"] is True)

        rid = R.query_track_ids(cfg, crit)
        check("query_track_ids: every id, same order as the list", rid["ids"] == ids(full) and rid["total"] == len(full))
        rnd = Criteria(conditions=[C("genre", "is", ["Rock"])], sort=[SortKey(field="random")])
        check("query_track_ids: random order follows the seed, like the list",
              R.query_track_ids(cfg, rnd, random_seed="a")["ids"] == ids(E.evaluate(rnd, tracks, random_seed="a").tracks)
              and R.query_track_ids(cfg, rnd, random_seed="a")["ids"] != R.query_track_ids(cfg, rnd, random_seed="b")["ids"])

        # facets: narrowed by every condition except those on the list's own field, whatever the field
        fc = Criteria(search="", conditions=[C("genre", "is", ["Rock"]), C("year", "gt", [2000]), C("albumartist", "is", ["The Cure"])])
        f = R.query_facets(cfg, fc)
        exp_genres = sorted({g for t in tracks if (t.get("year") or 0) > 2000 and t["album_artist"].lower() == "the cure" for g in t["genres"]}, key=str.lower)
        exp_artists = sorted({t["album_artist"] for t in tracks if t["album_artist"] and (t.get("year") or 0) > 2000 and any(g.lower() == "rock" for g in t["genres"])}, key=str.lower)
        check("query_facets: genre list ignores genre conditions but honours year and artist", f["genres"] == exp_genres)
        check("query_facets: artist list ignores artist conditions but honours genre and year", f["artists"] == exp_artists)

        # suggestions ignore the criteria's own search text (the typed text is `q`)
        br = R.query_suggestions(cfg, Criteria(), q="", limit=20, browse=True)
        check("query_suggestions browse: no pills and no text still lists the most common values, count-sorted, no random pick",
              br["random_pick"] is None and len(br["genres"]["items"]) == min(20, br["genres"]["total"]) and br["genres"]["total"] > 3
              and [i["count"] for i in br["genres"]["items"]] == sorted((i["count"] for i in br["genres"]["items"]), reverse=True))
        a = R.query_suggestions(cfg, Criteria(search="zzz", conditions=[C("genre", "is", ["Rock"])]), q="ro", limit=10)
        b = R.query_suggestions(cfg, Criteria(search="", conditions=[C("genre", "is", ["Rock"])]), q="ro", limit=10)
        check("query_suggestions: criteria search text does not narrow the popup", a == b)
        check("query_suggestions: a picked value is not offered again", all(i["name"].lower() != "rock" for i in b["genres"]["items"]))
        cat = R.query_suggestion_category(cfg, Criteria(conditions=[C("year", "gt", [2000])]), "genre")
        exp = {}
        for t in tracks:
            if (t.get("year") or 0) > 2000:
                for g in set(t["genres"]):
                    exp[g] = exp.get(g, 0) + 1
        check("query_suggestion_category: pool honours conditions on any field", {i["name"]: i["count"] for i in cat["items"]} == exp)

        # search text keeps its spaces; stored tags with stray spaces still match the pill built from them
        ts = [dict(tracks[0], id="s1", track="Led Zep", album_artist="x", album=" Live ", genres=["Rock"]),
              dict(tracks[1], id="s2", track="Ledisi", album_artist="y", album="Other", genres=["Rock"])]
        check("search: \"led \" (with the space) narrows to \"Led Zep\" only", ids(E.evaluate(Criteria(search="led "), ts).tracks) == ["s1"])
        check("search: whitespace-only text filters live (as before) but is no rule when saving",
              Criteria(search="   ").is_empty() and not Criteria(search=" ", conditions=[C("genre", "is", ["Rock"])]).is_empty()
              and len(nsp.to_rules(Criteria(search=" ", conditions=[C("genre", "is", ["Rock"])]))["all"]) == 2)
        check("search: to_rules trims what it saves",
              nsp.to_rules(Criteria(search=" led "))["all"][0]["any"][0] == nsp.to_rules(Criteria(search="led"))["all"][0]["any"][0])
        check("is: a tag with stray spaces matches the pill picked from it", ids(E.evaluate(Criteria(conditions=[C("album", "is", [" Live "])]), ts).tracks) == ["s1"])

        m = E.build_matcher(Criteria(search="led", conditions=[C("genre", "is", ["Pop"]), C("bitrate", "gt", [1])]), skip_fields=("genre",), use_search=False)
        check("build_matcher: skip_fields and use_search leave those parts out; non-local conditions are listed",
              [m.test(t) for t in ts] == [True, True] and m.skipped == [1])
    finally:
        _restore_reader(R, saved)


def test_endpoints():
    try:
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from app import navidrome_reader as R
        from app.routes import criteria as RC
    except Exception as e:
        SKIPPED.append(f"HTTP endpoints (fastapi test client unavailable: {e})")
        return
    import warnings
    warnings.simplefilter("ignore")
    tracks = sample_tracks(300, seed=33)
    saved = _seed_reader(R, tracks)
    ids = lambda ts: [t["id"] for t in ts]  # noqa: E731
    try:
        app = FastAPI()
        app.include_router(RC.router)
        c = TestClient(app)
        body = {"criteria": {"search": "", "conditions": [{"field": "genre", "op": "is", "values": ["Rock"]}]},
                "library_sort": {"key": "added", "dir": "desc"}, "page": 2, "page_size": 20}
        r = c.post("/api/criteria/tracks", json=body)
        want = [t for t in tracks if _old_matches_pills(t, "", [], [], ["Rock"])]
        _old_sort_tracks(want, "added", "desc")
        j = r.json()
        check("POST /tracks: Library sort key is resolved by the server; page 2 matches the old order",
              r.status_code == 200 and ids(j["tracks"]) == ids(want[20:40]) and j["total"] == len(want))
        r = c.post("/api/criteria/tracks", json={"criteria": {"conditions": [{"field": "genre", "op": "bogus", "values": ["Rock"]}]}})
        check("POST /tracks: an invalid condition is a 422", r.status_code == 422)
        r = c.post("/api/criteria/tracks", json={"criteria": {}, "page_size": 9999})
        check("POST /tracks: page size above 500 is refused", r.status_code == 422)
        r = c.post("/api/criteria/tracks", json={"criteria": {"search": "led "}, "library_sort": {"key": "added", "dir": "asc"}})
        check("POST /tracks: an empty filter is valid and the search text is not trimmed",
              c.post("/api/criteria/tracks", json={"criteria": {}}).json()["total"] == len(tracks) and r.status_code == 200)
        r = c.post("/api/criteria/track-ids", json={"criteria": {"search": "bey"}, "library_sort": {"key": "track", "dir": "asc"}})
        want = [t for t in tracks if _old_matches_pills(t, "bey")]
        _old_sort_tracks(want, "track", "asc")
        check("POST /track-ids: all ids in the table's order", r.status_code == 200 and r.json()["ids"] == ids(want))
        r = c.post("/api/criteria/facets", json={"criteria": {"conditions": [{"field": "genre", "op": "is", "values": ["Rock"]}]}})
        check("POST /facets: matches the old facets", r.json() == _old_facets(tracks, "", [], [], ["Rock"]))
        r = c.post("/api/criteria/suggest", json={"criteria": {}, "q": "ro", "limit": 5})
        check("POST /suggest: sections present", r.status_code == 200 and set(r.json()) == {"artists", "albums", "genres", "countries", "areas", "random_pick"})
        r = c.post("/api/criteria/suggest/category", json={"criteria": {}, "category": "bogus"})
        check("POST /suggest/category: unknown category is a 422", r.status_code == 422)
        saved_refresh = R._LAST_REFRESH
        R._LAST_REFRESH = None
        r = c.post("/api/criteria/tracks", json={"criteria": {}})
        R._LAST_REFRESH = saved_refresh
        check("POST /tracks: an unpopulated cache is a 400 with the reader's message", r.status_code == 400 and "not been loaded yet" in r.json()["detail"].lower())
    finally:
        _restore_reader(R, saved)


def main():
    for fn in (test_catalogue, test_validation, test_to_rules, test_roundtrip, test_foreign_rules, test_evaluator, test_parity,
               test_tier2_matrix, test_multivalue_and_sort, test_edit_roundtrip, test_tier3, test_queries, test_endpoints):
        fn()
    print()
    for s in SKIPPED:
        print(f"SKIPPED  {s}")
    print(f"{PASSED[0]} checks passed, {len(FAILS)} failed" + (f", {len(SKIPPED)} skipped" if SKIPPED else ""))
    sys.exit(1 if FAILS else 0)


if __name__ == "__main__":
    main()
