"""Calls to AudioMuse-AI's REST API (only those Blackcoat uses). Blocking: call from a plain `def` route."""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request

from ..config import load_config
from . import service

TIMEOUT_S = 180   # a fingerprint is computed on request, which can take a while on a large library


class AudioMuseError(Exception):
    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.status = status


def _token() -> str:
    return (os.environ.get("AUDIOMUSE_API_TOKEN") or load_config().get("audiomuse_api_token") or "").strip()


def _request(path: str, body: dict | None = None, timeout: int = TIMEOUT_S):
    """GET without a body, POST with one."""
    headers = {"User-Agent": "Blackcoat", "Content-Type": "application/json"}
    token = _token()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(service.base_url() + path, data=None if body is None else json.dumps(body).encode(), headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise AudioMuseError("AudioMuse refused the request. Check the AudioMuse API token in Settings.") from e
        raise AudioMuseError(f"AudioMuse answered with an error (HTTP {e.code}). Its log has the reason.", e.code) from e
    except TimeoutError as e:
        raise AudioMuseError("AudioMuse did not answer in time.") from e
    except ValueError as e:     # not JSON: usually its login page
        raise AudioMuseError("AudioMuse sent an unexpected answer. Check the AudioMuse API token in Settings.") from e
    except OSError as e:
        raise AudioMuseError("Could not reach AudioMuse.") from e


def sonic_fingerprint(count: int) -> list:
    """Track ids (Navidrome's), best first. No credentials are sent: AudioMuse uses the Navidrome login it was set up with."""
    rows = _request("/api/sonic_fingerprint/generate", {"n": count})
    return _ids(rows)


def similar_tracks(track_id: str, count: int) -> list:
    """Ids of the tracks that sound closest to this one, best first."""
    query = urllib.parse.urlencode({"item_id": track_id, "n": count})
    try:
        rows = _request(f"/api/similar_tracks?{query}")
    except AudioMuseError as e:
        if e.status == 404:
            raise AudioMuseError("AudioMuse has nothing for this song. It may not be analysed yet.", 404) from e
        raise
    return [i for i in _ids(rows) if i != track_id]


def text_search(query: str, count: int) -> list:
    """Ids of the tracks whose sound best matches a description (AudioMuse's CLAP search)."""
    try:
        data = _request("/api/clap/search", {"query": query, "limit": count})
    except AudioMuseError as e:
        if e.status in (400, 503):
            raise AudioMuseError("Text Search is not available: CLAP is disabled in AudioMuse, or the CLAP analysis has not run.", e.status) from e
        raise
    return _ids(data.get("results") if isinstance(data, dict) else None)


def top_queries() -> list:
    """AudioMuse's suggested text-search queries (about 50 short ones it keeps for the library). [] while it has none ready or CLAP is off."""
    data = _request("/api/clap/top_queries", timeout=15)
    rows = data.get("queries") if isinstance(data, dict) and data.get("ready") else None
    return [" ".join(q.split()) for q in rows if isinstance(q, str) and q.strip()] if isinstance(rows, list) else []


def song_path(start_id: str, end_id: str, count: int) -> list:
    """Ids of a gradual route from one track to another, in playing order."""
    query = urllib.parse.urlencode({"start_song_id": start_id, "end_song_id": end_id, "max_steps": count})
    try:
        data = _request(f"/api/find_path?{query}")
    except AudioMuseError as e:
        if e.status == 404:
            raise AudioMuseError("AudioMuse found no path between these songs. Try a longer one, or check that both are analysed.", 404) from e
        raise
    return _ids(data.get("path") if isinstance(data, dict) else None)


def similar_artists(artist: str, count: int, timeout: int = TIMEOUT_S) -> list:
    """Names of the artists that sound closest to this one, best first."""
    query = urllib.parse.urlencode({"artist": artist, "n": count})
    try:
        rows = _request(f"/api/similar_artists?{query}", timeout=timeout)
    except AudioMuseError as e:
        if e.status == 404:
            raise AudioMuseError("AudioMuse has nothing for this artist. Its songs may not be analysed yet.", 404) from e
        if e.status == 503:
            raise AudioMuseError("AudioMuse's artist index is not ready. Run an analysis in AudioMuse.", 503) from e
        raise
    if not isinstance(rows, list):
        raise AudioMuseError("AudioMuse sent an unexpected answer.")
    names = [str(r["artist"]) for r in rows if isinstance(r, dict) and r.get("artist")]
    return list(dict.fromkeys(n for n in names if n.casefold() != artist.casefold()))


def alchemy(items: list, count: int) -> list:
    """Ids of the tracks near what is added and away from what is subtracted. items: {id, type: song|artist, op}."""
    try:
        data = _request("/api/alchemy", {"items": items, "n": count})
    except AudioMuseError as e:
        if e.status == 400:
            raise AudioMuseError("AudioMuse could not mix these. Check that the added songs and artists are analysed.", 400) from e
        raise
    seeds = {i["id"] for i in items if i["type"] == "song"}
    return [i for i in _ids(data.get("results") if isinstance(data, dict) else None) if i not in seeds]


def clustering_start() -> bool:
    """Starts AudioMuse's clustering with its configured defaults (HTTP 202). False when a run is already in progress (409)."""
    try:
        _request("/api/clustering/start", {}, timeout=30)
    except AudioMuseError as e:
        if e.status == 409:
            return False
        raise
    return True


def active_task() -> dict:
    """The main task AudioMuse is running now (analysis, clustering, ...), or {} when idle. Keys used: task_type, status,
    progress (0-100), details.message."""
    data = _request("/api/active_tasks", timeout=15)
    return data if isinstance(data, dict) else {}


def last_task() -> dict:
    """The most recent main task, finished or not."""
    data = _request("/api/last_task", timeout=15)
    return data if isinstance(data, dict) else {}


def cron_list() -> list:
    data = _request("/api/cron", timeout=15)
    if not isinstance(data, list):
        raise AudioMuseError("AudioMuse sent an unexpected answer.")
    return [r for r in data if isinstance(r, dict)]


def cron_save(entry: dict) -> None:
    """Creates a schedule, or updates the one whose `id` is in `entry`."""
    _request("/api/cron", entry, timeout=15)


def _ids(rows) -> list:
    if not isinstance(rows, list):
        raise AudioMuseError("AudioMuse sent an unexpected answer.")
    return list(dict.fromkeys(str(r["item_id"]) for r in rows if isinstance(r, dict) and r.get("item_id")))


def instant_playlist(request_text: str, count: int) -> list:
    """AudioMuse's Instant Playlist: its configured LLM turns a request into tracks. Slow, so a longer timeout.
    Provider, model and keys are deliberately not sent: AudioMuse uses its own settings."""
    data = _request("/chat/api/chatPlaylist", {"userInput": request_text, "n": count}, timeout=600)
    answer = data.get("response") if isinstance(data, dict) else None
    if not isinstance(answer, dict):
        raise AudioMuseError("AudioMuse sent an unexpected answer.")
    if answer.get("query_results") is None:
        if str(answer.get("ai_provider_used", "")).upper() == "NONE":
            raise AudioMuseError("Instant Playlist needs an AI provider. Choose one in AudioMuse's settings.")
        return []
    return _ids(answer["query_results"])
