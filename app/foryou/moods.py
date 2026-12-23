"""Mood Mixes: text-search queries, and the arcs (three queries in sequence).

A generated query is 2 to 4 words combining a feel (a Mood or Energy word), a genre, an instrument and sometimes a voice:
"energetic rock guitar", "calm piano instrumental", "sad jazz female vocals". Some of the four are left out each time. AudioMuse's
text search recognises genre and instrument best, mood less well, so a query never piles on more words than that.

Everything is drawn from a `random.Random` the caller seeds (day + shelf + refresh counter): the same all day, new on refresh."""
from __future__ import annotations

import random
import re
from typing import Dict, List, Optional

from . import vocab

MIN_GENRE_TRACKS, MIN_GENRE_ARTISTS = 20, 3     # a genre this thin makes a mix of one artist
MAX_WORDS = 4
# Which of feel / genre / instrument / voice a query holds, and how often (weights). Order is the order of the words.
TEMPLATES = (
    (("feel", "genre", "instrument"), 30),
    (("feel", "genre"), 16),
    (("feel", "instrument"), 12),
    (("genre", "instrument"), 10),
    (("feel", "instrument", "voice"), 10),
    (("feel", "genre", "voice"), 8),
    (("feel", "genre", "instrument", "voice"), 8),
    (("genre", "instrument", "voice"), 6),
)
ARC_COLOURS = (("genre",), ("instrument",), ("genre", "instrument"))


def qualifying_genres(stats: Dict[str, dict]) -> List[str]:
    """Library genres fit to be a word in a query (see Library.genre_stats), alphabetical so a seed picks the same one all day."""
    return sorted(g for g, r in stats.items() if r["tracks"] >= MIN_GENRE_TRACKS and r["artists"] >= MIN_GENRE_ARTISTS)


def _cap(s: str) -> str:
    return s[:1].upper() + s[1:]


def words_in(text: str) -> int:
    return len(text.split())


def _feel_pool() -> List[str]:
    return list(dict.fromkeys(vocab.BANKS["Mood"] + vocab.FEEL_ENERGY))


def _name(parts: Dict[str, str]) -> str:
    """"Energetic · Rock": the first two parts of the query."""
    ordered = [parts[k] for k in ("feel", "genre", "instrument", "voice") if k in parts]
    return f"{_cap(ordered[0])} · {_cap(ordered[1])}" if len(ordered) > 1 else _cap(ordered[0])


def _text(parts: Dict[str, str]) -> str:
    return " ".join(parts[k] for k in ("feel", "genre", "instrument", "voice") if k in parts)


def _ok(parts: Dict[str, str]) -> bool:
    if not 2 <= words_in(_text(parts)) <= MAX_WORDS:
        return False
    if "genre" in parts and "instrument" in parts and not vocab.pairs_ok(parts["genre"], parts["instrument"]):
        return False
    return vocab.compatible({k: v.casefold() for k, v in parts.items()})


def single(rng: random.Random, genres: List[str], tries: int = 80) -> Optional[dict]:
    """One query. `genres` are the library's own; without any, the built-in list stands in."""
    pool = genres or vocab.GENRES
    templates, weights = zip(*TEMPLATES)
    for _ in range(tries):
        slots = rng.choices(templates, weights)[0]
        parts = {}
        for slot in slots:
            parts[slot] = (rng.choice(_feel_pool()) if slot == "feel" else rng.choice(pool) if slot == "genre"
                           else rng.choice(vocab.BANKS["Instrument"]) if slot == "instrument" else rng.choice(vocab.VOICES))
        if _ok(parts):
            return {"query": _text(parts), "name": _name(parts), "words": parts}
    return None


def arc(rng: random.Random, genres: List[str], tries: int = 80) -> Optional[dict]:
    """Three queries in sequence on the same genre and/or instrument while the energy climbs: calm, build, peak."""
    pool = genres or vocab.GENRES
    low = [w for w in vocab.FEEL_ENERGY if w in vocab.LOW]
    mid = [w for w in vocab.FEEL_ENERGY if w not in vocab.LOW and w not in vocab.HIGH]
    high = [w for w in vocab.FEEL_ENERGY if w in vocab.HIGH]
    for _ in range(tries):
        kind = rng.choice(ARC_COLOURS)
        colour = {}
        if "genre" in kind:
            colour["genre"] = rng.choice(pool)
        if "instrument" in kind:
            colour["instrument"] = rng.choice(vocab.BANKS["Instrument"])
        stages = [{"feel": rng.choice(p), **colour} for p in (low, mid, high)]
        if all(_ok(st) for st in stages):
            first = colour.get("genre") or colour["instrument"]
            return {"queries": [_text(st) for st in stages], "name": f"{_cap(first)} · Arc", "words": colour}
    return None


def from_suggestion(query: str) -> dict:
    """A card made from one of AudioMuse's suggested queries: "sad hard rock male vocal" -> "Sad · Male vocal"."""
    words = query.split()
    tail = " ".join(words[-2:] if len(words) > 2 else words[1:])
    return {"query": query, "name": f"{_cap(words[0])} · {_cap(tail)}" if tail else _cap(words[0]), "words": {}}


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.casefold()).strip("-")[:60]
