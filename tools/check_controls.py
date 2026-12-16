#!/usr/bin/env python3
"""Guard for the one-control-set rule.

Every play / pause / shuffle / add-to-queue / previous / next button in the web UI comes from GM.controls
(static/js/shared/controls.js: playPauseButtonHTML, playActions, transportButtons) or is the player bar's own markup in
index.html. This script fails when a view builds its own:

  1. the literal class `p-playpause` outside controls.js, index.html and the style guide
  2. a button whose title / label is Play, Shuffle, Add to queue, Previous track or Next track, in any file that is not
     on the allow-list below
  3. the retired round `.play-btn` row button (rows use GM.controls.trackIndexHTML)
  4. a CSS rule that gives a "play" selector its own background or border-radius (a bespoke play-button look)

Run:  python tools/check_controls.py        (also part of tools/check_all.py)
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATIC = ROOT / "static"

# Files that may define the controls themselves, or document them.
CLASS_ALLOWED = {"js/shared/controls.js", "index.html", "views/styleguide.js"}
TITLE_ALLOWED = {"js/shared/controls.js", "js/player.js", "views/styleguide.js",
                 "js/queue.js",       # a dialog title, not a control
                 "js/keybinds.js"}    # shortcut help text, not a control

TITLE_RE = re.compile(r"""(?:title|label)\s*:\s*['"](Play|Shuffle|Add to queue|Previous track|Next track)['"]""")
CSS_RULE_RE = re.compile(r"([^{}]+)\{([^{}]*)\}")
SELECTOR_OK = re.compile(r"p-playpause|playing|player|playlist|play-actions|play-count|display")


def rel(p: Path) -> str:
    return p.relative_to(STATIC).as_posix()


def main() -> int:
    problems: list[str] = []
    for p in sorted(STATIC.rglob("*")):
        if p.suffix not in {".js", ".html", ".css"} or "node_modules" in p.parts:
            continue
        r, text = rel(p), p.read_text(encoding="utf-8", errors="replace")
        if p.suffix in {".js", ".html"}:
            if "p-playpause" in text and r not in CLASS_ALLOWED:
                problems.append(f"{r}: builds its own `p-playpause` button; use GM.controls.playPauseButtonHTML / playActions / transportButtons")
            if "play-btn" in text and r != "views/styleguide.js":
                problems.append(f"{r}: uses the retired `play-btn`; rows use GM.controls.trackIndexHTML")
            if p.suffix == ".js" and r not in TITLE_ALLOWED:
                for m in TITLE_RE.finditer(text):
                    line = text.count("\n", 0, m.start()) + 1
                    problems.append(f"{r}:{line}: a '{m.group(1)}' button outside GM.controls; use playActions / transportButtons")
        else:
            for m in CSS_RULE_RE.finditer(re.sub(r"/\*.*?\*/", "", text, flags=re.S)):
                sel, body = m.group(1).strip(), m.group(2)
                if re.search(r"play|shuffle", sel, re.I) and not SELECTOR_OK.search(sel) and re.search(r"(^|;)\s*(background|border-radius)\s*:", body):
                    problems.append(f"{r}: `{' '.join(sel.split())[:70]}` restyles a play/shuffle control; the look lives in .p-playpause / .ui-icon-btn")
    if problems:
        print("check_controls: FAILED")
        for line in problems:
            print("  " + line)
        return 1
    print("check_controls: ok (one control set)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
