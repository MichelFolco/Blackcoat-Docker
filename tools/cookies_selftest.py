#!/usr/bin/env python3
"""YouTube login for age-restricted tracks (app/downloads/cookies.py): finding browser profiles, telling whether they
are signed in, choosing a source, the uploaded cookies.txt, hints on failures and the API. Temp folders only.

Run:  python tools/cookies_selftest.py
"""
from __future__ import annotations

import os
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

tmp = tempfile.mkdtemp()
os.environ["GM_DOWNLOADS_DATA_DIR"] = tmp

from app.downloads import cookies as ck  # noqa: E402
from app.downloads import settings  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


def profile(root, name, cookie_names, age=0):
    d = Path(root) / name
    d.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(d / "cookies.sqlite")
    con.execute("CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, name TEXT, value TEXT, host TEXT)")
    for n, host in cookie_names:
        con.execute("INSERT INTO moz_cookies (name, value, host) VALUES (?, 'x', ?)", (n, host))
    con.commit()
    con.close()
    t = time.time() - age
    os.utime(d / "cookies.sqlite", (t, t))
    return str(d)


roots = {"firefox": [str(Path(tmp) / "ff")], "waterfox": [str(Path(tmp) / "wf")], "librewolf": [str(Path(tmp) / "lw")]}
ck.profile_roots = lambda: roots
ff_out = profile(roots["firefox"][0], "abc.default-release", [("PREF", ".mozilla.org")], age=500)
wf_in = profile(roots["waterfox"][0], "xyz.default", [("SAPISID", ".youtube.com"), ("x", ".example.com")], age=100)
ff_in = profile(roots["firefox"][0], "def.work", [("__Secure-3PSID", ".youtube.com")], age=1000)
lw_other = profile(roots["librewolf"][0], "q.default", [("SAPISID", ".notyoutube.org")], age=10)
(Path(roots["firefox"][0]) / "not-a-profile").mkdir()

found = ck.discover_profiles(refresh=True)
by = {p["path"]: p for p in found}
check("profiles found in every browser's folder, none for a folder without cookies.sqlite", len(found) == 4 and ff_in in by and wf_in in by, [p["name"] for p in found])
check("newest cookie database first", found[0]["path"] == lw_other and found[1]["path"] == wf_in, [p["name"] for p in found])
check("signed in to YouTube detected", by[wf_in]["logged_in"] is True and by[ff_in]["logged_in"] is True)
check("not signed in detected; other sites' cookies do not count", by[ff_out]["logged_in"] is False and by[lw_other]["logged_in"] is False)
check("an unreadable database gives None, not an error", ck.youtube_login(str(Path(tmp) / "nothing")) is None)

# ── choosing the source
settings.set_cookie_settings({"cookie_mode": "auto"})
r = ck.resolve()
check("auto: the most recently used profile that is signed in", r["kind"] == "browser" and r["opts"]["cookiesfrombrowser"] == ("firefox", wf_in, None, None) and "Waterfox" in r["label"], r)
check("Waterfox goes to yt-dlp as a Firefox profile folder", r["opts"]["cookiesfrombrowser"][0] == "firefox")
settings.set_cookie_settings({"cookie_mode": "browser", "cookie_browser": "firefox", "cookie_profile": ff_in})
r = ck.resolve()
check("browser: the named profile", r["opts"]["cookiesfrombrowser"] == ("firefox", ff_in, None, None) and r["kind"] == "browser", r)
settings.set_cookie_settings({"cookie_mode": "browser", "cookie_browser": "waterfox", "cookie_profile": ""})
check("Waterfox without a profile picks its newest one", ck.resolve()["opts"]["cookiesfrombrowser"][1] == wf_in)
settings.set_cookie_settings({"cookie_mode": "browser", "cookie_browser": "zen", "cookie_profile": ""})
check("a Firefox-family browser with no profile found gives no cookies", ck.resolve()["kind"] == "none")
settings.set_cookie_settings({"cookie_mode": "browser", "cookie_browser": "brave", "cookie_profile": "Profile 2"})
check("Chromium-family browsers are passed by name", ck.resolve()["opts"]["cookiesfrombrowser"] == ("brave", "Profile 2", None, None))
settings.set_cookie_settings({"cookie_mode": "off"})
check("off: nothing", ck.resolve()["opts"] == {})
settings.set_cookie_settings({"cookie_mode": "bogus"})
check("an unknown mode is ignored", settings.get_cookie_settings()["cookie_mode"] == "off")

# ── the uploaded cookies.txt
GOOD = "\n".join([".youtube.com\tTRUE\t/\tTRUE\t2000000000\tSAPISID\tabc", "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t2000000000\tLOGIN_INFO\tdef", ".example.com\tTRUE\t/\tFALSE\t0\tk\tv"])
info = ck.parse_cookie_text(GOOD.replace("\n", "\r\n"))
check("cookies.txt accepted: counted, login seen, header added, line endings normalised", (info["cookies"], info["youtube"], info["login"]) == (3, 2, True) and info["text"].startswith("# Netscape HTTP Cookie File\n") and "\r" not in info["text"], info)
for bad, why in (("", "empty"), ("just some text\nmore text", "no tab fields"), (".example.com\tTRUE\t/\tFALSE\t0\tk\tv", "no youtube cookies"), ("x" * 3_000_000, "too large")):
    try:
        ck.parse_cookie_text(bad)
        check(f"rejected: {why}", False)
    except ValueError:
        check(f"rejected: {why}", True)
check("a file with YouTube cookies but no login is accepted and says so", ck.parse_cookie_text(".youtube.com\tTRUE\t/\tTRUE\t0\tPREF\tx")["login"] is False)
check("no file yet", ck.file_status()["present"] is False)
st = ck.save_cookie_file(GOOD)
check("saved in the data folder, readable back", st["present"] and st["youtube"] == 2 and st["login"] and os.path.dirname(st["path"]) == tmp, st)
settings.set_cookie_settings({"cookie_mode": "file"})
r = ck.resolve()
check("file mode uses it", r["kind"] == "file" and r["opts"] == {"cookiefile": ck.COOKIE_FILE}, r)
settings.set_cookie_settings({"cookie_mode": "auto"})
ck._profiles_cache = (0.0, [])
roots["waterfox"], roots["firefox"], roots["librewolf"] = [], [], []
check("auto falls back to the uploaded file when no browser is signed in", ck.resolve()["kind"] == "file")
check("test: the file loads and holds a login", ck.test_source()["ok"] is True, ck.test_source())
ck.delete_cookie_file()
check("removed", ck.file_status()["present"] is False and ck.resolve()["kind"] in ("none", "file"))
legacy_before = os.path.isfile(ck.LEGACY_COOKIE_FILE)
check("test with no source explains what to do", legacy_before or "Sign in to YouTube" in ck.test_source()["error"])

# ── hints on failures
none = {"kind": "none", "label": ""}
using = {"kind": "browser", "label": "Waterfox (xyz.default)"}
check("age error with no login set up points to Settings", "Settings > Downloads" in ck.age_hint("ERROR: Sign in to confirm your age", none))
check("age error with a login in use says it may have expired", "may have expired" in ck.age_hint("This video may be inappropriate for some users.", using) and "Waterfox" in ck.age_hint("age-restricted", using))
check("other errors get no hint", ck.age_hint("HTTP Error 404", none) == "" and ck.age_hint("", none) == "")

check("the video id is read from a yt-dlp error line", ck.age_video_id("ERROR: [youtube] Zx_ZTxDPXIk: Sign in to confirm your age") == "Zx_ZTxDPXIk" and ck.age_video_id("HTTP Error 404") is None)
check("a rejected login gets its own hint when one is in use, none when not", "private window" in ck.age_hint("[youtube] Zx_ZTxDPXIk: The page needs to be reloaded.", using) and ck.age_hint("The page needs to be reloaded.", none) == "")
settings.set_cookie_settings({"cookie_mode": "off"})
check("age error with the login turned off says so", "turned off" in ck.age_hint("Sign in to confirm your age", none))

# ── the login is a second attempt: downloads and previews run without it first
import yt_dlp  # noqa: E402
from app.downloads.job_manager import JobManager  # noqa: E402

REAL_YDL = yt_dlp.YoutubeDL
IDS = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"]


class FakeYDL:
    built = []
    refuse_without_login = True

    def __init__(self, opts):
        self.opts = opts
        FakeYDL.built.append(opts)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    @property
    def has_login(self):
        return "cookiefile" in self.opts or "cookiesfrombrowser" in self.opts

    def extract_info(self, url, download=False):
        if "watch?v=" in url and FakeYDL.refuse_without_login and not self.has_login:
            raise yt_dlp.utils.DownloadError("ERROR: [youtube] aaaaaaaaaaa: Sign in to confirm your age")
        return {"_type": "playlist", "title": "Album - Artist", "uploader": "Artist", "playlist_count": 3,
                "entries": [{"id": i, "title": f"T{n}"} for n, i in enumerate(IDS)]}

    def add_post_processor(self, pp, when=None):
        self.__dict__.setdefault("pps", []).append(pp)

    def download(self, urls):
        wanted = self.opts.get("playlist_items")
        indexes = [int(x) for x in wanted.split(",")] if wanted else [1, 2, 3]
        for n in indexes:
            if FakeYDL.refuse_without_login and not self.has_login and n == 2:
                self.opts["logger"].error("ERROR: [youtube] bbbbbbbbbbb: Sign in to confirm your age")
                continue
            for pp in self.__dict__.get("pps", []):
                pp.run({"title": f"T{n}", "playlist_index": n, "filepath": ""})


class Loop:
    def call_soon_threadsafe(self, fn):
        pass


def run_download(mode):
    ck.save_cookie_file(GOOD)
    settings.set_cookie_settings({"cookie_mode": mode})
    FakeYDL.built = []
    jm = JobManager()
    jm.jobs["j"] = {"id": "j"}
    jm._download_sync("j", "https://www.youtube.com/playlist?list=OLAK5uy_xyz", tmp, Loop(), {"artist": "Artist", "album": "Album"})
    return jm.jobs["j"], [b for b in FakeYDL.built if "outtmpl" in b]


yt_dlp.YoutubeDL = FakeYDL
job, passes = run_download("file")
check("download: the first pass has no login", len(passes) == 2 and "cookiefile" not in passes[0] and "playlist_items" not in passes[0], passes)
check("download: the second pass has the login and only the refused track", "cookiefile" in passes[1] and passes[1].get("playlist_items") == "2", passes[-1:])
check("download: all tracks done, nothing reported skipped", job.get("phase") == "complete" and not job.get("error_msg"), job)
job, passes = run_download("off")
check("download with the login off: one pass, the refused track is skipped and the hint says why", len(passes) == 1 and job.get("phase") == "partial" and "turned off" in job.get("error_msg", ""), (len(passes), job))
FakeYDL.built = []
settings.set_cookie_settings({"cookie_mode": "file"})
d = JobManager.fetch_details("https://www.youtube.com/watch?v=aaaaaaaaaaa")
check("preview: an age-refused link is read again with the login", len(FakeYDL.built) == 2 and "cookiefile" not in FakeYDL.built[0] and "cookiefile" in FakeYDL.built[1] and d["track_count"] == 3, FakeYDL.built)
FakeYDL.built = []
JobManager.fetch_details("https://www.youtube.com/playlist?list=PLx")
check("preview: a link that needs no login is read once, without it", len(FakeYDL.built) == 1 and "cookiefile" not in FakeYDL.built[0], FakeYDL.built)
yt_dlp.YoutubeDL = REAL_YDL
ck.delete_cookie_file()
settings.set_cookie_settings({"cookie_mode": "auto"})

# ── the API
from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402

http = TestClient(app)
settings.set_cookie_settings({"cookie_mode": "auto", "cookie_browser": "firefox", "cookie_profile": ""})
r = http.get("/api/downloads/cookies", params={"refresh": "true"})
body = r.json()
check("GET /cookies: settings, profiles, browsers, file and what is in use", r.status_code == 200 and {"cookie_mode", "profiles", "browsers", "file", "active", "platform"} <= set(body), list(body))
check("POST /cookies/settings", http.post("/api/downloads/cookies/settings", json={"cookie_mode": "browser", "cookie_browser": "waterfox"}).json()["cookie_mode"] == "browser")
check("bad mode is a 400", http.post("/api/downloads/cookies/settings", json={"cookie_mode": "nope"}).status_code == 400)
check("bad browser is a 400", http.post("/api/downloads/cookies/settings", json={"cookie_browser": "netscape"}).status_code == 400)
r = http.post("/api/downloads/cookies/file", json={"text": GOOD})
check("POST /cookies/file", r.status_code == 200 and r.json()["file"]["present"])
check("bad file is a 400 with the reason", "youtube.com" in http.post("/api/downloads/cookies/file", json={"text": ".a.com\tT\t/\tF\t0\tk\tv"}).json()["detail"])
check("DELETE /cookies/file", http.delete("/api/downloads/cookies/file").json()["file"]["present"] is False)
check("POST /cookies/test", set(http.post("/api/downloads/cookies/test").json()) >= {"ok", "source", "error"})

print("\nAll cookie checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
