"""Album search for the Downloads tab: artist name -> candidate artists -> every album of one artist -> a download link.

Uses ytmusicapi (unofficial: it speaks the same internal API as the YouTube Music web client; needs no login for public
catalogue data). Everything here is blocking, so the router runs it with asyncio.to_thread. Results are cached briefly so
reopening an artist or typing the same query twice does not hit YouTube again.
"""
from __future__ import annotations

import threading
import time

MUSIC_URL = "https://music.youtube.com"
_TTL = 600.0                      # seconds a cached answer stays valid
_MAX_CACHE = 200

_lock = threading.Lock()
_client = None
_cache: dict[tuple, tuple[float, object]] = {}


class AlbumSearchError(Exception):
    def __init__(self, detail: str, status_code: int = 502):
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


def _yt():
    global _client
    with _lock:
        if _client is None:
            try:
                from ytmusicapi import YTMusic
            except ImportError as e:        # requirements.txt lists it; setup.bat installs it
                raise AlbumSearchError("ytmusicapi is not installed. Run setup.bat again, or: pip install ytmusicapi", 501) from e
            _client = YTMusic()
        return _client


def _cached(key: tuple, producer):
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < _TTL:
            return hit[1]
    value = producer()
    with _lock:
        if len(_cache) >= _MAX_CACHE:
            _cache.pop(next(iter(_cache)))
        _cache[key] = (now, value)
    return value


def _thumb(item: dict) -> str:
    """The largest thumbnail the API gave, or ''."""
    thumbs = item.get("thumbnails") or []
    return thumbs[-1].get("url", "") if thumbs else ""


def _thumb_candidates(item: dict) -> list[str]:
    """Image URLs to try for a small cover, best first: the smallest one that is at least 120 px wide (fast, sharp enough
    for a 36 px square), then the rest from largest to smallest, so one dead URL does not leave the row blank."""
    thumbs = [t for t in (item.get("thumbnails") or []) if t.get("url")]
    thumbs.sort(key=lambda t: t.get("width") or 0)
    urls = [t["url"] for t in thumbs]
    pick = next((t["url"] for t in thumbs if (t.get("width") or 0) >= 120), None)
    if pick is None:
        return urls[::-1]
    return [pick] + [u for u in urls[::-1] if u != pick]


def _fail(e: Exception) -> AlbumSearchError:
    return AlbumSearchError(f"YouTube Music did not answer ({str(e)[:200] or type(e).__name__}).")


def search_artists(query: str, limit: int = 8) -> list[dict]:
    """[{id, name, subscribers, thumb}] best match first. `id` is the artist's browseId (channel id)."""
    q = (query or "").strip()
    if not q:
        return []

    def run():
        try:
            raw = _yt().search(q, filter="artists", limit=limit)
        except Exception as e:  # noqa: BLE001 - the library raises assorted types on network / parse errors
            raise _fail(e) from e
        out = []
        for r in raw:
            if not r.get("browseId"):
                continue
            out.append({
                "id": r["browseId"],
                "name": r.get("artist") or r.get("title") or "",
                "subscribers": r.get("subscribers") or "",
                "thumb": _thumb(r),
            })
        return out[:limit]

    return _cached(("artists", q.lower(), limit), run)


def _album_row(a: dict, kind: str) -> dict:
    return {
        "id": a.get("browseId") or "",
        "title": a.get("title") or "",
        "year": str(a.get("year") or ""),
        "type": a.get("type") or kind,            # "Album", "EP", "Single"
        "explicit": bool(a.get("isExplicit")),
        "thumb": (_thumb_candidates(a) or [""])[0],
        "thumbs": _thumb_candidates(a),
    }


def _section(yt, artist_id: str, section: dict | None, kind: str) -> list[dict]:
    """One discography section. The artist page only carries a short preview; its `params` token unlocks the full list."""
    if not section:
        return []
    items = section.get("results") or []
    if section.get("browseId") and section.get("params"):
        try:
            items = yt.get_artist_albums(section["browseId"], section["params"], limit=None) or items
        except Exception:  # noqa: BLE001 - fall back to the preview rather than lose the section
            pass
    return [_album_row(a, kind) for a in items if a.get("browseId")]


def artist_albums(artist_id: str) -> dict:
    """{id, name, albums: [...], singles: [...]} for one artist, newest first."""
    aid = (artist_id or "").strip()
    if not aid:
        raise AlbumSearchError("Missing artist id.", 400)

    def run():
        yt = _yt()
        try:
            page = yt.get_artist(aid)
            albums = _section(yt, aid, page.get("albums"), "Album")
            singles = _section(yt, aid, page.get("singles"), "Single")
        except AlbumSearchError:
            raise
        except Exception as e:  # noqa: BLE001
            raise _fail(e) from e
        newest = lambda r: r["year"] or "0"
        return {"id": aid, "name": page.get("name") or "",
                "albums": sorted(albums, key=newest, reverse=True),
                "singles": sorted(singles, key=newest, reverse=True)}

    return _cached(("albums", aid), run)


def album_link(browse_id: str) -> dict:
    """{url, title, artist, year, track_count} for one album: the playlist URL yt-dlp downloads (audioPlaylistId)."""
    bid = (browse_id or "").strip()
    if not bid:
        raise AlbumSearchError("Missing album id.", 400)

    def run():
        try:
            a = _yt().get_album(bid)
        except Exception as e:  # noqa: BLE001
            raise _fail(e) from e
        pid = a.get("audioPlaylistId")
        if not pid:
            raise AlbumSearchError("YouTube Music lists no downloadable playlist for this album.", 404)
        artists = ", ".join(x.get("name", "") for x in a.get("artists") or [] if x.get("name"))
        return {"url": f"{MUSIC_URL}/playlist?list={pid}", "title": a.get("title") or "", "artist": artists,
                "year": str(a.get("year") or ""), "track_count": a.get("trackCount") or len(a.get("tracks") or [])}

    return _cached(("link", bid), run)
