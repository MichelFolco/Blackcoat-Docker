#!/usr/bin/env python3
"""Leftover sweep after the quiet import (app/downloads/beets_runner.py): audio beets skipped is moved to NO MATCH.

Run:  python tools/sweep_selftest.py   (temp folders only)
"""
from __future__ import annotations

import os
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.downloads import beets_runner as br  # noqa: E402
from app.downloads import skip_notes  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  [{detail}]" if detail and not ok else ""))
    if not ok:
        failures.append(name)


def touch(path, age=3600):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Path(path).write_bytes(b"x")
    t = time.time() - age
    os.utime(path, (t, t))


# What beets prints in quiet mode -> why a folder was skipped (the first run's output, as BeetMatchFilter sees it)
f = br.BeetMatchFilter()
out = []
for line in [
    "D:\\dl\\Dup Album (9 items)", "", "  Match (97.5%):", "  Dup Artist - Dup Album",
    "  MusicBrainz, CD, 2020, US, None, [none], None", "  https://musicbrainz.org/release/abc",
    "This album is already in the library!", "Skipping.",
    "D:\\dl\\Weak Album (5 items)", "", "  Match (61.2%):", "  Someone - Weak Album", "  Beatport, Digital Media, 2019, None, None, [none], None",
    "Skipping.",
    "D:\\dl\\Plain (3 items)", "Skipping.",
    "D:\\dl\\Asis (3 items)", "Importing as-is.",
]:
    out += f.feed(line)
ev = {e["path"]: e for e in f.events}
check("duplicate recognised, labelled in the output", ev["D:\\dl\\Dup Album"]["reason"] == "duplicate" and "Skipped (already in library): D:\\dl\\Dup Album" in out, out)
check("the match beets printed is kept for the duplicate", ev["D:\\dl\\Dup Album"]["match"] == {"pct": 97.5, "title": "Dup Artist - Dup Album", "source": "MusicBrainz, CD, 2020, US, None, [none], None"}, ev["D:\\dl\\Dup Album"]["match"])
check("weak match recognised, with its match", ev["D:\\dl\\Weak Album"]["reason"] == "weak" and ev["D:\\dl\\Weak Album"]["match"]["pct"] == 61.2)
check("a skip with no match printed has no match", ev["D:\\dl\\Plain"]["reason"] == "weak" and ev["D:\\dl\\Plain"]["match"] is None)
check("the duplicate flag does not leak into the next folder", ev["D:\\dl\\Weak Album"]["reason"] != "duplicate")
check("as-is imports are events too", ev["D:\\dl\\Asis"]["reason"] == "asis")
check("every Skipped line counts as skipped", sum(1 for l in out if l.startswith("Skipped (")) == 3)

with tempfile.TemporaryDirectory() as tmp:
    root, nm = os.path.join(tmp, "dl"), os.path.join(tmp, "lib", "_NO MATCH")
    touch(os.path.join(root, "Artist - Album", "01 a.mp3"))
    touch(os.path.join(root, "Artist - Album", "cover.jpg"))
    touch(os.path.join(root, "Pack", "Disc 1", "01 b.flac"))
    touch(os.path.join(root, "single.mp3"))
    touch(os.path.join(root, "Fresh", "01 c.mp3"), age=5)          # still being written
    touch(os.path.join(root, "Notes", "readme.txt"))               # no audio: left alone
    os.makedirs(os.path.join(root, "Empty"))

    moved = br.sweep_leftovers(root, nm)
    lines = sorted(m["line"] for m in moved)
    check("album folder moved with its cover, structure kept", os.path.isfile(os.path.join(nm, "Artist - Album", "01 a.mp3")) and os.path.isfile(os.path.join(nm, "Artist - Album", "cover.jpg")))
    check("nested disc folder keeps its relative path", os.path.isfile(os.path.join(nm, "Pack", "Disc 1", "01 b.flac")))
    check("a file directly in the root is moved on its own", os.path.isfile(os.path.join(nm, "single.mp3")) and not os.path.exists(os.path.join(root, "single.mp3")))
    check("three items reported", len(moved) == 3, lines)
    check("source folders left empty are removed", not os.path.exists(os.path.join(root, "Artist - Album")) and not os.path.exists(os.path.join(root, "Pack", "Disc 1")))
    check("the import folder itself stays", os.path.isdir(root))
    check("a recently touched folder is left for the next run", os.path.isfile(os.path.join(root, "Fresh", "01 c.mp3")))
    check("folders without audio are left alone", os.path.isfile(os.path.join(root, "Notes", "readme.txt")))

    touch(os.path.join(root, "Artist - Album", "01 a.mp3"))
    br.sweep_leftovers(root, nm)
    check("a name clash gets a numbered folder, nothing is overwritten", os.path.isfile(os.path.join(nm, "Artist - Album (2)", "01 a.mp3")) and os.path.isfile(os.path.join(nm, "Artist - Album", "01 a.mp3")))

    skip_notes.PATH = os.path.join(tmp, "skip_notes.json")
    touch(os.path.join(root, "Dup Album", "01.mp3"))
    touch(os.path.join(root, "Mystery", "01.mp3"))
    events = [{"path": os.path.join(root, "Dup Album"), "reason": "duplicate", "match": {"pct": 97.5, "title": "T", "source": "S"}}]
    swept = br.sweep_leftovers(root, nm, events)
    why = {m["rel"] if "rel" in m else m["line"].rsplit(": ", 1)[-1]: m for m in swept}
    check("swept folder carries beets' reason and match", why["Dup Album"]["reason"] == "duplicate" and why["Dup Album"]["match"]["pct"] == 97.5, why)
    check("a folder beets never mentioned is 'silent'", why["Mystery"]["reason"] == "silent" and why["Mystery"]["match"] is None)
    check("reasons are counted", br._count_reasons(swept) == {"duplicate": 1, "silent": 1}, br._count_reasons(swept))
    notes = {n["rel"]: n for n in skip_notes.load()}
    check("notes are stored by destination path", os.path.normcase(notes["Dup Album"]["path"]) == os.path.normcase(os.path.join(nm, "Dup Album")) and notes["Dup Album"]["text"], notes)
    import shutil
    shutil.rmtree(os.path.join(nm, "Mystery"))
    check("a note disappears once its folder is gone", [n["rel"] for n in skip_notes.load()] == ["Dup Album"])
    check("a reason beets printed for a folder inside the swept one is found", br._reason_for(os.path.join(root, "Pack"), [{"path": os.path.join(root, "Pack", "Disc 1"), "reason": "weak", "match": None}])["reason"] == "weak")

    r = br.sweep_leftovers(root, "")
    check("no NO MATCH folder configured: nothing moves, the user is told", r and "note" in r[0] and os.path.isfile(os.path.join(root, "Fresh", "01 c.mp3")), r)
    r = br.sweep_leftovers(root, os.path.join(root, "nm"))
    check("a NO MATCH folder inside the import folder is refused", r and "error" in r[0], r)
    check("an empty or missing folder is a no-op", br.sweep_leftovers(os.path.join(tmp, "nope"), nm) == [])

    br.settings.get_scan_paths = lambda: {"auto_folder": root}
    br.settings.get_save_dir = lambda: os.path.join(tmp, "other")
    check("only the configured import folder qualifies for a sweep", br._is_import_folder(root) and not br._is_import_folder(os.path.join(tmp, "lib")))

print("\nAll sweep checks passed." if not failures else f"\n{len(failures)} failed: {failures}")
sys.exit(1 if failures else 0)
