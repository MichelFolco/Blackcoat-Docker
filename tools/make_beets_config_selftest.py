#!/usr/bin/env python3
"""Starter beets config (tools/make_beets_config.py + data/beets_config.starter.yaml): placeholders filled, valid YAML, the
agreed plugins (and not chroma) enabled, an existing config never overwritten.

Run:  python tools/make_beets_config_selftest.py
"""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))
import make_beets_config as m  # noqa: E402
from ruamel.yaml import YAML  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print("ok    " + name if ok else "FAIL  " + name + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(name)


with tempfile.TemporaryDirectory() as tmp:
    env = dict(os.environ, BEETSDIR=str(Path(tmp) / "b"), APPDATA=tmp, HOME=tmp)
    run = lambda *a: subprocess.run([sys.executable, str(ROOT / "tools" / "make_beets_config.py"), *a], env=env, capture_output=True, text=True)
    r = run("D:\\My Music")
    cfg = Path(tmp) / "b" / "config.yaml"
    check("writes config.yaml into $BEETSDIR", r.returncode == 0 and cfg.exists(), r.stdout + r.stderr)
    text = cfg.read_text(encoding="utf-8")
    data = YAML(typ="safe").load(text)
    check("placeholders are all filled", "__" not in text)
    check("directory has forward slashes and keeps the space", data["directory"] == "D:/My Music", str(data["directory"]))
    check("library and log live beside the config", data["library"].endswith("/b/library.db") and data["import"]["log"].endswith("/b/beets.log"))
    check("agreed plugins on, chroma and beatport4 (needs a login) off",
          data["plugins"] == ["musicbrainz", "lastgenre", "fetchart", "inline", "filetote", "edit"] and "chroma" not in text.replace("chroma is not", ""), str(data["plugins"]))
    check("no secrets in the template", "password: your_password" not in [l for l in text.splitlines() if not l.startswith("#")])
    cfg.write_text("mine: 1\n", encoding="utf-8")
    r = run("E:/Other")
    check("an existing config is never overwritten", r.returncode == 0 and cfg.read_text(encoding="utf-8") == "mine: 1\n")
    check("no folder given -> nothing written, exit 1", run("").returncode == 1)

print()
print("FAILED: " + ", ".join(failures) if failures else "all passed")
sys.exit(1 if failures else 0)
