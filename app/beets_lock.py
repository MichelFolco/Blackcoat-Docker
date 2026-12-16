"""Process-wide "beets is working" lock, shared by every code path that can
make beets write to the library or its files.

Who uses it:
- the downloads package: quiet `beet import`, the interactive NO MATCH
  session and (later) library re-identify, via `acquire()` / `release()`;
- the genre and rule commit pipelines, which write tags with mutagen, via
  `begin_write()` / `end_write()` and `conflict()`.

All of them can touch the same files and the same beets SQLite database, so
two at once risk "database is locked" errors or one writer undoing the other.

Two rules, both non-blocking (a refusal becomes an HTTP 409):
1. At most one beets job at a time.
2. A beets job and a file writer must not overlap on the same files. Each
   side declares the paths it touches (a folder covers everything under it).
   A job that declares no paths is treated as touching everything.

Standard library only, so it can be used from asyncio code and plain threads
alike and does not depend on any app config.
"""
from __future__ import annotations

import os
import threading
import time
from contextlib import contextmanager
from typing import Iterable, Optional

_guard = threading.Lock()
_state: dict = {"busy": False, "kind": None, "target": "", "paths": None, "since": None, "token": 0}
_writers: dict = {}          # token -> (label, normalized paths)
_holds: dict = {}            # token -> (label, normalized paths): files nobody may write until someone decides
_next_token = 0


class BeetBusyError(Exception):
    """Raised when the lock (or a conflicting writer) refuses the request."""


def _norm(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))


def _norm_all(paths: Optional[Iterable[str]]) -> Optional[list]:
    if paths is None:
        return None
    return [_norm(p) for p in paths if p]


def _covers(prefix: str, path: str) -> bool:
    return path == prefix or path.startswith(prefix.rstrip("\\/") + os.sep)


def _overlap(a: Optional[list], b: Optional[list]) -> bool:
    """True when any path of `a` and `b` is the same, or one is under the other.
    `None` means "everything", so it overlaps with anything non-empty."""
    if a is None or b is None:
        return bool(a) or bool(b) or (a is None and b is None)
    return any(_covers(x, y) or _covers(y, x) for x in a for y in b)


def acquire(kind: str, target: str = "", paths: Optional[Iterable[str]] = None) -> int:
    """Marks beets busy and returns a token for release().

    `kind` is a short label ("import", "nomatch", "reid"), `target` a human
    description, `paths` the folders or files the job may change (None = any).
    """
    global _next_token
    norm = _norm_all(paths)
    with _guard:
        if _state["busy"]:
            raise BeetBusyError(f"beets is already busy ({_state['kind']})")
        for label, wpaths in _writers.values():
            if _overlap(norm, wpaths):
                raise BeetBusyError(f"files are being written ({label})")
        _next_token += 1
        _state.update(busy=True, kind=kind, target=target or "", paths=norm, since=time.time(), token=_next_token)
        return _next_token


def release(token: Optional[int] = None) -> None:
    """Always safe to call from a finally block.

    Pass the token from acquire(): a late release from a job that already
    lost the lock (a cancelled session whose read loop ends after a new job
    started) must not clear the new holder. Without a token it releases
    unconditionally.
    """
    with _guard:
        if token is not None and token != _state["token"]:
            return
        _state.update(busy=False, kind=None, target="", paths=None, since=None, token=0)


def conflict(paths: Iterable[str]) -> Optional[str]:
    """A message if the running beets job covers any of `paths`, else None."""
    norm = _norm_all(paths) or []
    with _guard:
        if _state["busy"] and _overlap(_state["paths"], norm):
            return f"beets is busy with these files ({_state['kind']})"
    return None


def begin_write(paths: Iterable[str], label: str = "commit") -> int:
    """Registers a file writer (a tag commit). Raises BeetBusyError if a beets
    job covers any of the files. Pair with end_write() in a finally block."""
    global _next_token
    norm = _norm_all(paths) or []
    with _guard:
        if _state["busy"] and _overlap(_state["paths"], norm):
            raise BeetBusyError(f"beets is busy with these files ({_state['kind']})")
        for hold_label, hpaths in _holds.values():
            if _overlap(hpaths, norm):
                raise BeetBusyError(f"these files are on hold: {hold_label}")
        _next_token += 1
        _writers[_next_token] = (label, norm)
        return _next_token


def end_write(token: int) -> None:
    with _guard:
        _writers.pop(token, None)


def hold(paths: Iterable[str], label: str) -> int:
    """Put files on hold: tag commits on them are refused until drop_hold(). Used while the genres a library
    re-identify changed wait for the user's decision. Several holds can overlap."""
    global _next_token
    norm = _norm_all(paths) or []
    with _guard:
        _next_token += 1
        _holds[_next_token] = (label, norm)
        return _next_token


def drop_hold(token: int) -> None:
    with _guard:
        _holds.pop(token, None)


def hold_label(paths: Iterable[str]) -> Optional[str]:
    """The label of a hold covering any of `paths`, else None."""
    norm = _norm_all(paths) or []
    with _guard:
        for label, hpaths in _holds.values():
            if _overlap(hpaths, norm):
                return label
    return None


def is_busy() -> bool:
    with _guard:
        return bool(_state["busy"])


def current_kind() -> Optional[str]:
    with _guard:
        return _state["kind"]


def snapshot() -> dict:
    """Copy of the lock state for status endpoints and the UI."""
    with _guard:
        return {
            "busy": bool(_state["busy"]),
            "kind": _state["kind"],
            "target": _state["target"],
            "since": _state["since"],
            "writers": len(_writers),
        }


@contextmanager
def held(kind: str, target: str = "", paths: Optional[Iterable[str]] = None):
    """`with held("update"):` for synchronous callers."""
    token = acquire(kind, target, paths)
    try:
        yield token
    finally:
        release(token)


@contextmanager
def writing(paths: Iterable[str], label: str = "commit"):
    """`with writing(paths):` around a tag write; raises BeetBusyError on conflict."""
    token = begin_write(paths, label)
    try:
        yield token
    finally:
        end_write(token)
