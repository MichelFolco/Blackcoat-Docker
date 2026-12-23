"""Genre relationships: a taxonomy (broader / narrower genres) with a thesaurus (other spellings of one genre).

A directed graph: a genre can have several parents ("Pop Rock" is under Rock and Pop). The shipped file is
app/assets/genre_taxonomy.json. Entries in data/genre_taxonomy.json (same format) are merged over it: a genre listed there
replaces the shipped entry of the same name, new ones are added. Delete the file to go back to the shipped data.

    {"genres": {"Shoegaze": {"parents": ["Alternative Rock"], "aliases": ["Dream Pop Rock"]}}}

Used to ask whether two sets of genre tags are related (Unexpected Neighbors, DJ sets). Two genres are related when they share
a root family (Rock, Pop, Electronic, ...). A genre the taxonomy does not know is compared by its normalized spelling only.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import unicodedata
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Set

from .paths import DATA_DIR

logger = logging.getLogger(__name__)

SHIPPED = Path(__file__).resolve().parent / "assets" / "genre_taxonomy.json"
USER_FILE = DATA_DIR / "genre_taxonomy.json"


def key(name: str) -> str:
    """Spelling-insensitive key: case, accents, punctuation and "&" do not matter ("R&B" = "R and B", "Hip-Hop" = "hip hop")."""
    s = unicodedata.normalize("NFKD", name or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).casefold().replace("&", " and ")
    return " ".join(re.sub(r"[^\w\s]|_", " ", s).split())


def _read(path: Path) -> Dict[str, dict]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    genres = data.get("genres") if isinstance(data, dict) else None
    return genres if isinstance(genres, dict) else {}


class Taxonomy:
    def __init__(self, genres: Dict[str, dict]):
        self.nodes: Dict[str, List[str]] = {}          # canonical name -> parent names (that exist)
        self._lookup: Dict[str, str] = {}              # key (and space-less key) -> canonical name
        for name, row in genres.items():
            self.nodes[name] = []
        for name, row in genres.items():
            row = row if isinstance(row, dict) else {}
            self.nodes[name] = [p for p in (row.get("parents") or []) if p in self.nodes and p != name]
        for name in self.nodes:                        # names first, so a name is never taken over by somebody's alias
            self._add(name, name)
        for name, row in genres.items():
            for alias in (row.get("aliases") or []) if isinstance(row, dict) else []:
                self._add(str(alias), name)
        self._roots: Dict[str, frozenset] = {}

    def _add(self, spelling: str, name: str) -> None:
        k = key(spelling)
        if k:
            self._lookup.setdefault(k, name)
            self._lookup.setdefault(k.replace(" ", ""), name)

    def canonical(self, genre: str) -> Optional[str]:
        k = key(genre)
        return self._lookup.get(k) or self._lookup.get(k.replace(" ", "")) if k else None

    def roots(self, name: str) -> frozenset:
        """The top-level families this genre belongs to (a genre without a parent is its own family)."""
        if name not in self._roots:
            out: Set[str] = set()
            todo, seen = [name], set()
            while todo:
                n = todo.pop()
                if n in seen:
                    continue
                seen.add(n)
                parents = self.nodes.get(n) or []
                if parents:
                    todo.extend(parents)
                else:
                    out.add(n)
            self._roots[name] = frozenset(out)
        return self._roots[name]

    def families(self, genres: Iterable[str]) -> Set[str]:
        """Root families of these genre tags. An unknown genre stands for itself ("~" + its normalized spelling)."""
        out: Set[str] = set()
        for g in genres or []:
            name = self.canonical(g)
            if name:
                out |= self.roots(name)
            elif key(g):
                out.add("~" + key(g))
        return out

    def related(self, a: Iterable[str], b: Iterable[str]) -> bool:
        return bool(self.families(a) & self.families(b))

    def family_of(self, genre: str) -> Set[str]:
        return self.families([genre])


_lock = threading.Lock()
_cached: Optional[Taxonomy] = None
_stamp = None


def get() -> Taxonomy:
    """The taxonomy (shipped data with the user's file merged over it); rebuilt when the user's file changes."""
    global _cached, _stamp
    try:
        stamp = USER_FILE.stat().st_mtime_ns
    except OSError:
        stamp = None
    with _lock:
        if _cached is None or stamp != _stamp:
            merged = _read(SHIPPED)
            merged.update(_read(USER_FILE))
            _cached, _stamp = Taxonomy(merged), stamp
            if not merged:
                logger.warning("The genre taxonomy is empty; genres are compared by spelling only.")
        return _cached
