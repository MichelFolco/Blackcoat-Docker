"""Runs `beet import` as a background subprocess."""
import asyncio
import os
import re
import shutil
import time

from . import emptydirs, settings, skip_notes, stale

try:
    from .procflags import NO_CONSOLE_KWARGS
except Exception:
    NO_CONSOLE_KWARGS = {}

from .. import beets_lock

_ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


def _strip_ansi(s: str) -> str:
    return _ANSI_RE.sub("", s)


class BeetMatchFilter:
    _MATCH_HEADER_RE = re.compile(r"^Match \(([\d.]+)%\):$")
    _SOURCE_LINE_RE = re.compile(r"^([A-Za-z][A-Za-z0-9 ]*),\s*(.+)$")
    _PATH_LINE_RE = re.compile(r"^(.+)\s\((\d+)\s+items?\)$")
    _DUPLICATE_RE = re.compile(r"already in the library", re.IGNORECASE)
    _FIELD_PROMPT_RE = re.compile(
        r"^\?\s*(?:artist|album|media|year|country|tracks|data source)(?:\s*,\s*(?:artist|album|media|year|country|tracks|data source))*\s*$",
        re.IGNORECASE,
    )

    def __init__(self):
        self._state = "idle"
        self._pct = None
        self._last_path = None
        self._duplicate = False
        self._match = None      # {pct, title, source} of the match beets printed for the current folder
        self.events = []        # one {path, reason, match} per folder: duplicate | weak | asis (skipped / as-is) | matched | unknown

    def flush(self) -> None:
        """Settles the folder still open: beets prints nothing after a match it applies, so a folder with a printed
        match and no skip is a match that was applied; one with nothing printed at all is unknown. Called when the
        next folder starts and when the output ends."""
        if self._last_path:
            self.events.append({"path": self._last_path, "reason": "matched" if self._match else "unknown", "match": self._match})
        self._last_path, self._match, self._duplicate = None, None, False

    def _decide(self, reason: str) -> str:
        path, self._last_path = self._last_path, None
        self.events.append({"path": path, "reason": reason, "match": self._match})
        self._match, self._duplicate = None, False
        return path

    def feed(self, raw_line: str) -> list:
        stripped = _strip_ansi(raw_line).strip()

        if self._FIELD_PROMPT_RE.match(stripped):
            return []

        if self._DUPLICATE_RE.search(stripped):
            self._duplicate = True      # printed after the match block, before "Skipping."
            return []

        if self._state == "idle":
            path_m = self._PATH_LINE_RE.match(stripped)
            if path_m:
                self.flush()
                self._last_path = path_m.group(1)
                return []

            if stripped == "Skipping." and self._last_path:
                dup = self._duplicate
                path = self._decide("duplicate" if dup else "weak")
                return [f"Skipped ({'already in library' if dup else 'no strong match'}): {path}"]
            if stripped == "Importing as-is." and self._last_path:
                path = self._decide("asis")
                return [f"Imported as-is (no match applied): {path}"]

            m = self._MATCH_HEADER_RE.match(stripped)
            if m:
                self._pct = m.group(1)
                self._match = {"pct": float(m.group(1)), "title": "", "source": ""}
                self._state = "await_title"
            return []

        if self._state == "await_title":
            if not stripped:
                return []
            if self._match is not None:
                self._match["title"] = stripped
            self._state = "await_source"
            return [f"Match Found ({self._pct}%): {stripped}"]

        if self._state == "await_source":
            if not stripped:
                return []
            if stripped.startswith(("?", "*", "http")):
                return []
            self._state = "idle"
            m = self._SOURCE_LINE_RE.match(stripped)
            if m:
                if self._match is not None:
                    self._match["source"] = stripped
                return [f"{m.group(1)}: {m.group(2)}"]
            return []

        return []


_YEAR_RE = re.compile(r"\b((?:19|20)\d{2})\b")


def imported_albums(events: list) -> list:
    """The albums beets imported with a match it applied, as [{artist, album, year}] (year "" when the match line has none), in the
    order of the run, each once. Folders that were skipped, imported as-is or not told apart are left out: they are not "successful"."""
    out, seen = [], set()
    for ev in events or []:
        if ev.get("reason") != "matched":
            continue
        match = ev.get("match") or {}
        title = (match.get("title") or "").strip()
        if not title:
            continue
        artist, sep, album = title.partition(" - ")
        if not sep:
            artist, album = "", title
        found = _YEAR_RE.search(match.get("source") or "")
        year = found.group(1) if found else ""
        key = (artist.strip().lower(), album.strip().lower(), year)
        if key in seen:
            continue
        seen.add(key)
        out.append({"artist": artist.strip(), "album": album.strip(), "year": year})
    return out


def build_import_command(save_dir: str) -> list:
    """`beet [-c main_config] import -q -I <save_dir>`.

    -q is forced: with the console hidden nobody can answer a prompt. -I (no incremental) is forced too: beets
    remembers every folder path it has imported, so an album downloaded again into the same folder name was skipped
    without a word; leftovers are swept to NO MATCH after each run, so nothing needs that memory. The config is only
    passed when one is set; otherwise beets uses its default.
    """
    cfg = settings.get_beets_settings()
    cmd = [cfg["beet_command"]]
    if cfg["main_beet_config"]:
        cmd += ["-c", cfg["main_beet_config"]]
    cmd += ["import", "-q", "-I", save_dir]
    return cmd


async def run_beet_import(save_dir: str, on_line=None, only: str | None = None) -> dict:
    """Imports `save_dir`, or just the folder `only` inside it (one finished download: see service.py). The sweep of
    what beets leaves behind then covers that folder alone, without the usual wait for files to settle."""
    target = only or save_dir
    try:
        token = beets_lock.acquire("import", target, paths=[target])
    except beets_lock.BeetBusyError as e:
        return {"error": str(e), "busy": True}

    try:
        # Rows for files deleted by hand would make the new copy a "duplicate" and beets would skip it (see stale.py).
        cleanup = await asyncio.to_thread(stale.prune, settings.get_beets_settings()["main_beet_config"])
        for text in (cleanup["note"] if cleanup["removed"] else "", cleanup["error"]):
            if text and on_line is not None:
                try:
                    await on_line(text)
                except Exception:
                    pass
        try:
            proc = await asyncio.create_subprocess_exec(
                *build_import_command(target),
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                **NO_CONSOLE_KWARGS,
            )
        except FileNotFoundError:
            return {"error": "'beet' command not found. Is beets installed and on PATH?"}
        except Exception as e:
            return {"error": str(e)}

        lines = []
        match_filter = BeetMatchFilter()
        skipped_count = 0
        try:
            while True:
                raw_line = await proc.stdout.readline()
                if not raw_line:
                    break
                raw_text = raw_line.decode("utf-8", errors="ignore").rstrip("\r\n")
                if not raw_text:
                    continue
                lines.append(_strip_ansi(raw_text))
                for display_line in match_filter.feed(raw_text):
                    if display_line.startswith("Skipped ("):
                        skipped_count += 1
                    if on_line is not None:
                        try:
                            await on_line(display_line)
                        except Exception:
                            pass
            returncode = await proc.wait()
            match_filter.flush()
        except Exception as e:
            return {"error": str(e)}

        swept = []
        if returncode == 0 and _is_import_folder(save_dir):
            try:
                swept = await asyncio.to_thread(sweep_leftovers, save_dir, settings.get_beets_settings()["no_match_dir"], match_filter.events, only)
            except Exception as e:  # noqa: BLE001 - the import itself succeeded; the files just stay put
                swept = [{"error": str(e)}]
            for item in swept:
                if on_line is not None:
                    try:
                        await on_line(item.get("line") or item.get("note") or f"Could not move leftovers to NO MATCH: {item['error']}")
                    except Exception:
                        pass

        # beets moves the files but leaves their (now empty) folders in the download folder: remove those.
        pruned: list = []
        if returncode == 0 and _is_import_folder(save_dir):
            try:
                pruned = await asyncio.to_thread(emptydirs.prune_empty_dirs, save_dir)
            except Exception:  # noqa: BLE001 - housekeeping only
                pruned = []
            if pruned and on_line is not None:
                try:
                    await on_line(f"Removed {len(pruned)} empty folder{'' if len(pruned) == 1 else 's'} from the download folder.")
                except Exception:
                    pass

        return {
            "status": "ok",
            "pruned_dirs": len(pruned),
            "returncode": returncode,
            "stdout": "\n".join(lines),
            "stderr": "",
            "skipped_count": skipped_count,
            "swept_count": sum(1 for s in swept if "line" in s),
            "swept_reasons": _count_reasons(swept),
            "events": match_filter.events,
            "swept_items": [s for s in swept if "line" in s],
        }
    finally:
        beets_lock.release(token)


AUDIO_EXTS = (".mp3", ".m4a", ".flac", ".ogg", ".opus", ".wav", ".aac", ".wma")
SWEEP_MIN_AGE = 120     # seconds: anything touched more recently may still be downloading or converting


def _same_path(a: str, b: str) -> bool:
    norm = lambda p: os.path.normcase(os.path.realpath(p))  # noqa: E731
    return bool(a) and bool(b) and norm(a) == norm(b)


def _inside(child: str, parent: str) -> bool:
    c, p = os.path.normcase(os.path.realpath(child)), os.path.normcase(os.path.realpath(parent))
    return c == p or c.startswith(p.rstrip(os.sep) + os.sep)


def _is_import_folder(folder: str) -> bool:
    """Only the configured Auto ID / save folder is ever swept, never a folder a request happened to name."""
    paths = settings.get_scan_paths()
    return _same_path(folder, paths.get("auto_folder") or settings.get_save_dir())


def _newest_mtime(path: str) -> float:
    newest = 0.0
    if os.path.isfile(path):
        return os.path.getmtime(path)
    for cur, _dirs, files in os.walk(path):
        for f in files:
            try:
                newest = max(newest, os.path.getmtime(os.path.join(cur, f)))
            except OSError:
                pass
    return newest


def _free_name(dest: str) -> str:
    if not os.path.exists(dest):
        return dest
    stem, ext = os.path.splitext(dest) if os.path.isfile(dest) else (dest, "")
    n = 2
    while os.path.exists(f"{stem} ({n}){ext}"):
        n += 1
    return f"{stem} ({n}){ext}"


def _count_reasons(swept: list) -> dict:
    counts: dict = {}
    for s in swept:
        if "line" in s:
            counts[s["reason"]] = counts.get(s["reason"], 0) + 1
    return counts


def _reason_for(src: str, events: list) -> dict:
    """What beets said about this folder: the event for it, for a folder inside it, or for one that holds it.
    Nothing said at all means beets never got as far as printing it."""
    def related(ev):
        p = ev["path"]
        return _same_path(p, src) or _inside(p, src) or _inside(src, p)
    hits = [e for e in events if related(e)]
    for e in hits:                      # a duplicate or weak match explains more than "as-is"
        if e["reason"] in ("duplicate", "weak"):
            return {"reason": e["reason"], "match": e.get("match")}
    return {"reason": "silent", "match": None}


def sweep_leftovers(root: str, no_match_dir: str, events=None, only: str | None = None) -> list:
    """Moves audio that a quiet import left behind into the NO MATCH folder, keeping its relative path.

    With `move: yes` beets empties every folder it imports, so audio still in `root` after a clean run was skipped:
    a duplicate, a folder recorded by `incremental`, an unreadable file. Left there it is counted as "waiting"
    forever and nothing ever shows it to the user; in NO MATCH it appears in the review. Returns one
    {"line", "reason", "match"} per item moved, and records why each was skipped (`events`: what the import
    printed, see BeetMatchFilter) for the review panel. Items touched in the last SWEEP_MIN_AGE seconds are left for the next run.
    `only` limits the sweep to one folder inside `root` (a download that has just finished, so nothing is still being
    written and the age wait does not apply).
    """
    if not os.path.isdir(root):
        return []
    homes = {}      # folder holding audio -> True; a file sitting directly in the root is moved on its own
    for cur, _dirs, files in os.walk(only or root):
        if any(f.lower().endswith(AUDIO_EXTS) for f in files):
            homes[cur] = True
    if not homes:
        return []
    if not no_match_dir:
        n = sum(1 for _ in homes)
        return [{"note": f"Beets left audio in {n} folder{'s' if n != 1 else ''} behind. Set a NO MATCH folder in Settings > Beets and these move there automatically."}]
    if _inside(no_match_dir, root) or _inside(root, no_match_dir):
        return [{"error": "the NO MATCH folder and the import folder overlap"}]
    os.makedirs(no_match_dir, exist_ok=True)

    moved, notes, now = [], [], time.time()
    events = events or []
    chosen = []
    for d in sorted(homes, key=lambda p: p.count(os.sep)):
        if any(_inside(d, c) for c in chosen if not _same_path(c, root)):
            continue
        if _same_path(d, root):
            for f in sorted(os.listdir(root)):
                fp = os.path.join(root, f)
                if os.path.isfile(fp) and f.lower().endswith(AUDIO_EXTS):
                    chosen.append(fp)
        else:
            chosen.append(d)
    for src in chosen:
        if not only and now - _newest_mtime(src) < SWEEP_MIN_AGE:
            continue
        rel = os.path.relpath(src, root)
        dest = _free_name(os.path.join(no_match_dir, rel))
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.move(src, dest)
        parent = os.path.dirname(src)
        while not _same_path(parent, root):
            try:
                os.rmdir(parent)        # only succeeds when empty
            except OSError:
                break
            parent = os.path.dirname(parent)
        why = _reason_for(src, events)
        moved.append({"line": f"Moved to NO MATCH (beets left it in the download folder): {rel}", "rel": rel, "src": src, "dest": dest, **why})
        notes.append({"path": dest, "rel": rel, **why})
    skip_notes.record(notes)
    return moved


def count_unmatched(save_dir: str) -> int:
    if not save_dir or not os.path.isdir(save_dir):
        return 0
    count = 0
    for _root, _dirs, files in os.walk(save_dir):
        for f in files:
            if f.lower().endswith(".mp3"):
                count += 1
    return count