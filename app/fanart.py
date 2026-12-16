"""Fanart.tv artist pictures: list them for one artist and save the chosen ones into the artist's folder."""
import json, os, re, threading, urllib.error, urllib.request
from typing import List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from . import artist_art, navidrome_reader, paths
from .config import load_config

router = APIRouter(prefix="/api/fanart", tags=["fanart"])
GROUPS = {"artistthumb": "portrait", "artist4kbackground": "background", "artistbackground": "background",
          "hdmusiclogo": "logo", "musiclogo": "logo", "musicbanner": "banner"}
HOST = "https://assets.fanart.tv/"
_lock = threading.Lock()


def _state() -> dict:
    try:
        return json.loads((paths.DATA_DIR / "fanart.json").read_text("utf-8"))
    except (OSError, ValueError):
        return {"mbid": {}, "saved": {}}


def _save_state(state: dict) -> None:
    paths.ensure()
    tmp = paths.DATA_DIR / "fanart.json.tmp"
    tmp.write_text(json.dumps(state, indent=1), "utf-8")
    os.replace(tmp, paths.DATA_DIR / "fanart.json")


def _fetch(url: str, headers=None) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "Blackcoat", **(headers or {})})
    with urllib.request.urlopen(req, timeout=30) as res:
        data = res.read(30_000_001)
    if len(data) > 30_000_000:
        raise ValueError("file too large")
    return data


def _lookup(config: dict, artist: str, mbid: str = ""):
    """(folder, mbid, images) for one artist."""
    key = (config.get("fanart_api_key") or "").strip()
    if not key:
        raise HTTPException(400, "Add a Fanart.tv project API key in Settings.")
    try:
        tracks = navidrome_reader.get_artist_paths(config, artist)
        folder = artist_art.artist_dir(config.get("music_root", ""), artist, tracks)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(400, str(e))
    if not folder:
        raise HTTPException(400, "No single folder matches this artist in the music library.")
    mbid = mbid.strip() or _state()["mbid"].get(artist.casefold(), "")
    for rel in tracks[:5]:
        mbid = mbid or navidrome_reader.artist_mbid_from_file(config, rel)
    mbid = re.split(r"[;/,]", mbid)[0].strip().lower()
    if not re.fullmatch(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", mbid):
        return folder, "", []
    headers = {"api-key": key}
    if config.get("fanart_client_key"):
        headers["client-key"] = config["fanart_client_key"].strip()
    try:
        data = json.loads(_fetch(f"https://webservice.fanart.tv/v3.2/music/{mbid}", headers))
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise HTTPException(502, {401: "Fanart.tv rejected the API key.",
                                      429: "Fanart.tv rate limit reached. Try again later."}.get(e.code, f"Fanart.tv error {e.code}."))
        data = {}
    except (OSError, ValueError):
        raise HTTPException(502, "Could not reach Fanart.tv.")
    saved = _state()["saved"]
    images = []
    for field, group in GROUPS.items():
        for item in data.get(field) or []:
            url, iid = str(item.get("url", "")), str(item.get("id", ""))
            if url.startswith(HOST) and iid.isdigit():
                images.append({"id": iid, "group": group, "url": url,
                               "preview": url.replace("/fanart/", "/preview/", 1),
                               "likes": item.get("likes"), "width": item.get("width"), "height": item.get("height"),
                               "in_folder": os.path.isfile(saved.get(f"{folder}|{iid}", ""))})
    return folder, mbid, images


def _extension(data: bytes) -> str:
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    raise ValueError("not a JPEG or PNG image")


def _target(folder: str, group: str, iid: str, ext: str) -> str:
    """logo, logo02, logo03... (same for banner); the others are named after their Fanart.tv id."""
    if group == "portrait":
        return os.path.join(folder, f"fanarttv-{iid}{ext}")
    if group == "background":
        return os.path.join(folder, "backdrops", f"fanarttv-{iid}{ext}")
    used = []
    for name in os.listdir(folder):
        stem, e = os.path.splitext(name.casefold())
        if e in artist_art.EXTENSIONS:
            used += [n for n in (artist_art._number(stem, s) for s in artist_art.NAMES[group]) if n is not None]
    suffix = f"{max(max(used), 1) + 1:02d}" if used else ""
    return os.path.join(folder, f"{group}{suffix}{ext}")


@router.get("")
def list_images(artist: str, mbid: str = ""):
    _, found, images = _lookup(load_config(), artist, mbid)
    if found and mbid:
        with _lock:
            state = _state()
            state["mbid"][artist.casefold()] = found
            _save_state(state)
    return {"mbid": found, "images": images}


class Download(BaseModel):
    artist: str
    ids: List[str]


@router.post("/download")
def download(payload: Download):
    folder, _, images = _lookup(load_config(), payload.artist)
    saved, failed = 0, []
    with _lock:
        state = _state()
        for img in images:
            if img["id"] not in payload.ids or img["in_folder"]:
                continue
            try:
                data = _fetch(img["url"])
                target = _target(folder, img["group"], img["id"], _extension(data))
                os.makedirs(os.path.dirname(target), exist_ok=True)
                if os.path.exists(target):
                    raise ValueError("file already exists")
                try:
                    with open(target + ".part", "wb") as f:
                        f.write(data)
                    os.replace(target + ".part", target)
                finally:
                    if os.path.exists(target + ".part"):
                        os.remove(target + ".part")
                state["saved"][f"{folder}|{img['id']}"] = target
                saved += 1
            except (OSError, ValueError) as e:
                failed.append(f"{img['id']}: {e}")
        _save_state(state)
    artist_art.clear_cache()
    return {"saved": saved, "failed": failed}
