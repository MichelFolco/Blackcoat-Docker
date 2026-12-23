import random
import re
from typing import Any, Dict, List, Optional, Union

from .loader import PromptStore
from .models import PromptTemplate, Placeholder, PLACEHOLDER_RE


class PromptGenerator:
    """
    Generates natural-language AudioMuse Instant Playlist prompts.

    - Placeholders are resolved from placeholders.json unless overridden.
    - category="random" (default) picks any enabled prompt.
    - count > 1 returns a list of strings; count == 1 returns a single string.
    """

    def __init__(self, store: PromptStore, seed: Optional[int] = None):
        self.store = store
        self._rng = random.Random(seed)

    # ---------- VALUE SAMPLING ----------
    def _sample_placeholder(self, ph: Placeholder) -> Any:
        if ph.type == "choice":
            if ph.weights:
                return self._rng.choices(ph.values, weights=ph.weights, k=1)[0]
            return self._rng.choice(ph.values)
        if ph.type == "range":
            return self._rng.randint(int(ph.min), int(ph.max))
        if ph.type == "float_range":
            step = ph.step or 0.1
            steps = int(round((ph.max - ph.min) / step))
            return round(ph.min + self._rng.randint(0, steps) * step, 4)
        if ph.type == "free":
            raise ValueError(
                f"Placeholder '{ph.name}' is free-form and requires an override."
            )
        raise ValueError(f"Unknown placeholder type: {ph.type}")

    def _resolve_values(
        self, template: PromptTemplate, overrides: Dict[str, Any]
    ) -> Dict[str, Any]:
        values: Dict[str, Any] = {}
        for ph_name in template.placeholders():
            if ph_name in overrides:
                values[ph_name] = overrides[ph_name]
                continue
            if ph_name not in self.store.placeholders:
                raise KeyError(
                    f"Placeholder '{ph_name}' in prompt '{template.id}' "
                    f"has no definition in placeholders.json."
                )
            values[ph_name] = self._sample_placeholder(
                self.store.placeholders[ph_name]
            )
        return values

    # ---------- TEMPLATE SELECTION ----------
    def _pick_template(
        self, category: Union[str, None], prompt_id: Optional[str]
    ) -> PromptTemplate:
        if prompt_id:
            t = self.store.get_prompt(prompt_id)
            if not t:
                raise KeyError(f"Prompt id '{prompt_id}' not found.")
            return t

        if category in (None, "random"):
            pool = self.store.search(enabled_only=True)
        else:
            pool = self.store.search(category=category, enabled_only=True)
            if not pool:
                raise ValueError(f"No enabled prompts for category '{category}'.")

        if not pool:
            raise ValueError("No enabled prompts available.")
        return self._rng.choice(pool)

    # ---------- PUBLIC API ----------
    def generate(
        self,
        category: Union[str, None] = "random",
        prompt_id: Optional[str] = None,
        overrides: Optional[Dict[str, Any]] = None,
        count: int = 1,
    ) -> Union[str, List[str]]:
        """
        Generate one or more prompts.

        Args:
            category: "random" (any category) or a category name from
                      store.list_categories().
            prompt_id: Force a specific prompt id (overrides category).
            overrides: Dict of placeholder -> fixed value.
            count: Number of prompts. If >1, returns a list.

        Returns:
            str if count == 1, else List[str].
        """
        overrides = overrides or {}
        prompts = [
            self._generate_one(category, prompt_id, overrides)
            for _ in range(count)
        ]
        return prompts[0] if count == 1 else prompts

    def generate_array(
        self,
        category: Union[str, None] = "random",
        count: int = 5,
        overrides: Optional[Dict[str, Any]] = None,
    ) -> List[str]:
        """Always returns a list of prompts."""
        return self.generate(
            category=category, overrides=overrides, count=count
        )  # type: ignore

    def _generate_one(
        self,
        category: Union[str, None],
        prompt_id: Optional[str],
        overrides: Dict[str, Any],
    ) -> str:
        template = self._pick_template(category, prompt_id)
        values = self._resolve_values(template, overrides)

        def _sub(match: "re.Match") -> str:
            name = match.group(1)
            return str(values[name])

        return PLACEHOLDER_RE.sub(_sub, template.prompt)