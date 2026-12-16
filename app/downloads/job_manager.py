"""Download queue + job ledger."""
from __future__ import annotations
import asyncio
import json
import logging
import os
import time
import uuid
from datetime import datetime
from urllib.parse import parse_qs, urlparse

from .config import DEFAULT_SAVE_DIR
from . import cookies, naming
from . import settings
from . import storage

logger = logging.getLogger(__name__)

PROGRESS_BROADCAST_INTERVAL = 0.35


class ConnectionManager:
    """WebSocket broadcast hub.

    Each connection gets a random client id (sent to it in the "hello"
    message by main.py). The NO MATCH session uses it to decide which browser
    may answer a prompt; everything else is still broadcast to everyone.
    """

    def __init__(self):
        self.active: list = []
        self._client_ids: dict = {}

    async def connect(self, ws, client_id: str = "") -> str:
        """Accepts the socket and returns its client id.

        A browser passes the id it keeps in sessionStorage so a page reload
        keeps its NO MATCH ownership; anything missing or malformed gets a
        fresh random id.
        """
        await ws.accept()
        client_id = (client_id or "").strip()
        if not (0 < len(client_id) <= 64 and client_id.isalnum()):
            client_id = uuid.uuid4().hex
        self.active.append(ws)
        self._client_ids[id(ws)] = client_id
        return client_id

    def disconnect(self, ws):
        if ws in self.active:
            self.active.remove(ws)
        self._client_ids.pop(id(ws), None)

    def client_id(self, ws) -> str:
        return self._client_ids.get(id(ws), "")

    def connected_client_ids(self) -> set:
        return set(self._client_ids.values())

    async def send_to(self, ws, message: dict):
        try:
            await ws.send_text(json.dumps(message))
        except Exception:
            self.disconnect(ws)

    async def broadcast(self, message: dict):
        dead = []
        for ws in list(self.active):
            try:
                await ws.send_text(json.dumps(message))
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


# Statuses of a finished download that a beets run may still settle (see apply_beets_results). `queued` and `identifying`
# belong to Auto ID (service.py); `unresolved` and `failed` are what it leaves when a run ends without an answer.
OPEN_STATUSES = ("waiting", "queued", "identifying", "unresolved", "failed")


class JobManager:
    def __init__(self, connections: "ConnectionManager | None" = None):
        self.jobs: dict = {}
        self.connections = connections if connections is not None else ConnectionManager()
        self._queue: "asyncio.Queue" = asyncio.Queue()
        self._last_broadcast: dict = {}
        self._active_job_id: str | None = None
        # Awaited with the job each time a download finishes (complete or partial); service.py sets it to start Auto ID.
        self.on_download_complete = None

    async def start(self):
        try:
            self.jobs.update(storage.load_history())
        except Exception:
            import traceback
            print("[navi-suit] storage.load_history() failed:")
            traceback.print_exc()
        for job in self.jobs.values():       # a restart ends whatever was queued or running: those files are just waiting again
            if (job.get("beets") or {}).get("status") in ("queued", "identifying"):
                job["beets"] = {"status": "waiting"}
        asyncio.create_task(self._worker_loop())

    async def enqueue(self, url: str, save_dir: str, artist: str = "", album: str = "", replace: dict | None = None, thumb: str = "") -> dict:
        """`artist` / `album` are what the person confirmed in the review dialog; empty means work it out.
        `replace` (from "Download and overwrite") names the library files this download replaces once it has imported
        (see library_ops.py); it travels with the job."""
        settings.set_save_dir(save_dir)
        artist, album = artist.strip(), album.strip()

        job_id = str(uuid.uuid4())
        job = {
            "id": job_id,
            "added_at": datetime.now().isoformat(timespec="seconds"),
            "url": url,
            "phase": "pending",
            "playlist": album or "Waiting in queue...",
            "uploader": artist,
            "track": "Pending...",
            "done": 0,
            "total": 1,
            "pct": 0.0,
            "status": "Queued",
            "elapsed": "00:00",
            "error_msg": "",
            "completed_at": "",
        }
        if thumb:
            job["thumb"] = thumb          # cover for the queue card (from the link's details or the album search)
        if replace:
            job["replace"] = replace
        self.jobs[job_id] = job
        await self._queue.put((job_id, url, save_dir, {"artist": artist, "album": album}))
        await self.connections.broadcast({"type": "job_added", "job": job})
        return job

    # ── what beets did with each download ────────────────────────────
    @staticmethod
    def _norm(path: str) -> str:
        return os.path.normcase(os.path.normpath(path))

    @classmethod
    def _within(cls, path: str, folder: str) -> bool:
        p, f = cls._norm(path), cls._norm(folder)
        return p == f or p.startswith(f.rstrip(os.sep) + os.sep)

    @classmethod
    def beets_outcome(cls, job: dict, events: list, swept: list) -> dict | None:
        """What a beets run did with one finished download, from the folders it reported on (BeetMatchFilter.events)
        and those the sweep moved to NO MATCH. None when the run said nothing about it and its files are still there."""
        if not job.get("folder") or not job.get("save_dir"):
            return None
        folder = os.path.join(job["save_dir"], job["folder"])
        now = datetime.now().isoformat(timespec="seconds")

        def result(status, match=None, reason="", dest="", moved=False):
            m = match or {}
            return {"status": status, "pct": m.get("pct"), "title": m.get("title", ""), "source": m.get("source", ""),
                    "reason": reason, "dest": dest, "moved": moved, "at": now}

        moved = [s for s in swept if s.get("src") and cls._within(s["src"], folder)]
        if moved:
            first = moved[0]
            status = "duplicate" if first["reason"] == "duplicate" else "no_match"
            return result(status, first.get("match"), first["reason"], first.get("dest", ""), True)
        mine = [e for e in events if e.get("path") and cls._within(e["path"], folder)]
        for reason, status in (("duplicate", "duplicate"), ("weak", "no_match"), ("asis", "as_is")):
            hit = next((e for e in mine if e["reason"] == reason), None)
            if hit:
                return result(status, hit.get("match"), reason)
        hit = next((e for e in mine if e["reason"] == "matched"), None)
        if hit:
            return result("matched", hit.get("match"), "matched")
        if not os.path.isdir(folder):
            return result("imported")            # the folder is gone and beets printed nothing about it
        return None

    async def apply_beets_results(self, events: list, swept: list) -> None:
        """After a quiet import: give each finished download waiting for identification the outcome beets reached,
        keep it in the history and tell the clients."""
        changed = []
        for job in self.jobs.values():
            if job.get("phase") not in ("complete", "partial") or (job.get("beets") or {}).get("status", "waiting") not in OPEN_STATUSES:
                continue
            outcome = self.beets_outcome(job, events, swept)
            if outcome:
                job["beets"] = outcome
                changed.append(job)
        await self._publish_changed(changed)

    async def set_beets(self, job: dict, beets: dict) -> None:
        """Sets what the card says beets is doing with this download, keeps it in the history and tells the clients."""
        job["beets"] = {**beets, "at": datetime.now().isoformat(timespec="seconds")}
        await self._publish_changed([job])

    async def refresh_review_status(self) -> None:
        """After a NO MATCH review: a download whose folder has left NO MATCH was dealt with there."""
        changed = []
        for job in self.jobs.values():
            b = job.get("beets") or {}
            if b.get("status") in ("no_match", "duplicate") and b.get("moved") and b.get("dest") and not os.path.exists(b["dest"]):
                job["beets"] = {**b, "status": "reviewed", "at": datetime.now().isoformat(timespec="seconds")}
                changed.append(job)
        await self._publish_changed(changed)

    async def _publish_changed(self, jobs: list) -> None:
        for job in jobs:
            storage.log_job_to_history(job)
            await self.connections.broadcast({"type": "job_progress", "job_id": job["id"], "job": job})

    def get_state(self) -> dict:
        return {"save_dir": settings.get_save_dir(), "jobs": self.jobs}

    # "Clear finished" removes the downloads that need nothing more from the list: beets matched them, imported them (also as
    # they were, with no match) or they were reviewed into the library, and those it set aside in NO MATCH (no strong match,
    # or already in the library), which are handled from the NO MATCH browser. Still-waiting, identifying, unresolved and
    # failed downloads stay, because their files are still in the download folder, and so do failed downloads.
    CLEARABLE_BEETS = ("matched", "imported", "reviewed", "as_is")
    CLEARABLE_IF_MOVED = ("no_match", "duplicate")

    @classmethod
    def is_clearable(cls, job: dict) -> bool:
        if job.get("phase") not in ("complete", "partial"):
            return False
        b = job.get("beets") or {}
        return b.get("status") in cls.CLEARABLE_BEETS or (b.get("status") in cls.CLEARABLE_IF_MOVED and bool(b.get("moved")))

    async def clear_completed(self) -> int:
        """Removes the clearable downloads from the list and the history; returns how many."""
        to_remove = {job_id for job_id, job in self.jobs.items() if self.is_clearable(job)}
        if not to_remove:
            return 0
        self.jobs = {k: v for k, v in self.jobs.items() if k not in to_remove}
        storage.delete_jobs_from_history(to_remove)
        await self.connections.broadcast({"type": "refresh", "jobs": self.jobs})
        return len(to_remove)

    async def delete_job(self, job_id: str):
        if job_id not in self.jobs:
            return
        del self.jobs[job_id]
        storage.delete_jobs_from_history({job_id})
        await self.connections.broadcast({"type": "job_deleted", "job_id": job_id})

    async def reload_history(self):
        self.jobs.update(storage.load_history())
        await self.connections.broadcast({"type": "refresh", "jobs": self.jobs})
        return len(self.jobs)

    async def _worker_loop(self):
        while True:
            job_id, url, save_dir, names = await self._queue.get()
            self._active_job_id = job_id
            loop = asyncio.get_running_loop()
            try:
                await asyncio.to_thread(self._download_sync, job_id, url, save_dir, loop, names)
            except Exception as e:
                from datetime import datetime
                self._push_update(loop, job_id, {
                    "phase": "error",
                    "status": "Failed to start",
                    "error_msg": f"{type(e).__name__}: {e}",
                    "completed_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                }, force=True, msg_type="job_finished")
                job = self.jobs.get(job_id)
                if job is not None:
                    storage.log_job_to_history(job)
            finally:
                self._active_job_id = None
                self._queue.task_done()
            job = self.jobs.get(job_id)
            if self.on_download_complete is not None and job is not None and job.get("phase") in ("complete", "partial"):
                try:
                    await self.on_download_complete(job)
                except Exception:
                    logger.exception("downloads: could not hand the finished download to beets")

    def _push_update(self, loop, job_id: str, patch: dict, *, force: bool = False, msg_type: str = "job_progress"):
        job = self.jobs.get(job_id)
        if job is None:
            return
        job.update(patch)

        now = time.monotonic()
        last = self._last_broadcast.get(job_id, 0.0)
        if not force and (now - last) < PROGRESS_BROADCAST_INTERVAL:
            return
        self._last_broadcast[job_id] = now

        payload = {"type": msg_type, "job_id": job_id, "job": job}
        try:
            loop.call_soon_threadsafe(
                lambda: asyncio.create_task(self.connections.broadcast(payload))
            )
        except Exception:
            pass

    @staticmethod
    def _normalize_url(url: str) -> str:
        """A watch or album link carrying a playlist id becomes the playlist link, so the whole release downloads."""
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower().removeprefix("www.")
        if host in {"youtube.com", "music.youtube.com"} and "list" in parse_qs(parsed.query):
            list_id = parse_qs(parsed.query).get("list", [None])[0]
            if list_id:
                return f"https://www.youtube.com/playlist?list={list_id}"
        return url

    @classmethod
    def _extract_flat(cls, url: str, extra: dict | None = None):
        import yt_dlp
        base = {"quiet": True, "no_warnings": True, "extract_flat": True, "skip_download": True}
        with yt_dlp.YoutubeDL({**base, **(extra or {})}) as ydl:
            return ydl.extract_info(cls._normalize_url(url), download=False)

    @staticmethod
    def _best_thumb(item: dict) -> str:
        """The largest cover URL yt-dlp listed for a playlist or entry, or ''. Used for the queue card's picture."""
        thumbs = [t for t in (item.get("thumbnails") or []) if isinstance(t, dict) and t.get("url")]
        thumbs.sort(key=lambda t: (t.get("width") or 0) * (t.get("height") or 0))
        return thumbs[-1]["url"] if thumbs else (item.get("thumbnail") or "")

    @classmethod
    def details_with_ids(cls, url: str) -> tuple:
        """(details, ids): what the review dialog shows (see fetch_details) and the video id of each entry in order.
        Runs without the YouTube login; only a link YouTube refuses for age or sign-in is read again with it.
        Raises when yt-dlp cannot read the link."""
        try:
            info = cls._extract_flat(url)
        except Exception as first:  # noqa: BLE001 - yt-dlp raises many types
            resolved = cookies.resolve()
            if not cookies.is_age_error(str(first)) or not resolved["opts"]:
                raise
            try:
                info = cls._extract_flat(url, resolved["opts"])
            except Exception as second:  # noqa: BLE001
                message = str(second).replace("ERROR: ", "")
                raise ValueError(message + cookies.age_hint(message, resolved)) from second
        if not info:
            raise ValueError("Nothing found at that link.")
        entries = [e for e in (info.get("entries") or []) if isinstance(e, dict)]
        guessed = naming.guess(info)
        guessed.update({
            "track_count": len(entries) or info.get("playlist_count") or 1,
            "tracks": [e.get("title") or "" for e in entries[:12]] or [info.get("title") or ""],
            "thumb": cls._best_thumb(info) or next((t for t in (cls._best_thumb(e) for e in entries[:3]) if t), ""),
        })
        return guessed, [e.get("id") or "" for e in entries]

    @classmethod
    def fetch_details(cls, url: str) -> dict:
        """What the review dialog shows: guessed artist and album (see naming.guess), track count and titles.
        Raises when yt-dlp cannot read the link."""
        return cls.details_with_ids(url)[0]

    def _download_sync(self, job_id: str, url: str, save_dir: str, loop, names: dict | None = None):
        import yt_dlp

        start_time = time.time()

        self._push_update(loop, job_id, {
            "phase": "downloading",
            "status": "Initializing...",
            "track": "Fetching metadata...",
            "elapsed": "00:00",
        }, force=True)

        names = names or {}
        target_url = self._normalize_url(url)

        guessed = {"artist": "", "album": "", "track_count": 1}
        entry_ids: list = []
        try:
            guessed, entry_ids = self.details_with_ids(url)
        except Exception:
            pass
        # What the person confirmed wins over the guess.
        album_artist = names.get("artist") or guessed["artist"]
        album_name = names.get("album") or guessed["album"] or "Playlist / Track"
        playlist_title, playlist_uploader = album_name, album_artist
        total_tracks = guessed["track_count"]
        # Where the files go: the key that later ties beets' output to this card (apply_beets_results).
        self._push_update(loop, job_id, {"folder": naming.folder_name(album_artist, album_name), "save_dir": save_dir})

        self._push_update(loop, job_id, {
            "playlist": playlist_title,
            "uploader": playlist_uploader,
            "total": total_tracks,
            "done": 0,
            "pct": 0.0,
        }, force=True)

        completed_tracks = {"n": 0}
        failed_tracks = {"n": 0}

        def progress_hook(d):
            filename = d.get("filename", "")
            base = os.path.basename(filename)
            current_track_title = os.path.splitext(base)[0] if base else "Processing..."

            delta = int(time.time() - start_time)
            mins, secs = divmod(delta, 60)
            time_str = f"{mins:02d}:{secs:02d}"

            if d.get("status") == "downloading":
                total = d.get("total_bytes") or d.get("total_bytes_estimate")
                downloaded = d.get("downloaded_bytes", 0)
                pct = downloaded / total if total else 0.0
                self._push_update(loop, job_id, {
                    "status": "Downloading",
                    "track": current_track_title,
                    "done": completed_tracks["n"],
                    "pct": round(pct, 3),
                    "elapsed": time_str,
                })
            elif d.get("status") == "finished":
                self._push_update(loop, job_id, {
                    "status": "Converting to MP3...",
                    "track": current_track_title,
                    "pct": 1.0,
                    "elapsed": time_str,
                }, force=True)

        def on_track_finished():
            completed_tracks["n"] += 1
            self._push_update(loop, job_id, {"done": completed_tracks["n"]}, force=True)

        class MutagenTagPP(yt_dlp.postprocessor.PostProcessor):
            def run(self, info):
                try:
                    from mutagen.id3 import ID3, TIT2, TALB, TRCK, TPE1, TPE2, ID3NoHeaderError
                    filepath = info.get("filepath") or info.get("_filename", "")
                    if not filepath or not filepath.lower().endswith(".mp3"):
                        return [], info
                    try:
                        tags = ID3(filepath)
                    except ID3NoHeaderError:
                        tags = ID3()
                    tags.clear()
                    title = info.get("title") or ""
                    album = album_name
                    track_num = info.get("playlist_index") or ""
                    if title:
                        tags.add(TIT2(encoding=3, text=title))
                    if album:
                        tags.add(TALB(encoding=3, text=album))
                    if track_num:
                        tags.add(TRCK(encoding=3, text=str(track_num)))
                    # Track artist: what YouTube Music reports for the track, else the album artist. Never the
                    # raw uploader, which is "Artist - Topic" on auto-generated channels.
                    artist = naming.track_artist(info, album_artist)
                    if artist:
                        tags.add(TPE1(encoding=3, text=artist))
                    if album_artist:
                        tags.add(TPE2(encoding=3, text=album_artist))
                    tags.save(filepath)
                except Exception:
                    pass
                return [], info

        class TrackCompletePP(yt_dlp.postprocessor.PostProcessor):
            def run(self, info):
                on_track_finished()
                return [], info

        class DownloadLogger:
            def __init__(self):
                self._last_error = ""
                self._last_other_error = ""    # the last error that was not an age or sign-in refusal
                self.age_failures = []         # video id (None when the line names none) of each such refusal

            def debug(self, msg):
                pass

            def warning(self, msg):
                pass

            def error(self, msg):
                msg = str(msg)
                failed_tracks["n"] += 1
                self._last_error = msg
                if cookies.is_age_error(msg):
                    self.age_failures.append(cookies.age_video_id(msg))
                else:
                    self._last_other_error = msg

        download_logger = DownloadLogger()

        opts = {
            "format": "bestaudio/best",
            "outtmpl": os.path.join(
                save_dir,
                naming.outtmpl_escape(naming.folder_name(album_artist, album_name)),
                "%(playlist_index)s - %(title)s.%(ext)s",
            ),
            "quiet": True,
            "no_warnings": True,
            "ignoreerrors": True,
            "skip_playlist_after_errors": 0,
            "logger": download_logger,
            "progress_hooks": [progress_hook],
            "postprocessors": [
                {
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": "mp3",
                    "preferredquality": "320",
                },
            ],
        }

        # The YouTube login is a second attempt (see cookies.py): the first pass runs without it, and only the tracks
        # YouTube refused for age or sign-in are repeated with it. A login sent with every request can be rejected by
        # YouTube even for tracks that need none, and heavy use of an account through yt-dlp risks a ban.
        cookie_note = {"text": ""}

        def run_pass(ydl_opts, target):
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                ydl.add_post_processor(MutagenTagPP(), when="post_process")
                ydl.add_post_processor(TrackCompletePP(), when="post_process")
                ydl.download([target])

        def retry_extra(failures):
            """yt-dlp options that select exactly the refused tracks, or None when they cannot be identified."""
            if not entry_ids:
                return {}                                   # a single track: repeat the link
            wanted = set()
            for vid in failures:
                if not vid or vid not in entry_ids:
                    return None
                wanted.add(entry_ids.index(vid) + 1)
            return {"playlist_items": ",".join(str(i) for i in sorted(wanted))}

        def retry_with_login():
            failures = list(download_logger.age_failures)
            if not failures:
                return
            resolved = cookies.resolve()
            extra = retry_extra(failures) if resolved["opts"] else None
            if extra is None:
                return
            self._push_update(loop, job_id, {"status": "Retrying with YouTube login...", "track": resolved["label"], "pct": 0.0}, force=True)
            failed_tracks["n"] -= len(failures)
            kept_error = download_logger._last_error
            download_logger._last_error = download_logger._last_other_error
            download_logger.age_failures = []
            try:
                run_pass({**opts, **resolved["opts"], **extra}, target_url)
            except Exception as e:  # noqa: BLE001 - e.g. the browser's cookie database cannot be read
                failed_tracks["n"] += len(failures)
                download_logger._last_error = kept_error
                cookie_note["text"] = f" Cookies from {resolved['label']} could not be loaded ({str(e).replace('ERROR: ', '')[:120]}); the tracks that need a login were skipped."

        def with_hint(message: str) -> str:
            if not message:
                return ""
            if cookie_note["text"]:
                return message + cookie_note["text"]
            if not (cookies.is_age_error(message) or cookies.RELOAD_PATTERN in message.lower()):
                return message
            return message + cookies.age_hint(message, cookies.resolve())

        try:
            run_pass(opts, target_url)
            retry_with_login()

            ts = datetime.now().strftime("%Y-%m-%d %H:%M")
            completed = completed_tracks["n"]
            skipped = failed_tracks["n"]
            if completed > 0:
                status = "Finished" if skipped == 0 else f"Finished ({skipped} item{'s' if skipped != 1 else ''} skipped)"
                self._push_update(loop, job_id, {
                    "phase": "partial" if skipped else "complete",
                    "beets": {"status": "waiting"},          # until a beets run reports on this folder
                    "status": status,
                    "error_msg": with_hint(download_logger._last_error) if skipped else "",
                    "completed_at": ts,
                }, force=True, msg_type="job_finished")
            else:
                self._push_update(loop, job_id, {
                    "phase": "error",
                    "error_msg": with_hint(download_logger._last_error or "No tracks could be downloaded."),
                    "completed_at": ts,
                }, force=True, msg_type="job_finished")
        except Exception as e:
            self._push_update(loop, job_id, {
                "phase": "error",
                "error_msg": with_hint(str(e)),
                "completed_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
            }, force=True, msg_type="job_finished")

        current = self.jobs.get(job_id)
        if current is not None:
            storage.log_job_to_history(current)