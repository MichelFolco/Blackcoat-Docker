"""Working with files outside beets' automatic path: the NO MATCH folder browser, moving a folder into the library, the
duplicate lookup before a download and the hold-and-replace used by "Download and overwrite".

Rules this module keeps (each exists because the alternative loses files or corrupts beets' database):
- Every path from the client is RELATIVE to the NO MATCH folder and is resolved and checked to stay inside it
  (symlinks followed); the folder itself can never be moved or deleted from here.
- Nothing runs while beets is busy: a move or delete under a running review would pull files from under it.
- A folder moved into the library is added to beets IN PLACE and AS-IS (`import -A -C -M -W -I -q`: no matching,
  no copy, no move, tags untouched). Without that step beets would not know the files, and the next stale-row sweep,
  duplicate check or re-identify would behave as if they were not there.
- "Download and overwrite" never deletes the old album first. Its files are held aside (data/replace_hold/<job>) just before
  the new download is imported; they are deleted for good only after the import succeeded, and put back (and re-added
  to beets) when it did not.
Everything here is blocking except the beets calls (`add_in_place`, `restore`): run the blocking ones in a thread.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import unicodedata
from typing import Dict, List, Optional

from .. import beets_lock
from ..config import load_config
from ..paths import DATA_DIR as _DATA
from . import emptydirs, settings, skip_notes, stale
from .beets_runner import AUDIO_EXTS, _inside, _strip_ansi

try:
    from .procflags import NO_CONSOLE_KWARGS
except Exception:  # pragma: no cover
    NO_CONSOLE_KWARGS = {}

log = logging.getLogger(__name__)

HOLD_DIR = os.path.join(str(_DATA), "replace_hold")
_BAD_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


class OpsError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _is_audio(name: str) -> bool:
    return name.lower().endswith(AUDIO_EXTS)


# ── places ───────────────────────────────────────────────────────────────────────────────────────

def no_match_root() -> str:
    root = settings.get_beets_settings()["no_match_dir"]
    if not root:
        raise OpsError(400, "No NO MATCH folder is configured. Set it in the beets settings.")
    if not os.path.isdir(root):
        raise OpsError(404, "The NO MATCH folder does not exist (yet).")
    return root


def library_root() -> str:
    root = (load_config().get("music_root") or "").strip()
    if not root or not os.path.isdir(root):
        raise OpsError(400, "The music folder (Settings > Music folder) is not set or not reachable.")
    return root


def resolve(rel: str, root: str, allow_root: bool = False) -> str:
    """Absolute path of `rel` (forward or back slashes) inside `root`, or OpsError."""
    parts = [p for p in re.split(r"[\\/]+", rel or "") if p]
    if any(p in (".", "..") or ":" in p for p in parts):
        raise OpsError(400, "That path is not inside the NO MATCH folder.")
    path = os.path.join(root, *parts) if parts else root
    if not parts and not allow_root:
        raise OpsError(400, "Choose a folder inside the NO MATCH folder.")
    real, base = os.path.realpath(path), os.path.realpath(root)
    if os.path.normcase(real) != os.path.normcase(base) and not _inside(real, base):
        raise OpsError(400, "That path is not inside the NO MATCH folder.")
    if not os.path.isdir(path):
        raise OpsError(404, "That folder no longer exists.")
    return path


def _rel(path: str, root: str) -> str:
    return os.path.relpath(path, root).replace(os.sep, "/")


def clean_name(value: str) -> str:
    """A folder name made of `value`: no characters Windows refuses, no trailing dots or spaces."""
    v = _BAD_CHARS.sub("_", (value or "").strip()).strip(" .")
    return re.sub(r"\s+", " ", v)


def _busy_check() -> None:
    if beets_lock.is_busy():
        raise OpsError(409, f"beets is busy ({beets_lock.current_kind()}). Try again when it has finished.")


# ── browsing ─────────────────────────────────────────────────────────────────────────────────────

def _tree_stats(path: str) -> dict:
    audio = size = direct = 0
    newest = 0.0
    for cur, _dirs, files in os.walk(path):
        for f in files:
            if not _is_audio(f):
                continue
            try:
                st = os.stat(os.path.join(cur, f))
            except OSError:
                continue
            audio += 1
            size += st.st_size
            newest = max(newest, st.st_mtime)
            if cur == path:
                direct += 1
    return {"audio": audio, "size": size, "direct": direct, "newest": newest}


def browse(rel: str = "") -> dict:
    """One level of the NO MATCH folder: its subfolders (with audio counts) and the audio files directly in it."""
    root = no_match_root()
    d = resolve(rel, root, allow_root=True)
    notes = {os.path.normcase(os.path.realpath(n.get("path", ""))): n for n in skip_notes.load()}
    folders: List[dict] = []
    files: List[dict] = []
    try:
        names = sorted(os.listdir(d), key=str.lower)
    except OSError as e:
        raise OpsError(500, f"Could not read the folder: {e}")
    for name in names:
        if name.startswith("."):
            continue
        p = os.path.join(d, name)
        if os.path.isdir(p):
            st = _tree_stats(p)
            sub = any(os.path.isdir(os.path.join(p, x)) for x in os.listdir(p) if not x.startswith("."))
            note = notes.get(os.path.normcase(os.path.realpath(p)))
            folders.append({"name": name, "path": _rel(p, root), "audio": st["audio"], "size": st["size"], "direct": st["direct"],
                            "has_subfolders": sub, "note": (note or {}).get("text", ""), "reason": (note or {}).get("reason", "")})
        elif os.path.isfile(p) and _is_audio(name):
            try:
                files.append({"name": name, "size": os.path.getsize(p)})
            except OSError:
                pass
    rel_norm = "" if os.path.normcase(os.path.realpath(d)) == os.path.normcase(os.path.realpath(root)) else _rel(d, root)
    parent = None if not rel_norm else "/".join(rel_norm.split("/")[:-1])
    return {"root": root, "path": rel_norm, "parent": parent, "folders": folders, "files": files}


def _tags(path: str) -> dict:
    try:
        import mutagen
        mf = mutagen.File(path, easy=True)
    except Exception:  # noqa: BLE001 - unreadable file: no suggestion from it
        return {}
    if not mf or not getattr(mf, "tags", None):
        return {}
    pick = lambda k: ((mf.tags.get(k) or [""])[0] or "").strip()  # noqa: E731
    return {"artist": pick("albumartist") or pick("artist"), "album": pick("album")}


def describe(rel: str) -> dict:
    """What the Move dialog needs: the audio files in the folder (recursively), and a suggested Artist and Album from the
    tags (most common value of the first files), else from a folder name written "Artist - Album"."""
    root = no_match_root()
    d = resolve(rel, root)
    audio: List[dict] = []
    for cur, _dirs, fs in os.walk(d):
        for f in sorted(fs, key=str.lower):
            if _is_audio(f):
                p = os.path.join(cur, f)
                try:
                    audio.append({"name": os.path.relpath(p, d).replace(os.sep, "/"), "size": os.path.getsize(p), "abs": p})
                except OSError:
                    pass
    votes: Dict[tuple, int] = {}
    for a in audio[:8]:
        t = _tags(a["abs"])
        if t.get("artist") and t.get("album"):
            votes[(t["artist"], t["album"])] = votes.get((t["artist"], t["album"]), 0) + 1
    base = os.path.basename(d)
    if votes:
        artist, album = max(votes.items(), key=lambda kv: kv[1])[0]
        source = "tags"
    else:
        m = re.match(r"^(.+?)\s+[-\u2013\u2014]\s+(.+)$", base)
        artist, album = (m.group(1), m.group(2)) if m else ("", base)
        source = "folder name"
    return {"path": _rel(d, root), "name": base, "artist": artist, "album": album, "source": source,
            "files": [{"name": a["name"], "size": a["size"]} for a in audio[:200]], "file_count": len(audio),
            "size": sum(a["size"] for a in audio), "library": library_root()}


# ── beets: add in place ──────────────────────────────────────────────────────────────────────────

def build_add_command(path: str, singleton: bool = False) -> list:
    cfg = settings.get_beets_settings()
    cmd = [cfg["beet_command"]]
    if cfg["main_beet_config"]:
        cmd += ["-c", cfg["main_beet_config"]]
    cmd += ["import", "-A", "-C", "-M", "-W", "-I", "-q"]
    if singleton:
        cmd.append("-s")
    cmd.append(path)
    return cmd


async def _run_beet(cmd: list) -> tuple:
    try:
        proc = await asyncio.create_subprocess_exec(*cmd, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
                                                    stderr=asyncio.subprocess.STDOUT, **NO_CONSOLE_KWARGS)
    except FileNotFoundError:
        return 127, "'beet' command not found. Is beets installed and on PATH?"
    out, _ = await proc.communicate()
    return proc.returncode, _strip_ansi(out.decode("utf-8", errors="ignore")).strip()


async def add_in_place(path: str, singleton: bool = False) -> dict:
    """Registers the audio under `path` in beets without touching it. Returns {ok, note}. Takes the beets lock itself."""
    cfg = settings.get_beets_settings()
    try:
        token = beets_lock.acquire("add", path, paths=[path])
    except beets_lock.BeetBusyError as e:
        return {"ok": False, "note": str(e)}
    try:
        await asyncio.to_thread(stale.prune, cfg["main_beet_config"])      # rows of files that are gone would make these look like duplicates
        rc, out = await _run_beet(build_add_command(path, singleton))
    finally:
        beets_lock.release(token)
    if rc != 0:
        return {"ok": False, "note": (out.splitlines() or [f"beets exited with code {rc}"])[-1][:240]}
    return {"ok": True, "note": ""}


# ── NO MATCH: move into the library, delete ──────────────────────────────────────────────────────

def _list_audio(path: str, limit: int = 200) -> List[dict]:
    out: List[dict] = []
    for cur, _dirs, fs in os.walk(path):
        for f in sorted(fs, key=str.lower):
            if _is_audio(f):
                p = os.path.join(cur, f)
                try:
                    out.append({"name": os.path.relpath(p, path).replace(os.sep, "/"), "size": os.path.getsize(p)})
                except OSError:
                    pass
                if len(out) >= limit:
                    return out
    return out


def _free_name(path: str) -> str:
    """`path`, or `name (2).ext` / `name (3)` ... when it is taken."""
    if not os.path.exists(path):
        return path
    base, ext = os.path.splitext(path) if os.path.isfile(path) else (path, "")
    n = 2
    while os.path.exists(f"{base} ({n}){ext}"):
        n += 1
    return f"{base} ({n}){ext}"


def _merge_into(src: str, dest: str) -> int:
    """Moves everything under `src` into `dest`; a file whose name is taken keeps both (the new one gets " (2)")."""
    moved = 0
    os.makedirs(dest, exist_ok=True)
    for name in os.listdir(src):
        s, t = os.path.join(src, name), os.path.join(dest, name)
        if os.path.isdir(s) and os.path.isdir(t) and not os.path.islink(s):
            moved += _merge_into(s, t)
        else:
            shutil.move(s, _free_name(t))
            moved += 1
    try:
        os.rmdir(src)
    except OSError:
        pass
    return moved


def suggest_free_album(artist: str, album: str) -> str:
    lib = library_root()
    a = clean_name(artist)
    name = clean_name(album) or "Album"
    n = 2
    while os.path.exists(os.path.join(lib, a, f"{name} ({n})")):
        n += 1
    return f"{name} ({n})"


def prepare_move(rel: str, artist: str, album: str, conflict: str = "") -> dict:
    """Checks a move and does the file part. Returns {status: "conflict", ...} (nothing changed), or
    {status: "moved", dest, merged, files} with the folder already in the library; the caller then adds it to beets."""
    _busy_check()
    root = no_match_root()
    src = resolve(rel, root)
    lib = library_root()
    a, b = clean_name(artist), clean_name(album)
    if not a or not b:
        raise OpsError(400, "Artist and Album are both needed.")
    if conflict not in ("", "merge", "overwrite"):
        raise OpsError(400, "Unknown conflict choice.")
    dest = os.path.join(lib, a, b)
    if not (os.path.realpath(dest).startswith(os.path.realpath(lib) + os.sep)):
        raise OpsError(400, "That name does not stay inside the music folder.")
    exists = os.path.isdir(dest) and any(not n.startswith(".") for n in os.listdir(dest))
    if exists and not conflict:
        existing = _list_audio(dest)
        return {"status": "conflict", "dest": dest, "existing": {"files": existing, "file_count": len(existing),
                "size": sum(f["size"] for f in existing)}, "suggested_album": suggest_free_album(a, b)}
    merged = False
    try:
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        if exists and conflict == "overwrite":
            shutil.rmtree(dest)                              # permanent, as chosen; beets' rows for these files are swept next
        if os.path.isdir(dest) and exists:
            merged = True
            _merge_into(src, dest)
        elif os.path.isdir(dest):                            # an empty folder of that name
            _merge_into(src, dest)
        else:
            shutil.move(src, dest)
    except OSError as e:
        raise OpsError(500, f"Could not move the folder: {e}")
    emptydirs.prune_empty_dirs(root)
    emptydirs.prune_audioless_ancestors(root, src, AUDIO_EXTS)      # the artist folder above, once no tracks are left in it
    return {"status": "moved", "dest": dest, "merged": merged, "files": len(_list_audio(dest, 5000))}


def delete_folder(rel: str) -> dict:
    _busy_check()
    root = no_match_root()
    path = resolve(rel, root)
    stats = _tree_stats(path)
    try:
        shutil.rmtree(path)
    except OSError as e:
        raise OpsError(500, f"Could not delete the folder: {e}")
    emptydirs.prune_empty_dirs(root)
    emptydirs.prune_audioless_ancestors(root, path, AUDIO_EXTS)
    return {"deleted": rel, "files": stats["audio"], "size": stats["size"]}


# ── duplicates before a download ─────────────────────────────────────────────────────────────────

_EDITION_WORDS = (r"deluxe|remaster(?:ed)?|expanded|anniversary|edition|bonus|version|mono|stereo|reissue|special|collector'?s?|"
                  r"explicit|clean|platinum|legacy|digital|international|original|single|ep|lp|album")
_BRACKETED = re.compile(rf"[\(\[][^)\]]*\b(?:{_EDITION_WORDS})\b[^)\]]*[\)\]]", re.I)
_TRAILING = re.compile(rf"\s[-\u2013\u2014:]\s*[^-\u2013\u2014:]*\b(?:{_EDITION_WORDS})\b.*$", re.I)


def norm(s: str, editions: bool = True) -> str:
    """Comparison form of a name: no accents or case, "&" = "and", only letters and digits; with `editions` also without
    "(Deluxe Edition)", "- Remastered 2011" and similar."""
    t = unicodedata.normalize("NFKD", s or "")
    t = "".join(c for c in t if not unicodedata.combining(c))
    if editions:
        t = _BRACKETED.sub(" ", t)
        t = _TRAILING.sub("", t)
    t = t.casefold().replace("&", " and ")
    t = re.sub(r"[^0-9a-z]+", " ", t)
    return " ".join(w for w in t.split() if w != "the")


def _file_info(path: str) -> dict:
    try:
        size = os.path.getsize(path)
    except OSError:
        size = 0
    return {"name": os.path.basename(path), "size": size, "format": os.path.splitext(path)[1].lstrip(".").upper(), "path": path}


def find_duplicates(artist: str, album: str, kind: str = "playlist", tracks: Optional[List[str]] = None, snapshot=None) -> dict:
    """What is already in the library (and on disk) for a download about to start.
    kind "track" = a single: matched on artist + title; otherwise artist + album. A match is "exact" when the names
    agree as written (ignoring case), "similar" when only edition words, accents or punctuation differ."""
    from .. import navidrome_reader
    config = load_config()
    music_root = (config.get("music_root") or "").strip()
    if snapshot is None:
        try:
            snapshot = navidrome_reader.get_all_tracks(config)
        except navidrome_reader.NavidromeReaderError:
            snapshot = []
    na, nb = norm(artist), norm(album)
    titles = {norm(t) for t in (tracks or []) if t}
    groups: Dict[tuple, dict] = {}
    for t in snapshot:
        art = t.get("album_artist") or t.get("artist") or ""
        if not na or (norm(art) != na and norm(t.get("artist", "")) != na):
            continue
        if kind == "track":
            if norm(t.get("track", "")) not in titles or not titles:
                continue
            key = (t.get("album_id") or t.get("album"), art)
        else:
            if not nb or norm(t.get("album", "")) != nb:
                continue
            key = (t.get("album_id") or t.get("album"), art)
        g = groups.setdefault(key, {"artist": art, "album": t.get("album", ""), "album_id": t.get("album_id", ""),
                                    "source": "library", "tracks": []})
        g["tracks"].append(t)
    matches: List[dict] = []
    for g in groups.values():
        files = []
        for t in sorted(g["tracks"], key=lambda x: (x.get("disc") or 0, x.get("track_no") or 0, x.get("track", ""))):
            p = navidrome_reader._resolve_path(music_root, t.get("path", "")) if t.get("path") else ""
            info = _file_info(p) if p else {"name": t.get("track", ""), "size": 0, "format": "", "path": ""}
            info["title"] = t.get("track", "")
            info["track_id"] = t.get("id", "")
            files.append(info)
        folders = sorted({os.path.dirname(f["path"]) for f in files if f["path"]})
        exact = (g["artist"].casefold() == artist.strip().casefold()
                 and (kind == "track" or g["album"].casefold() == album.strip().casefold()))
        matches.append({"source": "library", "level": "exact" if exact else "similar", "artist": g["artist"], "album": g["album"],
                        "album_id": g["album_id"], "track_count": len(files), "folders": folders,
                        "formats": sorted({f["format"] for f in files if f["format"]}),
                        "size": sum(f["size"] for f in files), "files": files[:80], "track_ids": [f["track_id"] for f in files]})
    # a folder of the right name on disk that the library does not know (yet)
    covered = {os.path.normcase(f) for m in matches for f in m["folders"]}
    if music_root and os.path.isdir(music_root) and kind != "track" and artist.strip() and album.strip():
        try:
            for a_dir in os.listdir(music_root):
                if norm(a_dir) != na or not os.path.isdir(os.path.join(music_root, a_dir)):
                    continue
                for b_dir in os.listdir(os.path.join(music_root, a_dir)):
                    full = os.path.join(music_root, a_dir, b_dir)
                    if norm(b_dir) != nb or not os.path.isdir(full) or os.path.normcase(full) in covered:
                        continue
                    audio = _list_audio(full, 80)
                    if audio:
                        exact = a_dir.casefold() == clean_name(artist).casefold() and b_dir.casefold() == clean_name(album).casefold()
                        matches.append({"source": "disk", "level": "exact" if exact else "similar", "artist": a_dir, "album": b_dir,
                                        "album_id": "", "track_count": len(audio), "folders": [full],
                                        "formats": sorted({os.path.splitext(f["name"])[1].lstrip(".").upper() for f in audio}),
                                        "size": sum(f["size"] for f in audio),
                                        "files": [{"name": f["name"], "size": f["size"], "format": os.path.splitext(f["name"])[1].lstrip(".").upper(), "path": ""} for f in audio],
                                        "track_ids": []})
        except OSError:
            pass
    for m in matches:
        for f in m["files"]:
            f.pop("path", None)
    matches.sort(key=lambda m: (m["level"] != "exact", m["artist"].lower(), m["album"].lower()))
    return {"duplicate": bool(matches), "exact": any(m["level"] == "exact" for m in matches), "matches": matches[:5]}


def owned_albums(artist: str, titles: List[str], snapshot=None) -> Dict[str, str]:
    """{title: "exact" | "similar"} for the album titles of `artist` that the library already holds; titles it lacks are left out.
    One pass over the library for the whole list (the Downloads album search marks every row with it). "exact" = the album
    name agrees as written (ignoring case), "similar" = only edition words, accents or punctuation differ (see `norm`).
    Only the library is read, not the music folder on disk: a download that is not scanned yet shows as missing here, and the
    review dialog's duplicate check (find_duplicates) still catches it."""
    from .. import navidrome_reader
    na = norm(artist)
    if not na or not titles:
        return {}
    if snapshot is None:
        try:
            snapshot = navidrome_reader.get_all_tracks(load_config())
        except navidrome_reader.NavidromeReaderError:
            return {}
    have: Dict[str, set] = {}          # normalised album name -> album names as written
    for t in snapshot:
        art = t.get("album_artist") or t.get("artist") or ""
        if norm(art) != na and norm(t.get("artist", "")) != na:
            continue
        name = t.get("album", "")
        if name:
            have.setdefault(norm(name), set()).add(name.casefold())
    out: Dict[str, str] = {}
    for title in titles:
        written = have.get(norm(title))
        if written:
            out[title] = "exact" if title.strip().casefold() in written else "similar"
    return out


def replace_spec(matches: List[dict]) -> dict:
    """What "Download and overwrite" will replace, from the matches the client was shown (never trusted as paths):
    only library track ids and album ids, and disk folders re-checked inside the music folder."""
    return {"track_ids": [i for m in matches for i in m.get("track_ids", []) if i],
            "folders": [f for m in matches if m.get("source") == "disk" for f in m.get("folders", [])],
            "state": "pending"}


# ── hold and replace ─────────────────────────────────────────────────────────────────────────────

def collect_replace_files(spec: dict) -> List[str]:
    """Absolute paths of the files the spec stands for that still exist inside the music folder."""
    from .. import navidrome_reader
    config = load_config()
    music_root = (config.get("music_root") or "").strip()
    if not music_root:
        return []
    real_root = os.path.realpath(music_root)
    files: List[str] = []
    ids = set(spec.get("track_ids") or [])
    if ids:
        for t in navidrome_reader.get_tracks_by_ids(config, list(ids)):
            if t.get("path"):
                files.append(navidrome_reader._resolve_path(music_root, t["path"]))
    for folder in spec.get("folders") or []:
        if folder and os.path.isdir(folder):
            for cur, _d, fs in os.walk(folder):
                files += [os.path.join(cur, f) for f in fs if _is_audio(f)]
    out, seen = [], set()
    for p in files:
        rp = os.path.realpath(p)
        if os.path.isfile(p) and rp.startswith(real_root + os.sep) and rp not in seen:
            seen.add(rp)
            out.append(p)
    return out


def hold(job_id: str, spec: dict) -> dict:
    """Moves the old files aside. Returns {held: n}; a manifest stays beside them for restore()."""
    files = collect_replace_files(spec)
    if not files:
        return {"held": 0}
    d = os.path.join(HOLD_DIR, job_id)
    os.makedirs(d, exist_ok=True)
    items = []
    for i, p in enumerate(files):
        held = os.path.join(d, f"{i:04d}_{os.path.basename(p)}")
        shutil.move(p, held)
        items.append({"orig": p, "held": held})
    with open(os.path.join(d, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump({"job": job_id, "items": items}, f, ensure_ascii=False, indent=1)
    return {"held": len(items)}


def _prune_library_dirs(dirs: set) -> None:
    music_root = os.path.realpath((load_config().get("music_root") or "").strip() or os.sep)
    for d in sorted(dirs, key=len, reverse=True):
        cur = d
        while cur and os.path.realpath(cur) != music_root and os.path.realpath(cur).startswith(music_root + os.sep):
            try:
                names = os.listdir(cur)
            except OSError:
                break
            if any(n.lower() not in emptydirs.JUNK for n in names):
                break
            try:
                for n in names:
                    os.remove(os.path.join(cur, n))
                os.rmdir(cur)
            except OSError:
                break
            cur = os.path.dirname(cur)


def _manifest(job_id: str) -> Optional[dict]:
    try:
        with open(os.path.join(HOLD_DIR, job_id, "manifest.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def release(job_id: str) -> dict:
    """The new album is in: the held originals are deleted for good, and library folders they leave empty are removed."""
    m = _manifest(job_id)
    dirs = {os.path.dirname(i["orig"]) for i in (m or {}).get("items", [])}
    shutil.rmtree(os.path.join(HOLD_DIR, job_id), ignore_errors=True)
    _prune_library_dirs(dirs)
    return {"released": len((m or {}).get("items", []))}


async def restore(job_id: str) -> dict:
    """The new album did not go in: the originals go back, then beets learns about them again."""
    m = _manifest(job_id)
    if not m:
        return {"restored": 0}
    folders, n = set(), 0
    for it in m["items"]:
        if not os.path.isfile(it["held"]):
            continue
        dest = it["orig"] if not os.path.exists(it["orig"]) else _free_name(it["orig"])
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.move(it["held"], dest)
        folders.add(os.path.dirname(dest))
        n += 1
    shutil.rmtree(os.path.join(HOLD_DIR, job_id), ignore_errors=True)
    notes = []
    for f in sorted(folders):
        r = await add_in_place(f)
        if not r["ok"]:
            notes.append(r["note"])
    return {"restored": n, "note": "; ".join(notes)}


def pending_holds() -> List[str]:
    try:
        return [d for d in os.listdir(HOLD_DIR) if os.path.isfile(os.path.join(HOLD_DIR, d, "manifest.json"))]
    except OSError:
        return []
