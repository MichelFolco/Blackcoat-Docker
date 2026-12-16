"""
Playlist pictures: a folder of images, a per-playlist choice, and the downloads that fill the folder.

  * The folder is `playlist_image_dir` in config.json (default: `data/playlist_images/`). Pictures saved from a
    URL or uploaded from the browser are written there; the playlist picker shows what is in it.
  * Which picture a playlist uses is kept in `playlist_images.json` in the data folder ({playlist id: {dir, file}}),
    so it works whatever Navidrome version is running. Navidrome itself is also sent the picture (best effort) so other
    clients show it too; that part lives in navidrome_native.upload_playlist_image.
  * Everything that touches a file name goes through `safe_name`: only plain names with an image extension.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import threading
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import List, Optional, Tuple

from .config import load_config
from .paths import DATA_DIR

MAX_BYTES = 12 * 1024 * 1024
EXTS = (".jpg", ".jpeg", ".png", ".webp", ".gif")
MAP_PATH = Path(os.environ.get("GENRE_MANAGER_PLAYLIST_IMAGES", DATA_DIR / "playlist_images.json"))
DEFAULT_DIR = DATA_DIR / "playlist_images"

_lock = threading.Lock()


class ImageError(Exception):
    pass


# ---- folder -------------------------------------------------------------------------------------------------

def folder(config: Optional[dict] = None) -> Path:
    cfg = config if config is not None else load_config()
    raw = str(cfg.get("playlist_image_dir") or "").strip()
    return Path(raw) if raw else DEFAULT_DIR


def is_default(config: Optional[dict] = None) -> bool:
    cfg = config if config is not None else load_config()
    return not str(cfg.get("playlist_image_dir") or "").strip()


def safe_rel(rel: str, want_file: bool = True) -> Optional[str]:
    """`rel` normalised to forward slashes when it is a path INSIDE the image folder: no empty, "." , ".." or hidden parts,
    no drive letters or backslashes; with want_file the last part must be an image file name. Else None."""
    r = (rel or "").strip().replace("\\", "/").strip("/")
    if not r:
        return "" if not want_file else None
    parts = r.split("/")
    for part in parts:
        if not part or part in (".", "..") or part.startswith(".") or ":" in part:
            return None
    if want_file and not parts[-1].lower().endswith(EXTS):
        return None
    return "/".join(parts)


def _inside(path: Path, config: Optional[dict]) -> bool:
    """True when the real location of `path` (symlinks followed) is within the image folder."""
    try:
        path.resolve().relative_to(folder(config).resolve())
        return True
    except (ValueError, OSError):
        return False


def safe_name(name: str) -> Optional[str]:
    """`name` when it is a plain file name with an image extension, else None (never a path)."""
    n = (name or "").strip()
    if not n or n != os.path.basename(n) or "\\" in n or "/" in n or n.startswith("."):
        return None
    return n if n.lower().endswith(EXTS) else None


def list_images(config: Optional[dict] = None) -> List[dict]:
    d = folder(config)
    out: List[Tuple[float, str]] = []
    try:
        for p in d.iterdir():
            if p.is_file() and safe_name(p.name):
                out.append((p.stat().st_mtime, p.name))
    except OSError:
        return []
    out.sort(reverse=True)
    return [{"name": n} for _m, n in out]


def list_dir(sub: str = "", config: Optional[dict] = None) -> Optional[dict]:
    """One level of the image folder: its subfolders and pictures. None when `sub` is not a folder inside it."""
    rel = safe_rel(sub, want_file=False)
    if rel is None:
        return None
    d = folder(config) / rel if rel else folder(config)
    if not d.is_dir() or not _inside(d, config):
        return None
    folders: List[str] = []
    images: List[Tuple[float, str]] = []
    try:
        for p in d.iterdir():
            if p.name.startswith("."):
                continue
            if p.is_dir():
                folders.append(p.name)
            elif p.is_file() and p.name.lower().endswith(EXTS):
                images.append((p.stat().st_mtime, p.name))
    except OSError:
        return None
    images.sort(reverse=True)
    join = lambda n: f"{rel}/{n}" if rel else n
    parent = None if not rel else ("/".join(rel.split("/")[:-1]))
    return {"sub": rel, "parent": parent,
            "folders": [{"name": n, "path": join(n)} for n in sorted(folders, key=str.lower)],
            "images": [{"name": n, "path": join(n)} for _m, n in images]}


def file_path(name: str, config: Optional[dict] = None) -> Optional[Path]:
    """A picture of the image folder by its path relative to it (`cats/tabby.png`)."""
    n = safe_rel(name)
    if not n:
        return None
    p = folder(config) / n
    return p if p.is_file() and _inside(p, config) else None


# ---- bytes in, file out -------------------------------------------------------------------------------------

def sniff(data: bytes) -> Optional[str]:
    """File extension for the image kinds we accept, from the first bytes (a URL's label cannot be trusted)."""
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if data[:4] == b"GIF8":
        return ".gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return None


_SLUG = re.compile(r"[^A-Za-z0-9]+")


def save_bytes(data: bytes, hint: str = "", config: Optional[dict] = None, sub: str = "") -> str:
    """Write an image into the folder (or one of its subfolders) and return its path relative to the folder.
    The same picture saved twice into the same place is one file."""
    if not data:
        raise ImageError("The image is empty.")
    if len(data) > MAX_BYTES:
        raise ImageError("The image is larger than 12 MB.")
    ext = sniff(data)
    if not ext:
        raise ImageError("That is not a JPEG, PNG, GIF or WebP image.")
    stem = _SLUG.sub("-", os.path.splitext(os.path.basename(hint or ""))[0]).strip("-")[:40] or "playlist"
    digest = hashlib.sha1(data).hexdigest()[:8]
    rel_sub = safe_rel(sub, want_file=False)
    if rel_sub is None:
        raise ImageError("That subfolder is not inside the image folder.")
    d = folder(config) / rel_sub if rel_sub else folder(config)
    try:
        d.mkdir(parents=True, exist_ok=True)
        if not _inside(d, config):
            raise ImageError("That subfolder is not inside the image folder.")
        prefix = f"{rel_sub}/" if rel_sub else ""
        for p in d.glob(f"*-{digest}.*"):                       # already there
            if safe_name(p.name):
                return prefix + p.name
        name = f"{stem}-{digest}{ext}"
        tmp = d / (name + ".part")
        tmp.write_bytes(data)
        os.replace(tmp, d / name)
    except OSError as e:
        raise ImageError(f"Could not write to the image folder ({d}): {e}")
    return prefix + name


def download(url: str) -> Tuple[bytes, str]:
    """(bytes, name hint) of the image at an http(s) URL."""
    u = (url or "").strip()
    parts = urllib.parse.urlparse(u)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ImageError("Enter a web address starting with http:// or https://.")
    req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 (Blackcoat)", "Accept": "image/*,*/*;q=0.5"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = resp.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as e:
        raise ImageError(f"The address answered HTTP {e.code}.")
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise ImageError(f"Could not download the image: {getattr(e, 'reason', e)}")
    if len(data) > MAX_BYTES:
        raise ImageError("The image is larger than 12 MB.")
    return data, os.path.basename(urllib.parse.unquote(parts.path))


# ---- which picture a playlist uses --------------------------------------------------------------------------

def _read_map() -> dict:
    try:
        d = json.loads(MAP_PATH.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _write_map(d: dict) -> None:
    MAP_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = MAP_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, indent=2), encoding="utf-8")
    os.replace(tmp, MAP_PATH)


def assign(playlist_id: str, name: str, config: Optional[dict] = None) -> None:
    with _lock:
        m = _read_map()
        m[playlist_id] = {"dir": str(folder(config)), "file": name}
        _write_map(m)


def clear(playlist_id: str) -> bool:
    with _lock:
        m = _read_map()
        if playlist_id not in m:
            return False
        del m[playlist_id]
        _write_map(m)
        return True


def assigned_path(playlist_id: str) -> Optional[Path]:
    e = _read_map().get(playlist_id)
    if not isinstance(e, dict):
        return None
    n = safe_rel(e.get("file", ""))
    if not n:
        return None
    base = Path(str(e.get("dir", "")))
    p = base / n
    try:
        p.resolve().relative_to(base.resolve())
    except (ValueError, OSError):
        return None
    return p if p.is_file() else None


def has_image(playlist_id: str) -> bool:
    return assigned_path(playlist_id) is not None


def render(path: Path, size: int) -> Tuple[bytes, str]:
    """The picture scaled to fit `size` pixels (grid tiles do not need the original), or the file itself without Pillow."""
    raw = path.read_bytes()
    try:
        from PIL import Image
    except ImportError:
        return raw, {".png": "image/png", ".gif": "image/gif", ".webp": "image/webp"}.get(path.suffix.lower(), "image/jpeg")
    try:
        im = Image.open(io.BytesIO(raw))
        if max(im.size) <= size:
            return raw, Image.MIME.get(im.format or "", "image/jpeg")
        im.thumbnail((size, size))
        buf = io.BytesIO()
        if im.mode in ("RGBA", "LA", "P"):
            im.convert("RGBA").save(buf, "PNG")
            return buf.getvalue(), "image/png"
        im.convert("RGB").save(buf, "JPEG", quality=88)
        return buf.getvalue(), "image/jpeg"
    except Exception:
        return raw, "application/octet-stream"
