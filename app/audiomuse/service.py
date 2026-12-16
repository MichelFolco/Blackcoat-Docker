"""AudioMuse detection and Docker-only Navidrome integration."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import urllib.error
import urllib.request
import time
from typing import Optional

from ..config import load_config
from ..paths import DATA_DIR

logger = logging.getLogger(__name__)

DEFAULT_CANDIDATES = (
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://host.docker.internal:8000",
)
RETRY_EVERY_S = 15
RETRY_WINDOW_S = 300
PROBE_TIMEOUT_S = 3
API_TIMEOUT_S = 20

_state: dict = {
    "available": False,
    "url": "",
    "matched_by": "",
    "probes": [],
    "checked_at": None,
    "attempts": 0,
}
_task: Optional[asyncio.Task] = None

_ALIGNMENT_FILE = DATA_DIR / "audiomuse_integration.json"


def available() -> bool:
    return bool(_state["available"])


def base_url() -> str:
    return _state["url"]


def status() -> dict:
    return dict(_state)


def _candidates() -> list:
    configured = (
        os.environ.get("AUDIOMUSE_URL")
        or load_config().get("audiomuse_url")
        or ""
    ).strip().rstrip("/")
    return [configured] if configured else list(DEFAULT_CANDIDATES)


def _fetch(url: str) -> tuple:
    """Return (HTTP status, response body) or (0, error text)."""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Blackcoat"})
        with urllib.request.urlopen(req, timeout=PROBE_TIMEOUT_S) as response:
            return response.status, response.read(20000).decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        return exc.code, ""
    except Exception as exc:
        return 0, str(exc)[:120]


def _probe(base: str) -> dict:
    status, body = _fetch(base + "/")
    if status in (200, 401, 403) and "audiomuse" in body.lower():
        return {"url": base, "ok": True, "via": "web page", "http": status}

    status2, body2 = _fetch(base + "/api/config")
    if status2 == 200 and "audiomuse" in body2.lower():
        return {"url": base, "ok": True, "via": "/api/config", "http": status2}

    return {
        "url": base,
        "ok": False,
        "via": "",
        "http": status or status2,
        "note": (body if status == 0 else "no AudioMuse signature")[:80],
    }


def _api_request(base: str, endpoint: str, method: str = "GET", payload=None) -> dict:
    """Make an AudioMuse API request and decode its JSON response."""
    data = None
    headers = {"User-Agent": "Blackcoat", "Accept": "application/json"}

    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"

    request = urllib.request.Request(
        base.rstrip("/") + endpoint,
        data=data,
        headers=headers,
        method=method,
    )

    try:
        with urllib.request.urlopen(request, timeout=API_TIMEOUT_S) as response:
            body = response.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:500]
        raise RuntimeError(
            f"AudioMuse API {endpoint} returned HTTP {exc.code}: {detail}"
        ) from exc

    try:
        return json.loads(body) if body else {}
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"AudioMuse API {endpoint} returned invalid JSON") from exc


def _read_alignment_record() -> dict:
    try:
        with open(_ALIGNMENT_FILE, "r", encoding="utf-8") as file:
            return json.load(file)
    except (OSError, json.JSONDecodeError):
        return {}


def _write_alignment_record(server_id: str, task_id: str = "") -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    temporary = _ALIGNMENT_FILE.with_suffix(".tmp")
    with open(temporary, "w", encoding="utf-8") as file:
        json.dump(
            {
                "server_id": server_id,
                "task_id": task_id,
                "recorded_at": time.time(),
            },
            file,
            indent=2,
        )
    temporary.replace(_ALIGNMENT_FILE)


def _docker_integration(base: str) -> None:
    """Register and verify Navidrome only when the Docker URL is explicitly configured."""
    if not os.environ.get("AUDIOMUSE_URL"):
        return

    config = load_config()
    navidrome_url = (config.get("navidrome_url") or "").strip()
    username = (config.get("navidrome_username") or "").strip()
    password = config.get("navidrome_password") or ""

    if not navidrome_url or not username or not password:
        logger.warning(
            "AudioMuse integration skipped: Blackcoat Navidrome settings are incomplete."
        )
        return

    payload = _api_request(base, "/api/servers")
    servers = payload.get("servers", [])
    if not isinstance(servers, list):
        raise RuntimeError("AudioMuse returned an invalid server list")

    server = next(
        (item for item in servers if item.get("server_type") == "navidrome"),
        None,
    )

    created_or_changed_default = False

    if server is None:
        logger.info("Registering Blackcoat's Navidrome server with AudioMuse.")
        server = _api_request(
            base,
            "/api/servers",
            "POST",
            {
                "name": "Navidrome",
                "server_type": "navidrome",
                "creds": {
                    "url": navidrome_url,
                    "user": username,
                    "password": password,
                },
                "make_default": True,
            },
        )
        created_or_changed_default = True
    elif not server.get("is_default", False):
        server_id = server.get("server_id")
        if not server_id:
            raise RuntimeError("AudioMuse Navidrome registration has no server ID")

        logger.info("Setting the existing Navidrome registration as AudioMuse default.")
        _api_request(base, f"/api/servers/{server_id}/default", "POST", {})
        created_or_changed_default = True

    server_id = server.get("server_id")
    if not server_id:
        raise RuntimeError("AudioMuse did not return a Navidrome server ID")

    result = _api_request(
        base,
        "/api/servers/test",
        "POST",
        {"server_type": "navidrome", "server_id": server_id},
    )

    if not result.get("ok"):
        raise RuntimeError(
            f"AudioMuse could not connect to Navidrome: {result.get('error') or 'connection failed'}"
        )

    if result.get("path_format") != "absolute":
        raise RuntimeError(
            "AudioMuse Navidrome connection works, but paths are not absolute. "
            "Enable Report Real Path in Navidrome's AudioMuse player settings."
        )

    logger.info("AudioMuse Navidrome connection verified; absolute paths confirmed.")

    record = _read_alignment_record()
    if record.get("server_id") == server_id:
        logger.info("AudioMuse alignment was already recorded; skipping another sweep.")
        return

    if created_or_changed_default:
        task_id = server.get("sweep_task_id", "")
        _write_alignment_record(server_id, task_id)
        logger.info("AudioMuse queued alignment during Navidrome registration/default setup.")
        return

    latest_sweep = payload.get("sweep_task")
    if latest_sweep:
        task_id = latest_sweep.get("task_id", "")
        _write_alignment_record(server_id, task_id)
        logger.info("AudioMuse already has an alignment task; not starting another.")
        return

    alignment = _api_request(base, "/api/servers/align", "POST", {})
    if not alignment.get("enqueued"):
        raise RuntimeError("AudioMuse did not accept the alignment request")

    task_id = alignment.get("task_id", "")
    _write_alignment_record(server_id, task_id)
    logger.info("AudioMuse catalogue alignment queued.")


async def detect_once() -> bool:
    probes = []
    found = None

    for base in _candidates():
        probe = await asyncio.to_thread(_probe, base)
        probes.append(probe)
        if probe["ok"]:
            found = probe
            break

    _state.update(
        available=bool(found),
        url=found["url"] if found else "",
        matched_by=found["via"] if found else "",
        probes=probes,
        checked_at=time.time(),
        attempts=_state["attempts"] + 1,
    )
    return bool(found)


async def _startup_loop() -> None:
    waited = 0

    while True:
        if await detect_once():
            logger.info(
                "AudioMuse-AI found at %s (via %s): its module is enabled.",
                _state["url"],
                _state["matched_by"],
            )

            if os.environ.get("AUDIOMUSE_URL"):
                for attempt in range(1, 11):   # a fresh install may not be ready yet
                    try:
                        await asyncio.to_thread(_docker_integration, _state["url"])
                        break
                    except Exception:
                        logger.exception("Automatic Docker AudioMuse integration failed (attempt %d of 10).", attempt)
                        await asyncio.sleep(RETRY_EVERY_S * 2)

            return

        if waited >= RETRY_WINDOW_S:
            logger.info("AudioMuse-AI not found: its module stays hidden.")
            return

        await asyncio.sleep(RETRY_EVERY_S)
        waited += RETRY_EVERY_S


async def startup() -> None:
    global _task
    _task = asyncio.create_task(_startup_loop())


async def shutdown() -> None:
    if _task is not None:
        _task.cancel()
        try:
            await _task
        except (asyncio.CancelledError, Exception):
            pass
