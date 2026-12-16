"""Empty folders left behind in a download folder.

beets moves the files of an album out of the download folder but leaves the album's folder (and the "Artist" folder above it)
standing. This removes folders that hold nothing, deepest first. The folder given as `root` itself always stays.

A folder counts as empty when it has no files and no folders, or only system junk (Thumbs.db, .DS_Store, desktop.ini):
anything else (a cover, a log, audio that was not matched) is left alone.
"""
from __future__ import annotations

import os
import shutil

JUNK = {"thumbs.db", ".ds_store", "desktop.ini"}


def prune_empty_dirs(root: str) -> list[str]:
    """Removes the empty folders under `root`; returns what was removed (paths). Never raises for a missing root."""
    if not root or not os.path.isdir(root):
        return []
    root_real = os.path.realpath(root)
    removed: list[str] = []
    for dirpath, _dirs, _files in os.walk(root, topdown=False):
        if os.path.realpath(dirpath) == root_real or os.path.islink(dirpath):
            continue
        try:
            names = os.listdir(dirpath)
        except OSError:
            continue
        if any(n.lower() not in JUNK for n in names):
            continue
        try:
            for n in names:
                os.remove(os.path.join(dirpath, n))
            os.rmdir(dirpath)
            removed.append(dirpath)
        except OSError:
            continue                    # in use, or not ours to remove: leave it
    return removed


# ── NO MATCH: a folder whose tracks are all gone goes, whatever else is in it ────────────────────────────────────
#
# Unlike prune_empty_dirs, these remove a folder that still holds lyrics, covers, .nfo files and the like, but only a folder
# that held audio a moment ago and holds none now, so a folder the user simply dropped there without tracks is never touched.

def _has_audio(path: str, exts: tuple) -> bool:
    for _cur, _dirs, files in os.walk(path):
        if any(f.lower().endswith(exts) for f in files):
            return True
    return False


def audio_dirs(root: str, exts: tuple) -> set[str]:
    """Every folder under `root` (not `root` itself) with at least one audio file somewhere beneath it, as real paths."""
    found: set[str] = set()
    if not root or not os.path.isdir(root):
        return found
    root_real = os.path.realpath(root)
    for cur, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not os.path.islink(os.path.join(cur, d))]
        if any(f.lower().endswith(exts) for f in files):
            d = os.path.realpath(cur)
            while d != root_real and d.startswith(root_real + os.sep):
                found.add(d)
                d = os.path.dirname(d)
    return found


def _remove_tree(path: str, root_real: str) -> bool:
    real = os.path.realpath(path)
    if real == root_real or not real.startswith(root_real + os.sep) or os.path.islink(path) or not os.path.isdir(path):
        return False
    try:
        shutil.rmtree(path)
        return True
    except OSError:
        return False                    # in use, or not ours to remove: leave it


def prune_emptied(root: str, before: set[str], exts: tuple) -> list[str]:
    """Removes each folder in `before` (see audio_dirs, taken before the tracks moved) that no longer has any audio beneath it,
    deepest first, with everything else it holds. Returns the removed paths."""
    if not root or not os.path.isdir(root):
        return []
    root_real = os.path.realpath(root)
    removed: list[str] = []
    for d in sorted(before, key=len, reverse=True):
        if os.path.isdir(d) and not _has_audio(d, exts) and _remove_tree(d, root_real):
            removed.append(d)
    return removed


def prune_audioless_ancestors(root: str, start: str, exts: tuple) -> list[str]:
    """After the folder `start` has left (or been deleted), removes its parents up to `root` while they hold no audio. Stops at
    the first parent that still has some."""
    removed: list[str] = []
    if not root or not os.path.isdir(root):
        return removed
    root_real = os.path.realpath(root)
    cur = os.path.dirname(os.path.realpath(start))
    while cur != root_real and cur.startswith(root_real + os.sep):
        if _has_audio(cur, exts) or not _remove_tree(cur, root_real):
            break
        removed.append(cur)
        cur = os.path.dirname(cur)
    return removed
