"""The library as the shelves see it: albums, artists, who counts as a favorite, dates and play state.

Built once per page request from the in-memory track cache (navidrome_reader), so nothing here touches disk or Navidrome.
Tracks rated 1-2 stars are left out everywhere, like in Auto DJ."""
from __future__ import annotations

import math
import re
from datetime import datetime, timezone
from typing import Dict, List, Optional

_FRAC = re.compile(r"\.(\d+)")


def parse_ts(value) -> Optional[datetime]:
    """Navidrome writes nanoseconds ("2026-01-02T03:04:05.123456789Z"); fromisoformat wants 0, 3 or 6 digits."""
    if not value:
        return None
    s = _FRAC.sub(lambda m: "." + m.group(1)[:6].ljust(6, "0"), str(value).strip()).replace("Z", "+00:00")
    try:
        d = datetime.fromisoformat(s)
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def ago(then: datetime, now: datetime) -> str:
    days = max(0, (now - then).days)
    if days < 1:
        return "today"
    if days == 1:
        return "yesterday"
    if days < 14:
        return f"{days} days ago"
    if days < 60:
        return f"{days // 7} weeks ago"
    if days < 730:
        return f"{round(days / 30.4)} months ago"
    return f"{days // 365} years ago"


def _order(t: dict):
    return (t.get("disc_no") or 0, t.get("track_no") or 0, (t.get("track") or "").casefold())


class Library:
    def __init__(self, tracks: List[dict], rule: str = "starred_rated_top", now: Optional[datetime] = None):
        self.now = now or datetime.now(timezone.utc)
        self.rule = rule
        self.by_id: Dict[str, dict] = {t["id"]: t for t in tracks}
        self.tracks = [t for t in tracks if t.get("rating") not in (1, 2)]
        plays = sorted(c for c in ((t.get("play_count") or 0) for t in self.tracks) if c > 0)
        self.has_plays = bool(plays)
        self.top_plays = max(3, plays[int(len(plays) * 0.8)]) if plays else math.inf
        self.has_dates = any(t.get("last_played") for t in self.tracks)
        self._ts: Dict[str, Optional[datetime]] = {}
        self._albums: Optional[List[dict]] = None
        self._artists: Optional[List[dict]] = None
        self._album_index: Optional[Dict[tuple, dict]] = None

    # ---- dates ----
    def played_at(self, t: dict) -> Optional[datetime]:
        tid = t["id"]
        if tid not in self._ts:
            self._ts[tid] = parse_ts(t.get("last_played"))
        return self._ts[tid]

    def added_at(self, t: dict) -> Optional[datetime]:
        return parse_ts(t.get("added"))

    # ---- favorites ----
    def loved_track(self, t: dict, rule: Optional[str] = None) -> bool:
        rule = rule or self.rule
        if t.get("starred"):
            return True
        if rule != "starred" and (t.get("rating") or 0) >= 4:
            return True
        return rule == "starred_rated_top" and (t.get("play_count") or 0) >= self.top_plays

    def loved_album(self, a: dict, rule: Optional[str] = None) -> bool:
        rule = rule or self.rule
        if a["starred"] or (rule != "starred" and a["rating"] >= 4):
            return True
        n = sum(1 for t in a["tracks"] if self.loved_track(t, rule))
        return n >= max(2, math.ceil(0.3 * len(a["tracks"])))

    def loved_artist(self, r: dict, rule: Optional[str] = None) -> bool:
        return sum(1 for t in r["tracks"] if self.loved_track(t, rule)) >= 2

    def loved_tracks(self, rule: Optional[str] = None) -> List[dict]:
        return [t for t in self.tracks if self.loved_track(t, rule)]

    # ---- groups ----
    def albums(self) -> List[dict]:
        if self._albums is None:
            groups: Dict[tuple, dict] = {}
            for t in self.tracks:
                name = (t.get("album") or "").strip()
                if not name:
                    continue
                who = t.get("album_artist") or t.get("artist") or ""
                gk = (who.casefold(), name.casefold())
                g = groups.get(gk)
                if g is None:
                    g = groups[gk] = {"key": f"{who}\u0000{name}", "album": name, "artist": who, "year": t.get("year"),
                                      "tracks": [], "plays": 0, "played": 0, "last": None, "added": None, "first_added": None,
                                      "starred": False, "rating": 0}
                g["tracks"].append(t)
                c = t.get("play_count") or 0
                g["plays"] += c
                g["played"] += 1 if c > 0 else 0
                lp = self.played_at(t)
                if lp and (g["last"] is None or lp > g["last"]):
                    g["last"] = lp
                ad = self.added_at(t)
                if ad:
                    g["added"] = ad if g["added"] is None or ad > g["added"] else g["added"]
                    g["first_added"] = ad if g["first_added"] is None or ad < g["first_added"] else g["first_added"]
                g["starred"] = g["starred"] or bool(t.get("album_starred"))
                g["rating"] = max(g["rating"], t.get("album_rating") or 0)
            for g in groups.values():
                g["tracks"].sort(key=_order)
                g["ids"] = [t["id"] for t in g["tracks"]]
                g["cover_id"] = g["ids"][0]
            self._albums = list(groups.values())
        return self._albums

    def album_of(self, t: dict) -> Optional[dict]:
        """The album group this track belongs to (None for a track without an album)."""
        if self._album_index is None:
            self._album_index = {(a["artist"].casefold(), a["album"].casefold()): a for a in self.albums()}
        name = (t.get("album") or "").strip()
        who = t.get("album_artist") or t.get("artist") or ""
        return self._album_index.get((who.casefold(), name.casefold())) if name else None

    def artists(self) -> List[dict]:
        if self._artists is None:
            groups: Dict[str, dict] = {}
            for t in self.tracks:
                who = (t.get("album_artist") or t.get("artist") or "").strip()
                if not who:
                    continue
                g = groups.setdefault(who.casefold(), {"name": who, "tracks": [], "plays": 0, "last": None})
                g["tracks"].append(t)
                g["plays"] += t.get("play_count") or 0
                lp = self.played_at(t)
                if lp and (g["last"] is None or lp > g["last"]):
                    g["last"] = lp
            for g in groups.values():
                g["cover_id"] = max(g["tracks"], key=lambda t: t.get("play_count") or 0)["id"]
            self._artists = list(groups.values())
        return self._artists

    def artist_by_name(self) -> Dict[str, dict]:
        return {r["name"].casefold(): r for r in self.artists()}

    def known(self, ids) -> List[dict]:
        """Library tracks for these ids (in order), without the disliked ones."""
        out = []
        for i in ids:
            t = self.by_id.get(i)
            if t is not None and t.get("rating") not in (1, 2):
                out.append(t)
        return out
