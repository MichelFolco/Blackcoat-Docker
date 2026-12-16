"""Last.fm album descriptions: edition tags are dropped, text is cleaned, answers are cached, failures are not.
Run: python tools/lastfm_selftest.py  (no network: Last.fm is faked)"""
import io
import json
import pathlib
import sys
import tempfile
import urllib.error

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from app import lastfm  # noqa: E402

fails = 0


def check(label, ok):
    global fails
    print(("ok    " if ok else "FAIL  ") + label)
    if not ok:
        fails += 1


lastfm.CACHE_PATH = pathlib.Path(tempfile.mkdtemp()) / "lastfm_albums.json"

check("plain title stays", lastfm.title_variants("Rumours") == ["Rumours"])
check("(Deluxe Edition) is dropped", lastfm.title_variants("Rumours (Deluxe Edition)") == ["Rumours (Deluxe Edition)", "Rumours"])
check("stacked tags are dropped one by one",
      lastfm.title_variants("Nevermind [Remastered 2011] (Deluxe)") == ["Nevermind [Remastered 2011] (Deluxe)", "Nevermind [Remastered 2011]", "Nevermind"])
check("a dash suffix is dropped", lastfm.title_variants("Thriller - Special Edition")[-1] == "Thriller")
check("a meaningful bracket stays", lastfm.title_variants("Songs (Of Love and Hate)") == ["Songs (Of Love and Hate)"])
check("a title that is only a tag is not emptied", lastfm.title_variants("(Deluxe)") == ["(Deluxe)"])
raw = 'A <b>fine</b> record &amp; more. <a href="https://www.last.fm/music/X/Y">Read more on Last.fm</a>. User-contributed text is available under the Creative Commons By-SA License; additional terms may apply.'
check("markup and licence trailer are stripped", lastfm.clean_text(raw) == "A fine record & more.")

calls = []
ALBUMS = {("X", "Y"): {"album": {"url": "https://www.last.fm/music/X/Y", "wiki": {"summary": "", "content": raw}}}}


class FakeResp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def fake_urlopen(req, timeout=0):
    from urllib.parse import parse_qs, urlparse
    q = parse_qs(urlparse(req.full_url).query)
    key = (q["artist"][0], q["album"][0])
    calls.append(key)
    if q["api_key"][0] == "bad":
        return FakeResp(json.dumps({"error": 10, "message": "Invalid API key"}).encode())
    if q["api_key"][0] == "down":
        raise urllib.error.URLError("offline")
    body = ALBUMS.get(key, {"error": 6, "message": "Album not found"})
    return FakeResp(json.dumps(body).encode())


lastfm.urllib.request.urlopen = fake_urlopen

r = lastfm.album_description("k", "X", "Y (Deluxe Edition)")
check("found under the plain title", r["description"] == "A fine record & more." and r["url"].endswith("/X/Y"))
check("tagged title tried first, then plain", calls == [("X", "Y (Deluxe Edition)"), ("X", "Y")])
calls.clear()
lastfm.album_description("k", "X", "Y (Deluxe Edition)")
check("the second ask is served from the cache", not calls)

calls.clear()
r = lastfm.album_description("k", "X", "Unknown")
check("an album Last.fm lacks gives an empty answer", r == {"description": "", "url": ""})
calls.clear()
lastfm.album_description("k", "X", "Unknown")
check("a miss is remembered", not calls)

for key, label in (("bad", "a refused key"), ("down", "an unreachable Last.fm")):
    try:
        lastfm.album_description(key, "X", "Other")
        check(label + " raises", False)
    except lastfm.LastfmError:
        check(label + " raises", True)
calls.clear()
try:
    lastfm.album_description("down", "X", "Other")
except lastfm.LastfmError:
    pass
check("a failure is not cached", len(calls) >= 1)
check("no key, nothing contacted", lastfm.album_description("", "X", "Y") == {"description": "", "url": ""})

print("\nAll Last.fm checks passed." if not fails else f"\n{fails} check(s) failed.")
sys.exit(1 if fails else 0)
