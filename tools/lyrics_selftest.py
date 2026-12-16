#!/usr/bin/env python3
"""Lyrics (app/lyrics.py): LRC parsing, source order, LRCLIB matching and the duration check, sidecar saving, remembered
misses, offsets, coverage and bulk fetch. Navidrome and LRCLIB are faked; temp folders only.

Run:  python tools/lyrics_selftest.py
"""
from __future__ import annotations

import asyncio
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
TMP = Path(tempfile.mkdtemp())
os.environ["GENRE_MANAGER_DATA"] = str(TMP / "data")

from app import lyrics as ly, navidrome_client, navidrome_reader  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print(("ok    " + name) if ok else ("FAIL  " + name + (f"  [{detail}]" if detail else "")))
    if not ok:
        failures.append(name)


# ── parsing
p = ly.parse("[ti:Song]\n[ar:Band]\n[00:12.34]First line\n[00:15.5]Second\n[01:02.003]Third\n")
check("LRC: lines with seconds, metadata kept", p["synced"] and [round(l["t"], 3) for l in p["lines"]] == [12.34, 15.5, 62.003] and p["meta"]["ti"] == "Song", p)
p = ly.parse("[00:20.00][00:40.00]Chorus\n[00:10.00]Verse")
check("LRC: several stamps on one line, sorted", [(l["t"], l["text"]) for l in p["lines"]] == [(10.0, "Verse"), (20.0, "Chorus"), (40.0, "Chorus")], p)
p = ly.parse("[00:01.00]<00:01.00>Hel<00:01.50>lo <00:02.00>world")
check("enhanced LRC: word tags dropped, line start kept", p["lines"][0]["text"] == "Hello world" and p["lines"][0]["t"] == 1.0, p)
p = ly.parse("[offset:+500]\n[00:10.00]Line")
check("offset tag applied (+ = sooner)", p["lines"][0]["t"] == 9.5, p)
p = ly.parse("\n\nJust words\n\nMore words\n\n")
check("plain text: no stamps, outer blanks trimmed, inner kept", not p["synced"] and [l["text"] for l in p["lines"]] == ["Just words", "", "More words"] and p["lines"][0]["t"] is None, p)
check("empty lyric line keeps its stamp", ly.parse("[00:05.00]\n[00:06.00]x")["lines"][0] == {"t": 5.0, "text": ""})
rt = ly.parse(ly.to_lrc(ly.parse("[00:12.34]a\n[01:02.50]b")["lines"], {"ti": "T"}))
check("write then read gives the same times", [l["t"] for l in rt["lines"]] == [12.34, 62.5] and rt["meta"]["ti"] == "T")

# ── fakes
MUSIC = TMP / "music"
(MUSIC / "Band" / "Album").mkdir(parents=True)
TRACKS = {}


def add_track(tid, title, artist="Band", album="Album", base=None):
    f = MUSIC / "Band" / "Album" / f"{base or title}.mp3"
    f.write_bytes(b"x")
    TRACKS[tid] = {"id": tid, "track": title, "artist": artist, "album_artist": artist, "album": album, "path": f"Band/Album/{f.name}"}
    return f


navidrome_reader.get_track_by_id = lambda config, tid: TRACKS.get(tid)
navidrome_reader.get_all_tracks = lambda config: list(TRACKS.values())
CFG = {"music_root": str(MUSIC), "navidrome_url": "http://n", "navidrome_username": "u", "navidrome_password": "p"}
ND = {"payload": {}}
navidrome_client._call = lambda base, ep, u, pw, extra=None: ND["payload"]
LR = {"calls": [], "get": (404, None), "search": (200, [])}
DUR = {"v": 200.0}
ly.audio_duration = lambda path: DUR["v"]


def fake_http(url):
    LR["calls"].append(url)
    return LR["get"] if "/get?" in url else LR["search"]


ly._http_json = fake_http
ly.load_config = lambda: CFG
SYNCED = "[00:10.00]Hello\n[00:20.00]World"

# ── source order
f1 = add_track("t1", "One")
(f1.with_suffix(".lrc")).write_text("[00:01.00]from file", encoding="utf-8")
ND["payload"] = {"lyricsList": {"structuredLyrics": [{"synced": True, "line": [{"start": 500, "value": "from navidrome"}]}]}}
r = ly.lookup(CFG, "t1", fetch=True)
check("sidecar file wins over Navidrome and never asks LRCLIB", r["source"] == "sidecar" and r["lines"][0]["text"] == "from file" and not LR["calls"], r)

f2 = add_track("t2", "Two")
r = ly.lookup(CFG, "t2", fetch=True)
check("Navidrome next (synced set, ms -> s)", r["source"] == "navidrome" and r["synced"] and r["lines"][0] == {"t": 0.5, "text": "from navidrome"} and not LR["calls"], r)

ND["payload"] = {}
f3 = add_track("t3", "Three")
r = ly.lookup(CFG, "t3", fetch=False)
check("nothing local and fetch off: not found, LRCLIB not asked", not r["found"] and r["reason"] == "not_fetched" and not LR["calls"], r)

# ── LRCLIB
LR["get"] = (200, {"id": 7, "duration": 201.0, "syncedLyrics": SYNCED, "plainLyrics": "Hello\nWorld", "instrumental": False})
r = ly.lookup(CFG, "t3", fetch=True)
check("LRCLIB synced match: shown, saved next to the audio", r["found"] and r["source"] == "lrclib" and r["synced"] and r["saved"] and r["fetched"], r)
check("the sidecar .lrc exists with the lines and a header", f3.with_suffix(".lrc").is_file() and "[00:10.00]Hello" in f3.with_suffix(".lrc").read_text(encoding="utf-8") and "[ti:Three]" in f3.with_suffix(".lrc").read_text(encoding="utf-8"))
check("exact lookup carried artist, title, album and rounded duration", "track_name=Three" in LR["calls"][0] and "artist_name=Band" in LR["calls"][0] and "duration=200" in LR["calls"][0], LR["calls"][0])
n = len(LR["calls"])
r = ly.lookup(CFG, "t3", fetch=True)
check("second open reads the saved file, no new request", r["source"] == "sidecar" and len(LR["calls"]) == n)

# duration check
f4 = add_track("t4", "Four")
LR["get"] = (200, {"id": 8, "duration": 215.0, "syncedLyrics": SYNCED, "instrumental": False})
LR["search"] = (200, [])
r = ly.lookup(CFG, "t4", fetch=True)
check("a different duration (15 s off) is refused, nothing saved", not r["found"] and not f4.with_suffix(".lrc").exists(), r)
r = ly.lookup(CFG, "t4", fetch=True)
check("the miss is remembered: no new request", not r["found"] and r["reason"] == "no_match" and len(LR["calls"]) == 3, LR["calls"])
r = ly.lookup(CFG, "t4", fetch=True, refresh=True)
check("refresh asks again", len(LR["calls"]) == 5 and not r["found"], len(LR["calls"]))

# search fallback picks the closest synced record within tolerance
f5 = add_track("t5", "Five")
LR["get"] = (404, None)
LR["search"] = (200, [{"id": 1, "duration": 190.0, "syncedLyrics": SYNCED}, {"id": 2, "duration": 201.5, "plainLyrics": "p"}, {"id": 3, "duration": 199.0, "syncedLyrics": SYNCED}])
r = ly.lookup(CFG, "t5", fetch=True)
check("search fallback: closest synced record within 2 s", r["found"] and r["synced"] and r["match"]["id"] == 3, r["match"])

# plain only: shown, cached, not written until saved
f6 = add_track("t6", "Six")
LR["get"] = (200, {"id": 9, "duration": 200.0, "plainLyrics": "la\nla", "syncedLyrics": None, "instrumental": False})
r = ly.lookup(CFG, "t6", fetch=True)
check("plain-only match is shown but not written", r["found"] and not r["synced"] and not r["saved"] and r["can_save"] and not f6.with_suffix(".lrc").exists() and not f6.with_suffix(".txt").exists(), r)
r = ly.lookup(CFG, "t6", fetch=True)
check("plain match comes from the cache next time", r["source"] == "cache" and r["can_save"])
r = ly.save_cached(CFG, "t6")
check("Save writes the plain lyrics as .txt", f6.with_suffix(".txt").is_file() and r["source"] == "sidecar" and not r["synced"], r)

# instrumental
f7 = add_track("t7", "Seven")
LR["get"] = (200, {"id": 10, "duration": 200.0, "instrumental": True, "plainLyrics": None, "syncedLyrics": None})
r = ly.lookup(CFG, "t7", fetch=True)
check("instrumental is reported, not saved", r["found"] and r["instrumental"] and not f7.with_suffix(".lrc").exists())

# network failure surfaces, nothing cached
f8 = add_track("t8", "Eight")
def boom(url): raise ly.LyricsError("Could not reach LRCLIB: down", 502)
ly._http_json = boom
try:
    ly.lookup(CFG, "t8", fetch=True); ok = False
except ly.LyricsError as e:
    ok = e.status == 502 and ly.cache_get("t8") is None
check("LRCLIB unreachable: error, and no miss is remembered", ok)
ly._http_json = fake_http
ly.load_config = lambda: CFG

# own lyrics: paste, sync, delete
r = ly.save_text(CFG, "t8", "[00:03.00]mine\n[00:06.00]own")
check("pasted LRC becomes the sidecar and is what is served", f1 and r["source"] == "sidecar" and r["lines"][1]["text"] == "own" and TMP.joinpath("music/Band/Album/Eight.lrc").is_file(), r)
try:
    ly.save_text(CFG, "t8", "  \n "); ok = False
except ly.LyricsError as e:
    ok = e.status == 422
check("empty text refused", ok)
ly.save_text(CFG, "t6", "[00:01.00]now synced")
check("synced lyrics replace the plain .txt", not f6.with_suffix(".txt").exists() and f6.with_suffix(".lrc").is_file())
out = ly.remove(CFG, "t8")
check("remove deletes the sidecar and does not refetch at once", out["removed"] == ["Eight.lrc"] and ly.lookup(CFG, "t8", fetch=True)["reason"] == "no_match")

# offsets
check("offset stored per track and clamped", ly.set_offset("t1", 400) == 400 and ly.get_offset("t1") == 400 and ly.set_offset("t1", 10**6) == 60000)
ly.set_offset("t1", 0)
check("zero offset forgets the entry", ly.get_offset("t1") == 0 and "t1" not in ly._offsets())

# coverage
ly._cov_cache["data"] = None
cov = ly.coverage(CFG, force=True)
check("coverage counts synced, plain and missing sidecar files", cov["total"] == 8 and cov["synced"] >= 4 and cov["missing"] >= 1, cov)

# bulk
for i in range(3):
    add_track(f"b{i}", f"Bulk {i}")
LR["get"] = (200, {"id": 20, "duration": 200.0, "syncedLyrics": SYNCED, "instrumental": False})
ly._http_json = fake_http
ly.load_config = lambda: CFG


navidrome_client._call = lambda base, ep, u, pw, extra=None: ({"lyricsList": {"structuredLyrics": [{"synced": True, "line": [{"start": 1, "value": "x"}]}]}} if extra and extra.get("id") == "t2" else {})


async def run_bulk():
    ly.bulk.start(pause=0)
    for _ in range(200):
        if not ly.bulk.status()["running"]:
            break
        await asyncio.sleep(0.01)
    return ly.bulk.status()


st = asyncio.run(run_bulk())
check("bulk fetch: new ones saved, ones Navidrome already serves left alone", st["finished"] and st["saved"] == 3 and st["already"] == 1 and st["done"] == st["total"] and not st["error"], st)
check("bulk wrote the files", all((MUSIC / "Band/Album" / f"Bulk {i}.lrc").is_file() for i in range(3)))

for i in range(3):
    add_track(f"c{i}", f"Down {i}")
ly._http_json = boom


async def run_down():
    ly.bulk.start(pause=0)
    for _ in range(200):
        if not ly.bulk.status()["running"]:
            break
        await asyncio.sleep(0.01)
    return ly.bulk.status()


for i in range(3):
    add_track(f"d{i}", f"More {i}")
st = asyncio.run(run_down())
check("bulk stops after 5 network failures in a row", st["errors"] == 5 and "Could not reach" in st["error"] and not st["running"], st)

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
