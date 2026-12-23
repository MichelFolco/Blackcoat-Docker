from dataclasses import dataclass
from typing import Any, Dict, List, Optional
import re

PLACEHOLDER_RE = re.compile(r"{([\w ]+)}")


@dataclass
class PromptTemplate:
    id: str
    category: str
    name: str
    prompt: str
    enabled: bool = True
    description: Optional[str] = None

    def placeholders(self) -> List[str]:
        return PLACEHOLDER_RE.findall(self.prompt)


@dataclass
class Placeholder:
    name: str
    type: str                      # "choice" | "free" | "range" | "float_range"
    description: Optional[str] = None
    values: Optional[List[Any]] = None
    weights: Optional[List[float]] = None
    min: Optional[float] = None
    max: Optional[float] = None
    step: Optional[float] = None