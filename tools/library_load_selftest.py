#!/usr/bin/env python3
"""Reading the library from Navidrome (app/navidrome_client.get_all_songs, app/main.py lifespan): albums are fetched
several at a time but come out in album order, errors still surface, and the app answers while the first load runs.
A fake Navidrome only.

Run:  python tools/library_load_selftest.py
"""
from __future__ import annotations

import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import navidrome_client as nc  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


N_ALBUMS, DELAY = 60, 0.03
ALBUMS = [{"id": f"al{i:03d}", "name": f"Album {i}", "userRating": i % 6, "starred": bool(i % 2)} for i in range(N_ALBUMS)]
ALBUMS.insert(10, {"name": "No id"})          # skipped, as before
state = {"in_flight": 0, "peak": 0, "calls": 0, "fail_on": None}
lock = threading.Lock()


def fake_call(base_url, endpoint, username, password, extra=None):
    if endpoint == "getAlbumList2":
        off, size = extra["offset"], extra["size"]
        return {"albumList2": {"album": ALBUMS[off:off + size]}}
    if endpoint == "getAlbum":
        with lock:
            state["in_flight"] += 1
            state["calls"] += 1
            state["peak"] = max(state["peak"], state["in_flight"])
        try:
            time.sleep(DELAY)
            if state["fail_on"] == extra["id"]:
                raise nc.NavidromeError("boom")
            n = int(extra["id"][2:])
            return {"album": {"id": extra["id"], "userRating": n % 6, "starred": bool(n % 2),
                              "recordLabels": [{"name": f"Label {n}"}],
                              "song": [{"id": f"{extra['id']}-s1", "title": "one"}, {"id": f"{extra['id']}-s2", "title": "two"}]}}
        finally:
            with lock:
                state["in_flight"] -= 1
    raise AssertionError(endpoint)


real_call = nc._call
nc._call = fake_call
expected = [f"al{i:03d}-s{k}" for i in range(N_ALBUMS) for k in (1, 2)]

try:
    # serial reference
    saved = nc.ALBUM_FETCH_WORKERS
    nc.ALBUM_FETCH_WORKERS = 1
    t0 = time.perf_counter()
    serial = nc.get_all_songs("u", "n", "p", page_size=25)
    t_serial = time.perf_counter() - t0
    nc.ALBUM_FETCH_WORKERS = saved

    state.update(peak=0, calls=0)
    progress = []
    t0 = time.perf_counter()
    fast = nc.get_all_songs("u", "n", "p", page_size=25, progress_cb=progress.append)
    t_fast = time.perf_counter() - t0
    print(f"      ({N_ALBUMS} albums, {DELAY * 1000:.0f} ms each: one by one {t_serial:.2f} s, {nc.ALBUM_FETCH_WORKERS} at a time {t_fast:.2f} s)")

    check("every song comes back, in album order", [s["id"] for s in fast] == expected, [s["id"] for s in fast][:6])
    check("identical to reading one by one", fast == serial)
    check("the album fields are stamped on each song", fast[3]["_album_id"] == "al001" and fast[3]["_album_rating"] == 1 and fast[3]["_album_starred"] is True and fast[3]["_album_labels"] == ["Label 1"], fast[3])
    check("an album without an id is skipped", state["calls"] == N_ALBUMS, state["calls"])
    check("it is several times faster", t_fast < t_serial / 3, (round(t_serial, 2), round(t_fast, 2)))
    check("never more than ALBUM_FETCH_WORKERS at once", 1 < state["peak"] <= nc.ALBUM_FETCH_WORKERS, state["peak"])
    check("progress counts songs up to the total", progress and progress == sorted(progress) and progress[-1] == len(expected), progress[-3:])

    state["fail_on"] = "al030"
    before = threading.active_count()
    try:
        nc.get_all_songs("u", "n", "p", page_size=25)
        check("an error in one album surfaces", False)
    except nc.NavidromeError as e:
        check("an error in one album surfaces", "boom" in str(e))
    time.sleep(0.1)
    check("…and leaves no worker threads behind", threading.active_count() <= before, (before, threading.active_count()))
    state["fail_on"] = None
finally:
    nc._call = real_call

# ---------------------------------------------------------------- the app answers while the first load runs
try:
    from fastapi.testclient import TestClient
    import logging
    from app import library_sync as ls, main, navidrome_reader as nr
except Exception as e:  # noqa: BLE001
    print(f"SKIPPED  startup check (the app could not be imported: {e})")
    print()
    print("FAILED: " + ", ".join(failures) if failures else "all passed")
    sys.exit(1 if failures else 0)

logging.disable(logging.CRITICAL)
cfg = {"navidrome_url": "http://127.0.0.1:9", "navidrome_username": "u", "navidrome_password": "p", "navidrome_db_path": ""}
saved = (main.load_config, ls.load_config, nr.refresh_cache, nr._LAST_REFRESH)
main.load_config = ls.load_config = lambda: cfg
LOAD_S = 1.2
nr._CACHE.clear()
nr._LAST_REFRESH = None


def slow_refresh(config):
    time.sleep(LOAD_S)
    nr._LAST_REFRESH = time.time()
    return 5


nr.refresh_cache = slow_refresh
try:
    t0 = time.perf_counter()
    with TestClient(main.app) as client:
        started = time.perf_counter() - t0
        check("the app starts without waiting for the library", started < LOAD_S * 0.6, round(started, 2))
        r = client.get("/api/version")
        check("it answers requests at once", r.status_code == 200)
        check("the page is served", client.get("/").status_code == 200)
        r = client.post("/api/criteria/tracks", json={"criteria": {}, "page": 1, "page_size": 10})
        check("the Library says it is still loading", r.status_code == 400 and "not been loaded yet" in r.text, (r.status_code, r.text[:120]))
        check("the load is under way", ls.sync.refreshing is True)
        time.sleep(LOAD_S + 0.8)
        check("when it finishes the clients are told (library version counts up)", ls.sync.refreshing is False and ls.sync.version >= 1 and (ls.sync.last_result or {}).get("count") == 5, ls.sync.snapshot())
    check("shutting down afterwards is clean", True)
finally:
    main.load_config, ls.load_config, nr.refresh_cache, nr._LAST_REFRESH = saved
    logging.disable(logging.NOTSET)

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
