"""Shelf type declaration. Everything the store, the settings menu and the engine need is declared here, so a new
shelf never needs new UI: parameters generate their own controls."""
from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from typing import Callable, List, Optional, Tuple


class ShelfUnavailable(Exception):
    """The shelf cannot work right now (service off, data missing). The message is shown to the user."""


@dataclass(frozen=True)
class Param:
    key: str
    label: str
    kind: str                      # "int" | "bool" | "choice"
    default: object
    choices: Tuple[Tuple[object, str], ...] = ()   # choice: ((value, label), ...)
    min: int = 0
    max: int = 0

    def coerce(self, value):
        """The value as this parameter accepts it, or the default when it is not acceptable."""
        if value is None:
            return self.default
        if self.kind == "bool":
            return value if isinstance(value, bool) else self.default
        if self.kind == "int":
            try:
                n = int(value)
            except (TypeError, ValueError):
                return self.default
            return max(self.min, min(self.max, n))
        if self.kind == "choice":
            for v, _label in self.choices:
                if str(v) == str(value):
                    return v
            return self.default
        return self.default

    def describe(self) -> dict:
        return {"key": self.key, "label": self.label, "kind": self.kind, "default": self.default,
                "choices": [{"value": v, "label": l} for v, l in self.choices], "min": self.min, "max": self.max}


@dataclass
class ShelfResult:
    items: List[dict]
    title: str = ""        # replaces the shelf's name when the content names its anchor ("Sounds like X")
    note: str = ""         # shown when the shelf is empty ("Star some tracks first")


@dataclass(frozen=True)
class ShelfType:
    id: str
    name: str
    description: str
    category: str                  # "Start" | "Mood" | "Rediscovery" | "Sonic" | "Bridge"
    template: str                  # "albums" | "artists" | "tracks" | "mixes" | "stations" | "links"
    rotation: str                  # "D" daily pick | "S" self-rotating (shrinks as it is played) | "E" follows what is playing | "F" fixed | "C" changes when something outside regenerates it
    build: Callable[["Ctx"], ShelfResult]
    params: Tuple[Param, ...] = ()
    heavy: bool = False            # calls AudioMuse: loaded after the page, one at a time, cached for the day
    requires: str = ""             # "audiomuse"
    by_part: bool = False          # its daily pick also changes with the part of the day
    empty_text: str = "Nothing to show right now."
    refresh: str = ""              # a long-running action the refresh button starts instead of picking again ("clustering")

    def defaults(self) -> dict:
        return {p.key: p.default for p in self.params}

    def normalize(self, raw) -> dict:
        raw = raw if isinstance(raw, dict) else {}
        return {p.key: p.coerce(raw.get(p.key)) for p in self.params}

    def describe(self) -> dict:
        return {"id": self.id, "name": self.name, "description": self.description, "category": self.category,
                "template": self.template, "rotation": self.rotation, "heavy": self.heavy, "requires": self.requires, "refresh": self.refresh,
                "params": [p.describe() for p in self.params]}


@dataclass
class Ctx:
    config: dict
    lib: "object"                  # library.Library
    params: dict
    settings: dict
    seed: str                      # day + instance + refresh count: the same all day, new on refresh
    hour: int
    session: str = ""              # the asking device's queue session (X-Client-Id), for shelves that follow what is playing

    def rank(self, items, key=lambda i: i["key"]):
        """Seeded shuffle that is stable when items disappear: an item's place depends only on the seed and its key,
        so a shelf that shrinks as the user plays from it keeps the order of what is left."""
        return sorted(items, key=lambda i: hashlib.sha1(f"{self.seed}|{key(i)}".encode()).hexdigest())

    def favorites(self) -> str:
        value = self.params.get("favorites", "page")
        return self.settings.get("favorites", "starred_rated_top") if value == "page" else value
