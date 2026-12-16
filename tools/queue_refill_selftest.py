"""Auto DJ top-ups happen in the background: a skip never waits for Navidrome's similar-songs lookup,
and the queue stays usable while it runs.  Run: python tools/queue_refill_selftest.py"""
import pathlib
import sys
import tempfile
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from app import queue_store as qs  # noqa: E402

fails = 0


def check(label, ok):
    global fails
    print(("ok    " if ok else "FAIL  ") + label)
    if not ok:
        fails += 1


qs.SESSIONS_DIR = pathlib.Path(tempfile.mkdtemp())
calls = []


def slow_provider(seed, count, exclude=None):
    calls.append((seed, count))
    time.sleep(1.5)
    return [f"dj{i}" for i in range(count)]


events = []
qs.set_change_listener(lambda session, event, state: events.append(event)) if hasattr(qs, "set_change_listener") else None
qs.set_continuation_provider(slow_provider)

S = qs.DEFAULT_SESSION
qs.add(S, ["a", "b", "c"])
qs.advance(S)                     # a is current; Auto DJ has nothing lined up, so a background top-up starts

t0 = time.time()
r = qs.advance(S)
took = time.time() - t0
check("a skip returns at once while Auto DJ fetches (%.2fs)" % took, took < 0.5 and r["current"]["track_id"] == "b")

t0 = time.time()
qs.get_state(S)
check("the queue can be read while the lookup runs", time.time() - t0 < 0.5)

time.sleep(2.2)
st = qs.get_state(S)
auto = [i for i in st["items"] if i.get("is_automatic")]
check("Auto DJ songs arrive a moment later", len(auto) == 5 and len(calls) == 1)
check("the explicit track stays ahead of the Auto DJ ones", [i["track_id"] for i in st["items"]][0] == "c")

calls.clear()
qs.set_autoplay(S, False)
qs.advance(S)
time.sleep(0.3)
check("no top-up with Auto DJ off", not calls)

print("\nAll queue refill checks passed." if not fails else f"\n{fails} check(s) failed.")
sys.exit(1 if fails else 0)
