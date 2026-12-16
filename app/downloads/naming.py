"""Artist and album names for a download, worked out from what YouTube reports.

Gotchas this exists for:
- YouTube Music's auto-generated artist channels are called "Artist - Topic". yt-dlp reports that as the uploader of
  every track, so using it raw tags the album "Artist - Topic" and names the folder "Artist - Topic - Album".
- Release playlists are titled "Album - Name", "Single - Name" or "EP - Name"; the prefix is not part of the name.
- Some playlists are titled "Artist - Album": the artist must not appear twice in the folder name.
"""
from __future__ import annotations

import re

_DASHES = "-\u2013\u2014"
_TOPIC = re.compile(rf"\s*[{_DASHES}]\s*Topic\s*$", re.IGNORECASE)
_RELEASE_PREFIX = re.compile(rf"^(?:Album|Single|EP)\s*[{_DASHES}:]\s+", re.IGNORECASE)
_BAD_FILENAME_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def clean_artist(name: str) -> str:
    """"Daft Punk - Topic" -> "Daft Punk"."""
    name = re.sub(r"\s+", " ", (name or "")).strip()
    while True:
        stripped = _TOPIC.sub("", name).strip()
        if stripped == name:
            return name
        name = stripped


def clean_album(title: str) -> str:
    """"Album - Discovery" -> "Discovery"."""
    return _RELEASE_PREFIX.sub("", re.sub(r"\s+", " ", (title or "")).strip(), count=1).strip()


def _first(*values) -> str:
    for v in values:
        if isinstance(v, str) and v.strip():
            return v.strip()
    return ""


def _artists_of(info: dict) -> str:
    """The artist YouTube Music reports for a track ("artist", or the joined "artists" list), cleaned."""
    artists = info.get("artists")
    joined = ", ".join(a for a in artists if isinstance(a, str) and a.strip()) if isinstance(artists, list) else ""
    return clean_artist(_first(info.get("artist"), joined, info.get("creator")))


def uploader_of(info: dict) -> str:
    return clean_artist(_first(info.get("uploader"), info.get("channel"), info.get("uploader_id")))


def guess(info: dict) -> dict:
    """{artist, album, kind, raw_artist, raw_album} for a flat yt-dlp result (a playlist or one video)."""
    entries = [e for e in (info.get("entries") or []) if isinstance(e, dict)]
    is_playlist = bool(entries) or info.get("_type") == "playlist"
    raw_album = _first(info.get("title"))
    if is_playlist:
        raw_artist = _first(info.get("uploader"), info.get("channel"), info.get("uploader_id"),
                            *(_first(entries[0].get("uploader"), entries[0].get("channel"), entries[0].get("uploader_id")),) if entries else ())
        artist = clean_artist(raw_artist)
        album = clean_album(raw_album)
    else:
        raw_artist = _first(info.get("artist"), info.get("uploader"), info.get("channel"), info.get("uploader_id"))
        artist = _artists_of(info) or uploader_of(info)
        album = clean_album(_first(info.get("album"), raw_album))

    if artist and album.lower().startswith(artist.lower() + " - "):
        album = album[len(artist) + 3:].strip()          # "Artist - Album" playlist title
    elif not artist and " - " in album:
        artist, album = (p.strip() for p in album.split(" - ", 1))
    return {"artist": artist, "album": album, "kind": "playlist" if is_playlist else "track",
            "raw_artist": raw_artist, "raw_album": raw_album}


def track_artist(info: dict, fallback: str) -> str:
    """The artist of one downloaded track: what YouTube Music reports for it, else the album artist."""
    return _artists_of(info) or fallback


def safe_name(text: str) -> str:
    """A folder name: no characters Windows refuses, no trailing dots or spaces."""
    cleaned = _BAD_FILENAME_CHARS.sub("_", re.sub(r"\s+", " ", text or "")).strip(" .")
    return cleaned or "Unknown"


def folder_name(artist: str, album: str) -> str:
    return safe_name(f"{artist} - {album}" if artist and album else artist or album)


def outtmpl_escape(text: str) -> str:
    """yt-dlp output templates treat % as special."""
    return text.replace("%", "%%")
