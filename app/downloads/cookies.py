"""The YouTube login that lets yt-dlp download age-restricted tracks.

The login is used only as a second attempt: a download or preview runs without it first, and repeats with it only for
the tracks YouTube refused for age or sign-in (see job_manager.py). A login that is sent with every request can be
rejected by YouTube ("The page needs to be reloaded") even for tracks that need none, and heavy use of an account
through yt-dlp risks a ban.

Three sources, chosen in Settings > Downloads (`cookie_mode`):
- auto (default): the most recently used Firefox-family profile that is signed in to YouTube, else the uploaded
  cookies.txt, else the legacy app/cookies.txt, else nothing.
- browser: one named browser, optionally one profile (a name or a folder).
- file: a Netscape cookies.txt saved from the app (Settings > Downloads), kept in the data folder.
- off.

Why Firefox and Waterfox first: Firefox keeps cookies unencrypted in `cookies.sqlite`, so the app can read it while
the browser is open, tell whether a profile is signed in to YouTube, and yt-dlp can load it. yt-dlp has no
"waterfox" browser, but its Firefox reader accepts a profile folder, and Waterfox uses the same format, so Waterfox,
LibreWolf, Floorp and Zen are passed to it as "firefox" with the profile path. Chromium-based browsers are only
available by name; on Windows they encrypt cookies so that only the browser can read them (app-bound encryption),
so expect those to fail there.
"""
from __future__ import annotations

import os
import re
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from typing import List, Optional

from . import settings
from .config import DATA_DIR

COOKIE_FILE = os.path.join(DATA_DIR, "cookies.txt")
LEGACY_COOKIE_FILE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "cookies.txt"))
MAX_FILE_BYTES = 2_000_000
LOGIN_COOKIES = {"SAPISID", "__Secure-3PSID", "__Secure-1PSID", "LOGIN_INFO"}
FIREFOX_FAMILY = {"firefox": "Firefox", "waterfox": "Waterfox", "librewolf": "LibreWolf", "floorp": "Floorp", "zen": "Zen"}
CHROMIUM_FAMILY = {"chrome": "Chrome", "chromium": "Chromium", "brave": "Brave", "edge": "Edge", "opera": "Opera", "vivaldi": "Vivaldi", "whale": "Whale"}
BROWSERS = {**FIREFOX_FAMILY, **CHROMIUM_FAMILY}
AGE_PATTERNS = ("confirm your age", "age-restricted", "age restricted", "inappropriate for some users", "sign in to confirm")
RELOAD_PATTERN = "needs to be reloaded"
_VIDEO_ID = re.compile(r"\[youtube(?::\w+)?\]\s+([\w-]{11})\b")
_PROFILE_TTL = 60.0
_lock = threading.Lock()
_profiles_cache: tuple = (0.0, [])


# ── profiles ────────────────────────────────────────────────────────
def profile_roots() -> dict:
    """browser -> folders that hold its profiles on this machine (only those that exist are used)."""
    home = os.path.expanduser("~")
    roots = {}
    if sys.platform.startswith("win"):
        appdata = os.environ.get("APPDATA") or os.path.join(home, "AppData", "Roaming")
        roots = {
            "firefox": [os.path.join(appdata, "Mozilla", "Firefox", "Profiles")],
            "waterfox": [os.path.join(appdata, "Waterfox", "Profiles")],
            "librewolf": [os.path.join(appdata, "librewolf", "Profiles")],
            "floorp": [os.path.join(appdata, "Floorp", "Profiles")],
            "zen": [os.path.join(appdata, "zen", "Profiles")],
        }
    elif sys.platform == "darwin":
        support = os.path.join(home, "Library", "Application Support")
        roots = {
            "firefox": [os.path.join(support, "Firefox", "Profiles")],
            "waterfox": [os.path.join(support, "Waterfox", "Profiles")],
            "librewolf": [os.path.join(support, "LibreWolf", "Profiles")],
            "floorp": [os.path.join(support, "Floorp", "Profiles")],
            "zen": [os.path.join(support, "zen", "Profiles")],
        }
    else:
        roots = {
            "firefox": [os.path.join(home, ".mozilla", "firefox"), os.path.join(home, "snap", "firefox", "common", ".mozilla", "firefox"),
                        os.path.join(home, ".var", "app", "org.mozilla.firefox", ".mozilla", "firefox")],
            "waterfox": [os.path.join(home, ".waterfox"), os.path.join(home, ".var", "app", "net.waterfox.waterfox", ".waterfox")],
            "librewolf": [os.path.join(home, ".librewolf")],
            "floorp": [os.path.join(home, ".floorp")],
            "zen": [os.path.join(home, ".zen")],
        }
    return roots


def youtube_login(profile_dir: str) -> Optional[bool]:
    """True when the profile holds a YouTube login cookie, False when it does not, None when it cannot be read.
    The database is copied first (with its write-ahead log): the browser may be running and has it open."""
    db = os.path.join(profile_dir, "cookies.sqlite")
    tmp = tempfile.mkdtemp(prefix="gm-cookies-")
    try:
        for suffix in ("", "-wal", "-shm"):
            if os.path.exists(db + suffix):
                shutil.copy2(db + suffix, os.path.join(tmp, "cookies.sqlite" + suffix))
        con = sqlite3.connect(os.path.join(tmp, "cookies.sqlite"))
        try:
            marks = ",".join("?" for _ in LOGIN_COOKIES)
            row = con.execute(f"SELECT 1 FROM moz_cookies WHERE host LIKE '%youtube.com' AND name IN ({marks}) LIMIT 1", tuple(LOGIN_COOKIES)).fetchone()
        finally:
            con.close()
        return row is not None
    except (OSError, sqlite3.Error):
        return None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def discover_profiles(refresh: bool = False) -> List[dict]:
    """Firefox-family profiles on this machine, newest cookie database first:
    {id, browser, label, name, path, modified, logged_in}. Cached for a minute (reading each database costs a copy)."""
    global _profiles_cache
    with _lock:
        if not refresh and time.monotonic() - _profiles_cache[0] < _PROFILE_TTL:
            return list(_profiles_cache[1])
    found: List[dict] = []
    for browser, folders in profile_roots().items():
        seen = set()
        for root in folders:
            if not os.path.isdir(root):
                continue
            try:
                names = sorted(os.listdir(root))
            except OSError:
                continue
            for name in names:
                path = os.path.join(root, name)
                db = os.path.join(path, "cookies.sqlite")
                if path in seen or not os.path.isfile(db):
                    continue
                seen.add(path)
                try:
                    modified = os.path.getmtime(db)
                except OSError:
                    modified = 0.0
                found.append({"id": f"{browser}:{path}", "browser": browser, "label": FIREFOX_FAMILY[browser], "name": name, "path": path,
                              "modified": modified, "logged_in": youtube_login(path)})
    found.sort(key=lambda p: -p["modified"])
    with _lock:
        _profiles_cache = (time.monotonic(), found)
    return list(found)


# ── the uploaded cookies.txt ────────────────────────────────────────
def parse_cookie_text(text: str) -> dict:
    """Checks a Netscape cookies.txt. Returns {text (normalised), cookies, youtube, login} or raises ValueError."""
    if len(text.encode("utf-8", "ignore")) > MAX_FILE_BYTES:
        raise ValueError("That file is too large to be a cookies.txt.")
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    total = youtube = 0
    login = False
    for line in lines:
        raw = line.strip()
        if not raw or (raw.startswith("#") and not raw.startswith("#HttpOnly_")):
            continue
        fields = raw.split("\t")
        if len(fields) != 7:
            continue
        total += 1
        domain = fields[0].replace("#HttpOnly_", "")
        if "youtube.com" in domain:
            youtube += 1
            login = login or fields[5] in LOGIN_COOKIES
    if not total:
        raise ValueError("No cookies found. Export them in the Netscape cookies.txt format (tab-separated, 7 fields per line).")
    if not youtube:
        raise ValueError("The file has no youtube.com cookies. Export it while on youtube.com, signed in.")
    body = "\n".join(lines).strip("\n")
    if not body.splitlines()[0].startswith("# Netscape HTTP Cookie File") and not body.splitlines()[0].startswith("# HTTP Cookie File"):
        body = "# Netscape HTTP Cookie File\n" + body
    return {"text": body + "\n", "cookies": total, "youtube": youtube, "login": login}


def save_cookie_file(text: str) -> dict:
    info = parse_cookie_text(text)
    os.makedirs(os.path.dirname(COOKIE_FILE), exist_ok=True)
    tmp = COOKIE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(info["text"])
    try:
        os.chmod(tmp, 0o600)                 # it is a login: owner only (no effect on Windows)
    except OSError:
        pass
    os.replace(tmp, COOKIE_FILE)
    return file_status()


def delete_cookie_file() -> dict:
    try:
        os.remove(COOKIE_FILE)
    except FileNotFoundError:
        pass
    return file_status()


def file_status() -> dict:
    """{present, path, updated, youtube, login, legacy}: the uploaded file, and whether the old app/cookies.txt exists."""
    out = {"present": False, "path": COOKIE_FILE, "updated": "", "youtube": 0, "login": False, "legacy": os.path.isfile(LEGACY_COOKIE_FILE)}
    if os.path.isfile(COOKIE_FILE):
        try:
            with open(COOKIE_FILE, "r", encoding="utf-8", errors="replace") as f:
                info = parse_cookie_text(f.read())
            out.update({"present": True, "youtube": info["youtube"], "login": info["login"],
                        "updated": datetime.fromtimestamp(os.path.getmtime(COOKIE_FILE), timezone.utc).isoformat(timespec="seconds")})
        except (OSError, ValueError):
            out["present"] = True
    return out


# ── choosing the source ─────────────────────────────────────────────
def _browser_spec(browser: str, profile: str) -> tuple:
    """yt-dlp's `cookiesfrombrowser` tuple. Firefox-family browsers go through its Firefox reader with a folder."""
    if browser in FIREFOX_FAMILY:
        return ("firefox", profile or None, None, None)
    return (browser, profile or None, None, None)


def _label(browser: str, profile: str) -> str:
    name = BROWSERS.get(browser, browser)
    if not profile:
        return name
    folder = os.path.basename(profile.rstrip("/\\"))
    return f"{name} ({folder})"


def resolve() -> dict:
    """What downloads use now: {kind: 'browser'|'file'|'none', label, opts, browser, profile}. `opts` is merged into
    the yt-dlp options. Never raises."""
    s = settings.get_cookie_settings()
    none = {"kind": "none", "label": "", "opts": {}, "browser": "", "profile": ""}

    def from_file() -> Optional[dict]:
        for path, label in ((COOKIE_FILE, "cookies.txt (uploaded)"), (LEGACY_COOKIE_FILE, "cookies.txt (app folder)")):
            if os.path.isfile(path):
                return {"kind": "file", "label": label, "opts": {"cookiefile": path}, "browser": "", "profile": ""}
        return None

    mode = s["cookie_mode"]
    if mode == "off":
        return none
    if mode == "file":
        return from_file() or none
    if mode == "browser":
        browser, profile = s["cookie_browser"], s["cookie_profile"]
        if browser in FIREFOX_FAMILY and not profile and browser != "firefox":
            best = next((p for p in discover_profiles() if p["browser"] == browser), None)
            profile = best["path"] if best else ""
            if not best:
                return none               # yt-dlp cannot find a Waterfox profile by itself
        if browser not in BROWSERS:
            return none
        return {"kind": "browser", "label": _label(browser, profile), "opts": {"cookiesfrombrowser": _browser_spec(browser, profile)},
                "browser": browser, "profile": profile}
    # auto
    signed_in = [p for p in discover_profiles() if p["logged_in"]]
    if signed_in:
        p = signed_in[0]
        return {"kind": "browser", "label": _label(p["browser"], p["path"]), "opts": {"cookiesfrombrowser": _browser_spec(p["browser"], p["path"])},
                "browser": p["browser"], "profile": p["path"]}
    return from_file() or none


def is_age_error(message: str) -> bool:
    low = (message or "").lower()
    return any(p in low for p in AGE_PATTERNS)


def age_video_id(message: str) -> Optional[str]:
    """The YouTube video id named in a yt-dlp error line ("ERROR: [youtube] abc123DEF45: Sign in ..."), else None."""
    m = _VIDEO_ID.search(message or "")
    return m.group(1) if m else None


def age_hint(message: str, resolved: dict) -> str:
    """A sentence to add to a failed job's message when YouTube refused it for age or sign-in, or rejected the login."""
    low = (message or "").lower()
    rejected = RELOAD_PATTERN in low
    if not (is_age_error(message) or rejected):
        return ""
    if resolved["kind"] == "none":
        if rejected:
            return ""
        if settings.get_cookie_settings()["cookie_mode"] == "off":
            return " The YouTube login is turned off: see Settings > Downloads > YouTube login."
        return " No YouTube login is set up: see Settings > Downloads > YouTube login."
    if rejected:
        return (f" YouTube rejected the cookies from {resolved['label']}: it rotates the cookies of a browser session that stays open. "
                "Export a fresh cookies.txt from a private window, or sign in again, then retry.")
    return f" YouTube still wanted a login: the cookies from {resolved['label']} may have expired. Sign in to YouTube there and try again."


def test_source() -> dict:
    """Loads the current source the way a download does (no network) and reports whether it holds a YouTube login."""
    r = resolve()
    if r["kind"] == "none":
        return {"ok": False, "source": "", "cookies": 0, "logged_in": False,
                "error": "No cookie source is available. Sign in to YouTube in Firefox or Waterfox, or upload a cookies.txt."}
    try:
        import yt_dlp
        jar = yt_dlp.YoutubeDL({**r["opts"], "quiet": True, "no_warnings": True}).cookiejar
        names = [c.name for c in jar if "youtube.com" in (c.domain or "")]
    except Exception as e:  # noqa: BLE001 - yt-dlp raises its own types for an unreadable browser database
        return {"ok": False, "source": r["label"], "cookies": 0, "logged_in": False, "error": str(e).replace("ERROR: ", "")[:300]}
    logged_in = bool(set(names) & LOGIN_COOKIES)
    error = "" if logged_in else (f"Read {len(names)} YouTube cookies from {r['label']}, but none is a login. Sign in to YouTube there." if names
                                  else f"{r['label']} has no YouTube cookies. Sign in to YouTube there.")
    return {"ok": logged_in, "source": r["label"], "cookies": len(names), "logged_in": logged_in, "error": error}
