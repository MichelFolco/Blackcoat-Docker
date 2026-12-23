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
    live: str = ""                 # a live count Customize shows under the control: "artists_min_tracks"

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
                "choices": [{"value": v, "label": l} for v, l in self.choices], "min": self.min, "max": self.max, "live": self.live}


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
    category: str                  # "Algorithm" (computed by AudioMuse or Blackcoat DJ) | "Collection" (library metadata and listening history)
    template: str                  # "albums" | "artists" | "tracks" | "mixes" | "stations" | "links"
    rotation: str                  # "D" saved pick, rerolled by the user | "S" self-rotating (shrinks as it is played) | "E" follows what is playing | "F" fixed | "C" changes when something outside regenerates it
    build: Callable[["Ctx"], ShelfResult]
    params: Tuple[Param, ...] = ()
    heavy: bool = False            # calls AudioMuse: loaded after the page, one at a time, then saved
    requires: str = ""             # "audiomuse"
    empty_text: str = "Nothing to show right now."
    refresh: str = ""              # a long-running action the refresh button starts instead of picking again ("clustering")
    algorithm: str = ""            # what the header eyebrow names instead of the category: "AudioMuse AI" | "Blackcoat DJ" (empty: the category)
    editor: str = ""               # a shelf that keeps its own list in its layout row (`data`) and has a special editor in Customize: "sets"
    data_normalize: Optional[Callable] = None     # raw saved data -> clean data (None means "never edited": the type's defaults)
    editor_options: Optional[Callable] = None     # what the editor offers; sent to Customize with the catalog

    def defaults(self) -> dict:
        return {p.key: p.default for p in self.params}

    def normalize_data(self, raw):
        return self.data_normalize(raw) if self.data_normalize else None

    def normalize(self, raw) -> dict:
        raw = raw if isinstance(raw, dict) else {}
        return {p.key: p.coerce(raw.get(p.key)) for p in self.params}

    def describe(self) -> dict:
        return {"id": self.id, "name": self.name, "description": self.description, "category": self.category,
                "template": self.template, "rotation": self.rotation, "heavy": self.heavy, "requires": self.requires, "refresh": self.refresh, "algorithm": self.algorithm,
                "editor": self.editor, "editor_options": self.editor_options() if self.editor_options else None,
                "params": [p.describe() for p in self.params]}


@dataclass
class Ctx:
    config: dict
    lib: "object"                  # library.Library
    params: dict
    settings: dict
    seed: str                      # instance + refresh count: the same until the user refreshes
    hour: int
    session: str = ""              # the asking device's queue session (X-Client-Id), for shelves that follow what is playing
    data: object = None            # the shelf's own list from its layout row (shelves with an editor)

    def rank(self, items, key=lambda i: i["key"]):
        """Seeded shuffle that is stable when items disappear: an item's place depends only on the seed and its key,
        so a shelf that shrinks as the user plays from it keeps the order of what is left."""
        return sorted(items, key=lambda i: hashlib.sha1(f"{self.seed}|{key(i)}".encode()).hexdigest())

    def favorites(self):
        """The FavDef this shelf uses: its own override, else the global favorite definition (page settings)."""
        from .library import fav_from_settings, fav_override
        return fav_override(self.params.get("favorites", "page")) or fav_from_settings(self.settings)
