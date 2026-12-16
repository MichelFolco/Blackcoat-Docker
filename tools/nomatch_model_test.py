#!/usr/bin/env python3
"""Runs tools/nomatch_model_test.mjs (the NO MATCH parser against real beets 2.10 transcripts). Skips without node."""
import shutil
import subprocess
import sys
from pathlib import Path

node = shutil.which("node")
if not node:
    print("SKIPPED  nomatch parser test (node is not installed)")
    sys.exit(0)
r = subprocess.run([node, str(Path(__file__).with_name("nomatch_model_test.mjs"))], capture_output=True, text=True)
sys.stdout.write(r.stdout)
sys.stderr.write(r.stderr)
sys.exit(r.returncode)
