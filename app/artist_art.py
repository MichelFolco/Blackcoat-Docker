"""Artist images stored in the artist's folder in the library (Jellyfin / Kodi naming): picture, backdrops, banner,
logo, thumb and clearart, plus any other .webp file (extras). Used by the artist detail screen; the screen keeps its normal layout when there are none.

Finding the folder: the library path is built from the album artist (`$albumartist/$year - $album/...`), so the
artist's folder is the directory above the albums whose name matches the artist. Names are compared by their letters
and digits only, since the path template replaces characters a file name cannot hold. No match, no images: a
directory above the albums that does not carry the artist's name may be an album folder, whose `folder.jpg` is a cover.

Files are never taken from a request: the detail response lists URLs, and the file route looks the folder up again
and serves only a file that the scan found there.
"""
from __future__ import annotations

import os
import random
import re
import threading
import time
from typing import Dict, List, Optional

from . import navidrome_reader

EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp", ".gif")
# kind -> file name stems (case-insensitive; an optional number may follow: backdrop2, fanart-3)
NAMES = {
    "primary": ("folder", "poster", "cover", "default", "artist"),
    "backdrop": ("backdrop", "fanart", "background", "art"),
    "banner": ("banner",),
    "logo": ("logo", "clearlogo"),
    "thumb": ("thumb", "landscape"),
    "clearart": ("clearart",),
}
BACKDROP_FOLDERS = ("backdrops", "extrafanart", "fanart")
SINGLE_KINDS = ("primary", "banner", "logo", "thumb", "clearart")
# Any other .webp file directly in the artist's folder (whatever its name) is an "extra" picture: shown with the rest.
EXTRA_EXTENSIONS = (".webp",)
_CACHE_TTL = 30.0
_cache: Dict[str, tuple] = {}
_lock = threading.Lock()


def _letters(text: str) -> str:
    return re.sub(r"[\W_]+", "", (text or "").casefold())


def _number(stem: str, name: str) -> Optional[int]:
    """Position in a numbered series (backdrop -> 0, backdrop3 -> 3); None when `stem` is not that name."""
    m = re.fullmatch(re.escape(name) + r"(?:[-_ ]?(\d+))?", stem)
    return None if m is None else int(m.group(1) or 0)


def artist_dir(music_root: str, artist: str, track_paths: List[str]) -> Optional[str]:
    """The folder the artist's tracks agree on; failing that, the matching folder in the library root."""
    found = _dir_from_tracks(music_root, artist, track_paths)
    want = _letters(artist)
    if found or not (music_root and want):
        return found
    root = os.path.realpath(music_root)
    try:
        names = sorted(os.listdir(root))
    except OSError:
        return None
    return next((os.path.join(root, n) for n in names
                 if _letters(n) == want and os.path.isdir(os.path.join(root, n))), None)


def _dir_from_tracks(music_root: str, artist: str, track_paths: List[str]) -> Optional[str]:
    """The artist's folder: the first folder on the way down to the tracks whose name matches the artist."""
    if not (music_root and artist and track_paths):
        return None
    root = os.path.realpath(music_root)
    want = _letters(artist)
    found: Optional[str] = None
    for rel in track_paths:
        try:
            absolute = navidrome_reader._resolve_path(music_root, rel)
        except navidrome_reader.NavidromeReaderError:
            return None
        parts = os.path.relpath(os.path.dirname(os.path.realpath(absolute)), root).split(os.sep)
        if parts and parts[0] == os.pardir:
            return None                     # outside the library: never read there
        hit = next((i for i, p in enumerate(parts) if want and _letters(p) == want), None)
        if hit is None:
            return None
        candidate = os.path.join(root, *parts[: hit + 1])
        if found is not None and found != candidate:
            return None                     # tracks of one artist under two folders: ambiguous
        found = candidate
    return found if found and os.path.isdir(found) else None


def _scan(folder: str) -> dict:
    """Image files in the artist's folder, by kind (backdrops sorted by number, then name)."""
    out: dict = {k: None for k in SINGLE_KINDS}
    out["logo"], out["banner"] = [], []     # several allowed: one is shown at random
    out["backdrop"] = []
    out["extra"] = []
    try:
        entries = sorted(os.listdir(folder), key=str.lower)
    except OSError:
        return out
    numbered: List[tuple] = []
    for name in entries:
        stem, ext = os.path.splitext(name)
        full = os.path.join(folder, name)
        if ext.lower() not in EXTENSIONS or not os.path.isfile(full):
            continue
        low = stem.casefold()
        for kind, stems in NAMES.items():
            nums = [n for n in (_number(low, s) for s in stems) if n is not None]
            if not nums:
                continue
            if kind == "backdrop":
                numbered.append((nums[0], name.lower(), full))
            elif kind in ("logo", "banner"):
                out[kind].append(full)
            elif out[kind] is None:
                out[kind] = full
            break
        else:
            out["extra"].append(full)       # any other image filename/extension is still a picture of the artist
    for sub in BACKDROP_FOLDERS:
        sub_dir = os.path.join(folder, sub)
        if os.path.isdir(sub_dir):
            try:
                for name in sorted(os.listdir(sub_dir), key=str.lower):
                    if os.path.splitext(name)[1].lower() in EXTENSIONS and os.path.isfile(os.path.join(sub_dir, name)):
                        numbered.append((10_000, f"{sub}/{name.lower()}", os.path.join(sub_dir, name)))
            except OSError:
                pass
    out["backdrop"] = [p for _, _, p in sorted(numbered)]
    return out


def find(config: dict, artist: str) -> Optional[dict]:
    """{primary, backdrop: [..], banner, logo, thumb, clearart} as absolute paths, or None when the artist has no
    folder or no images in it. Cached for a short while per artist."""
    key = (artist or "").casefold()
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < _CACHE_TTL:
            return hit[1]
    try:
        folder = artist_dir(config.get("music_root", ""), artist, navidrome_reader.get_artist_paths(config, artist))
    except navidrome_reader.NavidromeReaderError:
        folder = None
    result = None
    if folder:
        scanned = _scan(folder)
        if scanned["backdrop"] or scanned["extra"] or any(scanned[k] for k in SINGLE_KINDS):
            result = scanned
    with _lock:
        _cache[key] = (now, result)
    return result


def file_for(config: dict, artist: str, kind: str, n: int = 0) -> Optional[str]:
    art = find(config, artist)
    if not art:
        return None
    if kind in ("backdrop", "extra", "logo", "banner"):
        files = art[kind]
        return files[n] if 0 <= n < len(files) else None
    return art.get(kind) if kind in SINGLE_KINDS else None


def describe(config: dict, artist: str, url_for) -> Optional[dict]:
    """What the detail screen gets: a URL per image. `url_for(kind, n, version)` builds it; the version (file
    modification time) changes when a file is replaced so browsers do not keep the old one."""
    art = find(config, artist)
    if not art:
        return None

    def url(kind: str, n: int, path: str) -> str:
        try:
            version = int(os.path.getmtime(path))
        except OSError:
            version = 0
        return url_for(kind, n, version)

    return {
        **{k: (url(k, 0, art[k]) if art[k] else None) for k in SINGLE_KINDS if k not in ("logo", "banner")},
        **{k: (url(k, *random.choice(list(enumerate(art[k])))) if art[k] else None) for k in ("logo", "banner")},
        "backdrops": [url("backdrop", i, p) for i, p in enumerate(art["backdrop"])],
        "logos": [url("logo", i, p) for i, p in enumerate(art["logo"])],
        "banners": [url("banner", i, p) for i, p in enumerate(art["banner"])],
        "extras": [url("extra", i, p) for i, p in enumerate(art["extra"])],
    }


def clear_cache() -> None:
    with _lock:
        _cache.clear()
