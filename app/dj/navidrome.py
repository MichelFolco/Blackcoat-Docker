"""Navidrome DJ: songs similar to the seed and to a recent hand-picked track; if that falls short, same artist,
then same genre, then random. At most one track per artist in a batch, unless nothing else is left."""
from __future__ import annotations

import logging
import random
from itertools import zip_longest
from typing import List

from .. import navidrome_client
from .base import DJProvider, DJRequest

logger = logging.getLogger(__name__)


class NavidromeDJ(DJProvider):
    name = "navidrome"
    label = "Navidrome DJ"

    def next_tracks(self, request: DJRequest) -> List[str]:
        cfg = request.config
        creds = (cfg.get("navidrome_url", ""), cfg.get("navidrome_username", ""), cfg.get("navidrome_password", ""))
        want = max(request.count * 6, 20)
        skip = set(request.exclude) | {request.seed_track_id}
        picked: List[str] = []
        spare: List[str] = []          # fine tracks held back by the one-per-artist rule
        artists = set()

        def songs(endpoint, key, **params):
            try:
                found = navidrome_client._call(creds[0], endpoint, creds[1], creds[2], params).get(key) or {}
            except navidrome_client.NavidromeError as e:
                logger.warning("Navidrome DJ: %s failed: %s", endpoint, e)
                return []
            return found.get("song", []) if key != "song" else [found]

        def take(candidates) -> bool:
            for s in candidates:
                tid = s.get("id")
                if not tid or tid in skip or s.get("userRating") in (1, 2):      # disliked: never queued
                    continue
                skip.add(tid)
                artist = s.get("artistId") or s.get("artist") or tid
                if artist in artists:
                    spare.append(tid)
                    continue
                artists.add(artist)
                picked.append(tid)
                if len(picked) >= request.count:
                    return True
            return False

        seeds = [request.seed_track_id]
        anchors = [a for a in request.anchors if a != request.seed_track_id]
        if anchors:
            seeds.append(random.choice(anchors))
        lists = [songs("getSimilarSongs2", "similarSongs2", id=t, count=want) for t in seeds]
        if take(s for pair in zip_longest(*lists) for s in pair if s):
            return picked

        seed = next(iter(songs("getSong", "song", id=request.seed_track_id)), {})
        if seed.get("artist"):
            same = [s for s in songs("search3", "searchResult3", query=seed["artist"], songCount=50,
                                     artistCount=0, albumCount=0) if s.get("artistId") == seed.get("artistId")]
            random.shuffle(same)
            if take(same):
                return picked
        if seed.get("genre") and take(songs("getRandomSongs", "randomSongs", genre=seed["genre"], size=want)):
            return picked
        if not take(songs("getRandomSongs", "randomSongs", size=want)):
            picked += spare[:request.count - len(picked)]
        return picked
