"""
Navidrome native REST API client: playlist records and smart-playlist rules ONLY (Smart Playlists plan, part C).

Everything else in the app talks to Navidrome through the Subsonic API (navidrome_client.py). The native /api/*
interface is used here because Subsonic has no call that reads or writes smart-playlist rules. Navidrome's
maintainers consider it undocumented and subject to change, so ALL knowledge of it lives in this one module:
other code sees only the normalized dicts returned below, and errors carry the server version when it is known.
Re-run tools/probe_native_playlist.py after upgrading Navidrome.

Facts this module relies on (verified against Navidrome 0.64.2, docs/SMART_PLAYLISTS.md section 11):
  * POST /auth/login {username, password} -> {token, ...}; the token is sent as `x-nd-authorization: Bearer <token>`.
  * GET /api/playlist -> array, X-Total-Count header, paging with _start/_end/_sort/_order.
  * POST /api/playlist returns only {"id": ...}; PUT returns the full record.
  * A playlist is smart when its `rules` is not null. `rules` carries sort/limit/limitPercent/refreshDelay too.
  * Reading a missing id returns 500 (not 404). Deleting works; reading it afterwards is the missing-id case.
  * Navidrome counts tracks flagged as missing in `songCount`; Subsonic getPlaylist hides them. The app shows the
    Subsonic entries, so the native songCount is deliberately not exposed here.
"""
from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any, List, Optional, Tuple

from . import navidrome_client
from .criteria.evaluate import parse_timestamp

TIMEOUT = 20
TOKEN_HEADER = "x-nd-authorization"
PAGE = 500

_TOKENS: dict = {}
_LOCK = threading.Lock()


class NavidromeNativeError(Exception):
    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.status = status


class NativeNotFoundError(NavidromeNativeError):
    """The playlist id does not exist."""


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

def _check_config(base_url: str, username: str, password: str) -> None:
    if not base_url or not username or not password:
        raise NavidromeNativeError("Navidrome URL, username, and password must all be configured in Settings first.")


def _send(base_url: str, method: str, path: str, body: Any = None, token: Optional[str] = None) -> Tuple[int, Any, Any]:
    """One HTTP exchange. Returns (status, parsed JSON or None, response headers). Never raises on HTTP errors."""
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(base_url.rstrip("/") + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "application/json")
    if token:
        req.add_header(TOKEN_HEADER, "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            status, headers, text = resp.status, resp.headers, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        status, headers, text = e.code, e.headers, e.read().decode("utf-8", "replace")
    except urllib.error.URLError as e:
        raise NavidromeNativeError(f"Could not reach Navidrome at {base_url}: {e.reason}") from e
    except (TimeoutError, OSError) as e:
        raise NavidromeNativeError(f"Navidrome did not answer in time: {e}") from e
    try:
        parsed = json.loads(text) if text.strip() else None
    except json.JSONDecodeError:
        parsed = None
    return status, parsed, headers


def _login(base_url: str, username: str, password: str) -> str:
    status, data, _ = _send(base_url, "POST", "/auth/login", {"username": username, "password": password})
    if status != 200 or not isinstance(data, dict) or not data.get("token"):
        raise NavidromeNativeError("Navidrome refused the login for its native API (check the username and password).", status)
    return data["token"]


def _token(base_url: str, username: str, password: str, fresh: bool = False) -> str:
    key = (base_url, username)
    with _LOCK:
        if fresh:
            _TOKENS.pop(key, None)
        if key not in _TOKENS:
            _TOKENS[key] = _login(base_url, username, password)
        return _TOKENS[key]


def _version_text(base_url: str, username: str, password: str) -> str:
    v = navidrome_client.get_server_version(base_url, username, password)
    return f" (Navidrome {'.'.join(str(n) for n in v)})" if v else ""


def _request(base_url: str, username: str, password: str, method: str, path: str, body: Any = None) -> Tuple[int, Any, Any]:
    """Authenticated request with one automatic re-login on 401. Returns (status, data, headers)."""
    _check_config(base_url, username, password)
    status, data, headers = _send(base_url, method, path, body, _token(base_url, username, password))
    if status == 401:
        status, data, headers = _send(base_url, method, path, body, _token(base_url, username, password, fresh=True))
    return status, data, headers


def _fail(base_url, username, password, status: int, data: Any, what: str) -> None:
    detail = data.get("error") if isinstance(data, dict) else None
    raise NavidromeNativeError(f"Navidrome could not {what}: {detail or 'HTTP ' + str(status)}"
                               f"{_version_text(base_url, username, password)}", status)


# ---------------------------------------------------------------------------
# Normalized records
# ---------------------------------------------------------------------------

def _rules_of(raw: Any) -> Optional[dict]:
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return None
    return raw if isinstance(raw, dict) else None


def _norm(rec: dict) -> dict:
    rules = _rules_of(rec.get("rules"))
    return {
        "id": rec.get("id", ""),
        "name": rec.get("name") or "",
        "comment": rec.get("comment") or "",
        "public": bool(rec.get("public")),
        "owner": rec.get("ownerName") or "",
        "owner_id": rec.get("ownerId") or "",
        "smart": rules is not None,
        "rules": rules,
        "duration": rec.get("duration") or 0,
        "created_at": rec.get("createdAt") or "",
        "updated_at": rec.get("updatedAt") or "",
        "evaluated_at": rec.get("evaluatedAt") or "",
    }


# ---------------------------------------------------------------------------
# Playlist operations
# ---------------------------------------------------------------------------

def list_playlists(base_url: str, username: str, password: str) -> List[dict]:
    """Every playlist visible to the account (its own, private and public, plus other users' public ones)."""
    out: List[dict] = []
    start = 0
    while True:
        qs = urllib.parse.urlencode({"_start": start, "_end": start + PAGE, "_sort": "name", "_order": "ASC"})
        status, data, headers = _request(base_url, username, password, "GET", "/api/playlist?" + qs)
        if status != 200 or not isinstance(data, list):
            _fail(base_url, username, password, status, data, "list playlists")
        out.extend(_norm(r) for r in data)
        try:
            total = int(headers.get("X-Total-Count") or 0)
        except (TypeError, ValueError):
            total = 0
        start += PAGE
        if not data or len(data) < PAGE or (total and start >= total):
            return out


def get_playlist(base_url: str, username: str, password: str, playlist_id: str) -> dict:
    status, data, _ = _request(base_url, username, password, "GET", "/api/playlist/" + urllib.parse.quote(playlist_id, safe=""))
    if status == 200 and isinstance(data, dict):
        return _norm(data)
    if status in (404, 500):
        # This Navidrome answers 500 for an unknown id: tell "gone" from "broken" by asking for the list.
        if status == 404 or not any(p["id"] == playlist_id for p in list_playlists(base_url, username, password)):
            raise NativeNotFoundError("Playlist not found", 404)
    _fail(base_url, username, password, status, data, "read the playlist")


def create_playlist(base_url: str, username: str, password: str, name: str, comment: str = "", public: bool = False,
                    rules: Optional[dict] = None) -> dict:
    body: dict = {"name": name, "comment": comment, "public": bool(public)}
    if rules is not None:
        body["rules"] = rules
    status, data, _ = _request(base_url, username, password, "POST", "/api/playlist", body)
    if status != 200 or not isinstance(data, dict) or not data.get("id"):
        _fail(base_url, username, password, status, data, "create the playlist")
    return get_playlist(base_url, username, password, data["id"])      # create returns only the id


def update_playlist(base_url: str, username: str, password: str, playlist_id: str, name: str, comment: str, public: bool,
                    rules: Optional[dict] = None) -> dict:
    """Update a playlist. name, comment and public are ALWAYS sent (callers pass the current values for fields they
    do not change) because older Navidrome versions blank omitted ones. `rules` is sent only when it changes."""
    body: dict = {"name": name, "comment": comment, "public": bool(public)}
    if rules is not None:
        body["rules"] = rules
    status, data, _ = _request(base_url, username, password, "PUT", "/api/playlist/" + urllib.parse.quote(playlist_id, safe=""), body)
    if status == 200 and isinstance(data, dict):
        return _norm(data)
    if status in (404, 500):
        get_playlist(base_url, username, password, playlist_id)      # raises NativeNotFoundError when it is gone
    _fail(base_url, username, password, status, data, "update the playlist")


def delete_playlist(base_url: str, username: str, password: str, playlist_id: str) -> None:
    get_playlist(base_url, username, password, playlist_id)          # raises NativeNotFoundError first for a second delete
    status, data, _ = _request(base_url, username, password, "DELETE", "/api/playlist/" + urllib.parse.quote(playlist_id, safe=""))
    if status not in (200, 204):
        _fail(base_url, username, password, status, data, "delete the playlist")


# ---------------------------------------------------------------------------
# Evaluation barrier
# ---------------------------------------------------------------------------

def ensure_evaluated(base_url: str, username: str, password: str, playlist_id: str, max_wait: float = 8.0) -> Tuple[List[dict], dict, bool]:
    """Make Navidrome evaluate a smart playlist's CURRENT rules and return (entries, record, pending).

    Navidrome evaluates on the first access after a change (Subsonic getPlaylist is such an access). The result is
    current when the record's evaluatedAt is not older than its updatedAt. Older servers re-evaluate at most every
    few seconds and do not reset that window on a rules change, so this polls once a second up to `max_wait`;
    `pending` is True if it still was not current by then (the entries are then the previous result)."""
    started = time.time()
    while True:
        raw = navidrome_client.get_playlist(base_url, username, password, playlist_id)      # triggers evaluation
        rec = get_playlist(base_url, username, password, playlist_id)
        evaluated, updated = parse_timestamp(rec["evaluated_at"]), parse_timestamp(rec["updated_at"])
        if not rec["smart"] or (evaluated and updated and evaluated >= updated):
            return raw.get("entry", []) or [], rec, False
        if time.time() - started >= max_wait:
            return raw.get("entry", []) or [], rec, True
        time.sleep(1.0)


# ---------------------------------------------------------------------------
# Playlist picture (Navidrome 0.61+ lets the web UI upload one; the endpoint below is what that UI calls and is NOT
# part of the documented API, so both functions are best effort and report False instead of raising)
# ---------------------------------------------------------------------------

def _multipart(field: str, filename: str, content_type: str, data: bytes) -> Tuple[bytes, str]:
    boundary = "----gm" + uuid.uuid4().hex
    head = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{filename}\"\r\n"
            f"Content-Type: {content_type}\r\n\r\n").encode("utf-8")
    return head + data + f"\r\n--{boundary}--\r\n".encode("utf-8"), f"multipart/form-data; boundary={boundary}"


def _raw(base_url: str, username: str, password: str, method: str, path: str, body: Optional[bytes], ctype: str) -> int:
    for fresh in (False, True):
        req = urllib.request.Request(base_url.rstrip("/") + path, data=body, method=method)
        req.add_header("Content-Type", ctype)
        req.add_header(TOKEN_HEADER, "Bearer " + _token(base_url, username, password, fresh=fresh))
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                return resp.status
        except urllib.error.HTTPError as e:
            if e.code == 401 and not fresh:
                continue
            return e.code
    return 401


def upload_playlist_image(base_url: str, username: str, password: str, playlist_id: str, data: bytes, filename: str, content_type: str) -> bool:
    try:
        body, ctype = _multipart("image", filename, content_type, data)
        status = _raw(base_url, username, password, "POST", "/api/playlist/" + urllib.parse.quote(playlist_id, safe="") + "/image", body, ctype)
    except (NavidromeNativeError, urllib.error.URLError, OSError):
        return False
    return 200 <= status < 300


def delete_playlist_image(base_url: str, username: str, password: str, playlist_id: str) -> bool:
    try:
        status = _raw(base_url, username, password, "DELETE", "/api/playlist/" + urllib.parse.quote(playlist_id, safe="") + "/image", None, "application/json")
    except (NavidromeNativeError, urllib.error.URLError, OSError):
        return False
    return 200 <= status < 300
