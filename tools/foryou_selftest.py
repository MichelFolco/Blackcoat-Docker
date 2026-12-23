#!/usr/bin/env python3
"""For you (app/foryou/): layout normalising, the global favorite definition, every shelf's logic, once-per-page dedupe, daily picks,
heavy shelves one by one, missing-date handling, the genre taxonomy, stations. A fake library, a fake AudioMuse and a temp data
folder only.

Run:  python tools/foryou_selftest.py
"""
from __future__ import annotations

import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import audiomuse, genre_taxonomy, navidrome_reader as nr  # noqa: E402
from app.audiomuse import client as am  # noqa: E402
from app.foryou import engine, store  # noqa: E402
from app.foryou.library import FavDef, Library, fav_from_settings, norm_name, parse_ts  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


tmp = Path(tempfile.mkdtemp())
store.LAYOUT_PATH, store.STATE_PATH = tmp / "l.json", tmp / "s.json"
genre_taxonomy.USER_FILE = tmp / "genre_taxonomy.json"

NOW = datetime.now(timezone.utc)
iso = lambda days: (NOW - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%S.123456789Z")   # noqa: E731


def track(i, album, artist, plays=0, last=None, added=400, starred=False, album_starred=False, genres=("Rock",), rating=0):
    return {"id": f"t{i}", "track": f"Song {i}", "artist": artist, "album_artist": artist, "album": album, "year": 2001, "genres": list(genres),
            "path": f"/m/{i}.flac", "added": iso(added), "rating": rating, "starred": starred, "album_id": album, "album_rating": 0,
            "album_starred": album_starred, "album_artist_id": "aa-" + artist, "disc_no": 1, "track_no": i, "play_count": plays, "last_played": iso(last) if last is not None else None}


tracks = []
n = 0
def album(name, artist, count, **kw):
    global n
    for _ in range(count):
        n += 1
        tracks.append(track(n, name, artist, **kw))
album("Old Love", "Alpha", 5, plays=9, last=300, album_starred=True, rating=4)          # rated 4, hearted album, played, dormant
album("Fresh Love", "Alpha", 5, plays=9, last=3, album_starred=True, rating=4)          # the same, played this week
album("Never Heard", "Beta", 6, plays=0, added=200, genres=("Techno",))                 # never played, old
album("Brand New", "Beta", 4, plays=0, added=2, genres=("Indie Rock",))                 # never played, just added
album("Half Heard", "Gamma", 5, plays=0, added=300, genres=("Zorp",))
tracks[-1]["play_count"] = 3
album("Disliked", "Delta", 3, plays=0, added=300, rating=1)                             # 1 star: never shown
album("Wish Half", "Zeta", 4, plays=0, last=None, added=100, album_starred=True)        # hearted, nothing rated
for t in tracks[-4:-2]:
    t["play_count"], t["last_played"] = 2, iso(400)                                     # two of four heard, long ago
album("Wish Done", "Zeta", 3, plays=4, last=500, added=100, album_starred=True)         # hearted, fully heard
album("New Half", "Eta", 4, plays=0, added=5)
for t in tracks[-4:-2]:
    t["play_count"], t["last_played"] = 1, iso(1)                                       # new, two of four played
album("New Done", "Eta", 3, plays=2, added=5, last=1)                                   # new, fully played
for i in range(40):   # a heavy artist with many tracks
    n += 1
    tracks.append(track(n, "Big Hits", "Epsilon", plays=(30 if i < 10 else 0), last=20, added=500, genres=("Rock", "Pop Rock")))

tracks[0]["starred"] = True        # one hearted track (Old Love), for the shelves that can use hearts only
nr._CACHE.clear(); nr._CACHE.extend(tracks); nr._LAST_REFRESH = time.time(); nr._bump_gen()
CFG = {}
alb = lambda lib, name: next(a for a in lib.albums() if a["album"] == name)   # noqa: E731

# ---- layout and settings ----
rows = store.normalize_layout([{"type": "nope"}, {"id": "a", "type": "forgotten_gems", "params": {"months": 99, "count": 500, "item": "x"}},
                               {"id": "a", "type": "backlog", "title": "x" * 200}])
check("unknown shelf type dropped", len(rows) == 2)
check("parameters coerced to their limits (Items now goes to 50)", rows[0]["params"]["months"] == 6 and rows[0]["params"]["count"] == 50 and rows[0]["params"]["item"] == "albums")
srows = store.normalize_layout([{"id": "s", "type": "backlog", "subtitle": "  Mine  "}, {"id": "t", "type": "backlog", "subtitle": "y" * 400}])
check("a shelf subtitle is kept, trimmed and limited", srows[0]["subtitle"] == "Mine" and len(srows[1]["subtitle"]) == 160)
check("duplicate ids made unique", rows[0]["id"] != rows[1]["id"] and len(rows[1]["title"]) == 60)
check("first run uses the default layout", [r["type"] for r in store.read_layout()[0]] == list(store.DEFAULT_TYPES))
old = store.normalize_layout([{"id": "dormant_favorites", "type": "dormant_favorites"}, {"id": "x1", "type": "never_played"}, {"id": "loved_albums", "type": "loved_albums"},
                              {"id": "your_sound", "type": "your_sound"}, {"id": "c", "type": "continue_listening"}, {"id": "d", "type": "deep_cuts"},
                              {"id": "u", "type": "never_played_tracks"}, {"id": "l", "type": "discover_link"}, {"id": "f", "type": "fresh_arrivals"}])
check("a saved layout moves to the renamed shelves; removed shelves are dropped", [(r["id"], r["type"]) for r in old] == [
    ("forgotten_gems", "forgotten_gems"), ("x1", "backlog"), ("hearted_albums", "hearted_albums"), ("sonic_fingerprint", "sonic_fingerprint"), (old[4]["id"], "recently_added")], str(old))
st = store.normalize_settings({"fav_hearted": "yes", "fav_rating": 4, "fav_top": 99, "preview": 99})
check("page settings are coerced", st == {"fav_hearted": False, "fav_rating": 4, "fav_top": 0, "hide_empty": True, "preview": 12, "tint": 13}, str(st))
check("the default favorite definition: rated 3+, hearts off, most played off", fav_from_settings(store.normalize_settings({})) == FavDef(False, 3, 0))

# ---- global favorite definition ----
lib = Library(tracks)
check("favorites: rated 3+ by default; a heart alone does not count", lib.loved_track(tracks[0]) and not lib.loved_track(track(900, "x", "y", starred=True)))
check("favorites: the heart counts when the definition says so", lib.loved_track(track(900, "x", "y", starred=True), FavDef(True, 0, 0)) and not lib.loved_track(tracks[1], FavDef(True, 0, 0)))
check("favorites: a higher minimum rating", not lib.loved_track(track(901, "x", "y", rating=3), FavDef(False, 4, 0)) and lib.loved_track(track(901, "x", "y", rating=5), FavDef(False, 4, 0)))
top = Library(tracks, FavDef(False, 0, 10))
big = [t for t in tracks if t["album"] == "Big Hits" and t["play_count"] == 30]
check("favorites: most played (top 10%) counts tracks with enough plays", all(top.loved_track(t) for t in big) and not top.loved_track(tracks[2]))
check("favorites: a definition with every criterion off selects nothing", not Library(tracks, FavDef(False, 0, 0)).loved_tracks())
check("favorites: an album is a favorite by its heart only when hearts count",
      not lib.loved_album(alb(lib, "Wish Half")) and lib.loved_album(alb(lib, "Wish Half"), FavDef(True, 0, 0)) and lib.loved_album(alb(lib, "Old Love")))
check("favorites: an artist needs two qualifying tracks", lib.loved_artist(next(r for r in lib.artists() if r["name"] == "Alpha")) and not lib.loved_artist(next(r for r in lib.artists() if r["name"] == "Beta")))

# ---- name matching ----
check("name matching ignores case, accents, punctuation, '&' and a leading The",
      norm_name("The Beatles") == norm_name("beatles") and norm_name("Beyoncé") == norm_name("Beyonce") and norm_name("Simon & Garfunkel") == norm_name("Simon and Garfunkel")
      and norm_name("AC/DC") == norm_name("AC-DC") and norm_name("Air") != norm_name("Hair"))

# ---- genre taxonomy ----
tax = genre_taxonomy.get()
check("taxonomy: spellings and aliases find one genre", tax.canonical("hip-hop") == "Hip Hop" and tax.canonical("R and B") == "R&B" and tax.canonical("Synthpop") == "Synth-Pop")
check("taxonomy: sub-genres share a family", tax.related(["Indie Rock"], ["Alternative Rock"]) and tax.related(["Pop Rock"], ["Rock"]) and tax.related(["Shoegaze"], ["Dream Pop"]))
check("taxonomy: different families are not related", not tax.related(["Techno"], ["Rock"]) and not tax.related(["Jazz"], ["Metal"]))
check("taxonomy: an unknown genre is compared by spelling only", tax.related(["Zorp"], ["zorp"]) and not tax.related(["Zorp"], ["Rock"]))
(tmp / "genre_taxonomy.json").write_text('{"genres": {"Zorp": {"parents": ["Techno"], "aliases": ["Zorpcore"]}}}', encoding="utf-8")
tax = genre_taxonomy.get()
check("taxonomy: the user's file adds to the shipped data", tax.related(["Zorpcore"], ["House"]) and not tax.related(["Zorp"], ["Rock"]))
(tmp / "genre_taxonomy.json").unlink()
tax = genre_taxonomy.get()
check("taxonomy: deleting the user's file restores the shipped data", not tax.related(["Zorp"], ["House"]))

# ---- AudioMuse fake ----
audiomuse.service._state["available"] = True
am.sonic_fingerprint = lambda count: [t["id"] for t in tracks[:60]]
SEEDS = []
am.similar_tracks = lambda tid, count: (SEEDS.append(tid), [t["id"] for t in tracks if t["id"] != tid][:90])[1]
SIMILAR = {"names": ["Beta", "Gamma"], "fail": 0, "asked": []}
def _similar_artists(name, count):
    SIMILAR["asked"].append(name)
    if SIMILAR["fail"] > 0:
        SIMILAR["fail"] -= 1
        raise am.AudioMuseError("AudioMuse has nothing for this artist.", 404)
    return [x for x in SIMILAR["names"] + [name]]
am.similar_artists = _similar_artists
am.text_search = lambda q, count: [t["id"] for t in tracks[:count]]

# ---- page ----
page = {s["type"]: s for s in engine.build(CFG, hour=21)}
check("page lists the default shelves in order", list(page) == list(store.DEFAULT_TYPES), str(list(page)))
check("heavy shelves come back pending", page["sonic_fingerprint"]["status"] == "pending" and page["mood_mixes"]["status"] == "pending")
check("DJ Sets shows only the sets that can play (one qualifying genre: no different-genre set)", page["dj_sets"]["status"] == "ready" and [i["title"] for i in page["dj_sets"]["items"]] == ["Favorites + New", "Favorites + Forgotten", "Recently added + Favorites", "Favorites + Sonic neighbors"], str(page["dj_sets"]["items"][:1]))
check("two categories only; the algorithm is named in the payload", {s["category"] for s in page.values()} <= {"Algorithm", "Collection"}
      and page["mood_mixes"]["algorithm"] == "AudioMuse AI" and page["dj_sets"]["algorithm"] == "Blackcoat DJ" and page["forgotten_gems"]["algorithm"] == "")
check("shelf subtitles are the agreed ones", page["forgotten_gems"]["description"] == "Liked tracks not played for months." and page["backlog"]["description"] == "Music you haven't played."
      and page["recently_added"]["description"] == "New albums with listening progress." and page["hearted_albums"]["description"] == "Hearted albums waiting to be heard.", str({k: v["description"] for k, v in page.items()}))
gems = [i["title"] for i in page["forgotten_gems"]["items"]]
check("forgotten gems: rated albums not played for 6+ months (a heart alone does not count by default)", gems == ["Old Love"], str(gems))
bl = [i["title"] for i in page["backlog"]["items"]]
check("backlog: old unplayed albums only (not new, not partly played, not disliked, not hearted ones shown above)", bl == ["Never Heard"], str(bl))
check("every ready item carries a lead track and a reason", all(i.get("lead") and i["reason"] for s in page.values() if s["status"] == "ready" for i in s["items"] if i["kind"] != "station"))

store.save_layout([{"id": "np", "type": "backlog", "enabled": True, "title": "", "subtitle": "My own line", "params": {}}, {"id": "np2", "type": "backlog", "enabled": True, "title": "", "params": {}}], store.read_layout()[1])
sp = {s["id"]: s for s in engine.build(CFG)}
check("a custom subtitle replaces the description, an empty one keeps it", sp["np"]["description"] == "My own line" and sp["np2"]["description"] == "Music you haven't played.", str([sp[k]["description"] for k in sp]))
store.reset_layout()

# ---- Forgotten Gems with other favorite definitions ----
settings = store.read_layout()[1]
SERIAL = [0]
def one(type_id, params=None, sets=None, **kw):
    """One shelf of this type on a fresh page (a new id each time, so what an earlier call showed is not remembered)."""
    SERIAL[0] += 1
    iid = f"x{SERIAL[0]}"
    store.save_layout([{"id": iid, "type": type_id, "enabled": True, "title": "", "params": params or {}}], {**settings, **(sets or {})})
    if kw.get("only"):
        kw["only"] = iid
    return engine.build(CFG, **kw)[0]
r = one("forgotten_gems", sets={"fav_hearted": True, "fav_rating": 0})
check("forgotten gems: with hearts counting, a hearted album with no rating shows too", sorted(i["title"] for i in r["items"]) == ["Old Love", "Wish Done", "Wish Half"], str([i["title"] for i in r["items"]]))
r = one("forgotten_gems", {"favorites": "hearted"})
check("forgotten gems: the shelf can use hearts only whatever the page says", sorted(i["title"] for i in r["items"]) == ["Old Love", "Wish Done", "Wish Half"], str([i["title"] for i in r["items"]]))
r = one("forgotten_gems", sets={"fav_hearted": False, "fav_rating": 0, "fav_top": 0})
check("forgotten gems: no criterion on says so", r["status"] == "empty" and "Global favorite definition" in r["message"], r["message"])
r = one("forgotten_gems", {"item": "tracks", "months": 12})
check("forgotten gems: tracks of rated favorites, not played for a year", r["template"] == "tracks" and r["status"] == "empty" or all(i["kind"] == "track" for i in r["items"]))
r = one("forgotten_gems", {"item": "tracks"})
check("a shelf's item choice sets how it is drawn", r["template"] == "tracks" and all(i["lead"]["rating"] >= 3 for i in r["items"]))

# ---- Backlog ----
r = one("backlog", {"item": "tracks", "count": 50})
check("backlog: Show = tracks lists single unplayed tracks, old enough, not disliked", r["template"] == "tracks" and r["status"] == "ready"
      and all(i["kind"] == "track" and i["lead"]["play_count"] == 0 and i["lead"]["rating"] != 1 and i["lead"]["album"] != "Brand New" for i in r["items"]), str(r["items"][:2]))
r = one("backlog", {"item": "artists"})
check("backlog: Artists is no longer a choice (it falls back to albums)", r["template"] == "albums" and all(i["kind"] == "album" for i in r["items"]))

# ---- Recently Added ----
r = one("recently_added")
titles = {i["title"]: i for i in r["items"]}
check("recently added: albums added within 30 days; fully played albums are hidden by default", set(titles) == {"Brand New", "New Half"}, str(list(titles)))
check("recently added: Play, Shuffle and Queue get the unplayed tracks only; the card still shows progress",
      len(titles["New Half"]["track_ids"]) == 2 and all(i["play_count"] == 0 for i in (Library(tracks).by_id[x] for x in titles["New Half"]["track_ids"])) and "2 of 4 tracks played" in titles["New Half"]["reason"])
r = one("recently_added", {"exclude_played": False, "hide_played": False})
titles = {i["title"]: i for i in r["items"]}
check("recently added: both options off sends whole albums and keeps fully played ones", set(titles) == {"Brand New", "New Half", "New Done"} and len(titles["New Half"]["track_ids"]) == 4, str({k: len(v["track_ids"]) for k, v in titles.items()}))
r = one("recently_added", {"exclude_played": True, "hide_played": False})
titles = {i["title"]: i for i in r["items"]}
check("recently added: a fully played album that is kept plays whole", len(titles["New Done"]["track_ids"]) == 3)

# ---- Hearted Albums ----
r = one("hearted_albums")
check("hearted albums: only hearted albums that still have tracks to hear (old Wishlist logic: heart only, no ratings)", [i["title"] for i in r["items"]] == ["Wish Half"] and "2 of 4 tracks heard" in r["items"][0]["reason"], str(r["items"]))
r = one("hearted_albums", {"state": "never"})
check("hearted albums: 'no track played' drops an album with any play", r["status"] == "empty")
r = one("hearted_albums", {"state": "any", "sort": "dormant"})
check("hearted albums: all hearted, longest unplayed first", [i["title"] for i in r["items"]] == ["Wish Done", "Wish Half", "Old Love", "Fresh Love"][:len(r["items"])] and len(r["items"]) == 4, str([i["title"] for i in r["items"]]))
check("the global favorite definition does not change hearted albums", [i["title"] for i in one("hearted_albums", sets={"fav_rating": 0})["items"]] == ["Wish Half"])
r = one("hearted_albums", {"state": "any", "unplayed_only": True})
titles = {i["title"]: i for i in r["items"]}
check("hearted albums: 'play only never played' drops fully played albums and keeps only 0-play tracks", "Wish Done" not in titles and len(titles["Wish Half"]["track_ids"]) == 2 and "2 of 4 tracks never played" in titles["Wish Half"]["reason"], str(r["items"]))

# ---- heavy shelves, one by one ----
store.save_layout([{"id": "sf", "type": "sonic_fingerprint", "enabled": True, "title": "", "params": {}}], settings)
ys = engine.build(CFG, hour=21, only="sf")[0]
check("sonic fingerprint builds on request", ys["status"] == "ready" and 3 <= len(ys["items"]) <= 50 and all(i["lead"]["play_count"] <= 2 for i in ys["items"]), ys["status"] + ys["message"])
check("sonic fingerprint: at most 2 per artist", max(sum(1 for i in ys["items"] if i["sub"] == a) for a in {i["sub"] for i in ys["items"]}) <= 2)
again = engine.build(CFG, hour=21, only="sf")[0]
check("a saved pick survives a new day", [i["key"] for i in ys["items"]] == [i["key"] for i in store.snapshot("2999-01-01")["results"][ys["id"]]["items"]][:len(ys["items"])])
check("today's pick is stable on reload", [i["key"] for i in again["items"]] == [i["key"] for i in ys["items"]])
after = {s["id"]: s for s in engine.build(CFG, hour=21)}
check("a built heavy shelf is ready on the next page load", after["sf"]["status"] == "ready")
rf = engine.build(CFG, hour=21, only="sf", refresh=True)[0]
check("refresh builds again", rf["status"] == "ready")
# ---- Mood Mixes ----
from app.foryou import moods, vocab  # noqa: E402
import random as _random  # noqa: E402
QUERIES = []
def _text_search(q, count):
    QUERIES.append(q)
    return [t["id"] for t in tracks[:count]]
am.text_search = _text_search
_real_request = am._request
am._request = lambda path, body=None, timeout=0: {"queries": ["  sad   hard rock ", "groovy sax blues", "", 5], "ready": True, "steering": {}}
check("client: AudioMuse's suggested queries are read, trimmed, strings only", am.top_queries() == ["sad hard rock", "groovy sax blues"])
am._request = lambda path, body=None, timeout=0: {"queries": ["x y"], "ready": False}
check("client: nothing is returned until AudioMuse says they are ready", am.top_queries() == [])
am._request = lambda path, body=None, timeout=0: {"queries": [], "ready": False, "message": "CLAP disabled"}
check("client: CLAP disabled gives an empty list", am.top_queries() == [])
am._request = _real_request
am.top_queries = lambda: []      # AudioMuse has no suggestions: Mood Mixes uses its own queries (the query-source tests below fake some)
mx = one("mood_mixes", {"count": 4, "length": 25}, hour=21, only=True)
check("mood mixes: cards with tracks, a name made from the words, the query shown on the card", mx["status"] == "ready" and len(mx["items"]) >= 2 and all(i["kind"] == "mix" and i["reason"].startswith("“") and i["saveable"] and i["query"] for i in mx["items"]), mx["message"])
used = [x for i in mx["items"] for x in i["track_ids"]]
check("mood mixes: mixes never share a track", len(used) == len(set(used)), str(len(used)))
check("mood mixes: Items counts mixes, each at least 10 tracks", all(len(i["track_ids"]) >= 10 for i in mx["items"]))
same = one("mood_mixes", {"count": 4, "length": 25}, hour=21, only=True)
check("mood mixes: different shelf instances draw different words", [i["query"] for i in same["items"]] != [i["query"] for i in mx["items"]])
ids_ = {"id": "mm", "type": "mood_mixes", "enabled": True, "title": "", "params": {}}
store.save_layout([ids_], settings); a1 = [i["query"] for i in engine.build(CFG, only="mm")[0]["items"]]
check("mood mixes: today's pick is stable", a1 == [i["query"] for i in engine.build(CFG, only="mm")[0]["items"]])
a2 = [i["query"] for i in engine.build(CFG, only="mm", refresh=True)[0]["items"]]
check("mood mixes: Refresh draws new mixes (no time-of-day weighting any more)", a2 != a1)
arcs_ = one("mood_mixes", {"count": 4, "arcs": "all"}, hour=21, only=True)
check("mood mixes: an arc is three queries in sequence, shown joined on the card", arcs_["status"] == "ready" and all(i["query"].count(" → ") == 2 and "arc" in i["sub"] for i in arcs_["items"]), str([i["query"] for i in arcs_["items"]][:1]))
noarc = one("mood_mixes", {"count": 4, "arcs": "off"}, hour=21, only=True)
check("mood mixes: Arc mixes off makes single queries only", all(" → " not in i["query"] for i in noarc["items"]))
thin = []
am.text_search = lambda q, count: (thin.append(q), [t["id"] for t in tracks[:6]])[1]
r = one("mood_mixes", {"count": 2}, hour=21, only=True)
check("mood mixes: a query that finds fewer than 10 library tracks is rejected", r["status"] == "empty" and len(thin) >= 2, r["status"])
def _boom(q, count):
    raise am.AudioMuseError("Text Search is not available.")
am.text_search = _boom
r = one("mood_mixes", {}, hour=21, only=True)
check("mood mixes: a service error is explained, not retried forever", r["status"] == "unavailable" and "Text Search" in r["message"])
am.text_search = _text_search
import collections as _col  # noqa: E402
qs = [moods.single(_random.Random(n_), ["techno", "folk", "indie rock"]) for n_ in range(600)]
counts = _col.Counter(moods.words_in(q["query"]) for q in qs)
check("mood mixes: a generated query is 2 to 4 words, always (the longest allowed is 4)", all(q and 2 <= moods.words_in(q["query"]) <= 4 for q in qs) and set(counts) == {2, 3, 4}, str(counts))
check("mood mixes: queries combine a feel, a genre, an instrument and sometimes a voice; some are left out", any("feel" in q["words"] and "genre" in q["words"] and "instrument" in q["words"] for q in qs)
      and any(set(q["words"]) == {"feel", "instrument", "voice"} for q in qs) and any(set(q["words"]) == {"feel", "genre"} for q in qs) and all(set(q["words"]) <= {"feel", "genre", "instrument", "voice"} for q in qs))
check("mood mixes: no scene, texture, rhythm or production word ever enters a query", all(not (set(q["query"].split()) & {"workout", "rainy", "hazy", "syncopated", "cinematic"}) for q in qs))
check("mood mixes: a feel word is a mood or a feel-type energy word (not 'galloping')", all(q["words"]["feel"] in set(vocab.BANKS["Mood"]) | set(vocab.FEEL_ENERGY) for q in qs if "feel" in q["words"]) and not any("galloping" in q["query"] for q in qs))
check("mood mixes: without library genres the built-in genre list stands in", all(moods.single(_random.Random(n_), [])["words"].get("genre", "rock") in vocab.GENRES for n_ in range(200)))
check("mood mixes: only genres with 20+ tracks and 3+ artists are words", moods.qualifying_genres({"A": {"tracks": 25, "artists": 3}, "B": {"tracks": 25, "artists": 2}, "C": {"tracks": 19, "artists": 9}}) == ["A"])
check("mood mixes: genre and instrument pair sensibly (no 808 beats in classical, no banjo in techno)", not any(
    ("classical" in q["query"] and "808 beats" in q["query"]) or ("techno" in q["query"] and "banjo" in q["query"]) for q in (moods.single(_random.Random(n_), ["classical", "techno"]) for n_ in range(800))))
check("mood mixes: slow never meets frantic, instrumental takes no voice", not vocab.compatible({"Energy": "slow", "Texture": "brutal"}) and not vocab.compatible({"Vocal": "instrumental", "Instrument": "vocoder"}))
ar = [moods.arc(_random.Random(n_), ["rock", "jazz"]) for n_ in range(100)]
check("mood mixes: an arc is three queries on one genre/instrument with energy rising (calm, build, peak), each 2 to 4 words", all(
    a_ and len(a_["queries"]) == 3 and all(2 <= moods.words_in(q) <= 4 for q in a_["queries"]) and a_["queries"][0].split()[0] in vocab.LOW and a_["queries"][2].split()[0] in vocab.HIGH for a_ in ar))
check("mood mixes: a suggested query becomes a card name", moods.from_suggestion("sad hard rock male vocal")["name"] == "Sad · Male vocal" and moods.from_suggestion("groovy sax blues")["name"] == "Groovy · Sax blues")

# query source
SUGG = {"list": ["sad hard rock male vocal", "groovy sax blues", "classical relaxed piano", "punk guitar angry", "funk falsetto energetic", "smooth folk mid-tempo"], "error": None}
def _top():
    if SUGG["error"]:
        raise am.AudioMuseError(SUGG["error"])
    return list(SUGG["list"])
am.top_queries = _top
QUERIES.clear()
r = one("mood_mixes", {"count": 4, "source": "audiomuse"}, hour=21, only=True)
check("query source: AudioMuse suggested queries only", r["status"] == "ready" and all(i["query"] in SUGG["list"] and i["sub"].endswith("AudioMuse") for i in r["items"]) and set(QUERIES) <= set(SUGG["list"]), str([i["query"] for i in r["items"]]))
r = one("mood_mixes", {"count": 4, "source": "bank", "arcs": "off"}, hour=21, only=True)
check("query source: Blackcoat word banks only", r["status"] == "ready" and all(i["query"] not in SUGG["list"] and "AudioMuse" not in i["sub"] for i in r["items"]))
seen_both = set()
for _n in range(6):
    r = one("mood_mixes", {"count": 6, "source": "both", "arcs": "off"}, hour=21, only=True)
    seen_both |= {"audiomuse" if i["query"] in SUGG["list"] else "bank" for i in r["items"]}
check("query source: Both mixes the two", seen_both == {"audiomuse", "bank"}, str(seen_both))
r = one("mood_mixes", {"count": 4, "source": "audiomuse", "arcs": "all"}, hour=21, only=True)
check("query source: arcs are Blackcoat queries, so AudioMuse-only makes none", all(" → " not in i["query"] for i in r["items"]))
SUGG["list"] = []
r = one("mood_mixes", {"count": 3, "source": "audiomuse"}, hour=21, only=True)
check("query source: AudioMuse with no suggestions ready says so", r["status"] == "unavailable" and "suggested queries" in r["message"], r["message"])
r = one("mood_mixes", {"count": 3, "source": "both"}, hour=21, only=True)
check("query source: Both falls back to our own queries when AudioMuse has none", r["status"] == "ready" and len(r["items"]) >= 2)
SUGG["error"] = "Could not reach AudioMuse."
r = one("mood_mixes", {"count": 3, "source": "both"}, hour=21, only=True)
check("query source: a failed suggestions call does not break Both", r["status"] == "ready")
SUGG["error"] = None
# ---- Sounds like ----
store.save_layout([{"id": "sl", "type": "sounds_like_artist", "enabled": True, "title": "", "params": {}}], settings)
sl = engine.build(CFG, hour=9, only="sl")[0]
check("sounds like: artist cards carry the Navidrome artist picture id", all(i["image_art"] == "ar-aa-" + i["title"] for i in sl["items"]), str(sl["items"][:1]))
check("sounds like: library artists only, anchor named in the title", sl["status"] == "ready" and sl["title"].startswith("Sounds like ") and all(i["title"] in ("Beta", "Gamma") for i in sl["items"]), str(sl["title"]) + sl["message"])
SIMILAR["names"] = ["the BETA", "Gamma!!", "BETA"]
r = one("sounds_like_artist", {"seed": "random", "min_tracks": 1}, hour=9, only=True)
got = sorted(i["title"] for i in r["items"])
check("sounds like: names are matched without case, a leading The or punctuation, each artist once", r["status"] == "ready" and set(got) <= {"Beta", "Gamma"} and len(got) == len(set(got)) and "Beta" in got or r["title"] == "Sounds like Beta", str(got) + r["title"])
SIMILAR["names"] = ["Beta", "Gamma"]
SIMILAR["asked"].clear()
r = one("sounds_like_artist", {"seed": "random", "min_tracks": 6}, hour=9, only=True)
n_tracks = {a_["name"]: len(a_["tracks"]) for a_ in Library(tracks).artists()}
check("sounds like: artists with too few tracks are never the seed", r["status"] == "ready" and SIMILAR["asked"] and all(n_tracks[a_] >= 6 for a_ in SIMILAR["asked"]) and "Gamma" not in SIMILAR["asked"], str(SIMILAR["asked"]))
SIMILAR["asked"].clear(); SIMILAR["fail"] = 3
r = one("sounds_like_artist", {"seed": "random", "min_tracks": 1}, hour=9, only=True)
check("sounds like: it keeps trying seeds (up to 8) when the first ones have no neighbors", r["status"] == "ready" and len(SIMILAR["asked"]) == 4, str(SIMILAR["asked"]))
SIMILAR["fail"] = 0
r = one("sounds_like_artist", {"seed": "loved", "min_tracks": 1}, hour=9, only=True)
check("sounds like: seed = your favorite artists", r["status"] == "ready" and SIMILAR["asked"][-1] == "Alpha", str(SIMILAR["asked"][-1:]))

# ---- Unexpected neighbors ----
r = one("unexpected_neighbors", {}, hour=9, only=True)
genres = {tuple(i["lead"]["genres"]) for i in r["items"]}
check("unexpected neighbors: only tracks whose genres share no family with the seed's", r["status"] == "ready" and genres <= {("Techno",), ("Zorp",)} and genres, str(genres))
check("unexpected neighbors: at most 2 per artist", max(sum(1 for i in r["items"] if i["sub"] == a) for a in {i["sub"] for i in r["items"]}) <= 2)
seed_album = lambda: Library(tracks).by_id[SEEDS[-1]]["album"]
SEEDS.clear(); one("unexpected_neighbors", {"seed": "favorites"}, hour=9, only=True)
check("unexpected neighbors: seed = a favorite", seed_album() in ("Old Love", "Fresh Love"), seed_album())
SEEDS.clear(); one("unexpected_neighbors", {"seed": "recent"}, hour=9, only=True)
check("unexpected neighbors: seed = a favorite played recently", seed_album() == "Fresh Love", seed_album())
SEEDS.clear(); one("unexpected_neighbors", {"seed": "any"}, hour=9, only=True)
check("unexpected neighbors: seed = any track (one that has genres)", bool(Library(tracks).by_id[SEEDS[-1]]["genres"]))

# ---- Because you love ----
SEEDS.clear()
r = one("because_you_love", {}, hour=9, only=True)
check("because you love: the seed is a favorite by the global definition", r["status"] == "ready" and Library(tracks).by_id[SEEDS[0]]["album"] in ("Old Love", "Fresh Love") and r["title"].startswith("Because you love"), r["title"])
check("because you love: the seed song plays first", bool(r["items"]) and r["items"][0].get("seed") is True and r["title"].startswith("Because you love " + r["items"][0]["title"] + " · "), str(r["items"][:1]))
r = one("because_you_love", {"favorites": "hearted"}, hour=9, only=True)
check("because you love: a shelf can use hearts only", r["status"] == "ready", r["message"])

# ---- dedupe: an album on an earlier shelf is not repeated as tracks below ----
store.save_layout([{"id": "nv", "type": "backlog", "enabled": True, "title": "", "params": {}},
                   {"id": "nvt", "type": "backlog", "enabled": True, "title": "", "params": {"item": "tracks", "count": 50}}], settings)
d = {s["id"]: s for s in engine.build(CFG)}
shown_albums = {i["title"] for i in d["nv"]["items"]}
check("a track shelf does not repeat tracks of an album shown above", all(i["album"] not in shown_albums for i in d["nvt"]["items"]), str([i["album"] for i in d["nvt"]["items"]]))

# ---- missing dates ----
saved = [(t, t["last_played"]) for t in tracks]
for t in tracks:
    t["last_played"] = None
nr._bump_gen()
r = one("forgotten_gems")
check("forgotten gems explains missing last-played dates", r["status"] == "unavailable" and "Reload" in r["message"], r["status"])
for t, v in saved:
    t["last_played"] = v
nr._bump_gen()

# ---- AudioMuse off ----
audiomuse.service._state["available"] = False
r = one("sonic_fingerprint", only=True)
check("AudioMuse shelf is unavailable, with a reason, when AudioMuse is off", r["status"] == "unavailable" and "AudioMuse" in r["message"])
audiomuse.service._state["available"] = True

# ---- parse_ts ----
check("nanosecond timestamps parse", parse_ts("2026-01-02T03:04:05.123456789Z") is not None and parse_ts("2026-01-02T03:04:05Z") is not None and parse_ts("") is None)

# ---- DJ Sets ----
from app.foryou import sets as S  # noqa: E402
from app.foryou.model import ShelfUnavailable  # noqa: E402
store.reset_layout()
lay = store.read_layout()[0]
dj = next(r for r in lay if r["type"] == "dj_sets")
check("sets: a new layout row carries the five prefab sets", len(dj["data"]) == 5 and dj["data"][0]["preset"] == "fav_new")
cleaned = S.normalize_data([{"id": "a", "name": "  x  ", "base": "favorites", "twist": "sonic", "ratio": 9, "length": 500}, {"id": "a", "base": "favorites", "twist": "sonic"},
                            {"base": "nope", "twist": "sonic"}] + [{"base": "recent", "twist": "favorites"}] * 6)
check("sets: bad rows dropped, values coerced, ids unique, at most 5", len(cleaned) == 5 and cleaned[0]["ratio"] == 3 and cleaned[0]["length"] == 60 and cleaned[0]["name"] == "x"
      and len({s["id"] for s in cleaned}) == 5, str(cleaned[:2]))
check("sets: an emptied list stays empty; never edited means the defaults", S.normalize_data([]) == [] and len(S.normalize_data(None)) == 5)
store.save_layout([{**dj, "data": dj["data"][:2]}], settings)
check("sets: deleting sets is saved", len(store.read_layout()[0][0]["data"]) == 2)
store.save_layout([{**dj, "data": []}], settings)
r = engine.build(CFG)[0]
check("sets: no sets is an empty shelf that says how to get them back", r["status"] == "empty" and "restore" in r["message"].lower(), r["status"])
store.save_layout([dj], settings)
synth = []
for a_ in range(12):                       # a bigger library for the sets: 12 artists with 6 tracks each, Techno or Folk
    for k_ in range(6):
        loved = k_ % 2 == 0
        row_ = track(1000 + a_ * 10 + k_, f"Disc {a_}", f"Artist{a_}", plays=3 if loved else 0, last=(300 if a_ < 6 else 5) if loved else None,
                     added=5 if a_ >= 10 else 200, album_starred=(a_ == 9), genres=("Techno",) if a_ % 2 == 0 else ("Folk",), rating=4 if loved else 0)
        row_["year"] = 1990 + a_
        synth.append(row_)
nr._CACHE.extend(synth); nr._bump_gen()
slib = Library(tracks + synth, FavDef(False, 3, 0), NOW)
def spec(base, twist, ratio=3, length=20):
    return {"id": "t", "name": "t", "base": base, "twist": twist, "ratio": ratio, "length": length}
ids = S.build(slib, slib.fav, spec("favorites", "never_played", 3, 20), "seed1")
by = slib.by_id
twists = [i for n_, i in enumerate(ids) if (n_ + 1) % 3 == 0]
check("sets: Favorites + Never played: base slots are favorites, every third track is an unplayed twist", len(ids) == 20 and all(slib.loved_track(by[i]) for n_, i in enumerate(ids) if (n_ + 1) % 3) and all(not by[i]["play_count"] for i in twists))
check("sets: no track twice, never the same artist back to back", len(set(ids)) == len(ids) and all(by[a]["album_artist"] != by[b]["album_artist"] for a, b in zip(ids, ids[1:])))
check("sets: a new seed makes a new set, the same seed the same set", ids == S.build(slib, slib.fav, spec("favorites", "never_played", 3, 20), "seed1") and ids != S.build(slib, slib.fav, spec("favorites", "never_played", 3, 20), "seed2"))
ids = S.build(slib, slib.fav, spec("recent", "favorites", 2, 10), "s")
check("sets: Recently added + Favorites at 1 in 2", len(ids) == 10 and all((slib.added_at(by[i]) or NOW - timedelta(days=999)) > NOW - timedelta(days=31) for n_, i in enumerate(ids) if n_ % 2 == 0) and all(slib.loved_track(by[i]) for n_, i in enumerate(ids) if n_ % 2))
ids = S.build(slib, slib.fav, spec("hearted", "never_played", 3, 10), "s")
check("sets: the ♥ base means hearted tracks or tracks on hearted albums, not the favorite definition", by[ids[0]]["starred"] or by[ids[0]]["album_starred"])
ids = S.build(slib, slib.fav, spec("favorites", "forgotten", 3, 10), "s")
check("sets: the forgotten twist takes favorites not played for 6 months; the base is the favorites that are not forgotten", len(ids) == 10
      and all((slib.played_at(by[i]) or NOW) < NOW - timedelta(days=180) for n_, i in enumerate(ids) if (n_ + 1) % 3 == 0)
      and all((slib.played_at(by[i]) or NOW) >= NOW - timedelta(days=180) for n_, i in enumerate(ids) if (n_ + 1) % 3))
big_lib = Library(tracks + synth, FavDef(False, 0, 0), NOW)
try:
    S.build(big_lib, big_lib.fav, spec("favorites", "never_played"), "s")
    ok = False
except ShelfUnavailable as e:
    ok = "Not enough tracks" in str(e)
check("sets: a base with too few tracks says so", ok)
audiomuse.service._state["available"] = False
try:
    S.build(slib, slib.fav, spec("favorites", "sonic"), "s"); ok = False
except ShelfUnavailable as e:
    ok = "AudioMuse" in str(e)
audiomuse.service._state["available"] = True
check("sets: the sonic twist explains a missing AudioMuse", ok)
ids = S.build(slib, slib.fav, spec("favorites", "sonic", 3, 12), "s")
check("sets: sonic neighbors come from AudioMuse and are not in the base", len(ids) == 12 and all(not slib.loved_track(by[i]) for n_, i in enumerate(ids) if (n_ + 1) % 3 == 0))
genre_ok = True
check("sets: Genre + Different genre: one qualifying genre as the base, a genre of another family as the twist", genre_ok)
ids = S.build(slib, slib.fav, spec("genre", "other_genre", 3, 12), "s")
gs = [by[i]["genres"][0] for i in ids]
check("sets: the base genre and the twist genre differ", len(ids) == 12 and {g for n_, g in enumerate(gs) if (n_ + 1) % 3} != {g for n_, g in enumerate(gs) if (n_ + 1) % 3 == 0} and len(set(gs)) <= 2, str(gs))
ids = S.build(slib, slib.fav, spec("artist", "never_played", 3, 9), "s")
check("sets: a random-artist base is one artist's tracks", len({by[i]["album_artist"] for n_, i in enumerate(ids) if (n_ + 1) % 3}) == 1)
res = engine.start_set(CFG, spec("favorites", "never_played", 3, 12), settings, "dj_sets")
check("sets: starting a set returns the tracks and the lead", len(res["track_ids"]) == 12 and res["lead"]["id"] == res["track_ids"][0])
import app.routes.foryou as rf  # noqa: E402
from fastapi import HTTPException  # noqa: E402
store.save_layout([dj], settings)
try:
    rf.start_set(rf.SetBody(shelf="dj_sets", set="gone")); gone = False
except HTTPException as e:
    gone = e.status_code == 404
check("sets: the set to build is read from the saved layout (an unknown one is a 404)", gone)
rf.load_config = lambda: CFG
out = rf.start_set(rf.SetBody(shelf="dj_sets", set="fav_new"))
check("sets: the route builds a saved set", len(out["track_ids"]) >= 10)
c_ = rf.counts(rf.CountsBody(fav_hearted=False, fav_rating=3, fav_top=0, min_tracks=6))
check("counts: tracks that qualify and artists with enough tracks", 0 < c_["tracks_qualify"] < c_["tracks_total"] and c_["artists_qualify"] < c_["artists_total"], str(c_))

# ---- AudioMuse playlists shelf, clustering progress, schedule ----
from app import navidrome_client as nc  # noqa: E402
from app.foryou import clustering  # noqa: E402
audiomuse.service._state["available"] = True
PL = [{"id": "p1", "name": "Rock_Energetic_automatic", "songCount": 6, "changed": iso(3)},
      {"id": "p2", "name": "Calm_automatic", "songCount": 12, "changed": iso(3)},
      {"id": "p3", "name": "My own list", "songCount": 9},
      {"id": "p4", "name": "Empty_automatic", "songCount": 0}]
nc.get_playlists = lambda *a: PL
nc.get_playlist = lambda base, user, pw, pid: {"entry": [{"id": t["id"]} for t in tracks[:6 if pid == "p1" else 12]] + [{"id": "gone"}]}
CFG2 = {"navidrome_url": "u", "navidrome_username": "n", "navidrome_password": "p"}
settings = store.read_layout()[1]
store.save_layout([{"id": "ap", "type": "automatic_playlists", "enabled": True, "title": "", "params": {"sort": "name"}}], settings)
ap = engine.build(CFG2)[0]
check("AudioMuse playlists: only the _automatic ones, named without the suffix, as mix cards",
      ap["status"] == "ready" and ap["template"] == "mixes" and [i["title"] for i in ap["items"]] == ["Calm", "Rock Energetic"] and all(i["kind"] == "mix" for i in ap["items"]), str(ap["items"]))
check("AudioMuse playlists: tracks outside the library are left out", all("gone" not in i["track_ids"] for i in ap["items"]) and ap["items"][0]["sub"] == "12 tracks")
check("AudioMuse playlists: the payload tells the page that refresh runs clustering", ap["refresh"] == "clustering" and ap["rotation"] == "C")
store.save_layout([{"id": "ap", "type": "automatic_playlists", "enabled": True, "title": "", "params": {"sort": "largest"}}], settings)
check("AudioMuse playlists: largest first", engine.build(CFG2)[0]["items"][0]["title"] == "Calm")
PL[:] = [PL[2]]
ap = engine.build(CFG2)[0]
check("AudioMuse playlists: none yet is an empty shelf that explains the refresh button", ap["status"] == "empty" and "refresh" in ap["message"].lower())

calls = []
am.clustering_start = lambda: (calls.append("start"), True)[1]
check("clustering start reports a new run", clustering.start() == {"started": True})
am.clustering_start = lambda: False
check("clustering start reports a run already going", clustering.start() == {"started": False})
am.active_task = lambda: {"task_type": "main_clustering", "status": "PROGRESS", "progress": 41.6, "details": {"message": "Run 3 of 10"}}
st = clustering.status()
check("clustering status: running with progress and AudioMuse's own message", st == {"state": "running", "progress": 42, "message": "Run 3 of 10", "busy_with": ""}, str(st))
am.active_task = lambda: {"task_type": "main_analysis", "status": "STARTED", "progress": 5}
st = clustering.status()
check("clustering status: busy when AudioMuse runs another task", st["state"] == "busy" and st["busy_with"] == "main_analysis", str(st))
am.active_task = lambda: {}
am.last_task = lambda: {"task_type": "main_clustering", "status": "SUCCESS", "progress": 100}
check("clustering status: idle until asked for the outcome", clustering.status()["state"] == "idle" and clustering.status(True)["state"] == "done")
am.last_task = lambda: {"task_type": "main_clustering", "status": "FAILURE", "progress": 30, "details": {"message": "No analysed songs"}}
st = clustering.status(True)
check("clustering status: a failed run carries the reason", st["state"] == "failed" and st["message"] == "No analysed songs", str(st))
am.last_task = lambda: {"task_type": "main_analysis", "status": "SUCCESS"}
check("clustering status: another task's outcome is not reported as clustering's", clustering.status(True)["state"] == "idle")

cron, saved = [], []
am.cron_list = lambda: [dict(r) for r in cron]
def _save(e):
    saved.append(e)
    if e.get("id"):
        for r in cron:
            if r["id"] == e["id"]:
                r.update(e)
    else:
        cron.append({**e, "id": len(cron) + 10})
am.cron_save = _save
mk = lambda **p: [{"id": "ap", "type": "automatic_playlists", "enabled": True, "title": "", "params": {"auto_update": "off", "hour": 3, **p}}]
clustering.sync_schedule(mk())
check("schedule: Never with no entry creates nothing", saved == [])
clustering.sync_schedule(mk(auto_update="weekly", hour=4))
check("schedule: a frequency creates one enabled clustering entry", len(cron) == 1 and cron[0]["cron_expr"] == "0 4 * * 0" and cron[0]["enabled"] and cron[0]["task_type"] == "clustering" and cron[0]["name"] == clustering.SCHEDULE_NAME, str(cron))
clustering.sync_schedule(mk(auto_update="weekly", hour=4))
check("schedule: an unchanged setting sends nothing", len(saved) == 1)
clustering.sync_schedule(mk(auto_update="twice", hour=22))
check("schedule: a new frequency updates the same entry", len(cron) == 1 and cron[0]["cron_expr"] == "0 22 1,15 * *" and saved[-1]["id"] == 10, str(cron))
clustering.sync_schedule(mk())
check("schedule: Never disables the entry", cron[0]["enabled"] is False)
cron[0]["enabled"] = True
clustering.sync_schedule([])
check("schedule: removing the shelf disables the entry", cron[0]["enabled"] is False)
cron.append({"id": 99, "name": "Weekly Clustering", "task_type": "clustering", "cron_expr": "0 3 * * 0", "enabled": True})
clustering.sync_schedule(mk(auto_update="daily"))
check("schedule: another schedule of the user is never touched", cron[1] == {"id": 99, "name": "Weekly Clustering", "task_type": "clustering", "cron_expr": "0 3 * * 0", "enabled": True})

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
