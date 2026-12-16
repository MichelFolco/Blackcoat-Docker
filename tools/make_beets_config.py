#!/usr/bin/env python3
"""Write a starter beets config (data/beets_config.starter.yaml) for a new install. Standard library only.

Never overwrites: when beets already has a config.yaml (in $BEETSDIR or the platform default folder), nothing is written.

Run (setup.bat does this):  python tools/make_beets_config.py "D:/Music"
Exit codes: 0 written or already present, 1 bad input.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "data" / "beets_config.starter.yaml"


def beets_dir() -> Path:
    """beets' own config folder: $BEETSDIR, else %APPDATA%\\beets (Windows) or ~/.config/beets."""
    env = os.environ.get("BEETSDIR")
    if env:
        return Path(env)
    if sys.platform.startswith("win") and os.environ.get("APPDATA"):
        return Path(os.environ["APPDATA"]) / "beets"
    return Path.home() / ".config" / "beets"


def render(music_dir: str, folder: Path) -> str:
    """The template with the music folder, library file and log file filled in (forward slashes: valid YAML, valid on Windows)."""
    fwd = lambda p: str(p).replace("\\", "/")
    text = TEMPLATE.read_text(encoding="utf-8")
    return (text.replace("__DIRECTORY__", fwd(music_dir))
                .replace("__LIBRARY__", fwd(folder / "library.db"))
                .replace("__LOG__", fwd(folder / "beets.log")))


def main(argv: list[str]) -> int:
    music = (argv[1] if len(argv) > 1 else "").strip().strip('"')
    if not music:
        print("No music folder given; no beets config written.")
        return 1
    folder = beets_dir()
    target = folder / "config.yaml"
    if target.exists():
        print(f"beets already has a config ({target}); left untouched.")
        return 0
    folder.mkdir(parents=True, exist_ok=True)
    target.write_text(render(music, folder), encoding="utf-8", newline="\n")
    print(f"Wrote {target}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
