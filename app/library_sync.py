"""Keeps the in-memory library cache in step with Navidrome and tells every client when it changed.

Navidrome scans asynchronously, so the cache cannot be reloaded at the moment a file lands: it would read the old
data. Instead one background task polls `getScanStatus` (cheap) and reloads the cache once a scan has finished,
whoever started it: this app after an import or a tag write, Navidrome's own file watcher, its schedule, or its
web UI. The result goes out as a `library_refreshed` event on the downloads WebSocket; the browser re-reads only
the views that are on screen.

A poll sees a finished scan in three ways: `scanning` went true -> false, `lastScan` changed (a scan too short to
be caught running), or, for a Navidrome that reports no `lastScan`, a nudge from this app followed by a grace
period with no scan seen. `nudge()` also switches polling to once a second until the scan is done.

Gotcha: a reload replaces the whole cache, so a genre edit patched into it (update_cached_genres) is replaced by
whatever Navidrome has. That is correct only after the scan that saw the edit, which is why a reload waits for
the scan to finish instead of running right after the write.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Awaitable, Callable, Optional

from . import navidrome_client, navidrome_reader
from .config import load_config

logger = logging.getLogger(__name__)

POLL_IDLE = 10.0        # seconds between polls while nothing is expected
POLL_FAST = 1.0         # ... while a scan is running or one was just requested
NUDGE_WINDOW = 180.0    # how long a nudge keeps the fast polling going without a scan appearing
NUDGE_GRACE = 20.0      # a nudge with no scan seen after this long reloads anyway (instant scans, no lastScan)
MAX_BACKOFF = 120.0

Broadcast = Callable[[dict], Awaitable[None]]


class LibrarySync:
    def __init__(self) -> None:
        self.epoch = int(time.time())       # changes when the server restarts, so a client never mistakes the new
        self.version = 0                    # process's counter for the old one's
        self.refreshing = False
        self.last_result: Optional[dict] = None
        self._broadcast: Optional[Broadcast] = None
        self._task: Optional[asyncio.Task] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._wake: Optional[asyncio.Event] = None
        self._lock: Optional[asyncio.Lock] = None
        self._primed = False
        self._was_scanning = False
        self._last_token: Optional[str] = None
        self._nudged_at: Optional[float] = None
        self._saw_scan = False

    # ── public ──────────────────────────────────────────────────────
    @property
    def stamp(self) -> str:
        return f"{self.epoch}:{self.version}"

    def snapshot(self) -> dict:
        return {"stamp": self.stamp, "refreshing": self.refreshing, "last": self.last_result}

    def start(self, broadcast: Broadcast) -> None:
        self._broadcast = broadcast
        self._loop = asyncio.get_running_loop()
        self._wake = asyncio.Event()
        self._lock = asyncio.Lock()
        self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        task, self._task = self._task, None
        if task is not None:
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass

    def nudge(self) -> None:
        """A scan was just requested: poll fast until it is done. Safe to call from any thread."""
        loop = self._loop
        if loop is None:
            return
        try:
            loop.call_soon_threadsafe(self._nudge_now)
        except RuntimeError:
            pass    # loop closed: the app is stopping

    async def reload(self, reason: str = "manual") -> dict:
        """Reloads the cache now (one at a time), broadcasts the outcome and returns it. Raises on failure."""
        if self._lock is None:
            self._lock = asyncio.Lock()
        async with self._lock:
            self.refreshing = True
            await self._send({"type": "library_refreshing", "reason": reason})
            try:
                before = await asyncio.to_thread(navidrome_reader.library_fingerprint)
                count = await asyncio.to_thread(navidrome_reader.refresh_cache, load_config())
                after = await asyncio.to_thread(navidrome_reader.library_fingerprint)
            except Exception as e:  # noqa: BLE001
                self.refreshing = False
                await self._send({"type": "library_refresh_failed", "reason": reason, "error": str(e)})
                raise
            self.refreshing = False
            self.version += 1
            result = {
                "type": "library_refreshed", "reason": reason, "count": count,
                "added_tracks": len(after["ids"] - before["ids"]),
                "removed_tracks": len(before["ids"] - after["ids"]),
                "removed_ids": sorted(before["ids"] - after["ids"])[:500],   # lets a page drop them from its selection
                "added_albums": len(after["albums"] - before["albums"]),
                "added_album_list": navidrome_reader.added_albums(after["albums"] - before["albums"]),
                "changed": before["sig"] != after["sig"] or before["ids"] != after["ids"],
                "library_stamp": self.stamp,
            }
            self.last_result = {k: v for k, v in result.items() if k != "type"}
            if result["added_tracks"]:
                from .artist_origin import worker as origin_worker   # new artists may have arrived
                origin_worker.nudge()
            try:        # new tracks (or the first load) may lack a ListenBrainz answer; a no-op while the feature is off
                from . import listenbrainz
                await asyncio.to_thread(listenbrainz.start_sync, load_config())
            except Exception:  # noqa: BLE001
                pass
            await self._send(result)
            return result

    # ── internals ───────────────────────────────────────────────────
    def _nudge_now(self) -> None:
        self._nudged_at = time.monotonic()
        self._saw_scan = False
        if self._wake is not None:
            self._wake.set()

    async def _send(self, message: dict) -> None:
        if self._broadcast is None:
            return
        try:
            await self._broadcast(message)
        except Exception:  # noqa: BLE001 - a dead socket must not stop the watcher
            logger.exception("library_sync: broadcast failed")

    def _nudge_active(self, now: float) -> bool:
        if self._nudged_at is None:
            return False
        if now - self._nudged_at > NUDGE_WINDOW:
            self._nudged_at = None
            return False
        return True

    @staticmethod
    def _read_status(config: dict) -> Optional[dict]:
        url, user, pw = config.get("navidrome_url", ""), config.get("navidrome_username", ""), config.get("navidrome_password", "")
        if not (url and user and pw):
            return None
        return navidrome_client.get_scan_status(url, user, pw)

    async def _step(self, status: dict) -> float:
        """Decides from one status reading whether a reload is due; returns the seconds until the next poll."""
        now = time.monotonic()
        scanning = bool(status.get("scanning"))
        token = status.get("last_scan")

        if not self._primed:
            # First reading: the startup load already holds this state. Unless that load never happened.
            self._primed = True
            self._was_scanning, self._last_token = scanning, token
            if not navidrome_reader.is_populated() and not scanning:
                await self._reload_quietly("startup")
            return POLL_FAST if scanning else POLL_IDLE

        due, reason = False, "scan"
        if scanning:
            self._was_scanning = True
            self._saw_scan = True
        else:
            if self._was_scanning:
                due = True
            elif token and token != self._last_token:
                due = True
            elif self._nudge_active(now) and not self._saw_scan and now - self._nudged_at > NUDGE_GRACE:
                due, reason = True, "requested"
            self._was_scanning = False
        self._last_token = token or self._last_token

        if due:
            self._nudged_at = None
            await self._reload_quietly(reason)
        return POLL_FAST if scanning or self._nudge_active(now) else POLL_IDLE

    async def _reload_quietly(self, reason: str) -> None:
        try:
            await self.reload(reason)
        except Exception as e:  # noqa: BLE001 - already broadcast; the next scan tries again
            logger.warning("library_sync: reload after %s failed: %s", reason, e)

    async def _run(self) -> None:
        errors = 0
        while True:
            interval = POLL_IDLE
            try:
                status = await asyncio.to_thread(self._read_status, load_config())
                errors = 0
                if status is not None:
                    interval = await self._step(status)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001 - Navidrome down or misconfigured: keep trying, slowly
                errors += 1
                if errors == 1:
                    logger.warning("library_sync: cannot read the Navidrome scan status: %s", e)
                interval = min(POLL_IDLE * 2 ** min(errors, 4), MAX_BACKOFF)
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=interval)
            except asyncio.TimeoutError:
                pass
            self._wake.clear()


sync = LibrarySync()
