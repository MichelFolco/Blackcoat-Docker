from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, Response

from . import first_run, loudness, navidrome_reader, queue_store
from .library_sync import sync as library_sync
from . import fanart
from .artist_origin import worker as origin_worker
from .config import load_config
from .delivery import CompressTextMiddleware, VersionedStaticFiles, etag_matches, render_index
from .downloads import router as downloads_router, service as downloads_service
from . import audiomuse
from .routes import artists, beets, commit, criteria, discover as discover_routes, foryou as foryou_routes, listenbrainz as listenbrainz_routes, lyrics as lyrics_routes, loudness as loudness_routes, navidrome, now_playing, playlists, queue, rules, settings, tracks

logger = logging.getLogger(__name__)


async def _first_library_load() -> None:
    try:
        result = await library_sync.reload("startup")
        logger.info("Navidrome cache populated: %d tracks", result["count"])
    except asyncio.CancelledError:
        raise
    except Exception:
        logger.exception(
            "Could not populate the Navidrome cache at startup — check the "
            "Navidrome URL/username/password/DB path in Settings."
        )


@asynccontextmanager
async def lifespan(app: FastAPI):
    await asyncio.to_thread(first_run.run)   # Docker only: settings, beets files, Navidrome account
    config = load_config()

    # navidrome_reader's in-memory cache is filled in the background, right after start: the app answers at once
    # (the page, the player, the queue) and the Library shows "still loading" until the cache is there, then
    # updates by itself (the load is announced to the browsers like any other library reload, see library_sync.py).
    # The read endpoints (/api/tracks, /api/facets, etc.) raise NavidromeReaderError, surfaced as an HTTP 400, if
    # asked to read before the first load has finished.
    #
    # Best-effort, not fatal: an unreachable/misconfigured Navidrome at startup shouldn't crash the whole app before
    # the user even gets to Settings to fix it. Logged, not raised; the next scan-triggered refresh, or a manual
    # "reload library", can populate it once Navidrome is reachable.
    configured = all((config.get(k) or "").strip() for k in ("navidrome_url", "navidrome_username", "navidrome_password"))
    if not configured:
        # A fresh install: say so in one line instead of a traceback (Settings opens by itself in the browser).
        logger.info("Navidrome is not configured yet: open the app and fill in Settings > General.")

    # Downloads (yt-dlp queue, Auto ID loop), stopped when the app stops.
    await downloads_service.startup()
    await audiomuse.service.startup()       # optional AudioMuse-AI: found or not, nothing else depends on it
    # Reloads the cache whenever a Navidrome scan finishes, and tells every client (see library_sync.py).
    library_sync.start(downloads_service.connections.broadcast)
    origin_worker.start()    # country / area of artists, looked up in MusicBrainz in the background
    loudness.autostart()     # the loudness pass over the library, when it is switched on (Settings > Playback)
    first_load = asyncio.create_task(_first_library_load()) if configured else None
    try:
        yield
    finally:
        if first_load is not None:
            first_load.cancel()
            try:
                await first_load
            except (asyncio.CancelledError, Exception):
                pass
        await audiomuse.service.shutdown()
        queue_store.flush()   # queue changes are written to disk shortly after they happen: make sure the last ones are
        await library_sync.stop()
        await origin_worker.stop()
        await downloads_service.shutdown()


app = FastAPI(title="Blackcoat", lifespan=lifespan)

app.include_router(tracks.router)
app.include_router(discover_routes.router)
app.include_router(foryou_routes.router)
app.include_router(artists.router)
app.include_router(fanart.router)
app.include_router(settings.router)
app.include_router(commit.router)
app.include_router(navidrome.router)
app.include_router(rules.router)
app.include_router(queue.router)
app.include_router(playlists.router)
app.include_router(criteria.router)
app.include_router(lyrics_routes.router)
app.include_router(downloads_router.router)
app.include_router(audiomuse.router)
app.include_router(beets.router)
app.include_router(now_playing.router)
app.include_router(loudness_routes.router)
app.include_router(listenbrainz_routes.router)

PROJECT_ROOT = Path(__file__).parent.parent
STATIC_DIR = PROJECT_ROOT / "static"
VERSION_FILE = PROJECT_ROOT / "VERSION"


# Text responses are gzip-compressed; audio, cover art and Range requests are never touched (see delivery.py).
app.add_middleware(CompressTextMiddleware)

# Assets: ?v=<token> URLs (which index.html is served with) are cached for a year, anything else is revalidated on every
# load (ETag / 304) so a phone can never pair a new shell.css with an old tokens.css. See delivery.py.
app.mount("/assets", VersionedStaticFiles(directory=STATIC_DIR), name="assets")


def _read_version() -> str:
    try:
        return VERSION_FILE.read_text(encoding="utf-8").splitlines()[0].strip()
    except (OSError, IndexError):
        return "unknown"


RUNNING_VERSION = _read_version()   # what this server process was started with


@app.get("/api/version")
def version():
    """`version` is the VERSION file as it is now; `running` is what this process loaded at start. They differ when
    files were replaced without restarting the server (the page then warns: new web files, old Python)."""
    return JSONResponse({"version": _read_version(), "running": RUNNING_VERSION})


@app.get("/")
def index(request: Request):
    body, etag = render_index(STATIC_DIR)
    headers = {"Cache-Control": "no-cache", "ETag": etag}
    if etag_matches(request.headers.get("if-none-match", ""), etag):
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="text/html; charset=utf-8", headers=headers)


# Browsers ask for /favicon.ico at the site root whatever the <link> tags say (tab icon on a cold load,
# bookmarks, history), so it is served here rather than only under /assets.
@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return FileResponse(STATIC_DIR / "favicon.ico", media_type="image/x-icon", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/manifest.webmanifest", include_in_schema=False)
def web_manifest():
    """Lets a phone's "Add to Home screen" use the app icon and open it without browser chrome."""
    return JSONResponse(
        {
            "name": "Blackcoat",
            "short_name": "Blackcoat",
            "start_url": "/",
            "scope": "/",
            "display": "standalone",
            "background_color": "#171512",
            "theme_color": "#171512",
            "icons": [
                {"src": "/assets/icons/icon-192.png", "sizes": "192x192", "type": "image/png"},
                {"src": "/assets/icons/icon-512.png", "sizes": "512x512", "type": "image/png"},
                {"src": "/assets/icons/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
            ],
        },
        media_type="application/manifest+json",
    )
