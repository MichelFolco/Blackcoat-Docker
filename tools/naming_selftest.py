#!/usr/bin/env python3
"""Artist / album naming for downloads (app/downloads/naming.py) and the review preview.

Run:  python tools/naming_selftest.py   (no network: yt-dlp is replaced by a fake)
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.downloads import naming  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  [{detail}]" if detail and not ok else ""))
    if not ok:
        failures.append(name)


c = naming.clean_artist
check("Topic suffix removed", c("Daft Punk - Topic") == "Daft Punk")
check("en dash, em dash and case", c("Daft Punk \u2013 topic") == "Daft Punk" and c("Daft Punk \u2014 TOPIC") == "Daft Punk")
check("a name that merely contains Topic is kept", c("Topic") == "Topic" and c("The Topical Band") == "The Topical Band" and c("Topic Records") == "Topic Records")
check("an artist with a dash in the name is kept", c("Jay-Z - Topic") == "Jay-Z" and c("Blink-182") == "Blink-182")
check("repeated suffix and spacing", c("  Foo   Bar - Topic - Topic ") == "Foo Bar")
check("empty input", c("") == "" and c(None) == "")

a = naming.clean_album
check("release prefixes removed", a("Album - Discovery") == "Discovery" and a("Single - One More Time") == "One More Time" and a("EP - Homework") == "Homework")
check("a title that merely starts with the word is kept", a("Album of the Year") == "Album of the Year" and a("Epic") == "Epic")

album_playlist = {"_type": "playlist", "title": "Album - Discovery", "uploader": "Daft Punk - Topic",
                  "entries": [{"title": "One More Time", "uploader": "Daft Punk - Topic"}, {"title": "Aerodynamic"}]}
g = naming.guess(album_playlist)
check("album playlist from a Topic channel", (g["artist"], g["album"], g["kind"]) == ("Daft Punk", "Discovery", "playlist"), g)
check("the raw artist is kept for the dialog's note", g["raw_artist"] == "Daft Punk - Topic")

g = naming.guess({"_type": "playlist", "title": "Album - Discovery", "uploader": None, "entries": [{"uploader": "Daft Punk - Topic"}]})
check("artist taken from the first entry when the playlist has none", g["artist"] == "Daft Punk", g)

g = naming.guess({"_type": "playlist", "title": "Daft Punk - Discovery", "uploader": "Daft Punk - Topic", "entries": [{}]})
check("an 'Artist - Album' playlist title does not repeat the artist", (g["artist"], g["album"]) == ("Daft Punk", "Discovery"), g)

g = naming.guess({"_type": "playlist", "title": "Daft Punk - Discovery", "uploader": "", "entries": [{}]})
check("no uploader at all: artist read from an 'Artist - Album' title", (g["artist"], g["album"]) == ("Daft Punk", "Discovery"), g)

g = naming.guess({"title": "One More Time", "artist": "Daft Punk", "album": "Discovery", "uploader": "Daft Punk - Topic"})
check("single track: YouTube Music's artist and album win", (g["artist"], g["album"], g["kind"]) == ("Daft Punk", "Discovery", "track"), g)
g = naming.guess({"title": "Some Video", "uploader": "Channel - Topic"})
check("single track without metadata: cleaned uploader, title as album", (g["artist"], g["album"]) == ("Channel", "Some Video"), g)

check("track artist: reported artist wins", naming.track_artist({"artist": "Guest - Topic"}, "Album Artist") == "Guest")
check("track artist: several artists are joined", naming.track_artist({"artists": ["A", "B"]}, "X") == "A, B")
check("track artist: never the raw uploader", naming.track_artist({"uploader": "Foo - Topic"}, "Foo") == "Foo")

check("folder name", naming.folder_name("Daft Punk", "Discovery") == "Daft Punk - Discovery")
check("folder name drops characters Windows refuses", naming.folder_name("AC/DC", 'Who Made Who?') == "AC_DC - Who Made Who_")
check("folder name has no trailing dot", naming.folder_name("Artist", "Vol. 1...") == "Artist - Vol. 1")
check("folder name with only one part", naming.folder_name("", "Album") == "Album" and naming.folder_name("", "") == "Unknown")
check("percent signs survive yt-dlp templates", naming.outtmpl_escape("100% Pure") == "100%% Pure")

# the preview the review dialog uses
import yt_dlp  # noqa: E402
from app.downloads.job_manager import JobManager  # noqa: E402


class FakeYDL:
    seen = []

    def __init__(self, opts):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def extract_info(self, url, download=False):
        FakeYDL.seen.append(url)
        return album_playlist


yt_dlp.YoutubeDL = FakeYDL
d = JobManager.fetch_details("https://music.youtube.com/watch?v=abc&list=OLAK5uy_xyz")
check("preview: guessed names, count and titles", (d["artist"], d["album"], d["track_count"], d["tracks"]) == ("Daft Punk", "Discovery", 2, ["One More Time", "Aerodynamic"]), d)
check("preview: a watch link with a list id reads the whole playlist", FakeYDL.seen[-1] == "https://www.youtube.com/playlist?list=OLAK5uy_xyz", FakeYDL.seen)

# the download itself: folder name and the tags written to each file
import os  # noqa: E402
import tempfile  # noqa: E402


class FakeDownloadYDL(FakeYDL):
    opts_seen = []
    pps = []

    def __init__(self, opts):
        self.opts = opts
        FakeDownloadYDL.opts_seen.append(opts)

    def add_post_processor(self, pp, when=None):
        FakeDownloadYDL.pps.append(pp)

    def download(self, urls):
        track = {"title": "One More Time", "uploader": "Daft Punk - Topic", "playlist_index": 1, "filepath": self.opts["_file"]}
        for pp in FakeDownloadYDL.pps:
            pp.run(track)


def run_job(names):
    from mutagen.id3 import ID3
    with tempfile.TemporaryDirectory() as tmp:
        f = os.path.join(tmp, "01.mp3")
        Path(f).write_bytes(b"\x00" * 64)
        FakeDownloadYDL.opts_seen, FakeDownloadYDL.pps = [], []
        orig = FakeDownloadYDL.__init__

        def init(self, opts):
            if "outtmpl" in opts:
                opts = dict(opts, _file=f)
            orig(self, opts)
        FakeDownloadYDL.__init__ = init
        yt_dlp.YoutubeDL = FakeDownloadYDL
        jm = JobManager()
        jm.jobs["j"] = {"id": "j"}

        class Loop:
            def call_soon_threadsafe(self, fn):
                pass
        jm._download_sync("j", "https://music.youtube.com/playlist?list=OLAK5uy_xyz", tmp, Loop(), names)
        FakeDownloadYDL.__init__ = orig
        tags = ID3(f)
        dl_opts = [o for o in FakeDownloadYDL.opts_seen if "outtmpl" in o][0]
        folder = os.path.relpath(dl_opts["outtmpl"], tmp).split(os.sep)[0]
        return folder, {k: str(tags[k].text[0]) for k in ("TPE1", "TPE2", "TALB") if k in tags}


folder, tags = run_job({})
check("download: folder named from the cleaned artist and album", folder == "Daft Punk - Discovery", folder)
check("download: no 'Topic' in any tag", tags == {"TPE1": "Daft Punk", "TPE2": "Daft Punk", "TALB": "Discovery"}, tags)
folder, tags = run_job({"artist": "Daft Punk & Friends", "album": "Discovery (Deluxe) 100%"})
check("download: the names confirmed in the dialog win", folder == "Daft Punk & Friends - Discovery (Deluxe) 100%%" and tags["TPE2"] == "Daft Punk & Friends" and tags["TALB"] == "Discovery (Deluxe) 100%", (folder, tags))

print("\nAll naming checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
