#!/usr/bin/env python3
"""Track loudness (app/loudness.py + /api/tracks/{id}/loudness, /api/loudness/warm): ffmpeg's summary is parsed, a measurement is
remembered and dropped when the file changes, two callers share one measurement, the routes answer. With ffmpeg installed it also
measures real test tones: two tones 14 dB apart must come out 14 LU apart.

Run:  python tools/loudness_selftest.py
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

tmp = tempfile.mkdtemp()
os.environ["GENRE_MANAGER_DATA"] = tmp
from app import loudness as l  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


SAMPLE = """size=N/A time=00:03:41.00 bitrate=N/A speed= 120x
[Parsed_ebur128_0 @ 0x55] Summary:

  Integrated loudness:
    I:         -14.2 LUFS
    Threshold: -24.5 LUFS

  Loudness range:
    LRA:         5.1 LU
    LRA low:   -17.9 LUFS
    LRA high:  -12.8 LUFS

  True peak:
    Peak:        -0.3 dBFS
"""
r = l.parse_ebur128(SAMPLE)
check("summary: integrated loudness and true peak", r == {"lufs": -14.2, "peak": -0.3}, str(r))
check("summary: silence (-70 or -inf) is no measurement", l.parse_ebur128(SAMPLE.replace("-14.2", "-70.0")) is None and l.parse_ebur128(SAMPLE.replace("-14.2", "-inf")) is None)
check("summary: no summary block -> None", l.parse_ebur128("nothing useful here") is None)
check("summary: a missing peak is kept as None", l.parse_ebur128(SAMPLE.split("  True peak:")[0]) == {"lufs": -14.2, "peak": None})
check("summary: only the last Summary counts (progress lines before it are ignored)", l.parse_ebur128("Summary:\n  I: -30.0 LUFS\n" + SAMPLE)["lufs"] == -14.2)

# cache + invalidation + shared measurement (fake measure, no ffmpeg needed)
f = Path(tmp) / "t.flac"
f.write_bytes(b"a" * 100)
calls = []


def fake(path):
    calls.append(path)
    time.sleep(0.2)
    return {"lufs": -12.0, "peak": -1.0}


results = []
ts = [threading.Thread(target=lambda: results.append(l.get(str(f), fake))) for _ in range(3)]
[t.start() for t in ts]
[t.join() for t in ts]
check("three callers for the same file measure it once", len(calls) == 1 and len(results) == 3, str(len(calls)))
check("the result is remembered", (l.cached(str(f)) or {}).get("lufs") == -12.0 and (l.cached(str(f)) or {}).get("peak") == -1.0 and l.get(str(f), fake)["cached"] is True and len(calls) == 1)
time.sleep(0.01)
f.write_bytes(b"b" * 120)                                  # the file changed
check("a changed file is not served from the cache", l.cached(str(f)) is None)
l.get(str(f), fake)
check("...and is measured again", len(calls) == 2)
try:
    l.get(str(Path(tmp) / "missing.flac"), fake)
    check("a missing file is an error", False)
except l.LoudnessError:
    check("a missing file is an error", True)

# real ffmpeg
if l.available():
    a, b = Path(tmp) / "a.wav", Path(tmp) / "b.wav"
    for out, vol in ((a, "-10dB"), (b, "-24dB")):
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-af", f"volume={vol}", str(out)], check=True)
    ma, mb = l.measure(str(a)), l.measure(str(b))
    check("real ffmpeg: tones 14 dB apart measure 14 LU apart", abs((ma["lufs"] - mb["lufs"]) - 14.0) < 0.3, f"{ma} {mb}")
    check("real ffmpeg: the true peak is reported", ma["peak"] is not None and ma["peak"] > mb["peak"])
    sil = Path(tmp) / "s.wav"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "3", str(sil)], check=True)
    try:
        l.measure(str(sil))
        check("real ffmpeg: a silent file is refused", False)
    except l.LoudnessError:
        check("real ffmpeg: a silent file is refused", True)
else:
    print("SKIPPED  real ffmpeg checks (ffmpeg is not installed)")

# failure memory + flags + the background pass (fake measure, fake library)
lib = []
for i in range(6):
    q = Path(tmp) / f"lib{i}.flac"
    q.write_bytes(bytes([i]) * (50 + i))
    lib.append(str(q))
bad = lib[2]
seen = []


def fake2(path):
    seen.append(path)
    if path == bad:
        raise l.LoudnessError("No loudness could be measured (silent, empty or unreadable audio).")
    return {"lufs": -15.0, "peak": -2.0}


l.get(lib[0], fake2)                                          # one is already known
seen.clear()
check("a pass starts", l.scan_start(lambda: list(lib), fake2, pause=0) is True)
t0 = time.time()
while l.scan_status()["running"] and time.time() - t0 < 10:
    time.sleep(0.05)
st = l.scan_status()
check("the pass measured everything that was new and skipped the known file", set(seen) == set(lib) - {lib[0]} and st["total"] == 5 and st["done"] == 5, str(st))
check("an unmeasurable file is counted as failed, the others are stored", st["failed"] == 1 and all(l.cached(p) for p in lib if p != bad))
check("an unmeasurable file is remembered (same size and time: not tried again)", l.failed(bad) is True and l.cached(bad) is None)
seen.clear()
l.scan_start(lambda: list(lib), fake2, pause=0)
while l.scan_status()["running"]:
    time.sleep(0.05)
check("a second pass has nothing to do", seen == [] and l.scan_status()["total"] == 0)
Path(bad).write_bytes(b"x" * 99)
check("a changed file is tried again", l.failed(bad) is False)

slow = []


def fake3(path):
    slow.append(path)
    time.sleep(0.15)
    return {"lufs": -15.0, "peak": -2.0}


for q in lib:
    Path(q).write_bytes(b"n" * 77)                            # all new again
check("a pass can be started again", l.scan_start(lambda: list(lib), fake3, pause=0) is True)
check("...but not twice at the same time", l.scan_start(lambda: list(lib), fake3, pause=0) is False)
time.sleep(0.3)
l.scan_stop()
t0 = time.time()
while l.scan_status()["running"] and time.time() - t0 < 5:
    time.sleep(0.05)
check("stop ends the pass after the file in hand", l.scan_status()["running"] is False and 1 <= len(slow) < len(lib), str(len(slow)))
check("the on/off switch is remembered", l.auto_scan_enabled() is False and (l.set_auto_scan(True) or l.auto_scan_enabled()) is True and (l.set_auto_scan(False) or l.auto_scan_enabled()) is False)

# album loudness
check("duration is read from ffmpeg's header line", l.parse_duration("  Duration: 00:03:41.50, start: 0.000000, bitrate: 320 kb/s") == 221.5 and l.parse_duration("nothing") is None)
a2 = l.album_loudness([{"lufs": -10.0, "peak": -0.5, "duration": 200}, {"lufs": -10.0, "peak": -1.0, "duration": 100}])
check("album: equal tracks give their loudness, the highest peak counts", abs(a2["lufs"] + 10.0) < 1e-9 and a2["peak"] == -0.5, str(a2))
a3 = l.album_loudness([{"lufs": -10.0, "peak": -1.0, "duration": 100}, {"lufs": -20.0, "peak": -9.0, "duration": 100}])
check("album: an energy mean (-10 and -20 LUFS, equal lengths: about -12.6, not the plain average -15)", -12.8 < a3["lufs"] < -12.4, str(a3))
a4 = l.album_loudness([{"lufs": -10.0, "peak": None, "duration": 300}, {"lufs": -30.0, "peak": None, "duration": 10}])
check("album: a short quiet track barely moves it (weighted by length); no peaks -> None", a4["lufs"] > -10.2 and a4["peak"] is None, str(a4))
check("album: no measured tracks -> None", l.album_loudness([]) is None and l.album_loudness([{"lufs": None}]) is None)
check("album: a track measured before durations existed still counts (default weight)", l.album_loudness([{"lufs": -12.0, "peak": -1.0, "duration": None}])["lufs"] == -12.0)

alb = []
for i in range(3):
    q = Path(tmp) / f"alb{i}.flac"
    q.write_bytes(bytes([i + 40]) * (60 + i))
    alb.append(str(q))
l.get(alb[0], lambda p: {"lufs": -9.0, "peak": -0.2, "duration": 200.0})
l.get(alb[1], lambda p: {"lufs": -14.0, "peak": -3.0, "duration": 180.0})
warmed = []
real_warm = l.warm
l.warm = lambda paths: warmed.append(list(paths)) or len(paths)
sm = l.album_summary(alb)
check("album summary: incomplete -> no loudness yet, the missing track is queued for measuring", sm["lufs"] is None and sm["complete"] is False and sm["measured"] == 2 and warmed == [[alb[2]]], str(sm))
l.get(alb[2], lambda p: {"lufs": -11.0, "peak": -1.0, "duration": 220.0})
sm = l.album_summary(alb)
check("album summary: complete once every track is measured", sm["complete"] is True and sm["total"] == 3 and -12.0 < sm["lufs"] < -9.0 and sm["peak"] == -0.2, str(sm))
bad2 = Path(tmp) / "alb_bad.flac"
bad2.write_bytes(b"q" * 33)
try:
    l.get(str(bad2), lambda p: (_ for _ in ()).throw(l.LoudnessError("No loudness could be measured")))
except l.LoudnessError:
    pass
sm = l.album_summary(alb + [str(bad2)])
l.warm = real_warm
check("album summary: a track that cannot be measured does not hold the album back", sm["complete"] is True and sm["total"] == 4 and sm["measured"] == 3, str(sm))

# routes
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from app.routes import loudness as r  # noqa: E402

app = FastAPI()
app.include_router(r.router)
c = TestClient(app)
r.load_config = lambda: {}
r.navidrome_reader.get_track_path = lambda cfg, tid: str(f) if tid == "1" else None
l.measure = lambda path: {"lufs": -20.5, "peak": -3.0}
r.navidrome_reader.get_track_by_id = lambda cfg, tid: {"album_id": "A1", "album": "X", "album_artist": "Y"} if tid in ("1", "2") else None
r.navidrome_reader.get_all_tracks = lambda cfg: [{"id": "1", "album_id": "A1", "path": "alb0.flac"}, {"id": "2", "album_id": "A1", "path": "alb1.flac"}, {"id": "3", "album_id": "ZZ", "path": "other.flac"}]
r.navidrome_reader._resolve_path = lambda root, rel: str(Path(tmp) / rel)
f.write_bytes(b"z" * 130)                                  # a file the cache has not seen
g = c.get("/api/tracks/1/loudness").json()
check("route: measures on demand", g["available"] is True and g["lufs"] == -20.5 and g["cached"] is False, str(g))
g2 = c.get("/api/tracks/1/loudness?measure=false").json()
check("route: a known track answers at once from the cache", g2["lufs"] == -20.5 and g2["cached"] is True)
f.write_bytes(b"c" * 140)                                  # changed again: the cached value no longer applies
check("route: measure=false never waits for a measurement", c.get("/api/tracks/1/loudness?measure=false").json()["lufs"] is None)
check("route: an unknown track is a 404", c.get("/api/tracks/9/loudness").status_code == 404)
al = c.get("/api/tracks/1/loudness?scope=album").json()
check("route: album scope uses only the album's own tracks", al["scope"] == "album" and al["total"] == 2 and al["complete"] is True and al["lufs"] is not None, str(al))
check("route: album scope of an unknown track is a 404", c.get("/api/tracks/9/loudness?scope=album").status_code == 404)
l.available = lambda: False
check("route: without ffmpeg it says so (the player falls back)", c.get("/api/tracks/1/loudness").json()["available"] is False)
check("route: warm without ffmpeg queues nothing", c.post("/api/loudness/warm", json={"ids": ["1"]}).json() == {"queued": 0})
r.loudness.library_paths = lambda: list(lib)
si = c.get("/api/loudness/scan").json()
check("route: scan info reports ffmpeg, the switch and the counts", si["available"] is False and si["auto"] is False and si["library"] == 6 and si["measured"] >= 0, str(si))
check("route: starting a pass without ffmpeg is a 501", c.post("/api/loudness/scan", json={"action": "start"}).status_code == 501)
check("route: the switch is stored", c.post("/api/loudness/scan/auto", json={"enabled": True}).json()["auto"] is True and l.auto_scan_enabled() is True)
c.post("/api/loudness/scan/auto", json={"enabled": False})

shutil.rmtree(tmp, ignore_errors=True)
print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
