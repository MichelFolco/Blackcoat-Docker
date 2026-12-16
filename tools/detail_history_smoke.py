#!/usr/bin/env python3
"""Runs tools/detail_history_smoke.mjs (detail screens in the browser history, in a simulated browser).
Skips cleanly without node or jsdom."""
import shutil
import subprocess
import sys
from pathlib import Path

node = shutil.which("node")
if not node:
    print("SKIPPED  detail history smoke test (node is not installed)")
    sys.exit(0)
r = subprocess.run([node, str(Path(__file__).with_name("detail_history_smoke.mjs"))], capture_output=True, text=True)
sys.stdout.write(r.stdout)
sys.stderr.write(r.stderr)
sys.exit(r.returncode)
