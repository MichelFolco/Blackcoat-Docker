"""How the web files reach the browser: cache policy, versioned asset URLs, and text compression.

* A URL that carries ?v=<token> never changes content, so it is cached for a year. index.html is rewritten on the fly so
  that every /assets/... it links carries the current token; the token is a hash of the static files (names, sizes,
  modification times), recomputed at most once a second, so replacing files without restarting still takes effect.
  Anything fetched without ?v= is revalidated on every load (ETag / 304), as before, so a stale file cannot be paired
  with a new one (the half-height mini player bug).
* Flags and icons never carry a token and change rarely: a few days / a day.
* Text responses (HTML, CSS, JS, JSON, SVG) are gzip-compressed when the browser accepts it. Only those types, only
  complete 200 responses: audio, cover art, downloads and Range requests are never touched.
"""
from __future__ import annotations

import hashlib
import os
import re
import time
import zlib
from pathlib import Path
from typing import Dict, Tuple
from urllib.parse import parse_qs

from fastapi.staticfiles import StaticFiles
from starlette.datastructures import MutableHeaders

IMMUTABLE = "public, max-age=31536000, immutable"
REVALIDATE = "no-cache"
# Path prefixes (under /assets) that are not versioned and may be reused without asking.
RARELY_CHANGING = (("flags/", "public, max-age=604800"), ("icons/", "public, max-age=86400"))

_TOKEN_TTL_S = 1.0
_token_cache: Dict[Path, Tuple[float, str]] = {}
_index_cache: Dict[Path, Tuple[tuple, bytes, str]] = {}


def cache_control_for(path: str, query_string: bytes) -> str:
    """Cache-Control for a file under /assets. `path` is relative to the static folder (no leading slash)."""
    if parse_qs(query_string.decode("latin-1")).get("v"):
        return IMMUTABLE
    for prefix, value in RARELY_CHANGING:
        if path.startswith(prefix):
            return value
    return REVALIDATE


class VersionedStaticFiles(StaticFiles):
    """Static files with the cache policy above. 404s are never given a lifetime."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if response.status_code in (200, 304):
            response.headers["Cache-Control"] = cache_control_for(path, scope.get("query_string", b""))
        return response


def asset_token(root: Path) -> str:
    """Short hash of everything under `root` except the flags (which are served by their own rule)."""
    now = time.monotonic()
    hit = _token_cache.get(root)
    if hit is not None and hit[0] > now:
        return hit[1]
    digest = hashlib.sha1()
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in ("flags", "__pycache__"))
        for name in sorted(filenames):
            full = os.path.join(dirpath, name)
            try:
                st = os.stat(full)
            except OSError:
                continue
            digest.update(f"{os.path.relpath(full, root)}|{st.st_size}|{st.st_mtime_ns}\n".encode())
    token = digest.hexdigest()[:10]
    _token_cache[root] = (now + _TOKEN_TTL_S, token)
    return token


_ASSET_ATTR = re.compile(r'(\b(?:href|src)=")(/assets/[^"?#]+)(")')


def render_index(static_dir: Path) -> Tuple[bytes, str]:
    """(index.html with versioned asset URLs, its ETag). Rebuilt only when the token or index.html changes."""
    index = static_dir / "index.html"
    key = (asset_token(static_dir), index.stat().st_mtime_ns)
    hit = _index_cache.get(static_dir)
    if hit is not None and hit[0] == key:
        return hit[1], hit[2]
    html = index.read_text(encoding="utf-8")
    html = _ASSET_ATTR.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={key[0]}{m.group(3)}", html)
    body = html.encode("utf-8")
    etag = '"' + hashlib.sha1(body).hexdigest()[:16] + '"'
    _index_cache[static_dir] = (key, body, etag)
    return body, etag


def etag_matches(if_none_match: str, etag: str) -> bool:
    """True when the browser already holds this version (weak or strong form, any of a list)."""
    return any(tag.strip().removeprefix("W/") == etag for tag in if_none_match.split(",")) if if_none_match else False


# ---------------------------------------------------------------- compression

_COMPRESSIBLE_EXACT = {"application/json", "application/javascript", "application/manifest+json", "application/xml", "image/svg+xml"}
_NEVER = {"text/event-stream"}


def _accepts_gzip(raw_headers) -> bool:
    for name, value in raw_headers:
        if name == b"accept-encoding":
            for part in value.decode("latin-1").split(","):
                token, _, params = part.strip().partition(";")
                if token.strip().lower() == "gzip":
                    q = params.strip().lower().replace(" ", "")
                    return not (q.startswith("q=") and q[2:] in ("0", "0.", "0.0", "0.00", "0.000"))
    return False


def _compressible_type(content_type: str) -> bool:
    base = content_type.split(";", 1)[0].strip().lower()
    if base in _NEVER:
        return False
    return base.startswith("text/") or base in _COMPRESSIBLE_EXACT


class CompressTextMiddleware:
    """gzip for text responses (see the module note for what is left alone). Pure ASGI, so streamed bodies are
    compressed chunk by chunk and WebSockets pass straight through."""

    def __init__(self, app, minimum_size: int = 1024, level: int = 5):
        self.app = app
        self.minimum_size = minimum_size
        self.level = level

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope.get("method") == "HEAD" or not _accepts_gzip(scope.get("headers", [])):
            await self.app(scope, receive, send)
            return

        start = None          # the held-back http.response.start
        decided = False
        compressor = None

        def eligible(headers: MutableHeaders, status: int) -> bool:
            if status != 200:
                return False
            if "content-encoding" in headers or "content-range" in headers:
                return False
            if "no-transform" in headers.get("cache-control", "").lower():
                return False
            if not _compressible_type(headers.get("content-type", "")):
                return False
            length = headers.get("content-length")
            return not (length is not None and length.isdigit() and int(length) < self.minimum_size)

        async def wrapped(message):
            nonlocal start, decided, compressor
            kind = message["type"]
            if kind == "http.response.start":
                start = message
                return
            if start is None:
                await send(message)
                return
            if not decided:
                decided = True
                headers = MutableHeaders(raw=list(start["headers"]))
                body = message.get("body", b"") if kind == "http.response.body" else b""
                small = kind == "http.response.body" and not message.get("more_body", False) and len(body) < self.minimum_size
                if kind == "http.response.body" and not small and eligible(headers, start["status"]):
                    compressor = zlib.compressobj(self.level, zlib.DEFLATED, 31)
                    del headers["content-length"]
                    headers["Content-Encoding"] = "gzip"
                    headers.add_vary_header("Accept-Encoding")
                    etag = headers.get("etag")
                    if etag and not etag.startswith("W/"):
                        headers["ETag"] = "W/" + etag     # the bytes differ from the plain file's: a weak validator
                    start = {**start, "headers": headers.raw}
                await send(start)
            if compressor is None or kind != "http.response.body":
                await send(message)
                return
            more = message.get("more_body", False)
            data = compressor.compress(message.get("body", b""))
            if not more:
                data += compressor.flush()
            await send({"type": "http.response.body", "body": data, "more_body": more})

        await self.app(scope, receive, wrapped)
