#!/usr/bin/env python3
"""One command that validates a build:  python tools/check_all.py

  1. every Python file compiles
  2. every JavaScript file passes `node --check` (skipped with a note when node is not installed)
  3. tools/check_controls.py        - one control set everywhere
  4. tools/criteria_selftest.py     - criteria engine, sorting, queries
  5. tools/filter_smoke.py          - the shared filter popup, in a simulated browser (skipped when jsdom is missing)
  6. tools/downloads_selftest.py    - downloads package, shared beets lock, NO MATCH sessions (fake beet, temp config)
  7. tools/downloads_smoke.py       - Downloads store, view, NO MATCH panel, folder picker and settings fields, in a simulated browser (skipped when jsdom is missing)
  8. tools/nomatch_model_test.py    - NO MATCH output/prompt parser against real beets 2.10 transcripts (needs only node)
  9. tools/beets_config_selftest.py - the beets config writer on copies of real configs (round-trip, secrets, backups, drift)
 10. tools/identify_selftest.py     - identify files in the library: planning, routing, lock, verification and restore, genre decision
 11. tools/library_sync_selftest.py - when the library cache reloads after a Navidrome scan, and what is announced (fake Navidrome)
 12. tools/sweep_selftest.py        - audio beets leaves in the Auto ID folder moves to NO MATCH (temp folders)
 17. tools/job_beets_selftest.py     - what beets did with each download: events per folder, mapping onto finished jobs, review follow-up
 16. tools/cookies_selftest.py       - YouTube login for age-restricted tracks: browser profiles, sign-in detection, sources, cookies.txt, hints
 18. tools/stale_selftest.py         - library rows whose files were deleted by hand: found, removed before beets runs, safeguards, routes, quiet import flags
 20. tools/auto_identify_selftest.py - each finished download queued, imported on its own folder, one at a time; statuses; busy/off/restart
 22. tools/value_list_selftest.py    - /api/criteria/values: Artist/Genre/Album/Label values from the tracks or albums the other filters leave
 23. tools/value_list_smoke.py       - the editor's value list in jsdom: opens filled, narrows, click/keys pick, Esc, apply (skipped without jsdom)
 24. tools/player_background_smoke.py - Media Session, instant next-track handoff, optional loudness graph (skipped without jsdom)
 25. tools/phone_stack_smoke.py      - phone player stack: player panel, pins, drawer, saved order, dock links, Now Playing slides (skipped without jsdom)
 21. tools/playlist_remove_selftest.py - removing a track from a static playlist (positions, guards)
 26. tools/playlist_add_selftest.py    - adding tracks to a static playlist refuses duplicates
 27. tools/queue_limit_selftest.py     - the queue refuses oversized adds (whole library by accident)
 30. tools/queue_sessions_selftest.py  - one queue per device: isolation, revisions, socket routing, migration, expiry
 28. tools/detail_frame_smoke.py       - details screens: buttons inside the frame, always-open play tray, square artist picture (skipped without jsdom)
 38. tools/lyrics_screen_smoke.py       - lyrics screen: buttons, own scroll frame, first-load wait, retry message, track change, the "l" key (skipped without jsdom)
 39. tools/image_viewer_smoke.py        - full-screen picture viewer: chevrons, arrow keys, Esc, background click (skipped without jsdom)
 29. tools/downloads_cleanup_selftest.py - empty download folders are removed; Clear finished only clears matched downloads
 19. tools/detail_history_smoke.py   - detail screens in the browser's Back / Forward history, scroll restore, reload (skipped when jsdom is missing)
 15. tools/artist_detail_smoke.py   - artist screen with pictures from the artist folder (banner, logo, backdrop), in a simulated browser (skipped when jsdom is missing)
 14. tools/artists_selftest.py      - Artists tab: origin lookup and resolution, list, filters, sorts, suggestions, routes (fake MusicBrainz)
 13. tools/naming_selftest.py       - artist / album names for downloads: "Artist - Topic", release prefixes, folder names, preview
 31. tools/result_cache_selftest.py - Library result cache: one evaluation per query, recomputed after any cache change or expiry
 32. tools/table_smoke.py           - track table: delegated listeners, old rows kept while a page loads, scroll reset (skipped without jsdom)
 33. tools/delivery_selftest.py     - web delivery: versioned asset URLs, cache policy, gzip that leaves audio and Range alone
 34. tools/queue_persistence_selftest.py - Queue: write-behind to disk, file changed from outside, slim wire state
 35. tools/queue_list_smoke.py       - Queue panel: the list updates in place (a skip removes one row, builds none)
 36. tools/search_text_selftest.py    - Search: same matches as per-field folding, edits found at once, bounded cache
 37. tools/library_load_selftest.py   - Library load: albums fetched in parallel in order, app answers during the first load
 38. tools/player_progress_smoke.py   - Player: progress painted only while visible, cheap dock line, background duties kept
 39. tools/rows_cache_selftest.py     - Album/artist lists: built once per library state, copies handed out, bulk tag patch
 40. tools/library_sync_smoke.py      - Library refresh handler: no toast for the start-up load or a manual reload

Exit status 0 only when everything passes.
"""
from __future__ import annotations

import py_compile
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def step(name: str, ok: bool, detail: str = "") -> bool:
    print(f"{'ok  ' if ok else 'FAIL'}  {name}" + (f"\n{detail}" if detail and not ok else ""))
    return ok


def main() -> int:
    results = []
    bad = []
    for p in sorted((ROOT / "app").rglob("*.py")) + sorted((ROOT / "tools").glob("*.py")):
        try:
            py_compile.compile(str(p), doraise=True)
        except py_compile.PyCompileError as e:
            bad.append(str(e))
    results.append(step("python compiles", not bad, "\n".join(bad)))

    node = shutil.which("node")
    if node:
        bad = []
        for p in sorted((ROOT / "static").rglob("*.js")):
            if "node_modules" in p.parts:
                continue
            r = subprocess.run([node, "--check", str(p)], capture_output=True, text=True)
            if r.returncode:
                bad.append(f"{p.relative_to(ROOT)}: {r.stderr.strip().splitlines()[0] if r.stderr.strip() else 'syntax error'}")
        results.append(step("javascript syntax", not bad, "\n".join(bad)))
    else:
        print("skip  javascript syntax (node not installed)")

    for label, script in (("one control set", "check_controls.py"), ("criteria self-test", "criteria_selftest.py"), ("filter popup smoke test", "filter_smoke.py"), ("downloads self-test", "downloads_selftest.py"), ("downloads smoke test", "downloads_smoke.py"), ("album search self-test", "album_search_selftest.py"), ("starter beets config self-test", "make_beets_config_selftest.py"), ("now playing toast self-test", "now_playing_toast_selftest.py"), ("player volume smoke test", "player_volume_smoke.py"), ("player loudness smoke test", "player_loudness_smoke.py"), ("loudness self-test", "loudness_selftest.py"), ("player seek smoke test", "player_seek_smoke.py"), ("toast smoke test", "toast_smoke.py"), ("album name smoke test", "album_name_smoke.py"), ("playlist rename smoke test", "playlist_rename_smoke.py"), ("toast render smoke test", "toast_render_smoke.py"), ("player volume indicator smoke test", "player_volhud_smoke.py"), ("import albums self-test", "import_albums_selftest.py"), ("nomatch parser test", "nomatch_model_test.py"), ("beets config self-test", "beets_config_selftest.py"), ("identify self-test", "identify_selftest.py"), ("library sync self-test", "library_sync_selftest.py"), ("leftover sweep self-test", "sweep_selftest.py"), ("download naming self-test", "naming_selftest.py"), ("artists tab self-test", "artists_selftest.py"), ("artist detail smoke test", "artist_detail_smoke.py"), ("youtube login self-test", "cookies_selftest.py"), ("download card status self-test", "job_beets_selftest.py"), ("stale library entries self-test", "stale_selftest.py"), ("detail history smoke test", "detail_history_smoke.py"), ("automatic identification self-test", "auto_identify_selftest.py"), ("playlist track removal self-test", "playlist_remove_selftest.py"), ("filter value list self-test", "value_list_selftest.py"), ("filter value list smoke test", "value_list_smoke.py"), ("player background smoke test", "player_background_smoke.py"), ("phone stack smoke test", "phone_stack_smoke.py"), ("playlist add self-test", "playlist_add_selftest.py"), ("queue limit self-test", "queue_limit_selftest.py"), ("queue sessions self-test", "queue_sessions_selftest.py"), ("queue refill self-test", "queue_refill_selftest.py"), ("last.fm album self-test", "lastfm_selftest.py"), ("listenbrainz self-test", "listenbrainz_selftest.py"), ("detail frame smoke test", "detail_frame_smoke.py"), ("downloads cleanup self-test", "downloads_cleanup_selftest.py"), ("library result cache self-test", "result_cache_selftest.py"), ("track table smoke test", "table_smoke.py"), ("web delivery self-test", "delivery_selftest.py"), ("queue persistence self-test", "queue_persistence_selftest.py"), ("queue list smoke test", "queue_list_smoke.py"), ("search text self-test", "search_text_selftest.py"), ("library load self-test", "library_load_selftest.py"), ("player progress smoke test", "player_progress_smoke.py"), ("album/artist lists self-test", "rows_cache_selftest.py"), ("library sync smoke test", "library_sync_smoke.py"), ("lyrics screen smoke test", "lyrics_screen_smoke.py"), ("image viewer smoke test", "image_viewer_smoke.py"), ("for you self-test", "foryou_selftest.py"), ("for you smoke test", "foryou_smoke.py")):
        path = ROOT / "tools" / script
        if not path.exists():
            continue
        r = subprocess.run([sys.executable, str(path)], capture_output=True, text=True, cwd=ROOT)
        out = (r.stdout + r.stderr).strip()
        if r.returncode == 0 and out.splitlines() and out.splitlines()[-1].startswith("SKIPPED"):
            print(f"skip  {label}: {out.splitlines()[-1]}")
            continue
        results.append(step(label, r.returncode == 0, "\n".join(out.splitlines()[-15:])))

    print("\nall checks passed" if all(results) else "\nSOME CHECKS FAILED")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
