#!/usr/bin/env python3
"""Web delivery (app/delivery.py): versioned asset URLs, cache policy, and gzip that never touches audio, Range
requests or event streams. The real app, no server and no Navidrome.

Run:  python tools/delivery_selftest.py
"""
from __future__ import annotations

import gzip
import re
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

try:
    from fastapi import FastAPI
    from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
    from fastapi.testclient import TestClient
except Exception as e:  # noqa: BLE001
    print(f"SKIPPED  web delivery self-test (fastapi test client unavailable: {e})")
    sys.exit(0)

from app import delivery  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


# ---------------------------------------------------------------- the real app
try:
    from app.main import app, STATIC_DIR  # noqa: E402
except Exception as e:  # noqa: BLE001
    print(f"SKIPPED  web delivery self-test (the app could not be imported: {e})")
    sys.exit(0)

client = TestClient(app)          # no `with`: the lifespan (Navidrome, downloads) is not started
page = client.get("/")
body = page.text
token = delivery.asset_token(STATIC_DIR)
check("index is served as HTML, revalidated", page.status_code == 200 and page.headers["content-type"].startswith("text/html") and page.headers["cache-control"] == "no-cache")
urls = re.findall(r'(?:href|src)="(/assets/[^"]+)"', body)
check("index links assets", len(urls) > 40, len(urls))
check("every asset URL carries the version", all(u.endswith("?v=" + token) for u in urls), [u for u in urls if not u.endswith("?v=" + token)][:3])
check("the token is short and stable", len(token) == 10 and delivery.asset_token(STATIC_DIR) == token)
check("index is gzip-compressed for a browser that accepts it", page.headers.get("content-encoding") == "gzip" and "accept-encoding" in page.headers.get("vary", "").lower())
plain = client.get("/", headers={"Accept-Encoding": "identity"})
check("…and plain for one that does not", "content-encoding" not in plain.headers and plain.text == body)
check("an explicit gzip;q=0 is respected", "content-encoding" not in client.get("/", headers={"Accept-Encoding": "gzip;q=0, identity"}).headers)
etag = page.headers["etag"]
check("the compressed index has a weak validator", etag.startswith("W/"), etag)
check("a browser that holds the index gets 304", client.get("/", headers={"If-None-Match": etag}).status_code == 304)
check("a different validator gets the page", client.get("/", headers={"If-None-Match": 'W/"nope"'}).status_code == 200)

js = "/assets/js/shared/core.js"
raw_js = (STATIC_DIR / "js/shared/core.js").read_bytes()
r = client.get(js + "?v=" + token)
check("versioned URL: cached for a year", r.status_code == 200 and r.headers["cache-control"] == delivery.IMMUTABLE, r.headers.get("cache-control"))
check("versioned URL: compressed on the wire, identical after", r.headers.get("content-encoding") == "gzip" and r.content == raw_js)
r2 = client.get(js)
check("unversioned URL: revalidated", r2.headers["cache-control"] == "no-cache")
r3 = client.get(js + "?v=" + token, headers={"If-None-Match": r.headers["etag"]})
check("versioned URL: 304 for a browser that holds it", r3.status_code == 304 and r3.headers.get("cache-control") == delivery.IMMUTABLE, r3.status_code)
flag = next((STATIC_DIR / "flags").glob("*.svg"), None)
if flag is not None:
    check("flags: reused for a week", client.get("/assets/flags/" + flag.name).headers["cache-control"] == "public, max-age=604800")
icon = next((STATIC_DIR / "icons").glob("*.png"), None) if (STATIC_DIR / "icons").exists() else None
if icon is not None:
    check("icons: reused for a day", client.get("/assets/icons/" + icon.name).headers["cache-control"] == "public, max-age=86400")
missing = client.get("/assets/js/nope.js?v=" + token)
check("a missing file is a 404 with no lifetime", missing.status_code == 404 and "immutable" not in missing.headers.get("cache-control", ""), missing.headers.get("cache-control"))
check("small API answers are left alone", "content-encoding" not in client.get("/api/version").headers)

# ---------------------------------------------------------------- the token follows the files
with tempfile.TemporaryDirectory() as td:
    root = Path(td)
    (root / "js").mkdir()
    (root / "flags").mkdir()
    (root / "index.html").write_text('<script src="/assets/js/a.js"></script><link href="/assets/css/b.css" rel="stylesheet"><a href="/api/x">', encoding="utf-8")
    (root / "js" / "a.js").write_text("one", encoding="utf-8")
    (root / "flags" / "xx.svg").write_text("<svg/>", encoding="utf-8")
    saved = delivery._TOKEN_TTL_S
    delivery._TOKEN_TTL_S = 0.0
    t1 = delivery.asset_token(root)
    (root / "flags" / "xx.svg").write_text("<svg><g/></svg>", encoding="utf-8")
    check("a changed flag does not change the token", delivery.asset_token(root) == t1)
    time.sleep(0.01)
    (root / "js" / "a.js").write_text("two!", encoding="utf-8")
    t2 = delivery.asset_token(root)
    check("a changed script changes the token", t2 != t1)
    html, e1 = delivery.render_index(root)
    text = html.decode()
    check("render_index versions only /assets/ links", f'/assets/js/a.js?v={t2}"' in text and f'/assets/css/b.css?v={t2}"' in text and 'href="/api/x"' in text, text)
    check("render_index is reused until something changes", delivery.render_index(root)[1] == e1)
    (root / "js" / "a.js").write_text("three!!", encoding="utf-8")
    check("…and rebuilt when it does", delivery.render_index(root)[1] != e1)
    delivery._TOKEN_TTL_S = saved

check("etag_matches: strong, weak, list, none",
      delivery.etag_matches('"a"', '"a"') and delivery.etag_matches('W/"a"', '"a"') and delivery.etag_matches('"x", W/"a"', '"a"')
      and not delivery.etag_matches('"b"', '"a"') and not delivery.etag_matches("", '"a"'))

# ---------------------------------------------------------------- the compression rules, on a small app
mini = FastAPI()
mini.add_middleware(delivery.CompressTextMiddleware)
AUDIO = bytes(range(256)) * 40          # 10 KB of not-text
BIG_JSON = {"rows": [{"id": i, "name": "x" * 20} for i in range(300)]}
tmp = tempfile.NamedTemporaryFile(suffix=".mp3", delete=False)
tmp.write(AUDIO)
tmp.close()


@mini.get("/audio")
def audio():
    return StreamingResponse(iter([AUDIO[:5000], AUDIO[5000:]]), media_type="audio/mpeg", headers={"Content-Length": str(len(AUDIO)), "Accept-Ranges": "bytes"})


@mini.get("/file")
def file_():
    return FileResponse(tmp.name, media_type="audio/mpeg")


@mini.get("/json")
def big_json():
    return JSONResponse(BIG_JSON)


@mini.get("/tiny")
def tiny():
    return JSONResponse({"a": 1})


@mini.get("/events")
def events():
    return StreamingResponse(iter([b"data: " + b"x" * 2000 + b"\n\n"]), media_type="text/event-stream")


@mini.get("/chunked")
def chunked():
    return StreamingResponse(iter([b"hello " * 400, b"world " * 400, b"!" * 400]), media_type="text/plain")


@mini.get("/encoded")
def encoded():
    return Response(gzip.compress(b"z" * 5000), media_type="text/plain", headers={"Content-Encoding": "gzip"})


@mini.get("/notransform")
def notransform():
    return Response("n" * 5000, media_type="text/plain", headers={"Cache-Control": "no-transform"})


@mini.get("/gone")
def gone():
    return Response("g" * 5000, media_type="text/plain", status_code=404)


mc = TestClient(mini)
r = mc.get("/audio")
check("audio stream: not compressed, length intact", "content-encoding" not in r.headers and r.headers["content-length"] == str(len(AUDIO)) and r.content == AUDIO)
r = mc.get("/file")
check("audio file: not compressed", "content-encoding" not in r.headers and r.content == AUDIO)
r = mc.get("/file", headers={"Range": "bytes=100-199"})
check("audio Range request: 206 passes through untouched", r.status_code == 206 and "content-encoding" not in r.headers and r.content == AUDIO[100:200] and r.headers["content-range"].startswith("bytes 100-199/"), (r.status_code, r.headers))
r = mc.get("/json")
check("large JSON: compressed (no stale Content-Length)", r.headers.get("content-encoding") == "gzip" and "content-length" not in r.headers)
check("…and identical after decoding", r.json() == BIG_JSON)
check("tiny JSON: left alone", "content-encoding" not in mc.get("/tiny").headers)
check("event stream: never compressed", "content-encoding" not in mc.get("/events").headers)
r = mc.get("/chunked")
check("a streamed text body is compressed chunk by chunk", r.headers.get("content-encoding") == "gzip" and r.content == b"hello " * 400 + b"world " * 400 + b"!" * 400, r.headers)
r = mc.get("/encoded")
check("an already-encoded body is not encoded twice", r.headers.get("content-encoding") == "gzip" and r.content == b"z" * 5000)
check("Cache-Control: no-transform is honoured", "content-encoding" not in mc.get("/notransform").headers)
check("error responses are left alone", mc.get("/gone").status_code == 404 and "content-encoding" not in mc.get("/gone").headers)
check("HEAD is left alone", "content-encoding" not in mc.head("/json").headers)
check("no Accept-Encoding: left alone", "content-encoding" not in mc.get("/json", headers={"Accept-Encoding": "identity"}).headers)
Path(tmp.name).unlink(missing_ok=True)

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
