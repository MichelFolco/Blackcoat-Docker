"""
Persistent storage for the Rule List feature.

Rules don't belong in config.json (a flat settings dict) — this is a
growing, ordered list of named records, so it gets its own JSON file. Shape
per rule:
    {
        "id": str (uuid4 hex),
        "name": str,
        "enabled": bool,
        "position": int,           # explicit order, not insertion order
        "filter": {"search": str, "artist": str, "album": str, "genre": str,
                   "pills": [{"type": "artist|album|genre", "value": str}, ...]},
        # `pills` supersedes the single-value artist/album/genre; absent on
        # rules saved before 0.11.0, which keep their old substring matching.
        "add": [str, ...],
        "remove": [str, ...],
        "created": iso8601 str,
        "modified": iso8601 str,
    }

Whole-file read/write under a lock, same pattern as config.py — rule counts
here (hundreds to low thousands) are small enough that this is fine and
avoids adding a DB dependency.
"""
from __future__ import annotations

import json
import os
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional

from .paths import DATA_DIR

RULES_PATH = Path(os.environ.get("GENRE_MANAGER_RULES", DATA_DIR / "rules.json"))

_lock = threading.Lock()


class RulesStoreError(Exception):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _empty_filter() -> dict:
    return {"search": "", "artist": "", "album": "", "genre": "", "pills": []}


def _load_raw() -> List[dict]:
    if not RULES_PATH.exists():
        return []
    try:
        with open(RULES_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError):
        return []
    if not isinstance(data, list):
        return []
    return data


def _save_raw(rules: List[dict]) -> None:
    RULES_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(RULES_PATH, "w", encoding="utf-8") as f:
        json.dump(rules, f, indent=2)


def _default_name(existing: List[dict]) -> str:
    """"New Rule N", collision-safe against whatever N's are already taken,
    not just a count (deleting rule 2 shouldn't let a new rule reuse its
    name if "New Rule 2" still exists some other way, or vice versa)."""
    taken = {r["name"] for r in existing}
    n = 1
    while f"New Rule {n}" in taken:
        n += 1
    return f"New Rule {n}"


def list_rules() -> List[dict]:
    with _lock:
        rules = _load_raw()
        rules.sort(key=lambda r: r.get("position", 0))
        return rules


def get_rule(rule_id: str) -> Optional[dict]:
    with _lock:
        for r in _load_raw():
            if r["id"] == rule_id:
                return r
        return None


def create_rule(
    name: Optional[str] = None,
    enabled: bool = True,
    filter: Optional[dict] = None,
    add: Optional[List[str]] = None,
    remove: Optional[List[str]] = None,
) -> dict:
    with _lock:
        rules = _load_raw()
        max_pos = max((r.get("position", 0) for r in rules), default=-1)
        rule = {
            "id": uuid.uuid4().hex,
            "name": name or _default_name(rules),
            "enabled": enabled,
            "position": max_pos + 1,
            "filter": {**_empty_filter(), **(filter or {})},
            "add": list(add or []),
            "remove": list(remove or []),
            "created": _now(),
            "modified": _now(),
        }
        rules.append(rule)
        _save_raw(rules)
        return rule


def update_rule(rule_id: str, patch: dict) -> dict:
    with _lock:
        rules = _load_raw()
        for r in rules:
            if r["id"] == rule_id:
                if "name" in patch and patch["name"]:
                    r["name"] = patch["name"]
                if "enabled" in patch:
                    r["enabled"] = bool(patch["enabled"])
                if "filter" in patch and patch["filter"] is not None:
                    r["filter"] = {**_empty_filter(), **patch["filter"]}
                if "add" in patch and patch["add"] is not None:
                    r["add"] = list(patch["add"])
                if "remove" in patch and patch["remove"] is not None:
                    r["remove"] = list(patch["remove"])
                r["modified"] = _now()
                _save_raw(rules)
                return r
        raise RulesStoreError(f"Rule not found: {rule_id}")


def delete_rule(rule_id: str) -> None:
    with _lock:
        rules = _load_raw()
        remaining = [r for r in rules if r["id"] != rule_id]
        if len(remaining) == len(rules):
            raise RulesStoreError(f"Rule not found: {rule_id}")
        _save_raw(remaining)


def duplicate_rule(rule_id: str) -> dict:
    with _lock:
        rules = _load_raw()
        src = next((r for r in rules if r["id"] == rule_id), None)
        if src is None:
            raise RulesStoreError(f"Rule not found: {rule_id}")
        max_pos = max((r.get("position", 0) for r in rules), default=-1)
        copy = {
            "id": uuid.uuid4().hex,
            "name": _copy_name(src["name"], rules),
            "enabled": src["enabled"],
            "position": max_pos + 1,
            "filter": dict(src["filter"]),
            "add": list(src["add"]),
            "remove": list(src["remove"]),
            "created": _now(),
            "modified": _now(),
        }
        rules.append(copy)
        _save_raw(rules)
        return copy


def _copy_name(base: str, existing: List[dict]) -> str:
    taken = {r["name"] for r in existing}
    candidate = f"{base} (copy)"
    n = 2
    while candidate in taken:
        candidate = f"{base} (copy {n})"
        n += 1
    return candidate


def reorder_rules(ordered_ids: List[str]) -> List[dict]:
    """Re-assign `position` to match the given id order. Ids not present in
    the given list keep their relative order, appended after the given
    ones — defensive against a stale client sending a partial list rather
    than dropping rules it doesn't mention."""
    with _lock:
        rules = _load_raw()
        by_id = {r["id"]: r for r in rules}
        ordered = [by_id[i] for i in ordered_ids if i in by_id]
        remainder = [r for r in rules if r["id"] not in set(ordered_ids)]
        remainder.sort(key=lambda r: r.get("position", 0))
        final = ordered + remainder
        for i, r in enumerate(final):
            r["position"] = i
            r["modified"] = _now()
        _save_raw(final)
        final.sort(key=lambda r: r.get("position", 0))
        return final
