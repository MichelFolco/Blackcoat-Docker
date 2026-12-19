#!/usr/bin/env python3
"""For you (app/foryou/): layout normalising, shelf logic, once-per-page dedupe, daily picks, heavy shelves one by one,
missing-date handling, stations. A fake library, a fake AudioMuse and a temp data folder only.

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

from app import audiomuse, navidrome_reader as nr  # noqa: E402
from app.audiomuse import client as am  # noqa: E402
from app.foryou import engine, store  # noqa: E402
from app.foryou.library import parse_ts  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


tmp = Path(tempfile.mkdtemp())
store.LAYOUT_PATH, store.STATE_PATH = tmp / "l.json", tmp / "s.json"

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
album("Old Love", "Alpha", 5, plays=9, last=300, album_starred=True)          # starred, played, dormant
album("Fresh Love", "Alpha", 5, plays=9, last=3, album_starred=True)          # starred, played this week
album("Never Heard", "Beta", 6, plays=0, added=200)                           # never played, old
album("Brand New", "Beta", 4, plays=0, added=2)                               # never played, just added
album("Half Heard", "Gamma", 5, plays=0, added=300)
tracks[-1]["play_count"] = 3
album("Disliked", "Delta", 3, plays=0, added=300, rating=1)                   # 1 star: never shown
for i in range(40):   # a heavy artist with many neglected tracks, for Deep cuts
    n += 1
    tracks.append(track(n, "Big Hits", "Epsilon", plays=(30 if i < 10 else 0), last=20, added=500))

nr._CACHE.clear(); nr._CACHE.extend(tracks); nr._LAST_REFRESH = time.time(); nr._bump_gen()
CFG = {}

# ---- layout ----
rows = store.normalize_layout([{"type": "nope"}, {"id": "a", "type": "dormant_favorites", "params": {"months": 99, "count": 500, "item": "x"}},
                               {"id": "a", "type": "never_played", "title": "x" * 200}])
check("unknown shelf type dropped", len(rows) == 2)
check("parameters coerced to their limits", rows[0]["params"]["months"] == 6 and rows[0]["params"]["count"] == 20 and rows[0]["params"]["item"] == "albums")
srows = store.normalize_layout([{"id": "s", "type": "never_played", "subtitle": "  Mine  "}, {"id": "t", "type": "never_played", "subtitle": "y" * 400}])
check("a shelf subtitle is kept, trimmed and limited", srows[0]["subtitle"] == "Mine" and len(srows[1]["subtitle"]) == 160)
check("duplicate ids made unique", rows[0]["id"] != rows[1]["id"] and len(rows[1]["title"]) == 60)
check("first run uses the default layout", [r["type"] for r in store.read_layout()[0]] == list(store.DEFAULT_TYPES))

# ---- AudioMuse fake ----
audiomuse.service._state["available"] = True
am.sonic_fingerprint = lambda count: [t["id"] for t in tracks[:60]]
am.similar_tracks = lambda tid, count: [t["id"] for t in tracks if t["id"] != tid][:80]
am.similar_artists = lambda name, count: ["Beta", "Gamma", name]
am.text_search = lambda q, count: [t["id"] for t in tracks[:count]]

# ---- page ----
page = {s["type"]: s for s in engine.build(CFG, hour=21)}
check("page lists the default shelves in order", list(page) == list(store.DEFAULT_TYPES), str(list(page)))
check("heavy shelves come back pending", page["your_sound"]["status"] == "pending" and page["instant_mixes"]["status"] == "pending")
check("stations and discover link are ready", page["dj_stations"]["status"] == "ready" and page["discover_link"]["items"][0]["href"] == "#discover")
dorm = [i["title"] for i in page["dormant_favorites"]["items"]]
check("dormant favorites: only the starred album not played for 6+ months", dorm == ["Old Love"], str(dorm))
never = [i["title"] for i in page["never_played"]["items"]]
check("never played: old unplayed albums only (not new, not partly played, not disliked)", sorted(never) == ["Never Heard"], str(never))
check("every ready item carries a lead track and a reason", all(i.get("lead") and i["reason"] for s in page.values() if s["status"] == "ready" for i in s["items"] if i["kind"] != "station" and i["kind"] != "link"))

store.save_layout([{"id": "np", "type": "never_played", "enabled": True, "title": "", "subtitle": "My own line", "params": {}}, {"id": "np2", "type": "never_played", "enabled": True, "title": "", "params": {}}], store.read_layout()[1])
sp = {s["id"]: s for s in engine.build(CFG)}
check("a custom subtitle replaces the description, an empty one keeps it", sp["np"]["description"] == "My own line" and sp["np2"]["description"] == "Music you downloaded and never listened to.", str([sp[k]["description"] for k in sp]))
store.reset_layout()

# ---- heavy shelves, one by one ----
ys = engine.build(CFG, hour=21, only="your_sound")[0]
check("your sound builds on request", ys["status"] == "ready" and 3 <= len(ys["items"]) <= 10 and all(i["lead"]["play_count"] <= 2 for i in ys["items"]), ys["status"] + ys["message"])
check("your sound: at most 2 per artist", max(sum(1 for i in ys["items"] if i["sub"] == a) for a in {i["sub"] for i in ys["items"]}) <= 2)
again = engine.build(CFG, hour=21, only="your_sound")[0]
check("today's pick is stable on reload", [i["key"] for i in again["items"]] == [i["key"] for i in ys["items"]])
after = {s["type"]: s for s in engine.build(CFG, hour=21)}
check("a built heavy shelf is ready on the next page load", after["your_sound"]["status"] == "ready")
rf = engine.build(CFG, hour=21, only="your_sound", refresh=True)[0]
check("refresh builds again", rf["status"] == "ready")
mx = engine.build(CFG, hour=21, only="instant_mixes")[0]
check("instant mixes: cards with tracks", mx["status"] == "ready" and mx["items"][0]["kind"] == "mix" and len(mx["items"][0]["track_ids"]) >= 5, mx["message"])
sl = engine.build(CFG, hour=9, only="sounds_like_artist")[0]
check("sounds like: artist cards carry the Navidrome artist picture id", all(i["image_art"] == "ar-aa-" + i["title"] for i in sl["items"]), str(sl["items"][:1]))
check("sounds like: library artists only, anchor named in the title", sl["status"] == "ready" and sl["title"].startswith("Sounds like ") and all(i["title"] in ("Beta", "Gamma") for i in sl["items"]), str(sl["title"]) + sl["message"])

# ---- dedupe: an album on an earlier shelf is not repeated as tracks below ----
layout, settings = store.read_layout()
layout = [{"id": "nv", "type": "never_played", "enabled": True, "title": "", "params": {}},
          {"id": "nvt", "type": "never_played", "enabled": True, "title": "", "params": {"item": "tracks", "count": 20}}]
store.save_layout(layout, settings)
d = {s["id"]: s for s in engine.build(CFG)}
shown_albums = {i["title"] for i in d["nv"]["items"]}
check("a track shelf does not repeat tracks of an album shown above", all(i["album"] not in shown_albums for i in d["nvt"]["items"]), str([i["album"] for i in d["nvt"]["items"]]))

# ---- deep cuts, recently-shown memory ----
store.save_layout([{"id": "dc", "type": "deep_cuts", "enabled": True, "title": "", "params": {"count": 3}}], settings)
first = [i["key"] for i in engine.build(CFG)[0]["items"]]
check("deep cuts: a neglected track by a most played artist", len(first) == 1 and first[0].startswith("t:"), str(first))
store.save_layout([{"id": "dc", "type": "deep_cuts", "enabled": True, "title": "", "params": {"count": 3, "per_artist": 3}}], settings)
store.forget(["dc"])
three = [i["key"] for i in engine.build(CFG)[0]["items"]]
check("deep cuts: per-artist limit respected", len(three) == 3)

# ---- missing dates ----
saved = [(t, t["last_played"]) for t in tracks]
for t in tracks:
    t["last_played"] = None
nr._bump_gen()
store.save_layout([{"id": "d", "type": "dormant_favorites", "enabled": True, "title": "", "params": {}}], settings)
r = engine.build(CFG)[0]
check("dormant favorites explains missing last-played dates", r["status"] == "unavailable" and "Reload" in r["message"], r["status"])
for t, v in saved:
    t["last_played"] = v

# ---- AudioMuse off ----
audiomuse.service._state["available"] = False
store.save_layout([{"id": "y", "type": "your_sound", "enabled": True, "title": "", "params": {}}], settings)
r = engine.build(CFG, only="y")[0]
check("AudioMuse shelf is unavailable, with a reason, when AudioMuse is off", r["status"] == "unavailable" and "AudioMuse" in r["message"])
audiomuse.service._state["available"] = True

# ---- Continue, Loved albums, Unheard tracks ----
from app import queue_store  # noqa: E402
alb = next(a for a in engine.Library(tracks).albums() if a["album"] == "Never Heard")
ids = alb["ids"]
fake = {"current": {"track_id": ids[1]}, "items": [{"track_id": ids[2], "is_automatic": False}, {"track_id": "t1", "is_automatic": True}], "history": [{"track_id": ids[0]}]}
queue_store.get_state = lambda session: fake if session == "dev" else {"current": None, "items": [], "history": []}
store.save_layout([{"id": "c", "type": "continue_listening", "enabled": True, "title": "", "params": {}}], settings)
c = engine.build(CFG, session="dev")[0]
check("continue: the device's current track with how many are up next", c["status"] == "ready" and c["items"][0]["kind"] == "queue" and c["items"][0]["track_ids"] == [ids[1], ids[2]] and "1 more up next" in c["items"][0]["reason"], str(c["items"]))
check("continue: no second card while the rest of the album is already queued", len(c["items"]) == 1, str([i["kind"] for i in c["items"]]))
fake["items"] = []
c = engine.build(CFG, session="dev")[0]
check("continue: otherwise the rest of the album, from the next track", len(c["items"]) == 2 and c["items"][1]["kind"] == "album" and c["items"][1]["track_ids"] == ids[2:] and "track 2 of 6" in c["items"][1]["reason"], str(c["items"][-1:]))
c = engine.build(CFG, session="other")[0]
check("continue: a device with no queue gets an empty shelf", c["status"] == "empty" and "Nothing to pick up" in c["message"])
c = engine.build(CFG, session="")[0]
check("continue: no session is an empty shelf, not an error", c["status"] == "empty")

store.save_layout([{"id": "la", "type": "loved_albums", "enabled": True, "title": "", "params": {}}], settings)
la = engine.build(CFG)[0]
check("loved albums: only hearted albums, with their play state", la["status"] == "ready" and sorted(i["title"] for i in la["items"]) == ["Fresh Love", "Old Love"] and all(i["reason"].startswith("Hearted") for i in la["items"]), str(la["items"]))
store.save_layout([{"id": "la", "type": "loved_albums", "enabled": True, "title": "", "params": {"sort": "dormant", "count": 3}}], settings)
la = engine.build(CFG)[0]
check("loved albums: longest unplayed first", [i["title"] for i in la["items"]] == ["Old Love", "Fresh Love"], str([i["title"] for i in la["items"]]))

store.save_layout([{"id": "ut", "type": "never_played_tracks", "enabled": True, "title": "", "params": {"count": 20}}], settings)
ut = engine.build(CFG)[0]
check("unheard tracks: a track list of never played tracks, old enough, not disliked", ut["template"] == "tracks" and ut["status"] == "ready"
      and all(i["kind"] == "track" and i["lead"]["play_count"] == 0 and i["lead"]["rating"] != 1 and i["lead"]["album"] != "Brand New" for i in ut["items"]), str(ut["items"][:2]))
store.save_layout([{"id": "dt", "type": "dormant_favorites", "enabled": True, "title": "", "params": {"item": "tracks"}}], settings)
check("a shelf's item choice sets how it is drawn", engine.build(CFG)[0]["template"] == "tracks")
store.save_layout([{"id": "dj", "type": "dormant_favorites", "enabled": True, "title": "", "params": {}}], settings)

# ---- parse_ts ----
check("nanosecond timestamps parse", parse_ts("2026-01-02T03:04:05.123456789Z") is not None and parse_ts("2026-01-02T03:04:05Z") is not None and parse_ts("") is None)

# ---- station ----
import app.dj.crawler as crawler  # noqa: E402
crawler.CrawlerDJ.next_tracks = lambda self, req: [t["id"] for t in tracks if t["id"] != req.seed_track_id][:req.count]
res = engine.station(CFG, "unplayed", 12)
seed = nr._CACHE and next(t for t in tracks if t["id"] == res["track_ids"][0])
check("station starts from an unplayed track and returns the lead", seed["play_count"] == 0 and res["lead"]["id"] == res["track_ids"][0] and len(res["track_ids"]) == 12)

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
