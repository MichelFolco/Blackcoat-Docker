"""Discover: artists the library lacks, ranked across the artists you listen to.

Each seed (an artist you play, with a MusicBrainz id) contributes its ListenBrainz similar artists (app/similar_artists.py,
cached 30 days). A seed's matches count by relative score (score / its best score), times the seed's weight (plays, star,
rating; capped so no favourite dominates). A suggestion's score is the sum over the seeds that list it. `deep` (0..1) moves the
ranking from that sum (familiar, broadly similar artists) towards the mean per supporting seed (few strong links: deeper cuts).
`deep` also divides the rank by a power of log(listeners) when ListenBrainz's listener count of the artist is known (POST
/1/popularity/artist, cached; it may want a user token). Nothing here touches the network except the two background
jobs (similar lists, listener counts) and the picture lookup.
"""
from __future__ import annotations

import concurrent.futures
import json
import logging
import math
import statistics
import threading
import time
import urllib.error
import urllib.request

from . import artist_origin, fanart, similar_artists
from .audiomuse import client as am_client, service as am_service
from .paths import DATA_DIR, PROJECT_ROOT

log = logging.getLogger(__name__)

HIDDEN_PATH = DATA_DIR / "discover_hidden.json"
IMAGE_DIR = DATA_DIR / "discover_images"
MAX_SEEDS = 400
PER_SEED = 25            # matches taken from one seed
MIN_REL = 0.15           # ... that score at least this share of the seed's best
RESULTS = 60
PAUSE_S = 0.6            # between two requests
RATE_WAIT_S = 30
MAX_FAIL_RUN = 5
RETRY_AFTER_S = 600
NONE_TTL_S = 7 * 24 * 3600
VARIOUS = "89ad4ac3-39f7-470e-963a-56509c546377"
CANDIDATES = 150          # the best by link strength get a listener count and are then re-ranked
POP_URL = "https://api.listenbrainz.org/1/popularity/artist"
POP_PATH = DATA_DIR / "listenbrainz_artist_popularity.json"
POP_BATCH = 50
POP_HIT_TTL = 30 * 24 * 3600
POP_MISS_TTL = 7 * 24 * 3600
POP_UNKNOWN = 100         # listeners assumed for an artist ListenBrainz has no count for (a mild penalty)

_hidden_lock = threading.Lock()
_job_lock = threading.Lock()
_img_lock = threading.Lock()
_job = {"running": False, "total": 0, "done": 0, "failed": 0, "stopped_at": 0.0, "error": ""}
_pop_lock = threading.Lock()
_pop = None                # mbid -> {"u": listeners | None, "ts"}
_pop_job = {"running": False, "denied_token": None}      # denied_token: the token (or "") ListenBrainz refused


# ── hidden ("Not interested") ───────────────────────────────────────
def _hidden() -> dict:
    try:
        data = json.loads(HIDDEN_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def hidden_mbids() -> set:
    with _hidden_lock:
        return set(_hidden())


def hidden_list() -> list:
    with _hidden_lock:
        return [{"mbid": m, "name": n} for m, n in sorted(_hidden().items(), key=lambda kv: kv[1].lower())]


def _write_hidden(data: dict) -> None:
    HIDDEN_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = HIDDEN_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(HIDDEN_PATH)


def hide(mbid: str, name: str) -> None:
    with _hidden_lock:
        data = _hidden()
        data[mbid] = name
        _write_hidden(data)


def unhide(mbid: str) -> None:
    with _hidden_lock:
        data = _hidden()
        if data.pop(mbid, None) is not None:
            _write_hidden(data)


# ── seeds and ranking ───────────────────────────────────────────────
def _raw_weight(seed: dict) -> float:
    if "w" in seed:                      # AudioMuse neighbours carry their closeness
        return float(seed["w"])
    return max(0.5, math.log1p(seed.get("plays") or 0) + (1.5 if seed.get("starred") else 0) + 0.5 * (seed.get("rating") or 0))


def weights(seeds: list) -> list:
    """One weight per seed; none above four times the median, so a heavy favourite cannot take over."""
    raw = [_raw_weight(s) for s in seeds]
    cap = 4 * statistics.median(raw) if raw else 0
    return [min(w, cap) for w in raw]


def select(seeds: list, based: str = "listening", genre: str = "") -> list:
    """`seeds`: every listened-to artist with an id. based: listening (all), starred (starred or rated 4+), top (50 most played)."""
    out = seeds
    if based == "starred":
        out = [s for s in out if s.get("starred") or (s.get("rating") or 0) >= 4]
    elif based == "library":
        pass
    elif based == "top":
        out = sorted(out, key=lambda s: -(s.get("plays") or 0))[:50]
    if genre:
        g = genre.strip().lower()
        out = [s for s in out if g in [x.lower() for x in s.get("genres") or []]]
    return out


def cap_seeds(seeds: list) -> list:
    return sorted(seeds, key=lambda s: -_raw_weight(s))[:MAX_SEEDS]


def rank(seeds: list, owned_names: dict, owned_ids: dict, deep: float = 0.0, hidden: set | None = None, pop: dict | None = None) -> tuple:
    """(suggestions, seeds_analysed, candidate_mbids). Only cached data is read. `pop`: mbid -> listeners, where known."""
    hidden = hidden or set()
    pop = pop or {}
    deep = min(1.0, max(0.0, deep))
    acc, used = {}, 0
    for seed, w in zip(seeds, weights(seeds)):
        rows = similar_artists.cached(seed["mbid"])
        if rows is None:
            continue
        used += 1
        if not rows or rows[0]["score"] <= 0:
            continue
        top, taken = rows[0]["score"], 0
        for r in rows[:PER_SEED * 3]:
            rel = r["score"] / top
            if rel < MIN_REL or taken >= PER_SEED:
                break
            key = similar_artists._key(r["name"])
            if (r["mbid"] == seed["mbid"] or r["mbid"] in owned_ids or key in owned_names
                    or r["mbid"] in hidden or r["mbid"] == VARIOUS or key == "variousartists"):
                continue
            taken += 1
            e = acc.setdefault(r["mbid"], {"name": r["name"], "mbid": r["mbid"], "score": 0.0, "who": []})
            e["score"] += w * rel
            e["who"].append((w * rel, seed["name"]))
    need = 2 if used >= 15 else 1
    scored = []
    for e in acc.values():
        n = len(e["who"])
        if n < need:
            continue
        e["rank"] = e["score"] ** (1 - deep) * (e["score"] / n) ** deep
        scored.append(e)
    scored.sort(key=lambda e: -e["rank"])
    scored = scored[:CANDIDATES]
    candidates = [e["mbid"] for e in scored]
    if deep and pop:
        for e in scored:
            u = pop.get(e["mbid"])
            e["rank"] /= math.log10((POP_UNKNOWN if u is None else u) + 10) ** (2 * deep)
        scored.sort(key=lambda e: -e["rank"])
    items = []
    for e in scored[:RESULTS]:
        who = [name for _, name in sorted(e["who"], key=lambda x: -x[0])]
        items.append({"name": e["name"], "mbid": e["mbid"], "support": len(who), "because": who,
                      "listeners": pop.get(e["mbid"])})
    return items, used, candidates


# ── AudioMuse suggestions (narrow pools only) ─────────────────────────
AM_MAX_SEEDS = 25
AM_COUNT = 12              # neighbours asked of AudioMuse per seed (was 20)
AM_TTL_S = 14 * 24 * 3600  # a seed's neighbours change only when the AudioMuse library does
AM_WORKERS = 3             # AudioMuse requests in flight at once
AM_TIMEOUT_S = 45          # one similar-artists request; the general 180 s would stall the whole pass
AM_MAX_NEIGHBOURS = 60     # owned neighbours kept, closest first: each one costs a ListenBrainz request afterwards
AM_PATH = DATA_DIR / "discover_audiomuse.json"
_am_lock = threading.Lock()
_am_cache = None           # seed name -> (time, neighbour names); loaded from AM_PATH on first use
_am = {"running": False, "failed_at": 0.0}


def _am_load() -> dict:
    """The neighbour cache, read once from disk so a restart does not repeat the requests. Call with _am_lock held."""
    global _am_cache
    if _am_cache is None:
        _am_cache = {}
        try:
            data = json.loads(AM_PATH.read_text(encoding="utf-8"))
            for name, row in (data.items() if isinstance(data, dict) else []):
                if isinstance(row, list) and len(row) == 2 and isinstance(row[1], list):
                    _am_cache[name] = (float(row[0]), [str(n) for n in row[1]])
        except (OSError, ValueError, TypeError):
            pass
    return _am_cache


def _am_save() -> None:
    with _am_lock:
        data = {k: [t, v] for k, (t, v) in _am_load().items()}
    try:
        AM_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = AM_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(data), encoding="utf-8")
        tmp.replace(AM_PATH)
    except OSError as e:
        log.warning("Could not save the AudioMuse neighbours: %s", e)


def am_state(count: int) -> str:
    """"" when AudioMuse suggestions can be offered, else the reason they cannot."""
    if not am_service.available():
        return "AudioMuse is not set up or cannot be reached."
    if count > AM_MAX_SEEDS:
        return f"AudioMuse needs {AM_MAX_SEEDS} artists or fewer. Narrow the filter."
    with _am_lock:
        if time.time() - _am["failed_at"] < RETRY_AFTER_S:
            return "AudioMuse is not responding."
    return ""


def neighbours(seeds: list, everyone: list) -> tuple:
    """(owned artists that sound like the seeds, each with a closeness weight `w`, still_fetching). Never blocks."""
    library = {s["name"].casefold(): s for s in everyone}
    own = {s["name"].casefold() for s in seeds}
    found, todo, now = {}, [], time.time()
    with _am_lock:
        cache = _am_load()
        for seed in seeds:
            hit = cache.get(seed["name"])
            if not hit or now - hit[0] >= AM_TTL_S:
                todo.append(seed["name"])
                continue
            for pos, name in enumerate(hit[1]):
                key = name.casefold()
                if key in library and key not in own:
                    found.setdefault(key, []).append((1 - pos / (2 * AM_COUNT), seed["name"]))
        if todo and not _am["running"]:
            _am["running"] = True
            threading.Thread(target=_am_run, args=(todo,), daemon=True, name="discover-audiomuse").start()
        running = _am["running"]
    near = [dict(library[k], w=sum(w for w, _ in who), via=[n for _, n in sorted(who, reverse=True)]) for k, who in found.items() if library[k].get("mbid")]
    near.sort(key=lambda s: -s["w"])
    return near[:AM_MAX_NEIGHBOURS], running


def _am_one(name: str) -> None:
    try:
        found = am_client.similar_artists(name, AM_COUNT, timeout=AM_TIMEOUT_S)[:AM_COUNT]
    except am_client.AudioMuseError as e:
        if e.status != 404:            # not responding: ListenBrainz alone for a while
            raise
        found = []
    with _am_lock:
        _am_load()[name] = (time.time(), found)


def _am_run(names: list) -> None:
    """Asks AudioMuse for each seed's neighbours, a few at a time; the first real failure stops the pass."""
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=AM_WORKERS) as pool:
            futures = [pool.submit(_am_one, n) for n in names]
            for f in concurrent.futures.as_completed(futures):
                try:
                    f.result()
                except Exception:
                    for other in futures:
                        other.cancel()
                    raise
    except Exception as e:
        log.warning("Discover: AudioMuse unavailable: %s", e)
        with _am_lock:
            _am["failed_at"] = time.time()
    finally:
        _am_save()
        with _am_lock:
            _am["running"] = False


# ── listener counts (ListenBrainz popularity, per artist) ───────────
def _pop_load() -> dict:
    global _pop
    if _pop is None:
        try:
            data = json.loads(POP_PATH.read_text(encoding="utf-8"))
            _pop = data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            _pop = {}
    return _pop


def listeners(mbids: list) -> dict:
    """mbid -> listener count, for those the cache knows."""
    with _pop_lock:
        cache = _pop_load()
        return {m: cache[m]["u"] for m in mbids if m in cache and cache[m].get("u") is not None}


def _pop_stale(mbids: list) -> list:
    now = time.time()
    with _pop_lock:
        cache = _pop_load()
        return [m for m in mbids if not (m in cache and now - cache[m]["ts"] < (POP_HIT_TTL if cache[m].get("u") is not None else POP_MISS_TTL))]


def pop_status(token: str) -> dict:
    with _pop_lock:
        denied = _pop_job["denied_token"] is not None and _pop_job["denied_token"] == token
        return {"pop_running": _pop_job["running"], "pop_denied": denied}


def _pop_post(batch: list, token: str) -> list:
    try:
        version = (PROJECT_ROOT / "VERSION").read_text(encoding="utf-8").strip()
    except OSError:
        version = "dev"
    headers = {"Content-Type": "application/json", "User-Agent": f"Blackcoat/{version} (self-hosted music manager)"}
    if token:
        headers["Authorization"] = f"Token {token}"
    req = urllib.request.Request(POP_URL, data=json.dumps({"artist_mbids": batch}).encode("utf-8"), headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8", "replace"))
    if not isinstance(data, list):
        raise ValueError("unexpected answer")
    return data


def start_popularity(mbids: list, token: str) -> bool:
    """Fetches the listener counts of the artists without a fresh one, in the background. False when nothing starts."""
    todo = _pop_stale(mbids)
    with _pop_lock:
        if _pop_job["running"] or not todo or _pop_job["denied_token"] == token:
            return False
        _pop_job["running"] = True
    threading.Thread(target=_pop_run, args=(todo, token), daemon=True, name="discover-popularity").start()
    return True


def _pop_run(todo: list, token: str) -> None:
    try:
        for k in range(0, len(todo), POP_BATCH):
            batch = todo[k:k + POP_BATCH]
            try:
                rows = _pop_post(batch, token)
            except urllib.error.HTTPError as e:
                if e.code in (401, 403):
                    with _pop_lock:
                        _pop_job["denied_token"] = token
                elif e.code == 429:
                    time.sleep(RATE_WAIT_S)
                    continue
                break                            # 400 (an invalid id) and other errors: stop, retry on a later visit
            except (OSError, ValueError):
                break
            got = {str(r.get("artist_mbid", "")).lower(): r for r in rows if isinstance(r, dict)}
            now = time.time()
            with _pop_lock:
                cache = _pop_load()
                for pos, m in enumerate(batch):
                    r = got.get(m) or (rows[pos] if pos < len(rows) and isinstance(rows[pos], dict) and "artist_mbid" not in rows[pos] else {})
                    u = r.get("total_user_count")
                    cache[m] = {"u": int(u) if isinstance(u, (int, float)) else None, "ts": now}
            time.sleep(1.0)
    finally:
        with _pop_lock:
            try:
                POP_PATH.parent.mkdir(parents=True, exist_ok=True)
                tmp = POP_PATH.with_suffix(".tmp")
                tmp.write_text(json.dumps(_pop_load()), encoding="utf-8")
                tmp.replace(POP_PATH)
            except OSError as e:
                log.warning("Could not save the listener counts: %s", e)
            _pop_job["running"] = False


# ── the background fetch job ────────────────────────────────────────
def status() -> dict:
    with _job_lock:
        return {k: _job[k] for k in ("running", "total", "done", "failed", "error")}


def start(seeds: list, force: bool = False) -> bool:
    """Fetches every seed without fresh data, one request at a time. False when nothing starts."""
    todo = [s["mbid"] for s in seeds if not similar_artists.is_fresh(s["mbid"])]
    with _job_lock:
        if _job["running"] or not todo:
            return False
        if not force and _job["failed"] and time.time() - _job["stopped_at"] < RETRY_AFTER_S:
            return False
        _job.update(running=True, total=len(todo), done=0, failed=0, error="")
    log.info("Discover: fetching ListenBrainz similar artists for %d artists", len(todo))
    threading.Thread(target=_run, args=(todo,), daemon=True, name="discover-fetch").start()
    return True


def _run(todo: list) -> None:
    streak = 0
    try:
        for i, mbid in enumerate(todo):
            try:
                similar_artists.fetch(mbid, save=False)
                streak = 0
            except similar_artists.SimilarError as e:
                with _job_lock:
                    _job["failed"] += 1
                    _job["error"] = str(e)
                log.warning("Discover: %s", e)
                streak += 1
                if "busy" in str(e):
                    time.sleep(RATE_WAIT_S)
                if streak >= MAX_FAIL_RUN:
                    break
            except Exception:                       # a bug must not leave the job "running" for ever
                log.exception("discover: fetch failed for %s", mbid)
                break
            with _job_lock:
                _job["done"] += 1
            if i % 20 == 19:
                similar_artists.flush()
            time.sleep(PAUSE_S)
    finally:
        similar_artists.flush()
        with _job_lock:
            _job.update(running=False, stopped_at=time.time())
            log.info("Discover: fetch finished (%d of %d done, %d failed)", _job["done"], _job["total"], _job["failed"])


# ── pictures (Fanart.tv, by MusicBrainz id) ─────────────────────────
def image(config: dict, mbid: str):
    """The artist's Fanart.tv thumbnail as bytes, or None (no key, no picture, or an error)."""
    mbid = artist_origin.clean_mbid(mbid)
    key = (config.get("fanart_api_key") or "").strip()
    if not mbid or not key:
        return None
    path, none = IMAGE_DIR / f"{mbid}.jpg", IMAGE_DIR / f"{mbid}.none"
    with _img_lock:
        try:
            return path.read_bytes()
        except OSError:
            pass
        try:
            if time.time() - none.stat().st_mtime < NONE_TTL_S:
                return None
        except OSError:
            pass
        headers = {"api-key": key}
        if config.get("fanart_client_key"):
            headers["client-key"] = config["fanart_client_key"].strip()
        try:
            IMAGE_DIR.mkdir(parents=True, exist_ok=True)
            try:
                data = json.loads(fanart._fetch(f"https://webservice.fanart.tv/v3.2/music/{mbid}", headers))
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    none.touch()
                return None
            thumbs = [t for t in data.get("artistthumb") or [] if str(t.get("url", "")).startswith(fanart.HOST)]
            if not thumbs:
                none.touch()
                return None
            best = max(thumbs, key=lambda t: int(t.get("likes") or 0) if str(t.get("likes") or 0).isdigit() else 0)
            body = fanart._fetch(best["url"].replace("/fanart/", "/preview/", 1))
            path.write_bytes(body)
            time.sleep(0.3)
            return body
        except (OSError, ValueError):
            return None
