from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Dict, List

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel

from .. import lastfm, listenbrainz, mutagen_writer, navidrome_client, navidrome_reader, streaming
from ..library_sync import sync as library_sync
from ..config import load_config
from ..criteria.model import Condition
from .artists import _clean_bio

router = APIRouter(prefix="/api", tags=["tracks"])


def parse_album_conditions(raw: List[str]) -> list:
    """JSON strings from the query -> validated Condition models (HTTP 400 on a malformed one)."""
    out = []
    for s in raw:
        try:
            out.append(Condition(**json.loads(s)))
        except (ValueError, TypeError) as e:
            raise HTTPException(status_code=400, detail=f"Bad filter condition: {e}") from e
    return out


@router.get("/albums")
def list_albums(
    search: str = "",
    artist: List[str] = Query([]),
    album: List[str] = Query([]),
    genre: List[str] = Query([]),
    page: int = Query(1, ge=1),
    page_size: int = Query(100, ge=1, le=500),
    sort: str = Query("album"),
    dir: str = Query("asc", pattern="^(asc|desc)$"),
    random_seed: str = "",
    cond: List[str] = Query([]),     # album-level conditions, each a JSON {field, op, values, negate}
):
    """Album grid data source — same filter pool as /tracks, /facets and
    /suggest, grouped into one row per (album, album artist) (#5).
    Paginated (#3), same shape as /tracks."""
    config = load_config()
    try:
        return navidrome_reader.get_albums(
            config, search=search, artists=artist, albums=album, genres=genre,
            page=page, page_size=page_size, sort=sort, direction=dir, random_seed=random_seed,
            conds=parse_album_conditions(cond),
        )
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/albums/detail")
def album_detail(album: str = Query(...), artist: str = Query("")):
    """Album detail screen (GM.detail, kind "album"): metadata + tracks in disc/track order.
    Identity is (album, album artist), exactly as the Albums grid groups rows."""
    config = load_config()
    try:
        detail = navidrome_reader.get_album_detail(config, album, artist)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if detail is None:
        raise HTTPException(status_code=404, detail="Album not found")
    # The description Navidrome's own web interface shows (its metadata agent: Last.fm / Spotify). Not needed to show
    # the album, so any failure just leaves it empty.
    info: dict = {}
    if detail.get("album_id"):
        try:
            info = navidrome_client.get_album_info(
                config.get("navidrome_url", ""), config.get("navidrome_username", ""),
                config.get("navidrome_password", ""), detail["album_id"])
        except navidrome_client.NavidromeError:
            info = {}
    description = _clean_bio(info.get("notes", ""))
    lastfm_url = info.get("lastFmUrl", "")
    # Navidrome found nothing: ask Last.fm directly by artist and title (edition tags dropped), when a key is set.
    if not description and (config.get("lastfm_api_key") or "").strip():
        try:
            found = lastfm.album_description(config["lastfm_api_key"], detail.get("artist") or artist, album)
            description = found["description"]
            lastfm_url = lastfm_url or found["url"]
        except lastfm.LastfmError as e:
            logging.getLogger(__name__).warning("Last.fm album description: %s", e)
    return {**detail, "description": description, "lastfm_url": lastfm_url,
            "musicbrainz_id": info.get("musicBrainzId", "")}


@router.get("/tracks")
def list_tracks(
    search: str = "",
    artist: List[str] = Query([]),
    album: List[str] = Query([]),
    genre: List[str] = Query([]),
    sort: str = "artist",
    dir: str = "asc",
    random_seed: str = "",
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
):
    config = load_config()
    try:
        return navidrome_reader.get_tracks(
            config,
            search=search,
            artists=artist,
            albums=album,
            genres=genre,
            sort=sort,
            sort_dir=dir,
            random_seed=random_seed,
            page=page,
            page_size=page_size,
        )
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


class AlbumRef(BaseModel):
    album: str
    artist: str = ""


class AlbumsTracksPayload(BaseModel):
    albums: List[AlbumRef]


@router.post("/albums/tracks")
def albums_tracks(payload: AlbumsTracksPayload):
    """Library metadata of every track of an explicit set of albums ([{album, artist}]); unknown albums are skipped.
    The Albums tab's genre editor stages its edits against these tracks."""
    config = load_config()
    try:
        found = navidrome_reader.get_albums_track_ids(config, [a.model_dump() for a in payload.albums])
        return {"tracks": navidrome_reader.get_tracks_by_ids(config, found["track_ids"]),
                "album_count": found["album_count"]}
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/tracks/by-ids")
def tracks_by_ids(id: List[str] = Query([])):
    """Return library metadata for requested Navidrome track IDs."""
    config = load_config()
    try:
        return navidrome_reader.get_tracks_by_ids(config, id)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/facets")
def facets(
    search: str = "",
    artist: List[str] = Query([]),
    album: List[str] = Query([]),
    genre: List[str] = Query([]),
):
    config = load_config()
    try:
        return navidrome_reader.get_facets(
            config, search=search, artists=artist, albums=album, genres=genre
        )
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/suggest")
def suggest(
    q: str = "",
    artist: List[str] = Query([]),
    album: List[str] = Query([]),
    genre: List[str] = Query([]),
    limit: int = Query(6, ge=1, le=20),
    scope: str = Query("tracks", pattern="^(tracks|albums)$"),
    cond: List[str] = Query([]),     # scope=albums: the Albums tab's condition pills (JSON each)
    browse: bool = False,            # most common values, no random picks (a pill's "Add to ..." popup)
):
    """Filter-bar typeahead. scope="albums" (#6) counts in albums and omits
    the per-item count on album suggestions."""
    config = load_config()
    try:
        return navidrome_reader.get_suggestions(
            config, q=q, artists=artist, albums=album, genres=genre,
            limit=limit, scope=scope, conds=parse_album_conditions(cond), browse=browse,
        )
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/suggest/category")
def suggest_category(
    category: str = Query(..., pattern="^(artist|album|genre|country|area)$"),
    artist: List[str] = Query([]),
    album: List[str] = Query([]),
    genre: List[str] = Query([]),
    scope: str = Query("tracks", pattern="^(tracks|albums)$"),
    cond: List[str] = Query([]),
):
    """Full expansion of one suggest section."""
    config = load_config()
    try:
        return navidrome_reader.get_suggestion_category(
            config, category, artists=artist, albums=album, genres=genre, scope=scope,
            conds=parse_album_conditions(cond),
        )
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/genres")
def genres():
    config = load_config()
    try:
        return navidrome_reader.get_genre_counts(config)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/genres/tracks")
def genre_tracks(genre_name: str = Query(..., alias="genre"), limit: int = Query(5000, ge=1, le=20000)):
    config = load_config()
    try:
        return navidrome_reader.get_tracks_by_exact_genre(config, genre_name, limit=limit)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/tracks/{track_id}/stream")
def stream_track(track_id: str, request: Request):
    config = load_config()
    try:
        path = navidrome_reader.get_track_path(config, track_id)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if path is None:
        raise HTTPException(status_code=404, detail="Track not found")
    return streaming.stream_file(request, Path(path))


@router.get("/tracks/{track_id}/cover")
def track_cover(track_id: str, size: int = Query(600, ge=32, le=1200)):
    """Proxies Navidrome's album art for a track."""
    config = load_config()
    track = navidrome_reader.get_track_by_id(config, track_id)
    if track is None:
        raise HTTPException(status_code=404, detail="Track not found")
    try:
        body, content_type = navidrome_client.get_cover_art(
            config.get("navidrome_url", ""),
            config.get("navidrome_username", ""),
            config.get("navidrome_password", ""),
            track.get("cover_art") or track_id,
            size=size,
        )
    except navidrome_client.NavidromeError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    return Response(
        content=body,
        media_type=content_type,
        headers={"Cache-Control": "private, max-age=86400"},
    )


class ScrobblePayload(BaseModel):
    now_playing: bool = False


@router.post("/tracks/{track_id}/scrobble")
def scrobble_track(track_id: str, payload: ScrobblePayload = ScrobblePayload()):
    """Reports playback to Navidrome. Non-fatal by design."""
    config = load_config()
    try:
        navidrome_client.scrobble(
            config.get("navidrome_url", ""),
            config.get("navidrome_username", ""),
            config.get("navidrome_password", ""),
            track_id,
            now_playing=payload.now_playing,
        )
        if not payload.now_playing:
            navidrome_reader.bump_cached_play_count(track_id)   # a counted play: keep the Library's play-count filter current
        return {"ok": True}
    except navidrome_client.NavidromeError as e:
        return {"ok": False, "error": str(e)}


class FavoritePayload(BaseModel):
    starred: bool


class RatingPayload(BaseModel):
    rating: int


@router.post("/tracks/{track_id}/favorite")
def favorite_track(track_id: str, payload: FavoritePayload):
    config = load_config()
    try:
        return {"ok": True, **navidrome_client.set_starred(
            config.get("navidrome_url", ""),
            config.get("navidrome_username", ""),
            config.get("navidrome_password", ""),
            track_id, payload.starred,
        )}
    except navidrome_client.NavidromeError as e:
        return {"ok": False, "error": str(e)}


@router.post("/tracks/{track_id}/rating")
def rate_track(track_id: str, payload: RatingPayload):
    config = load_config()
    rating = max(0, min(5, int(payload.rating)))
    try:
        return {"ok": True, **navidrome_client.set_rating(
            config.get("navidrome_url", ""),
            config.get("navidrome_username", ""),
            config.get("navidrome_password", ""),
            track_id, rating,
        )}
    except navidrome_client.NavidromeError as e:
        return {"ok": False, "error": str(e)}


class BulkTrackFavoritePayload(BaseModel):
    track_ids: List[str]
    starred: bool


class BulkTrackRatingPayload(BaseModel):
    track_ids: List[str]
    rating: int


@router.post("/tracks/bulk-favorite")
def favorite_tracks(payload: BulkTrackFavoritePayload):
    """Star / unstar several tracks in one request. Failures are reported per id, not fatal."""
    config = load_config()
    done, failed = [], []
    for track_id in dict.fromkeys(payload.track_ids):  # de-duplicated, order kept
        try:
            navidrome_client.set_starred(
                config.get("navidrome_url", ""), config.get("navidrome_username", ""),
                config.get("navidrome_password", ""), track_id, payload.starred,
            )
            done.append(track_id)
        except navidrome_client.NavidromeError:
            failed.append(track_id)
    return {"ok": not failed, "done": done, "failed": failed, "starred": payload.starred}


@router.post("/tracks/bulk-rating")
def rate_tracks(payload: BulkTrackRatingPayload):
    """Rate several tracks in one request (0 clears). Failures are reported per id."""
    config = load_config()
    rating = max(0, min(5, int(payload.rating)))
    done, failed = [], []
    for track_id in dict.fromkeys(payload.track_ids):
        try:
            navidrome_client.set_rating(
                config.get("navidrome_url", ""), config.get("navidrome_username", ""),
                config.get("navidrome_password", ""), track_id, rating,
            )
            done.append(track_id)
        except navidrome_client.NavidromeError:
            failed.append(track_id)
    return {"ok": not failed, "done": done, "failed": failed, "rating": rating}


class BulkAlbumFavoritePayload(BaseModel):
    album_ids: List[str]
    starred: bool


class BulkAlbumRatingPayload(BaseModel):
    album_ids: List[str]
    rating: int


# The two bulk routes are single-segment (`/albums/bulk-…`) so they can never be captured by `/albums/{album_id}/…`.
@router.post("/albums/bulk-favorite")
def favorite_albums(payload: BulkAlbumFavoritePayload):
    """Star / unstar several Navidrome albums in one request. Failures are reported per id, not fatal."""
    config = load_config()
    done, failed = [], []
    for album_id in dict.fromkeys(payload.album_ids):  # de-duplicated, order kept
        try:
            navidrome_client.set_album_starred(
                config.get("navidrome_url", ""), config.get("navidrome_username", ""),
                config.get("navidrome_password", ""), album_id, payload.starred,
            )
            navidrome_reader.update_cached_album_annotation(album_id, starred=payload.starred)
            done.append(album_id)
        except navidrome_client.NavidromeError:
            failed.append(album_id)
    return {"ok": not failed, "done": done, "failed": failed, "starred": payload.starred}


@router.post("/albums/bulk-rating")
def rate_albums(payload: BulkAlbumRatingPayload):
    """Rate several Navidrome albums in one request (0 clears). Failures are reported per id."""
    config = load_config()
    rating = max(0, min(5, int(payload.rating)))
    done, failed = [], []
    for album_id in dict.fromkeys(payload.album_ids):
        try:
            navidrome_client.set_album_rating(
                config.get("navidrome_url", ""), config.get("navidrome_username", ""),
                config.get("navidrome_password", ""), album_id, rating,
            )
            navidrome_reader.update_cached_album_annotation(album_id, rating=rating)
            done.append(album_id)
        except navidrome_client.NavidromeError:
            failed.append(album_id)
    return {"ok": not failed, "done": done, "failed": failed, "rating": rating}


@router.post("/albums/{album_id}/favorite")
def favorite_album(album_id: str, payload: FavoritePayload):
    """Star / unstar the Navidrome album itself (Albums tab heart)."""
    config = load_config()
    try:
        result = navidrome_client.set_album_starred(
            config.get("navidrome_url", ""),
            config.get("navidrome_username", ""),
            config.get("navidrome_password", ""),
            album_id, payload.starred,
        )
    except navidrome_client.NavidromeError as e:
        logging.getLogger(__name__).warning("Album %s of %s failed (album id %s): %s",
                                            "star" if payload.starred else "unstar", config.get("navidrome_url", ""), album_id, e)
        return {"ok": False, "error": str(e)}
    navidrome_reader.update_cached_album_annotation(album_id, starred=payload.starred)
    return {"ok": True, **result}


@router.post("/albums/{album_id}/rating")
def rate_album(album_id: str, payload: RatingPayload):
    """Rate the Navidrome album itself (Albums tab stars). 0 clears it."""
    config = load_config()
    rating = max(0, min(5, int(payload.rating)))
    try:
        result = navidrome_client.set_album_rating(
            config.get("navidrome_url", ""),
            config.get("navidrome_username", ""),
            config.get("navidrome_password", ""),
            album_id, rating,
        )
    except navidrome_client.NavidromeError as e:
        return {"ok": False, "error": str(e)}
    navidrome_reader.update_cached_album_annotation(album_id, rating=rating)
    return {"ok": True, **result}


class TagEditPayload(BaseModel):
    updates: Dict[str, str]


@router.post("/tracks/{track_id}/tags")
def update_tags(track_id: str, payload: TagEditPayload):
    """Writes title/artist/album/etc. edits to the file via mutagen."""
    config = load_config()
    music_root = config.get("music_root", "")
    backup_root = config.get("backup_root", "")
    if not (music_root and backup_root):
        raise HTTPException(
            status_code=400,
            detail="Music root and backup folder must both be configured in Settings first.",
        )

    updates = {k: v for k, v in payload.updates.items() if k in mutagen_writer.EDITABLE_TAG_KEYS}
    if not updates:
        raise HTTPException(status_code=400, detail="No editable fields provided.")

    try:
        track = navidrome_reader.get_track_by_id(config, track_id)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if track is None:
        raise HTTPException(status_code=404, detail="Track not found")

    resolved_path = navidrome_reader.get_track_path(config, track_id)
    track_for_write = dict(track, path=resolved_path or track["path"])

    result = mutagen_writer.commit_tag_edits(track_for_write, updates, music_root, backup_root)

    field_results = result.get("results", {})
    cache_patch = {}
    if field_results.get("title") is True:
        cache_patch["track"] = updates["title"]
    if field_results.get("artist") is True:
        cache_patch["artist"] = updates["artist"]
    if field_results.get("album") is True:
        cache_patch["album"] = updates["album"]
    if cache_patch:
        navidrome_reader.update_cached_track_fields(track_id, cache_patch)

    navidrome_scan = None
    if config.get("navidrome_auto_scan") and result.get("success"):
        try:
            navidrome_scan = navidrome_client.trigger_scan(
                config.get("navidrome_url", ""),
                config.get("navidrome_username", ""),
                config.get("navidrome_password", ""),
                full=bool(config.get("navidrome_full_scan")),
            )
            navidrome_scan["triggered"] = True
            library_sync.nudge()
        except navidrome_client.NavidromeError as e:
            navidrome_scan = {"triggered": False, "error": str(e)}

    return {"result": result, "navidrome_scan": navidrome_scan}


@router.get("/tracks/{track_id}/details")
def track_details(track_id: str):
    config = load_config()
    try:
        details = navidrome_reader.get_track_details(config, track_id)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if details is None:
        raise HTTPException(status_code=404, detail="Track not found")
    if listenbrainz.enabled(config):
        _add_listeners(config, track_id, details)
    return details


def _add_listeners(config: dict, track_id: str, details: dict) -> None:
    """The ListenBrainz listener count the popularity sort uses, as a row of the Advanced / MusicBrainz section."""
    try:
        track = navidrome_reader.get_track_by_id(config, track_id) or {}
    except navidrome_reader.NavidromeReaderError:
        track = {}
    advanced = details.setdefault("advanced", {})
    mbid = (track.get("mbid") or advanced.get("MB Track ID") or "").strip().lower()
    if not mbid:
        return
    n = listenbrainz.user_count(mbid)
    advanced["ListenBrainz listeners"] = f"{n:,}" if n is not None else "no data (not fetched yet, or none on ListenBrainz)"


@router.get("/tracks/{track_id}")
def track_by_id(track_id: str):
    """Lightweight per-track lookup from the in-memory cache (#2) — used by
    the player on boot to restore the last now-playing item without the
    full /details payload (which reads live from disk via mutagen)."""
    config = load_config()
    try:
        track = navidrome_reader.get_track_by_id(config, track_id)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if track is None:
        raise HTTPException(status_code=404, detail="Track not found")
    return track
