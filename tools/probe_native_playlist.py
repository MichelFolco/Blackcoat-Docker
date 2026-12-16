"""
tools/probe_native_playlist.py - find out how YOUR Navidrome handles smart playlists.

Run from the project folder (Navidrome must be running, config.json must hold its URL, user and password):
    python tools/probe_native_playlist.py
Optional overrides if the automatic sample picks are unsuitable:
    --genre "Rock"  --album-artist "Name"  --artist "Name"  --folder "Artist/Album"  --no-db

What it does (Smart Playlists plan, Part A - docs/SMART_PLAYLISTS.md section 9):
  1. Reads the server version and a few sample values (a genre, an album artist, a track artist, a file path).
  2. Logs in to Navidrome's native REST API and works out which header carries the token.
  3. Creates ONE throwaway playlist named "__gm_probe__" and feeds it a series of smart-playlist rules. After each
     one it WAITS until Navidrome has really evaluated those rules (Navidrome re-evaluates at most every few seconds),
     then prints how many tracks came back, checks sort order and limits, and reports how long the wait was.
  4. Checks what a partial update does to name, comment and visibility.
  5. Deletes the throwaway playlist, always, even when a step fails.
Expect a run of roughly 3 to 5 minutes. Version 2 (app 0.39.2): waits for evaluation, sends full updates, verifies
sorting and limits, tests case sensitivity, and measures the re-evaluation delay after a rules change.

Safety:
  - The only playlist ever created, changed or deleted is the one named "__gm_probe__" (a leftover from an
    earlier aborted run is removed first). No other playlist, track or setting is touched.
  - navidrome.db, if configured, is opened read-only, for one row.
  - Passwords and tokens are redacted from the output.
  - The report is printed and also written to logs/probe_native_playlist.txt. Paste it back into the chat.
"""
from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
import time
import traceback
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import navidrome_client as nd  # noqa: E402  (Subsonic helper the app already uses)
from app.config import load_config  # noqa: E402

PROBE_NAME = "__gm_probe__"
PROBE_COMMENT = "gm probe - safe to delete"
TIMEOUT = 20
SETTLE_MAX = 14   # seconds to wait for Navidrome to evaluate new rules
MAX_TEXT = 1800
REDACT_KEYS = ("token", "password", "salt")
LOG_PATH = ROOT / "logs" / "probe_native_playlist.txt"


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------

class Report:
    def __init__(self):
        self.lines = []
        self.summary = []  # (label, put_status, songs, note)

    def say(self, text=""):
        print(text)
        self.lines.append(text)

    def head(self, title):
        self.say()
        self.say("== " + title + " ==")

    def save(self):
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        LOG_PATH.write_text("\n".join(self.lines) + "\n", encoding="utf-8")


def redact(obj):
    if isinstance(obj, dict):
        return {k: ("<redacted>" if any(r in k.lower() for r in REDACT_KEYS) else redact(v)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [redact(v) for v in obj]
    return obj


def compact(obj, limit=MAX_TEXT):
    try:
        text = json.dumps(redact(obj), ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    except (TypeError, ValueError):
        text = str(obj)
    if len(text) > limit:
        text = text[:limit] + f"...(+{len(text) - limit} chars)"
    return text


# ---------------------------------------------------------------------------
# Native REST client (probe-only; the production client is Part C)
# ---------------------------------------------------------------------------

class Result:
    def __init__(self, status, headers, text, data):
        self.status, self.headers, self.text, self.data = status, headers, text, data

    @property
    def ok(self):
        return 200 <= self.status < 300


class Native:
    def __init__(self, base_url, username, password, report):
        self.base = base_url.rstrip("/")
        self.username, self.password = username, password
        self.report = report
        self.token = None
        self.header = "x-nd-authorization"  # what Navidrome's own web UI sends; falls back in login()

    def raw(self, method, path, body=None, auth=True):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        req.add_header("Accept", "application/json")
        if auth and self.token:
            req.add_header(self.header, "Bearer " + self.token)
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                status, headers, text = resp.status, resp.headers, resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            status, headers, text = e.code, e.headers, e.read().decode("utf-8", "replace")
        except urllib.error.URLError as e:
            return Result(0, {}, f"connection error: {e.reason}", None)
        except TimeoutError:
            return Result(0, {}, "timed out", None)
        try:
            parsed = json.loads(text) if text.strip() else None
        except json.JSONDecodeError:
            parsed = None
        return Result(status, headers, text, parsed)

    def call(self, label, method, path, body=None, auth=True, quiet=False):
        """raw() plus a printed transcript of the request and the response."""
        res = self.raw(method, path, body, auth)
        if not quiet:
            say = self.report.say
            say(f"-> {method} {path}" + (f"  body={compact(body, 700)}" if body is not None else ""))
            seen = []
            for name in ("content-type", "x-total-count"):
                if res.headers and res.headers.get(name):
                    seen.append(f"{name}={res.headers.get(name)}")
            if res.headers and any(k.lower() == "x-nd-authorization" for k in res.headers.keys()):
                seen.append("x-nd-authorization=<present in response>")
            say(f"<- {res.status} {' '.join(seen)}")
            if isinstance(res.data, list):
                first = res.data[0] if res.data else None
                say(f"   list of {len(res.data)} item(s); first: {compact(first, 900)}")
            elif res.data is not None:
                say("   " + compact(res.data))
            elif res.text.strip():
                say("   (non-JSON) " + res.text[:400])
        return res

    def login(self):
        res = self.call("login", "POST", "/auth/login", {"username": self.username, "password": self.password}, auth=False)
        token = res.data.get("token") if isinstance(res.data, dict) else None
        if not res.ok or not token:
            return False
        self.token = token
        # Which header does the server accept? Try the UI's header first, then standard Authorization.
        for header in ("x-nd-authorization", "authorization"):
            self.header = header
            probe = self.raw("GET", "/api/playlist?_start=0&_end=1")
            self.report.say(f"   token header '{header}': GET /api/playlist -> {probe.status}")
            if probe.ok:
                return True
        return False


# ---------------------------------------------------------------------------
# Sample values from the library
# ---------------------------------------------------------------------------

def pick_samples(cfg, args, report):
    """Returns a dict: genre, genre2, genre_count, album_artist, artist, title_word, song_id."""
    url, user, pw = cfg["navidrome_url"], cfg["navidrome_username"], cfg["navidrome_password"]
    out = {"genre": args.genre, "genre2": None, "genre_count": None, "album_artist": args.album_artist,
           "artist": args.artist, "title_word": None, "song_id": None}
    try:
        genres = nd._call(url, "getGenres", user, pw).get("genres", {}).get("genre", []) or []
        genres = sorted(genres, key=lambda g: g.get("songCount", 0), reverse=True)
        report.say(f"library genres: {len(genres)}; top 3: " + compact([(g.get("value"), g.get("songCount")) for g in genres[:3]]))
        if genres and not out["genre"]:
            out["genre"] = genres[0].get("value")
        for g in genres:
            if g.get("value") == out["genre"]:
                out["genre_count"] = g.get("songCount")
        for g in genres:
            if g.get("value") and g.get("value") != out["genre"]:
                out["genre2"] = g.get("value")
                break
    except nd.NavidromeError as e:
        report.say(f"getGenres failed: {e}")
    try:
        songs = nd._call(url, "getRandomSongs", user, pw, {"size": "40"}).get("randomSongs", {}).get("song", []) or []
        for s in songs:
            aa = s.get("displayAlbumArtist") or ((s.get("albumArtists") or [{}])[0].get("name")) or s.get("albumArtist")
            if s.get("title") and aa and s.get("artist"):
                out["song_id"] = out["song_id"] or s.get("id")
                out["album_artist"] = out["album_artist"] or aa
                out["artist"] = out["artist"] or s.get("artist")
                out["title_word"] = (s["title"].split() or [s["title"]])[0]
                break
    except nd.NavidromeError as e:
        report.say(f"getRandomSongs failed: {e}")
    report.say("samples: " + compact({k: v for k, v in out.items()}))
    return out


def raw_db_path(cfg, song_id, args, report):
    """media_file.path for the sample song, read-only. Shows what the DB really stores."""
    if args.folder:
        report.say(f"folder override given: {args.folder!r}")
        return args.folder
    if args.no_db or not song_id:
        return None
    db = cfg.get("navidrome_db_path")
    if not db or not Path(db).exists():
        report.say("navidrome_db_path not set or not found: filepath cases will be skipped (use --folder to test them).")
        return None
    try:
        conn = sqlite3.connect(Path(db).resolve().as_uri() + "?mode=ro", uri=True)
        try:
            row = conn.execute("SELECT path FROM media_file WHERE id = ?", (song_id,)).fetchone()
        finally:
            conn.close()
    except sqlite3.Error as e:
        report.say(f"could not read navidrome.db: {e}")
        return None
    report.say(f"media_file.path for the sample song (raw): {row[0] if row else None!r}")
    return row[0] if row else None


# ---------------------------------------------------------------------------
# The probe
# ---------------------------------------------------------------------------

def parse_ts(text):
    """Navidrome timestamps have 7 fractional digits; trim to 6 so datetime can read them."""
    if not text:
        return None
    try:
        return datetime.fromisoformat(re.sub(r"(\.\d{6})\d+", r"\1", str(text)).replace("Z", "+00:00"))
    except ValueError:
        return None


def subsonic_playlist(cfg, pid):
    """(songCount, entries) as Subsonic reports them. getPlaylist also makes Navidrome evaluate the rules if its
    refresh window has expired."""
    try:
        pl = nd._call(cfg["navidrome_url"], "getPlaylist", cfg["navidrome_username"], cfg["navidrome_password"], {"id": pid}).get("playlist", {})
        return pl.get("songCount"), (pl.get("entry", []) or [])
    except nd.NavidromeError as e:
        return str(e), []


def settle(cfg, native, pid):
    """Poll until Navidrome's evaluatedAt is newer than updatedAt, i.e. the stored rules have been evaluated.
    Returns (entries, subsonic_songCount, record, seconds_waited, settled)."""
    start = time.time()
    while True:
        songs, entries = subsonic_playlist(cfg, pid)
        rec = record_of(native, pid)
        ev, up = parse_ts(rec.get("evaluatedAt")), parse_ts(rec.get("updatedAt"))
        waited = round(time.time() - start, 1)
        if ev and up and ev >= up:
            return entries, songs, rec, waited, True
        if time.time() - start > SETTLE_MAX:
            return entries, songs, rec, waited, False
        time.sleep(1.0)


def monotonic(values, descending):
    seq = [v for v in values if v is not None]
    return all((a >= b) if descending else (a <= b) for a, b in zip(seq, seq[1:]))


def years(entries):
    return [e.get("year") if isinstance(e.get("year"), int) else None for e in entries]


def created(entries):
    return [parse_ts(e.get("created")) for e in entries]


def record_of(native, pid):
    res = native.call("read", "GET", f"/api/playlist/{pid}", quiet=True)
    return res.data if isinstance(res.data, dict) else {}


def parse_rules(value):
    if isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    return value


def server_version(ping):
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", str(ping.get("serverVersion", "")))
    return tuple(int(x) for x in m.groups()) if m else None


def run(cfg, args, report):
    url, user, pw = cfg["navidrome_url"], cfg["navidrome_username"], cfg["navidrome_password"]
    if not (url and user and pw):
        report.say("config.json needs navidrome_url, navidrome_username and navidrome_password.")
        return 1

    report.head("1. Server")
    report.say(f"url: {url}   user: {user}")
    try:
        ping = nd._call(url, "ping", user, pw)
        report.say("ping: " + compact({k: ping.get(k) for k in ("version", "type", "serverVersion", "openSubsonic")}))
    except nd.NavidromeError as e:
        report.say(f"Subsonic ping failed: {e}")
        return 1
    version = server_version(ping)
    report.say(f"parsed server version: {version}")
    report.say("expected from release notes: isMissing/isPresent and partial-PUT preservation from 0.62.0; "
               "refreshDelay, album-level fields and immediate re-evaluation after a rules change from about 0.64.0 (unconfirmed).")

    report.head("2. Samples from the library")
    samples = pick_samples(cfg, args, report)
    genre = samples["genre"]
    if not genre:
        report.say("No genre found; pass --genre. Cannot continue.")
        return 1
    folder_src = raw_db_path(cfg, samples["song_id"], args, report)

    native = Native(url, user, pw, report)
    report.head("3. Native login")
    if not native.login():
        report.say("Native login or token header failed; see the transcript above. Nothing else can be probed.")
        return 1
    report.say(f"RESULT: login OK, token sent in header '{native.header}'")

    pid = None
    try:
        # Remove a leftover from an earlier aborted run (exact name only).
        listing = native.raw("GET", "/api/playlist").data
        for rec in listing if isinstance(listing, list) else []:
            if rec.get("name") == PROBE_NAME and rec.get("id"):
                report.say(f"removing leftover probe playlist {rec['id']}")
                native.raw("DELETE", f"/api/playlist/{rec['id']}")

        report.head("4. Create a smart playlist")
        base_rules = {"all": [{"is": {"genre": genre}}]}
        full = lambda rules: {"name": PROBE_NAME, "comment": PROBE_COMMENT, "public": False, "rules": rules}  # noqa: E731
        res = native.call("create", "POST", "/api/playlist", full(base_rules))
        if not (res.ok and isinstance(res.data, dict) and res.data.get("id")):
            report.say("Create failed; stopping.")
            return 1
        pid = res.data["id"]
        report.say(f"probe playlist id: {pid} (create returns only the id; the record is read separately)")
        rec = record_of(native, pid)
        report.say("record keys: " + ", ".join(sorted(rec.keys())))

        report.head("5. Rule cases - every case is a FULL PUT (name, comment, public, rules), then a wait until evaluated")
        by_genre = {"is": {"genre": genre}}
        word = samples["title_word"]
        ctx = {"counts": {}}

        def count_of(label):
            return ctx["counts"].get(label)

        def check_limit(n):
            return lambda e: f"limit {n} respected: {len(e) <= n} ({len(e)} tracks)"

        def check_percent(e):
            base = count_of("genre is")
            if not base:
                return "no baseline"
            return f"{len(e)} of {base} = {100.0 * len(e) / base:.1f}% (asked 10%)"

        def check_sort(getter, descending, what):
            return lambda e: f"{what} order holds: {monotonic(getter(e), descending)} (first 3: {[str(x)[:10] for x in getter(e)[:3]]})"

        def same_as(label):
            return lambda e: f"same count as '{label}': {len(e) == count_of(label)} ({len(e)} vs {count_of(label)})"

        cases = [
            ("genre is", {"all": [by_genre]}, None),
            ("genre is (lowercase value)", {"all": [{"is": {"genre": genre.lower()}}]}, same_as("genre is")),
            ("genre contains", {"all": [{"contains": {"genre": genre}}]}, None),
            ("albumartist is", {"all": [{"is": {"albumartist": samples["album_artist"]}}]} if samples["album_artist"] else None, None),
            ("artist is", {"all": [{"is": {"artist": samples["artist"]}}]} if samples["artist"] else None, None),
            ("title contains", {"all": [{"contains": {"title": word}}]} if word else None, None),
            ("title contains (lowercase)", {"all": [{"contains": {"title": word.lower()}}]} if word else None, same_as("title contains")),
            ("nested any (two genres)", {"all": [{"any": [by_genre, {"is": {"genre": samples["genre2"] or "__none__"}}]}]}, None),
            ("genre isNot", {"all": [{"isNot": {"genre": genre}}]}, None),
            ("title notContains", {"all": [{"notContains": {"title": word}}]} if word else None, None),
            ("dateadded inTheLast 3650", {"all": [{"inTheLast": {"dateadded": 3650}}]}, None),
            ("dateadded notInTheLast 3650", {"all": [{"notInTheLast": {"dateadded": 3650}}]}, None),
            ("year inTheRange 1900-2100", {"all": [{"inTheRange": {"year": [1900, 2100]}}]}, None),
            ("year gt 1999", {"all": [{"gt": {"year": 1999}}]}, None),
            ("rating gt 0", {"all": [{"gt": {"rating": 0}}]}, None),
            ("loved is true", {"all": [{"is": {"loved": True}}]}, None),
            ("genre isMissing true", {"all": [{"isMissing": {"genre": True}}]}, None),
            ("genre isPresent true", {"all": [{"isPresent": {"genre": True}}]}, None),
            ("sort year ascending", {"all": [by_genre], "sort": "year"}, check_sort(years, False, "ascending year")),
            ("sort -year", {"all": [by_genre], "sort": "-year"}, check_sort(years, True, "descending year")),
            ("sort year + global order desc", {"all": [by_genre], "sort": "year", "order": "desc"}, check_sort(years, True, "descending year")),
            ("sort -dateadded + tie-break", {"all": [by_genre], "sort": "-dateadded,albumartist,album,discnumber,tracknumber,title"}, check_sort(created, True, "descending date added")),
            ("sort -albumdateadded (newer servers)", {"all": [{"inTheLast": {"albumdateadded": 3650}}], "sort": "-albumdateadded,album,discnumber,tracknumber"}, None),
            ("limit 5", {"all": [by_genre], "limit": 5}, check_limit(5)),
            ("limitPercent 10", {"all": [by_genre], "limitPercent": 10}, check_percent),
        ]
        if folder_src:
            parts = [p for p in str(folder_src).replace("\\", "/").split("/") if p]
            prefix_parts = parts[:2] if len(parts) > 2 else parts[:1]
            fwd = "/".join(prefix_parts)
            report.say(f"filepath prefix used: {fwd!r} (from the raw path above)")
            cases.append(("filepath startsWith (forward slashes)", {"all": [{"startsWith": {"filepath": fwd}}]}, None))
            if len(prefix_parts) > 1:
                cases.append(("filepath startsWith (backslashes)", {"all": [{"startsWith": {"filepath": "\\".join(prefix_parts)}}]}, None))
            cases.append(("filepath contains (single folder name)", {"all": [{"contains": {"filepath": prefix_parts[0]}}]}, None))

        for label, rules, check in cases:
            report.say()
            report.say(f"--- case: {label}")
            if rules is None:
                report.say("skipped (no sample value available)")
                report.summary.append((label, "-", "-", "-", "skipped"))
                continue
            put = native.call(label, "PUT", f"/api/playlist/{pid}", full(rules))
            if not put.ok:
                report.summary.append((label, put.status, "-", "-", "PUT rejected: " + (put.text[:80] or "")))
                continue
            entries, songs, after, waited, ok = settle(cfg, native, pid)
            back = parse_rules(after.get("rules"))
            ctx["counts"][label] = len(entries)
            notes = []
            if not ok:
                notes.append(f"NOT evaluated within {SETTLE_MAX}s")
            if back != rules:
                notes.append("stored rules differ from sent")
                report.say("   stored rules: " + compact(back))
            if after.get("name") != PROBE_NAME:
                notes.append(f"name now {after.get('name')!r}")
            if check:
                notes.append(check(entries))
            report.say(f"   waited {waited}s for evaluation; subsonic entries={len(entries)} (songCount={songs}); "
                       f"native songCount={after.get('songCount')} evaluatedAt={after.get('evaluatedAt')} updatedAt={after.get('updatedAt')}")
            if label == "genre is":
                tot = native.raw("GET", f"/api/playlist/{pid}/tracks?_start=0&_end=1")
                report.say(f"   native /tracks total: status {tot.status} x-total-count={tot.headers.get('x-total-count') if tot.headers else None}"
                           f"; library genre count from getGenres={samples['genre_count']}")
            report.summary.append((label, put.status, waited, len(entries), "; ".join(notes) or "ok"))

        report.head("6. refreshDelay: is it stored?")
        for label, body in (
            ("refreshDelay inside rules", full({"all": [by_genre], "refreshDelay": "1d"})),
            ("refreshDelay at record level", dict(full({"all": [by_genre]}), refreshDelay="1d")),
        ):
            put = native.call(label, "PUT", f"/api/playlist/{pid}", body)
            after = record_of(native, pid)
            back = parse_rules(after.get("rules")) or {}
            stored = ("refreshDelay" in back) or ("refreshDelay" in after)
            where = "inside rules" if "refreshDelay" in back else ("at record level" if "refreshDelay" in after else "nowhere")
            report.say(f"   {label}: PUT {put.status}; stored {where}")
            report.summary.append((label, put.status, "-", "-", f"refreshDelay stored {where}" if stored else "refreshDelay NOT stored (needs a newer Navidrome)"))

        report.head("7. Partial updates (informational: Navidrome 0.62.0 changed this)")
        native.call("comment only", "PUT", f"/api/playlist/{pid}", {"comment": PROBE_COMMENT + " (edited)"})
        after = record_of(native, pid)
        wiped = after.get("name") != PROBE_NAME
        report.say("   after comment-only PUT: " + compact({k: after.get(k) for k in ("name", "comment", "public")}) + "  has rules: " + str(bool(after.get("rules"))))
        report.summary.append(("partial PUT (comment only)", "-", "-", "-", "WIPED name (pre-0.62 behaviour)" if wiped else "name kept"))

        report.head("8. Subsonic view of the same playlist")
        try:
            lst = nd.get_playlists(url, user, pw)
            mine = [p for p in lst if p.get("id") == pid]
            report.say("getPlaylists lists it: " + str(bool(mine)) + ("  entry: " + compact(mine[0]) if mine else ""))
        except nd.NavidromeError as e:
            report.say(f"getPlaylists failed: {e}")
    except Exception:  # keep going to cleanup; the traceback goes into the report
        report.say("UNEXPECTED ERROR:")
        report.say(traceback.format_exc())
    finally:
        report.head("9. Cleanup")
        if pid:
            res = native.call("delete", "DELETE", f"/api/playlist/{pid}")
            listing = native.raw("GET", "/api/playlist").data
            still = any(r.get("id") == pid for r in listing) if isinstance(listing, list) else "unknown"
            report.say(f"RESULT: delete status {res.status}; still in list: {still}")
        else:
            report.say("nothing to delete")

    report.head("SUMMARY")
    width = max([len(s[0]) for s in report.summary] + [4])
    report.say(f"{'case'.ljust(width)}  PUT   wait  tracks  note")
    for label, status, waited, tracks, note in report.summary:
        report.say(f"{label.ljust(width)}  {str(status).ljust(4)}  {str(waited).ljust(4)}  {str(tracks).ljust(6)}  {note}")
    return 0


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    parser.add_argument("--genre")
    parser.add_argument("--album-artist")
    parser.add_argument("--artist")
    parser.add_argument("--folder", help="a relative folder inside the music library, for the filepath cases")
    parser.add_argument("--no-db", action="store_true", help="do not read navidrome.db")
    args = parser.parse_args()

    report = Report()
    code = 1
    try:
        code = run(load_config(), args, report)
    finally:
        report.save()
        print(f"\nReport saved to {LOG_PATH}")
    sys.exit(code)


if __name__ == "__main__":
    main()
