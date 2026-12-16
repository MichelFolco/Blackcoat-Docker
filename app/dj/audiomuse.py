"""AudioMuse DJ: AudioMuse-AI's Similar Songs (by sound) for the seed and a recent hand-picked track.
At most one track per artist in a batch, unless nothing else is left."""
from __future__ import annotations

import logging
import random
from itertools import zip_longest
from typing import List

from .. import navidrome_reader
from ..audiomuse import client, service
from .base import DJProvider, DJRequest

logger = logging.getLogger(__name__)


class AudioMuseDJ(DJProvider):
    name = "audiomuse"
    label = "AudioMuse DJ"

    def available(self) -> bool:
        return service.available()

    def next_tracks(self, request: DJRequest) -> List[str]:
        if not self.available():
            return []
        want = min(max(request.count * 6, 30), 200)
        seeds = [request.seed_track_id]
        anchors = [a for a in request.anchors if a != request.seed_track_id]
        if anchors:
            seeds.append(random.choice(anchors))

        lists = []
        for seed in seeds:
            try:
                lists.append([(tid, seed) for tid in client.similar_tracks(seed, want)])
            except client.AudioMuseError as e:
                logger.warning("AudioMuse DJ: %s", e)
        candidates = [c for pair in zip_longest(*lists) for c in pair if c]
        if not candidates:
            return []

        ids = [tid for tid, _ in candidates] + seeds
        tracks = {t["id"]: t for t in navidrome_reader.get_tracks_by_ids(request.config, ids)}
        skip = set(request.exclude) | {request.seed_track_id}
        picked, spare, artists, source = [], [], set(), {}
        for tid, seed in candidates:
            t = tracks.get(tid)
            if not t or tid in skip or t.get("rating") in (1, 2):      # disliked: never queued
                continue
            skip.add(tid)
            source[tid] = seed
            artist = (t.get("album_artist") or t.get("artist") or tid).casefold()
            if artist in artists:
                spare.append(tid)
                continue
            artists.add(artist)
            picked.append(tid)
            if len(picked) >= request.count:
                break
        picked += spare[:max(0, request.count - len(picked))]

        for tid in picked:
            basis = tracks.get(source[tid]) or {}
            request.reasons[tid] = {"text": "sounds similar",
                                    "detail": f"Matched by sound against: {basis.get('track')} ({basis.get('artist')})"}
        return picked
