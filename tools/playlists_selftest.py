#!/usr/bin/env python3
"""Playlists server side: duplicate refusal on manual playlists, creating a regular playlist (with tracks), the optional
standard copy of a smart playlist, and the local copy kept for rules Navidrome cannot hold (app/routes/playlists.py,
app/local_playlists.py). Navidrome and the library cache are faked; temp files only.

Run:  python tools/playlists_selftest.py
"""
from __future__ import annotations

import os
import sys
import tempfile
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ["GENRE_MANAGER_LOCAL_PLAYLISTS"] = tempfile.mkdtemp()
os.environ["GENRE_MANAGER_DATA"] = tempfile.mkdtemp()
os.environ["GENRE_MANAGER_PLAYLIST_IMAGES"] = os.path.join(tempfile.mkdtemp(), "map.json")

from fastapi import HTTPException  # noqa: E402

import asyncio  # noqa: E402

from app import playlist_images as pi  # noqa: E402
from app import local_playlists as lp, navidrome_client as nc, navidrome_native as nn, navidrome_reader as nr  # noqa: E402
from app.routes import playlists as pr  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print(("ok    " + name) if ok else ("FAIL  " + name + (f"  [{detail}]" if detail else "")))
    if not ok:
        failures.append(name)


# ── fakes
STORE: dict = {}          # id -> {"rec": native record, "songs": [ids]}
CALLS = {"add": 0, "reject": False}


def _rec(pid, name, comment, public, rules):
    return {"id": pid, "name": name, "comment": comment, "public": public, "owner": "me", "smart": rules is not None,
            "rules": rules, "duration": 0, "updated_at": "now"}


def fake_create(base, user, pw, name, comment="", public=False, rules=None):
    if rules is not None and CALLS["reject"]:
        raise nn.NavidromeNativeError("bad rule", 400)
    pid = f"p{len(STORE) + 1}"
    STORE[pid] = {"rec": _rec(pid, name, comment, public, rules), "songs": []}
    return STORE[pid]["rec"]


def fake_native_get(base, user, pw, pid):
    if pid not in STORE:
        raise nn.NativeNotFoundError("gone", 404)
    return STORE[pid]["rec"]


def fake_update(base, user, pw, pid, name, comment, public, rules=None):
    if rules is not None and CALLS["reject"]:
        raise nn.NavidromeNativeError("bad rule", 400)
    r = STORE[pid]["rec"]
    r.update(name=name, comment=comment, public=public)
    if rules is not None:
        r["rules"] = rules
    return r


nn.create_playlist, nn.get_playlist, nn.update_playlist = fake_create, fake_native_get, fake_update
nn.delete_playlist = lambda base, user, pw, pid: STORE.pop(pid, None)
nn.ensure_evaluated = lambda base, user, pw, pid, **k: ([{"id": "x"}] * 3, STORE[pid]["rec"], False)
nc.get_server_version = lambda *a: None
nc.get_playlist = lambda base, user, pw, pid: {"entry": [{"id": s} for s in STORE[pid]["songs"]]}


def fake_add(base, user, pw, pid, ids):
    CALLS["add"] += 1
    STORE[pid]["songs"].extend(ids)


nc.add_to_playlist = fake_add
nr.query_playlist_track_ids = lambda config, criteria, random_seed="": ["t1", "t2", "t2", "t3"]
pr.load_config = lambda: {"navidrome_url": "u", "navidrome_username": "me", "navidrome_password": "p"}


def code(fn, *a, **k):
    try:
        fn(*a, **k)
    except HTTPException as e:
        return e.status_code, str(e.detail)
    return 200, ""


# ── regular playlist, with tracks; repeats dropped
r = pr.create_playlist(pr.PlaylistCreate(name="Mine", track_ids=["a", "b", "a", "", "c"]))
pid = r["playlist"]["id"]
check("regular playlist created without rules", not r["playlist"]["smart"] and r["criteria"] is None)
check("repeats and blanks dropped on create", STORE[pid]["songs"] == ["a", "b", "c"] and r["track_count"] == 3 and r["skipped"] == 2, STORE[pid]["songs"])
r = pr.create_playlist(pr.PlaylistCreate(name="Empty"))
check("empty regular playlist allowed", r["track_count"] == 0 and STORE[r["playlist"]["id"]]["songs"] == [])
check("blank name refused", code(pr.create_playlist, pr.PlaylistCreate(name="  "))[0] == 422)

# ── duplicates refused when adding
r = pr.add_tracks(pid, pr.PlaylistTracks(track_ids=["b", "d", "d", "e"]))
check("known and repeated songs skipped, new ones added", STORE[pid]["songs"] == ["a", "b", "c", "d", "e"] and r["added"] == 2 and r["skipped"] == 2, STORE[pid]["songs"])
st, msg = code(pr.add_tracks, pid, pr.PlaylistTracks(track_ids=["a"]))
check("single duplicate refused (409)", st == 409 and "Already in" in msg, (st, msg))
st, msg = code(pr.add_tracks, pid, pr.PlaylistTracks(track_ids=["a", "b"]))
check("all duplicates refused (409)", st == 409 and "All of those" in msg, (st, msg))

# ── two simultaneous adds of the same song: one wins, one is refused
slow = threading.Event()
real_get = nc.get_playlist


def slow_get(base, user, pw, p):
    out = real_get(base, user, pw, p)
    slow.wait(0.05)         # widen the window between the check and the add
    return out


nc.get_playlist = slow_get
results = []
ts = [threading.Thread(target=lambda: results.append(code(pr.add_tracks, pid, pr.PlaylistTracks(track_ids=["z"])))) for _ in range(4)]
[t.start() for t in ts]
[t.join() for t in ts]
nc.get_playlist = real_get
check("concurrent adds never duplicate", STORE[pid]["songs"].count("z") == 1 and sum(1 for s, _ in results if s == 200) == 1, (results, STORE[pid]["songs"]))

# large add goes in chunks
CALLS["add"] = 0
r = pr.create_playlist(pr.PlaylistCreate(name="Big", track_ids=[f"s{i}" for i in range(250)]))
check("250 songs are added in 3 calls", CALLS["add"] == 3 and r["track_count"] == 250, CALLS)

# ── smart playlist: plain rules need no local copy
plain = {"conditions": [{"field": "genre", "op": "is", "values": ["Rock"], "negate": False}]}
r = pr.create_playlist(pr.PlaylistCreate(name="Rock", criteria=plain))
check("plain smart playlist: no local copy", "local_copy" not in r and lp.list_copies() == [])

# ── smart playlist with a Country rule: saved without it, full copy kept locally
mixed = {"conditions": [{"field": "genre", "op": "is", "values": ["Rock"], "negate": False},
                        {"field": "country", "op": "is", "values": ["CA"], "negate": False}]}
r = pr.create_playlist(pr.PlaylistCreate(name="Canadian Rock", criteria=mixed))
spid = r["playlist"]["id"]
copy = r.get("local_copy") or {}
check("app-only rule: local copy reported", copy.get("dropped") == 1 and copy.get("reason") == "app_only" and Path(copy.get("path", "")).is_file(), copy)
check("navidrome rules hold only the other rule", "country" not in str(STORE[spid]["rec"]["rules"]).lower() and "genre" in str(STORE[spid]["rec"]["rules"]).lower())
saved = Path(copy["path"]).read_text(encoding="utf-8")
check("local copy keeps every rule", '"country"' in saved and '"genre"' in saved and "not_saved_to_navidrome" in saved)
check("listing finds it", [c["name"] for c in lp.list_copies()] == ["Canadian Rock"] and pr.list_local_copies()["playlists"][0]["navidrome_id"] == spid)

# saving the same playlist again overwrites its copy
r = pr.update_playlist(spid, pr.PlaylistUpdate(criteria=mixed))
check("update overwrites the same copy", len(lp.list_copies()) == 1 and r["local_copy"]["file"] == copy["file"], r.get("local_copy"))
# once the Country rule is gone the copy is removed
r = pr.update_playlist(spid, pr.PlaylistUpdate(criteria=plain))
check("copy removed when everything fits in Navidrome", "local_copy" not in r and lp.list_copies() == [])

# ── only app-only rules: saved as the artists that match today (a snapshot), the full rule kept in a local copy
from app import artist_origin as ao  # noqa: E402
ORIGINS = {"rush": ("Canada", "Toronto"), "cher": ("United States", "El Centro"), "bryan adams": ("Canada", "Kingston")}
ao.origin_for = lambda name: {"country_code": "", "country": ORIGINS.get(name.strip().lower(), ("", ""))[0],
                              "area": ORIGINS.get(name.strip().lower(), ("", ""))[1], "begin_area": "", "source": "manual"}
nr.get_artist_rows = lambda config: [{"artist": n, "genres": []} for n in ("Rush", "Cher", "Bryan Adams", "Various Artists")]
before = len(lp.list_copies())
ca = {"conditions": [{"field": "country", "op": "is", "values": ["Canada"], "negate": False}]}
r = pr.create_playlist(pr.PlaylistCreate(name="CA", criteria=ca))
sid = r["playlist"]["id"]
rules_txt = str(STORE[sid]["rec"]["rules"])
check("only-Country playlist saved as its artists", "Rush" in rules_txt and "Bryan Adams" in rules_txt and "Cher" not in rules_txt and "country" not in rules_txt.lower(), rules_txt)
check("...and says how many", r.get("region_snapshot") == 2, r.get("region_snapshot"))
check("...with the Country rule kept in a local copy", len(lp.list_copies()) == before + 1 and "local_copy" in r)
st, msg = code(pr.create_playlist, pr.PlaylistCreate(name="Nowhere", criteria={"conditions": [{"field": "area", "op": "is", "values": ["Atlantis"], "negate": False}]}))
check("a region nobody matches is refused", st == 422 and "No artist" in msg, (st, msg))

# ── Navidrome refuses the rules: copy kept, error says where
CALLS["reject"] = True
st, msg = code(pr.create_playlist, pr.PlaylistCreate(name="Refused", criteria=plain))
check("refused rules: 422 naming the local copy", st == 422 and "local copy was saved" in msg and len(lp.list_copies()) == 2, (st, msg, len(lp.list_copies())))
st, msg = code(pr.update_playlist, spid, pr.PlaylistUpdate(criteria=plain))
check("refused update keeps the edit locally", st == 422 and "local copy was saved" in msg, (st, msg))
CALLS["reject"] = False

# ── standard copy of a smart playlist
r = pr.create_playlist(pr.PlaylistCreate(name="Smart A", criteria=plain, standard_copy="Smart A (list)"))
std = r.get("standard") or {}
check("standard copy: regular playlist with today's matches, repeats dropped",
      std and not std["playlist"]["smart"] and STORE[std["playlist"]["id"]]["songs"] == ["t1", "t2", "t3"] and std["track_count"] == 3, std)
nr.query_playlist_track_ids = lambda config, criteria, random_seed="": []
r = pr.create_playlist(pr.PlaylistCreate(name="Smart B", criteria=plain, standard_copy="B list"))
check("no matches: smart playlist saved, standard copy skipped with a note", "standard" not in r and "No track matches" in r.get("standard_error", ""), r.get("standard_error"))

# ── local copies open in the Playlists tab
nr.query_playlist_track_ids = lambda config, criteria, random_seed="": ["t1", "t2", "t2"]
nr.get_tracks_by_ids = lambda config, ids: [{"id": i} for i in ids]
r = pr.create_playlist(pr.PlaylistCreate(name="Canadian Rock 2", criteria=mixed))
lid = r["playlist"]["id"]
lst = pr.list_local_copies()["playlists"]
mine = [p for p in lst if p["name"] == "Canadian Rock 2"]
check("local list: header with count, flagged local", len(mine) == 1 and mine[0]["local"] and mine[0]["song_count"] == 2 and mine[0]["id"].startswith("local:"), mine)
d = pr.get_local_copy(mine[0]["file"])
check("local detail: full rules and tracks", [t["id"] for t in d["tracks"]] == ["t1", "t2"] and "country" in str(d["criteria"]).lower() and d["rules_editable"], d["playlist"])
STORE.pop(lid)
check("local detail: not editable once its Navidrome playlist is gone", pr.get_local_copy(mine[0]["file"])["rules_editable"] is False)
check("path-like names refused", code(pr.get_local_copy, "../config.json")[0] == 404 and code(pr.delete_local_copy, "..\\x.json")[0] == 404)
pr.delete_local_copy(mine[0]["file"])
check("local delete", code(pr.get_local_copy, mine[0]["file"])[0] == 404)

# ── playlist pictures
import struct, zlib  # noqa: E402


def png(w=4, h=4, shade=0):
    raw = b"".join(b"\x00" + bytes([shade, 80, 160]) * w for _ in range(h))
    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


IMG_DIR = tempfile.mkdtemp()
CFG = {"navidrome_url": "u", "navidrome_username": "me", "navidrome_password": "p", "playlist_image_dir": IMG_DIR}
pr.load_config = lambda: dict(CFG)
pi.load_config = lambda: dict(CFG)
SAVED = {}
pr.save_config = lambda c: (SAVED.update(c), CFG.update(c))
UP = {"n": 0, "del": 0}
nn.upload_playlist_image = lambda *a: (UP.__setitem__("n", UP["n"] + 1) or True)
nn.delete_playlist_image = lambda *a: (UP.__setitem__("del", UP["del"] + 1) or True)

r = pr.create_playlist(pr.PlaylistCreate(name="Pic"))
ipid = r["playlist"]["id"]
check("sniff accepts png, refuses text", pi.sniff(png()) == ".png" and pi.sniff(b"hello world....") is None)
check("names are plain image files only", pi.safe_name("a.png") == "a.png" and pi.safe_name("../a.png") is None and pi.safe_name("a.txt") is None and pi.safe_name(".hid.png") is None)

pi.download = lambda url: (png(shade=10), "cover art.png")
r = pr.set_playlist_image(ipid, pr.ImageSet(url="http://x/cover%20art.png"))
fname = r["image"]["name"]
check("URL image saved in the folder and used", (Path(IMG_DIR) / fname).is_file() and r["navidrome_uploaded"] and pi.has_image(ipid), r)
r2 = pr.set_playlist_image(ipid, pr.ImageSet(url="http://x/other.png"))
check("same picture twice is one file", r2["image"]["name"] == fname and len(pi.list_images(CFG)) == 1)
check("bad url refused", code(pr.set_playlist_image, ipid, pr.ImageSet(url=""))[0] == 422)
pi.download = lambda url: (b"<html>nope</html>", "x.png")
check("non-image download refused", code(pr.set_playlist_image, ipid, pr.ImageSet(url="http://x/y"))[0] == 422)

class FakeReq:
    def __init__(self, data): self._d = data
    async def body(self): return self._d

r = asyncio.run(pr.upload_playlist_image(ipid, FakeReq(png(shade=99)), "From Disk.png"))
check("uploaded file is saved and becomes the picture", r["image"]["name"].startswith("From-Disk-") and pi.assigned_path(ipid).name == r["image"]["name"], r)
check("upload of a non-image refused", code(lambda: asyncio.run(pr.upload_playlist_image(ipid, FakeReq(b"zzz"), "a.png")))[0] == 422)
check("folder lists both pictures", len(pr.list_images()["images"]) == 2)

r = pr.set_playlist_image(ipid, pr.ImageSet(file=fname))
check("pick from the folder", pi.assigned_path(ipid).name == fname)
check("unknown or path-like file refused", code(pr.set_playlist_image, ipid, pr.ImageSet(file="../x.png"))[0] == 404)
body, ctype = pi.render(pi.assigned_path(ipid), 2)
check("cover is scaled", ctype in ("image/jpeg", "image/png") and len(body) > 0)
resp = pr.playlist_cover(ipid, 300)
check("cover route serves the chosen picture", resp.status_code == 200)
check("others' playlists refused", code(pr.set_playlist_image, "nope", pr.ImageSet(file=fname))[0] in (403, 404))

pr.remove_playlist_image(ipid)
check("remove clears the choice, keeps the file", not pi.has_image(ipid) and (Path(IMG_DIR) / fname).is_file() and UP["del"] == 1)

# local copy can have a picture too (no Navidrome upload)
n0 = UP["n"]
mixed2 = {"conditions": [{"field": "genre", "op": "is", "values": ["Rock"], "negate": False}, {"field": "country", "op": "is", "values": ["CA"], "negate": False}]}
lr = pr.create_playlist(pr.PlaylistCreate(name="Local Pic", criteria=mixed2))
lid2 = "local:" + lr["local_copy"]["file"]
pr.set_playlist_image(lid2, pr.ImageSet(file=fname))
check("local copy picture: stored, not sent to Navidrome", pi.has_image(lid2) and UP["n"] == n0)

NEW = tempfile.mkdtemp()
out = pr.set_image_folder(pr.ImageFolder(path=os.path.join(NEW, "sub")))
check("folder can be changed (created) and is saved", SAVED.get("playlist_image_dir", "").endswith("sub") and Path(SAVED["playlist_image_dir"]).is_dir() and out["images"] == [])

# ── subfolders of the image folder
(Path(IMG_DIR) / "cats" / "tabby").mkdir(parents=True)
(Path(IMG_DIR) / ".hidden").mkdir()
CFG["playlist_image_dir"] = IMG_DIR
pi.download = lambda url: (png(shade=33), "kitten.png")
r = pr.set_playlist_image(ipid, pr.ImageSet(url="http://x/kitten.png", subfolder="cats"))
check("URL image saved into the chosen subfolder", r["image"]["name"].startswith("cats/kitten-") and (Path(IMG_DIR) / r["image"]["name"]).is_file(), r)
check("picture in a subfolder is the playlist's cover", pi.assigned_path(ipid) == Path(IMG_DIR) / r["image"]["name"])
r = asyncio.run(pr.upload_playlist_image(ipid, FakeReq(png(shade=44)), "deep.png", "cats/tabby"))
check("upload into a nested subfolder", r["image"]["name"].startswith("cats/tabby/deep-"), r)
top = pr.list_images("")
check("top level lists folders (hidden skipped) and its own pictures only", [f["name"] for f in top["folders"]] == ["cats"] and top["sub"] == "" and top["parent"] is None and all("/" not in i["path"] for i in top["images"]), top["folders"])
cats = pr.list_images("cats")
check("subfolder lists its folders, pictures and parent", [f["path"] for f in cats["folders"]] == ["cats/tabby"] and len(cats["images"]) == 1 and cats["parent"] == "", cats)
check("nested parent", pr.list_images("cats/tabby")["parent"] == "cats")
for bad in ("../x", "cats/../..", "/etc", "C:/x", ".hidden", "cats/./tabby"):
    check(f"path {bad!r} refused", code(pr.list_images, bad)[0] == 404 or pi.safe_rel(bad, False) in (None, "cats/tabby"), bad)
check("save into an outside subfolder refused", code(pr.set_playlist_image, ipid, pr.ImageSet(url="http://x/a.png", subfolder="../out"))[0] == 422)
check("file by relative path served", code(pr.image_file, "cats/tabby/" + r["image"]["name"].split("/")[-1])[0] == 200 and code(pr.image_file, "../map.json")[0] == 404)

# ── card order
check("order starts empty", pr.get_order()["ids"] == [])
out = pr.put_order(pr.PlaylistOrder(ids=["b", "a", "b", "", "local:x__1.json"]))
check("order saved without repeats or blanks", out["ids"] == ["b", "a", "local:x__1.json"] and pr.get_order()["ids"] == out["ids"])
pr.reset_order()
check("order reset", pr.get_order()["ids"] == [])

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
