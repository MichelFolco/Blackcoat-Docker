"""Auto DJ provider contract.

A provider answers one question: "given what is playing and what was played recently, which tracks should
come next?" queue_store asks it lazily, only when the explicit queue runs dry and Auto DJ is on, and appends
whatever it returns as automatic items. Providers never touch queue state themselves, so a new one (a custom
model, a MusicBrainz/beets-informed recommender, ...) is one class plus one `register()` call: no route,
queue or frontend changes. Pick the active one with the `dj_provider` key in config.json.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import List


@dataclass
class DJRequest:
    seed_track_id: str            # last automatic item, else the current track
    count: int                    # how many track ids to return, at most
    exclude: List[str] = field(default_factory=list)   # recently played / already queued ids: don't repeat them
    config: dict = field(default_factory=dict)         # app config (Navidrome credentials, provider settings)
    anchors: List[str] = field(default_factory=list)   # latest hand-picked tracks, to limit drift
    reasons: dict = field(default_factory=dict)        # filled by the provider: track id -> {text, detail}


class DJProvider(ABC):
    name: str = ""     # config value that selects this provider, e.g. "navidrome"
    label: str = ""    # what the UI shows, e.g. "Navidrome DJ"

    def available(self) -> bool:
        """False hides the provider (an optional service that is not running)."""
        return True

    @abstractmethod
    def next_tracks(self, request: DJRequest) -> List[str]:
        """Return up to `request.count` track ids, best first, none of them in `request.exclude`.
        Raise nothing: return [] when there is nothing to offer (queue_store treats that as "no refill")."""
