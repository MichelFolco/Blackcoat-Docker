"""AudioMuse-AI integration (optional). Prototype: detection only.

Blackcoat touches this package in four places: `router.router` (mounted in app/main.py), `service.startup()` /
`service.shutdown()` (app lifespan), and `GET /api/capabilities` (read once by the browser, see static/js/capabilities.js).
When AudioMuse is not found, every /api/audiomuse/* route answers 404 and the UI shows nothing about it.
"""
from . import service
from .router import router

__all__ = ["router", "service"]
