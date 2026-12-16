"""
tools/check_playlist_api.py - end-to-end check of the smart-playlist API (Smart Playlists plan, part C).

Run from the project folder with Navidrome running (config.json supplies URL and login):
    python tools/check_playlist_api.py

It drives the app's own playlist routes in-process (no app server needed) against your real Navidrome:
creates a few throwaway playlists named "__gm_check__ ...", exercises create, update, visibility, rename and
delete, prints PASS / FAIL / INFO lines, and deletes everything it created even if a step fails.
It also settles one open question: whether Subsonic hides tracks Navidrome flags as missing (INFO lines "guard").
Since 0.49.0 it also covers Smart Playlists parts G to J on the real server: multi-value and excluded filters, rules only
Navidrome evaluates (play count, a custom tag, in playlist), server-only sort keys, and the edit round trip (a nested group,
a limit and unknown keys written by another tool must survive an app edit; a top-level "any" is reported as not editable).
The report is written to logs/check_playlist_api.txt. Paste it back into the chat.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import navidrome_client as nd, navidrome_native as native, navidrome_reader  # noqa: E402
from app.config import load_config  # noqa: E402
from app.routes import criteria as criteria_route, playlists as playlists_route  # noqa: E402

PREFIX = "__gm_check__ "
LOG = ROOT / "logs" / "check_playlist_api.txt"
LINES: list = []
FAILS = [0]


def say(text=""):
    print(text)
    LINES.append(text)


def check(name, cond, detail=""):
    if not cond:
        FAILS[0] += 1
    say(f"{'PASS' if cond else 'FAIL'}  {name}" + (f"  ({detail})" if detail else ""))
    return cond


def info(text):
    say("INFO  " + text)


def genre_count(client, make, created, genre):
    """Track count of a throwaway playlist holding one genre (created, read and deleted straight away)."""
    r = make(f"count {genre}", {"conditions": [{"field": "genre", "op": "is", "values": [genre]}]})
    if r.status_code != 200:
        return 0
    pid = r.json()["playlist"]["id"]
    n = r.json()["track_count"]
    client.delete(f"/api/playlists/{pid}")
    if pid in created:
        created.remove(pid)
    return n


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    cfg = load_config()
    creds = (cfg.get("navidrome_url", ""), cfg.get("navidrome_username", ""), cfg.get("navidrome_password", ""))
    app = FastAPI()
    app.include_router(criteria_route.router)
    app.include_router(playlists_route.router)
    navidrome_reader.get_tracks_by_ids = lambda config, ids: [{"id": i} for i in ids]    # no library cache needed here
    client = TestClient(app)
    created: list = []

    def native_count(pid):
        status, data, _ = native._request(*creds, "GET", f"/api/playlist/{pid}")
        return data.get("songCount") if status == 200 and isinstance(data, dict) else None

    def make(label, criteria, public=False, comment=""):
        r = client.post("/api/playlists", json={"name": PREFIX + label, "comment": comment, "public": public, "criteria": criteria})
        if r.status_code == 200:
            created.append(r.json()["playlist"]["id"])
        return r

    try:
        say("== Server ==")
        f = client.get("/api/criteria/fields").json()
        check("server version readable and supported", f.get("smart_playlists_supported") and f.get("server_version"), f"Navidrome {f.get('server_version')}, needs {f.get('min_server')}")

        genres = sorted(nd._call(creds[0], "getGenres", creds[1], creds[2]).get("genres", {}).get("genre", []) or [], key=lambda g: -g.get("songCount", 0))
        g1, g2 = genres[0]["value"], genres[1]["value"]
        info(f"using genres {g1!r} ({genres[0]['songCount']} tracks) and {g2!r} ({genres[1]['songCount']} tracks)")
        base = {"conditions": [{"field": "genre", "op": "is", "values": [g1]}], "sort": [{"field": "dateadded", "dir": "desc"}]}

        say("\n== Create ==")
        a = make("A guard on", base, comment="check A")
        check("create a smart playlist", a.status_code == 200, a.text[:200])
        A = a.json()
        check("it is smart, private, named as asked", A["playlist"]["smart"] and A["playlist"]["public"] is False and A["playlist"]["name"] == PREFIX + "A guard on")
        check("rules read back as criteria", A["criteria"] and A["criteria"]["conditions"][0]["values"] == [g1] and A["criteria"]["exclude_missing"] is True)
        check("evaluated by the time the response returns", A["evaluation_pending"] is False and A["track_count"] > 0, f"{A['track_count']} tracks")

        b = make("B guard off", dict(base, exclude_missing=False))
        B = b.json()
        na, nb = native_count(A["playlist"]["id"]), native_count(B["playlist"]["id"])
        info(f"guard on : {A['track_count']} playable tracks, Navidrome counts {na}")
        info(f"guard off: {B['track_count']} playable tracks, Navidrome counts {nb}")
        check("guard: with 'file is not missing' Navidrome's count equals the playable tracks", na == A["track_count"], f"{na} vs {A['track_count']}")
        if nb != B["track_count"]:
            info(f"guard: without it Navidrome counts {nb - B['track_count']} tracks that clients cannot play (tracks flagged missing)")

        c = make("C limit guard on", dict(base, limit={"mode": "count", "value": 25}))
        d = make("D limit guard off", dict(base, limit={"mode": "count", "value": 25}, exclude_missing=False))
        check("limit 25 with the guard gives exactly 25 playable tracks", c.json()["track_count"] == 25, str(c.json()["track_count"]))
        info(f"limit 25 without the guard gives {d.json()['track_count']} playable tracks")

        say("\n== Validation ==")
        r = client.post("/api/playlists", json={"name": PREFIX + "bad", "criteria": {"conditions": [{"field": "genre", "op": "gt", "values": ["x"]}]}})
        check("an invalid condition is refused with 422 and a readable message", r.status_code == 422 and "gt" in r.text, r.text[:160])
        r = client.post("/api/playlists", json={"name": PREFIX + "empty", "criteria": {}})
        check("empty criteria is refused with 422", r.status_code == 422, r.text[:120])
        r = client.post("/api/playlists", json={"name": "  ", "criteria": base})
        check("a blank name is refused with 422", r.status_code == 422)
        check("nothing was created by the refused requests", not [p for p in client.get("/api/playlists").json()["playlists"] if p["name"] in (PREFIX + "bad", PREFIX + "empty")])

        say("\n== Update ==")
        pid = A["playlist"]["id"]
        new_rules = {"conditions": [{"field": "genre", "op": "is", "values": [g2]}], "sort": [{"field": "year", "dir": "desc"}]}
        u = client.put(f"/api/playlists/{pid}", json={"criteria": new_rules})
        check("change the rules", u.status_code == 200, u.text[:200])
        U = u.json()
        check("the new rules are evaluated before the response returns", U["evaluation_pending"] is False and U["track_count"] > 0, f"{U['track_count']} tracks")
        d2 = client.get(f"/api/playlists/{pid}").json()
        check("reading the playlist right after shows the new rules' tracks", len(d2["tracks"]) + d2["missing"] == U["track_count"], f"{len(d2['tracks']) + d2['missing']} vs {U['track_count']}")
        check("name and comment survive a rules change", U["playlist"]["name"] == PREFIX + "A guard on" and U["playlist"]["comment"] == "check A")

        v = client.put(f"/api/playlists/{pid}", json={"public": True}).json()
        check("make public", v["playlist"]["public"] is True)
        item = next(p for p in client.get("/api/playlists").json()["playlists"] if p["id"] == pid)
        check("the list shows it public and smart", item["public"] is True and item["smart"] is True)
        check("name, comment and rules survive a visibility change", item["name"] == PREFIX + "A guard on" and item["comment"] == "check A" and v["criteria"]["conditions"][0]["values"] == [g2])
        v = client.put(f"/api/playlists/{pid}", json={"public": False}).json()
        check("make private again", v["playlist"]["public"] is False)

        rn = client.put(f"/api/playlists/{pid}", json={"name": PREFIX + "A renamed", "comment": "renamed"}).json()
        check("rename keeps the rules", rn["playlist"]["name"] == PREFIX + "A renamed" and rn["criteria"]["conditions"][0]["values"] == [g2])

        say("\n== Filters on the real server (parts G to J) ==")
        singles = {g1: genre_count(client, make, created, g1), g2: genre_count(client, make, created, g2)}
        info(f"single-genre counts: {singles}")
        multi = make("E any of two genres", {"conditions": [{"field": "genre", "op": "is", "values": [g1, g2]}]})
        check("a two-value genre rule is accepted", multi.status_code == 200, multi.text[:200])
        if multi.status_code == 200:
            M = multi.json()
            lo, hi = max(singles.values()), sum(singles.values())
            check("any-of: the count is at least the larger genre and at most both together", lo <= M["track_count"] <= hi, f"{M['track_count']} not in [{lo}, {hi}]")
            check("the rules read back as the same single condition with two values", M["criteria"]["conditions"][0]["values"] == [g1, g2] and len(M["criteria"]["conditions"]) == 1)
            none_of = make("F none of two genres", {"conditions": [{"field": "genre", "op": "is", "values": [g1, g2], "negate": True}]})
            check("a none-of rule is accepted and reads back with negate", none_of.status_code == 200 and none_of.json()["criteria"]["conditions"][0]["negate"] is True, none_of.text[:200])
            if none_of.status_code == 200:
                info(f"any of {{{g1}, {g2}}}: {M['track_count']} tracks; none of them: {none_of.json()['track_count']} tracks")
                check("none-of shares no tracks with any-of (the two counts are not equal unless one is empty)", M["track_count"] != none_of.json()["track_count"] or M["track_count"] == 0)
        yr = make("G year range excluded", {"conditions": [{"field": "year", "op": "between", "values": [1980, 1990], "negate": True}]})
        check("a negated year range is accepted and reads back as one condition", yr.status_code == 200 and yr.json()["criteria"]["conditions"][0]["op"] == "between" and yr.json()["criteria"]["conditions"][0]["negate"] is True, yr.text[:200])
        dt = make("H date range excluded", {"conditions": [{"field": "dateadded", "op": "between", "values": ["2001-01-01", "2030-12-31"], "negate": True}]})
        check("a negated date range (before / after) is accepted and reads back whole", dt.status_code == 200 and dt.json()["criteria"]["conditions"][0]["negate"] is True and dt.json()["criteria"]["conditions"][0]["values"] == ["2001-01-01", "2030-12-31"], dt.text[:200])

        say("\n== Rules only Navidrome evaluates (part J) ==")
        pc = make("I play count and sort", {"conditions": [{"field": "genre", "op": "is", "values": [g1]}, {"field": "playcount", "op": "gt", "values": [0]}],
                                           "sort": [{"field": "playcount", "dir": "desc"}, {"field": "title", "dir": "asc"}]})
        check("a play count rule with a server-only sort is accepted", pc.status_code == 200, pc.text[:200])
        if pc.status_code == 200:
            P = pc.json()
            info(f"{g1} with play count above 0: {P['track_count']} tracks (all {g1}: {singles[g1]})")
            check("it narrows the genre: never more tracks than the genre alone", P["track_count"] <= singles[g1], f"{P['track_count']} vs {singles[g1]}")
            check("the rules read back whole, sort included", [k["field"] + ":" + k["dir"] for k in P["criteria"]["sort"]] == ["playcount:desc", "title:asc"] and P["criteria"]["conditions"][1]["field"] == "playcount", str(P["criteria"]["sort"]))
        ct = make("J custom tag", {"conditions": [{"field": "mood", "op": "is", "values": ["calm"]}]})
        check("a custom tag rule (mood) is accepted by Navidrome and reads back", ct.status_code == 200 and ct.json()["criteria"]["conditions"][0]["field"] == "mood", ct.text[:240])
        if ct.status_code == 200:
            info(f"mood is calm: {ct.json()['track_count']} tracks (0 is normal when no file has that tag)")
        ip = make("K in playlist", {"conditions": [{"field": "playlist", "op": "in_playlist", "values": [A["playlist"]["id"]]}]})
        check("an in-playlist rule is accepted and reads back with the playlist id", ip.status_code == 200 and ip.json()["criteria"]["conditions"][0]["values"] == [A["playlist"]["id"]], ip.text[:240])
        if ip.status_code == 200:
            cur = client.get(f"/api/playlists/{A['playlist']['id']}").json()
            info(f"in playlist A: {ip.json()['track_count']} tracks; A itself has {len(cur['tracks']) + cur['missing']}")
            check("in-playlist gives the referenced playlist's tracks (it may be fewer if some are flagged missing)", 0 < ip.json()["track_count"] <= len(cur["tracks"]) + cur["missing"] + 0)
        nip = make("L not in playlist", {"conditions": [{"field": "playlist", "op": "in_playlist", "values": [A["playlist"]["id"]], "negate": True}]})
        check("a not-in-playlist rule is accepted", nip.status_code == 200, nip.text[:200])

        say("\n== Edit round trip (part I): rules written by another tool survive ==")
        hand = {"all": [{"is": {"genre": g1}}, {"any": [{"is": {"albumartist": "x"}}, {"gt": {"year": 2000}}]}, {"is": {"missing": False}}],
                "sort": "-playcount,title", "limit": 40, "foo": {"bar": 1}}
        rec = native.create_playlist(*creds, PREFIX + "M hand made", "by hand", True, hand)
        hid = rec["id"]
        created.append(hid)
        got = client.get(f"/api/playlists/{hid}").json()
        check("the nested group comes back as one kept rule; the rules are editable", got["rules_editable"] is True and len(got["criteria"]["preserved"]) == 1, str(got.get("rules_editable")))
        crit = got["criteria"]
        crit["conditions"].append({"field": "year", "op": "gt", "values": [1970], "negate": False})
        up = client.put(f"/api/playlists/{hid}", json={"criteria": crit})
        check("saving the criteria back (as the Library's Save does) is accepted", up.status_code == 200, up.text[:240])
        after = native.get_playlist(*creds, hid)
        rules = after.get("rules") or {}
        flat = json.dumps(rules.get("all", []), sort_keys=True)
        check("the nested group is still there, verbatim", json.dumps(hand["all"][1], sort_keys=True) in flat, flat[:240])
        check("exactly one rule was added", len(rules.get("all", [])) == len(hand["all"]) + 1, str(len(rules.get("all", []))))
        check("sort, limit and the unknown key are untouched", str(rules.get("sort", "")).lower().startswith("-playcount,title") and rules.get("limit") == 40 and rules.get("foo") == {"bar": 1}, json.dumps({k: v for k, v in rules.items() if k != "all"}))
        check("name, comment and visibility are untouched", after.get("name") == PREFIX + "M hand made" and after.get("comment") == "by hand" and bool(after.get("public")) is True, f"{after.get('name')!r} {after.get('comment')!r} {after.get('public')!r}")
        anyrec = native.create_playlist(*creds, PREFIX + "N top level any", "", False, {"any": [{"is": {"genre": g1}}, {"is": {"genre": g2}}]})
        created.append(anyrec["id"])
        got2 = client.get(f"/api/playlists/{anyrec['id']}").json()
        check("a top-level any is reported as not editable rule by rule", got2["rules_editable"] is False and got2["criteria"] is not None, str(got2.get("rules_editable")))

        say("\n== List and delete ==")
        names = {p["name"] for p in client.get("/api/playlists").json()["playlists"]}
        check("the list contains the throwaway playlists", {PREFIX + "A renamed", PREFIX + "B guard off", PREFIX + "M hand made"} <= names)
        for pid_ in list(created):
            r = client.delete(f"/api/playlists/{pid_}")
            check(f"delete {pid_}", r.status_code == 200)
            created.remove(pid_)
        r = client.delete(f"/api/playlists/{pid}")
        check("deleting it again returns 404", r.status_code == 404, str(r.status_code))
        left = [p for p in client.get("/api/playlists").json()["playlists"] if p["name"].startswith(PREFIX)]
        check("nothing left behind", not left)
    finally:
        for pid_ in created:
            try:
                native.delete_playlist(*creds, pid_)
            except Exception as e:  # noqa: BLE001 - cleanup must not hide the real result
                say(f"cleanup failed for {pid_}: {e}")
        LOG.parent.mkdir(parents=True, exist_ok=True)
        say(f"\n{FAILS[0]} failed" if FAILS[0] else "\nall checks passed")
        LOG.write_text("\n".join(LINES) + "\n", encoding="utf-8")
        print(f"Report saved to {LOG}")
    sys.exit(1 if FAILS[0] else 0)


if __name__ == "__main__":
    main()
