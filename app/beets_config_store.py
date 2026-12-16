"""The single writer for beets config files.

Blackcoat works with up to three beets configs, all real files that the user also edits by hand:

  intake       Auto ID: the quiet import (the beets default config, or `main_beet_config`)
  interactive  the NO MATCH review (`no_match_beet_config`)
  reid         re-identify files already in the library (`reid_beet_config`, created from intake on request)

Everything that changes one of them goes through this module, so the rules live in one place:
- round-trip YAML (ruamel): comments, key order and quoting survive; only the edited values change;
- refused while a beets job runs (HTTP 409), since a job would otherwise read a half-edited file;
- the old file is copied to the backup folder first (the newest 20 per profile are kept);
- the new text is parsed again before it replaces the file (atomic replace), line endings are kept;
- secrets (password, token, api key) are shown as MASK and a MASK that comes back unchanged is never written.

Gotcha: ruamel reads YAML 1.2, where `yes` / `no` are plain strings, but beets reads 1.1, where they are booleans.
So a value can arrive as the string "yes". The browser coerces by field type; this module never guesses.
"""
from __future__ import annotations

import io
import os
import re
import shutil
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional

from ruamel.yaml import YAML
from ruamel.yaml.comments import CommentedMap, CommentedSeq
from ruamel.yaml.scalarstring import SingleQuotedScalarString

from . import beets_lock
from .paths import DATA_DIR

MASK = "********"
SECRET_KEY = re.compile(r"(password|passwd|secret|token|api[_-]?key|apikey)", re.I)
PROFILE_KEYS = ("intake", "interactive", "reid")
PROFILE_LABELS = {
    "intake": "Auto ID (quiet import)",
    "interactive": "NO MATCH review",
    "reid": "Library re-identify",
}
KEEP_BACKUPS = 20
BACKUP_DIR = Path(os.environ.get("GM_BEETS_BACKUP_DIR") or DATA_DIR / "beets_config_backups")

# Sections that should normally be identical in every profile (the UI offers "apply to all profiles" for them).
SHARED_TOP_LEVEL = ("directory", "library", "plugins", "paths", "replace", "item_fields")

# What a library re-identify profile changes relative to the Auto ID config (decided from the spike): stay in place,
# retag only, never overwrite genres, prompt instead of silently importing as-is.
REID_IMPORT = {"move": False, "copy": False, "write": True, "incremental": False, "quiet": False,
               "timid": True, "resume": False, "none_rec_action": "ask", "duplicate_action": "skip"}
REID_DROP_PLUGINS = ("lastgenre", "edit")


class BeetsConfigError(Exception):
    status_code = 400


class BeetsConfigBusy(BeetsConfigError):
    status_code = 409


class BeetsConfigMissing(BeetsConfigError):
    status_code = 404


# ---- locating -------------------------------------------------------------------------------
def find_config_path() -> Optional[Path]:
    """Autodetect beets' own config.yaml, in beets' resolution order: $BEETSDIR, then the platform default."""
    beetsdir = os.environ.get("BEETSDIR")
    if beetsdir:
        candidate = Path(beetsdir) / "config.yaml"
        if candidate.exists():
            return candidate
    candidates: List[Path] = []
    if sys.platform.startswith("win"):
        appdata = os.environ.get("APPDATA")
        if appdata:
            candidates.append(Path(appdata) / "beets" / "config.yaml")
    else:
        candidates.append(Path.home() / ".config" / "beets" / "config.yaml")
    for candidate in candidates:
        if candidate.exists():
            return candidate
    return None


def resolve_paths(settings: Dict[str, str]) -> Dict[str, Optional[Path]]:
    """Profile key -> file path (None when not configured). `settings` is the downloads beets settings."""
    intake = (settings.get("main_beet_config") or "").strip()
    out: Dict[str, Optional[Path]] = {
        "intake": Path(intake) if intake else find_config_path(),
        "interactive": None,
        "reid": None,
    }
    for key, setting in (("interactive", "no_match_beet_config"), ("reid", "reid_beet_config")):
        value = (settings.get(setting) or "").strip()
        out[key] = Path(value) if value else None
    return out


def _path_for(key: str, paths: Dict[str, Optional[Path]]) -> Path:
    if key not in PROFILE_KEYS:
        raise BeetsConfigMissing(f"Unknown profile: {key}")
    path = paths.get(key)
    if path is None:
        raise BeetsConfigMissing(f"No config file is set for '{PROFILE_LABELS[key]}'. Set it in the Beets tab.")
    return path


# ---- yaml ------------------------------------------------------------------------------------
def _make_yaml() -> YAML:
    yaml = YAML()
    yaml.preserve_quotes = True
    yaml.width = 4096                      # never re-wrap long lines (regexes, path templates)
    yaml.indent(mapping=4, sequence=4, offset=2)   # beets' own examples: "    - foo"
    return yaml


def _read(path: Path):
    """(round-trip data, newline style, raw text). Raises BeetsConfigMissing / BeetsConfigError."""
    try:
        with open(path, "r", encoding="utf-8", newline="") as f:
            raw = f.read()
    except FileNotFoundError:
        raise BeetsConfigMissing(f"{path} does not exist.")
    except OSError as e:
        raise BeetsConfigError(f"Couldn't read {path}: {e}") from e
    newline = "\r\n" if raw.count("\r\n") > raw.count("\n") - raw.count("\r\n") else "\n"
    try:
        data = _make_yaml().load(raw.replace("\r\n", "\n"))
    except Exception as e:  # noqa: BLE001 - ruamel raises several error types
        raise BeetsConfigError(f"{path} is not valid YAML: {e}") from e
    if data is None:
        data = CommentedMap()
    if not isinstance(data, dict):
        raise BeetsConfigError(f"{path} must contain a mapping at the top level.")
    return data, newline, raw


def _dump(data, newline: str) -> str:
    buf = io.StringIO()
    _make_yaml().dump(data, buf)
    return buf.getvalue().replace("\n", newline) if newline != "\n" else buf.getvalue()


# ---- plain data, secrets ---------------------------------------------------------------------
def to_plain(node: Any) -> Any:
    """JSON-safe copy of round-trip data (no ruamel types)."""
    if isinstance(node, dict):
        return {str(k): to_plain(v) for k, v in node.items()}
    if isinstance(node, (list, tuple)):
        return [to_plain(v) for v in node]
    if node is None or isinstance(node, (bool, int, float)):
        return node
    return str(node)


def _is_secret(key: Any, value: Any) -> bool:
    return isinstance(key, str) and bool(SECRET_KEY.search(key)) and isinstance(value, str) and value != ""


def mask_secrets(node: Any) -> Any:
    """In-place on round-trip data: secret values become MASK. Returns the same object."""
    if isinstance(node, dict):
        for k in list(node.keys()):
            v = node[k]
            if _is_secret(str(k), v):
                node[k] = MASK
            else:
                mask_secrets(v)
    elif isinstance(node, list):
        for item in node:
            mask_secrets(item)
    return node


def unmask(new: Any, old: Any, where: str = "") -> None:
    """In-place on `new`: every MASK takes the value `old` has at the same place. A MASK with no original is an error
    (it would otherwise be saved as the literal mask text)."""
    if isinstance(new, dict):
        for k in list(new.keys()):
            v = new[k]
            if v == MASK:
                original = old.get(k) if isinstance(old, dict) else None
                if not isinstance(original, str):
                    raise BeetsConfigError(f"'{where}{k}' is masked ({MASK}) but the file has no value to keep. Type the real value.")
                # ruamel keeps the quote style of the value it overwrites; clear it first so the secret
                # comes back exactly as the file had it (plain or quoted).
                new[k] = None
                new[k] = original
            else:
                unmask(v, old.get(k) if isinstance(old, dict) else None, f"{where}{k}.")
    elif isinstance(new, list):
        for i, item in enumerate(new):
            unmask(item, old[i] if isinstance(old, list) and i < len(old) else None, where)


# ---- guarded writing -------------------------------------------------------------------------
def _refuse_if_busy() -> None:
    snap = beets_lock.snapshot()
    if snap["busy"]:
        raise BeetsConfigBusy(f"beets is busy ({snap['kind']}). Change its settings when it finishes.")


def _backup(key: str, path: Path) -> Optional[Path]:
    if not path.exists():
        return None
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    dest = BACKUP_DIR / f"{key}_{time.strftime('%Y%m%d-%H%M%S')}_{path.name}"
    n = 1
    while dest.exists():
        n += 1
        dest = BACKUP_DIR / f"{key}_{time.strftime('%Y%m%d-%H%M%S')}-{n}_{path.name}"
    shutil.copy2(path, dest)
    olds = sorted(BACKUP_DIR.glob(f"{key}_*"), key=lambda p: p.stat().st_mtime, reverse=True)
    for stale in olds[KEEP_BACKUPS:]:
        try:
            stale.unlink()
        except OSError:
            pass
    return dest


def _atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
            f.write(text)
        os.replace(tmp, path)
    except OSError as e:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise BeetsConfigError(f"Couldn't write {path}: {e}") from e


def _validated(text: str, path: Path) -> None:
    """The text must parse back to a mapping, with a list for `plugins` when present."""
    try:
        check = _make_yaml().load(text.replace("\r\n", "\n"))
    except Exception as e:  # noqa: BLE001
        raise BeetsConfigError(f"The result for {path.name} is not valid YAML: {e}") from e
    if check is not None and not isinstance(check, dict):
        raise BeetsConfigError(f"{path.name} must be a mapping at the top level.")
    if isinstance(check, dict) and "plugins" in check and check["plugins"] is not None and not isinstance(check["plugins"], (list, str)):
        raise BeetsConfigError("'plugins' must be a list of plugin names.")


def edit_file(key: str, path: Path, mutate: Callable[[Any], Any], *, create: bool = False) -> dict:
    """Round-trip edit of one file under all the rules above. `mutate(data)` changes the data in place.
    Returns {path, changed, backup}. Writes nothing when the text did not change."""
    _refuse_if_busy()
    if path.exists() or not create:
        data, newline, raw = _read(path)
    else:
        data, newline, raw = CommentedMap(), "\n", ""
    mutate(data)
    text = _dump(data, newline)
    if text == raw.replace("\r\n", "\n") or text == raw:
        return {"path": str(path), "changed": False, "backup": None}
    _validated(text, path)
    backup = _backup(key, path)
    _atomic_write(path, text)
    return {"path": str(path), "changed": True, "backup": str(backup) if backup else None}


# ---- reading ---------------------------------------------------------------------------------
def read_profile(key: str, paths: Dict[str, Optional[Path]]) -> dict:
    path = paths.get(key)
    base = {"key": key, "label": PROFILE_LABELS.get(key, key), "path": str(path) if path else "", "exists": False,
            "data": None, "text": "", "mtime": None}
    if path is None or not path.exists():
        return base
    data, newline, _raw = _read(path)
    masked = mask_secrets(data)
    base.update(exists=True, data=to_plain(masked), text=_dump(masked, "\n"), mtime=path.stat().st_mtime)
    return base


def _sections_of(data: dict) -> Dict[str, Any]:
    """Comparable view of the shared parts of one config."""
    plain = to_plain(data)
    out: Dict[str, Any] = {k: plain.get(k) for k in SHARED_TOP_LEVEL if k != "plugins"}
    plugins = plain.get("plugins")
    plugins = [p for p in plugins] if isinstance(plugins, list) else ([plugins] if plugins else [])
    out["plugins"] = sorted(str(p) for p in plugins)
    for name in plugins:
        if name in plain:
            out[f"plugin:{name}"] = plain[name]
    return out


def drift(paths: Dict[str, Optional[Path]]) -> dict:
    """For each profile other than intake: the shared sections whose value differs from the intake config.
    Informational: a re-identify profile differs on purpose (fewer plugins, genre plugins off)."""
    loaded: Dict[str, dict] = {}
    for key in PROFILE_KEYS:
        path = paths.get(key)
        if path is not None and path.exists():
            try:
                loaded[key] = _sections_of(_read(path)[0])
            except BeetsConfigError:
                continue
    base = loaded.get("intake")
    result: Dict[str, List[str]] = {}
    if base is None:
        return result
    for key, sections in loaded.items():
        if key == "intake":
            continue
        names = set(base) | set(sections)
        result[key] = sorted(n for n in names if base.get(n) != sections.get(n))
    return result


def list_profiles(paths: Dict[str, Optional[Path]]) -> dict:
    profiles = []
    for key in PROFILE_KEYS:
        path = paths.get(key)
        profiles.append({"key": key, "label": PROFILE_LABELS[key], "path": str(path) if path else "",
                         "exists": bool(path and path.exists())})
    return {"profiles": profiles, "drift": drift(paths), "busy": beets_lock.snapshot(), "backup_dir": str(BACKUP_DIR)}


# ---- structured changes ----------------------------------------------------------------------
def _to_yaml_value(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(k): _to_yaml_value(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_to_yaml_value(v) for v in value]
    return value


def _apply_one(data: Any, change: dict) -> None:
    path = change.get("path")
    if not isinstance(path, list) or not path or not all(isinstance(p, str) and p for p in path):
        raise BeetsConfigError("Each change needs a non-empty 'path' list of keys.")
    node = data
    for key in path[:-1]:
        child = node.get(key)
        if not isinstance(child, dict):
            child = CommentedMap()
            node[key] = child
        node = child
    leaf = path[-1]
    if change.get("delete"):
        if leaf in node:
            del node[leaf]
        return
    if "add" in change or "remove" in change:
        # List edits that leave the other items alone, so "enable this plugin" in one profile never overwrites the
        # plugin list another profile keeps on purpose (the re-identify profile has fewer).
        current = node.get(leaf)
        if current is None or isinstance(current, str):
            current = CommentedSeq([current] if current else [])
            node[leaf] = current
        if not isinstance(current, list):
            raise BeetsConfigError(f"'{leaf}' is not a list, so items cannot be added or removed.")
        for item in change.get("remove") or []:
            while item in current:
                current.remove(item)
        for item in change.get("add") or []:
            if item not in current:
                current.append(item)
        return
    if "value" not in change:
        raise BeetsConfigError("A change needs 'value', 'delete', 'add' or 'remove'.")
    value = change["value"]
    if value == MASK:
        return                                  # an untouched secret: keep what the file has
    node[leaf] = _to_yaml_value(value)


def apply_changes(keys: Iterable[str], paths: Dict[str, Optional[Path]], changes: List[dict]) -> dict:
    """Apply the same change list to every profile in `keys`. All results are computed and validated before the
    first file is written. Returns {results: [{key, path, changed, backup} | {key, skipped}]}."""
    _refuse_if_busy()
    plan = []
    for key in dict.fromkeys(keys):
        path = paths.get(key)
        if path is None or not path.exists():
            plan.append((key, None, None, None))
            continue
        data, newline, raw = _read(path)
        for change in changes:
            _apply_one(data, change)
        text = _dump(data, newline)
        if text != raw and text != raw.replace("\r\n", "\n"):
            _validated(text, path)
            plan.append((key, path, text, raw))
        else:
            plan.append((key, path, None, raw))
    results = []
    for key, path, text, _raw in plan:
        if path is None:
            results.append({"key": key, "skipped": "no config file for this profile"})
        elif text is None:
            results.append({"key": key, "path": str(path), "changed": False, "backup": None})
        else:
            backup = _backup(key, path)
            _atomic_write(path, text)
            results.append({"key": key, "path": str(path), "changed": True, "backup": str(backup) if backup else None})
    return {"results": results}


def write_raw(key: str, paths: Dict[str, Optional[Path]], text: str) -> dict:
    """Replace a whole file with edited YAML text (from the raw editor). Masked secrets keep their stored value."""
    path = _path_for(key, paths)
    try:
        new = _make_yaml().load(text)
    except Exception as e:  # noqa: BLE001
        raise BeetsConfigError(f"Not valid YAML: {e}") from e
    if new is None:
        new = CommentedMap()
    if not isinstance(new, dict):
        raise BeetsConfigError("The file must be a mapping at the top level.")
    old = _read(path)[0] if path.exists() else {}
    unmask(new, old)
    return edit_file(key, path, lambda data: _replace_contents(data, new), create=True)


def _replace_contents(data: Any, new: Any) -> None:
    """Make `data` equal `new` while keeping `data`'s identity (edit_file dumps `data`)."""
    for k in list(data.keys()):
        del data[k]
    for k, v in new.items():
        data[k] = v
    if hasattr(new, "ca") and hasattr(data, "ca"):
        data.ca.comment = new.ca.comment
        data.ca.items.update(new.ca.items)


# ---- the library a profile points at ---------------------------------------------------------
def library_info(paths: Dict[str, Optional[Path]]) -> dict:
    """{directory, library, source}: the beets music directory and library database named in the re-identify config
    (or, when that has none, the Auto ID config). Both are required: Blackcoat never guesses where a library is."""
    for key in ("reid", "intake"):
        path = paths.get(key)
        if path is None or not path.exists():
            continue
        data = _read(path)[0]
        directory, library = data.get("directory"), data.get("library")
        if directory and library:
            return {"directory": os.path.expanduser(str(directory)), "library": os.path.expanduser(str(library)), "source": key}
    raise BeetsConfigError("The beets config does not name both `directory` and `library`. Set them in Settings > Beets.")


# ---- re-identify profile ---------------------------------------------------------------------
def create_reid(paths: Dict[str, Optional[Path]], target: Optional[Path] = None) -> Path:
    """Create the library re-identify config from the Auto ID config. Never overwrites an existing file."""
    source = _path_for("intake", paths)
    if not source.exists():
        raise BeetsConfigMissing(f"The Auto ID config {source} does not exist, so there is nothing to copy.")
    target = target or paths.get("reid") or (source.parent / "config_LibraryReid.yaml")
    if Path(target).exists():
        raise BeetsConfigError(f"{target} already exists. It was not changed.")
    _refuse_if_busy()
    data, newline, _raw = _read(source)

    imp = data.get("import")
    if not isinstance(imp, dict):
        imp = CommentedMap()
        data["import"] = imp
    for k, v in REID_IMPORT.items():
        imp[k] = v
    plugins = data.get("plugins")
    if isinstance(plugins, list):
        for name in REID_DROP_PLUGINS:
            while name in plugins:
                plugins.remove(name)
    for section, key, value in (("lastgenre", "auto", False), ("musicbrainz", "genres", False),
                                ("musicbrainz", "data_source_mismatch_penalty", 0.1), ("match", "strong_rec_thresh", 0.1)):
        node = data.get(section)
        if not isinstance(node, dict):
            node = CommentedMap()
            data[section] = node
        node[key] = value
    data.yaml_set_start_comment(
        "Library re-identify profile, created by Blackcoat from " + source.name + ".\n"
        "Retags files where they are (move/copy off), prompts instead of importing as-is, and leaves genres alone\n"
        "(lastgenre auto off, MusicBrainz genres off, no edit plugin).")
    text = _dump(data, newline)
    _validated(text, Path(target))
    _atomic_write(Path(target), text)
    return Path(target)


# ---- backups ---------------------------------------------------------------------------------
def list_backups(key: str) -> List[dict]:
    if key not in PROFILE_KEYS or not BACKUP_DIR.exists():
        return []
    files = sorted(BACKUP_DIR.glob(f"{key}_*"), key=lambda p: p.stat().st_mtime, reverse=True)
    return [{"name": p.name, "size": p.stat().st_size, "mtime": p.stat().st_mtime} for p in files]


def restore_backup(key: str, paths: Dict[str, Optional[Path]], name: str) -> dict:
    path = _path_for(key, paths)
    if "/" in name or "\\" in name or not name.startswith(key + "_"):
        raise BeetsConfigError("Not a backup of this profile.")
    src = BACKUP_DIR / name
    if not src.is_file():
        raise BeetsConfigMissing(f"Backup {name} does not exist.")
    _refuse_if_busy()
    backup = _backup(key, path) if path.exists() else None
    _atomic_write(path, src.read_bytes().decode("utf-8"))
    return {"path": str(path), "changed": True, "backup": str(backup) if backup else None}


# ---- the genre ignorelist (the older, single-purpose feature) --------------------------------
def add_to_global_ignorelist(genre_names: List[str], path: Optional[Path] = None) -> dict:
    """Add names to lastgenre.ignorelist.'*' (deduped case-insensitively). `path` is the Auto ID config; when None
    it is autodetected. Same guarded writer as everything else (backup, busy check, round-trip)."""
    path = path or find_config_path()
    if path is None:
        raise BeetsConfigError("Couldn't find a beets config.yaml (checked $BEETSDIR and the default beets config "
                               "location). Set the Auto ID config in the Beets tab.")
    outcome = {"added": [], "already_present": []}

    def mutate(data: Any) -> None:
        lastgenre = data.get("lastgenre")
        if not isinstance(lastgenre, dict):
            lastgenre = CommentedMap()
            data["lastgenre"] = lastgenre
        ignorelist = lastgenre.get("ignorelist")
        if not isinstance(ignorelist, dict):
            ignorelist = CommentedMap()
            lastgenre["ignorelist"] = ignorelist
        existing_key = next((k for k in ignorelist.keys() if str(k) == "*"), None)
        if existing_key is None:
            existing_key = SingleQuotedScalarString("*")
            ignorelist[existing_key] = CommentedSeq()
        genre_list = ignorelist[existing_key]
        if genre_list is None:
            genre_list = CommentedSeq()
            ignorelist[existing_key] = genre_list
        seen = {str(g).lower() for g in genre_list}
        for name in genre_names:
            if name.lower() in seen:
                outcome["already_present"].append(name)
            else:
                genre_list.append(name)
                seen.add(name.lower())
                outcome["added"].append(name)

    info = edit_file("intake", path, mutate)
    return {"path": info["path"], "added": outcome["added"], "already_present": outcome["already_present"]}
