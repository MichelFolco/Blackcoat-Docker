# Blackcoat / MusicApp — Queue System Design Document

Version: 0.1.0 · Date: 2026-09-26 · Status: approved for implementation, v1 scope

> **For any LLM/assistant picking up this work:** this document is the single
> source of truth for the Queue System. It assumes the Blackcoat
> codebase as of app `VERSION` 0.12.11 (FastAPI backend in `app/`, vanilla-JS
> frontend in `static/js/` and `static/views/`, Navidrome as the media/library
> backend, no auth, no existing queue). Read §12 (File Map) before touching
> any file. Do not re-derive the architecture from scratch — implement what
> is specified here, and only flag a deviation in the change log if
> something in this doc conflicts with code you actually find in the repo.
> Follow the repo's existing conventions: `SemVer 2.0.0` for `VERSION`,
> ISO 8601 dates, newest-first changelog entries, one or two lines per
> changelog entry, zip delivery of the full project on handoff.

---

## 1. Purpose

The Queue System is the authoritative record of **what will play next**. It
is a new backend-owned component — today the app has no queue; "next/prev"
merely walks whatever track-id list is currently loaded in the UI
(`currentPageIds` in `static/js/player.js`). This document specifies the
queue as a proper module with a stable API, replacing that ad hoc behavior.

## 2. Scope (v1)

**Confirmed requirements driving this design:**
- Single user. No multi-user, no shared/jukebox queue, no auth model beyond
  what the app already has (none — trusted Tailscale network).
- Multiple devices for that one user, concurrently: desktop browser + phone
  browser, both talking to the same running app instance over Tailscale.
  Since 0.70.66 each device has its own queue (§24); before that they shared one.
- AutoDJ / recommendation-based queue continuation is a **confirmed core
  feature of the final app**, not deferred. v1 implements the integration
  point and a placeholder recommendation source; the real algorithm
  (MusicBrainz/beets-informed, custom) is out of scope for this document
  and will be swapped in later behind the same interface.
- The final app's broader scope (downloader, metadata fetcher, library
  crawler/jukebox browse mode, full mobile/desktop remote use) is context,
  not a v1 requirement for the queue itself — noted in §11 so the design
  doesn't foreclose it.

**Explicitly deferred (do not build in v1):**
- Multi-user / shared queues, collaborative editing.
- Queue presets, save-queue-as-playlist.
- Swipe-to-queue gestures, advanced queue sharing.
- Sophisticated recommendation controls (v1 AutoDJ is a stub — see §8).

## 3. Core Architecture

### 3.1 Queue Manager

The **Queue Manager** (`app/queue_store.py`) is the canonical owner of
future-playback state. Since 0.70.66 it holds one queue per client session
(one per device, §24); every function takes the session id first.
Responsibilities:

- Maintain upcoming playback order (explicit items + automatic-continuation
  buffer).
- Add / remove / reorder / clear.
- Play Next / Play Last / Play Now.
- Shuffle state (non-destructive — see §17).
- Persist state to disk so the queue survives an app restart.
- Maintain a monotonic `revision` counter for conflict detection (§10).
- Publish change events over WebSocket to all connected clients (§16).
- Serve `advance()` calls from the player on track completion, including
  falling back to automatic continuation (§8) when the explicit queue is
  empty.

### 3.2 Access rule

All other modules (player, UI views, keyboard controls, future search/
playlist/album views, future AutoDJ engine) mutate queue state **only**
through the REST/WebSocket API in §9 — never by reaching into
`queue_store`'s internals directly. This mirrors the existing
`rules_store.py` boundary already used for the Rule List feature.

## 4. Player vs. Queue responsibility split

Strict separation, matching the existing scrobble pattern in `player.js`
(which already distinguishes "track selected" from "track actually
started" via the `now_playing` vs. counted-play scrobble calls):

**Player owns** (unchanged — stays in `static/js/player.js`): actual
`<audio>` playback, play/pause/resume/stop, seek, volume, loudness
normalization, reporting real start/finish/failure of the *current* track.

**Queue owns**: what comes after the current track. The queue may expose
`current` for convenience/UI display, but never assumes a track has
started merely because the queue selected it for playback — the player
confirms.

## 5. Queue state model

Canonical shape returned by `GET /api/queue` and pushed on every WebSocket
event:

```
{
  "current": <queue item or null>,
  "items": [ <queue item>, ... ],
  "autoplay": true,
  "shuffle": false,
  "revision": 42
}
```

- `current` — the item associated with what the player is/was asked to
  play. Convenience only; playback truth lives in the player.
- `items` — upcoming queue, explicit items first, automatic-continuation
  items appended at the tail (see §7 for the boundary between the two).
- `autoplay` — whether automatic continuation is enabled when `items`
  (explicit portion) is exhausted.
- `shuffle` — current shuffle state (§17).
- `revision` — monotonically increasing integer, incremented on every
  mutation. Used for conflict detection between the two device sessions.

## 6. Queue item model

```
{
  "id": "<uuid4 hex>",
  "track_id": "<navidrome track id>",
  "source": "search|album|playlist|browse|genre|autodj|recommendation",
  "added_by": "user|autodj|recommendation",
  "added_at": "<iso8601>",
  "position": <int>,
  "context_id": "<uuid4 hex, optional>",
  "is_automatic": <bool>
}
```

`is_automatic` is the field that separates explicit user intent from
AutoDJ-added items (§7) — kept as an explicit boolean rather than derived
from `source`/`added_by`, since UI code needs a fast filter.

## 7. Explicit queue vs. automatic continuation

Two logically separate tails within `items`:

- **Explicit queue** — everything the user put there directly or as a
  batch (Add to Queue, Play Next, Play Last, add album/playlist/search
  results). `is_automatic = false`.
- **Automatic continuation** — items appended by AutoDJ once the explicit
  queue is empty and `autoplay = true`. `is_automatic = true`.

Rules:
- Automatic items never precede explicit items.
- Adding any explicit item (`add`/`play-next`/`play-last`) does not disturb
  existing automatic items already appended, but a fresh automatic batch is
  invalidated and regenerated once the explicit queue changes meaningfully
  enough to change "what plays after the last explicit item" (concretely:
  regenerate automatic tail whenever the last explicit item changes).
- `clear()` clears explicit items only. Automatic continuation is cleared
  separately (`clear_automatic()`, called internally when context changes,
  e.g. `replace()`).

## 8. Automatic continuation (Auto DJ — pluggable providers)

Auto DJ is the `autoplay` flag plus a provider that answers "what plays next?".

- `queue_store.py` calls `get_continuation`-style `fn(seed_track_id, count, exclude=[...])`, set through
  `set_continuation_provider`. `routes/queue.py` wires it to `app.dj.continuation`.
- `app/dj/` holds the providers. `DJProvider` (`base.py`) has one method, `next_tracks(DJRequest) -> [track_id]`.
  `DJRequest` carries the seed track, how many to return, ids to exclude (recent history + already queued) and
  the app config. v1 ships `NavidromeDJ` (Subsonic `getSimilarSongs2`, topped up with `getRandomSongs`).
- Choose the provider with `"dj_provider": "<name>"` in `config.json` (default `navidrome`) or
  `POST /api/queue/dj {provider}`; `GET /api/queue/dj` lists what is registered.
- **Adding a custom DJ:** subclass `DJProvider` in `app/dj/`, give it a `name`/`label`, `register()` it in
  `app/dj/__init__.py`, set `dj_provider`. No route, queue or frontend change.
- Buffer: `AUTOPLAY_BUFFER_SIZE = 5`, refilled below `AUTOPLAY_REFILL_THRESHOLD = 2`. Turning Auto DJ **on** fills
  the buffer immediately; turning it **off** drops the automatic items already queued.
- Repeat (off / all / one) is player-local and independent of Auto DJ.

## 8a. History and jumping

State also carries `history`: played items, oldest first, capped at `HISTORY_LIMIT` (200). The timeline is
`history + current + items`. `POST /api/queue/jump {item_id}` moves the cursor to any item (everything before it
becomes history, everything after stays upcoming); `POST /api/queue/previous` jumps to the newest history item.

## 9. API

REST endpoints, registered as `app/routes/queue.py` (`APIRouter(prefix="/api/queue", tags=["queue"])`), included in `app/main.py` alongside the existing routers.

| Method | Path | Body | Behavior |
|---|---|---|---|
| GET | `/api/queue` | — | Full state (§5). |
| POST | `/api/queue/add` | `{track_ids: [str]}` | Append to explicit queue (Play Last / bulk add). Non-destructive — no revision check. |
| POST | `/api/queue/play-next` | `{track_ids: [str]}` | Insert immediately after `current`, before rest of explicit queue. Non-destructive. |
| POST | `/api/queue/play-now` | `{track_id: str}` | Set as `current` immediately; player is expected to load and play it. Rest of queue preserved. Non-destructive. |
| POST | `/api/queue/play-albums` | `{albums:[{album,artist}], mode}` | Albums tab multi-selection. `mode`: `replace` clears the queue and starts album 1 (returns `started_track`); `next` inserts after the current track; `add` appends. Albums in the caller's order, each album's tracks in disc/track order. |
| POST | `/api/queue/play-album` | `{album, artist, source?}` | Albums tab play. Server resolves the whole album (album + album artist, disc/track order), makes track 1 `current` and the rest the explicit queue, drops the automatic tail — one revision bump, one broadcast. Returns state + `started_track`. Non-destructive. |
| POST | `/api/queue/add-albums` | `{search, artist[], album[], genre[], replace?}` | Albums tab Queue all. Resolves every album in the filtered list (all pages, grid order, tracks in disc/track order) and appends, or swaps the upcoming queue when `replace`. Non-destructive. |
| POST | `/api/queue/replace` | `{track_ids: [str], context: {type, id, name}\|null}` | Replace explicit queue wholesale (album/playlist/search-results/genre-view load). Clears automatic tail too. Non-destructive (this is a full replace by definition, not a positional edit against assumed prior state). |
| DELETE | `/api/queue/{item_id}` | `{expected_revision: int}` | Remove one item. **Destructive — revision-checked.** |
| PATCH | `/api/queue/move` | `{item_id: str, new_index: int, expected_revision: int}` | Reorder. **Positional — revision-checked.** |
| POST | `/api/queue/clear` | `{expected_revision: int, clear_history?: bool}` | Clear explicit queue only; `clear_history` also empties the played history. `POST /api/queue/replace` takes the same optional flag. **Destructive — revision-checked.** |
| POST | `/api/queue/shuffle` | `{enabled: bool}` | Toggle shuffle (§17). Non-destructive. |
| POST | `/api/queue/advance` | — | Called by the player on track end / skip. Pops next item (explicit first, else automatic continuation if `autoplay`), sets it as `current`, returns it. Triggers continuation refill check (§8). |
| GET | `/api/queue/next-for-preload` | — | Returns the item that *would* be returned by `advance()`, without consuming it — for player preloading, no state change. |
| WS | `/api/queue/stream` | — | Server pushes `{revision: int, event: str, item?: {...}}` on every mutation. Event names per §16. |

All revision-checked endpoints return `409 Conflict` with
`{"error": "REVISION_MISMATCH", "revision": <current>, "state": {...}}` when
`expected_revision` doesn't match. Client behavior on 409: silently refetch
`GET /api/queue` and re-render — never surface this as a user-facing error.

## 10. Revision and two-device conflict handling

`revision` increments on every successful mutation. The two-device case
(desktop + phone open at once) is the concrete scenario this protects
against — not speculative multi-user.

- Revisions are per session: a conflict can only happen between two tabs of the
  same device.
- **Non-destructive ops** (`add`, `play-next`, `play-now`, `play-album`, `play-albums`, `add-albums`, `replace`,
  `shuffle`) apply against current state regardless of what revision the
  client last saw. Two devices adding tracks in quick succession both
  succeed; order is last-write-wins on `position`, both additions are kept.
- **Destructive/positional ops** (`remove`, `move`, `clear`) require
  `expected_revision`. If stale, reject with `409` rather than silently
  removing/moving the wrong item because the client's local queue view was
  out of date.

## 11. Bulk operations

`add`, `play-next`, and `replace` all accept arrays natively (see §9) —
this covers "add whole album", "add whole playlist", "add search results"
without a separate bulk endpoint. Each such call is one mutation, one
revision bump, one WebSocket event — not N individual events.

## 12. Player ↔ Queue handshake

1. While track A plays, the player calls `GET /api/queue/next-for-preload`
   to fetch (not consume) item B and begins preloading its stream URL.
2. On A's real completion (or user skip), the player calls
   `POST /api/queue/advance`. The queue pops/returns B as the new `current`.
3. The player loads and plays B. Only once the `<audio>` element actually
   fires `play`/`playing` does the player consider B "started" — matching
   the existing scrobble-timing pattern (`now_playing=true` fired from
   `playTrackId`, counted play fired later from `timeupdate`).
4. The queue never assumes B started just because it was returned by
   `advance()`. If the player fails to load B (see §13), the player is
   responsible for calling `advance()` again rather than the queue
   auto-retrying internally.

## 13. Failure handling

If the player's `<audio>` element fires its `error` event for a queue-
sourced track:
1. Player calls `advance()` again to get the next item.
2. Player tracks consecutive failures client-side (simplest place for v1,
   single-process/single-user — no need for server-side failure tracking
   yet).
3. After 3 consecutive failures, stop auto-advancing; surface the existing
   `playerBar.classList.add('error')` state (already implemented) instead
   of silently cycling through a broken queue.

## 14. Events (WebSocket)

Emitted on `/api/queue/stream` after every mutation, `{revision, event,
item?}`:

```
queue.changed        (generic — always sent alongside the specific one below)
queue.item_added
queue.item_removed
queue.item_moved
queue.cleared
queue.shuffle_changed
queue.advanced        (current changed)
```

Both browser tabs (desktop + phone) subscribe on load; on receipt, client
either applies the diff optimistically or just refetches `GET /api/queue`
and re-renders — refetch-on-event is acceptable for v1 given queue sizes
are small (no need to build incremental client-side diffing yet).

## 15. Shuffle semantics

- Shuffle does not destroy explicit ordering. Maintain the canonical
  explicit order (`position` field) separately from an active shuffled
  presentation order.
- Turning shuffle off restores the exact prior explicit order.
- `current` remains `current` when shuffle is toggled.
- Adding items while shuffled: new item gets inserted into the *shuffled*
  presentation at a random point at or after the current position, and
  into the canonical order at the end (consistent with Play Last
  semantics) — implementation detail, not exposed via API.

## 16. Persistence

- Files: one `<session id>.json` per device in `queue_sessions/` (env override
  `GENRE_MANAGER_QUEUE_DIR`; §24). `queue.json` (`GENRE_MANAGER_QUEUE`) is only the
  pre-0.70.66 file, read once for the migration.
- Whole-file read/write under a `threading.Lock`, same pattern as
  `rules_store.py` — queue sizes (tens to low hundreds of items) don't
  justify a DB dependency.
- Persist: `items`, `current`, `shuffle`, `autoplay`. `revision` persists
  too so it survives a restart without resetting to a value clients might
  already have seen.
- Restoring on startup must not reorder anything — load `items` in stored
  `position` order.

## 17. Playback history

Out of scope for this document. Queue answers "what will play"; history
("what has played") is a separate future component and should not be
folded into `queue_store.py` even if a later combined read endpoint
exposes both.

## 18. Queue ordering (user-visible)

```
current
  ↓
explicit queue (Play Next items, then existing queue, then Play Last additions)
  ↓
automatic continuation (AutoDJ)
```

## 19. UI requirements (frontend, `static/js/queue.js` — new file)

Replaces the queue-adjacent parts of `player.js`/`player-bridge.js`
(`currentPageIds` stops being used as the playback queue; it remains only
for its current unrelated use in `table.js`/`init.js` select-all).

- Connects to `/api/queue/stream` on load; keeps local `revision`.
- Exposes to `GM.player`: `playNext(track)`, `addToQueue(track)`,
  `playNow(track)`, alongside the existing `play()`.
- Queue tab (#queue, own screen since 0.70.5; was a drawer): current track, upcoming list, drag-to-reorder, remove,
  clear (explicit only), shuffle toggle. Visually distinguish automatic
  (`is_automatic: true`) items from explicit ones (e.g. dimmed/labeled
  "Auto DJ"), matching the existing `DESIGN_SYSTEM.md` tone conventions
  (chips, `.ui-btn` tones) rather than introducing new component patterns.
- On `409` from any mutation, silently refetch and re-render — no toast,
  no user-facing error (per §10).

## 20. File map (what to create/modify)

| File | Change |
|---|---|
| `app/queue_store.py` | **New.** QueueManager singleton, persistence, revision logic, `get_continuation` stub. |
| `app/routes/queue.py` | **New.** REST + WebSocket endpoints per §9. |
| `app/main.py` | Add `from .routes import queue` and `app.include_router(queue.router)`; wire WebSocket route (Starlette supports this on the same `APIRouter`). |
| `static/js/queue.js` | **New.** Client queue module — WebSocket subscription, REST calls, state cache. |
| `static/js/shared/player-bridge.js` | Extend `GM.player` with `playNext`/`addToQueue`/`playNow`, delegating to `queue.js`. |
| `static/js/player.js` | `stepTrack`/`ended` handler calls `queue.js`'s `advance()` wrapper instead of walking `currentPageIds`. Preload hook added for `next-for-preload`. |
| `static/views/*.js` (albums, artists, downloads, etc.) | Add-to-queue / play-next affordances call the new `GM.player` methods instead of only `GM.player.play(track, {queue: ids})`. |
| `queue.json` | **New**, runtime-generated, not checked in (matches `rules.json` handling — confirm `.gitignore`/packaging excludes it same way). |

## 21. Design principles (summary)

1. One canonical queue per device; single-user.
2. Queue owns future playback; Player owns actual playback.
3. All mutation goes through the API — no module touches `queue_store`
   internals directly.
4. Commands change state; events report changes.
5. Non-destructive ops apply optimistically; destructive/positional ops
   are revision-checked.
6. Automatic continuation is lazy and clearly distinguished from explicit
   user intent.
7. The player confirms playback; the queue never assumes.
8. Shuffle preserves underlying explicit order.
9. Persistence survives restarts without reordering.
10. AutoDJ's real algorithm is swappable behind `get_continuation` without
    touching the API — this is deliberate, since AutoDJ is a confirmed
    future core feature, not speculative.

## 22. Open decisions for the next implementer

- Exact refill threshold for the automatic buffer (§8 suggests 2; not
  load-tested).
- Whether `next-for-preload` should also trigger the continuation refill
  check, or only `advance()` — leaning toward both, not yet decided.
- Whether `queue.json` should be excluded from the delivered zip bundle
  (runtime state) the same way any other runtime-only file already is —
  confirm against current packaging script before first release.

## 23. Out of scope for this document (confirmed future work, not v1)

- Custom AutoDJ algorithm (MusicBrainz/beets-informed).
- Downloader / automated metadata fetcher.
- Library crawler / jukebox browse mode.
- Any multi-user or shared-queue behavior.
- Remote control: one device starting, pausing or skipping playback on another (§25 only copies queues).

## 24. Per-client sessions (0.70.66)

Each device has its own queue, Auto DJ and shuffle. Playback was already local to each browser; now the list and
cursor are too, so two devices playing at once no longer skip each other's tracks.

- **Identity:** `GM.clientId` (`static/js/shared/core.js`), 32 hex characters kept in `localStorage` (`gm.clientId`).
  Per browser storage, not per tab: an installed PWA and a normal tab on one phone are two devices, and clearing
  site data starts a fresh queue. It is not authentication; any client on the network can name any session.
- **Transport:** REST sends it as the `X-Client-Id` header (every `/api/queue` request). The WebSocket sends
  `?client_id=` (a socket cannot set headers). Accepted: 8 to 64 letters, digits, `-` and `_`. No id (curl, an old
  cached page) uses the shared `default` session; a malformed id is refused (400 / socket closed 1008).
- **Storage:** `queue_sessions/<id>.json`, written atomically (temp file, then rename). Revision, history, shuffle
  and Auto DJ live in the session file. `dj_provider` stays a global setting.
- **Events:** `queue_store._notify(session, event, state)`; the socket manager keeps sockets per session, so a
  device only receives its own events. All tabs of one device share a session and stay in sync.
- **Migration:** the first device with a valid id to read its queue adopts `queue.json`, which is then renamed
  `queue.json.migrated`. The `default` session never adopts.
- **Housekeeping:** sessions not written or opened for 30 days are deleted, and the least recently used beyond 50.
  Sessions with an open socket are never deleted. Runs at most hourly, on writes (`SESSION_IDLE_DAYS`,
  `MAX_SESSIONS` in `queue_store.py`).
- **Tests:** `tools/queue_sessions_selftest.py`.

## 25. Devices: names and moving a queue (0.70.67)

Settings > Devices (`static/js/devices.js`, panel `settingsDevicesPanel`) lists every stored session. Playback is
never controlled remotely: a device that receives a queue keeps playing its own current track and shows the new list.

- **Name:** stored in the session file (`name`, 40 characters), not part of the public queue state, so renaming is not
  a queue edit (no revision bump, no event). A device without a name gets one on first load from its user agent
  ("Firefox on Android"); Rename changes it.
- `GET /api/queue/devices` -> `{self, devices: [{id, name, count, current_track_id, now_playing, updated, online, self}]}`.
  `online` = has an open queue socket. Reading the list does not refresh any session's idle clock.
- `PUT /api/queue/device {name}` names the calling device.
- `POST /api/queue/transfer {source, target, mode}`: copies what is playing at `source` plus its upcoming explicit
  tracks (not Auto DJ's) to `target`. `mode`: `replace` = becomes the target's upcoming queue, `next` = after its current
  track, `add` = at its end. The caller must be `source` or `target` (not authentication, only a guard against mix-ups).
  404 target gone, 422 empty queue, 413 the target would pass `MAX_QUEUE`. The target gets the usual queue event.
- `DELETE /api/queue/devices/{id}`: forgets an offline device's queue. 400 for the calling device and `default`,
  409 for a connected one.
- **Tests:** `tools/queue_sessions_selftest.py`.

## 26. Persistence and wire format (0.70.71)

- **Memory first.** `queue_store` keeps each session's state in memory and writes its file 0.5 s after the last change
  (`flush()` writes at once: shutdown, `atexit`, and before the device list, housekeeping and anything else that reads the
  files). The first write of a session is immediate, so its file exists at once. A crash loses at most the last 0.5 s of
  changes; a client then holds a higher revision than the file and recovers on its first 409. The cached state is trusted
  only while its file still has the size and time this module last saw: a file edited, replaced or deleted from outside is
  read again (unsaved changes are dropped), and `delete_session` / `prune` also drop the memory copy.
- **Files are compact JSON** and keep the full item (`added_at`, `added_by`, `position`, `context_id`).
- **The wire is slimmer than the file.** REST answers and WebSocket events carry a snapshot: items as `id`, `track_id`,
  `source`, `is_automatic`; `history` as `{id, track_id}` only (the client uses its length and its oldest id). A snapshot is a
  copy, so it cannot change while it is being sent. The event is serialised once however many tabs are connected.
- **The panel updates the list in place** (`syncRows` in `queue-panel.js`): rows of unchanged items are kept, so a skip
  removes one row instead of rebuilding the list.
- **Tests:** `tools/queue_persistence_selftest.py`, `tools/queue_list_smoke.py`.
