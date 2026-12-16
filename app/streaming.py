"""
Range-request audio streaming for the in-browser player.

Seeking in an <audio> element depends on real HTTP Range support — without
it, the browser can only replay from byte 0, so dragging the playhead just
restarts the track. Implemented by hand rather than relied on framework
defaults, since Range support in Starlette's built-in FileResponse varies by
version and this app only pins `fastapi>=0.110`.

Files are read in chunks rather than loaded into memory, since library
tracks can be large lossless files and multiple people (Tailscale-connected
devices) may stream at once.
"""
from __future__ import annotations

import mimetypes
from pathlib import Path
from typing import Iterator

from fastapi import HTTPException, Request
from fastapi.responses import Response, StreamingResponse

CHUNK_SIZE = 1024 * 1024  # 1 MiB

# mimetypes' built-in guesses are inconsistent across platforms for these
# (some don't know .flac/.m4a/.opus at all), so pin the ones this app's
# configured extensions actually use.
_EXTRA_TYPES = {
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".opus": "audio/opus",
    ".wav": "audio/wav",
    ".wma": "audio/x-ms-wma",
    ".aac": "audio/aac",
}


def _guess_media_type(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in _EXTRA_TYPES:
        return _EXTRA_TYPES[ext]
    guessed, _ = mimetypes.guess_type(path.name)
    return guessed or "application/octet-stream"


def _read_range(path: Path, start: int, length: int) -> Iterator[bytes]:
    with open(path, "rb") as f:
        f.seek(start)
        remaining = length
        while remaining > 0:
            chunk = f.read(min(CHUNK_SIZE, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def stream_file(request: Request, path: Path) -> Response:
    """Serves `path`, honoring a Range header when the browser sends one
    (seeking), or the whole file otherwise (initial load)."""
    if not path.exists() or not path.is_file():
        raise HTTPException(status_code=404, detail=f"Audio file not found on disk: {path}")

    file_size = path.stat().st_size
    media_type = _guess_media_type(path)
    range_header = request.headers.get("range")

    if not range_header:
        return StreamingResponse(
            _read_range(path, 0, file_size),
            media_type=media_type,
            headers={"Accept-Ranges": "bytes", "Content-Length": str(file_size)},
        )

    # Expected form: "bytes=START-END" (END is optional -> rest of file).
    try:
        _, _, range_spec = range_header.partition("=")
        start_s, _, end_s = range_spec.partition("-")
        start = int(start_s) if start_s else 0
        end = int(end_s) if end_s else file_size - 1
    except ValueError:
        start, end = 0, file_size - 1

    start = max(0, start)
    end = min(end, file_size - 1)
    if start > end:
        start, end = 0, file_size - 1
    length = end - start + 1

    return StreamingResponse(
        _read_range(path, start, length),
        status_code=206,
        media_type=media_type,
        headers={
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Accept-Ranges": "bytes",
            "Content-Length": str(length),
        },
    )
