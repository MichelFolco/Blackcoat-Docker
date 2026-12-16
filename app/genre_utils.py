"""
Genre string <-> list conversion.

The library isn't standardized: some tags use "/", some use ";", some use
",", and some files use backslash + null delimiters. That last case shows up
two different ways depending on the source: sometimes it's a real NUL control
byte (0x00, which renders as the ␀ glyph), and sometimes it's the literal
two-character text "\0" (backslash followed by the digit zero) baked into the
tag itself rather than an actual control character. Also handles doubled
delimiters ("House//Techno") which must not produce empty genre entries.

Reads: split leniently on /, ;, ,, a real null byte (optionally preceded by
  a backslash), or the literal text "\0"
Writes: rejoin using a specified separator or the original detected separator

Post-migration status (MIGRATION_PLAN.md Phase 3): `parse_genre_string` and
`format_genre_list` exist ONLY to handle old delimited-string genre tags a
file might still have from before this app started writing native
multi-value tags (mutagen_writer.py, Phase 2) — they belong to the read
path, specifically as a fallback for files that haven't been edited through
this app yet. Neither is called anywhere in the write path:
`mutagen_writer.commit_track()` gets/returns genre lists directly via
`merge_genres()` (already list-in/list-out, needed no changes for the
migration) and writes native multi-value tags — no string ever needs
joining. `navidrome_reader.py`'s single call to `parse_genre_string` is
the one legitimate remaining use: a fallback for the rare case where
Navidrome's own OpenSubsonic `genres` array is empty but a legacy singular
`genre` string is present. Do not add a new call to `format_genre_list`
in any write-path code — if you find yourself wanting to join a genre list
into a string to write it somewhere, that's a sign the write should be
using a native multi-value tag instead (see mutagen_writer.py).
"""
from __future__ import annotations

import re
from typing import List

_SPLIT_RE = re.compile(r"[/;,]|\\[0\x00\u2400]|[\x00\u2400]")
_SEP_DETECT_RE = re.compile(r"\s*(?:[/;,]|\\[0\x00\u2400]|[\x00\u2400])\s*")


def detect_separator(raw: str | None, default: str = " / ") -> str:
    """Detect the first separator string (including surrounding whitespace) in raw."""
    if not raw:
        return default
    match = _SEP_DETECT_RE.search(raw)
    return match.group(0) if match else default


def parse_genre_string(raw: str | None) -> List[str]:
    """Legacy-read-path only — see module docstring. Not called from any
    write-path code."""
    if not raw:
        return []
    parts = _SPLIT_RE.split(raw)
    return [p.strip() for p in parts if p.strip()]


def format_genre_list(genres: List[str], separator: str = " / ") -> str:
    """Legacy-read-path only — see module docstring. As of the Navidrome
    migration this has NO call sites anywhere in app/ (grep-confirmed).
    Kept rather than deleted in case a legacy delimited-string display
    context still needs it, but nothing currently calls it."""
    # de-dupe case-insensitively while preserving first-seen casing, then join
    seen = {}
    for g in genres:
        key = g.strip().lower()
        if key and key not in seen:
            seen[key] = g.strip()
    return separator.join(seen.values())


_WORD_RE = re.compile(r"[^\s/\-\u2013]+")


def _title_word(word: str) -> str:
    """Capitalize one word. Mixed-case words (DnB, McCoy) and short all-caps words (EDM, UK, R&B) are left alone."""
    letters = [c for c in word if c.isalpha()]
    if not letters:
        return word
    if any(c.isupper() for c in letters[1:]) and not word.isupper():
        return word                       # internal capitals on purpose: DnB, McCoy
    if word.isupper() and len(letters) <= 3:
        return word                       # acronym: EDM, UK, R&B
    i = next(n for n, c in enumerate(word) if c.isalpha())
    return word[:i] + word[i].upper() + word[i + 1:].lower()


def title_genre(name: str) -> str:
    """A genre in display case: every word capitalized ("hip hop" -> "Hip Hop", "ROCK" -> "Rock"), spaces collapsed."""
    name = " ".join((name or "").split())
    return _WORD_RE.sub(lambda m: _title_word(m.group(0)), name)


def canonical_genre_map(names) -> dict:
    """lower-case key -> the one spelling every variant of that genre is shown as. When a library carries both
    "rock" and "Rock" they are one genre. Acronym and mixed-case spellings found in the tags win (EDM, DnB);
    otherwise the words are capitalized."""
    variants: dict = {}
    for n in names:
        n = " ".join((n or "").split())
        if n:
            variants.setdefault(n.lower(), []).append(n)
    out = {}
    for key, vs in variants.items():
        pick = next((v for v in vs if v.isupper() and len([c for c in v if c.isalpha()]) <= 3), None) \
            or next((v for v in vs if any(c.isupper() for c in v[1:]) and not v.isupper()), None) \
            or vs[0]
        out[key] = title_genre(pick)
    return out


def canonicalize_genres(genres: List[str], cmap: dict) -> List[str]:
    """One track's genres in canonical spelling, case-variants collapsed, order kept. A name the map has not seen
    yet is capitalized and added to the map."""
    out, seen = [], set()
    for g in genres or []:
        g = " ".join((g or "").split())
        if not g:
            continue
        key = g.lower()
        name = cmap.get(key)
        if name is None:
            name = cmap[key] = title_genre(g)
        if key not in seen:
            seen.add(key)
            out.append(name)
    return out


def merge_genres(current: List[str], adds: List[str], removes: List[str]) -> List[str]:
    """Apply staged add/remove diffs to a track's current genre list,
    case-insensitively. List-in/list-out already — confirmed in Phase 3 as
    needing no changes for the migration, and used as-is by
    mutagen_writer.commit_track()."""
    removes_lower = {r.strip().lower() for r in removes}
    result = [g for g in current if g.strip().lower() not in removes_lower]
    existing_lower = {g.strip().lower() for g in result}
    for a in adds:
        if a.strip().lower() not in existing_lower:
            result.append(a.strip())
            existing_lower.add(a.strip().lower())
    return result
