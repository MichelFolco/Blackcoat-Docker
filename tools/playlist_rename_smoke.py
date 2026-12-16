#!/usr/bin/env python3
"""Runs tools/playlist_rename_smoke.mjs (the playlist rename). Skips cleanly without node or jsdom."""
import shutil
import subprocess
import sys
from pathlib import Path

node = shutil.which("node")
if not node:
    print("SKIPPED  playlist rename smoke test (node is not installed)")
    sys.exit(0)
r = subprocess.run([node, str(Path(__file__).with_name("playlist_rename_smoke.mjs"))], capture_output=True, text=True)
sys.stdout.write(r.stdout)
sys.stderr.write(r.stderr)
sys.exit(r.returncode)
