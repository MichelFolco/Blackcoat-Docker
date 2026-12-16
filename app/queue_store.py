"""
Queue Manager — canonical future-playback state, one queue per client session.

Every device (browser storage partition) has its own session id and with it its own queue: items, current,
history, shuffle, Auto DJ and revision. A session is one JSON file in SESSIONS_DIR, so a write never rewrites
anyone else's queue. Each session's state is also kept in memory and the file is written shortly after the last
change (write-behind, see "Persistence" below), so a queue operation costs no disk read and, in a burst, one write. All public functions take the session id as their first argument. See
docs/QUEUE_DESIGN.md for the design rationale and §24 for the sessions.

Concurrency model: non-destructive ops (add/play_next/play_now/replace/
shuffle) always apply against current state. Destructive/positional ops
(remove/move/clear) take `expected_revision` and raise RevisionMismatch if
stale, so two tabs of the same device editing at once can't silently clobber each other's
intent — the caller (routes/queue.py) turns that into an HTTP 409. Revisions are per session.
"""
from __future__ import annotations

import atexit
import json
import logging
import os
import random
import re
import shutil
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Dict, Iterable, List, Optional, Set, Tuple

from .paths import DATA_DIR

# The single queue file of versions before 0.70.66. Only read once: the first device that connects adopts it.
QUEUE_PATH = Path(os.environ.get("GENRE_MANAGER_QUEUE", DATA_DIR / "queue.json"))
# One <session id>.json per device.
SESSIONS_DIR = Path(os.environ.get("GENRE_MANAGER_QUEUE_DIR", QUEUE_PATH.parent / "queue_sessions"))

# Requests without a client id (curl, an old cached page) share this session. It never adopts the old queue.json.
DEFAULT_SESSION = "default"
SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")

SESSION_IDLE_DAYS = 30     # a session nobody wrote to or opened for this long is deleted
MAX_SESSIONS = 50          # beyond this the least recently used sessions are deleted
_PRUNE_EVERY_S = 3600      # housekeeping runs at most this often (checked on every write)
_TOUCH_AFTER_S = 3600      # opening a session refreshes its file time, at most this often

AUTOPLAY_BUFFER_SIZE = 5
AUTOPLAY_REFILL_THRESHOLD = 2
HISTORY_LIMIT = 200   # played items kept so the queue panel can scroll back; oldest fall off the front

_lock = threading.RLock()
_last_prune = 0.0
logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------------------------------------------
# Persistence. Every session's state lives in memory (_entries) and is written to its file _FLUSH_DELAY_S after the
# last change, so a burst of operations (queue 500 tracks, skip, skip) is one write and no reads. The first write of
# a session is immediate, so its file exists at once (device list, housekeeping). flush() writes everything pending
# now; the app calls it on shutdown, and it runs at exit and before anything that reads the files. A crash loses at
# most the last _FLUSH_DELAY_S of changes (clients then hold a higher revision than the file and refetch on the first
# 409). A cached state is trusted only while its file still has the size and time this module last saw (see
# _load_raw), so a file replaced, edited or deleted behind our back is read again, never overwritten from memory.
# ---------------------------------------------------------------------------------------------------------------
_FLUSH_DELAY_S = 0.5


class _Entry:
    __slots__ = ("session", "state", "stat", "dirty")

    def __init__(self, session: str, state: dict, stat: Optional[Tuple[int, int]]):
        self.session = session
        self.state = state
        self.stat = stat        # (mtime_ns, size) of the file when we last read or wrote it; None = no file yet
        self.dirty = False


_entries: Dict[str, _Entry] = {}      # str(path) -> entry (keyed by path, so a changed SESSIONS_DIR starts clean)
_flush_timer: Optional[threading.Timer] = None

# Set by routes/queue.py at startup so queue_store can request automatic
# continuation without importing navidrome_client directly (keeps this
# module free of Navidrome specifics; swap-in point for the real AutoDJ
# algorithm later — see docs/QUEUE_DESIGN.md §8).
_continuation_provider: Optional[Callable[..., List[str]]] = None

# Set by routes/queue.py: called with (session, event_name, public_state) after every
# successful mutation, so the WebSocket layer can broadcast to that session's sockets without
# queue_store needing to know about connections/async at all.
_change_listener: Optional[Callable[[str, str, dict], None]] = None

# Set by routes/queue.py: returns the session ids that have an open socket right now, so housekeeping never
# deletes the queue of a device that is connected.
_active_sessions: Optional[Callable[[], Set[str]]] = None


# Set by routes/queue.py: how many tracks Auto DJ adds per start or refill (a user setting).
_batch_size_provider: Optional[Callable[[], int]] = None


def set_batch_size_provider(fn: Optional[Callable[[], int]]) -> None:
    global _batch_size_provider
    _batch_size_provider = fn


def _batch_size() -> int:
    return _batch_size_provider() if _batch_size_provider else AUTOPLAY_BUFFER_SIZE


def set_change_listener(fn: Optional[Callable[[str, str, dict], None]]) -> None:
    global _change_listener
    _change_listener = fn


def set_active_sessions_provider(fn: Optional[Callable[[], Set[str]]]) -> None:
    global _active_sessions
    _active_sessions = fn


def _notify(session: str, event: str, state: dict) -> None:
    if _change_listener is not None:
        try:
            _change_listener(session, event, state)
        except Exception:
            pass  # broadcast failures must never break the mutation that triggered them


def valid_session_id(session: str) -> bool:
    return isinstance(session, str) and (session == DEFAULT_SESSION or bool(SESSION_ID_RE.match(session)))


def _path(session: str) -> Path:
    if not valid_session_id(session):
        raise ValueError(f"Bad session id: {session!r}")   # also keeps a crafted id from leaving SESSIONS_DIR
    return SESSIONS_DIR / f"{session}.json"


class RevisionMismatch(Exception):
    def __init__(self, current_revision: int, state: dict):
        self.current_revision = current_revision
        self.state = state
        super().__init__(f"Stale revision; current is {current_revision}")


class QueueItemNotFound(Exception):
    pass


def set_continuation_provider(fn: Callable[..., List[str]]) -> None:
    """fn(seed_track_id, count, exclude=[track_id, ...]) -> list of track_ids to append as automatic
    continuation (`exclude` = recently played / already queued ids to avoid repeating). Called lazily, only
    when the explicit queue runs dry and Auto DJ (`autoplay`) is on. routes/queue.py wires app.dj into this."""
    global _continuation_provider
    _continuation_provider = fn


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _empty_state() -> dict:
    return {
        "current": None,
        "history": [],
        "items": [],
        "elements": [],      # what the user added (album, playlist, filter...); items point at one by element_id
        "autoplay": True,
        "shuffle": False,
        "pre_shuffle": [],   # item ids of the explicit queue in their original order, so turning shuffle off restores it (not public)
        "revision": 0,
        "name": "",          # the device's own label (Settings > Devices); not part of the public queue state
    }


def _adopt_legacy(dest: Path) -> bool:
    """First device to connect takes over the pre-sessions queue.json; the old file is kept as queue.json.migrated."""
    if not QUEUE_PATH.exists():
        return False
    try:
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(QUEUE_PATH, dest)
        os.replace(QUEUE_PATH, QUEUE_PATH.with_name(QUEUE_PATH.name + ".migrated"))
    except OSError:
        return False
    return True


def _stat(path: Path) -> Optional[Tuple[int, int]]:
    try:
        st = os.stat(path)
    except OSError:
        return None
    return (st.st_mtime_ns, st.st_size)


def _load_raw(session: str) -> dict:
    """The session's live state: the same dict on every call until the file changes behind our back. Callers mutate
    it and call _save_raw; they must not keep it past the `with _lock` block they got it in."""
    path = _path(session)
    key = str(path)
    entry = _entries.get(key)
    if entry is not None:
        if _stat(path) == entry.stat:
            return entry.state
        del _entries[key]   # replaced, edited or deleted by someone else: read it again (unsaved changes are dropped)
    if not path.exists():
        if session == DEFAULT_SESSION or not _adopt_legacy(path):
            state = _empty_state()
            _entries[key] = _Entry(session, state, None)
            return state
    seen = _stat(path)
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError):
        data = None
    state = _empty_state()
    if isinstance(data, dict):
        state.update({k: data[k] for k in state.keys() if k in data})
    _entries[key] = _Entry(session, state, seen)
    explicit = _explicit(state["items"])
    if state["shuffle"] and explicit and not state["pre_shuffle"]:
        # A queue saved by a version that picked the next track at random when advancing: shuffle it once now, so
        # "Up next" is the track that really plays next from here on.
        state["items"] = _shuffle_items(state, explicit) + _automatic(state["items"])
        _renumber(state["items"])
        _save_raw(session, state)
    return state


def _write_now(entry: _Entry) -> None:
    path = _path(entry.session)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:   # write beside, then swap: a crash never leaves half a queue
        json.dump(entry.state, f, separators=(",", ":"))
    os.replace(tmp, path)
    entry.stat = _stat(path)
    entry.dirty = False
    _maybe_prune(entry.session)


def _save_raw(session: str, state: dict) -> None:
    """Record that `state` changed: written at once if the session has no file yet, otherwise shortly (see above)."""
    path = _path(session)
    key = str(path)
    entry = _entries.get(key)
    if entry is None or entry.state is not state:
        entry = _entries[key] = _Entry(session, state, _stat(path))
    entry.dirty = True
    if entry.stat is None:
        _write_now(entry)
    else:
        _schedule_flush()


def _schedule_flush() -> None:
    """Call with _lock held."""
    global _flush_timer
    if _flush_timer is not None:
        return
    _flush_timer = threading.Timer(_FLUSH_DELAY_S, _flush_timer_fired)
    _flush_timer.daemon = True
    _flush_timer.start()


def _write_dirty() -> None:
    """Call with _lock held."""
    failed = False
    for entry in list(_entries.values()):
        if entry.dirty:
            try:
                _write_now(entry)
            except OSError:
                logger.exception("Could not save the queue of session %s; will retry.", entry.session)
                failed = True
    if failed:
        _schedule_flush()


def _flush_timer_fired() -> None:
    global _flush_timer
    with _lock:
        _flush_timer = None
        _write_dirty()


def flush() -> None:
    """Write every pending change to disk now (shutdown, and before anything that reads the session files)."""
    global _flush_timer
    with _lock:
        if _flush_timer is not None:
            _flush_timer.cancel()
            _flush_timer = None
        _write_dirty()


atexit.register(flush)


def _touch(session: str) -> None:
    """Opening the app counts as use: without it a device that only listens would be deleted as idle."""
    path = _path(session)
    try:
        if time.time() - path.stat().st_mtime > _TOUCH_AFTER_S:
            os.utime(path, None)
            entry = _entries.get(str(path))
            if entry is not None:
                entry.stat = _stat(path)   # our own change to the file time is not "someone else's edit"
    except OSError:
        pass


def _session_files() -> List[Path]:
    try:
        return [p for p in SESSIONS_DIR.glob("*.json") if valid_session_id(p.stem)]
    except OSError:
        return []


def prune(keep: Iterable[str] = (), now: Optional[float] = None) -> List[str]:
    """Delete sessions idle for SESSION_IDLE_DAYS, then the least recently used ones beyond MAX_SESSIONS.
    Sessions in `keep` (and the default session) are never deleted. Returns the ids removed."""
    now = time.time() if now is None else now
    protected = set(keep) | {DEFAULT_SESSION}
    removed: List[str] = []
    with _lock:
        flush()   # the file times below must be the real last-activity times
        aged = []
        for p in _session_files():
            try:
                aged.append((p.stat().st_mtime, p))
            except OSError:
                continue
        aged.sort(key=lambda x: x[0])   # oldest first
        survivors = []
        for mtime, p in aged:
            if p.stem not in protected and now - mtime > SESSION_IDLE_DAYS * 86400:
                _unlink(p, removed)
            else:
                survivors.append(p)
        excess = len(survivors) - MAX_SESSIONS
        for p in survivors:   # still oldest first
            if excess <= 0:
                break
            if p.stem not in protected:
                _unlink(p, removed)
                excess -= 1
    return removed


def _unlink(p: Path, removed: List[str]) -> None:
    try:
        p.unlink()
        removed.append(p.stem)
        _entries.pop(str(p), None)
    except OSError:
        pass


def _maybe_prune(current: str) -> None:
    global _last_prune
    now = time.time()
    if now - _last_prune < _PRUNE_EVERY_S:
        return
    _last_prune = now
    keep = {current}
    if _active_sessions is not None:
        try:
            keep |= set(_active_sessions())
        except Exception:
            pass
    try:
        prune(keep, now)
    except Exception:
        pass   # housekeeping must never break the write that triggered it


def _make_item(track_id: str, source: str, added_by: str, position: int,
               context_id: Optional[str] = None, is_automatic: bool = False) -> dict:
    return {
        "id": uuid.uuid4().hex,
        "track_id": track_id,
        "source": source,
        "added_by": added_by,
        "added_at": _now(),
        "position": position,
        "context_id": context_id,
        "is_automatic": is_automatic,
    }


def _tag(state: dict, new_items: List[dict], elements: Optional[List[dict]]) -> None:
    """Record what was added. Each element may name its `track_ids`; without them it covers every new item.
    The same `key` twice (one play action sends replace, then play-now) is one element."""
    for element in elements or []:
        ids = element.get("track_ids")
        ids = set(ids) if ids is not None else None
        mine = [i for i in new_items if not i.get("element_id") and (ids is None or i["track_id"] in ids)]
        if not mine:
            continue
        key = element.get("key")
        found = next((e for e in state["elements"] if key and e.get("key") == key), None)
        if not found:
            found = {"id": uuid.uuid4().hex, "key": key, "kind": element["kind"], "label": element["label"],
                     "spec": element.get("spec") or {}, "added_at": _now()}
            state["elements"].append(found)
        for item in mine:
            item["element_id"] = found["id"]


def _timeline(state: dict) -> List[dict]:
    return state["history"] + ([state["current"]] if state["current"] else []) + state["items"]


def _public_elements(state: dict) -> List[dict]:
    """Elements still in the queue: `total` tracks of theirs in it, `left` of those playing or up next."""
    total: Dict[str, int] = {}
    left: Dict[str, int] = {}
    for n, item in enumerate(_timeline(state)):
        eid = item.get("element_id")
        if eid:
            total[eid] = total.get(eid, 0) + 1
            if n >= len(state["history"]):
                left[eid] = left.get(eid, 0) + 1
    return [{"id": e["id"], "kind": e["kind"], "label": e["label"], "total": total[e["id"]], "left": left.get(e["id"], 0)}
            for e in state["elements"] if e["id"] in total]


def _renumber(items: List[dict]) -> None:
    for i, item in enumerate(items):
        item["position"] = i


def _explicit(items: List[dict]) -> List[dict]:
    return [i for i in items if not i.get("is_automatic")]


def _automatic(items: List[dict]) -> List[dict]:
    return [i for i in items if i.get("is_automatic")]


def _wire_item(item: dict) -> dict:
    """What a client needs of a queue item (the stored item also has added_at, added_by, position, context_id)."""
    return {
        "id": item["id"],
        "track_id": item["track_id"],
        "source": item.get("source"),
        "is_automatic": bool(item.get("is_automatic")),
        "reason": item.get("reason"),
    }


def _public_state(state: dict) -> dict:
    """A snapshot for REST answers and the WebSocket: new dicts and lists, so it cannot change while it is being sent
    (the live state is edited in place by the next operation). The played history is ids only: clients use its
    length, its oldest id (repeat-all wraps to it) and nothing else."""
    cur = state["current"]
    return {
        "current": _wire_item(cur) if cur else None,
        "history": [{"id": i["id"], "track_id": i["track_id"]} for i in state["history"]],
        "items": [_wire_item(i) for i in state["items"]],
        "autoplay": state["autoplay"],
        "shuffle": state["shuffle"],
        "revision": state["revision"],
        "elements": _public_elements(state),
    }


def _shuffle_items(state: dict, items: List[dict]) -> List[dict]:
    """Shuffle `items` (explicit upcoming tracks) in place and remember their original order, so what the queue
    shows as "Up next" is exactly what will play."""
    state["pre_shuffle"] = [i["id"] for i in items]
    random.shuffle(items)
    return items


def _unshuffle_items(state: dict, items: List[dict]) -> List[dict]:
    """Back to the order the explicit tracks had before shuffle was switched on; tracks added since go last."""
    rank = {iid: n for n, iid in enumerate(state.get("pre_shuffle") or [])}
    state["pre_shuffle"] = []
    return sorted(items, key=lambda i: rank.get(i["id"], len(rank)))   # stable: unknown ids keep their relative order


def _push_history(state: dict) -> None:
    """The item that was current becomes the newest history entry (timeline = history + current + items)."""
    if state.get("current"):
        state["history"].append(state["current"])
        if len(state["history"]) > HISTORY_LIMIT:
            del state["history"][:len(state["history"]) - HISTORY_LIMIT]


def _bump(state: dict) -> None:
    used = {i.get("element_id") for i in _timeline(state)}
    state["elements"] = [e for e in state["elements"] if e["id"] in used]   # gone with its last track
    state["revision"] += 1


def get_state(session: str) -> dict:
    with _lock:
        state = _load_raw(session)
        _touch(session)
        return _public_state(state)


def add(session: str, track_ids: List[str], source: str = "search", context_id: Optional[str] = None, elements: Optional[List[dict]] = None) -> dict:
    """Play Last / bulk add. Non-destructive."""
    with _lock:
        state = _load_raw(session)
        items = state["items"]
        explicit = _explicit(items)
        automatic = _automatic(items)
        start_pos = len(explicit)
        before = {i["id"] for i in items}
        for i, tid in enumerate(track_ids):
            item = _make_item(tid, source, "user", start_pos + i, context_id)
            if state["shuffle"]:   # shuffle on: a newly added track lands at a random spot, not the end
                explicit.insert(random.randint(0, len(explicit)), item)
                state["pre_shuffle"].append(item["id"])
            else:
                explicit.append(item)
        state["items"] = explicit + automatic
        _renumber(state["items"])
        _tag(state, [x for x in state["items"] if x["id"] not in before], elements)
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.item_added", result)
        return result


def play_next(session: str, track_ids: List[str], source: str = "search", context_id: Optional[str] = None, elements: Optional[List[dict]] = None) -> dict:
    """Insert immediately after current, before rest of explicit queue. Non-destructive."""
    with _lock:
        state = _load_raw(session)
        items = state["items"]
        explicit = _explicit(items)
        automatic = _automatic(items)
        new_items = [_make_item(tid, source, "user", 0, context_id) for tid in track_ids]
        if state["shuffle"]:
            state["pre_shuffle"] = [i["id"] for i in new_items] + state["pre_shuffle"]
        state["items"] = new_items + explicit + automatic
        _renumber(state["items"])
        _tag(state, new_items, elements)
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.item_added", result)
        return result


def play_now(session: str, track_id: str, source: str = "search", context_id: Optional[str] = None, elements: Optional[List[dict]] = None) -> dict:
    """Set as current immediately; rest of queue preserved. Non-destructive."""
    with _lock:
        state = _load_raw(session)
        _push_history(state)
        state["current"] = _make_item(track_id, source, "user", -1, context_id)
        _tag(state, [state["current"]], elements)
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.advanced", result)
        return result


def replace(session: str, track_ids: List[str], context: Optional[dict] = None, source: str = "album", clear_history: bool = False, elements: Optional[List[dict]] = None) -> dict:
    """Replace explicit queue wholesale; clears automatic tail too. Non-destructive
    (a full replace by definition, not a positional edit against assumed prior state)."""
    with _lock:
        state = _load_raw(session)
        context_id = uuid.uuid4().hex if context else None
        new_items = [_make_item(tid, source, "user", i, context_id) for i, tid in enumerate(track_ids)]
        if state["shuffle"]:
            _shuffle_items(state, new_items)
        else:
            state["pre_shuffle"] = []
        _renumber(new_items)
        state["items"] = new_items
        if clear_history:
            state["history"] = []
        _tag(state, new_items, elements)
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.changed", result)
        return result


def play_list(session: str, track_ids: List[str], context: Optional[dict] = None, source: str = "album", elements: Optional[List[dict]] = None) -> dict:
    """Atomic "play this list": the first id becomes `current`, the rest become the explicit queue, and
    any automatic tail is dropped — one revision bump, one broadcast, so no other device ever sees the
    half-way state between "queue replaced" and "track started". Non-destructive in the queue_store sense
    (a wholesale replace, not a positional edit)."""
    if not track_ids:
        raise ValueError("play_list needs at least one track id")
    with _lock:
        state = _load_raw(session)
        context_id = uuid.uuid4().hex if context else None
        first, rest = track_ids[0], track_ids[1:]
        _push_history(state)
        state["current"] = _make_item(first, source, "user", -1, context_id)
        rest_items = [_make_item(tid, source, "user", i, context_id) for i, tid in enumerate(rest)]
        if state["shuffle"]:
            _shuffle_items(state, rest_items)
        else:
            state["pre_shuffle"] = []
        _renumber(rest_items)
        state["items"] = rest_items
        _tag(state, [state["current"]] + rest_items, elements)
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.advanced", result)
        return result


def remove(session: str, item_id: str, expected_revision: int) -> dict:
    """Destructive — revision-checked."""
    with _lock:
        state = _load_raw(session)
        if state["revision"] != expected_revision:
            raise RevisionMismatch(state["revision"], _public_state(state))
        items = state["items"]
        remaining = [i for i in items if i["id"] != item_id]
        if len(remaining) == len(items):
            raise QueueItemNotFound(item_id)
        state["items"] = remaining
        _renumber(state["items"])
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.item_removed", result)
        return result


def remove_element(session: str, element_id: str, expected_revision: int) -> dict:
    """Destructive, revision-checked. Drops an added element's upcoming and played tracks. The playing track is not
    interrupted; it is only detached, so the element leaves the list."""
    with _lock:
        state = _load_raw(session)
        if state["revision"] != expected_revision:
            raise RevisionMismatch(state["revision"], _public_state(state))
        if not any(e["id"] == element_id for e in state["elements"]):
            raise QueueItemNotFound(element_id)
        state["items"] = [i for i in state["items"] if i.get("element_id") != element_id]
        state["history"] = [i for i in state["history"] if i.get("element_id") != element_id]
        if state["current"] and state["current"].get("element_id") == element_id:
            state["current"].pop("element_id")
        _renumber(state["items"])
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.items_removed", result)
        return result


def remove_many(session: str, item_ids: List[str], expected_revision: int) -> dict:
    """Destructive — revision-checked. Drops every listed upcoming item in one step (ids that are not queued are
    ignored); the playing track and the played history are not touched."""
    drop = set(item_ids)
    with _lock:
        state = _load_raw(session)
        if state["revision"] != expected_revision:
            raise RevisionMismatch(state["revision"], _public_state(state))
        items = state["items"]
        remaining = [i for i in items if i["id"] not in drop]
        if len(remaining) != len(items):
            state["items"] = remaining
            _renumber(state["items"])
            _bump(state)
            _save_raw(session, state)
        result = _public_state(state)
        if len(remaining) != len(items):
            _notify(session, "queue.items_removed", result)
        return result


def move(session: str, item_id: str, new_index: int, expected_revision: int) -> dict:
    """Positional — revision-checked."""
    with _lock:
        state = _load_raw(session)
        if state["revision"] != expected_revision:
            raise RevisionMismatch(state["revision"], _public_state(state))
        items = state["items"]
        idx = next((i for i, item in enumerate(items) if item["id"] == item_id), None)
        if idx is None:
            raise QueueItemNotFound(item_id)
        item = items.pop(idx)
        new_index = max(0, min(new_index, len(items)))
        items.insert(new_index, item)
        _renumber(items)
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.item_moved", result)
        return result


def clear(session: str, expected_revision: int, clear_history: bool = False) -> dict:
    """Clears explicit queue only (automatic items stay). With clear_history the played history goes too; the
    current track is never touched. Destructive — revision-checked."""
    with _lock:
        state = _load_raw(session)
        if state["revision"] != expected_revision:
            raise RevisionMismatch(state["revision"], _public_state(state))
        state["items"] = _automatic(state["items"])
        if clear_history:
            state["history"] = []
        _renumber(state["items"])
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.cleared", result)
        return result


def clear_automatic(session: str) -> dict:
    """Internal: drop automatic-continuation items only, e.g. on context change."""
    with _lock:
        state = _load_raw(session)
        state["items"] = _explicit(state["items"])
        _renumber(state["items"])
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.changed", result)
        return result


def set_shuffle(session: str, enabled: bool) -> dict:
    """Non-destructive. Turning shuffle on randomises the explicit upcoming tracks right here, so "Up next" in
    every client is the track that really plays next; turning it off restores their previous order. Tracks that
    Auto DJ queued stay after the explicit ones, in Auto DJ's order."""
    with _lock:
        state = _load_raw(session)
        enabled = bool(enabled)
        if enabled != state["shuffle"]:
            explicit, automatic = _explicit(state["items"]), _automatic(state["items"])
            explicit = _shuffle_items(state, explicit) if enabled else _unshuffle_items(state, explicit)
            state["items"] = explicit + automatic
            _renumber(state["items"])
        state["shuffle"] = enabled
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.shuffle_changed", result)
        return result


def sort_upcoming(session: str, key, descending: bool = True) -> dict:
    """Reorder the explicit upcoming tracks by key(item) (stable); Auto DJ's tracks stay after them. Replaces a shuffle:
    shuffle is switched off and its remembered order dropped, so the order shown is the order that plays."""
    with _lock:
        state = _load_raw(session)
        explicit, automatic = _explicit(state["items"]), _automatic(state["items"])
        explicit.sort(key=key, reverse=descending)
        state["items"] = explicit + automatic
        _renumber(state["items"])
        state["shuffle"] = False
        state["pre_shuffle"] = []
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.changed", result)
        return result


def set_autoplay(session: str, enabled: bool) -> dict:
    """Non-destructive. Frontend maps this to the player's 'repeat all' mode —
    once the explicit queue is empty, autoplay=true keeps AutoDJ topping it up
    instead of stopping."""
    with _lock:
        state = _load_raw(session)
        state["autoplay"] = bool(enabled)
        if state["autoplay"]:
            _maybe_refill_continuation(state)   # show what Auto DJ has lined up right away, not one track later
        else:
            state["items"] = _explicit(state["items"])   # switching it off also drops what it had queued
            _renumber(state["items"])
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.changed", result)
        return result


_dj_epoch: Dict[str, int] = {}   # bumped by start_dj: a background top-up started earlier must not add its old picks


class NoDJSeed(Exception):
    pass


class NoDJTracks(Exception):
    pass


def start_dj(session: str) -> dict:
    """Replace everything up next with a fresh Auto DJ run seeded from the current track, and switch Auto DJ on.
    The provider is asked first (no lock held): when it offers nothing, the queue is left as it was."""
    with _lock:
        state = _load_raw(session)
        current = state["current"]
        if not current or _continuation_provider is None:
            raise NoDJSeed()
        seed = current["track_id"]
        exclude = [i["track_id"] for i in state["history"][-50:]] + [seed]
    reasons: dict = {}
    size = _batch_size()
    new_ids = _continuation_provider(seed, size, exclude=exclude, anchors=[seed], reasons=reasons)
    with _lock:
        state = _load_raw(session)
        playing = state["current"]["track_id"] if state["current"] else seed
        fresh = [t for t in dict.fromkeys(new_ids or []) if t != playing][:size]
        if not fresh:
            raise NoDJTracks()
        _dj_epoch[session] = _dj_epoch.get(session, 0) + 1
        state["items"] = [{**_make_item(tid, "autodj", "autodj", i, is_automatic=True), "reason": reasons.get(tid)}
                          for i, tid in enumerate(fresh)]
        state["pre_shuffle"] = []
        state["autoplay"] = True
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.changed", result)
        return result


def refresh_automatic(session: str) -> None:
    """Drop the queued Auto DJ tracks and fetch new ones (after its settings changed). No-op while it is off."""
    with _lock:
        if not _load_raw(session)["autoplay"]:
            return
    set_autoplay(session, False)
    set_autoplay(session, True)


def _maybe_refill_continuation(state: dict) -> None:
    plan = _refill_plan(state)
    if not plan:
        return
    seed, count, exclude, anchors = plan
    reasons: dict = {}
    try:
        new_ids = _continuation_provider(seed, count, exclude=exclude, anchors=anchors, reasons=reasons)
    except Exception:
        return  # AutoDJ is best-effort; never break advance() over it
    start_pos = len(state["items"])
    for i, tid in enumerate(new_ids or []):
        item = _make_item(tid, "autodj", "autodj", start_pos + i, is_automatic=True)
        state["items"].append({**item, "reason": reasons.get(tid)})


# Auto DJ top-ups for advance() / jump(). The provider asks Navidrome for similar songs (which can wait on Last.fm for several
# seconds, and again for the random-songs fallback), so it must never run while a skip waits for its answer or while the
# queue lock is held. The skip returns at once; this thread fetches the songs and adds them a moment later, pushing the
# new state to the open screens like any other queue change.
_refilling: Set[str] = set()


def _refill_plan(state: dict) -> Optional[Tuple[str, int, List[str], List[str]]]:
    """(seed track, how many to ask for, ids to leave out, hand-picked anchors) when Auto DJ should top the queue up, else None. Cheap."""
    if not state["autoplay"] or _continuation_provider is None:
        return None
    automatic = _automatic(state["items"])
    if len(automatic) >= AUTOPLAY_REFILL_THRESHOLD:
        return None
    # Seed from the end of the queue, so the hand-over follows what will actually play last.
    last = state["items"][-1] if state["items"] else state["current"]
    seed = last["track_id"] if last else None
    if not seed:
        return None
    exclude = [i["track_id"] for i in state["history"][-50:]] + [i["track_id"] for i in state["items"]]
    if state["current"]:
        exclude.append(state["current"]["track_id"])
    timeline = state["history"] + ([state["current"]] if state["current"] else []) + state["items"]
    anchors = [i["track_id"] for i in timeline if not i.get("is_automatic")][-3:]
    return seed, _batch_size(), exclude, anchors


def _refill_worker(session: str) -> None:
    try:
        with _lock:
            plan = _refill_plan(_load_raw(session))
            epoch = _dj_epoch.get(session, 0)
        if not plan:
            return
        seed, count, exclude, anchors = plan
        reasons: dict = {}
        try:
            new_ids = _continuation_provider(seed, count, exclude=exclude, anchors=anchors, reasons=reasons)      # slow: no lock held
        except Exception:
            return  # AutoDJ is best-effort
        if not new_ids:
            return
        with _lock:
            state = _load_raw(session)
            if not state["autoplay"] or _dj_epoch.get(session, 0) != epoch:
                return
            taken = {i["track_id"] for i in state["items"]} | {i["track_id"] for i in state["history"][-50:]}
            if state["current"]:
                taken.add(state["current"]["track_id"])
            if len(_automatic(state["items"])) >= AUTOPLAY_REFILL_THRESHOLD:
                return      # filled while the provider was working
            fresh: List[str] = []
            for tid in new_ids:
                if tid not in taken and tid not in fresh:
                    fresh.append(tid)
            fresh = fresh[:count]
            if not fresh:
                return
            start_pos = len(state["items"])
            for i, tid in enumerate(fresh):
                item = _make_item(tid, "autodj", "autodj", start_pos + i, is_automatic=True)
                state["items"].append({**item, "reason": reasons.get(tid)})
            _bump(state)
            _save_raw(session, state)
            _notify(session, "queue.changed", _public_state(state))
    finally:
        with _lock:
            _refilling.discard(session)


def _schedule_refill(session: str, state: dict) -> None:
    """Start the background top-up when Auto DJ needs one (one at a time per session)."""
    if session in _refilling or _refill_plan(state) is None:
        return
    _refilling.add(session)
    try:
        threading.Thread(target=_refill_worker, args=(session,), name="autodj-refill", daemon=True).start()
    except Exception:
        _refilling.discard(session)


def peek_next(session: str) -> Optional[dict]:
    """Returns the item advance() would return, without consuming it."""
    with _lock:
        state = _load_raw(session)
        return _wire_item(state["items"][0]) if state["items"] else None


def advance(session: str) -> dict:
    """Called by the player on track end / skip. Pops next item (explicit
    first, else automatic continuation), sets it as current, returns full
    state. Triggers continuation refill check."""
    with _lock:
        state = _load_raw(session)
        if state["items"]:
            next_item = state["items"].pop(0)
            _renumber(state["items"])
            _push_history(state)
            state["current"] = next_item
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.advanced", result)
        _schedule_refill(session, state)      # Auto DJ top-up in the background: the skip does not wait for it
        return result


def jump(session: str, item_id: str) -> dict:
    """Move the play cursor to any item, past or upcoming. The timeline (history + current + items) keeps its
    order; only the split changes: everything before the target becomes history, everything after stays
    upcoming. Nothing is lost, so jumping back and forward is free."""
    with _lock:
        state = _load_raw(session)
        timeline = state["history"] + ([state["current"]] if state["current"] else []) + state["items"]
        idx = next((i for i, item in enumerate(timeline) if item["id"] == item_id), None)
        if idx is None:
            raise QueueItemNotFound(item_id)
        state["history"] = timeline[:idx][-HISTORY_LIMIT:]
        state["current"] = timeline[idx]
        state["items"] = timeline[idx + 1:]
        _renumber(state["items"])
        _bump(state)
        _save_raw(session, state)
        result = _public_state(state)
        _notify(session, "queue.advanced", result)
        _schedule_refill(session, state)
        return result


def previous(session: str) -> dict:
    """Step back one track (the newest history item becomes current, the old current goes back to the front of
    the upcoming list). With no history the state is returned unchanged."""
    with _lock:
        state = _load_raw(session)
        if not state["history"]:
            return _public_state(state)
        return jump(session, state["history"][-1]["id"])


# ---------------------------------------------------------------------------------------------------------------
# Devices: names, the list of sessions, moving a queue from one device to another. None of this touches playback;
# a device that receives a queue keeps playing its own current track.
# ---------------------------------------------------------------------------------------------------------------

NAME_MAX = 40
TRANSFER_MODES = ("replace", "add", "next")


def set_name(session: str, name: str) -> str:
    """Label this device. Not a queue edit: no revision bump, no event."""
    name = " ".join(str(name or "").split())[:NAME_MAX]
    with _lock:
        state = _load_raw(session)
        state["name"] = name
        _save_raw(session, state)
    return name


def list_sessions(active: Iterable[str] = ()) -> List[dict]:
    """Every stored session, newest activity first: id, name, upcoming count, current track id, file time, online
    (has an open socket). Read-only: it does not refresh any session's idle clock."""
    on = set(active)
    rows = []
    with _lock:
        flush()   # read the files as they are now, not as they were half a second ago
        for p in _session_files():
            try:
                with open(p, "r", encoding="utf-8") as f:
                    data = json.load(f)
                updated = p.stat().st_mtime
            except (json.JSONDecodeError, OSError):
                continue
            if not isinstance(data, dict):
                continue
            current = data.get("current") or {}
            rows.append({
                "id": p.stem,
                "name": str(data.get("name") or ""),
                "count": len(data.get("items") or []),
                "current_track_id": current.get("track_id") if isinstance(current, dict) else None,
                "updated": updated,
                "online": p.stem in on,
            })
    rows.sort(key=lambda r: r["updated"], reverse=True)
    return rows


def session_exists(session: str) -> bool:
    return _path(session).exists()


def transfer(source: str, target: str, mode: str = "replace") -> int:
    """Copy `source`'s queue to `target`: what is playing there now, then its upcoming explicit tracks (Auto DJ's
    are not sent: the target has its own). mode: replace = becomes the target's upcoming queue; next = after the
    target's current track; add = at the end. The source is not changed. Returns how many tracks were sent."""
    if mode not in TRANSFER_MODES:
        raise ValueError(f"mode must be one of {', '.join(TRANSFER_MODES)}")
    if source == target:
        raise ValueError("Pick a different device.")
    with _lock:
        if not session_exists(target):
            raise QueueItemNotFound(target)
        src = _load_raw(source)
        sent = ([src["current"]] if src["current"] else []) + _explicit(src["items"])
        ids = [i["track_id"] for i in sent]
        elements = [{**e, "key": None, "track_ids": [i["track_id"] for i in sent if i.get("element_id") == e["id"]]}
                    for e in src["elements"]]
        if not ids:
            raise ValueError("That queue is empty.")
        if mode == "replace":
            replace(target, ids, source="device", elements=elements)
        elif mode == "next":
            play_next(target, ids, source="device", elements=elements)
        else:
            add(target, ids, source="device", elements=elements)
    return len(ids)


def delete_session(session: str) -> bool:
    """Forget a device's queue. The default session cannot be deleted."""
    if session == DEFAULT_SESSION:
        return False
    with _lock:
        path = _path(session)
        _entries.pop(str(path), None)   # also cancels any pending write for it
        try:
            path.unlink()
        except FileNotFoundError:
            return False
    return True
