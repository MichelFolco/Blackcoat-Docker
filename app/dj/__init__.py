"""Auto DJ: pluggable "what plays next" providers. See base.py for the contract.

Switching DJs later:
  1. subclass DJProvider (app/dj/my_model.py) with a unique `name`,
  2. register(MyModelDJ()) below,
  3. set "dj_provider": "<name>" in config.json (or via set_active()).
Nothing else changes."""
from __future__ import annotations

import logging
from typing import Dict, List

from ..config import load_config, save_config
from .audiomuse import AudioMuseDJ
from .base import DJProvider, DJRequest
from .crawler import CrawlerDJ
from .navidrome import NavidromeDJ

logger = logging.getLogger(__name__)

DEFAULT_PROVIDER = "navidrome"
DEFAULT_BATCH, MIN_BATCH, MAX_BATCH = 5, 5, 50    # tracks added per start or refill
_providers: Dict[str, DJProvider] = {}


def register(provider: DJProvider) -> None:
    _providers[provider.name] = provider


def batch_size(config: dict | None = None) -> int:
    value = (config or load_config()).get("dj_batch", DEFAULT_BATCH)
    return max(MIN_BATCH, min(MAX_BATCH, int(value)))


def available() -> List[dict]:
    return [{"name": p.name, "label": p.label} for p in _providers.values() if p.available()]


def active_name(config: dict | None = None) -> str:
    name = (config or load_config()).get("dj_provider") or DEFAULT_PROVIDER
    return name if name in _providers and _providers[name].available() else DEFAULT_PROVIDER


def get_provider(config: dict | None = None) -> DJProvider:
    return _providers[active_name(config)]


def set_active(name: str) -> str:
    if name not in _providers or not _providers[name].available():
        raise KeyError(name)
    config = load_config()
    config["dj_provider"] = name
    save_config(config)
    return name


def continuation(seed_track_id: str, count: int, exclude: List[str] | None = None,
                 anchors: List[str] | None = None, reasons: dict | None = None) -> List[str]:
    """The function queue_store calls (see queue_store.set_continuation_provider). A failing provider must
    never break playback, so errors become an empty list."""
    config = load_config()
    try:
        request = DJRequest(seed_track_id=seed_track_id, count=count, exclude=list(exclude or []), config=config,
                            anchors=list(anchors or []), reasons={} if reasons is None else reasons)
        provider = get_provider(config)
        try:
            picked = provider.next_tracks(request)
        except Exception:
            logger.exception("Auto DJ provider %s failed", provider.name)
            picked = []
        if picked or provider.name == DEFAULT_PROVIDER:
            return picked
        picked = _providers[DEFAULT_PROVIDER].next_tracks(request)
        request.reasons.update({t: {"text": "Fallback: Navidrome DJ", "detail": f"{provider.label} had no match."} for t in picked})
        return picked
    except Exception:
        logger.exception("Auto DJ provider failed; continuing without a refill")
        return []


register(NavidromeDJ())
register(CrawlerDJ())
register(AudioMuseDJ())
