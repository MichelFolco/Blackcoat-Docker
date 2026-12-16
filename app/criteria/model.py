"""
The criteria model: the app's one filter representation (Smart Playlists plan, sections 5 and 6).

A Criteria is what the Library filter, the save dialog and the playlist editor all speak. It is validated here,
translated to and from Navidrome's rules JSON in nsp.py, and evaluated locally against the track cache in
evaluate.py. Nothing outside nsp.py and navidrome_native.py ever sees Navidrome's rules format.

Semantics (identical everywhere):
  * Top level is AND: `search` and every condition must hold.
  * A condition with several values means ANY of the values; negated it means NONE of them.
  * `search` is a folded substring over title, album artist and album (OR across the three).
"""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from . import fields as F

_SORT_NAME_RE = re.compile(r"^[a-z0-9_]+$")


class EmptyCriteria(ValueError):
    """Raised when a playlist would have no rules at all."""


# ---------------------------------------------------------------------------
# Value coercion
# ---------------------------------------------------------------------------

def _text(v: Any) -> str:
    if isinstance(v, bool) or v is None or not isinstance(v, (str, int, float)):
        raise ValueError("expected text")
    s = str(v).strip()
    if not s:
        raise ValueError("empty value")
    return s


def _number(v: Any, integer: bool) -> Any:
    if isinstance(v, bool):
        raise ValueError("expected a number")
    if isinstance(v, str):
        try:
            v = float(v.strip())
        except ValueError:
            raise ValueError("expected a number")
    if not isinstance(v, (int, float)):
        raise ValueError("expected a number")
    if integer:
        if isinstance(v, float) and not v.is_integer():
            raise ValueError("expected a whole number")
        return int(v)
    return int(v) if isinstance(v, float) and v.is_integer() else v


def _date(v: Any) -> str:
    if not isinstance(v, str) or not F.DATE_RE.match(v.strip()):
        raise ValueError("expected a date as YYYY-MM-DD")
    s = v.strip()
    try:
        datetime.strptime(s, "%Y-%m-%d")
    except ValueError:
        raise ValueError("not a real calendar date")
    return s


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------

class Condition(BaseModel):
    field: str
    op: str
    values: List[Any] = Field(default_factory=list)
    negate: bool = False

    @model_validator(mode="after")
    def _validate(self) -> "Condition":
        fd = F.get_field(self.field)
        if fd is None:
            raise ValueError(f"unknown field {self.field!r}")
        op = F.OPS.get(self.op)
        if op is None:
            raise ValueError(f"unknown operator {self.op!r}")
        if self.op not in F.ops_for(fd):
            raise ValueError(f"operator {self.op!r} does not apply to field {fd.key!r}")
        if self.negate and not op.negatable:
            raise ValueError(f"operator {self.op!r} cannot be negated; use the opposite operator")

        vals = list(self.values)
        if op.arity == "0":
            if vals:
                raise ValueError(f"operator {self.op!r} takes no value")
        elif op.arity == "1" and len(vals) != 1:
            raise ValueError(f"operator {self.op!r} takes exactly one value")
        elif op.arity == "2" and len(vals) != 2:
            raise ValueError(f"operator {self.op!r} takes exactly two values")
        elif op.arity == "many" and len(vals) < 1:
            raise ValueError(f"operator {self.op!r} needs at least one value")

        t = fd.type
        if self.op == "missing":
            pass
        elif self.op == "in_last":
            n = _number(vals[0], True)
            if n < 1:
                raise ValueError("in_last needs a positive number of days")
            vals = [n]
        elif self.op == "in_playlist":
            vals = [_text(v) for v in vals]
        elif t == "bool":
            if len(vals) != 1 or not isinstance(vals[0], bool):
                raise ValueError("a yes/no field takes exactly one true or false")
        elif t in ("text", "tags"):
            vals = [_text(v) for v in vals]
            if fd.key == "filepath":
                # Navidrome compares MusicFolder-relative paths with forward slashes (probe, docs section 11).
                vals = [v.replace("\\", "/").lstrip("/") for v in vals]
        elif t in ("number", "decimal"):
            vals = [_number(v, fd.integer) for v in vals]
            if self.op == "between" and vals[0] > vals[1]:
                raise ValueError("between needs the lower value first")
        elif t == "date":
            vals = [_date(v) for v in vals]
            if self.op == "between" and vals[0] > vals[1]:
                raise ValueError("between needs the earlier date first")
        self.field = fd.key
        self.values = vals
        return self


class SortKey(BaseModel):
    field: str
    dir: Literal["asc", "desc"] = "asc"

    @field_validator("field")
    @classmethod
    def _name(cls, v: str) -> str:
        v = (v or "").strip().lower()
        if not _SORT_NAME_RE.match(v):
            raise ValueError("invalid sort field name")
        return v


class Limit(BaseModel):
    mode: Literal["none", "count", "percent"] = "none"
    value: int = 0

    @model_validator(mode="after")
    def _validate(self) -> "Limit":
        if self.mode == "none":
            self.value = 0
        elif self.mode == "count" and self.value < 1:
            raise ValueError("a count limit needs a value of at least 1")
        elif self.mode == "percent" and not (1 <= self.value <= 100):
            raise ValueError("a percent limit must be between 1 and 100")
        return self


class Preserved(BaseModel):
    """A rule the builder cannot represent, carried untouched (re-emitted verbatim inside the top-level `all`)."""
    rule: Dict[str, Any]


class Criteria(BaseModel):
    search: str = ""
    conditions: List[Condition] = Field(default_factory=list)
    sort: List[SortKey] = Field(default_factory=list)
    tiebreak: bool = True            # append the album-order tie-break to the sort
    exclude_missing: bool = True     # add "file is not missing" so limits and counts match what clients can play
    limit: Limit = Field(default_factory=Limit)
    refresh_delay: Optional[str] = None
    preserved: List[Preserved] = Field(default_factory=list)
    extras: Dict[str, Any] = Field(default_factory=dict)

    @field_validator("search")
    @classmethod
    def _search(cls, v: str) -> str:
        # Not trimmed: the Library filters live while typing, and "led " (with the space) narrows differently from
        # "led" (a lone space matches every title that has one). is_empty() and nsp.to_rules treat blank text as no
        # search when a playlist is saved.
        return v or ""

    @field_validator("refresh_delay")
    @classmethod
    def _refresh(cls, v: Optional[str]) -> Optional[str]:
        v = (v or "").strip().lower()
        if not v:
            return None
        if not F.REFRESH_RE.match(v):
            raise ValueError("refresh delay must look like 1h, 12h, 1d, 1w or 1d12h")
        return v

    def is_empty(self) -> bool:
        return not (self.search.strip() or self.conditions or self.preserved)

    def require_nonempty(self) -> None:
        if self.is_empty():
            raise EmptyCriteria("A smart playlist needs at least one rule or a search text")

    # -- wire ---------------------------------------------------------------------------------------------------
    def to_wire(self) -> dict:
        return self.model_dump()

    @classmethod
    def from_wire(cls, data: dict) -> "Criteria":
        return cls.model_validate(data)

    # -- construction from today's Library state -------------------------------------------------------------------
    @classmethod
    def from_legacy(cls, search: str = "", artists: Optional[List[str]] = None, albums: Optional[List[str]] = None,
                    genres: Optional[List[str]] = None) -> "Criteria":
        """The Library's current filter: free text plus artist/album/genre pills, every pill ANDed. An artist pill
        matches the ALBUM artist (that is what the Library has always meant by it)."""
        def clean(values):
            return [v for v in (values or []) if v and v.strip()]
        conds: List[Condition] = []
        for field, values in (("albumartist", artists), ("album", albums), ("genre", genres)):
            for v in clean(values):
                conds.append(Condition(field=field, op="is", values=[v]))
        return cls(search=search or "", conditions=conds)


def sort_from_library(sort_key: str, sort_dir: str = "asc") -> List[SortKey]:
    """Library sort key and direction ("asc"/"desc") to criteria sort keys. Unknown keys fall back to artist, as the
    Library's own sort always has."""
    field = F.LIBRARY_SORT_MAP.get(sort_key, F.LIBRARY_SORT_MAP["artist"])
    return [SortKey(field=field, dir="desc" if (sort_dir or "").lower() == "desc" else "asc")]
