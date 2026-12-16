"""How a name is shown, as opposed to how it is stored. The JavaScript twin is GM.albumName (static/js/shared/core.js); both are
checked against the same cases (tools/fixtures/album_names.json)."""
from __future__ import annotations

import re

_GROUP = re.compile(r"\s*[(\[{]([^)\]}]*)[)\]}]")
_PRESSING = re.compile(r"\b(?:re-?)?pressings?\b", re.I)
_TRAILING = re.compile(r"\s+[-\u2013\u2014:]\s*(?:[^-\u2013\u2014:()\[\]]{0,40}\s)?(?:re-?)?pressings?\s*$", re.I)


def album_name(name: str) -> str:
    """An album name without its pressing: "Discovery (2001 UK Pressing)", "Discovery [1st Pressing]" and "Discovery - Japanese
    Pressing" all read "Discovery". Only the pressing goes: "(1st Pressing, Remastered)" keeps "(Remastered)", and other edition
    words are left alone. A name that would end up empty is returned as it is."""
    text = name or ""
    if not _PRESSING.search(text):
        return text

    def group(m: re.Match) -> str:
        inner = m.group(1)
        if not _PRESSING.search(inner):
            return m.group(0)
        kept = [p.strip() for p in re.split(r"[,;/]", inner) if p.strip() and not _PRESSING.search(p)]
        if not kept:
            return ""
        open_ch = m.group(0).lstrip()[0]
        close_ch = {"(": ")", "[": "]", "{": "}"}[open_ch]
        return f" {open_ch}{', '.join(kept)}{close_ch}"

    out = _GROUP.sub(group, text)
    out = _TRAILING.sub("", out)
    out = re.sub(r"\s{2,}", " ", out).strip()
    return out or text
