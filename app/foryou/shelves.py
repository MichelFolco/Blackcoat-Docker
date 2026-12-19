"""The shelf types. Each is one build function (Ctx -> ShelfResult) plus one ShelfType entry in SHELVES at the bottom.

A build function returns an ordered POOL of items, best first, a few more than will be shown. The engine removes what
other shelves already show, prefers what was not shown recently, and cuts the list to the shelf's `count`.

Item shape (every shelf, so dedupe, caching and the page need no special cases):
    key        unique, kind-prefixed: "a:" album, "t:" track, "r:" artist, "m:" mix, "s:" station, "l:" link
    kind       album | track | artist | mix | station | link | queue (resume the device's current track)
    image_art  artists only: Navidrome's picture id for the artist ("ar-<id>"); the card falls back to the cover
    title, sub, reason          what the card says; `reason` is why it is here
    track_ids, cover_track_id   what plays, and which track's cover to show
    (station: preset, link: href)
"""
from __future__ import annotations

import dataclasses
import logging
from datetime import timedelta
from typing import Dict, List

from .. import queue_store
from ..audiomuse import client as am
from .model import Ctx, Param, ShelfResult, ShelfType, ShelfUnavailable
from .library import ago

logger = logging.getLogger(__name__)

COUNT = lambda default=8, lo=3, hi=20: Param("count", "Items", "int", default, min=lo, max=hi)   # noqa: E731
FAVORITES = Param("favorites", "What counts as a favorite", "choice", "page", (
    ("page", "Page setting"), ("starred_rated_top", "Starred, rated 4+, or most played"),
    ("starred_rated", "Starred or rated 4+"), ("starred", "Starred only")))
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


# ---- Rediscovery (library data only) -----------------------------------------------------------------

def dormant_favorites(ctx: Ctx) -> ShelfResult:
    lib, p = ctx.lib, ctx.params
    if lib.has_plays and not lib.has_dates:
        raise ShelfUnavailable("Last-played dates are missing. Reload the library once (Settings) to read them from Navidrome.")
    cutoff = lib.now - timedelta(days=30.4 * p["months"])
    rule, rows = ctx.favorites(), []
    if p["item"] == "albums":
        for a in lib.albums():
            if a["last"] and a["last"] < cutoff and lib.loved_album(a, rule):
                rows.append(({"last": a["last"], "plays": a["plays"]}, album_item(a, f"Favorite · last played {ago(a['last'], lib.now)}")))
    elif p["item"] == "artists":
        for r in lib.artists():
            if r["last"] and r["last"] < cutoff and lib.loved_artist(r, rule):
                rows.append(({"last": r["last"], "plays": r["plays"]}, artist_item(ctx, r, f"Favorite artist · last played {ago(r['last'], lib.now)}")))
    else:
        for t in lib.tracks:
            lp = lib.played_at(t)
            if lp and lp < cutoff and lib.loved_track(t, rule):
                rows.append(({"last": lp, "plays": t.get("play_count") or 0}, track_item(t, f"Favorite · last played {ago(lp, lib.now)}")))
    items = _sorted(ctx, rows, p["sort"], {"longest": lambda v: v["last"], "most_played": lambda v: -v["plays"]})
    return ShelfResult(items, note="No favorites have been left alone that long.")


def never_played(ctx: Ctx) -> ShelfResult:
    lib, p = ctx.lib, ctx.params
    cutoff = lib.now - timedelta(days=p["min_age_days"])
    rows = []
    if p.get("item", "albums") == "albums":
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


def unheard_tracks(ctx: Ctx) -> ShelfResult:
    """Never played, as single tracks: the same rule as the Never played shelf, always in track rows."""
    return never_played(dataclasses.replace(ctx, params={**ctx.params, "item": "tracks"}))


def loved_albums(ctx: Ctx) -> ShelfResult:
    """Albums the user hearted. Only the heart counts here, not ratings or play counts."""
    lib, p = ctx.lib, ctx.params
    rows = []
    for a in lib.albums():
        if not a["starred"]:
            continue
        said = "never played" if a["plays"] == 0 else f"{a['plays']} plays" + (f", last {ago(a['last'], lib.now)}" if a["last"] else "")
        rows.append(({"plays": a["plays"] / max(1, len(a["tracks"])), "last": a["last"] or lib.now - timedelta(days=36500)},
                     album_item(a, f"Hearted · {said}")))
    items = _sorted(ctx, rows, p["sort"], {"least_played": lambda v: v["plays"], "dormant": lambda v: v["last"]})
    return ShelfResult(items, note="No albums are hearted yet. Heart an album and it will show up here.")


def continue_listening(ctx: Ctx) -> ShelfResult:
    """Where this device stopped: its current queue track, and the rest of the album it was in when that album is
    not already coming up. Read from the device's queue each time the page loads."""
    lib = ctx.lib
    st = queue_store.get_state(ctx.session) if ctx.session else {}
    cur = (st.get("current") or {}).get("track_id")
    upcoming = [i["track_id"] for i in st.get("items", []) if not i.get("is_automatic")]
    history = [h["track_id"] for h in st.get("history", [])]
    items = []
    if cur in lib.by_id:
        t = lib.by_id[cur]
        more = f"{len(upcoming)} more up next" if upcoming else "nothing queued after it"
        items.append({"key": "q:" + cur, "kind": "queue", "title": t.get("track") or "", "sub": t.get("artist") or "", "reason": f"Where you stopped · {more}",
                      "track_ids": [cur] + upcoming[:200], "cover_track_id": cur})
    last = cur or (history[-1] if history else None)
    t = lib.by_id.get(last) if last else None
    a = lib.album_of(t) if t else None
    if a and last in a["ids"]:
        at = a["ids"].index(last)
        rest = a["ids"][at + 1:]
        if rest and not (upcoming and upcoming[0] == rest[0]):
            items.append({"key": "a:" + a["key"], "kind": "album", "title": a["album"], "sub": a["artist"], "year": a.get("year"),
                          "reason": f"You stopped at track {at + 1} of {len(a['ids'])}", "track_ids": rest, "cover_track_id": a["cover_id"]})
    return ShelfResult(items, note="Nothing to pick up. Play something and it will be waiting here.")


def fresh_arrivals(ctx: Ctx) -> ShelfResult:
    lib, p = ctx.lib, ctx.params
    cutoff = lib.now - timedelta(days=p["days"])
    rows = []
    for a in lib.albums():
        if a["added"] and a["added"] >= cutoff:
            rows.append((a["added"], album_item(a, f"Added {ago(a['added'], lib.now)} · {a['played']} of {len(a['tracks'])} tracks played")))
    rows.sort(key=lambda r: r[0], reverse=True)
    return ShelfResult([it for _d, it in rows], note=f"Nothing was added in the last {p['days']} days.")


def deep_cuts(ctx: Ctx) -> ShelfResult:
    lib, p = ctx.lib, ctx.params
    top = sorted(lib.artists(), key=lambda r: r["plays"], reverse=True)[:p["top_artists"]]
    items = []
    for r in top:
        if r["plays"] < 10:
            continue
        pool = [t for t in r["tracks"] if (t.get("play_count") or 0) <= p["max_plays"]]
        for t in ctx.rank(pool, key=lambda t: t["id"])[:p["per_artist"]]:
            n = t.get("play_count") or 0
            items.append(track_item(t, f"{r['plays']} plays of {r['name']}, this one {'never' if n == 0 else f'{n}×'}"))
    return ShelfResult(ctx.rank(items), note="Your most played artists have no neglected tracks.")


# ---- Sonic (AudioMuse) -------------------------------------------------------------------------------

def _anchors(ctx: Ctx) -> List[dict]:
    return ctx.rank(ctx.lib.loved_tracks(ctx.favorites()), key=lambda t: t["id"])


def your_sound(ctx: Ctx) -> ShelfResult:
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
        return ShelfResult([], note="Star or rate a few tracks, then this shelf has something to start from.")
    last = ""
    for a in anchors[:3]:
        try:
            ids = am.similar_tracks(a["id"], 150)
        except am.AudioMuseError as e:
            last = str(e)
            continue
        tracks = _cap_per_artist([t for t in ctx.lib.known(ids) if _plays_ok(t, p["play_state"])], p["per_artist"])
        if tracks:
            who = f"{a.get('track')} · {a.get('artist')}"
            return ShelfResult([track_item(t, f"Sounds like {a.get('track')}") for t in tracks], title=f"Because you love {who}")
    if last:
        raise ShelfUnavailable(last)
    return ShelfResult([], note="No unplayed matches for your favorites right now.")


def unexpected_neighbors(ctx: Ctx) -> ShelfResult:
    last = ""
    for a in _anchors(ctx)[:3]:
        try:
            ids = am.similar_tracks(a["id"], 200)
        except am.AudioMuseError as e:
            last = str(e)
            continue
        base = {g.casefold() for g in a.get("genres") or []}
        items = []
        for t in ctx.lib.known(ids):
            genres = {g.casefold() for g in t.get("genres") or []}
            if genres and base and not (genres & base):
                items.append(track_item(t, f"Sounds like {a.get('track')}, filed under {', '.join((t.get('genres') or [])[:2])}"))
        if items:
            return ShelfResult(_cap_per_artist_items(items, 2))
    if last:
        raise ShelfUnavailable(last)
    return ShelfResult([], note="No sonic neighbors outside your favorites' genres were found.")


def _cap_per_artist_items(items: List[dict], cap: int) -> List[dict]:
    seen: Dict[str, int] = {}
    out = []
    for it in items:
        k = it["sub"].casefold()
        if seen.get(k, 0) < cap:
            seen[k] = seen.get(k, 0) + 1
            out.append(it)
    return out


def sounds_like_artist(ctx: Ctx) -> ShelfResult:
    lib, p = ctx.lib, ctx.params
    artists = lib.artists()
    if p["anchor"] == "loved":
        pool = [r for r in artists if lib.loved_artist(r, ctx.favorites())]
    else:
        pool = [r for r in artists if r["plays"] > 0]
        pool = sorted(pool, key=lambda r: r["plays"], reverse=True)[:10]
    if not pool:
        return ShelfResult([], note="Play or star some music first, then this shelf has an artist to start from.")
    by_name, last = lib.artist_by_name(), ""
    for anchor in ctx.rank(pool, key=lambda r: r["name"])[:3]:
        try:
            names = am.similar_artists(anchor["name"], 30)
        except am.AudioMuseError as e:
            last = str(e)
            continue
        items = []
        for n in names:
            r = by_name.get(str(n).casefold())
            if r and r is not anchor:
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


# ---- Mood ----------------------------------------------------------------------------------------------

MOODS = {
    "morning": [("Bright start", "upbeat bright energetic morning music"), ("Easy morning", "warm acoustic gentle relaxed")],
    "afternoon": [("Steady focus", "steady focused instrumental mid-tempo"), ("Groove", "groovy rhythmic danceable")],
    "evening": [("Wind down", "mellow warm relaxed evening"), ("Dreamy", "atmospheric dreamy spacious")],
    "night": [("Late night", "quiet slow moody late night"), ("Ambient drift", "ambient calm slow minimal")],
}
MOODS_ANY = [("High energy", "high energy fast loud"), ("Melancholy", "sad melancholic emotional"),
             ("Feel good", "happy cheerful feel good"), ("Heavy", "heavy distorted powerful aggressive")]


def part_of_day(hour: int) -> str:
    return "morning" if 5 <= hour < 11 else "afternoon" if 11 <= hour < 17 else "evening" if 17 <= hour < 22 else "night"


def instant_mixes(ctx: Ctx) -> ShelfResult:
    p = ctx.params
    moods = (MOODS[part_of_day(ctx.hour)] if p["time_of_day"] else []) + MOODS_ANY
    if p["time_of_day"]:
        moods += [m for part, rows in MOODS.items() if part != part_of_day(ctx.hour) for m in rows]
    items, errors = [], []
    for label, query in moods[:p["count"]]:
        try:
            ids = am.text_search(query, p["length"] * 3)
        except am.AudioMuseError as e:
            errors.append(str(e))
            continue
        tracks = _cap_per_artist([t for t in ctx.lib.known(ids) if _plays_ok(t, p["play_state"])], 3)[:p["length"]]
        if len(tracks) >= 5:
            items.append({"key": "m:" + label.casefold().replace(" ", "-"), "kind": "mix", "title": label, "sub": f"{len(tracks)} tracks",
                          "reason": f"AudioMuse · “{query}”", "track_ids": [t["id"] for t in tracks], "cover_track_id": tracks[0]["id"]})
    if not items and errors:
        raise ShelfUnavailable(errors[0])
    return ShelfResult(items, note="No mixes could be built from the library.")


# ---- Start / Bridge ------------------------------------------------------------------------------------

STATIONS = {
    "favorites": {"title": "Favorites", "sub": "Starts from a favorite, leans toward what you love", "favorite": "track", "unplayed": False},
    "unplayed": {"title": "Never played", "sub": "Starts from something you never played", "favorite": "off", "unplayed": True},
    "both": {"title": "Favorites + new", "sub": "Favorites, with unplayed tracks mixed in", "favorite": "track", "unplayed": True},
    "surprise": {"title": "Surprise me", "sub": "A random start, followed by sound alone", "favorite": "off", "unplayed": False},
}


def dj_stations(ctx: Ctx) -> ShelfResult:
    return ShelfResult([{"key": "s:" + k, "kind": "station", "title": v["title"], "sub": v["sub"], "reason": "Blackcoat DJ", "preset": k}
                        for k, v in STATIONS.items()])


def discover_link(ctx: Ctx) -> ShelfResult:
    return ShelfResult([{"key": "l:discover", "kind": "link", "title": "Discover new artists", "sub": "Artists outside your library",
                         "reason": "Your library stays on this page. New music lives in Discover.", "href": "#discover"}])


def start_station(config: dict, lib, preset: str, size: int, seed: str) -> List[str]:
    """Track ids for a DJ station: a seed track picked for the preset, then Blackcoat DJ's own walk through the library."""
    import hashlib
    from ..dj.base import DJRequest
    from ..dj.crawler import CrawlerDJ
    spec = STATIONS.get(preset)
    if not spec:
        raise ShelfUnavailable("Unknown station.")
    pool = lib.tracks
    if preset in ("favorites", "both"):
        pool = lib.loved_tracks() or pool
    elif preset == "unplayed":
        pool = [t for t in lib.tracks if not (t.get("play_count") or 0)] or pool
    if not pool:
        raise ShelfUnavailable("The library is empty.")
    rank = lambda t: hashlib.sha1(f"{seed}|{t['id']}".encode()).hexdigest()   # noqa: E731
    first = min(pool, key=rank)
    cfg = {**config, "dj_favorite": spec["favorite"], "dj_unplayed": spec["unplayed"], "dj_preference": "balanced"}
    ids = CrawlerDJ().next_tracks(DJRequest(seed_track_id=first["id"], count=size - 1, exclude=[first["id"]], config=cfg))
    return [first["id"]] + [i for i in ids if i != first["id"]][:size - 1]


# ---- Registry ------------------------------------------------------------------------------------------

_ITEM = lambda default: Param("item", "Show", "choice", default, (("albums", "Albums"), ("tracks", "Tracks"), ("artists", "Artists")))   # noqa: E731

SHELVES: List[ShelfType] = [
    ShelfType("continue_listening", "Continue", "Resumes playback from this device's queue and the remainder of the last album.",
              "Start", "resume", "E", continue_listening, empty_text="Nothing to pick up."),
    ShelfType("dj_stations", "DJ stations", "Starts Blackcoat DJ from a favorite, an unplayed track, or a random seed.",
              "Start", "stations", "F", dj_stations, (Param("size", "Tracks per start", "int", 30, min=10, max=60),)),
    ShelfType("instant_mixes", "Instant mixes", "Mood mixes generated by AudioMuse text search, weighted by time of day.",
              "Mood", "mixes", "D", instant_mixes,
              (Param("count", "Mixes", "int", 4, min=2, max=8), Param("length", "Tracks per mix", "int", 25, min=10, max=50),
               Param("time_of_day", "Follow the time of day", "bool", True), PLAY_STATE),
              heavy=True, requires="audiomuse", by_part=True, empty_text="No mixes could be built."),
    ShelfType("dormant_favorites", "Dormant favorites", "Favorites not played for an extended period.",
              "Rediscovery", "albums", "S", dormant_favorites,
              (_ITEM("albums"), Param("months", "Dormant for", "choice", 6, ((3, "3 months"), (6, "6 months"), (12, "1 year"), (24, "2 years"))),
               Param("sort", "Order", "choice", "random", (("random", "Random (changes daily)"), ("longest", "Longest dormant first"), ("most_played", "Most played first"))),
               FAVORITES, COUNT()), empty_text="No favorites have been left alone that long."),
    ShelfType("never_played", "Never played", "Downloaded albums with no recorded plays.",
              "Rediscovery", "albums", "S", never_played,
              (_ITEM("albums"), Param("rule", "Album counts when", "choice", "none", (("none", "No track was played"), ("most", "Most tracks were not played"))),
               Param("min_age_days", "Ignore the newest (days)", "int", 14, min=0, max=365),
               Param("sort", "Order", "choice", "oldest", (("oldest", "Oldest first"), ("newest", "Newest first"), ("random", "Random (changes daily)"))), COUNT()),
              empty_text="Everything in your library has been played."),
    ShelfType("never_played_tracks", "Unheard tracks", "Downloaded tracks with no recorded plays.",
              "Rediscovery", "tracks", "S", unheard_tracks,
              (Param("min_age_days", "Ignore the newest (days)", "int", 14, min=0, max=365),
               Param("sort", "Order", "choice", "random", (("random", "Random (changes daily)"), ("oldest", "Oldest first"), ("newest", "Newest first"))), COUNT(10, 3, 20)),
              empty_text="Every track has been played."),
    ShelfType("loved_albums", "Loved albums", "Favorited albums, shown in rotation.",
              "Rediscovery", "albums", "D", loved_albums,
              (Param("sort", "Order", "choice", "random", (("random", "Random (changes daily)"), ("least_played", "Least played first"), ("dormant", "Longest unplayed first"))), COUNT()),
              empty_text="No albums are hearted yet."),
    ShelfType("fresh_arrivals", "Fresh arrivals", "Recently added albums with per-album listening progress.",
              "Rediscovery", "albums", "S", fresh_arrivals, (Param("days", "Added within (days)", "int", 30, min=7, max=180), COUNT()),
              empty_text="Nothing was added recently."),
    ShelfType("deep_cuts", "Deep cuts", "Least-played tracks by the most-played artists.",
              "Rediscovery", "tracks", "D", deep_cuts,
              (Param("top_artists", "Top artists considered", "int", 20, min=5, max=100), Param("max_plays", "At most this many plays", "int", 1, min=0, max=5),
               Param("per_artist", "Per artist", "int", 1, min=1, max=3), COUNT(8, 3, 20)), empty_text="Your top artists have no neglected tracks."),
    ShelfType("your_sound", "Your sound", "Unplayed tracks that match the listening profile (AudioMuse Sonic Fingerprint).",
              "Sonic", "tracks", "D", your_sound, (PLAY_STATE, Param("per_artist", "Per artist", "int", 2, min=1, max=5), COUNT(5, 3, 5)),
              heavy=True, requires="audiomuse"),
    ShelfType("because_you_love", "Because you love…", "Tracks acoustically similar to a favorite. The selection changes daily.",
              "Sonic", "tracks", "D", because_you_love, (PLAY_STATE, FAVORITES, Param("per_artist", "Per artist", "int", 2, min=1, max=5), COUNT(5, 3, 5)),
              heavy=True, requires="audiomuse"),
    ShelfType("sounds_like_artist", "Sounds like…", "Library artists acoustically similar to a frequently played or favorited artist.",
              "Sonic", "artists", "D", sounds_like_artist,
              (Param("anchor", "Start from", "choice", "top", (("top", "Your most played artists"), ("loved", "Your favorite artists"))), FAVORITES, COUNT()),
              heavy=True, requires="audiomuse"),
    ShelfType("unexpected_neighbors", "Unexpected neighbors", "Tracks acoustically similar to a favorite but filed under a different genre.",
              "Sonic", "tracks", "D", unexpected_neighbors, (FAVORITES, COUNT(5, 3, 5)), heavy=True, requires="audiomuse"),
    ShelfType("automatic_playlists", "AudioMuse playlists", "AudioMuse playlists generated by sound-based clustering. Refresh starts a new clustering run.",
              "Sonic", "mixes", "C", automatic_playlists,
              (Param("count", "Playlists", "int", 8, min=3, max=30),
               Param("sort", "Order", "choice", "random", (("random", "Random (changes daily)"), ("name", "By name"), ("largest", "Largest first"))),
               Param("auto_update", "Update automatically", "choice", "off", (("off", "Never"), ("daily", "Every day"), ("every3", "Every 3 days"),
                     ("weekly", "Every week (Sunday)"), ("twice", "Twice a month (1st and 15th)"), ("monthly", "Every month (1st)"))),
               Param("hour", "Automatic update at (hour, AudioMuse's clock)", "int", 3, min=0, max=23)),
              requires="audiomuse", refresh="clustering", empty_text="AudioMuse has not made any playlists yet."),
    ShelfType("discover_link", "Discover", "Link to Discover for artists outside the library.", "Bridge", "links", "F", discover_link),
]
BY_ID: Dict[str, ShelfType] = {s.id: s for s in SHELVES}
