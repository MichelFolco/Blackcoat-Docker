"""Artist detail screen (GM.detail, kind "artist").

One read endpoint merges two sources: the library cache (albums, counts, genres: navidrome_reader) and Navidrome's
own artist data (biography, links, similar artists, image, the user's star/rating: Subsonic getArtist /
getArtistInfo2). Navidrome-side failures are non-fatal: with no metadata agent configured the screen still shows
the library half.
"""
from __future__ import annotations

import html
import json
import re
import threading
import time
from urllib.parse import quote
from typing import Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel

from .. import artist_art, artist_origin, discover, listenbrainz, navidrome_client, navidrome_reader, similar_artists
from ..config import load_config
from ..criteria import evaluate as _ev
from ..criteria.model import Condition

router = APIRouter(prefix="/api/artists", tags=["artists"])

# name -> Navidrome artist, rebuilt at most every few minutes: getArtists returns the whole library index, far
# too heavy to fetch on every screen open, and artists rarely change.
_INDEX_TTL = 600
_index_lock = threading.Lock()
_index: Dict[str, dict] = {}
_index_at = 0.0


def _creds(config: dict) -> tuple:
    return (
        config.get("navidrome_url", ""),
        config.get("navidrome_username", ""),
        config.get("navidrome_password", ""),
    )


def _index_rows(config: dict) -> Dict[str, dict]:
    """Navidrome's artist index by lower-case name (cached, see _INDEX_TTL); empty when unreachable."""
    global _index, _index_at
    with _index_lock:
        if time.time() - _index_at > _INDEX_TTL or not _index:
            try:
                rows = navidrome_client.get_artists_index(*_creds(config))
            except navidrome_client.NavidromeError:
                return _index
            _index = {(r.get("name") or "").lower(): r for r in rows if r.get("name")}
            _index_at = time.time()
        return _index


def _resolve_id(config: dict, name: str) -> str:
    """Navidrome artist id for a name (case-insensitive exact match); '' when unknown or unreachable."""
    return (_index_rows(config).get(name.lower()) or {}).get("id", "")


_TAG = re.compile(r"<[^>]+>")
_READ_MORE = re.compile(r"\s*Read more on Last\.fm\.?\s*$", re.IGNORECASE)


def _clean_bio(raw: str) -> str:
    """Navidrome hands back the Last.fm biography with an HTML 'Read more' link on the end. The screen shows
    plain text and links to Last.fm separately, so strip the markup and that trailer."""
    text = html.unescape(_TAG.sub("", raw or "")).strip()
    return _READ_MORE.sub("", text).strip()


# ── the Artists tab ─────────────────────────────────────────────────
_SORTS = {"name", "albums", "tracks", "rating", "added", "plays", "country", "random"}


def _enriched_rows(config: dict) -> List[dict]:
    """Every album artist with its library counts, Navidrome's rating / star / picture and its origin."""
    index = _index_rows(config)
    rows = navidrome_reader.get_artist_rows(config)
    for r in rows:
        rec = index.get(r["artist"].lower()) or {}
        o = artist_origin.origin_for(r["artist"])
        place = o["area"] or o["begin_area"]
        r.update({
            "country_code": o["country_code"], "country": o["country"], "area": o["area"], "begin_area": o["begin_area"],
            "origin_source": o["source"],
            "place": place if place and place != o["country"] else "",
            "rating": rec.get("userRating") or 0, "starred": bool(rec.get("starred")),
            "artist_id": r["artist_id"] or rec.get("id", ""),
            "image_art": rec.get("coverArt") or (f"ar-{r['artist_id'] or rec.get('id', '')}" if (r["artist_id"] or rec.get("id")) else ""),
        })
    return rows


def _lower_set(values: List[str]) -> set:
    return {v.strip().lower() for v in values if v and v.strip()}


def _conditions(artists: List[str], genres: List[str], countries: List[str], areas: List[str], raw: List[str]) -> List[Condition]:
    """The tab's filter as criteria conditions: each `cond` query value is one JSON {field, op, values, negate}. The
    older plain `artist` / `genre` / `country` / `area` values are still read: artists, countries and areas match ANY
    of their values (one condition each), every genre must hold (one condition per genre)."""
    out: List[Condition] = []
    for text in raw:
        try:
            out.append(Condition(**json.loads(text)))
        except (ValueError, TypeError) as e:
            raise HTTPException(status_code=400, detail=f"Bad filter condition: {e}") from e
    clean = lambda values: [v.strip() for v in values if v and v.strip()]  # noqa: E731
    for field, values in (("albumartist", clean(artists)), ("country", clean(countries)), ("area", clean(areas))):
        if values:
            out.append(Condition(field=field, op="is", values=values))
    out.extend(Condition(field="genre", op="is", values=[g]) for g in clean(genres))
    return out


def _filter(rows: List[dict], search: str, conds: List[Condition], skip: str = "") -> List[dict]:
    """Free text over name, country and place, then every condition (artist, genre, country, area; several values on
    one condition mean any of them). `skip` leaves out the conditions on one field."""
    q = _ev.fold(search or "")
    keep = _ev.build_artist_matcher(conds, skip_fields=(skip,) if skip else ())
    out = []
    for r in rows:
        if q and q not in _ev.fold(" ".join((r["artist"], r["country"], r["area"], r["begin_area"]))):
            continue
        if keep(r):
            out.append(r)
    return out


def _sorted(rows: List[dict], sort: str, direction: str, seed: str) -> List[dict]:
    if sort == "random":
        return sorted(rows, key=lambda r: _ev.random_sort_key(r["artist"].lower(), seed))
    name = lambda r: _ev.fold(r["artist"])  # noqa: E731
    keys = {
        "name": name,
        "albums": lambda r: (r["albums"], name(r)),
        "tracks": lambda r: (r["track_count"], name(r)),
        "rating": lambda r: (r["rating"], name(r)),
        "added": lambda r: (r["added"], name(r)),
        "plays": lambda r: (r.get("plays") or 0, name(r)),     # total plays of the artist's tracks
        "country": lambda r: (not r["country"], _ev.fold(r["country"]), name(r)),   # unknown last when ascending
    }
    return sorted(rows, key=keys.get(sort, name), reverse=(direction == "desc"))


@router.get("")
def list_artists(
    search: str = "",
    artist: List[str] = Query([]),
    genre: List[str] = Query([]),
    country: List[str] = Query([]),
    area: List[str] = Query([]),
    cond: List[str] = Query([]),     # conditions, each a JSON {field, op, values, negate} (see _conditions)
    page: int = Query(1, ge=1),
    page_size: int = Query(100, ge=1, le=500),
    sort: str = Query("name"),
    dir: str = Query("asc", pattern="^(asc|desc)$"),
    random_seed: str = "",
):
    """The Artists tab: one row per album artist, filtered, sorted and paged like /api/albums."""
    config = load_config()
    if sort not in _SORTS:
        raise HTTPException(status_code=400, detail=f"Unknown sort: {sort}")
    try:
        conds = _conditions(artist, genre, country, area, cond)
        rows = _sorted(_filter(_enriched_rows(config), search, conds), sort, dir, random_seed)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    offset = (page - 1) * page_size
    return {"artists": rows[offset: offset + page_size], "total": len(rows), "page": page, "page_size": page_size,
            "origin": artist_origin.worker.status()}


_KIND_FIELD = {"artist": "albumartist", "genre": "genre", "country": "country", "area": "area"}


def _pool_counts(config: dict, conds: List[Condition]) -> Dict[str, Dict[str, int]]:
    """For each pill type: value -> artists, counted over the artists passing every condition."""
    pool = _filter(_enriched_rows(config), "", conds)
    out: Dict[str, Dict[str, int]] = {}
    countries, areas = navidrome_reader._origin_counts(pool, "artist")
    for kind in ("artist", "genre", "country", "area"):
        counts: Dict[str, int] = {}
        if kind == "country":
            counts = countries
        elif kind == "area":
            counts = areas
        else:
            for r in pool:
                if kind == "artist":
                    counts[r["artist"]] = r["albums"]       # an artist's number is its albums
                    continue
                for v in r["genres"]:
                    counts[v] = counts.get(v, 0) + 1
        out[kind] = counts
    return out


def _chosen_values(conds: List[Condition], kind: str) -> set:
    return {v.lower() for v in navidrome_reader._chosen_conds(conds, _KIND_FIELD[kind])}


@router.get("/suggest")
def suggest_artists(
    q: str = "",
    artist: List[str] = Query([]),
    genre: List[str] = Query([]),
    country: List[str] = Query([]),
    area: List[str] = Query([]),
    cond: List[str] = Query([]),
    limit: int = Query(6, ge=1, le=50),
    browse: bool = False,       # a pill's "Add to ..." popup: up to `limit` rows per section even before typing
):
    """Typeahead for the Artists tab: Genres, Artists, Countries and Areas that would still leave artists."""
    config = load_config()
    ql = _ev.fold(q.strip())
    try:
        conds = _conditions(artist, genre, country, area, cond)
        counts = _pool_counts(config, conds)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    out: dict = {"random_pick": None}
    for kind, key in (("genre", "genres"), ("artist", "artists"), ("country", "countries"), ("area", "areas")):
        chosen = _chosen_values(conds, kind)
        rows = [(n, c) for n, c in counts[kind].items() if n.lower() not in chosen and (not ql or ql in _ev.fold(n))]
        rows.sort(key=lambda r: (not _ev.fold(r[0]).startswith(ql), -r[1], r[0].lower()))
        out[key] = {"items": [{"name": n, "count": c} for n, c in rows[: (3 if not (ql or browse) else limit)]], "total": len(rows)}
    return out


@router.get("/suggest/category")
def suggest_artists_category(
    category: str = Query(..., pattern="^(artist|genre|country|area)$"),
    artist: List[str] = Query([]),
    genre: List[str] = Query([]),
    country: List[str] = Query([]),
    area: List[str] = Query([]),
    cond: List[str] = Query([]),
):
    config = load_config()
    try:
        conds = _conditions(artist, genre, country, area, cond)
        counts = _pool_counts(config, conds)[category]
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    chosen = _chosen_values(conds, category)
    rows = sorted(((n, c) for n, c in counts.items() if n.lower() not in chosen), key=lambda r: (-r[1], r[0].lower()))
    return {"items": [{"name": n, "count": c} for n, c in rows], "total": len(rows)}


@router.get("/values")
def artist_values(
    field: str = Query(..., pattern="^(albumartist|genre|country|area)$"),
    q: str = "",
    limit: int = Query(40, ge=1, le=100),
    cond: List[str] = Query([]),
):
    """Values for the filter editor's text box in the Artists tab: the values of one field among the artists the
    given conditions leave (the caller leaves out the condition being edited), counted in artists, narrowed by `q`."""
    kind = {"albumartist": "artist", "genre": "genre", "country": "country", "area": "area"}[field]
    config = load_config()
    try:
        counts = _pool_counts(config, _conditions([], [], [], [], cond))[kind]
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return navidrome_reader._ranked_values(counts, q, limit)


@router.get("/origin/status")
def origin_status():
    """Progress of the background MusicBrainz lookups: total / known / pending / no_id artists."""
    return artist_origin.worker.status()


@router.get("/origin/countries")
def origin_countries():
    return {"countries": sorted(({"code": c, "name": n} for c, n in artist_origin.COUNTRIES.items() if c not in artist_origin.UNSPECIFIC), key=lambda x: x["name"])}


class OriginOverride(BaseModel):
    artists: List[str]
    country_code: str = ""     # empty country and area clears the hand-set origin
    area: str = ""


@router.post("/origin/override")
def origin_override(payload: OriginOverride):
    """Sets the country (and optionally the area) of artists by hand; it wins over MusicBrainz."""
    try:
        for name in payload.artists:
            artist_origin.set_override(name, payload.country_code, payload.area)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    artist_origin.worker.nudge()
    return {"ok": True, "count": len(payload.artists)}


@router.get("/origin")
def artist_origin_lookup(artist: str = Query(...)):
    """Where one album artist comes from (country, flag code, area): the Visualizer's artist line. Local data only."""
    o = artist_origin.origin_for(artist)
    place = o["area"] or o["begin_area"]
    return {
        "artist": artist, "country": o["country"], "country_code": o["country_code"],
        "area": o["area"], "begin_area": o["begin_area"],
        "place": place if place and place != o["country"] else "",
    }


@router.get("/detail")
def artist_detail(artist: str = Query(...), artist_id: str = Query(""), mbid: str = Query("")):
    config = load_config()
    try:
        local = navidrome_reader.get_artist_local(config, artist)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    mbid = artist_origin.clean_mbid(mbid)
    if not local["albums"] and not artist_id and not mbid:
        raise HTTPException(status_code=404, detail="Artist not found")

    aid = artist_id or local["artist_id"] or _resolve_id(config, artist)
    record: dict = {}
    info: dict = {}
    if aid:
        try:
            record = navidrome_client.get_artist(*_creds(config), aid)
        except navidrome_client.NavidromeError:
            record = {}
        try:
            info = navidrome_client.get_artist_info(*_creds(config), aid)
        except navidrome_client.NavidromeError:
            info = {}

    first_cover = local["albums"][0]["cover_track_id"] if local["albums"] else ""
    remote = not local["albums"] and not aid       # an artist the library does not have (opened from Discover)
    name = record.get("name") or artist
    o = artist_origin.origin_for(name)      # same data as the Artists tab's Country and Area filters
    return {
        "artist": name,
        "country": o["country"], "country_code": o["country_code"], "area": o["area"], "begin_area": o["begin_area"], "origin_source": o["source"],
        "artist_id": aid,
        "bio": _clean_bio(info.get("biography", "")),
        "musicbrainz_id": info.get("musicBrainzId", "") or mbid,
        "remote": remote,
        "discover_image": f"/api/artists/discover/image?mbid={mbid}" if remote and mbid else "",
        "lastfm_url": info.get("lastFmUrl", ""),
        "similar": [
            {"id": s.get("id", ""), "name": s.get("name", ""), "album_count": s.get("albumCount", 0)}
            for s in (info.get("similarArtist") or []) if s.get("name")
        ],
        "starred": bool(record.get("starred")),
        "rating": record.get("userRating") or 0,
        "image_art": record.get("coverArt") or (f"ar-{aid}" if aid else ""),
        "fallback_cover_track_id": first_cover,
        # Pictures, backdrops, banner, logo from the artist's folder in the library; None when it has none.
        "local_art": artist_art.describe(config, artist, lambda kind, n, v: f"/api/artists/local-art?artist={quote(artist)}&kind={kind}&n={n}&v={v}"),
        **local,
    }


@router.get("/similar")
def artist_similar(artist: str = Query(...), mbid: str = Query("")):
    """ListenBrainz's similar artists, split into library / not in library. `note` says why both are empty."""
    config = load_config()
    empty = {"library": [], "missing": []}
    if not listenbrainz.enabled(config):
        return {**empty, "note": "Turn on ListenBrainz in Settings to see suggestions."}
    index = _index_rows(config)
    try:
        mbid = artist_origin.clean_mbid(mbid) or similar_artists.find_mbid(config, artist, index.get(artist.strip().lower()) or {})
        if not mbid:
            return {**empty, "note": "This artist has no MusicBrainz id in its tags."}
        out = similar_artists.split(similar_artists.fetch(mbid), artist, mbid, index, navidrome_reader._snapshot())
    except (similar_artists.SimilarError, navidrome_reader.NavidromeReaderError) as e:
        return {**empty, "note": str(e)}
    hidden = discover.hidden_mbids()
    out["missing"] = [m for m in out["missing"] if m["mbid"] not in hidden]
    return {**out, "note": "" if out["library"] or out["missing"] else "ListenBrainz has no similar artists for this one yet."}


@router.get("/frame")
def artist_frame(artist: str = Query(...)):
    """What the picture frame shows on an artist's portrait besides the logo: the flag's country and the artist's own rating / star.
    Light (cached index + origin store): the Queue drawer's slideshow asks for it on every artist change."""
    config = load_config()
    rec = _index_rows(config).get(artist.strip().lower()) or {}
    o = artist_origin.origin_for(artist)
    return {"artist": artist, "country": o["country"], "country_code": o["country_code"],
            "rating": rec.get("userRating") or 0, "starred": bool(rec.get("starred"))}


@router.get("/pictures")
def artist_pictures(artist: str = Query(...)):
    """The artist's folder pictures as image URLs, for the Queue tab's art frame: `pictures` (folder.jpg, backdrops, thumbnail, clear
    art, any other .webp) are shown in turn, `banner` (else `logo`) is what the folded frame shows. Lighter than
    /detail: no Navidrome calls."""
    art = artist_art.describe(load_config(), artist, lambda kind, n, v: f"/api/artists/local-art?artist={quote(artist)}&kind={kind}&n={n}&v={v}") or {}
    return {
        "pictures": [p for p in [art.get("primary"), *(art.get("backdrops") or []), art.get("thumb"), art.get("clearart"), *(art.get("extras") or [])] if p],   # folder.jpg first, any other .webp last
        # What a details screen may use as its background, picked at random: the folder's pictures, backdrops, thumb and any other
        # image; never the logo, the banner or the transparent clear art (they are not backgrounds).
        "backdrop_pool": [p for p in [art.get("primary"), *(art.get("backdrops") or []), art.get("thumb"), *(art.get("extras") or [])] if p],
        "banner": art.get("banner"),    # banner.jpg of the folder, when present: what the folded frame shows
        "logo": art.get("logo"),        # logo.png: shown folded when there is no banner
    }


@router.get("/local-art")
def artist_local_art(artist: str = Query(...), kind: str = Query(...), n: int = Query(0, ge=0), v: int = 0):
    """One image from the artist's folder. The file is found again from the artist's name, never from a path."""
    path = artist_art.file_for(load_config(), artist, kind, n)
    if not path:
        raise HTTPException(status_code=404, detail="No such image")
    # `v` (the file's modification time) is part of the URL, so a replaced file gets a new URL.
    return FileResponse(path, headers={"Cache-Control": "private, max-age=604800"})


@router.get("/image")
def artist_image(art: str = Query(...), size: int = Query(800, ge=32, le=1600)):
    """Proxies Navidrome's artist picture so credentials stay on the server."""
    config = load_config()
    try:
        body, content_type = navidrome_client.get_cover_art(*_creds(config), art, size=size)
    except navidrome_client.NavidromeError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    return Response(content=body, media_type=content_type, headers={"Cache-Control": "private, max-age=86400"})


class FavoritePayload(BaseModel):
    starred: bool


class RatingPayload(BaseModel):
    rating: int


@router.post("/{artist_id}/favorite")
def favorite_artist(artist_id: str, payload: FavoritePayload):
    config = load_config()
    try:
        navidrome_client.set_artist_starred(*_creds(config), artist_id, payload.starred)
        return {"ok": True}
    except navidrome_client.NavidromeError as e:
        return {"ok": False, "error": str(e)}


@router.post("/{artist_id}/rating")
def rate_artist(artist_id: str, payload: RatingPayload):
    config = load_config()
    try:
        navidrome_client.set_artist_rating(*_creds(config), artist_id, payload.rating)
        return {"ok": True}
    except navidrome_client.NavidromeError as e:
        return {"ok": False, "error": str(e)}
