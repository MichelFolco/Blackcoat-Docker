#!/usr/bin/env python3
"""app/library_sync.py against a fake Navidrome: when a reload happens and what is announced.

Run:  python tools/library_sync_selftest.py   (no server, no Navidrome, no network)
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import library_sync as ls  # noqa: E402
from app import navidrome_reader as nr  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  [{detail}]" if detail and not ok else ""))
    if not ok:
        failures.append(name)


def track(i, album="A1", genres=("Rock",)):
    return {"id": f"t{i}", "track": f"T{i}", "artist": "X", "album_artist": "X", "album": album, "year": 2020,
            "genres": list(genres), "album_id": album, "rating": 0, "starred": False, "album_rating": 0,
            "album_starred": False, "path": f"/m/{i}.mp3"}


class Fake:
    """Stands in for refresh_cache and get_scan_status."""
    def __init__(self):
        self.library = [track(1), track(2)]
        self.status = {"scanning": False, "count": 2, "last_scan": "s1"}
        self.reloads = 0

    def refresh(self, _config):
        self.reloads += 1
        with nr._CACHE_LOCK:
            nr._CACHE.clear()
            nr._CACHE.extend(dict(t) for t in self.library)
            nr._LAST_REFRESH = 1.0
        return len(self.library)


async def scenario():
    fake, sent = Fake(), []
    nr.refresh_cache = fake.refresh
    ls.load_config = lambda: {}
    s = ls.LibrarySync()
    s._read_status = staticmethod(lambda cfg: dict(fake.status))

    async def bc(msg):
        sent.append(msg)
    s._broadcast, s._lock = bc, asyncio.Lock()
    types = lambda: [m["type"] for m in sent]  # noqa: E731

    fake.refresh(None)                              # the startup load
    fake.reloads = 0
    await s._step(dict(fake.status))
    check("first reading only sets the baseline", fake.reloads == 0 and not sent)

    iv = await s._step(dict(fake.status))
    check("idle: no reload, slow polling", fake.reloads == 0 and iv == ls.POLL_IDLE)

    fake.status = {"scanning": True, "last_scan": "s1"}
    iv = await s._step(dict(fake.status))
    check("scan running: fast polling, no reload yet", fake.reloads == 0 and iv == ls.POLL_FAST)

    fake.library.append(track(3, album="A2"))
    fake.status = {"scanning": False, "last_scan": "s2"}
    await s._step(dict(fake.status))
    done = sent[-1]
    check("scan finished: one reload", fake.reloads == 1)
    check("announces refreshing then refreshed", types() == ["library_refreshing", "library_refreshed"], types())
    check("counts new track and new album", (done["added_tracks"], done["added_albums"], done["removed_tracks"], done["changed"]) == (1, 1, 0, True), done)
    check("version moves", s.version == 1 and done["library_stamp"] == s.stamp)

    await s._step(dict(fake.status))
    check("same state again: no second reload", fake.reloads == 1)

    fake.status = {"scanning": False, "last_scan": "s3"}
    await s._step(dict(fake.status))
    check("scan too short to see running (lastScan changed): reload", fake.reloads == 2)
    check("nothing new: changed is false", sent[-1]["changed"] is False and sent[-1]["added_tracks"] == 0, sent[-1])

    fake.library.pop()
    fake.status = {"scanning": True}
    await s._step(dict(fake.status))
    fake.status = {"scanning": False}
    await s._step(dict(fake.status))
    check("removed tracks are reported by id", sent[-1]["removed_ids"] == ["t3"] and sent[-1]["removed_tracks"] == 1, sent[-1])

    fake.library[0]["genres"] = ["Jazz"]
    fake.status = {"scanning": True}
    await s._step(dict(fake.status))
    fake.status = {"scanning": False}
    await s._step(dict(fake.status))
    check("a retag in place counts as changed", sent[-1]["changed"] is True and sent[-1]["added_tracks"] == 0, sent[-1])

    # Navidrome without lastScan: a nudge, no scan ever seen, then the grace period
    reloads = fake.reloads
    s._nudge_now()
    iv = await s._step({"scanning": False})
    check("nudge: fast polling, waits for the scan", fake.reloads == reloads and iv == ls.POLL_FAST)
    s._nudged_at -= ls.NUDGE_GRACE + 1
    await s._step({"scanning": False})
    check("nudge with no scan seen after the grace period: reload", fake.reloads == reloads + 1 and sent[-1]["reason"] == "requested")

    iv = await s._step({"scanning": False})
    check("back to slow polling afterwards", iv == ls.POLL_IDLE)

    s._nudge_now()
    await s._step({"scanning": True})
    s._nudged_at -= ls.NUDGE_GRACE + 1
    r = fake.reloads
    await s._step({"scanning": True})
    check("a scan that is running is never cut short by the grace period", fake.reloads == r)

    # failure is announced and raised, and the watcher survives it
    def boom(_c):
        raise RuntimeError("navidrome down")
    nr.refresh_cache = boom
    await s._step({"scanning": False})
    check("failed reload announced", sent[-1]["type"] == "library_refresh_failed" and "down" in sent[-1]["error"], sent[-1])
    check("failure does not bump the version or leave it busy", s.version == 5 and not s.refreshing, s.version)

    # cache never loaded at startup: first reading loads it
    nr.refresh_cache = fake.refresh
    with nr._CACHE_LOCK:
        nr._CACHE.clear()
        nr._LAST_REFRESH = None
    s2 = ls.LibrarySync()
    s2._read_status = staticmethod(lambda cfg: {"scanning": False})
    s2._broadcast, s2._lock = bc, asyncio.Lock()
    r = fake.reloads
    await s2._step({"scanning": False})
    check("cache empty at the first reading: loaded", fake.reloads == r + 1 and sent[-1]["reason"] == "startup")


def forced_scan():
    """after_library_change(force=True) scans even with auto-scan off; without force it does not."""
    from app.downloads import host
    scans = []
    host.load_config = lambda: {"navidrome_auto_scan": False, "navidrome_url": "u", "navidrome_username": "n", "navidrome_password": "p"}
    host.navidrome_client.trigger_scan = lambda *a, **k: scans.append(1) or {"scanning": True}
    check("auto-scan off, not forced: no scan", host.after_library_change()["triggered"] is False and not scans)
    check("auto-scan off, forced (identify): scans", host.after_library_change(force=True)["triggered"] is True and len(scans) == 1)


forced_scan()
asyncio.run(scenario())
print("\nAll library sync checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
