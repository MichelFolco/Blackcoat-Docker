#!/usr/bin/env python3
"""Downloads: empty folders are removed after beets moves files out (app/downloads/emptydirs.py), and "Clear finished"
removes only the downloads beets matched (JobManager.clear_completed). Temporary folders only.

Run:  python tools/downloads_cleanup_selftest.py
"""
from __future__ import annotations

import asyncio
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.downloads import emptydirs, job_manager, storage  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


# ---- empty folders
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    (root / "Artist" / "Album One").mkdir(parents=True)                 # emptied by beets: Artist/Album One
    (root / "Artist" / "Album Two").mkdir(parents=True)
    (root / "Artist" / "Album Two" / "01 song.mp3").write_bytes(b"x")   # still has a file
    (root / "Other" / "Disc").mkdir(parents=True)
    (root / "Other" / "Disc" / "Thumbs.db").write_bytes(b"x")           # only system junk
    (root / "Covers").mkdir()
    (root / "Covers" / "cover.jpg").write_bytes(b"x")                   # not junk: stays
    (root / "loose.mp3").write_bytes(b"x")
    removed = emptydirs.prune_empty_dirs(str(root))
    check("an emptied album folder is removed", not (root / "Artist" / "Album One").exists())
    check("a folder that still holds a file stays", (root / "Artist" / "Album Two" / "01 song.mp3").exists())
    check("a folder holding only system junk goes", not (root / "Other").exists(), removed)
    check("a folder with a cover stays", (root / "Covers" / "cover.jpg").exists())
    check("the root and loose files stay", root.exists() and (root / "loose.mp3").exists())
    check("a second run finds nothing more", emptydirs.prune_empty_dirs(str(root)) == [])
    check("a missing folder is fine", emptydirs.prune_empty_dirs(str(root / "nope")) == [] and emptydirs.prune_empty_dirs("") == [])
    (root / "Artist" / "Album Two" / "01 song.mp3").unlink()
    emptydirs.prune_empty_dirs(str(root))
    check("a parent emptied in the same sweep goes too", not (root / "Artist").exists())


# ---- NO MATCH: a folder whose tracks all left goes with its lyrics and covers; only folders that held audio before
EXTS = (".mp3", ".flac")
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp) / "NO MATCH"
    for rel in ("Band/Album A/01.mp3", "Band/Album A/lyrics.txt", "Band/Album A/cover.jpg", "Band/Album B/01.flac", "Band/band.jpg", "Solo/Single/01.mp3", "Solo/Single/notes.nfo", "Dropped/readme.txt"):
        f = root / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b"x")
    before = emptydirs.audio_dirs(str(root), EXTS)
    check("audio_dirs lists the folders with tracks beneath, not the root or audio-free ones",
          {Path(d).relative_to(Path(root).resolve()).as_posix() for d in before} == {"Band", "Band/Album A", "Band/Album B", "Solo", "Solo/Single"})
    (root / "Band/Album A/01.mp3").unlink()                       # Album A's only track leaves
    (root / "Solo/Single/01.mp3").unlink()                       # so does Single's
    removed = emptydirs.prune_emptied(str(root), before, EXTS)
    check("an emptied folder is deleted with its lyrics and cover", not (root / "Band/Album A").exists() and not (root / "Solo/Single").exists())
    check("its parent goes too when no track is left beneath, even with other files in it", not (root / "Solo").exists())
    check("a parent that still has tracks stays, with its own files", (root / "Band/Album B/01.flac").exists() and (root / "Band/band.jpg").exists())
    check("a folder that never held audio is left alone", (root / "Dropped/readme.txt").exists())
    check("the root stays and the removed list names the folders", root.exists() and len(removed) == 3, str(removed))
    shutil.rmtree(root / "Band/Album B")
    emptydirs.prune_emptied(str(root), before, EXTS)
    check("the last track leaving takes the artist folder with it", not (root / "Band").exists())

    # a whole folder moved out (library_ops.prepare_move / delete_folder): its parents go once no audio remains
    for rel in ("Act/Disc 1/01.mp3", "Act/artist.jpg", "Keep/Disc/01.mp3", "Keep/Other/02.mp3"):
        f = root / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b"x")
    shutil.rmtree(root / "Act/Disc 1")
    gone = emptydirs.prune_audioless_ancestors(str(root), str(root / "Act/Disc 1"), EXTS)
    check("moved-out folder: the artist folder with only a cover left is deleted", not (root / "Act").exists() and len(gone) == 1)
    shutil.rmtree(root / "Keep/Disc")
    emptydirs.prune_audioless_ancestors(str(root), str(root / "Keep/Disc"), EXTS)
    check("moved-out folder: a parent that still has tracks stays", (root / "Keep/Other/02.mp3").exists())


# ---- Clear finished: only what beets matched
class Conn:
    def __init__(self):
        self.sent = []

    async def broadcast(self, msg):
        self.sent.append(msg)


deleted = []
storage.delete_jobs_from_history = lambda ids: deleted.append(set(ids))
jm = job_manager.JobManager.__new__(job_manager.JobManager)
jm.connections = Conn()
jm.jobs = {
    "m": {"phase": "complete", "beets": {"status": "matched"}},
    "i": {"phase": "complete", "beets": {"status": "imported"}},
    "r": {"phase": "complete", "beets": {"status": "reviewed"}},
    "n": {"phase": "complete", "beets": {"status": "no_match"}},
    "u": {"phase": "complete", "beets": {"status": "unresolved"}},
    "d": {"phase": "complete", "beets": {"status": "duplicate"}},
    "w": {"phase": "complete", "beets": {"status": "waiting"}},
    "x": {"phase": "complete"},
    "e": {"phase": "error", "beets": {"status": "matched"}},
    "p": {"phase": "downloading"},
}
asyncio.run(jm.clear_completed())
check("matched, imported and reviewed downloads are cleared", not ({"m", "i", "r"} & set(jm.jobs)), sorted(jm.jobs))
check("unmatched, duplicate, waiting, failed and running ones stay", {"n", "u", "d", "w", "x", "e", "p"} <= set(jm.jobs), sorted(jm.jobs))
check("the history forgets exactly the cleared ones", deleted == [{"m", "i", "r"}], deleted)

print("\nAll downloads cleanup checks passed." if not failures else f"\n{len(failures)} FAILED: {failures}")
sys.exit(1 if failures else 0)
