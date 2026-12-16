"""
Rule List execution engine.

Per Rule-List-Feature-Plan.md §3: a single in-memory pass over the enabled
rules (in position order) does two jobs at once:
  1. Gives each rule sequential/live matching semantics — rule N's filter
     is evaluated against the genre state as of after rule N-1's add/remove,
     not against the original on-disk snapshot.
  2. Produces one accumulated net genre diff per track (original -> final),
     so a track touched by many rules gets written once, and a track whose
     touches cancel out gets skipped entirely.

No file I/O happens in this module's compute/preview step — that's the
whole point of the two-phase design (compute in memory, let the user
review, only then write). Committing (phase C) is the second half of this
module and is the only part that touches disk.
"""
from __future__ import annotations

from typing import Dict, List, Optional

from . import mutagen_writer, navidrome_client, navidrome_reader, rules_store
from .library_sync import sync as library_sync
from .genre_utils import merge_genres


class RulesEngineError(Exception):
    pass


def _genres_equal(a: List[str], b: List[str]) -> bool:
    """Case-insensitive, order-insensitive equality — what matters for
    "did anything actually change" is the set of genres, not list order or
    casing (merge_genres itself is already case-insensitive)."""
    norm = lambda lst: {g.strip().lower() for g in lst}
    return norm(a) == norm(b)


def _selected_rules(rule_ids: Optional[List[str]]) -> List[dict]:
    """Enabled rules, in position order. If rule_ids is given, restrict to
    that subset (still in position order, still still respecting enabled) —
    lets a caller preview/run a specific selection rather than always the
    whole list, without changing the default "run everything enabled"
    behavior when rule_ids is None."""
    rules = [r for r in rules_store.list_rules() if r["enabled"]]
    if rule_ids is not None:
        wanted = set(rule_ids)
        rules = [r for r in rules if r["id"] in wanted]
    return rules


def compute_pipeline(config: dict, rule_ids: Optional[List[str]] = None) -> dict:
    """Phase A + B: walk the enabled rules in order against an in-memory
    genre state, then summarize the net result. Touches no files.

    Returns:
        {
          "rule_results": [{"id", "name", "matched": int}, ...],
          "changes": [
              {"id", "artist", "album", "track", "before": [...], "after": [...]},
              ...
          ],
          "touched_count": int,   # distinct tracks matched by >=1 rule
          "changed_count": int,   # of those, how many have a real net diff
          "noop_count": int,      # touched but net-unchanged, will be skipped
        }
    """
    rules = _selected_rules(rule_ids)

    snapshot = navidrome_reader.get_all_tracks(config)
    # Base info (artist/album/track/path) never changes during the walk —
    # only "genres" does. Keyed by id for O(1) lookup/mutation per rule.
    base_by_id: Dict[str, dict] = {t["id"]: t for t in snapshot}
    state_genres: Dict[str, List[str]] = {t["id"]: list(t["genres"]) for t in snapshot}
    touched: set = set()

    rule_results = []
    for rule in rules:
        f = rule.get("filter") or {}
        pills = f.get("pills") or []
        pill_vals = {t: [p["value"] for p in pills if p.get("type") == t] for t in ("artist", "album", "genre")}
        matched_ids = []
        for track_id, base in base_by_id.items():
            # Build a lightweight view with the *current* (possibly
            # already-mutated-by-earlier-rules) genre state, since _matches
            # only reads track/artist/album/genres.
            view = {
                "track": base["track"],
                "artist": base["artist"],
                "album_artist": base["album_artist"],
                "album": base["album"],
                "genres": state_genres[track_id],
            }
            if pills:
                hit = navidrome_reader._matches_pills(
                    view, f.get("search", ""), pill_vals["artist"], pill_vals["album"], pill_vals["genre"]
                )
            else:  # rule saved before pills existed
                hit = navidrome_reader._matches(
                    view, f.get("search", ""), f.get("artist", ""), f.get("album", ""), f.get("genre", "")
                )
            if hit:
                matched_ids.append(track_id)

        for track_id in matched_ids:
            state_genres[track_id] = merge_genres(state_genres[track_id], rule.get("add") or [], rule.get("remove") or [])
            touched.add(track_id)

        rule_results.append({"id": rule["id"], "name": rule["name"], "matched": len(matched_ids)})

    changes = []
    noop_count = 0
    for track_id in touched:
        before = base_by_id[track_id]["genres"]
        after = state_genres[track_id]
        if _genres_equal(before, after):
            noop_count += 1
            continue
        base = base_by_id[track_id]
        changes.append(
            {
                "id": track_id,
                "artist": base["artist"],
                "album": base["album"],
                "track": base["track"],
                "before": before,
                "after": after,
            }
        )

    changes.sort(key=lambda c: ((c["artist"] or "").lower(), (c["album"] or "").lower(), (c["track"] or "").lower()))

    return {
        "rule_results": rule_results,
        "changes": changes,
        "touched_count": len(touched),
        "changed_count": len(changes),
        "noop_count": noop_count,
    }


def commit_changes(config: dict, changes: List[dict], backup: bool = True) -> dict:
    """Phase C: the only part of this module that writes to disk. Takes
    the `changes` list produced by compute_pipeline (id + final `after`
    genre list per track) and writes each one, once, via mutagen — no
    re-filtering, no re-matching, just "make this track's genres equal
    `after`". `backup` controls whether mutagen_writer.backup_file runs
    first (per Rule-List-Feature-Plan.md §4's UI toggle); backup_file
    itself already dedupes (skips the copy if a backup already exists at
    that destination), this flag controls whether it's attempted at all.
    """
    music_root = config.get("music_root", "")
    backup_root = config.get("backup_root", "")
    if backup and not (music_root and backup_root):
        raise RulesEngineError("Music root and backup folder must both be configured in Settings first.")
    if not music_root:
        raise RulesEngineError("Music root must be configured in Settings first.")

    results = []
    cache_updates: Dict[str, List[str]] = {}
    for change in changes:
        track_id = change["id"]
        try:
            resolved_path = navidrome_reader.get_track_path(config, track_id)
            if not resolved_path:
                raise mutagen_writer.MutagenWriteError("Could not resolve a file path for this track.")
            if backup:
                mutagen_writer.backup_file(resolved_path, music_root, backup_root)
            mutagen_writer.write_genres(resolved_path, change["after"])
            results.append({"id": track_id, "success": True, "genres": change["after"]})
            cache_updates[track_id] = change["after"]
        except mutagen_writer.MutagenWriteError as e:
            results.append({"id": track_id, "success": False, "error": str(e)})
        except Exception as e:  # noqa: BLE001
            results.append({"id": track_id, "success": False, "error": f"Unexpected error: {e}"})

    if cache_updates:
        navidrome_reader.update_cached_genres(cache_updates)

    navidrome_scan = None
    if config.get("navidrome_auto_scan") and any(r.get("success") for r in results):
        try:
            navidrome_scan = navidrome_client.trigger_scan(
                config.get("navidrome_url", ""),
                config.get("navidrome_username", ""),
                config.get("navidrome_password", ""),
                full=bool(config.get("navidrome_full_scan")),
            )
            navidrome_scan["triggered"] = True
            library_sync.nudge()
        except navidrome_client.NavidromeError as e:
            navidrome_scan = {"triggered": False, "error": str(e)}

    return {"results": results, "navidrome_scan": navidrome_scan}
