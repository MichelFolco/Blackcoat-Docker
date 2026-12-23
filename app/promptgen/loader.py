import json
from pathlib import Path
from typing import Dict, List, Optional

from .models import PromptTemplate, Placeholder


class PromptStore:
    """
    Loads prompts and placeholder definitions from JSON files,
    and provides search / add / update / delete operations.
    """

    def __init__(self, prompts_path: str, placeholders_path: str):
        self.prompts_path = Path(prompts_path)
        self.placeholders_path = Path(placeholders_path)
        self.prompts: List[PromptTemplate] = []
        self.placeholders: Dict[str, Placeholder] = {}
        self.reload()

    # ---------- IO ----------
    def reload(self) -> None:
        with open(self.prompts_path, encoding="utf-8") as f:
            raw = json.load(f)
        self.prompts = [PromptTemplate(**p) for p in raw]

        with open(self.placeholders_path, encoding="utf-8") as f:
            raw_ph = json.load(f)
        self.placeholders = {
            name: Placeholder(name=name, **data)
            for name, data in raw_ph.items()
        }

    def save_prompts(self) -> None:
        data = [p.__dict__ for p in self.prompts]
        with open(self.prompts_path, "w") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)

    def save_placeholders(self) -> None:
        data = {
            name: {k: v for k, v in ph.__dict__.items()
                   if k != "name" and v is not None}
            for name, ph in self.placeholders.items()
        }
        with open(self.placeholders_path, "w") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)

    # ---------- SEARCH ----------
    def search(
        self,
        category: Optional[str] = None,
        query: Optional[str] = None,
        enabled_only: bool = True,
    ) -> List[PromptTemplate]:
        """Search prompts by category and/or free-text over id/name/prompt."""
        results = self.prompts
        if enabled_only:
            results = [p for p in results if p.enabled]
        if category:
            results = [p for p in results if p.category == category]
        if query:
            q = query.lower()
            results = [
                p for p in results
                if q in p.id.lower()
                or q in p.name.lower()
                or q in p.prompt.lower()
                or q in (p.description or "").lower()
            ]
        return results

    def list_categories(self) -> List[str]:
        return sorted({p.category for p in self.prompts})

    def get_prompt(self, prompt_id: str) -> Optional[PromptTemplate]:
        for p in self.prompts:
            if p.id == prompt_id:
                return p
        return None

    # ---------- MODIFY ----------
    def add_prompt(self, template: PromptTemplate) -> None:
        if self.get_prompt(template.id):
            raise ValueError(f"Prompt id '{template.id}' already exists.")
        self.prompts.append(template)
        self.save_prompts()

    def update_prompt(self, prompt_id: str, **updates) -> PromptTemplate:
        p = self.get_prompt(prompt_id)
        if not p:
            raise KeyError(f"Prompt id '{prompt_id}' not found.")
        for k, v in updates.items():
            if hasattr(p, k):
                setattr(p, k, v)
        self.save_prompts()
        return p

    def delete_prompt(self, prompt_id: str) -> None:
        self.prompts = [p for p in self.prompts if p.id != prompt_id]
        self.save_prompts()

    def add_placeholder(self, placeholder: Placeholder) -> None:
        self.placeholders[placeholder.name] = placeholder
        self.save_placeholders()

    def update_placeholder(self, name: str, **updates) -> Placeholder:
        if name not in self.placeholders:
            raise KeyError(f"Placeholder '{name}' not found.")
        ph = self.placeholders[name]
        for k, v in updates.items():
            if hasattr(ph, k):
                setattr(ph, k, v)
        self.save_placeholders()
        return ph