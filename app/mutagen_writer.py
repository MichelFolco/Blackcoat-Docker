"""
Commit pipeline for staged genre changes — writes directly via mutagen, no
beets subprocess call anywhere in this module (unlike the old
beets_writer.py, which shelled out to `beet modify` and let beets own both
the tag write and its own library.db update in one step).

Per MIGRATION_PLAN.md §2: Navidrome is a read cache/index, never the write
target. This module writes ONLY to the audio files themselves. It does NOT
touch Navidrome's database and does NOT call Navidrome's API to push an
edit — the existing best-effort Navidrome auto-scan trigger (already
decoupled, unchanged, wired in routes/commit.py in Phase 4) is what makes
Navidrome notice the edit afterward.

Format-aware multi-value genre writing, verified against real round-tripped
files before writing this code (not assumed — see the test session that
produced this module for the verification transcript):
  - MP3: raw `mutagen.id3.ID3` (not EasyID3, which flattens genre to a
    single string) — `TCON` frame with `text=<list>`, saved with
    `v2_version=4` unconditionally. This both writes a genuinely
    multi-valued TCON (confirmed via fresh-reload round-trip: 3 genres in,
    3 genres out, not a delimited single string) and upgrades any
    ID3v2.3 file to v2.4 on every edit (confirmed: a v2.3-tagged file's
    version changed from (2,3,0) to (2,4,0) after a single write here).
  - FLAC / OGG Vorbis: native Vorbis comments already support repeated
    `GENRE` fields as a list via mutagen's dict-of-lists interface —
    confirmed via fresh-reload round-trip on FLAC.
  - MP4/M4A: `\xa9gen` atom — confirmed via fresh-reload round-trip that
    mutagen's MP4Tags genuinely supports a list here (3 genres in, 3
    genres out as a real list), NOT single-value-only as the Phase 2
    checklist flagged as needing confirmation before assuming parity with
    ID3/Vorbis. Parity confirmed; no special-casing needed for MP4.

Editable-tags feature (title/artist/album/etc., added after Phase 5):
unlike genre, these are all plain single-value text fields, so they're
written through mutagen's format-agnostic "easy" tag interface
(`mutagen.File(path, easy=True)`) rather than needing per-format list
handling — the same interface navidrome_reader.get_track_details() already
reads from, so read/write use identical key names. Deliberately scoped to
a fixed allowlist of fields common to EasyID3/FLAC/OggVorbis/EasyMP4 (see
EDITABLE_TAG_KEYS below) — NOT Genre (has its own staged add/remove commit
flow above, don't collide with it) and NOT Comments (ID3's COMM frame is a
composite key (description+language), not a simple text frame — EasyID3
doesn't expose it by default, and registering it naively risks writing to
the wrong sub-frame or clobbering an existing one; left read-only/out of
scope rather than getting this subtly wrong).

MP4 caveat (same class of issue already flagged for get_track_details's
Advanced section): EasyMP4's key set is smaller than EasyID3's/FLAC's/
OggVorbis's — confirmed via mutagen's own EasyMP4Tags.Get dict that it has
no 'composer', 'organization' (label), or 'catalognumber' keys. Rather than
hiding those fields for .m4a in the API response, write_tags() attempts
them and reports a clear per-field error if unsupported, so the frontend
can surface exactly which field failed and why instead of a silent no-op.
"""
from __future__ import annotations

import shutil
from pathlib import Path
from typing import Dict, List

import mutagen
from mutagen.flac import FLAC
from mutagen.id3 import ID3, TCON
from mutagen.id3 import ID3NoHeaderError
from mutagen.mp4 import MP4
from mutagen.oggvorbis import OggVorbis

from .genre_utils import merge_genres


class MutagenWriteError(Exception):
    pass


# ---------------------------------------------------------------------------
# Path resolution / backup — ported from beets_writer.py largely unchanged
# (per Phase 2 checklist: "not beets-specific"), with one documented
# overlap worth knowing about below.
# ---------------------------------------------------------------------------


def _relative_backup_path(file_path: str, music_root: str) -> Path:
    try:
        rel = Path(file_path).relative_to(Path(music_root))
    except ValueError:
        # File isn't under the configured music root — fall back to just the filename
        # so we still get a backup rather than failing the whole operation.
        rel = Path(Path(file_path).name)
    return rel


def resolve_source_path(file_path: str, music_root: str) -> Path:
    """Defensive fallback for a not-yet-absolute path. Ported from
    beets_writer.py, where it handled beets library.db occasionally storing
    a relative path. In this app's Phase 4 wiring, callers are expected to
    pass an ALREADY-RESOLVED absolute path — the one
    navidrome_reader.get_track_path() produces, which already does the
    music_root join with the slash-normalization navidrome_reader._resolve_path
    needed (Navidrome stores forward-slash-relative paths even on Windows;
    see navidrome_reader.py for why that mattered). This function's simpler
    `Path(music_root) / p` join doesn't do that normalization — it works
    fine for the forward-slash paths Navidrome actually produces (pathlib
    on Windows accepts forward slashes in a joined path fine), but it's not
    doing the same defensive work navidrome_reader does. Kept as a fallback
    for the case of an already-resolved absolute path being passed straight
    through unchanged; not intended to be the primary path-resolution
    mechanism going forward.
    """
    p = Path(file_path)
    if p.is_absolute():
        return p
    return Path(music_root) / p


def backup_file(file_path: str, music_root: str, backup_root: str) -> str:
    """Copy the original file into backup_root, mirroring its folder structure.
    Skips the copy if a backup already exists there (first backup wins —
    we never want a backup to itself be overwritten by an already-edited file).
    """
    src = resolve_source_path(file_path, music_root)
    if not src.exists():
        if src != Path(file_path):
            raise MutagenWriteError(
                f"Source file not found: {file_path} (resolved against music root to {src})"
            )
        raise MutagenWriteError(f"Source file not found: {file_path}")

    rel = _relative_backup_path(str(src), music_root)
    dest = Path(backup_root) / rel
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)
    return str(dest)


# ---------------------------------------------------------------------------
# Format-aware genre writing
# ---------------------------------------------------------------------------


def _write_genres_mp3(path: str, genres: List[str]) -> None:
    try:
        audio = ID3(path)
    except ID3NoHeaderError:
        audio = ID3()
    audio.setall("TCON", [TCON(encoding=3, text=genres)])
    audio.save(path, v2_version=4)


def _write_genres_flac(path: str, genres: List[str]) -> None:
    audio = FLAC(path)
    audio["genre"] = genres
    audio.save()


def _write_genres_ogg(path: str, genres: List[str]) -> None:
    audio = OggVorbis(path)
    audio["genre"] = genres
    audio.save()


def _write_genres_mp4(path: str, genres: List[str]) -> None:
    audio = MP4(path)
    audio["\xa9gen"] = genres
    audio.save()


_WRITERS = {
    ".mp3": _write_genres_mp3,
    ".flac": _write_genres_flac,
    ".ogg": _write_genres_ogg,
    ".oga": _write_genres_ogg,
    ".m4a": _write_genres_mp4,
    ".mp4": _write_genres_mp4,
}


def read_genres(path: str) -> List[str]:
    """The genres currently stored in the file, read straight from its tags (not from Navidrome's cache).
    Unsupported formats and unreadable files raise MutagenWriteError."""
    ext = Path(path).suffix.lower()
    try:
        if ext == ".mp3":
            try:
                frames = ID3(path).getall("TCON")
            except ID3NoHeaderError:
                return []
            return [str(g).strip() for f in frames for g in f.text if str(g).strip()]
        if ext == ".flac":
            audio = FLAC(path)
        elif ext in (".ogg", ".oga"):
            audio = OggVorbis(path)
        elif ext in (".m4a", ".mp4"):
            return [str(g).strip() for g in (MP4(path).get("\xa9gen") or []) if str(g).strip()]
        else:
            raise MutagenWriteError(f"Unsupported file format for genre reading: {ext or '(no extension)'}")
        return [str(g).strip() for g in (audio.get("genre") or []) if str(g).strip()]
    except MutagenWriteError:
        raise
    except Exception as e:  # noqa: BLE001
        raise MutagenWriteError(f"mutagen failed to read genres from {path}: {e}") from e


def write_genres(path: str, genres: List[str]) -> None:
    """Dispatch to the right format-specific writer based on file extension."""
    ext = Path(path).suffix.lower()
    writer = _WRITERS.get(ext)
    if writer is None:
        raise MutagenWriteError(f"Unsupported file format for genre writing: {ext or '(no extension)'}")
    try:
        writer(path, genres)
    except MutagenWriteError:
        raise
    except Exception as e:  # noqa: BLE001 - any mutagen-internal failure becomes a clear write error
        raise MutagenWriteError(f"mutagen failed to write genres to {path}: {e}") from e


# ---------------------------------------------------------------------------
# commit_track — same "never raises, returns a result dict" contract as
# beets_writer.py's version, for partial-failure batch reporting.
# ---------------------------------------------------------------------------


def commit_track(
    track: dict,
    adds: List[str],
    removes: List[str],
    music_root: str,
    backup_root: str,
) -> dict:
    """Backs up, computes the new genre list, and writes it via mutagen for a
    single track. Returns a result dict — never raises, so a batch commit
    can report partial failure.

    Signature dropped `db_path` (present in beets_writer.commit_track) since
    there's no beets library.db to update anymore — Navidrome finds out
    about the edit via its own rescan, triggered separately (unchanged
    logic, wired in routes/commit.py in Phase 4), not by anything this
    function does.
    """
    track_id = track["id"]
    try:
        new_genres = merge_genres(track["genres"], adds, removes)

        src = resolve_source_path(track["path"], music_root)
        if not src.exists():
            raise MutagenWriteError(
                f"Source file not found: {track['path']} (resolved to {src})"
            )

        backup_file(str(src), music_root, backup_root)
        write_genres(str(src), new_genres)

        return {"id": track_id, "success": True, "genres": new_genres}
    except MutagenWriteError as e:
        return {"id": track_id, "success": False, "error": str(e)}
    except Exception as e:  # noqa: BLE001
        return {"id": track_id, "success": False, "error": f"Unexpected error: {e}"}


# ---------------------------------------------------------------------------
# Editable text tags (title/artist/album/etc.) — separate from genre above.
# Written via mutagen's format-agnostic "easy" interface since these are
# all plain single-value text fields, unlike genre's list semantics.
# ---------------------------------------------------------------------------

# Fixed allowlist: (easy-tag key, display label), in the order the details
# panel shows them. Deliberately excludes Genre (own staged commit flow)
# and Comments (ID3 COMM composite-key issue — see module docstring).
EDITABLE_TAG_FIELDS = [
    ("title", "Title"),
    ("artist", "Artist"),
    ("albumartist", "Album artist"),
    ("album", "Album"),
    ("date", "Year"),
    ("tracknumber", "Track"),
    ("discnumber", "Disc"),
    ("composer", "Composer"),
    ("organization", "Label"),
    ("catalognumber", "Catalog #"),
]
EDITABLE_TAG_KEYS = {key for key, _label in EDITABLE_TAG_FIELDS}


def write_tags(path: str, updates: Dict[str, str]) -> Dict[str, object]:
    """Writes a set of text-tag edits via mutagen's easy interface.

    Returns {field_key: True} for each field written successfully, or
    {field_key: "error message"} for one that failed — most commonly an
    MP4 file rejecting a key EasyMP4 doesn't support (see module
    docstring). This never raises for a per-field failure, so a batch of
    edits can partially succeed and report exactly which fields didn't
    stick, rather than the whole save silently doing nothing.

    An empty string clears the tag (deletes the key) rather than writing
    an empty value, since a blank field in the edit form more naturally
    means "remove this" than "set to empty string".
    """
    try:
        audio = mutagen.File(path, easy=True)
    except Exception as e:  # noqa: BLE001
        raise MutagenWriteError(f"mutagen could not open {path}: {e}") from e
    if audio is None:
        raise MutagenWriteError(f"mutagen could not read: {path}")
    if audio.tags is None:
        audio.add_tags()

    results: Dict[str, object] = {}
    for key, value in updates.items():
        try:
            if value:
                audio.tags[key] = [value]
            elif key in audio.tags:
                del audio.tags[key]
            results[key] = True
        except Exception as e:  # noqa: BLE001 - format doesn't support this key, or another mutagen-internal failure
            results[key] = str(e)

    try:
        audio.save()
    except Exception as e:  # noqa: BLE001
        raise MutagenWriteError(f"mutagen failed to save {path}: {e}") from e

    return results


def commit_track_edits(
    track: dict,
    adds: List[str],
    removes: List[str],
    tag_updates: Dict[str, str],
    music_root: str,
    backup_root: str,
) -> dict:
    """Apply staged genre and single-value tag edits to one file.

    The frontend stages everything first; this function is called only by the
    explicit Commit action. A single backup is made for the whole edit set.
    """
    track_id = track["id"]
    try:
        src = resolve_source_path(track["path"], music_root)
        if not src.exists():
            raise MutagenWriteError(
                f"Source file not found: {track['path']} (resolved to {src})"
            )

        backup_file(str(src), music_root, backup_root)
        result = {"id": track_id, "success": True}

        if adds or removes:
            new_genres = merge_genres(track["genres"], adds, removes)
            write_genres(str(src), new_genres)
            result["genres"] = new_genres

        if tag_updates:
            tag_results = write_tags(str(src), tag_updates)
            result["results"] = tag_results
            failed = {k: v for k, v in tag_results.items() if v is not True}
            if failed:
                result["success"] = False
                result["tag_errors"] = failed

        return result
    except MutagenWriteError as e:
        return {"id": track_id, "success": False, "error": str(e)}
    except Exception as e:  # noqa: BLE001
        return {"id": track_id, "success": False, "error": f"Unexpected error: {e}"}


def commit_tag_edits(
    track: dict,
    updates: Dict[str, str],
    music_root: str,
    backup_root: str,
) -> dict:
    """Backs up, then writes text-tag edits via mutagen for a single track.
    Same "never raises" contract as commit_track — returns a result dict
    with per-field success/failure so the caller can report partial
    success rather than an all-or-nothing failure.
    """
    track_id = track["id"]
    try:
        src = resolve_source_path(track["path"], music_root)
        if not src.exists():
            raise MutagenWriteError(
                f"Source file not found: {track['path']} (resolved to {src})"
            )

        backup_file(str(src), music_root, backup_root)
        results = write_tags(str(src), updates)

        failed = {k: v for k, v in results.items() if v is not True}
        return {"id": track_id, "success": not failed, "results": results}
    except MutagenWriteError as e:
        return {"id": track_id, "success": False, "error": str(e)}
    except Exception as e:  # noqa: BLE001
        return {"id": track_id, "success": False, "error": f"Unexpected error: {e}"}
