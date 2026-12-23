"""Random prompts for the Instant Playlist box (AudioMuse). 350 templates (prompts.json) with placeholders filled from placeholders.json;
{artist} is the one free-form placeholder and is filled with a random artist from the user's library.
The two JSON files live beside this module, not in data/, so they ship with the app and are never user data."""
from __future__ import annotations

import random
from pathlib import Path
from typing import List

from .generator import PromptGenerator
from .loader import PromptStore
from .models import Placeholder, PromptTemplate

__all__ = ["PromptStore", "PromptGenerator", "PromptTemplate", "Placeholder", "random_prompts"]

_HERE = Path(__file__).parent
_store: PromptStore | None = None


def random_prompts(count: int, artists: List[str]) -> List[str]:
    """`count` different prompts, each from a different template. Templates that name an artist are used only when the library has one."""
    global _store
    if _store is None:
        _store = PromptStore(str(_HERE / "prompts.json"), str(_HERE / "placeholders.json"))
    gen = PromptGenerator(_store)
    pool = [t for t in _store.search(enabled_only=True) if artists or "artist" not in t.placeholders()]
    random.shuffle(pool)
    out: List[str] = []
    for t in pool:
        if len(out) >= count:
            break
        overrides = {"artist": random.choice(artists)} if "artist" in t.placeholders() else {}
        text = gen.generate(prompt_id=t.id, overrides=overrides)
        if text not in out:
            out.append(text)
    return out
