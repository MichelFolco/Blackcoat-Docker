#!/usr/bin/env python3
"""Runs tools/toast_smoke.mjs (the toast card helpers). Skips cleanly without node."""
import shutil
import subprocess
import sys
from pathlib import Path

node = shutil.which("node")
if not node:
    print("SKIPPED  toast smoke test (node is not installed)")
    sys.exit(0)
r = subprocess.run([node, str(Path(__file__).with_name("toast_smoke.mjs"))], capture_output=True, text=True)
sys.stdout.write(r.stdout)
sys.stderr.write(r.stderr)
sys.exit(r.returncode)
