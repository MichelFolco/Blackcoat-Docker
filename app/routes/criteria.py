from __future__ import annotations

from typing import List, Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .. import navidrome_client, navidrome_reader
from ..config import load_config
from ..criteria import fields as F
from ..criteria.model import Condition, Criteria, sort_from_library

router = APIRouter(prefix="/api/criteria", tags=["criteria"])


@router.get("/fields")
def get_fields():
    """The field catalogue the filter UI renders from, plus what the connected Navidrome supports.
    `smart_playlists_supported` is false only when the server is older than F.MIN_SERVER; an unreadable version
    counts as supported (the save itself will report the real error)."""
    config = load_config()
    version = navidrome_client.get_server_version(
        config.get("navidrome_url", ""), config.get("navidrome_username", ""), config.get("navidrome_password", ""))
    payload = F.catalogue_payload()
    payload["server_version"] = ".".join(str(n) for n in version) if version else ""
    payload["min_server"] = ".".join(str(n) for n in F.MIN_SERVER)
    payload["smart_playlists_supported"] = version is None or version >= F.MIN_SERVER
    return payload


# ---------------------------------------------------------------------------
# Library reads on the criteria model (Smart Playlists plan, part F). POST bodies carry the criteria JSON, so a
# long filter never meets a URL-length limit. The old GET endpoints (/api/tracks, /api/facets, /api/suggest) stay for
# Albums, Artists and the Rule List and run on the same evaluator.
# ---------------------------------------------------------------------------

class LibrarySort(BaseModel):
    """The Library's own sort key and direction. The server maps it to a catalogue field (F.LIBRARY_SORT_MAP), so
    the first Library render does not wait for, or hard-code, the field catalogue. Overrides `criteria.sort`."""
    key: str
    dir: Literal["asc", "desc"] = "asc"


class _Query(BaseModel):
    criteria: Criteria = Field(default_factory=Criteria)
    library_sort: Optional[LibrarySort] = None
    random_seed: str = ""
    group_albums: bool = False      # Library "Group by album": albums stay together whatever the sort

    def resolved(self) -> Criteria:
        if self.library_sort is None:
            return self.criteria
        return self.criteria.model_copy(update={"sort": sort_from_library(self.library_sort.key, self.library_sort.dir)})


class TracksQuery(_Query):
    page: int = Field(1, ge=1)
    page_size: int = Field(50, ge=1, le=500)


class SuggestQuery(BaseModel):
    criteria: Criteria = Field(default_factory=Criteria)
    q: str = ""
    limit: int = Field(6, ge=1, le=40)
    browse: bool = False        # most common values with no random discovery picks (the pill's "Add to ..." popup)


class SuggestCategoryQuery(BaseModel):
    criteria: Criteria = Field(default_factory=Criteria)
    category: Literal["artist", "album", "genre", "country", "area"]


class ValuesQuery(BaseModel):
    """The editor's value list for one field. scope=tracks (Library): `criteria` holds the other filters.
    scope=albums (Albums tab): the pills and conditions of that tab, counted in albums."""
    field: Literal["albumartist", "artist", "album", "genre", "recordlabel", "country", "area"]
    q: str = ""
    limit: int = Field(40, ge=1, le=100)
    scope: Literal["tracks", "albums"] = "tracks"
    criteria: Criteria = Field(default_factory=Criteria)
    artists: List[str] = Field(default_factory=list)
    albums: List[str] = Field(default_factory=list)
    genres: List[str] = Field(default_factory=list)
    conds: List[Condition] = Field(default_factory=list)


class FacetsQuery(BaseModel):
    criteria: Criteria = Field(default_factory=Criteria)


def _read(fn, *args, **kwargs):
    try:
        return fn(load_config(), *args, **kwargs)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.post("/tracks")
def query_tracks(body: TracksQuery):
    """One page of matching tracks (shape of GET /api/tracks) plus `skipped` (indexes of conditions the cache cannot
    evaluate), `skipped_preserved` and `sort_skipped`."""
    return _read(navidrome_reader.query_tracks, body.resolved(), random_seed=body.random_seed,
                 page=body.page, page_size=body.page_size, group_albums=body.group_albums)


@router.post("/track-ids")
def query_track_ids(body: _Query):
    """Every matching track id in sort order, for queue-all and select-all."""
    return _read(navidrome_reader.query_track_ids, body.resolved(), random_seed=body.random_seed, group_albums=body.group_albums)


@router.post("/facets")
def query_facets(body: FacetsQuery):
    return _read(navidrome_reader.query_facets, body.criteria)


@router.post("/suggest")
def query_suggest(body: SuggestQuery):
    return _read(navidrome_reader.query_suggestions, body.criteria, q=body.q, limit=body.limit, browse=body.browse)


@router.post("/values")
def query_values(body: ValuesQuery):
    """Values for the filter editor's text box (Artist, Genre, Album, Label), from the tracks (or albums) that match
    the other filters, most common first, narrowed by `q`."""
    if body.scope == "albums":
        return _read(navidrome_reader.query_album_values, body.field, q=body.q, limit=body.limit,
                     artists=body.artists, albums=body.albums, genres=body.genres, conds=body.conds)
    return _read(navidrome_reader.query_values, body.criteria, body.field, q=body.q, limit=body.limit)


@router.post("/suggest/category")
def query_suggest_category(body: SuggestCategoryQuery):
    return _read(navidrome_reader.query_suggestion_category, body.criteria, body.category)
