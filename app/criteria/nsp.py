"""
Criteria <-> Navidrome smart-playlist rules (Smart Playlists plan, section 6).

`to_rules` produces the object sent to Navidrome as a playlist's `rules`. `from_rules` reads any rules object,
including ones written by hand or by other clients, into a Criteria. Anything it cannot express is carried as an
opaque `preserved` fragment and re-emitted untouched, so editing a playlist never silently drops rules.

Facts verified against Navidrome 0.64.2 (docs/SMART_PLAYLISTS.md section 11):
  * `sort`, `limit`, `limitPercent` and `refreshDelay` live inside the rules object.
  * The global `order` field reverses every sort key, including the tie-break. It is never emitted; it is
    folded into per-key directions when reading.
  * `filepath` uses forward slashes. `is` on a tag (genre) is case-sensitive, `contains` is not.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from . import fields as F
from .model import Condition, Criteria, EmptyCriteria, Limit, Preserved, SortKey

# Keys that belong to the playlist record, not to the rules (they appear in .nsp files).
_RECORD_KEYS = {"name", "comment", "public"}
_HANDLED_KEYS = {"all", "any", "sort", "order", "limit", "limitpercent", "refreshdelay"}

_SEARCH_FIELDS = ("title", "albumartist", "album")
_MISSING_GUARD = {"is": {"missing": False}}


# ---------------------------------------------------------------------------
# Criteria -> rules
# ---------------------------------------------------------------------------

def _leaf(op: str, field: str, value: Any) -> dict:
    return {op: {field: value}}


def _condition_rules(c: Condition) -> List[dict]:
    """The rule items one condition contributes to the top-level `all` group."""
    f, v = c.field, c.values
    if c.op in ("is", "contains"):
        pos, neg = ("is", "isNot") if c.op == "is" else ("contains", "notContains")
        if c.negate:
            return [_leaf(neg, f, x) for x in v]                       # none of the values: one rule each
        items = [_leaf(pos, f, x) for x in v]
        return items if len(items) == 1 else [{"any": items}]          # any of the values
    if c.op == "in_playlist":
        pos, neg = "inPlaylist", "notInPlaylist"
        if c.negate:
            return [{neg: {"id": x}} for x in v]
        items = [{pos: {"id": x}} for x in v]
        return items if len(items) == 1 else [{"any": items}]
    if c.op in ("starts_with", "ends_with", "gt", "lt", "before", "after"):
        name = {"starts_with": "startsWith", "ends_with": "endsWith"}.get(c.op, c.op)
        return [_leaf(name, f, v[0])]
    if c.op == "between":
        if c.negate:
            lo, hi = ("before", "after") if (F.get_field(f) and F.get_field(f).type == "date") else ("lt", "gt")
            return [{"any": [_leaf(lo, f, v[0]), _leaf(hi, f, v[1])]}]
        return [_leaf("inTheRange", f, [v[0], v[1]])]
    if c.op == "in_last":
        return [_leaf("notInTheLast" if c.negate else "inTheLast", f, v[0])]
    if c.op == "missing":
        return [_leaf("isMissing", f, not c.negate)]
    raise ValueError(f"cannot translate operator {c.op!r}")


def _navidrome_sortable(field: str) -> bool:
    """False for sort fields only this app can order by (Popularity): Navidrome would refuse the rules."""
    fd = F.get_field(field)
    return field == "random" or fd is None or fd.sortable


def sort_string(c: Criteria) -> str:
    keys = [(k.field, k.dir) for k in c.sort if _navidrome_sortable(k.field)]
    parts = [("-" if d == "desc" else "") + f for f, d in keys]
    random_first = bool(keys) and keys[0][0] == "random"
    if c.tiebreak and not random_first:
        present = {f for f, _ in keys}
        parts += [f for f in F.TIEBREAK if f not in present]
    return ",".join(parts)


def _app_only(cond: Condition) -> bool:
    fd = F.get_field(cond.field)
    return bool(fd and fd.app_only)


def to_rules(c: Criteria) -> dict:
    """Navidrome rules for a criteria. Conditions on app-only fields (Country, Area) are not translated: Navidrome has
    no such field, so they are left out. A playlist whose only rules were app-only is refused rather than saved as
    "every track"."""
    c.require_nonempty()
    conditions = [x for x in c.conditions if not _app_only(x)]
    if not (c.search.strip() or conditions or c.preserved):
        raise EmptyCriteria("Country and Area filters only work inside this app, so Navidrome cannot keep them. "
                            "Add another rule to save a smart playlist")
    items: List[dict] = []
    if c.search.strip():
        items.append({"any": [_leaf("contains", f, c.search.strip()) for f in _SEARCH_FIELDS]})
    for cond in conditions:
        items.extend(_condition_rules(cond))
    for p in c.preserved:
        items.append(p.rule)
    if c.exclude_missing and not any(x.field == "missing" for x in c.conditions):
        items.append(_MISSING_GUARD)

    rules: Dict[str, Any] = {"all": items}
    s = sort_string(c)
    if s:
        rules["sort"] = s
    if c.limit.mode == "count":
        rules["limit"] = c.limit.value
    elif c.limit.mode == "percent":
        rules["limitPercent"] = c.limit.value
    if c.refresh_delay:
        rules["refreshDelay"] = c.refresh_delay
    for k, v in c.extras.items():
        rules.setdefault(k, v)
    return rules


# ---------------------------------------------------------------------------
# rules -> Criteria
# ---------------------------------------------------------------------------

_FROM_OP: Dict[str, Tuple[str, bool]] = {      # lowercase rules operator -> (operator id, negate)
    "is": ("is", False), "isnot": ("is", True),
    "contains": ("contains", False), "notcontains": ("contains", True),
    "startswith": ("starts_with", False), "endswith": ("ends_with", False),
    "gt": ("gt", False), "lt": ("lt", False),
    "intherange": ("between", False),
    "before": ("before", False), "after": ("after", False),
    "inthelast": ("in_last", False), "notinthelast": ("in_last", True),
}

_MERGEABLE = ("is", "contains", "in_playlist")


def _single(d: Any) -> Optional[Tuple[str, Any]]:
    """(key, value) of a one-key dict, else None."""
    if isinstance(d, dict) and len(d) == 1:
        k = next(iter(d))
        return k, d[k]
    return None


def _simple_condition(item: Any) -> Optional[Condition]:
    """A single operator item such as {"is": {"genre": "Rock"}} as a Condition, or None when it does not fit."""
    top = _single(item)
    if not top:
        return None
    op_name, body = top
    key = op_name.lower()
    try:
        if key in ("ismissing", "ispresent"):
            leaf = _single(body)
            if not leaf or not isinstance(leaf[1], bool):
                return None
            negate = (not leaf[1]) if key == "ismissing" else leaf[1]
            return Condition(field=leaf[0], op="missing", values=[], negate=negate)
        if key in ("inplaylist", "notinplaylist"):
            leaf = _single(body)
            if not leaf or leaf[0].lower() != "id" or not isinstance(leaf[1], str):
                return None
            return Condition(field="playlist", op="in_playlist", values=[leaf[1]], negate=(key == "notinplaylist"))
        mapped = _FROM_OP.get(key)
        if not mapped:
            return None
        leaf = _single(body)
        if not leaf:
            return None
        field, value = leaf
        op, negate = mapped
        if op == "between":
            if not isinstance(value, list) or len(value) != 2:
                return None
            return Condition(field=field, op=op, values=list(value), negate=False)
        if isinstance(value, (list, dict)):
            return None
        return Condition(field=field, op=op, values=[value], negate=negate)
    except ValueError:
        return None


def _group_condition(item: Any) -> Optional[Tuple[str, Any]]:
    """Recognize the nested `any` groups to_rules produces. Returns ("search", text) or ("cond", Condition)."""
    top = _single(item)
    if not top or top[0].lower() != "any" or not isinstance(top[1], list) or len(top[1]) < 2:
        return None
    children = top[1]

    # search: contains on title, album artist and album, all with the same text
    leaves = []
    for ch in children:
        t = _single(ch)
        if not t or t[0].lower() != "contains":
            leaves = None
            break
        leaf = _single(t[1])
        if not leaf or not isinstance(leaf[1], str):
            leaves = None
            break
        leaves.append((leaf[0].lower(), leaf[1]))
    if leaves and len(leaves) == 3 and {f for f, _ in leaves} == set(_SEARCH_FIELDS) and len({v for _, v in leaves}) == 1:
        return "search", leaves[0][1]

    # several values of one field: the same positive operator on the same field
    conds = [_simple_condition(ch) for ch in children]
    if all(c is not None and not c.negate and c.op in _MERGEABLE and len(c.values) == 1 for c in conds):
        first = conds[0]
        if all(c.field == first.field and c.op == first.op for c in conds):
            try:
                return "cond", Condition(field=first.field, op=first.op, values=[c.values[0] for c in conds])
            except ValueError:
                return None

    # not between: below the low value or above the high one (lt / gt for numbers, before / after for dates)
    if len(children) == 2:
        a, b = _simple_condition(children[0]), _simple_condition(children[1])
        if a and b and not a.negate and not b.negate and a.field == b.field:
            lt, gt = None, None
            for lo_op, hi_op in (("lt", "gt"), ("before", "after")):
                if (a.op, b.op) == (lo_op, hi_op):
                    lt, gt = a, b
                elif (b.op, a.op) == (lo_op, hi_op):
                    lt, gt = b, a
            if lt and gt:
                try:
                    return "cond", Condition(field=a.field, op="between", values=[lt.values[0], gt.values[0]], negate=True)
                except ValueError:
                    return None
    return None


def _parse_sort(sort: Any, order: Any) -> Optional[List[SortKey]]:
    """Sort keys from the rules `sort` string (spaces and mixed case tolerated), with the global `order` folded in.
    None when a key is not a well-formed name."""
    keys: List[SortKey] = []
    for part in str(sort).split(","):
        p = part.strip()
        if not p:
            continue
        desc = p.startswith("-")
        name = p.lstrip("+-").strip().lower()
        try:
            keys.append(SortKey(field=name, dir="desc" if desc else "asc"))
        except ValueError:
            return None
    if isinstance(order, str) and order.strip().lower() == "desc":
        keys = [SortKey(field=k.field, dir="asc" if k.dir == "desc" else "desc") for k in keys]
    return keys


def _split_tiebreak(keys: List[SortKey]) -> Tuple[List[SortKey], bool]:
    """If the sort ends with the album-order tie-break (minus any field already used earlier), strip it."""
    for k in range(0, len(keys) + 1):
        prefix, rest = keys[:k], keys[k:]
        if not rest:
            continue
        used = {x.field for x in prefix}
        expected = [f for f in F.TIEBREAK if f not in used]
        if [x.field for x in rest] == expected and all(x.dir == "asc" for x in rest):
            if prefix and prefix[0].field == "random":
                continue
            return prefix, True
    return keys, False


def is_top_level_any(rules: Any) -> bool:
    """True for rules whose top level is an `any` group with no `all` list: the builder's top level is always AND, so
    such a playlist can be shown but not edited rule by rule (editing would change what it means)."""
    if not isinstance(rules, dict):
        return False
    lower = {k.lower() for k in rules}
    return "any" in lower and "all" not in lower


def from_rules(rules: Any) -> Criteria:
    if not isinstance(rules, dict):
        raise ValueError("rules must be an object")
    lower = {k.lower(): k for k in rules}   # key lookup tolerant of case, original spelling kept for extras

    search = ""
    conditions: List[Condition] = []
    preserved: List[Preserved] = []
    exclude_missing = False

    if "all" in lower and isinstance(rules[lower["all"]], list):
        last_cond: Optional[Condition] = None
        for item in rules[lower["all"]]:
            if item == _MISSING_GUARD and not exclude_missing:
                exclude_missing = True
                last_cond = None
                continue
            grouped = _group_condition(item)
            if grouped and grouped[0] == "search" and not search:
                search = grouped[1]
                last_cond = None
                continue
            cond = grouped[1] if grouped and grouped[0] == "cond" else _simple_condition(item)
            if cond is None:
                preserved.append(Preserved(rule=item if isinstance(item, dict) else {}))
                last_cond = None
                continue
            # consecutive negated conditions on one field are one "none of these" condition
            if (last_cond is not None and cond.negate and last_cond.negate and cond.field == last_cond.field
                    and cond.op == last_cond.op and cond.op in _MERGEABLE and len(cond.values) == 1):
                last_cond.values.extend(cond.values)
                continue
            conditions.append(cond)
            last_cond = cond
    if "any" in lower and isinstance(rules[lower["any"]], list):
        # a top-level `any`: keep the whole group as one opaque rule (it is ANDed with nothing else)
        preserved.append(Preserved(rule={"any": rules[lower["any"]]}))

    extras: Dict[str, Any] = {k: v for k, v in rules.items() if k.lower() not in _HANDLED_KEYS | _RECORD_KEYS}

    sort_keys: List[SortKey] = []
    tiebreak = False
    if "sort" in lower:
        parsed = _parse_sort(rules[lower["sort"]], rules.get(lower.get("order", ""), None))
        if parsed is None:
            extras[lower["sort"]] = rules[lower["sort"]]
            if "order" in lower:
                extras[lower["order"]] = rules[lower["order"]]
        else:
            sort_keys, tiebreak = _split_tiebreak(parsed)
    elif "order" in lower:
        extras[lower["order"]] = rules[lower["order"]]

    limit = Limit()
    if "limit" in lower:
        v = rules[lower["limit"]]
        if isinstance(v, int) and not isinstance(v, bool) and v >= 1:
            limit = Limit(mode="count", value=v)
        else:
            extras[lower["limit"]] = v
    if "limitpercent" in lower:
        v = rules[lower["limitpercent"]]
        if limit.mode == "none" and isinstance(v, int) and not isinstance(v, bool) and 1 <= v <= 100:
            limit = Limit(mode="percent", value=v)
        else:
            extras[lower["limitpercent"]] = v

    refresh: Optional[str] = None
    if "refreshdelay" in lower:
        v = rules[lower["refreshdelay"]]
        if isinstance(v, str) and F.REFRESH_RE.match(v.strip().lower()):
            refresh = v.strip().lower()
        elif v not in (None, ""):
            extras[lower["refreshdelay"]] = v

    return Criteria(search=search, conditions=conditions, sort=sort_keys, tiebreak=tiebreak,
                    exclude_missing=exclude_missing, limit=limit, refresh_delay=refresh,
                    preserved=preserved, extras=extras)
