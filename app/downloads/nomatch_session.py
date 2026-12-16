"""Runs `beet -c <config> import -t <folder>` as a long-lived interactive
subprocess so tracks that couldn't be auto-matched can be resolved by hand
from the web UI.

Session identity (1.6.0):
- Every session has a `session_id`. The answer and cancel endpoints require
  it, so a late click from a stale page can't hit a newer session.
- Every session has an `owner`: the client id of the browser that started it.
  Everyone receives output and prompts (a second device mirrors the session),
  but only the owner may answer or cancel. `take_over()` hands ownership to
  another client.
- The session keeps its last prompt and a ring buffer of recent output, so a
  page that connects (or reloads) mid-session can rebuild its state.

Ownership guards against two browsers racing to answer the same prompt. It is
not authentication: client ids are self-reported.
"""
import asyncio
import uuid
from collections import deque

from .. import beets_lock
from . import emptydirs, settings, stale
from .beets_runner import AUDIO_EXTS, _same_path, _strip_ansi

try:
    from .procflags import NO_CONSOLE_KWARGS
except Exception:
    NO_CONSOLE_KWARGS = {}

IDLE_TIMEOUT = 0.2
RECENT_OUTPUT_LINES = 200

# The one session that may be running. beets_lock guarantees at most one
# beets job at a time, so a single slot is enough; it lives here (not in
# the router) so the embedding app doesn't need a module global of its own.
_active: "NoMatchSession | None" = None


def get_active() -> "NoMatchSession | None":
    return _active


class SessionError(Exception):
    """Base for errors that map to an HTTP status in main.py."""

    status_code = 400


class NoActiveSession(SessionError):
    status_code = 400


class StaleSession(SessionError):
    status_code = 409


class NotOwner(SessionError):
    status_code = 403


def require_session(session_id: str) -> "NoMatchSession":
    """The active session, or a SessionError if there is none / the id is stale."""
    if _active is None:
        raise NoActiveSession("No active NO MATCH session")
    if not session_id or session_id != _active.session_id:
        raise StaleSession("That session is no longer active. Reload the session state.")
    return _active


class NoMatchSession:
    def __init__(self, on_output, on_prompt, on_finished, folder=None, beet_config=None, owner="",
                 command_args=None, lock_token=None, extra=None, paths=None):
        self.session_id = uuid.uuid4().hex
        self.owner = owner or ""
        self.proc = None
        self._on_output = on_output
        self._on_prompt = on_prompt
        self._on_finished = on_finished
        cfg = settings.get_beets_settings()
        self.folder = folder or cfg["no_match_dir"]
        self.beet_config = beet_config or cfg["no_match_beet_config"]
        self._beet_command = cfg["beet_command"]
        self.last_prompt = None
        self.recent_output = deque(maxlen=RECENT_OUTPUT_LINES)
        self.finished = False
        self.returncode = None
        self.done = asyncio.Event()      # set once the process has ended and the finished event went out
        self._answer_event = asyncio.Event()
        self._read_task = None
        self._lock_token = lock_token
        self._owns_lock = lock_token is None
        # What to run after `beet -c <config>`. Default: a review of the folder. A library re-identify passes
        # its own (`import -L -t [-s] <query>`) and the lock it already holds, so the lock stays held across
        # the steps of one operation.
        self.command_args = list(command_args) if command_args else None
        self.extra = dict(extra or {})              # merged into every event this session broadcasts
        self.lock_paths = list(paths) if paths else None

    # ── state ────────────────────────────────────────────────────
    def snapshot(self) -> dict:
        return {
            "session_id": self.session_id,
            "owner": self.owner,
            "folder": self.folder,
            "extra": self.extra,
            "last_prompt": self.last_prompt,
            "output": list(self.recent_output),
            "finished": self.finished,
        }

    def authorize(self, client_id: str) -> None:
        if self.owner and client_id != self.owner:
            raise NotOwner("Another device owns this session. Take it over to answer.")

    def take_over(self, client_id: str) -> None:
        self.owner = client_id or ""

    # ── lifecycle ────────────────────────────────────────────────
    def _nomatch_audio_dirs(self) -> set:
        """The folders of the NO MATCH folder that hold audio now (empty when this session is not on the NO MATCH folder)."""
        try:
            nm = settings.get_beets_settings().get("no_match_dir")
            if self.folder and nm and _same_path(self.folder, nm):
                return emptydirs.audio_dirs(self.folder, AUDIO_EXTS)
        except Exception:  # noqa: BLE001
            pass
        return set()

    async def start(self):
        global _active
        if not self.command_args and not self.folder:
            raise ValueError("No NO MATCH folder is configured.")
        if not self.beet_config:
            raise ValueError("No NO MATCH beets config is configured.")

        if self._owns_lock:
            self._lock_token = beets_lock.acquire("nomatch", self.folder, paths=self.lock_paths or [self.folder])
        self._audio_before = self._nomatch_audio_dirs()
        args = self.command_args or ["import", "-t", self.folder]
        notes = []
        if self._owns_lock:
            # Rows for files deleted by hand would make the album a "duplicate" and beets would skip it (see stale.py).
            # A library re-identify cleans up once for all its steps, before it takes the lock.
            cleanup = await asyncio.to_thread(stale.prune, self.beet_config)
            notes = [t for t in (cleanup["note"] if cleanup["removed"] else "", cleanup["error"]) if t]
        try:
            self.proc = await asyncio.create_subprocess_exec(
                self._beet_command, "-c", self.beet_config, *args,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                **NO_CONSOLE_KWARGS,
            )
        except Exception:
            if self._owns_lock:
                beets_lock.release(self._lock_token)
            raise

        _active = self
        for text in notes:
            self.recent_output.append(text)
            await self._safe_call(self._on_output, text)
        self._read_task = asyncio.create_task(self._read_loop())

    async def _read_loop(self):
        global _active
        buf = b""
        returncode = -1
        try:
            while True:
                try:
                    chunk = await asyncio.wait_for(
                        self.proc.stdout.read(1024), timeout=IDLE_TIMEOUT
                    )
                except asyncio.TimeoutError:
                    chunk = None

                if chunk == b"":
                    break

                if chunk:
                    buf += chunk
                    while b"\n" in buf:
                        line, buf = buf.split(b"\n", 1)
                        text = _strip_ansi(line.decode("utf-8", errors="ignore")).rstrip("\r")
                        if text:
                            self.recent_output.append(text)
                            await self._safe_call(self._on_output, text)
                    continue

                if buf.strip():
                    prompt_text = _strip_ansi(buf.decode("utf-8", errors="ignore")).strip()
                    buf = b""
                    self._answer_event.clear()
                    self.last_prompt = prompt_text
                    await self._safe_call(self._on_prompt, prompt_text)
                    await self._answer_event.wait()

            returncode = await self.proc.wait()
        except Exception:
            returncode = -1
        finally:
            self.finished = True
            self.returncode = returncode
            self.last_prompt = None
            if self._owns_lock:
                beets_lock.release(self._lock_token)
            if _active is self:
                _active = None
            # Files that left the NO MATCH / download folder for the library leave their folders behind: remove the empty ones.
            if returncode == 0 and self.folder:
                try:
                    cfg = settings.get_beets_settings()
                    ours = [cfg.get("no_match_dir"), settings.get_scan_paths().get("auto_folder") or settings.get_save_dir()]
                    if any(f and _same_path(self.folder, f) for f in ours):
                        await asyncio.to_thread(emptydirs.prune_empty_dirs, self.folder)
                except Exception:  # noqa: BLE001 - housekeeping only
                    pass
            # NO MATCH only: a folder whose tracks all left is deleted with whatever else it holds (lyrics, covers), whatever the exit code,
            # because it is the state that counts (a cancelled session may have moved some albums already).
            if self.folder and getattr(self, "_audio_before", None):
                try:
                    await asyncio.to_thread(emptydirs.prune_emptied, self.folder, self._audio_before, AUDIO_EXTS)
                except Exception:  # noqa: BLE001 - housekeeping only
                    pass
            await self._safe_call(self._on_finished, returncode)
            self.done.set()

    async def submit_answer(self, text: str):
        if self.proc is None or self.proc.stdin is None or self.proc.stdin.is_closing():
            return
        self.last_prompt = None
        self.proc.stdin.write((text + "\n").encode("utf-8"))
        await self.proc.stdin.drain()
        self._answer_event.set()

    async def cancel(self):
        if self.proc is not None and self.proc.returncode is None:
            try:
                self.proc.kill()
            except Exception:
                pass
        self._answer_event.set()

    @staticmethod
    async def _safe_call(fn, *args):
        try:
            await fn(*args)
        except Exception:
            pass
