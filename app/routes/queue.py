from __future__ import annotations

import asyncio
import json
import logging
import random
from typing import Dict, List, Literal, Optional, Set

from fastapi import APIRouter, Depends, Header, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import conint, BaseModel

from ..config import load_config, save_config
from ..dj.crawler import levels, preferences
from .. import dj, listenbrainz, navidrome_client, navidrome_reader, queue_store
from ..config import load_config
from ..criteria.model import Condition

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/queue", tags=["queue"])


class _ConnectionManager:
    """Tracks connected WebSocket clients, grouped by queue session (one session per device; several tabs of one
    device share it), and sends each queue event only to the sockets of the session it belongs to. queue_store
    calls back into this synchronously (it has no asyncio dependency of its own — see queue_store._notify); this
    class bridges that into the running event loop."""

    def __init__(self):
        self._clients: Dict[str, Set[WebSocket]] = {}
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect(self, ws: WebSocket, session: str) -> None:
        await ws.accept()
        self._clients.setdefault(session, set()).add(ws)

    def disconnect(self, ws: WebSocket, session: str) -> None:
        group = self._clients.get(session)
        if group is not None:
            group.discard(ws)
            if not group:
                del self._clients[session]

    def active_sessions(self) -> Set[str]:
        return set(self._clients)

    async def _broadcast(self, session: str, payload: dict) -> None:
        dead = []
        text = json.dumps(payload, separators=(",", ":"))   # once, however many tabs of this device are open
        for ws in list(self._clients.get(session, ())):
            try:
                await ws.send_text(text)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws, session)

    def notify(self, session: str, event: str, state: dict) -> None:
        """Sync entry point called from queue_store (which may run on a
        FastAPI threadpool worker thread, not the event loop itself) —
        schedules the actual async send on the loop that's running the
        WebSocket connections."""
        if self._loop is None or session not in self._clients:
            return
        payload = {"revision": state["revision"], "event": event, "state": state}
        try:
            asyncio.run_coroutine_threadsafe(self._broadcast(session, payload), self._loop)
        except RuntimeError:
            pass  # loop already shutting down


manager = _ConnectionManager()
queue_store.set_change_listener(manager.notify)
queue_store.set_active_sessions_provider(manager.active_sessions)


# Automatic continuation is delegated to the active Auto DJ provider (app/dj). Swap providers there, not here.
queue_store.set_continuation_provider(dj.continuation)
queue_store.set_batch_size_provider(dj.batch_size)


# Guard against queueing the whole library by accident: one action may carry at most MAX_BATCH tracks, and appending may
# not take the upcoming queue past MAX_QUEUE. Enforced here so every entry point (Library selection, Albums / Artists tabs,
# details screens, the API) is covered, with no dialog: the request is refused with a message that says what to do.
MAX_BATCH = 2000
MAX_QUEUE = 5000


def client_session(x_client_id: str = Header(default="", alias="X-Client-Id")) -> str:
    """Which queue a REST call acts on: the id the browser keeps in localStorage (GM.clientId) and sends as
    X-Client-Id. Not authentication — any client on the network can name any session. No id (curl, an old cached
    page) means the shared default session; a malformed one is refused."""
    sid = (x_client_id or "").strip()
    if not sid:
        return queue_store.DEFAULT_SESSION
    if not queue_store.valid_session_id(sid):
        raise HTTPException(status_code=400, detail="Bad X-Client-Id: use 8 to 64 letters, digits, - or _.")
    return sid


def _guard(session: str, count: int, appending: bool = True) -> None:
    if count > MAX_BATCH:
        raise HTTPException(status_code=413, detail=f"That is {count:,} tracks. One add is limited to {MAX_BATCH:,}, so the whole library cannot land in the queue by accident. Narrow it down first.")
    if appending:
        queued = len(queue_store.get_state(session).get("items", []))
        if queued + count > MAX_QUEUE:
            raise HTTPException(status_code=413, detail=f"The queue would pass {MAX_QUEUE:,} tracks ({queued:,} queued, {count:,} more). Clear some of it first.")


class Element(BaseModel):
    """What the user added, as the queue panel lists it. `spec` is enough to describe or rebuild it."""
    key: Optional[str] = None
    kind: Literal["track", "selection", "album", "artist", "playlist", "filter", "audiomuse"]
    label: str
    spec: dict = {}


class AddPayload(BaseModel):
    element: Optional[Element] = None
    track_ids: List[str]
    source: str = "search"
    context_id: Optional[str] = None
    # Optional: order the ids like the track table for this sort before queueing (selection order is click order).
    sort: Optional[str] = None
    sort_dir: str = "asc"
    random_seed: str = ""
    shuffle: bool = False        # play-ids only: shuffle the whole list first (the first track played is random too)


class PlayNowPayload(BaseModel):
    element: Optional[Element] = None
    track_id: str
    source: str = "search"
    context_id: Optional[str] = None


class QueueContext(BaseModel):
    type: str
    id: str
    name: str


class ReplacePayload(BaseModel):
    element: Optional[Element] = None
    track_ids: List[str]
    context: Optional[QueueContext] = None
    source: str = "album"
    clear_history: bool = False   # also drop the played history


class PlayAlbumPayload(BaseModel):
    album: str
    artist: str = ""
    source: str = "album"


class AddAlbumsPayload(BaseModel):
    conds: List[dict] = []        # album-level conditions from the Albums tab (Condition dicts)
    search: str = ""
    artist: List[str] = []
    album: List[str] = []
    genre: List[str] = []
    sort: str = "album"
    dir: str = "asc"
    random_seed: str = ""
    replace: bool = False
    source: str = "album"


class AlbumRef(BaseModel):
    album: str
    artist: str = ""


class PlayAlbumsPayload(BaseModel):
    element: Optional[Element] = None   # set by the artist screen: the albums are one discography
    albums: List[AlbumRef]
    mode: str = "replace"        # replace = clear queue and start playing · next = after the current track · add = at the end
    source: str = "album"
    shuffle: bool = False        # replace only: shuffle every track of every album, the first one included


class PlayArtistsPayload(BaseModel):
    artists: List[str]
    mode: str = "replace"        # as PlayAlbumsPayload
    source: str = "artist"
    shuffle: bool = False


class RevisionedPayload(BaseModel):
    expected_revision: int


class RemoveManyPayload(BaseModel):
    item_ids: List[str]
    expected_revision: int


class ClearPayload(BaseModel):
    expected_revision: int
    clear_history: bool = False   # also drop the played history, not just the upcoming items


class MovePayload(BaseModel):
    item_id: str
    new_index: int
    expected_revision: int


class ShufflePayload(BaseModel):
    enabled: bool


class JumpPayload(BaseModel):
    item_id: str


class DJProviderPayload(BaseModel):
    provider: Optional[str] = None
    favorite: Optional[Literal["off", "album", "artist", "track"]] = None
    unplayed: Optional[bool] = None
    strength: Optional[conint(ge=0, le=100)] = None
    weights: Optional[Dict[str, conint(ge=0, le=100)]] = None
    batch: Optional[conint(ge=5, le=50)] = None


def _conflict(exc: queue_store.RevisionMismatch):
    raise HTTPException(
        status_code=409,
        detail={"error": "REVISION_MISMATCH", "revision": exc.current_revision, "state": exc.state},
    )


@router.get("")
def get_queue(session: str = Depends(client_session)):
    return queue_store.get_state(session)


@router.get("/next-for-preload")
def next_for_preload(session: str = Depends(client_session)):
    return {"item": queue_store.peek_next(session)}


def _ordered_ids(payload: AddPayload) -> List[str]:
    if not payload.sort:
        return payload.track_ids
    try:
        return navidrome_reader.order_track_ids(load_config(), payload.track_ids, payload.sort, payload.sort_dir, payload.random_seed)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


LISTED_ONE_BY_ONE = 25   # a bigger hand-picked selection is one element


def _elements(element: Optional[Element], ids: List[str], source: str) -> List[dict]:
    if element:
        return [element.model_dump()]
    if source in ("auto", "device"):
        return []
    if len(ids) > LISTED_ONE_BY_ONE:
        return [{"kind": "selection", "label": f"{len(ids):,} selected tracks", "spec": {"track_ids": ids}}]
    labels = _track_labels(ids)
    return [{"kind": "track", "label": labels.get(i, "Track"), "spec": {"track_id": i}, "track_ids": [i]} for i in dict.fromkeys(ids)]


def _album_elements(config, albums: List[dict]) -> List[dict]:
    out = []
    for a in albums:
        ids = navidrome_reader.get_albums_track_ids(config, [a])["track_ids"]
        label = " - ".join(x for x in (a.get("artist"), a.get("album")) if x)
        out.append({"kind": "album", "label": label, "spec": a, "track_ids": ids})
    return out


def _artist_elements(config, names: List[str]) -> List[dict]:
    return [{"kind": "artist", "label": n, "spec": {"artist": n},
             "track_ids": navidrome_reader.get_artists_track_ids(config, [n])["track_ids"]} for n in names]


@router.post("/add")
def add(payload: AddPayload, session: str = Depends(client_session)):
    _guard(session, len(payload.track_ids))
    return queue_store.add(session, _ordered_ids(payload), source=payload.source, context_id=payload.context_id, elements=_elements(payload.element, payload.track_ids, payload.source))


@router.post("/play-ids")
def play_ids(payload: AddPayload, session: str = Depends(client_session)):
    """Clear the queue and play these tracks (ordered like the table when `sort` is given, shuffled when `shuffle`
    is). Returns the queue state plus `started_track` so the browser can start playback without another round trip.
    The Library's selection bar uses it."""
    _guard(session, len(payload.track_ids), appending=False)
    ids = _ordered_ids(payload)
    if not ids:
        raise HTTPException(status_code=422, detail="No tracks to play")
    if payload.shuffle:
        ids = list(ids)
        random.shuffle(ids)
    state = queue_store.play_list(session, ids, source=payload.source, context=None, elements=_elements(payload.element, ids, payload.source))
    first = navidrome_reader.get_tracks_by_ids(load_config(), ids[:1])
    return {**state, "started_track": first[0] if first else None, "track_count": len(ids)}


@router.post("/play-next")
def play_next(payload: AddPayload, session: str = Depends(client_session)):
    _guard(session, len(payload.track_ids))
    return queue_store.play_next(session, _ordered_ids(payload), source=payload.source, context_id=payload.context_id, elements=_elements(payload.element, payload.track_ids, payload.source))


@router.post("/play-now")
def play_now(payload: PlayNowPayload, session: str = Depends(client_session)):
    return queue_store.play_now(session, payload.track_id, source=payload.source, context_id=payload.context_id, elements=_elements(payload.element, [payload.track_id], payload.source))


@router.post("/replace")
def replace(payload: ReplacePayload, session: str = Depends(client_session)):
    _guard(session, len(payload.track_ids), appending=False)
    context = payload.context.model_dump() if payload.context else None
    return queue_store.replace(session, payload.track_ids, context=context, source=payload.source, clear_history=payload.clear_history, elements=_elements(payload.element, payload.track_ids, payload.source))


@router.post("/play-album")
def play_album(payload: PlayAlbumPayload, session: str = Depends(client_session)):
    """Clear the queue, load one whole album (disc/track order) and start its first track — atomically.
    Returns the queue state plus `started_track` so the browser can start local playback without another
    round trip."""
    config = load_config()
    try:
        tracks = navidrome_reader.get_album_tracks(config, payload.album, payload.artist)
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if not tracks:
        raise HTTPException(status_code=404, detail=f"Album not found: {payload.album}")
    context = {"type": "album", "id": f"{payload.artist}\u0000{payload.album}", "name": payload.album}
    state = queue_store.play_list(session, [t["id"] for t in tracks], context=context, source=payload.source, elements=_album_elements(config, [{"album": payload.album, "artist": payload.artist}]))
    return {**state, "started_track": tracks[0], "track_count": len(tracks)}


@router.post("/play-albums")
def play_albums(payload: PlayAlbumsPayload, session: str = Depends(client_session)):
    """Albums-tab multi-selection: act on an explicit set of albums (the caller's order, each album's tracks in
    disc/track order). mode=replace clears the queue and starts the first track (returns `started_track`);
    next / add leave the current track and the rest of the queue alone."""
    if payload.mode not in ("replace", "next", "add"):
        raise HTTPException(status_code=400, detail="mode must be replace, next or add")
    config = load_config()
    found = navidrome_reader.get_albums_track_ids(config, [a.model_dump() for a in payload.albums])
    ids = found["track_ids"]
    if not ids:
        raise HTTPException(status_code=404, detail="None of those albums were found.")
    _guard(session, len(ids), appending=payload.mode != "replace")
    extra = {}
    if payload.mode == "replace":
        if payload.shuffle:
            ids = list(ids)
            random.shuffle(ids)
        state = queue_store.play_list(session, ids, source=payload.source, elements=([payload.element.model_dump()] if payload.element else _album_elements(config, [a.model_dump() for a in payload.albums])))
        first = navidrome_reader.get_tracks_by_ids(config, ids[:1])
        if first:
            extra["started_track"] = first[0]
    elif payload.mode == "next":
        state = queue_store.play_next(session, ids, source=payload.source, elements=([payload.element.model_dump()] if payload.element else _album_elements(config, [a.model_dump() for a in payload.albums])))
    else:
        state = queue_store.add(session, ids, source=payload.source, elements=([payload.element.model_dump()] if payload.element else _album_elements(config, [a.model_dump() for a in payload.albums])))
    return {**state, **extra, "album_count": found["album_count"], "track_count": len(ids)}


@router.post("/play-artists")
def play_artists(payload: PlayArtistsPayload, session: str = Depends(client_session)):
    """Artists-tab selection: every album of each artist (artist order as given, albums newest first)."""
    if payload.mode not in ("replace", "next", "add"):
        raise HTTPException(status_code=400, detail="mode must be replace, next or add")
    config = load_config()
    found = navidrome_reader.get_artists_track_ids(config, payload.artists)
    ids = found["track_ids"]
    if not ids:
        raise HTTPException(status_code=404, detail="None of those artists were found.")
    _guard(session, len(ids), appending=payload.mode != "replace")
    extra = {}
    if payload.mode == "replace":
        if payload.shuffle:
            ids = list(ids)
            random.shuffle(ids)
        state = queue_store.play_list(session, ids, source=payload.source, elements=_artist_elements(config, payload.artists))
        first = navidrome_reader.get_tracks_by_ids(config, ids[:1])
        if first:
            extra["started_track"] = first[0]
    elif payload.mode == "next":
        state = queue_store.play_next(session, ids, source=payload.source, elements=_artist_elements(config, payload.artists))
    else:
        state = queue_store.add(session, ids, source=payload.source, elements=_artist_elements(config, payload.artists))
    return {**state, **extra, "artist_count": found["artist_count"], "track_count": len(ids)}


@router.post("/add-albums")
def add_albums(payload: AddAlbumsPayload, session: str = Depends(client_session)):
    """Queue every album in the filtered Albums list (all pages): albums in grid order, tracks in
    disc/track order. `replace` swaps the upcoming queue instead of appending (current track keeps playing)."""
    config = load_config()
    try:
        found = navidrome_reader.get_filtered_albums_track_ids(
            config, search=payload.search, artists=payload.artist, albums=payload.album, genres=payload.genre,
            sort=payload.sort, direction=payload.dir if payload.dir in ("asc", "desc") else "asc",
            random_seed=payload.random_seed,
            conds=[Condition(**c) for c in payload.conds],
        )
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except (ValueError, TypeError) as e:
        raise HTTPException(status_code=400, detail=f"Bad filter condition: {e}") from e
    ids = found["track_ids"]
    if not ids:
        raise HTTPException(status_code=404, detail="No albums match these filters.")
    _guard(session, len(ids), appending=not payload.replace)
    groups: dict = {}   # the filtered Albums list is added as whole albums
    for t in navidrome_reader.get_tracks_by_ids(config, ids):
        groups.setdefault((t.get("album_artist") or t.get("artist") or "", t.get("album") or ""), []).append(t["id"])
    elements = [{"kind": "album", "label": " - ".join(x for x in k if x), "spec": {"artist": k[0], "album": k[1]}, "track_ids": v}
                for k, v in groups.items()]
    if payload.replace:
        state = queue_store.replace(session, ids, source=payload.source, elements=elements)
    else:
        state = queue_store.add(session, ids, source=payload.source, elements=elements)
    return {**state, "album_count": found["album_count"], "track_count": len(ids)}


@router.delete("/elements/{element_id}")
def remove_element(element_id: str, payload: RevisionedPayload, session: str = Depends(client_session)):
    try:
        return queue_store.remove_element(session, element_id, payload.expected_revision)
    except queue_store.RevisionMismatch as e:
        _conflict(e)
    except queue_store.QueueItemNotFound as e:
        raise HTTPException(status_code=404, detail="That entry is no longer in the queue.") from e


@router.post("/remove-many")
def remove_many(payload: RemoveManyPayload, session: str = Depends(client_session)):
    try:
        return queue_store.remove_many(session, payload.item_ids, payload.expected_revision)
    except queue_store.RevisionMismatch as e:
        _conflict(e)


@router.delete("/{item_id}")
def remove(item_id: str, payload: RevisionedPayload, session: str = Depends(client_session)):
    try:
        return queue_store.remove(session, item_id, payload.expected_revision)
    except queue_store.RevisionMismatch as e:
        _conflict(e)
    except queue_store.QueueItemNotFound:
        raise HTTPException(status_code=404, detail=f"Queue item not found: {item_id}")


@router.patch("/move")
def move(payload: MovePayload, session: str = Depends(client_session)):
    try:
        return queue_store.move(session, payload.item_id, payload.new_index, payload.expected_revision)
    except queue_store.RevisionMismatch as e:
        _conflict(e)
    except queue_store.QueueItemNotFound:
        raise HTTPException(status_code=404, detail=f"Queue item not found: {payload.item_id}")


@router.post("/clear")
def clear(payload: ClearPayload, session: str = Depends(client_session)):
    try:
        return queue_store.clear(session, payload.expected_revision, payload.clear_history)
    except queue_store.RevisionMismatch as e:
        _conflict(e)


@router.post("/shuffle")
def shuffle(payload: ShufflePayload, session: str = Depends(client_session)):
    return queue_store.set_shuffle(session, payload.enabled)


class SortPayload(BaseModel):
    by: str = "popularity"
    dir: str = "desc"


@router.post("/sort")
def sort_queue(payload: SortPayload, session: str = Depends(client_session)):
    """Order the upcoming tracks by ListenBrainz listeners (most first by default; tracks with no answer last)."""
    if payload.by != "popularity":
        raise HTTPException(status_code=400, detail="Only popularity is supported")
    if not listenbrainz.enabled(load_config()):
        raise HTTPException(status_code=400, detail="Turn on ListenBrainz popularity in Settings first.")
    try:
        mbids = {t["id"]: t.get("mbid") or "" for t in navidrome_reader._snapshot()}
    except navidrome_reader.NavidromeReaderError as e:
        raise HTTPException(status_code=400, detail=str(e))
    desc = payload.dir != "asc"

    def users(item: dict) -> int:
        n = listenbrainz.user_count(mbids.get(item["track_id"], ""))
        return -1 if n is None else n
    return queue_store.sort_upcoming(session, users, descending=desc)


@router.post("/autoplay")
def autoplay(payload: ShufflePayload, session: str = Depends(client_session)):
    return queue_store.set_autoplay(session, payload.enabled)


@router.post("/dj/start")
def start_dj(session: str = Depends(client_session)):
    """Clear what is up next and start Auto DJ from the playing track."""
    try:
        return queue_store.start_dj(session)
    except queue_store.NoDJSeed:
        raise HTTPException(status_code=409, detail="Nothing is playing.")
    except queue_store.NoDJTracks:
        raise HTTPException(status_code=404, detail="Auto DJ found no tracks for this one. The queue was not changed.")


@router.post("/jump")
def jump(payload: JumpPayload, session: str = Depends(client_session)):
    """Play any queue item, past or upcoming (click-to-play in the queue panel)."""
    try:
        return queue_store.jump(session, payload.item_id)
    except queue_store.QueueItemNotFound:
        raise HTTPException(status_code=404, detail=f"Queue item not found: {payload.item_id}")


@router.post("/previous")
def previous(session: str = Depends(client_session)):
    return queue_store.previous(session)


# ---- Devices (Settings > Devices): names, the list, moving a queue between devices ----

class DeviceNamePayload(BaseModel):
    name: str


class TransferPayload(BaseModel):
    source: str                  # the device whose queue is copied
    target: str                  # the device that receives it
    mode: str = "replace"        # replace = its upcoming queue · next = after its current track · add = at its end


def _track_labels(ids: List[str]) -> dict:
    try:
        found = navidrome_reader.get_tracks_by_ids(load_config(), [i for i in ids if i])
    except Exception:
        return {}
    return {t["id"]: " - ".join(x for x in (t.get("artist"), t.get("track")) if x) for t in found}


@router.get("/devices")
def get_devices(session: str = Depends(client_session)):
    rows = queue_store.list_sessions(manager.active_sessions())
    labels = _track_labels([r["current_track_id"] for r in rows])
    for r in rows:
        r["now_playing"] = labels.get(r["current_track_id"], "")
        r["self"] = r["id"] == session
    return {"self": session, "devices": rows}


@router.put("/device")
def set_device_name(payload: DeviceNamePayload, session: str = Depends(client_session)):
    return {"name": queue_store.set_name(session, payload.name)}


@router.post("/transfer")
def transfer(payload: TransferPayload, session: str = Depends(client_session)):
    """Copy a queue between this device and another. The caller must be one of the two ends. Playback is not
    controlled: the receiving device keeps playing its own current track and shows the new list."""
    if session not in (payload.source, payload.target):
        raise HTTPException(status_code=403, detail="A queue can only be sent from this device or to it.")
    if not (queue_store.valid_session_id(payload.source) and queue_store.valid_session_id(payload.target)):
        raise HTTPException(status_code=400, detail="Bad device id.")
    if payload.mode not in queue_store.TRANSFER_MODES:
        raise HTTPException(status_code=400, detail="mode must be replace, next or add")
    if payload.source == payload.target:
        raise HTTPException(status_code=400, detail="Pick a different device.")
    if not queue_store.session_exists(payload.target):
        raise HTTPException(status_code=404, detail="That device is gone.")
    src = queue_store.get_state(payload.source)
    count = len(src["items"]) + (1 if src["current"] else 0)
    _guard(payload.target, count, appending=payload.mode != "replace")
    try:
        sent = queue_store.transfer(payload.source, payload.target, payload.mode)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    except queue_store.QueueItemNotFound:
        raise HTTPException(status_code=404, detail="That device is gone.")
    return {"sent": sent, "state": queue_store.get_state(session)}


@router.delete("/devices/{device_id}")
def delete_device(device_id: str, session: str = Depends(client_session)):
    if device_id == session:
        raise HTTPException(status_code=400, detail="This is the device you are using.")
    if not queue_store.valid_session_id(device_id) or device_id == queue_store.DEFAULT_SESSION:
        raise HTTPException(status_code=400, detail="Bad device id.")
    if device_id in manager.active_sessions():
        raise HTTPException(status_code=409, detail="That device is connected right now.")
    if not queue_store.delete_session(device_id):
        raise HTTPException(status_code=404, detail="That device is gone.")
    return {"ok": True}


def _dj_state() -> dict:
    config = load_config()
    weights, strength = levels(config)
    return {"active": dj.active_name(config), "providers": dj.available(),
            "favorite": preferences(config)[0], "unplayed": preferences(config)[1], "strength": strength,
            "weights": weights, "batch": dj.batch_size(config)}


@router.get("/dj")
def get_dj():
    """The Auto DJ choices, shared by every device."""
    return _dj_state()


@router.post("/dj")
def set_dj(payload: DJProviderPayload, session: str = Depends(client_session)):
    """Save what changed, then replace this device's queued Auto DJ tracks so the effect shows at once."""
    try:
        if payload.provider:
            dj.set_active(payload.provider)
    except KeyError:
        raise HTTPException(status_code=400, detail=f"Unknown Auto DJ provider: {payload.provider}")
    config = load_config()
    if payload.favorite:
        config["dj_favorite"] = payload.favorite
    if payload.unplayed is not None:
        config["dj_unplayed"] = payload.unplayed
    if payload.strength is not None:
        config["dj_strength"] = payload.strength
    if payload.weights:
        config["dj_weights"] = {**(config.get("dj_weights") or {}), **payload.weights}
    if payload.batch is not None:
        config["dj_batch"] = payload.batch
    save_config(config)
    queue_store.refresh_automatic(session)
    return _dj_state()


@router.post("/advance")
def advance(session: str = Depends(client_session)):
    return queue_store.advance(session)


@router.websocket("/stream")
async def queue_stream(websocket: WebSocket):
    # A WebSocket cannot set headers, so the client id travels in the query string (as on the downloads socket).
    sid = (websocket.query_params.get("client_id") or "").strip() or queue_store.DEFAULT_SESSION
    if not queue_store.valid_session_id(sid):
        await websocket.close(code=1008)
        return
    manager.bind_loop(asyncio.get_running_loop())
    await manager.connect(websocket, sid)
    try:
        while True:
            # Clients don't need to send anything — this keeps the socket
            # open and lets us notice a disconnect. Any inbound message is
            # ignored; commands go through the REST endpoints above.
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket, sid)
