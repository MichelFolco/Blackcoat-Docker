#!/usr/bin/env python3
"""Now-playing toast (app/now_playing_toast.py + /api/now-playing/*): the text lines, the local-machine guard, the routes. The
window itself is Windows-only and is not opened here; run Settings > UI > "Show a test toast" on the PC to see it.

Run:  python tools/now_playing_toast_selftest.py
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import now_playing_toast as n  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


check("album line: album and year", n.album_line("Discovery", 2001) == "Discovery (2001)")
check("album line: no year -> album alone; year never alone", n.album_line("Discovery", None) == "Discovery" and n.album_line("", 2001) == "")
check("album line: a year given as text or 0", n.album_line("X", "1997") == "X (1997)" and n.album_line("X", 0) == "X")
import json  # noqa: E402
from app.display_names import album_name  # noqa: E402
cases = json.loads((ROOT / "tools" / "fixtures" / "album_names.json").read_text(encoding="utf-8"))
bad = [(a, album_name(a), b) for a, b in cases if album_name(a) != b]
check("album names: the Python cleaner agrees with the shared cases (the JS twin is tested by album_name_smoke)", not bad, str(bad))
check("the toast shows the album without its pressing", n.album_line("Discovery (2001 UK Pressing)", 2001) == "Discovery (2001)")
check("one_line: collapses whitespace and shortens with an ellipsis", n.one_line("a  b\nc", 10) == "a b c" and n.one_line("x" * 80, 10) == "x" * 9 + "\u2026")

check("the toast's two fonts ship with the app, with their licences", all((n.FONT_DIR / f).is_file() for f in n.FONT_FILES) and (n.FONT_DIR / "LICENSE-BarlowCondensed.txt").is_file() and (n.FONT_DIR / "LICENSE-IBMPlexMono.txt").is_file())
check("the toast's accent is the app's amber", n.ACCENT == "#e8a33d")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from app.routes import now_playing as r  # noqa: E402

app = FastAPI()
app.include_router(r.router)
local = TestClient(app, client=("127.0.0.1", 50000))
remote = TestClient(app, client=("192.168.1.20", 50000))

check("a browser on another machine is refused (test)", remote.post("/api/now-playing/test").status_code == 403)
check("a browser on another machine is refused (toast)", remote.post("/api/now-playing/toast", json={"track_id": "1"}).status_code == 403)
s = remote.get("/api/now-playing/status").json()
check("status from another machine: not supported, with a reason", s["supported"] is False and s["reason"])

calls = []
n.show = lambda title, album, year, artist, image: (calls.append((title, album, year, artist, image)) or (True, ""))
r.now_playing_toast.show = n.show
r.now_playing_toast.support = lambda: (True, "")
check("status from this PC: supported when the module is", local.get("/api/now-playing/status").json() == {"supported": True, "reason": ""})
check("test toast is queued", local.post("/api/now-playing/test").status_code == 200 and calls[-1][0] == "Test toast")

r.navidrome_reader.get_track_by_id = lambda cfg, tid: {"track": "One More Time", "album": "Discovery", "year": 2001, "artist": "Daft Punk", "cover_art": "al-1"} if tid == "7" else None
r.navidrome_client.get_cover_art = lambda *a, **k: (b"IMG", "image/jpeg")
r.load_config = lambda: {}
ok = local.post("/api/now-playing/toast", json={"track_id": "7"})
check("track toast carries title, album, year, artist and the cover", ok.status_code == 200 and calls[-1] == ("One More Time", "Discovery", 2001, "Daft Punk", b"IMG"), str(calls[-1]))
check("an unknown track is a 404", local.post("/api/now-playing/toast", json={"track_id": "9"}).status_code == 404)


def no_cover(*a, **k):
    raise r.navidrome_client.NavidromeError("none")


r.navidrome_client.get_cover_art = no_cover
local.post("/api/now-playing/toast", json={"track_id": "7"})
check("no cover: the toast is still shown, without an image", calls[-1][4] is None)

r.now_playing_toast.show = lambda *a, **k: (False, "not here")
check("an unsupported system is a 501 with the reason", local.post("/api/now-playing/test").status_code == 501)

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
