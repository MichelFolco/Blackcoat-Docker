"""The shelf types. Each is one build function (Ctx -> ShelfResult) plus one ShelfType entry in SHELVES at the bottom.

A build function returns an ordered POOL of items, best first, a few more than will be shown. The engine removes what
other shelves already show, prefers what was not shown recently, and cuts the list to the shelf's `count`.

Item shape (every shelf, so dedupe, caching and the page need no special cases):
    key        unique, kind-prefixed: "a:" album, "t:" track, "r:" artist, "m:" mix, "s:" station
    kind       album | track | artist | mix | station
    image_art  artists only: Navidrome's picture id for the artist ("ar-<id>"); the card falls back to the cover
    title, sub, reason          what the card says; `reason` is why it is here
    track_ids, cover_track_id   what plays, and which track's cover to show
    (station: preset)
"""
from __future__ import annotations

import logging
from datetime import timedelta
from typing import Dict, List

from ..audiomuse import client as am
from .. import genre_taxonomy
from . import sets as sets_mod
from .model import Ctx, Param, ShelfResult, ShelfType, ShelfUnavailable
from .library import ago, norm_name

logger = logging.getLogger(__name__)

COUNT = lambda default=8, lo=3, hi=50: Param("count", "Items", "int", default, min=lo, max=hi)   # noqa: E731
FAVORITES = Param("favorites", "What counts as a favorite", "choice", "page", (
    ("page", "Global favorite definition"), ("hearted", "♥ hearted only"), ("rated_3", "Rated 3+ only"),
    ("rated_4", "Rated 4+ only"), ("rated_5", "Rated 5 only")))
SEED_SOURCE = Param("seed", "Seed", "choice", "favorites", (("favorites", "A favorite"), ("recent", "A favorite played recently"), ("any", "Any track")))
PLAY_STATE = Param("play_state", "Play state", "choice", "less_played", (
    ("any", "Any"), ("less_played", "Prefer little played (2 plays or fewer)"), ("unplayed", "Never played only")))


# ---- item builders ----------------------------------------------------------------------------------

def album_item(a: dict, reason: str) -> dict:
    return {"key": "a:" + a["key"], "kind": "album", "title": a["album"], "sub": a["artist"], "year": a.get("year"),
            "reason": reason, "track_ids": a["ids"], "cover_track_id": a["cover_id"]}


def track_item(t: dict, reason: str) -> dict:
    return {"key": "t:" + t["id"], "kind": "track", "title": t.get("track") or "", "sub": t.get("artist") or "",
            "album": t.get("album") or "", "reason": reason, "track_ids": [t["id"]], "cover_track_id": t["id"]}


def artist_item(ctx: Ctx, r: dict, reason: str) -> dict:
    ids = [t["id"] for t in ctx.rank(r["tracks"], key=lambda t: t["id"])[:60]]
    aid = next((t.get("album_artist_id") or t.get("artist_id") for t in r["tracks"] if t.get("album_artist_id") or t.get("artist_id")), "")
    return {"key": "r:" + r["name"].casefold(), "kind": "artist", "title": r["name"], "sub": f"{len(r['tracks'])} tracks",
            "reason": reason, "track_ids": ids, "cover_track_id": r["cover_id"],
            "image_art": f"ar-{aid}" if aid else ""}       # Navidrome's artist picture, as in the Artists tab; the cover is the fallback


def _plays_ok(t: dict, mode: str) -> bool:
    n = t.get("play_count") or 0
    return mode == "any" or (mode == "unplayed" and n == 0) or (mode == "less_played" and n <= 2)


def _cap_per_artist(tracks: List[dict], cap: int) -> List[dict]:
    seen: Dict[str, int] = {}
    out = []
    for t in tracks:
        who = (t.get("album_artist") or t.get("artist") or "").casefold()
        if seen.get(who, 0) < cap:
            seen[who] = seen.get(who, 0) + 1
            out.append(t)
    return out


def _sorted(ctx: Ctx, rows: list, how: str, keys: dict):
    """rows are (sort-values-dict, item). `how` picks the order; anything unknown is the seeded shuffle."""
    if how in keys:
        return [it for _v, it in sorted(rows, key=lambda r: keys[how](r[0]))]
    return ctx.rank([it for _v, it in rows])


# ---- Collection (library metadata and listening history) --------------------------------------------

def _no_criteria(fav) -> bool:
    return not (fav.hearted or fav.min_rating or fav.top_pct)


def forgotten_gems(ctx: Ctx) -> ShelfResult:
    lib, p = ctx.lib, ctx.params
    if lib.has_plays and not lib.has_dates:
        raise ShelfUnavailable("Last-played dates are missing. Reload the library once (Settings) to read them from Navidrome.")
    cutoff = lib.now - timedelta(days=30.4 * p["months"])
    fav, rows = ctx.favorites(), []
    if p["item"] == "albums":
        for a in lib.albums():
            if a["last"] and a["last"] < cutoff and lib.loved_album(a, fav):
                rows.append(({"last": a["last"], "plays": a["plays"]}, album_item(a, f"Favorite · last played {ago(a['last'], lib.now)}")))
    elif p["item"] == "artists":
        for r in lib.artists():
            if r["last"] and r["last"] < cutoff and lib.loved_artist(r, fav):
                rows.append(({"last": r["last"], "plays": r["plays"]}, artist_item(ctx, r, f"Favorite artist · last played {ago(r['last'], lib.now)}")))
    else:
        for t in lib.tracks:
            lp = lib.played_at(t)
            if lp and lp < cutoff and lib.loved_track(t, fav):
                rows.append(({"last": lp, "plays": t.get("play_count") or 0}, track_item(t, f"Favorite · last played {ago(lp, lib.now)}")))
    items = _sorted(ctx, rows, p["sort"], {"longest": lambda v: v["last"], "most_played": lambda v: -v["plays"]})
    note = "No favorite criteria are on. Turn one on under Global favorite definition in Customize." if _no_criteria(fav) else "No favorites have been left alone that long."
    return ShelfResult(items, note=note)


def backlog(ctx: Ctx) -> ShelfResult:
    """Music with no recorded plays: albums or single tracks, oldest first by default."""
    lib, p = ctx.lib, ctx.params
    cutoff = lib.now - timedelta(days=p["min_age_days"])
    rows = []
    if p["item"] == "albums":
        for a in lib.albums():
            first = a["first_added"]
            if first and first > cutoff:
                continue
            n = len(a["tracks"])
            if (p["rule"] == "none" and a["played"] == 0) or (p["rule"] == "most" and a["played"] <= 0.2 * n):
                said = "never played" if a["played"] == 0 else f"{a['played']} of {n} tracks played"
                when = f"Added {ago(first, lib.now)} · " if first else ""
                rows.append(({"added": first or lib.now}, album_item(a, when + said)))
    else:
        for t in lib.tracks:
            ad = lib.added_at(t)
            if (t.get("play_count") or 0) == 0 and not (ad and ad > cutoff):
                rows.append(({"added": ad or lib.now}, track_item(t, f"Added {ago(ad, lib.now)}, never played" if ad else "Never played")))
    items = _sorted(ctx, rows, p["sort"], {"oldest": lambda v: v["added"], "newest": lambda v: -v["added"].timestamp()})
    return ShelfResult(items, note="Everything in your library has been played.")


def hearted_albums(ctx: Ctx) -> ShelfResult:
    """Albums with a heart: a bookmark of music to hear soon. Only the heart counts (no ratings, no play counts); the state
    setting keeps the ones still waiting to be heard."""
    lib, p = ctx.lib, ctx.params
    rows = []
    for a in lib.albums():
        if not a["starred"]:
            continue
        n = len(a["tracks"])
        if (p["state"] == "unplayed" and a["played"] >= n) or (p["state"] == "never" and a["played"] > 0) or (p["unplayed_only"] and a["played"] >= n):
            continue
        said = f"{a['played']} of {n} tracks heard" + (f" · last {ago(a['last'], lib.now)}" if a["last"] else "")
        if p["unplayed_only"]:
            said = f"{n - a['played']} of {n} tracks never played" + (f" · last {ago(a['last'], lib.now)}" if a["last"] else "")
        rows.append(({"plays": a["plays"] / max(1, n), "last": a["last"] or lib.now - timedelta(days=36500)}, album_item(a, "♥ " + said)))
    items = _sorted(ctx, rows, p["sort"], {"least_played": lambda v: v["plays"], "dormant": lambda v: v["last"]})
    return ShelfResult(items, note="No hearted album is waiting to be heard. Heart an album and it will show up here.")


def recently_added(ctx: Ctx) -> ShelfResult:
    """New albums with their listening progress. The first option sends only the unplayed tracks to Play, Shuffle and Queue
    (the cards keep showing progress); the second drops an album once nothing in it is left to hear."""
    lib, p = ctx.lib, ctx.params
    cutoff = lib.now - timedelta(days=p["days"])
    rows = []
    for a in lib.albums():
        if not (a["added"] and a["added"] >= cutoff):
            continue
        unplayed = [t["id"] for t in a["tracks"] if not (t.get("play_count") or 0)]
        if p["hide_played"] and not unplayed:
            continue
        it = album_item(a, f"Added {ago(a['added'], lib.now)} · {a['played']} of {len(a['tracks'])} tracks played")
        if p["exclude_played"] and unplayed:
            it["track_ids"] = unplayed
        rows.append((a["added"], it))
    rows.sort(key=lambda r: r[0], reverse=True)
    return ShelfResult([it for _d, it in rows], note=f"Nothing new is waiting: no album added in the last {p['days']} days has unplayed tracks." if p["hide_played"] else f"Nothing was added in the last {p['days']} days.")


# ---- Sonic (AudioMuse) -------------------------------------------------------------------------------

def _anchors(ctx: Ctx) -> List[dict]:
    return ctx.rank(ctx.lib.loved_tracks(ctx.favorites()), key=lambda t: t["id"])


def _seeds(ctx: Ctx, source: str) -> List[dict]:
    """Seed tracks, in the order to try them: a favorite, a favorite played in the last 30 days (favorites when there are none), or any track."""
    lib = ctx.lib
    if source == "any":
        return ctx.rank(lib.tracks, key=lambda t: t["id"])
    loved = _anchors(ctx)
    if source == "recent":
        since = lib.now - timedelta(days=30)
        recent = [t for t in loved if (lib.played_at(t) or since) > since]
        return recent or loved
    return loved


def sonic_fingerprint(ctx: Ctx) -> ShelfResult:
    p = ctx.params
    ids = am.sonic_fingerprint(250)
    tracks = [t for t in ctx.lib.known(ids) if _plays_ok(t, p["play_state"])]
    tracks = _cap_per_artist(tracks, p["per_artist"])
    return ShelfResult([track_item(t, "Matches your listening profile") for t in tracks],
                       note="Nothing matches yet. Play more music so AudioMuse can build your profile.")


def because_you_love(ctx: Ctx) -> ShelfResult:
    p = ctx.params
    anchors = _anchors(ctx)
    if not anchors:
        return ShelfResult([], note="Heart or rate a few tracks, then this shelf has something to start from.")
    last = ""
    for a in anchors[:3]:
        try:
            ids = am.similar_tracks(a["id"], 150)
        except am.AudioMuseError as e:
            last = str(e)
            continue
        tracks = _cap_per_artist([t for t in ctx.lib.known(ids) if t["id"] != a["id"] and _plays_ok(t, p["play_state"])], p["per_artist"])
        if tracks:
            who = f"{a.get('track')} · {a.get('artist')}"
            why = f"Sounds like {a.get('track')}"
            # The seed opens the playlist, whatever its play state; "seed" tells the engine to keep it in front.
            return ShelfResult([{**track_item(a, why), "seed": True}] + [track_item(t, why) for t in tracks], title=f"Because you love {who}")
    if last:
        raise ShelfUnavailable(last)
    return ShelfResult([], note="No unplayed matches for your favorites right now.")


def unexpected_neighbors(ctx: Ctx) -> ShelfResult:
    """Sonic neighbors of a seed track whose genres belong to no family of the seed's genres (see genre_taxonomy)."""
    tax = genre_taxonomy.get()
    last, tried = "", 0
    for a in _seeds(ctx, ctx.params["seed"]):
        base = tax.families(a.get("genres") or [])
        if not base:
            continue
        if tried >= 3:
            break
        tried += 1
        try:
            ids = am.similar_tracks(a["id"], 200)
        except am.AudioMuseError as e:
            last = str(e)
            continue
        items = []
        for t in ctx.lib.known(ids):
            genres = t.get("genres") or []
            if genres and not (tax.families(genres) & base):
                items.append(track_item(t, f"Sounds like {a.get('track')}, filed under {', '.join(genres[:2])}"))
        if items:
            return ShelfResult(_cap_per_artist_items(items, 2))
    if last:
        raise ShelfUnavailable(last)
    if not tried:
        return ShelfResult([], note="No seed track has a genre tag. Tag some of your music with genres first.")
    return ShelfResult([], note="No sonic neighbors outside the seed's genre family were found.")


def _cap_per_artist_items(items: List[dict], cap: int) -> List[dict]:
    seen: Dict[str, int] = {}
    out = []
    for it in items:
        k = it["sub"].casefold()
        if seen.get(k, 0) < cap:
            seen[k] = seen.get(k, 0) + 1
            out.append(it)
    return out


SEED_TRIES = 8   # artists tried as the seed of Sounds like before giving up (a random or obscure one often has no neighbors in the library)


def sounds_like_artist(ctx: Ctx) -> ShelfResult:
    lib, p = ctx.lib, ctx.params
    fav = ctx.favorites()
    artists = [r for r in lib.artists() if len(r["tracks"]) >= p["min_tracks"]]
    if p["seed"] == "loved":
        pool = [r for r in artists if lib.loved_artist(r, fav)]
    elif p["seed"] == "random":
        pool = artists
    else:
        pool = sorted((r for r in artists if r["plays"] > 0), key=lambda r: r["plays"], reverse=True)[:10]
    if not pool:
        return ShelfResult([], note=f"No artist with at least {p['min_tracks']} tracks fits this seed. Lower the minimum or change the seed.")
    by_name, last = lib.artist_by_name(), ""
    for anchor in ctx.rank(pool, key=lambda r: r["name"])[:SEED_TRIES]:
        try:
            names = am.similar_artists(anchor["name"], 30)
        except am.AudioMuseError as e:
            last = str(e)
            continue
        items, seen = [], {norm_name(anchor["name"])}
        for n in names:
            k = norm_name(str(n))
            r = by_name.get(k)
            if r and k not in seen:
                seen.add(k)
                items.append(artist_item(ctx, r, f"Sounds like {anchor['name']}"))
        if items:
            return ShelfResult(items, title=f"Sounds like {anchor['name']}")
    if last:
        raise ShelfUnavailable(last)
    return ShelfResult([], note="None of the similar artists are in your library.")


# ---- AudioMuse playlists --------------------------------------------------------------------------------

def automatic_playlists(ctx: Ctx) -> ShelfResult:
    """The playlists AudioMuse's clustering generated (Navidrome playlists named <name>_automatic), as mix cards. The shelf's
    refresh button runs a new clustering instead of picking again, so what is shown only changes when AudioMuse regenerates."""
    from .. import navidrome_client
    from .clustering import SUFFIX
    from .library import parse_ts
    cfg, lib, p = ctx.config, ctx.lib, ctx.params
    creds = (cfg.get("navidrome_url", ""), cfg.get("navidrome_username", ""), cfg.get("navidrome_password", ""))
    try:
        rows = navidrome_client.get_playlists(*creds)
    except navidrome_client.NavidromeError as e:
        raise ShelfUnavailable(str(e))
    found = [r for r in rows if str(r.get("name") or "").casefold().endswith(SUFFIX) and (r.get("songCount") or 0) > 0]
    if p["sort"] == "name":
        found.sort(key=lambda r: r["name"].casefold())
    elif p["sort"] == "largest":
        found.sort(key=lambda r: -(r.get("songCount") or 0))
    else:
        found = ctx.rank(found, key=lambda r: r["id"])
    items = []
    for r in found[:p["count"] + 4]:
        try:
            entries = navidrome_client.get_playlist(*creds, r["id"]).get("entry") or []
        except navidrome_client.NavidromeError:
            continue
        tracks = lib.known([e.get("id") for e in entries if e.get("id")])
        if not tracks:
            continue
        name = r["name"][:-len(SUFFIX)].replace("_", " ").strip() or r["name"]
        made = parse_ts(r.get("changed") or r.get("created"))
        items.append({"key": "p:" + r["id"], "kind": "mix", "title": name, "sub": f"{len(tracks)} tracks",
                      "reason": "AudioMuse clustering" + (f" · made {ago(made, lib.now)}" if made else ""),
                      "track_ids": [t["id"] for t in tracks], "cover_track_id": tracks[0]["id"]})
    return ShelfResult(items, note="AudioMuse has not made any playlists yet. Use the refresh button to have it cluster your library.")


# ---- Mood Mixes ----------------------------------------------------------------------------------------

MIN_MIX = 10   # a generated query that finds fewer library tracks than this is thrown away and another is drawn


def _mix_tracks(ctx: Ctx, query: str, n: int, used: set) -> List[dict]:
    ids = am.text_search(query, n * 3)
    fresh = [t for t in ctx.lib.known(ids) if t["id"] not in used and _plays_ok(t, ctx.params["play_state"])]
    return _cap_per_artist(fresh, 3)[:n]


def mood_mixes(ctx: Ctx) -> ShelfResult:
    """Mixes from text-search queries, seeded by day + refresh counter. A query comes from our own generator (moods.py: 2 to 4 words of
    feel, genre, instrument, voice) or from AudioMuse's suggested queries, as the Query source setting says. A query that finds too few
    library tracks is replaced, and mixes never share tracks. An arc is three generated queries in sequence (calm, build, peak)."""
    import hashlib
    import math
    import random
    from . import moods
    p, lib = ctx.params, ctx.lib
    rng = random.Random(int(hashlib.sha1(ctx.seed.encode()).hexdigest()[:12], 16))
    genres = [g.lower() for g in moods.qualifying_genres(lib.genre_stats())]
    want, source = p["count"], p["source"]
    suggested, errors = [], []
    if source != "bank":
        try:
            suggested = am.top_queries()
        except am.AudioMuseError as e:
            errors.append(str(e))
        rng.shuffle(suggested)
        if source == "audiomuse" and not suggested:
            raise ShelfUnavailable(errors[0] if errors else "AudioMuse has no suggested queries yet. They appear once its text search is set up (CLAP analysis done). Choose another query source meanwhile.")
    arcs = 0 if source == "audiomuse" else {"off": 0, "one": 1 if want >= 3 else 0, "all": want}[p["arcs"]]
    slots = ["arc"] * arcs + ["single"] * (want - arcs)
    rng.shuffle(slots)
    items, used, names, failed_in_a_row = [], set(), set(), 0
    for kind in slots:
        want_suggested = kind == "single" and (source == "audiomuse" or (source == "both" and rng.random() < 0.5))
        for _try in range(5):
            if failed_in_a_row >= 3:
                break
            if want_suggested and suggested:
                spec, from_audiomuse = moods.from_suggestion(suggested.pop()), True
            elif want_suggested and source == "audiomuse":
                break                                   # the suggestions ran out
            else:
                spec, from_audiomuse = (moods.arc(rng, genres) if kind == "arc" else moods.single(rng, genres)), False
            if not spec or spec["name"] in names:
                continue
            queries = spec.get("queries") or [spec["query"]]
            try:
                if kind == "arc":
                    share, got, taken = math.ceil(p["length"] / 3), [], set(used)
                    for q in queries:
                        stage = _mix_tracks(ctx, q, share, taken)
                        taken |= {t["id"] for t in stage}
                        got.append(stage)
                    ok = all(len(st) >= 3 for st in got) and sum(len(st) for st in got) >= MIN_MIX
                    tracks = [t for st in got for t in st]
                else:
                    tracks = _mix_tracks(ctx, queries[0], p["length"], used)
                    ok = len(tracks) >= MIN_MIX
                failed_in_a_row = 0
            except am.AudioMuseError as e:
                errors.append(str(e))
                failed_in_a_row += 1
                continue
            if not ok:
                continue
            used |= {t["id"] for t in tracks}
            names.add(spec["name"])
            text = " → ".join(queries)
            items.append({"key": "m:" + moods.slug(spec["name"] + " " + text), "kind": "mix", "title": spec["name"],
                          "sub": f"{len(tracks)} tracks" + (" · arc" if kind == "arc" else " · AudioMuse" if from_audiomuse else ""), "reason": "“" + "” → “".join(queries) + "”",
                          "query": text, "saveable": True, "track_ids": [t["id"] for t in tracks], "cover_track_id": tracks[0]["id"]})
            break
    if not items and errors:
        raise ShelfUnavailable(errors[0])
    return ShelfResult(items, note="No mix could be built from the library. Play more music, or lower the play-state filter.")


# ---- DJ Sets -------------------------------------------------------------------------------------------

def dj_sets(ctx: Ctx) -> ShelfResult:
    """One card per set the user keeps on this shelf. The set itself is built when its card is clicked (foryou.sets.build)."""
    from . import sets
    saved = ctx.data or []
    fav, items = ctx.favorites(), []
    for st in saved:
        picks = sets.resolve(ctx.lib, fav, st, f"{ctx.seed}|{st['id']}")
        if picks is not None:
            items.append({"key": "s:" + st["id"], "kind": "station", "title": sets.title(st, picks), "sub": sets.recipe(st, picks),
                          "reason": "Blackcoat DJ", "set": st["id"], "random": bool(picks)})
    return ShelfResult(items,
                       note="No set has enough music yet. Rate some tracks, or add another set in Customize." if saved
                       else "No sets yet. Add one in Customize, or restore the default sets.")


# ---- Registry ------------------------------------------------------------------------------------------

ALGO, COLL = "Algorithm", "Collection"
AM, DJ = "AudioMuse AI", "Blackcoat DJ"
_ITEM = lambda default: Param("item", "Show", "choice", default, (("albums", "Albums"), ("tracks", "Tracks"), ("artists", "Artists")))   # noqa: E731

SHELVES: List[ShelfType] = [
    ShelfType("dj_sets", "DJ Sets", "Favorites blended with tracks you haven't heard.",
              ALGO, "stations", "F", dj_sets, algorithm=DJ, editor="sets", data_normalize=sets_mod.normalize_data, editor_options=sets_mod.editor_options,
              empty_text="No sets yet."),
    ShelfType("mood_mixes", "Mood Mixes", "Random moods built from text search.",
              ALGO, "mixes", "D", mood_mixes,
              (Param("count", "Mixes", "int", 4, min=2, max=8), Param("length", "Tracks per mix", "int", 25, min=10, max=50),
               Param("source", "Query source", "choice", "both", (("both", "Both"), ("bank", "Blackcoat word banks"), ("audiomuse", "AudioMuse suggested queries"))),
               Param("arcs", "Arc mixes (calm, build, peak; Blackcoat queries only)", "choice", "one", (("off", "None"), ("one", "One among the mixes"), ("all", "All mixes"))), PLAY_STATE),
              heavy=True, requires="audiomuse", empty_text="No mixes could be built.", algorithm=AM),
    ShelfType("sonic_fingerprint", "Sonic Fingerprint", "Unplayed tracks matching your listening profile.",
              ALGO, "tracks", "D", sonic_fingerprint, (PLAY_STATE, Param("per_artist", "Per artist", "int", 2, min=1, max=5), COUNT(10)),
              heavy=True, requires="audiomuse", algorithm=AM),
    ShelfType("because_you_love", "Because You Love…", "Tracks that sound like a favorite.",
              ALGO, "tracks", "D", because_you_love, (PLAY_STATE, FAVORITES, Param("per_artist", "Per artist", "int", 2, min=1, max=5), COUNT(10)),
              heavy=True, requires="audiomuse", algorithm=AM),
    ShelfType("sounds_like_artist", "Sounds Like…", "Library artists similar to one you play.",
              ALGO, "artists", "D", sounds_like_artist,
              (Param("seed", "Seed", "choice", "top", (("top", "Your most played artists"), ("loved", "Your favorite artists"), ("random", "A random artist"))),
               Param("min_tracks", "Ignore artists with fewer tracks than", "int", 5, min=1, max=20, live="artists_min_tracks"), FAVORITES, COUNT()),
              heavy=True, requires="audiomuse", algorithm=AM),
    ShelfType("unexpected_neighbors", "Unexpected Neighbors", "Sonic matches from a different genre.",
              ALGO, "tracks", "D", unexpected_neighbors, (SEED_SOURCE, FAVORITES, COUNT(10)), heavy=True, requires="audiomuse", algorithm=AM),
    ShelfType("automatic_playlists", "AudioMuse Playlists", "Playlists clustered by sound.",
              ALGO, "mixes", "C", automatic_playlists,
              (Param("count", "Playlists", "int", 8, min=3, max=50),
               Param("sort", "Order", "choice", "random", (("random", "Random"), ("name", "By name"), ("largest", "Largest first"))),
               Param("auto_update", "Update automatically", "choice", "off", (("off", "Never"), ("daily", "Every day"), ("every3", "Every 3 days"),
                     ("weekly", "Every week (Sunday)"), ("twice", "Twice a month (1st and 15th)"), ("monthly", "Every month (1st)"))),
               Param("hour", "Automatic update at (hour, AudioMuse's clock)", "int", 3, min=0, max=23)),
              requires="audiomuse", refresh="clustering", empty_text="AudioMuse has not made any playlists yet.", algorithm=AM),
    ShelfType("forgotten_gems", "Forgotten Gems", "Liked tracks not played for months.",
              COLL, "albums", "S", forgotten_gems,
              (_ITEM("albums"), Param("months", "Dormant for", "choice", 6, ((3, "3 months"), (6, "6 months"), (12, "1 year"), (24, "2 years"))),
               Param("sort", "Order", "choice", "random", (("random", "Random"), ("longest", "Longest dormant first"), ("most_played", "Most played first"))),
               FAVORITES, COUNT()), empty_text="No favorites have been left alone that long."),
    ShelfType("backlog", "Backlog", "Music you haven't played.",
              COLL, "albums", "S", backlog,
              (Param("item", "Show", "choice", "albums", (("albums", "Albums"), ("tracks", "Tracks"))),
               Param("rule", "Album counts when", "choice", "none", (("none", "No track was played"), ("most", "Most tracks were not played"))),
               Param("unplayed_only", "Play only tracks never played (0 plays)", "bool", False),
               Param("min_age_days", "Ignore the newest (days)", "int", 14, min=0, max=365),
               Param("sort", "Order", "choice", "oldest", (("oldest", "Oldest first"), ("newest", "Newest first"), ("random", "Random"))), COUNT()),
              empty_text="Everything in your library has been played."),
    ShelfType("recently_added", "Recently Added", "New albums with listening progress.",
              COLL, "albums", "S", recently_added,
              (Param("days", "Added within (days)", "int", 30, min=7, max=180),
               Param("exclude_played", "Exclude already played tracks", "bool", True), Param("hide_played", "Hide albums fully played", "bool", True), COUNT()),
              empty_text="Nothing new is waiting."),
    ShelfType("hearted_albums", "♥ Hearted Albums", "Hearted albums waiting to be heard.",
              COLL, "albums", "D", hearted_albums,
              (Param("state", "Show albums", "choice", "unplayed", (("unplayed", "With tracks not played yet"), ("never", "With no track played"), ("any", "All hearted"))),
               Param("unplayed_only", "Play only tracks never played (0 plays)", "bool", False),
               Param("sort", "Order", "choice", "random", (("random", "Random"), ("least_played", "Least played first"), ("dormant", "Longest unplayed first"))), COUNT()),
              empty_text="No hearted album is waiting to be heard."),
]
BY_ID: Dict[str, ShelfType] = {s.id: s for s in SHELVES}
