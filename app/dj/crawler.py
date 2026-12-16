"""Blackcoat DJ: walks the library by metadata similarity (genre, artist, label, year, country; no playlists).
Each pick follows the previous one, may pivot on one of ITS attributes, and records why it was chosen."""
from __future__ import annotations

import math
import random
from collections import Counter
from typing import List

from .. import artist_origin, navidrome_reader
from .base import DJProvider, DJRequest

DEFAULT_LEVELS = {"genre": 100, "artist": 20, "label": 20, "year": 50, "country": 20}    # sliders, 0-100
DEFAULT_STRENGTH = 40
_OLD_WEIGHT = {"off": 0, "low": 20, "medium": 50, "high": 100}                          # saved by 0.90
_OLD_STRENGTH = {"low": 17, "medium": 40, "high": 100}


def levels(config: dict):
    """(weights, strength) as 0-100 numbers, converting values saved by older versions."""
    saved = {**DEFAULT_LEVELS, **(config.get("dj_weights") or {})}
    weights = {f: _OLD_WEIGHT.get(saved[f], saved[f]) for f in DEFAULT_LEVELS}
    strength = config.get("dj_strength", DEFAULT_STRENGTH)
    return weights, _OLD_STRENGTH.get(strength, strength)
PIVOTS = ("genre", "label", "country")
PIVOT_CHANCE, POOL, TOP, ERA_YEARS = 0.25, 300, 25, 5


class CrawlerDJ(DJProvider):
    name = "crawler"
    label = "Blackcoat DJ"

    def next_tracks(self, request: DJRequest) -> List[str]:
        library = sorted(navidrome_reader.get_all_tracks(request.config), key=lambda t: t["id"])
        by_id = {t["id"]: t for t in library}
        basis = by_id.get(request.seed_track_id)
        if not basis:
            return []
        countries: dict = {}
        chosen, slider = levels(request.config)
        weights = {f: v / 100 for f, v in chosen.items()}

        def features(t):
            who = t.get("album_artist") or t.get("artist") or ""
            if who not in countries:
                countries[who] = artist_origin.origin_for(who).get("country_code") or ""
            return {"genre": set(t.get("genres") or ()), "artist": {who.casefold()} - {""},
                    "label": set(t.get("labels") or ()), "year": t.get("year") or 0,
                    "country": {countries[who]} - {""}}

        feats = {t["id"]: features(t) for t in library}
        seen = Counter(g for f in feats.values() for g in f["genre"])
        rare = {g: math.log(1 + len(library) / n) for g, n in seen.items()}

        def similarity(a, b):
            """(score 0..1, points per field). A field is dropped only when the track matched against lacks it."""
            parts, total = {}, 0.0
            for field, weight in weights.items():
                if not weight or not a[field]:
                    continue
                total += weight
                if field == "year":
                    value = max(0.0, min(1.0, (ERA_YEARS + 1 - abs(a[field] - b[field])) / ERA_YEARS)) if b[field] else 0.0
                elif field == "genre":
                    value = sum(rare[g] for g in a[field] & b[field]) / sum(rare[g] for g in a[field] | b[field])
                else:
                    value = 1.0 if a[field] & b[field] else 0.0
                if value:
                    parts[field] = weight * value
            parts = {k: v / total for k, v in parts.items()} if total else {}
            return sum(parts.values()), parts

        mode = request.config.get("dj_preference") or "balanced"
        strength = slider / 100 * 1.5
        most = max((t.get("play_count") or 0 for t in library), default=0)
        added = sorted(t.get("added") or "" for t in library)
        newest_tenth = added[int(len(added) * 0.9)]

        def preference(t):
            plays = t.get("play_count") or 0
            if mode == "favorites":
                rating = t.get("rating") or 0
                bonus = (rating - 3) / 2 if rating else 0.0
                bonus += 0.5 if t.get("starred") else 0.0
                bonus += 0.5 * math.log1p(plays) / math.log1p(most) if most else 0.0
                why = [x for x in (f"rated {rating}★" if rating else "", "favorite" if t.get("starred") else "",
                                   f"{plays} plays" if plays else "") if x]
                return bonus, why
            if mode == "discover" and not plays:
                new = bool(t.get("added")) and t["added"] >= newest_tenth
                return 1.5 if new else 1.0, ["never played"] + (["recently added"] if new else [])
            return 0.0, []

        def artist_of(t):
            return (t.get("album_artist") or t.get("artist") or "").casefold()

        anchors = [feats[a] for a in request.anchors if a in feats]
        skip = set(request.exclude) | {request.seed_track_id}
        skip |= {t["id"] for t in library if t.get("rating") in (1, 2)}      # disliked: never queued
        used, picked, pivot, left = set(), [], None, 0
        while len(picked) < request.count:
            here = feats[basis["id"]]
            if not left and picked and random.random() < PIVOT_CHANCE:
                options = [(f, v) for f in PIVOTS if weights[f] for v in sorted(here[f])]
                if options:
                    pivot, left = random.choice(options), random.randint(2, 3)
            anchor = random.choice(anchors) if anchors else None
            scored = []
            for t in library:
                if t["id"] in skip or artist_of(t) in used or (left and pivot[1] not in feats[t["id"]][pivot[0]]):
                    continue
                score, parts = similarity(here, feats[t["id"]])
                if anchor:      # keep some pull toward what was hand-picked, to limit drift
                    score = 0.7 * score + 0.3 * similarity(anchor, feats[t["id"]])[0]
                if score > 0:
                    scored.append((score, t["id"], parts, t))
            if not scored:
                if left:
                    left = 0
                    continue
                if used:
                    used.clear()
                    continue
                break
            scored.sort(key=lambda s: (-s[0], s[1]))
            floor = scored[0][0] * 0.5
            ranked = []
            for score, tid, parts, t in (s for s in scored[:POOL] if s[0] >= floor):
                bonus, why = preference(t)
                ranked.append((score * max(0.05, 1 + strength * bonus), score, tid, parts, t, bonus, why))
            ranked.sort(key=lambda r: (-r[0], r[2]))
            top = ranked[:TOP]
            final, score, tid, parts, t, bonus, why = random.choices(
                top, weights=[math.exp((r[0] - top[0][0]) / 0.08) for r in top])[0]

            f = feats[tid]
            short = sorted(here["genre"] & f["genre"])[:2]
            short += [text for key, text in (("artist", "same artist"), ("label", "same label"), ("country", f["country"] and next(iter(f["country"])))) if key in parts]
            if "year" in parts:
                short.append(str(f["year"]))
            detail = [f"Matched against: {basis.get('track')} ({basis.get('artist')})",
                      "Points: " + ", ".join(f"{k} {v:.2f}" for k, v in sorted(parts.items(), key=lambda p: -p[1])),
                      f"Similarity {score:.2f}, preference x{max(0.05, 1 + strength * bonus):.2f} ({mode})"]
            if left:
                detail.append(f"Pivot on {pivot[0]}: {pivot[1]}")
                left -= 1
            request.reasons[tid] = {"text": " · ".join(short + why) or "similar", "detail": "\n".join(detail)}
            picked.append(tid)
            skip.add(tid)
            used.add(artist_of(t))
            basis = t
        return picked
