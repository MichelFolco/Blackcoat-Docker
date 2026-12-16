#!/usr/bin/env python3
"""Self-test for app/beets_config_store.py (the single writer for beets config files).

    python tools/beets_config_selftest.py

Works on copies of two real beets configs (secrets replaced) in tools/fixtures/, inside a temp folder.
Checks round-trip fidelity (only the edited line changes, comments and line endings survive), secret masking,
backups and restore, the busy refusal, drift, multi-profile edits, the re-identify profile, the genre ignorelist
and the refusals for bad input.
"""
from __future__ import annotations

import difflib
import os
import shutil
import sys
import tempfile
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = Path(__file__).resolve().parent / "fixtures"
TMP = Path(tempfile.mkdtemp(prefix="gm_beets_cfg_"))
os.environ["GM_BEETS_BACKUP_DIR"] = str(TMP / "backups")
sys.path.insert(0, str(ROOT))

try:
    import ruamel.yaml  # noqa: F401
except Exception:  # noqa: BLE001
    print("SKIPPED: ruamel.yaml is not installed")
    sys.exit(0)

from app import beets_config_store as S  # noqa: E402
from app import beets_lock  # noqa: E402

PASSED, FAILED = [], []


def check(name):
    def deco(fn):
        try:
            fn()
            PASSED.append(name)
            print(f"ok    {name}")
        except Exception:  # noqa: BLE001
            FAILED.append(name)
            print(f"FAIL  {name}\n{traceback.format_exc()}")
        return fn
    return deco


def fresh():
    """New temp copies of the fixtures, and the paths dict the routes would build."""
    d = Path(tempfile.mkdtemp(dir=TMP))
    shutil.copy(FIX / "config_main.yaml", d / "main.yaml")
    shutil.copy(FIX / "config_nomatch.yaml", d / "nomatch.yaml")
    return d, {"intake": d / "main.yaml", "interactive": d / "nomatch.yaml", "reid": None}


def lines(p):
    return Path(p).read_bytes().decode("utf-8").replace("\r\n", "\n").splitlines()


def changed_lines(before, after):
    return [l for l in difflib.unified_diff(before, after, lineterm="", n=0) if not l.startswith(("---", "+++", "@@"))]


@check("one change touches one line; comments and CRLF survive")
def _():
    d, paths = fresh()
    before_bytes = (d / "main.yaml").read_bytes()
    assert b"\r\n" in before_bytes, "fixture should be CRLF"
    before = lines(d / "main.yaml")
    out = S.apply_changes(["intake"], paths, [{"path": ["import", "move"], "value": False}])
    assert out["results"][0]["changed"] is True
    after_bytes = (d / "main.yaml").read_bytes()
    assert after_bytes.count(b"\r\n") == after_bytes.count(b"\n"), "line endings must stay CRLF"
    diff = changed_lines(before, lines(d / "main.yaml"))
    assert len(diff) == 2 and "move" in diff[0] and "false" in diff[1], diff
    assert after_bytes.count(b"#") == before_bytes.count(b"#"), "a comment was lost"


@check("a no-op change writes nothing and makes no backup")
def _():
    d, paths = fresh()
    S.apply_changes(["intake"], paths, [{"path": ["import", "write"], "value": "yes"}])   # 'yes' is already there as text
    # "yes" and True differ as YAML text, so use the exact stored text to prove the idempotent path
    r = S.apply_changes(["intake"], paths, [{"path": ["import", "write"], "value": "yes"}])
    assert r["results"][0]["changed"] is False and r["results"][0]["backup"] is None


@check("every write makes a backup, and only the newest 20 are kept")
def _():
    d, paths = fresh()
    for i in range(23):
        S.apply_changes(["intake"], paths, [{"path": ["match", "strong_rec_thresh"], "value": 0.2 + i / 1000}])
    assert len(S.list_backups("intake")) == S.KEEP_BACKUPS, len(S.list_backups("intake"))


@check("restore brings an older file back (and backs up the current one)")
def _():
    d, paths = fresh()
    S.apply_changes(["intake"], paths, [{"path": ["import", "move"], "value": False}])
    name = S.list_backups("intake")[0]["name"]
    S.restore_backup("intake", paths, name)
    assert any("move: yes" in l for l in lines(d / "main.yaml"))
    for bad in ("../x", "interactive_20200101-000000_a.yaml", "intake_missing.yaml"):
        try:
            S.restore_backup("intake", paths, bad)
            raise AssertionError("expected a refusal for " + bad)
        except S.BeetsConfigError:
            pass


@check("secrets are masked in data and text, and a returned mask is never written")
def _():
    d, paths = fresh()
    prof = S.read_profile("intake", paths)
    assert prof["data"]["beatport4"]["password"] == S.MASK and prof["data"]["chroma"]["apikey"] == S.MASK
    assert "xxxxx" not in prof["text"] and "xxxxxxxx" not in prof["text"] and S.MASK in prof["text"]
    assert prof["data"]["beatport4"]["username"] == "your_username"
    S.apply_changes(["intake"], paths, [{"path": ["beatport4", "password"], "value": S.MASK},
                                        {"path": ["beatport4", "search_limit"], "value": 9}])
    text = (d / "main.yaml").read_text(encoding="utf-8")
    assert "password: xxxxx" in text and S.MASK not in text and "search_limit: 9" in text
    S.apply_changes(["intake"], paths, [{"path": ["beatport4", "password"], "value": "new-secret"}])
    assert "password: new-secret" in (d / "main.yaml").read_text(encoding="utf-8")


@check("raw save: masked values keep their stored secret; a mask without an original is refused")
def _():
    d, paths = fresh()
    text = S.read_profile("intake", paths)["text"].replace("count: 7", "count: 3")
    out = S.write_raw("intake", paths, text)
    assert out["changed"] is True
    saved = (d / "main.yaml").read_text(encoding="utf-8")
    assert "password: xxxxx" in saved and "count: 3" in saved and S.MASK not in saved
    try:
        S.write_raw("intake", paths, "beatport4:\n    token: '" + S.MASK + "'\n")
        raise AssertionError("expected a refusal")
    except S.BeetsConfigError as e:
        assert "masked" in str(e)


@check("bad input is refused and the file is untouched")
def _():
    d, paths = fresh()
    before = (d / "main.yaml").read_bytes()
    for bad_raw in ("import: [unclosed", "- just\n- a list\n"):
        try:
            S.write_raw("intake", paths, bad_raw)
            raise AssertionError("expected a refusal")
        except S.BeetsConfigError:
            pass
    try:
        S.apply_changes(["intake"], paths, [{"path": ["plugins"], "value": {"not": "a list"}}])
        raise AssertionError("expected a refusal")
    except S.BeetsConfigError:
        pass
    for bad_change in ({"path": [], "value": 1}, {"path": ["a"]}, {"value": 1}):
        try:
            S.apply_changes(["intake"], paths, [bad_change])
            raise AssertionError("expected a refusal")
        except S.BeetsConfigError:
            pass
    assert (d / "main.yaml").read_bytes() == before
    assert not list((d).glob("*.tmp"))


@check("edits are refused while a beets job runs")
def _():
    d, paths = fresh()
    token = beets_lock.acquire("import", "x", [str(d)])
    try:
        for action in (lambda: S.apply_changes(["intake"], paths, [{"path": ["import", "move"], "value": False}]),
                       lambda: S.write_raw("intake", paths, "import:\n    move: no\n"),
                       lambda: S.create_reid(paths, d / "reid.yaml"),
                       lambda: S.add_to_global_ignorelist(["Zork"], d / "main.yaml")):
            try:
                action()
                raise AssertionError("expected a busy refusal")
            except S.BeetsConfigBusy as e:
                assert e.status_code == 409
    finally:
        beets_lock.release(token)
    S.apply_changes(["intake"], paths, [{"path": ["import", "move"], "value": False}])      # fine afterwards


@check("one change list applies to several profiles; a missing file is skipped")
def _():
    d, paths = fresh()
    paths["reid"] = d / "missing.yaml"
    out = S.apply_changes(["intake", "interactive", "reid"], paths, [{"path": ["fetchart", "min_width"], "value": 800}])
    r = {x["key"]: x for x in out["results"]}
    assert r["intake"]["changed"] and r["interactive"]["changed"] and "skipped" in r["reid"]
    for name in ("main.yaml", "nomatch.yaml"):
        assert any("min_width: 800" in l for l in lines(d / name))
    assert not (d / "missing.yaml").exists()


@check("creating missing sections, deleting keys, lists and dicts")
def _():
    d, paths = fresh()
    S.apply_changes(["intake"], paths, [
        {"path": ["lastgenre", "ignorelist", "some artist"], "value": ["Pop", "Rock"]},
        {"path": ["brand_new", "nested", "flag"], "value": True},
        {"path": ["import", "log"], "delete": True},
        {"path": ["match", "preferred", "countries"], "value": ["DE", "NL"]},
    ])
    plain = S.read_profile("intake", paths)["data"]
    assert plain["lastgenre"]["ignorelist"]["some artist"] == ["Pop", "Rock"]
    assert plain["brand_new"]["nested"]["flag"] is True and "log" not in plain["import"]
    assert plain["match"]["preferred"]["countries"] == ["DE", "NL"]
    assert "*" in plain["lastgenre"]["ignorelist"], "the existing global list must survive"


@check("list add/remove changes only the named items")
def _():
    d, paths = fresh()
    before = S.read_profile("intake", paths)["data"]["plugins"]
    S.apply_changes(["intake"], paths, [{"path": ["plugins"], "remove": ["edit", "inline"]}, {"path": ["plugins"], "add": ["discogs", "chroma"]}])
    after = S.read_profile("intake", paths)["data"]["plugins"]
    assert after == [p for p in before if p not in ("edit", "inline")] + ["discogs"], after
    # applied to a profile with a different plugin list, the other items survive
    S.create_reid(paths, d / "reid.yaml")
    paths["reid"] = d / "reid.yaml"
    reid_before = S.read_profile("reid", paths)["data"]["plugins"]
    assert "lastgenre" not in reid_before
    S.apply_changes(["intake", "reid"], paths, [{"path": ["plugins"], "add": ["bandcamp"]}])
    assert S.read_profile("reid", paths)["data"]["plugins"] == reid_before + ["bandcamp"]
    assert "lastgenre" in S.read_profile("intake", paths)["data"]["plugins"]


@check("drift lists shared sections that differ from the Auto ID config")
def _():
    d, paths = fresh()
    dr = S.drift(paths)
    assert "plugin:lastgenre" in dr["interactive"], dr           # count 7 vs 5 and a longer ignorelist
    assert "paths" not in dr["interactive"] and "plugins" not in dr["interactive"], dr
    S.apply_changes(["interactive"], paths, [{"path": ["lastgenre"], "value": S.to_plain(S._read(d / "main.yaml")[0]["lastgenre"])}])
    assert "plugin:lastgenre" not in S.drift(paths).get("interactive", []), S.drift(paths)


@check("the re-identify profile: in place, no genre plugins, prompts; the source is untouched")
def _():
    d, paths = fresh()
    before = (d / "main.yaml").read_bytes()
    target = S.create_reid(paths, d / "config_LibraryReid.yaml")
    assert (d / "main.yaml").read_bytes() == before
    data = S.read_profile("reid", {**paths, "reid": target})["data"]
    imp = data["import"]
    assert imp["move"] is False and imp["copy"] is False and imp["write"] is True and imp["timid"] is True
    assert imp["quiet"] is False and imp["incremental"] is False and imp["none_rec_action"] == "ask"
    assert "lastgenre" not in data["plugins"] and "edit" not in data["plugins"] and "musicbrainz" in data["plugins"]
    assert data["lastgenre"]["auto"] is False and data["musicbrainz"]["genres"] is False
    assert data["musicbrainz"]["data_source_mismatch_penalty"] == 0.1 and data["match"]["strong_rec_thresh"] == 0.1
    assert data["beatport4"]["password"] == S.MASK, "secrets are copied but still masked on read"
    assert (d / "config_LibraryReid.yaml").read_text(encoding="utf-8").startswith("# Library re-identify profile")
    try:
        S.create_reid(paths, target)
        raise AssertionError("must not overwrite")
    except S.BeetsConfigError:
        pass


@check("the genre ignorelist: added once, deduped ignoring case, comments kept, backup made")
def _():
    d, paths = fresh()
    before = (d / "main.yaml").read_bytes()
    out = S.add_to_global_ignorelist(["Zork Metal", "pop", "hard"], d / "main.yaml")
    assert out["added"] == ["Zork Metal", "pop"] or out["added"] == ["Zork Metal", "pop"], out
    assert out["already_present"] == ["hard"], out
    again = S.add_to_global_ignorelist(["zork metal"], d / "main.yaml")
    assert again["added"] == [] and again["already_present"] == ["zork metal"]
    assert (d / "main.yaml").read_bytes().count(b"#") == before.count(b"#")
    assert len(S.list_backups("intake")) >= 1
    try:
        S.add_to_global_ignorelist(["x"], d / "does_not_exist.yaml")
        raise AssertionError("expected an error")
    except S.BeetsConfigError:
        pass


@check("profile listing and unconfigured profiles")
def _():
    d, paths = fresh()
    listing = S.list_profiles(paths)
    assert [p["key"] for p in listing["profiles"]] == ["intake", "interactive", "reid"]
    assert [p["exists"] for p in listing["profiles"]] == [True, True, False]
    assert S.read_profile("reid", paths)["exists"] is False
    r = S.resolve_paths({"main_beet_config": "", "no_match_beet_config": "C:/x.yaml", "reid_beet_config": ""})
    assert r["interactive"] == Path("C:/x.yaml") and r["reid"] is None


print(f"\n{len(PASSED)} passed, {len(FAILED)} failed")
sys.exit(1 if FAILED else 0)
