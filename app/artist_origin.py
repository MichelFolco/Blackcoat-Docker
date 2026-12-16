"""Where artists come from, for the Artists tab's Country and Area filters.

Navidrome stores no origin country, so it is read from MusicBrainz: an artist record carries `country` (ISO code),
`area` (usually where the artist is based) and `begin-area` (where a group was founded / a person was born). Those
are fetched once per artist by a background task (MusicBrainz allows one request per second), kept in one JSON
file next to config.json, and joined to the artist list at query time.

Matching is by MusicBrainz artist id only: Navidrome's artist record when it has one, else the
MUSICBRAINZ_ALBUMARTISTID tag of one of the artist's files. There is no name search; a wrong match would silently
put an artist in the wrong country. Artists without an id stay "Unknown" until a country is set by hand
(`set_override`), which always wins over MusicBrainz.

Gotcha: the area of an artist can be a city. MusicBrainz derives `country` from it, so that is read first; only when
it is missing is the area's parent chain walked (relations "part of", one lookup per level, cached by area id).
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Dict, List, Optional

from . import navidrome_client, navidrome_reader
from .config import load_config
from .paths import DATA_DIR, PROJECT_ROOT

logger = logging.getLogger(__name__)

STORE_PATH = DATA_DIR / "artist_origin.json"
MB_URL = "https://musicbrainz.org/ws/2"
MIN_INTERVAL = 1.1          # seconds between MusicBrainz requests (their limit is one per second)
REFRESH_AFTER = timedelta(days=180)
RETRY_NO_ID_AFTER = timedelta(days=7)
RETRY_ERROR_AFTER = timedelta(hours=6)     # a lookup that failed is not retried on every pass
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE)
IDLE = 300.0                # seconds between passes over the library when nothing is pending
UNSPECIFIC = {"XW", "XE", "XU"}   # MusicBrainz's "worldwide", "Europe", "unknown": not countries

_COUNTRY_TABLE = (
    "AD:Andorra;AE:United Arab Emirates;AF:Afghanistan;AG:Antigua and Barbuda;AI:Anguilla;AL:Albania;AM:Armenia;"
    "AO:Angola;AQ:Antarctica;AR:Argentina;AS:American Samoa;AT:Austria;AU:Australia;AW:Aruba;AX:Åland Islands;"
    "AZ:Azerbaijan;BA:Bosnia and Herzegovina;BB:Barbados;BD:Bangladesh;BE:Belgium;BF:Burkina Faso;BG:Bulgaria;"
    "BH:Bahrain;BI:Burundi;BJ:Benin;BL:Saint Barthélemy;BM:Bermuda;BN:Brunei;BO:Bolivia;BQ:Caribbean Netherlands;"
    "BR:Brazil;BS:Bahamas;BT:Bhutan;BV:Bouvet Island;BW:Botswana;BY:Belarus;BZ:Belize;CA:Canada;CC:Cocos Islands;"
    "CD:DR Congo;CF:Central African Republic;CG:Republic of the Congo;CH:Switzerland;CI:Côte d'Ivoire;"
    "CK:Cook Islands;CL:Chile;CM:Cameroon;CN:China;CO:Colombia;CR:Costa Rica;CU:Cuba;CV:Cape Verde;CW:Curaçao;"
    "CX:Christmas Island;CY:Cyprus;CZ:Czechia;DE:Germany;DJ:Djibouti;DK:Denmark;DM:Dominica;DO:Dominican Republic;"
    "DZ:Algeria;EC:Ecuador;EE:Estonia;EG:Egypt;EH:Western Sahara;ER:Eritrea;ES:Spain;ET:Ethiopia;FI:Finland;"
    "FJ:Fiji;FK:Falkland Islands;FM:Micronesia;FO:Faroe Islands;FR:France;GA:Gabon;GB:United Kingdom;GD:Grenada;"
    "GE:Georgia;GF:French Guiana;GG:Guernsey;GH:Ghana;GI:Gibraltar;GL:Greenland;GM:Gambia;GN:Guinea;GP:Guadeloupe;"
    "GQ:Equatorial Guinea;GR:Greece;GS:South Georgia;GT:Guatemala;GU:Guam;GW:Guinea-Bissau;GY:Guyana;HK:Hong Kong;"
    "HM:Heard Island;HN:Honduras;HR:Croatia;HT:Haiti;HU:Hungary;ID:Indonesia;IE:Ireland;IL:Israel;IM:Isle of Man;"
    "IN:India;IO:British Indian Ocean Territory;IQ:Iraq;IR:Iran;IS:Iceland;IT:Italy;JE:Jersey;JM:Jamaica;JO:Jordan;"
    "JP:Japan;KE:Kenya;KG:Kyrgyzstan;KH:Cambodia;KI:Kiribati;KM:Comoros;KN:Saint Kitts and Nevis;KP:North Korea;"
    "KR:South Korea;KW:Kuwait;KY:Cayman Islands;KZ:Kazakhstan;LA:Laos;LB:Lebanon;LC:Saint Lucia;LI:Liechtenstein;"
    "LK:Sri Lanka;LR:Liberia;LS:Lesotho;LT:Lithuania;LU:Luxembourg;LV:Latvia;LY:Libya;MA:Morocco;MC:Monaco;"
    "MD:Moldova;ME:Montenegro;MF:Saint Martin;MG:Madagascar;MH:Marshall Islands;MK:North Macedonia;ML:Mali;"
    "MM:Myanmar;MN:Mongolia;MO:Macao;MP:Northern Mariana Islands;MQ:Martinique;MR:Mauritania;MS:Montserrat;"
    "MT:Malta;MU:Mauritius;MV:Maldives;MW:Malawi;MX:Mexico;MY:Malaysia;MZ:Mozambique;NA:Namibia;NC:New Caledonia;"
    "NE:Niger;NF:Norfolk Island;NG:Nigeria;NI:Nicaragua;NL:Netherlands;NO:Norway;NP:Nepal;NR:Nauru;NU:Niue;"
    "NZ:New Zealand;OM:Oman;PA:Panama;PE:Peru;PF:French Polynesia;PG:Papua New Guinea;PH:Philippines;PK:Pakistan;"
    "PL:Poland;PM:Saint Pierre and Miquelon;PN:Pitcairn Islands;PR:Puerto Rico;PS:Palestine;PT:Portugal;PW:Palau;"
    "PY:Paraguay;QA:Qatar;RE:Réunion;RO:Romania;RS:Serbia;RU:Russia;RW:Rwanda;SA:Saudi Arabia;SB:Solomon Islands;"
    "SC:Seychelles;SD:Sudan;SE:Sweden;SG:Singapore;SH:Saint Helena;SI:Slovenia;SJ:Svalbard and Jan Mayen;"
    "SK:Slovakia;SL:Sierra Leone;SM:San Marino;SN:Senegal;SO:Somalia;SR:Suriname;SS:South Sudan;"
    "ST:São Tomé and Príncipe;SV:El Salvador;SX:Sint Maarten;SY:Syria;SZ:Eswatini;TC:Turks and Caicos Islands;"
    "TD:Chad;TF:French Southern Territories;TG:Togo;TH:Thailand;TJ:Tajikistan;TK:Tokelau;TL:Timor-Leste;"
    "TM:Turkmenistan;TN:Tunisia;TO:Tonga;TR:Türkiye;TT:Trinidad and Tobago;TV:Tuvalu;TW:Taiwan;TZ:Tanzania;"
    "UA:Ukraine;UG:Uganda;UM:U.S. Minor Outlying Islands;US:United States;UY:Uruguay;UZ:Uzbekistan;VA:Vatican City;"
    "VC:Saint Vincent and the Grenadines;VE:Venezuela;VG:British Virgin Islands;VI:U.S. Virgin Islands;VN:Vietnam;"
    "VU:Vanuatu;WF:Wallis and Futuna;WS:Samoa;XK:Kosovo;YE:Yemen;YT:Mayotte;ZA:South Africa;ZM:Zambia;ZW:Zimbabwe;"
    # Regions that are picked by hand like countries (ISO 3166-2 codes); MusicBrainz never reports these as a country.
    "CA-QC:Québec;GB-SCT:Scotland"
)
COUNTRIES: Dict[str, str] = dict(item.split(":", 1) for item in _COUNTRY_TABLE.split(";"))


def clean_mbid(value) -> str:
    """The first MusicBrainz id in a tag or index value ('' when there is none). A tag can hold several ids for
    a collaboration ("id1/id2", "id1;id2"), which MusicBrainz rejects as one id."""
    m = _UUID.search(str(value or ""))
    return m.group(0).lower() if m else ""


def _valid(code: str) -> bool:
    return bool(code) and code.upper() in COUNTRIES and code.upper() not in UNSPECIFIC


def country_name(code: str) -> str:
    return COUNTRIES.get((code or "").upper(), "")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _age_over(stamp: str, delta: timedelta) -> bool:
    try:
        return datetime.now(timezone.utc) - datetime.fromisoformat(stamp) > delta
    except (TypeError, ValueError):
        return True


class RateLimited(Exception):
    """MusicBrainz asked us to slow down (HTTP 503 / 429)."""


# ── store ───────────────────────────────────────────────────────────
class Store:
    """artists: mbid -> record · areas: area id -> country code · mbids: lower-case artist name -> {mbid, at} ·
    overrides: lower-case artist name -> {country_code, area}."""

    def __init__(self, path: Path = STORE_PATH) -> None:
        self.path = path
        self.lock = threading.RLock()
        self.data = {"artists": {}, "areas": {}, "mbids": {}, "overrides": {}}
        self._dirty = 0
        self._load()

    def _load(self) -> None:
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            for key in self.data:
                if isinstance(loaded.get(key), dict):
                    self.data[key] = loaded[key]
        except (OSError, ValueError):
            pass

    def touch(self, flush_every: int = 10) -> None:
        with self.lock:
            self._dirty += 1
            if self._dirty >= flush_every:
                self.flush()

    def flush(self) -> None:
        with self.lock:
            if not self._dirty:
                return
            tmp = self.path.with_suffix(".tmp")
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(self.data, f, ensure_ascii=False)
                tmp.replace(self.path)
                self._dirty = 0
            except OSError as e:
                logger.warning("artist_origin: could not save %s: %s", self.path, e)


store = Store()


def origin_for(name: str) -> dict:
    """{country_code, country, area, begin_area, source} for an album artist; source is 'manual', 'musicbrainz' or ''."""
    key = (name or "").strip().lower()
    with store.lock:
        ov = store.data["overrides"].get(key)
        if ov:
            code = (ov.get("country_code") or "").upper()
            return {"country_code": code, "country": country_name(code), "area": ov.get("area", ""),
                    "begin_area": "", "source": "manual"}
        mb = (store.data["mbids"].get(key) or {}).get("mbid", "")
        rec = store.data["artists"].get(mb) if mb else None
    if rec and rec.get("status") == "ok":
        code = rec.get("country_code", "")
        return {"country_code": code, "country": country_name(code), "area": rec.get("area", ""),
                "begin_area": rec.get("begin_area", ""), "source": "musicbrainz"}
    return {"country_code": "", "country": "", "area": "", "begin_area": "", "source": ""}


def set_override(name: str, country_code: str, area: str = "") -> None:
    """Sets (or with an empty country and area, clears) the hand-entered origin of an artist."""
    key = (name or "").strip().lower()
    code = (country_code or "").strip().upper()
    if code and code not in COUNTRIES:
        raise ValueError(f"Unknown country code: {country_code}")
    with store.lock:
        if code or (area or "").strip():
            store.data["overrides"][key] = {"country_code": code, "area": (area or "").strip()}
        else:
            store.data["overrides"].pop(key, None)
        store.touch(flush_every=1)


# ── MusicBrainz ─────────────────────────────────────────────────────
_throttle_lock = threading.Lock()
_last_call = 0.0


def _user_agent() -> str:
    try:
        version = (PROJECT_ROOT / "VERSION").read_text(encoding="utf-8").strip()
    except OSError:
        version = "dev"
    contact = (load_config().get("musicbrainz_contact") or "").strip() or "self-hosted"
    return f"Blackcoat/{version} ( {contact} )"


def mb_get(path: str, params: Optional[dict] = None) -> dict:
    global _last_call
    query = urllib.parse.urlencode({"fmt": "json", **(params or {})})
    req = urllib.request.Request(f"{MB_URL}/{path}?{query}", headers={"User-Agent": _user_agent(), "Accept": "application/json"})
    with _throttle_lock:
        wait = MIN_INTERVAL - (time.monotonic() - _last_call)
        if wait > 0:
            time.sleep(wait)
        _last_call = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code in (429, 503):
            raise RateLimited() from e
        raise


def _codes(area: Optional[dict]) -> List[str]:
    return [c.upper() for c in ((area or {}).get("iso-3166-1-codes") or []) if _valid(c)]


def _area_country(area_id: str, get: Callable[[str, dict], dict], depth: int = 0) -> str:
    """Country code of an area that is not itself a country: walk its "part of" parents. Cached by area id."""
    with store.lock:
        if area_id in store.data["areas"]:
            return store.data["areas"][area_id]
    if depth > 4:
        return ""
    data = get(f"area/{area_id}", {"inc": "area-rels"})
    found = (_codes(data) or [""])[0]
    if not found:
        for rel in data.get("relations") or []:
            parent = rel.get("area")
            if rel.get("type") == "part of" and rel.get("direction") == "backward" and parent:
                found = (_codes(parent) or [""])[0] or (_area_country(parent["id"], get, depth + 1) if parent.get("id") else "")
                if found:
                    break
    with store.lock:
        store.data["areas"][area_id] = found
    return found


def resolve_artist(artist: dict, get: Callable[[str, dict], dict] = mb_get) -> dict:
    """A MusicBrainz artist record -> what is kept: {country_code, area, begin_area}. Country comes from the
    record's own `country`, else the ISO code of its area or begin-area, else the area's parents."""
    area, begin = artist.get("area"), artist.get("begin-area")
    code = (artist.get("country") or "").upper()
    if not _valid(code):
        code = (_codes(area) + _codes(begin) + [""])[0]
    if not code:
        for a in (area, begin):
            if a and a.get("id"):
                code = _area_country(a["id"], get)
                if code:
                    break
    return {"country_code": code, "area": (area or {}).get("name", ""), "begin_area": (begin or {}).get("name", "")}


def record_error(mbid: str, error: Exception) -> None:
    """A lookup that failed (not a rate limit): kept so it is not retried at once and not counted as pending."""
    with store.lock:
        store.data["artists"][mbid] = {"status": "error", "error": str(error)[:200], "fetched": _now(),
                                       "country_code": "", "area": "", "begin_area": ""}
        store.touch()


def fetch_artist(mbid: str, get: Callable[[str, dict], dict] = mb_get) -> None:
    """Looks one artist up and stores the result. A 404 (id gone) is stored as empty so it is not retried at once."""
    try:
        record = resolve_artist(get(f"artist/{mbid}", {}), get)
        entry = {"status": "ok", **record}
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        entry = {"status": "empty", "country_code": "", "area": "", "begin_area": ""}
    entry["fetched"] = _now()
    with store.lock:
        store.data["artists"][mbid] = entry
        store.touch()


# ── ids, status, worker ─────────────────────────────────────────────
def _index_mbids(config: dict) -> Dict[str, str]:
    """Navidrome artist id and lower-case name -> MusicBrainz id, from the artist index (empty when unreachable)."""
    try:
        rows = navidrome_client.get_artists_index(config.get("navidrome_url", ""), config.get("navidrome_username", ""), config.get("navidrome_password", ""))
    except Exception:  # noqa: BLE001 - the file tags are the fallback
        return {}
    out: Dict[str, str] = {}
    for r in rows:
        mbid = clean_mbid(r.get("musicBrainzId"))
        if mbid:
            if r.get("id"):
                out[r["id"]] = mbid
            if r.get("name"):
                out[r["name"].lower()] = mbid
    return out


def _resolve_mbids(config: dict, rows: List[dict]) -> None:
    """Fills store.mbids for artists not looked up yet (or, for those without an id, not for a week)."""
    index = None
    for row in rows:
        key = row["artist"].lower()
        with store.lock:
            known = store.data["mbids"].get(key)
        if known and known.get("mbid") and clean_mbid(known["mbid"]) != known["mbid"]:
            known = None        # saved by an older version as a raw tag value (several ids, odd case): resolve again
        if known and (known.get("mbid") or not _age_over(known.get("at", ""), RETRY_NO_ID_AFTER)):
            continue
        if index is None:
            index = _index_mbids(config)
        mbid = index.get(row.get("artist_id") or "") or index.get(key) or ""
        if not mbid and row.get("sample_path"):
            mbid = clean_mbid(navidrome_reader.artist_mbid_from_file(config, row["sample_path"]))
        with store.lock:
            store.data["mbids"][key] = {"mbid": mbid, "at": _now()}
            store.touch(flush_every=50)


def classify(rows: List[dict]) -> dict:
    """Splits artists into those with an origin (hand-set, or fetched and fresh), those still to fetch (id known),
    those whose lookup failed recently (not retried yet) and those with no MusicBrainz id."""
    known, todo, no_id, failed = 0, [], 0, 0
    for row in rows:
        key = row["artist"].lower()
        with store.lock:
            if key in store.data["overrides"]:
                known += 1
                continue
            mbid = (store.data["mbids"].get(key) or {}).get("mbid", "")
            rec = store.data["artists"].get(mbid) if mbid else None
        if not mbid:
            no_id += 1
        elif rec is None:
            todo.append((row, mbid))
        elif rec.get("status") == "error":
            if _age_over(rec.get("fetched", ""), RETRY_ERROR_AFTER):
                todo.append((row, mbid))
            else:
                failed += 1
        elif _age_over(rec.get("fetched", ""), REFRESH_AFTER):
            todo.append((row, mbid))
        else:
            known += 1
    return {"known": known, "todo": todo, "no_id": no_id, "failed": failed}


class Worker:
    def __init__(self) -> None:
        self.total = 0
        self.known = 0
        self.no_id = 0
        self.failed = 0
        self.running = False
        self._task: Optional[asyncio.Task] = None
        self._wake: Optional[asyncio.Event] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def status(self) -> dict:
        return {"total": self.total, "known": self.known, "no_id": self.no_id, "failed": self.failed,
                "pending": max(0, self.total - self.known - self.no_id - self.failed), "running": self.running}

    def start(self) -> None:
        self._loop = asyncio.get_running_loop()
        self._wake = asyncio.Event()
        self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        task, self._task = self._task, None
        if task is not None:
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        store.flush()

    def nudge(self) -> None:
        """The library changed: look for new artists soon. Safe from any thread."""
        if self._loop is not None and self._wake is not None:
            try:
                self._loop.call_soon_threadsafe(self._wake.set)
            except RuntimeError:
                pass

    async def _pass(self) -> float:
        config = load_config()
        if not navidrome_reader.is_populated():
            return 30.0
        rows = await asyncio.to_thread(navidrome_reader.get_artist_rows, config)
        await asyncio.to_thread(_resolve_mbids, config, rows)
        c = classify(rows)
        self.total, self.known, self.no_id, self.failed = len(rows), c["known"], c["no_id"], c["failed"]
        self.running = bool(c["todo"])
        seen = set()
        for row, mbid in c["todo"]:
            if mbid in seen:                     # two names on one id: one lookup serves both
                if (store.data["artists"].get(mbid) or {}).get("status") == "error":
                    self.failed += 1
                else:
                    self.known += 1
                continue
            seen.add(mbid)
            try:
                await asyncio.to_thread(fetch_artist, mbid)
            except RateLimited:
                logger.info("artist_origin: MusicBrainz asked to slow down; pausing")
                self.running = False
                store.flush()
                return 90.0
            except Exception as e:  # noqa: BLE001 - one bad lookup must not stop the pass
                logger.warning("artist_origin: lookup of %s (%s) failed: %s", row["artist"], mbid, e)
                record_error(mbid, e)
                self.failed += 1
                continue
            self.known += 1
        self.running = False
        store.flush()
        return IDLE

    async def _run(self) -> None:
        while True:
            delay = IDLE
            try:
                delay = await self._pass()
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001
                logger.exception("artist_origin: pass failed")
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=delay)
            except asyncio.TimeoutError:
                pass
            self._wake.clear()


worker = Worker()
