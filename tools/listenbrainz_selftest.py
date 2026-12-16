"""ListenBrainz popularity: batch lookups, caching, the 400 split, the Library sort and the queue sort.
Run: python tools/listenbrainz_selftest.py  (no network: ListenBrainz is faked)"""
import io
import json
import pathlib
import sys
import tempfile
import urllib.error

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from app import listenbrainz as lb, queue_store as qs  # noqa: E402
from app.criteria import evaluate as ev, fields as F, nsp  # noqa: E402
from app.criteria.model import Condition, Criteria, SortKey  # noqa: E402

fails = 0


def check(label, ok, detail=""):
    global fails
    print(("ok    " if ok else "FAIL  ") + label + (f"  [{detail}]" if (detail and not ok) else ""))
    if not ok:
        fails += 1


tmp = pathlib.Path(tempfile.mkdtemp())
lb.CACHE_PATH = tmp / "lb.json"
lb.PAUSE_S = 0
lb.time.sleep = lambda s: None

A, B, C, BAD = ("aaaaaaaa-0000-0000-0000-000000000001", "bbbbbbbb-0000-0000-0000-000000000002",
                "cccccccc-0000-0000-0000-000000000003", "not-a-valid-id")
DATA = {A: (900, 90), B: (50, 5)}          # mbid -> (listens, users); C is unknown to ListenBrainz
calls, seen_headers = [], []


class Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def fake_urlopen(req, timeout=0):
    ids = json.loads(req.data.decode())["recording_mbids"]
    calls.append(list(ids))
    seen_headers.append(req.headers.get("Authorization"))
    if BAD in ids:
        raise urllib.error.HTTPError(req.full_url, 400, "bad", {}, io.BytesIO(b"{}"))
    out = [{"recording_mbid": m, "total_listen_count": DATA[m][0] if m in DATA else None,
            "total_user_count": DATA[m][1] if m in DATA else None} for m in ids]
    return Resp(json.dumps(out).encode())


lb.urllib.request.urlopen = fake_urlopen

# ---- one batch
lb.fetch([A, B, C])
check("listeners are cached", lb.user_count(A) == 90 and lb.user_count(B) == 5)
check("no data stays unknown", lb.user_count(C) is None and lb.user_count("") is None)
check("ids are case-insensitive", lb.user_count(A.upper()) == 90)
check("a token is sent only when set", seen_headers == [None])
lb.fetch([A], token="abc")
check("...as Authorization: Token", seen_headers[-1] == "Token abc")

# ---- freshness
calls.clear()
check("fresh answers are not asked again", lb.stale_ids([A, B, C, A]) == [])
lb._load()[C]["ts"] -= lb.MISS_TTL + 10
check("a miss is asked again after a week", lb.stale_ids([A, C]) == [C])
lb._load()[A]["ts"] -= lb.HIT_TTL + 10
check("a count is asked again after a month", lb.stale_ids([A, B]) == [A])
check("blank ids are ignored", lb.stale_ids(["", None]) == [])

# ---- 400 split: the invalid id ends alone as 'no data', the others are answered
calls.clear()
lb._load().clear()
lb.fetch([A, BAD, B, C])
check("a refused batch is split", len(calls) > 1 and [BAD] in calls, calls)
check("valid ids still answered", lb.user_count(A) == 90 and lb.user_count(B) == 5)
check("the invalid id is 'no data'", BAD in lb._load() and lb.user_count(BAD) is None)

# ---- background sync over the whole list, saved to disk
lb._load().clear()
calls.clear()
check("sync starts", lb.syncer.start([A, B, C, "", A], token="") is True)
lb.syncer._thread.join(5)
st = lb.syncer.status()
check("sync fills the cache and reports", not st["running"] and st["total"] == 3 and st["done"] == 3 and st["with_data"] == 2 and not st["error"], st)
check("the cache is on disk", json.loads(lb.CACHE_PATH.read_text())["entries"][A]["u"] == 90)
lb._entries = None
check("...and read back", lb.user_count(A) == 90)

# ---- a refused token is reported, not cached
def deny(req, timeout=0):
    raise urllib.error.HTTPError(req.full_url, 401, "no", {}, io.BytesIO(b"{}"))


lb.urllib.request.urlopen = deny
lb._load().clear()
lb.syncer.start([A], token="")
lb.syncer._thread.join(5)
check("a 401 is reported", "token" in lb.syncer.status()["error"].lower() and lb.user_count(A) is None, lb.syncer.status())
lb.urllib.request.urlopen = fake_urlopen
lb._store([A, B], [{"recording_mbid": A, "total_user_count": 90, "total_listen_count": 900},
                   {"recording_mbid": B, "total_user_count": 5, "total_listen_count": 50}])

# ---- the Library sort
tracks = [{"id": "t1", "mbid": B, "track": "b", "album": "x", "album_artist": "x"},
          {"id": "t2", "mbid": "", "track": "none", "album": "x", "album_artist": "x"},
          {"id": "t3", "mbid": A, "track": "a", "album": "x", "album_artist": "x"}]
out = list(tracks)
ev.sort_tracks(out, [SortKey(field="popularity", dir="desc")])
check("most listeners first, unknown last", [t["id"] for t in out] == ["t3", "t1", "t2"], [t["id"] for t in out])
out = list(tracks)
ev.sort_tracks(out, [SortKey(field="popularity", dir="asc")])
check("ascending reverses it", [t["id"] for t in out] == ["t2", "t1", "t3"])
check("Library sort key maps to the field", F.LIBRARY_SORT_MAP.get("popularity") == "popularity")
rules = nsp.to_rules(Criteria(conditions=[Condition(field="genre", op="is", values=["Rock"])], sort=[SortKey(field="popularity", dir="desc")]))
check("a saved playlist never sorts by it", "popularity" not in json.dumps(rules), rules)

# ---- the queue sort
qs.SESSIONS_DIR = tmp
S = qs.DEFAULT_SESSION
qs.set_continuation_provider(None)
qs.add(S, ["t1", "t2", "t3"])
qs.advance(S)                 # t1 is current
qs.add(S, ["t3", "t2"])       # upcoming: t2, t3, t3, t2
users = {"t1": 5, "t2": -1, "t3": 90}
r = qs.sort_upcoming(S, lambda i: users[i["track_id"]], descending=True)
check("upcoming tracks sorted, current untouched", r["current"]["track_id"] == "t1" and [i["track_id"] for i in r["items"]] == ["t3", "t3", "t2", "t2"], [i["track_id"] for i in r["items"]])
qs.set_shuffle(S, True)
r = qs.sort_upcoming(S, lambda i: users[i["track_id"]], descending=True)
check("sorting replaces a shuffle", r["shuffle"] is False)

# ---- the track details row
from app.routes import tracks as tr  # noqa: E402
nr = tr.navidrome_reader
nr.get_track_details = lambda config, tid: {"id": tid, "advanced": {"MB Track ID": "x"}} if tid != "none" else {"id": tid, "advanced": {}}
nr.get_track_by_id = lambda config, tid: {"id": tid, "mbid": A if tid == "known" else (C if tid == "unfetched" else "")}
tr.load_config = lambda: {"listenbrainz_enabled": True}
lb._store([A], [{"recording_mbid": A, "total_user_count": 12345, "total_listen_count": 9}])
d = tr.track_details("known")
check("details show the listener count", d["advanced"].get("ListenBrainz listeners") == "12,345", d["advanced"])
d = tr.track_details("unfetched")
lb._load().pop(C, None)
check("an id not fetched yet says so", "no data" in tr.track_details("unfetched")["advanced"].get("ListenBrainz listeners", ""))
check("no recording id: no row", "ListenBrainz listeners" not in tr.track_details("none")["advanced"])
tr.load_config = lambda: {"listenbrainz_enabled": False}
check("off: no row", "ListenBrainz listeners" not in tr.track_details("known")["advanced"])

print("\nAll ListenBrainz checks passed." if not fails else f"\n{fails} check(s) failed.")
sys.exit(1 if fails else 0)
