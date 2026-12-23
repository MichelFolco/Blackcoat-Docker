"""DJ Sets: a set is a base (where most of it comes from), a twist (what is mixed in) and a ratio (one twist track in N).

The builder is its own: it draws the two pools, ranks each with the seeded hash, and walks the slots in order, taking at each slot
the candidate from that slot's pool that is most similar to the track before it (genres, genre family, year), never the same
artist twice in a row. Blackcoat DJ's crawler is not involved; its heart toggles are literal and separate.

A shelf keeps up to MAX_SETS sets in its layout row (`data`): the prefab ones until the user changes them."""
from __future__ import annotations

import hashlib
import uuid
from datetime import timedelta
from typing import Dict, List, Optional

from .. import genre_taxonomy
from ..audiomuse import client as am
from ..genre_utils import canonical_genre_map, canonicalize_genres
from . import moods
from .model import ShelfUnavailable

MAX_SETS = 5
LENGTH = (10, 60, 30)                # min, max, default tracks per set
RATIOS = (2, 3, 4, 5)                # one twist track in N
FORGOTTEN_DAYS, RECENT_DAYS = 182, 30
CANDIDATES = 12                      # how many ranked candidates the similarity walk looks at per slot

BASES = (("favorites", "Favorites"), ("forgotten", "Forgotten Gems"), ("recent", "Recently added"), ("hearted", "♥ Hearted"),
         ("genre", "A library genre"), ("artist", "A random artist"))
TWISTS = (("never_played", "Never played"), ("forgotten", "Forgotten Gems"), ("sonic", "Sonic neighbors (AudioMuse)"),
          ("other_genre", "A different genre"), ("recent", "Recently added"), ("favorites", "Favorites"))
LABEL = {**dict(BASES), **{k: v for k, v in TWISTS if k not in dict(BASES)}}
TWIST_LABEL = dict(TWISTS)

# The sets a shelf starts with (and "Restore default sets" brings back).
PRESETS = (
    {"preset": "fav_new", "name": "Favorites + New", "base": "favorites", "twist": "never_played", "ratio": 3},
    {"preset": "fav_forgotten", "name": "Favorites + Forgotten", "base": "favorites", "twist": "forgotten", "ratio": 3},
    {"preset": "recent_fav", "name": "Recently added + Favorites", "base": "recent", "twist": "favorites", "ratio": 3},
    {"preset": "genre_other", "name": "Genre + Different genre", "base": "genre", "twist": "other_genre", "ratio": 3},
    {"preset": "fav_sonic", "name": "Favorites + Sonic neighbors", "base": "favorites", "twist": "sonic", "ratio": 3},
)


def recipe(s: dict, picks: Optional[dict] = None) -> str:
    picks = picks or {}
    return f"{picks.get('base') or LABEL[s['base']]} + {picks.get('twist') or TWIST_LABEL[s['twist']]} · 1 in {s['ratio']} · {s['length']} tracks"


def title(s: dict, picks: dict) -> str:
    """The card's name: an automatic name shows the actual genre or artist, a name the user typed stays."""
    automatic = {f"{LABEL[s['base']]} + {TWIST_LABEL[s['twist']]}"} | {p["name"] for p in PRESETS if p["preset"] == s.get("preset")}
    if not picks or s["name"] not in automatic:
        return s["name"]
    return f"{picks.get('base') or LABEL[s['base']]} + {picks.get('twist') or TWIST_LABEL[s['twist']]}"


def default_sets() -> List[dict]:
    return [normalize_set({**p, "id": p["preset"]}) for p in PRESETS]


def normalize_set(raw) -> Optional[dict]:
    if not isinstance(raw, dict) or raw.get("base") not in dict(BASES) or raw.get("twist") not in TWIST_LABEL:
        return None
    try:
        ratio = int(raw.get("ratio"))
    except (TypeError, ValueError):
        ratio = 3
    try:
        length = int(raw.get("length", LENGTH[2]))
    except (TypeError, ValueError):
        length = LENGTH[2]
    out = {"id": str(raw.get("id") or "")[:16] or uuid.uuid4().hex[:8], "base": raw["base"], "twist": raw["twist"],
           "ratio": ratio if ratio in RATIOS else 3, "length": max(LENGTH[0], min(LENGTH[1], length))}
    out["name"] = " ".join(str(raw.get("name") or "").split())[:40] or f"{LABEL[out['base']]} + {TWIST_LABEL[out['twist']]}"
    if raw.get("preset") in {p["preset"] for p in PRESETS}:
        out["preset"] = raw["preset"]
    return out


def normalize_data(raw) -> List[dict]:
    """None (never edited) = the prefab sets. A list, even an empty one, is what the user left."""
    if raw is None:
        return default_sets()
    out, ids = [], set()
    for row in raw if isinstance(raw, list) else []:
        s = normalize_set(row)
        if s and s["id"] not in ids and len(out) < MAX_SETS:
            ids.add(s["id"])
            out.append(s)
    return out


def editor_options() -> dict:
    return {"bases": [{"value": v, "label": l} for v, l in BASES], "twists": [{"value": v, "label": l} for v, l in TWISTS],
            "ratios": [{"value": r, "label": f"1 in {r}"} for r in RATIOS], "max": MAX_SETS, "length": list(LENGTH),
            "presets": [normalize_set({**p, "id": p["preset"]}) for p in PRESETS]}


# ---- the builder ------------------------------------------------------------------------------------

def _rank(seed: str, items: List[dict]) -> List[dict]:
    return sorted(items, key=lambda t: hashlib.sha1(f"{seed}|{t['id']}".encode()).hexdigest())


def _artist(t: dict) -> str:
    return (t.get("album_artist") or t.get("artist") or "").casefold()


def _genres(t: dict) -> set:
    return {g.casefold() for g in t.get("genres") or []}


def similarity(a: dict, b: dict, tax) -> float:
    ga, gb = _genres(a), _genres(b)
    score = len(ga & gb) / len(ga | gb) if ga | gb else 0.0
    if ga and gb and tax.related(ga, gb):
        score += 0.5
    if a.get("year") and b.get("year"):
        score += 0.3 * max(0.0, 1 - abs(a["year"] - b["year"]) / 20)
    return score


def _genre_pools(lib, seed: str):
    """(qualifying genres, canonical spelling map)."""
    stats = lib.genre_stats()
    return moods.qualifying_genres(stats), canonical_genre_map(g for t in lib.tracks for g in (t.get("genres") or []))


def _with_genre(lib, genre: str, cmap: dict) -> List[dict]:
    return [t for t in lib.tracks if genre in canonicalize_genres(t.get("genres") or [], cmap)]


def _choose(kind: str, role: str, lib, seed: str, base: List[dict]) -> str:
    """The artist or genre behind a generic ingredient, "" when the library has none. The same seed keeps the same
    choice for as long as it still qualifies."""
    if kind == "artist":
        rows = [r for r in lib.artists() if len(r["tracks"]) >= 5]
        return _rank(seed, [{"id": r["name"]} for r in rows])[0]["id"] if rows else ""
    genres, _cmap = _genre_pools(lib, seed)
    if kind == "other_genre" and base:
        tax = genre_taxonomy.get()
        fams = tax.families({g for t in _rank(seed, base)[:60] for g in t.get("genres") or []})
        genres = [g for g in genres if not (tax.families([g]) & fams)] or genres
    return min(genres, key=lambda g: hashlib.sha1(f"{seed}|{role}|{g}".encode()).hexdigest()) if genres else ""


def _pool(kind: str, role: str, lib, fav, seed: str, base: List[dict], picks: dict) -> List[dict]:
    """Tracks for one ingredient, unranked. `base` is the base pool when building the twist. `picks` holds the artist
    or genre chosen per role: an entry already there is used, a missing one is chosen and recorded."""
    now = lib.now
    if kind == "favorites":
        return lib.loved_tracks(fav)
    if kind == "forgotten":
        cut = now - timedelta(days=FORGOTTEN_DAYS)
        return [t for t in lib.loved_tracks(fav) if (lib.played_at(t) or now) < cut]
    if kind == "recent":
        cut = now - timedelta(days=RECENT_DAYS)
        return [t for t in lib.tracks if (lib.added_at(t) or cut) > cut]
    if kind == "hearted":
        return [t for t in lib.tracks if t.get("starred") or t.get("album_starred")]
    if kind == "never_played":
        return [t for t in lib.tracks if not (t.get("play_count") or 0)]
    if kind in ("artist", "genre", "other_genre"):
        name = picks.get(role) or _choose(kind, role, lib, seed, base)
        if not name:
            return []
        picks[role] = name
        if kind == "artist":
            return next((r["tracks"] for r in lib.artists() if r["name"] == name), [])
        cmap = _genre_pools(lib, seed)[1]
        return _with_genre(lib, canonicalize_genres([name], cmap)[0], cmap)
    if kind == "sonic":
        out, seen = [], {t["id"] for t in base}
        for t in _rank(seed, base)[:3]:
            try:
                ids = am.similar_tracks(t["id"], 100)
            except am.AudioMuseError as e:
                raise ShelfUnavailable(str(e))
            for x in lib.known(ids):
                if x["id"] not in seen:
                    seen.add(x["id"])
                    out.append(x)
        return out
    return []


def _ingredients(lib, fav, spec: dict, seed: str):
    """_draw, retried: a random genre or artist can be an unlucky pick while another one has all it needs."""
    for n in range(7):
        try:
            picks: dict = {}
            return (*_draw(lib, fav, spec, f"{seed}|{n}" if n else seed, picks), picks)
        except ShelfUnavailable:
            if spec["base"] not in ("genre", "artist"):
                raise
    picks = {}
    return (*_draw(lib, fav, spec, f"{seed}|7", picks), picks)


def _draw(lib, fav, spec: dict, seed: str, picks: dict):
    """(base, twist) track pools of one set. Raises ShelfUnavailable with a sentence for the user."""
    if spec["twist"] == "sonic":
        _need_audiomuse()
    # A twist that is judged against the base (sonic neighbors, a different genre) is drawn after it. Any other twist is drawn first and
    # leaves the base: "Favorites + Forgotten" mixes forgotten favorites into the favorites that are not forgotten.
    # A random artist or a genre is a whole, so it stays whole and the twist comes from outside it.
    if spec["twist"] in ("sonic", "other_genre") or spec["base"] in ("artist", "genre"):
        base = _pool(spec["base"], "base", lib, fav, seed, [], picks)
        base_ids = {t["id"] for t in base}
        twist = [t for t in _pool(spec["twist"], "twist", lib, fav, seed, base, picks) if t["id"] not in base_ids]
    else:
        twist = _pool(spec["twist"], "twist", lib, fav, seed, [], picks)
        twist_ids = {t["id"] for t in twist}
        base = [t for t in _pool(spec["base"], "base", lib, fav, seed, [], picks) if t["id"] not in twist_ids]
    if len(base) < 5:
        raise ShelfUnavailable(f"Not enough tracks for “{LABEL[spec['base']]}” yet ({len(base)} found).")
    if not twist:
        raise ShelfUnavailable(f"Nothing to mix in: “{TWIST_LABEL[spec['twist']]}” found no tracks outside the base.")
    return base, twist


def _need_audiomuse() -> None:
    from .. import audiomuse
    if not audiomuse.service.available():
        raise ShelfUnavailable("This set needs AudioMuse for its sonic neighbors, and AudioMuse is not reachable.")


def resolve(lib, fav, spec: dict, seed: str) -> Optional[dict]:
    """The genres or artist a set draws from ({} when it has no generic ingredient), or None when it cannot play.
    Sonic neighbors are not fetched here: that is a slow call to AudioMuse, so such a set only needs AudioMuse
    reachable and a large enough base."""
    try:
        if spec["twist"] == "sonic":
            _need_audiomuse()
            picks: dict = {}
            return picks if len(_pool(spec["base"], "base", lib, fav, seed, [], picks)) >= 5 else None
        return _ingredients(lib, fav, spec, seed)[2]
    except ShelfUnavailable:
        return None


def build(lib, fav, spec: dict, seed: str, picks: Optional[dict] = None) -> List[str]:
    """Track ids of one set, in playing order. `picks` (from resolve) fixes the genres or artist; the tracks still
    follow `seed`. Raises ShelfUnavailable with a sentence for the user."""
    if picks is None:
        base, twist, _picks = _ingredients(lib, fav, spec, seed)
    else:
        base, twist = _draw(lib, fav, spec, seed, dict(picks))
    n, ratio = spec["length"], spec["ratio"]
    pools = {"base": _rank(seed + "|b", base), "twist": _rank(seed + "|t", twist)}
    cap = 10 ** 6 if spec["base"] == "artist" else 3
    tax, taken, per_artist, out = genre_taxonomy.get(), set(), {}, []
    for slot in range(n):
        role = "twist" if (slot + 1) % ratio == 0 else "base"
        for pool_name in (role, "base" if role == "twist" else "twist"):          # an empty pool hands the slot to the other one
            pool = pools[pool_name]
            avail = [t for t in pool if t["id"] not in taken and per_artist.get(_artist(t), 0) < (cap if pool_name == "base" else 3)]
            if not avail:
                continue
            window = avail[:CANDIDATES]
            prev = out[-1] if out else None
            fresh = [t for t in window if not prev or _artist(t) != _artist(prev)] or window
            pick = max(fresh, key=lambda t: similarity(prev, t, tax)) if prev else fresh[0]
            taken.add(pick["id"])
            per_artist[_artist(pick)] = per_artist.get(_artist(pick), 0) + 1
            out.append(pick)
            break
        else:
            break
    return [t["id"] for t in out]
