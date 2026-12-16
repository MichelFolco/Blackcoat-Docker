"""Downloads: yt-dlp download queue, the quiet beets auto-import and the
interactive NO MATCH session (formerly the standalone Navi Suit app).

Segregated on purpose. Blackcoat touches this package in exactly three
places: `router.router` (mounted in app/main.py), `service.startup()` /
`service.shutdown()` (called from the app lifespan) and `settings` (stored
under `downloads` in config.json). The package reaches back into the host
only through `app.beets_lock` (the shared beets lock) and `host.py` (what to
do after beets changed library files).
"""
