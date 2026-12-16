"""Album descriptions straight from Last.fm, for the albums Navidrome comes back empty on.

Navidrome's own lookup (the album's MusicBrainz release id, else artist + title) misses albums whose release id Last.fm does
not know or whose title carries an edition tag, although Last.fm has the album under its plain name. This asks Last.fm
`album.getInfo` by artist and title instead, retrying without the edition tag ("(Deluxe Edition)", "[Remastered 2011]",
"- Expanded Edition"...). It needs an API key (Settings), which since 1 December 2026 only works while its owner has Last.fm Pro; with none, nothing here is contacted.

Answers are cached in data/lastfm_albums.json: a description for 30 days, a miss for 7. A failed request (network, bad key)
is never cached. Everything here is blocking: call it from a thread (a plain `def` route is one).
"""
from __future__ import annotations

import html
import json
import logging
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import List, Optional

from .paths import DATA_DIR, PROJECT_ROOT

log = logging.getLogger(__name__)

API_URL = "https://ws.audioscrobbler.com/2.0/"
CACHE_PATH = DATA_DIR / "lastfm_albums.json"
HIT_TTL = 30 * 24 * 3600
MISS_TTL = 7 * 24 * 3600
HTTP_TIMEOUT = 6

_lock = threading.Lock()

_EDITION_WORDS = (r"deluxe|remaster(?:ed)?|edition|expanded|anniversary|bonus|special|collector'?s?|reissue|re-issue|"
                  r"limited|explicit|clean|super|extended|digital|version|mono|stereo|import|japan(?:ese)?")
_EDITION_TAG = re.compile(
    rf"\s*[\(\[][^)\]]*\b(?:{_EDITION_WORDS})\b[^)\]]*[\)\]]\s*$"
    rf"|\s+[-–—:]\s+[^-–—:]*\b(?:{_EDITION_WORDS})\b[^-–—:]*$", re.IGNORECASE)
_TAG = re.compile(r"<[^>]+>")
_TRAILERS = re.compile(r"\s*(?:Read more on Last\.fm\.?|User-contributed text is available under.*)\s*$", re.IGNORECASE | re.DOTALL)


class LastfmError(Exception):
    """The request could not be made or was refused (network, bad key): says nothing about the album."""


def title_variants(album: str) -> List[str]:
    """The title as tagged, then without trailing edition tags (repeatedly: "X (Deluxe) [Remastered]")."""
    out = []
    cur = (album or "").strip()
    while cur:
        if cur not in out:
            out.append(cur)
        nxt = _EDITION_TAG.sub("", cur).strip()
        if nxt == cur or not nxt:
            break
        cur = nxt
    return out


def clean_text(raw: str) -> str:
    text = html.unescape(_TAG.sub("", raw or "")).strip()
    for _ in range(2):                      # the CC licence line follows the 'Read more' link
        text = _TRAILERS.sub("", text).strip()
    return text


def _user_agent() -> str:
    try:
        v = (PROJECT_ROOT / "VERSION").read_text(encoding="utf-8").strip()
    except OSError:
        v = "dev"
    return f"Blackcoat/{v} (self-hosted music manager)"


def _request(api_key: str, artist: str, album: str) -> Optional[dict]:
    """One album.getInfo call. The album dict, or None when Last.fm has no such album; LastfmError when it could not answer."""
    query = urllib.parse.urlencode({"method": "album.getinfo", "api_key": api_key, "artist": artist, "album": album,
                                    "autocorrect": 1, "format": "json"})
    req = urllib.request.Request(f"{API_URL}?{query}", headers={"User-Agent": _user_agent()})
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        try:
            data = json.loads(e.read().decode("utf-8", "replace"))
        except (ValueError, OSError):
            raise LastfmError(f"Last.fm answered HTTP {e.code}") from e
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise LastfmError(f"Last.fm could not be reached: {e}") from e
    if isinstance(data, dict) and data.get("error"):
        if int(data["error"]) == 6:          # "Album not found"
            return None
        raise LastfmError(f"Last.fm error {data['error']}: {data.get('message', '')}")
    album_info = data.get("album") if isinstance(data, dict) else None
    return album_info if isinstance(album_info, dict) else None


def _load_cache() -> dict:
    try:
        data = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save_cache(cache: dict) -> None:
    try:
        CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = CACHE_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
        tmp.replace(CACHE_PATH)
    except OSError as e:
        log.warning("Could not save the Last.fm album cache: %s", e)


def _key(artist: str, album: str) -> str:
    return f"{(artist or '').strip().lower()}\x1f{(album or '').strip().lower()}"


def album_description(api_key: str, artist: str, album: str) -> dict:
    """{"description", "url"} for the album ("" for each when Last.fm has no description). Raises LastfmError when it could
    not be asked."""
    api_key = (api_key or "").strip()
    if not api_key or not (album or "").strip():
        return {"description": "", "url": ""}
    key = _key(artist, album)
    now = time.time()
    with _lock:
        hit = _load_cache().get(key)
    if hit and now - hit.get("ts", 0) < (HIT_TTL if hit.get("description") else MISS_TTL):
        return {"description": hit.get("description", ""), "url": hit.get("url", "")}

    result = {"description": "", "url": ""}
    for title in title_variants(album):
        info = _request(api_key, artist, title)
        if not info:
            continue
        wiki = info.get("wiki") if isinstance(info.get("wiki"), dict) else {}
        text = clean_text(wiki.get("content") or "") or clean_text(wiki.get("summary") or "")
        url = str(info.get("url") or "")
        if text:
            result = {"description": text, "url": url}
            break
        if url and not result["url"]:
            result["url"] = url                 # the album exists there, just without text: keep trying plainer titles
    with _lock:
        cache = _load_cache()
        cache[key] = {**result, "ts": now}
        _save_cache(cache)
    return result
