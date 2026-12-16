// ---------------- View state (per-device UI persistence) ----------------
// One localStorage key holds every view's visual/session state (filter text,
// pills, sort, page size, view toggles). Schema-driven: to persist a new
// setting, add one line to SCHEMAS below — no other file needs to change.
//
// Deliberately NOT in here:
//   - currentPage       (always restarts at 1; a stale deep page after a
//                        library change is more annoying than useful)
//   - selection state   (out of scope, and meaningless without the tracks
//                        that produced it)
//   - gm.keybinds.v1    (its own subsystem, its own file)
//   - gm.disableTransparency
//                       (a device-capability flag, not a view setting)
//
// Everything here is per-device by design: phone and desktop should be able
// to disagree about pill visibility and page size. Nothing syncs.
(function () {
  "use strict";

  var KEY = "gm.viewState.v1";
  var WRITE_DEBOUNCE_MS = 250;

  // ---- schema ----
  // Each view maps setting-name -> { default }. Add a key here and it is
  // automatically loaded on boot, merged on set(), and reset on reset().
  var SCHEMAS = {
    genres: {
      search:         { "default": "" },
      pills:          { "default": [] },
      sortKey:        { "default": "added" },
      sortDir:        { "default": -1 },
      randomSeed:     { "default": "" },
      groupAlbums:    { "default": false },   // Library "Group by album" switch
      pageSize:       { "default": 100 },
      hideGenrePills: { "default": false },
    },
    queue: {
      statsCollapsed: { "default": true },    // the Queue tab's stats block (and the drawer's)
      artCollapsed:   { "default": false },   // the Queue tab's art frame
      artSlideshow:   { "default": true },    // Now Playing artwork slideshow (open frame): true = running, false = locked on the current kind of picture
      artSlideshowFolded: { "default": true },   // the same for the folded strip (banner / logo): its own lock
      upCollapsed:    { "default": false },   // the phone tray's Up next panel
      trayOrder:      { "default": ["stats", "now", "up", "player"] },   // the phone stack's panel order, top to bottom (the player is one of them)
      detailsFollow:  { "default": false },   // Artist / Album details follow the playing track (the player's lock glyph)
      artLockType:    { "default": "" },      // Now Playing, open frame: the kind of picture a locked slideshow keeps (cover / artist / ...)
      artLockTypeFolded: { "default": "" },   // the same for the folded strip (banner / logo)
      trayPinned:     { "default": ["stats", "now", "genres", "up"] },   // panels shown in Mode 2 (Normal Tray)
    },
    playlists: {
      activeId:       { "default": "" },      // last selected playlist
      statsCollapsed: { "default": false },   // the stats block above the tracklist
      collapsed:      { "default": [] },      // ids of the folded playlist sections
    },
    smartPlaylist: {
      lastVisibility: { "default": "private" },   // the save dialog's last choice: "private" | "public"
    },
    libraryEdit: {                                // editing a saved smart playlist in the Library (library-edit-mode.js)
      active:      { "default": false },
      target:      { "default": null },           // {id, name}
      held:        { "default": null },           // what the Library cannot show: limit, refresh delay, 2nd+ sort keys...
      primaryKind: { "default": "none" },         // who owns the first sort key: "library" | "playlist" | "none"
      primary:     { "default": null },           // that key when it is not a Library key
      baseline:    { "default": "" },             // the criteria as loaded (to tell whether anything changed)
      stash:       { "default": null },           // the Library's own filter and sort, put back on exit
    },
    artists: {
      search:   { "default": "" },
      pills:    { "default": [] },
      sortKey:  { "default": "name" },
      sortDir:  { "default": "asc" },
      randomSeed: { "default": "" },
      pageSize: { "default": 50 },
      cardSize: { "default": 160 },   // the grid's minimum card width in px (View menu slider)
      mode:     { "default": "library" },   // "library" or "discover" (the Library | Discover switch)
    },
    artistsDiscover: {
      based:    { "default": "listening" },
      genre:    { "default": "" },
      deep:     { "default": 0 },             // 0 familiar .. 1 deep cuts
    },
    albums: {
      search:   { "default": "" },
      pills:    { "default": [] },
      sortKey:  { "default": "album" },
      sortDir:  { "default": "asc" },
      randomSeed: { "default": "" },
      pageSize: { "default": 50 },
      cardSize: { "default": 160 },   // the grid's minimum card width in px (View menu slider)
    },
  };

  // ---- read ----
  var store = load();

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (_) { raw = null; }
    var parsed = {};
    if (raw) {
      try { parsed = JSON.parse(raw) || {}; } catch (_) { parsed = {}; }
    }
    // Rebuild from schema so a missing/added/removed key is handled uniformly.
    // Unknown keys in `parsed` are dropped on the next write (schema is the
    // single source of truth for "what is persisted").
    var out = {};
    Object.keys(SCHEMAS).forEach(function (view) {
      out[view] = {};
      var schema = SCHEMAS[view];
      var saved = parsed[view] || {};
      Object.keys(schema).forEach(function (name) {
        var v = saved[name];
        out[view][name] = (v === undefined) ? clone(schema[name]["default"]) : v;
      });
    });
    return out;
  }

  // ---- write (debounced) ----
  var writeTimer = null;
  function scheduleWrite() {
    if (writeTimer) return;
    writeTimer = setTimeout(function () {
      writeTimer = null;
      try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (_) { /* private mode, quota, etc. */ }
    }, WRITE_DEBOUNCE_MS);
  }

  // ---- helpers ----
  function clone(v) {
    if (v === null || typeof v !== "object") return v;
    return JSON.parse(JSON.stringify(v));
  }
  function hasView(view) { return Object.prototype.hasOwnProperty.call(SCHEMAS, view); }

  // ---- public API ----
  window.GM = window.GM || {};
  window.GM.viewState = {
    // Plain object copy of a view's current values. Callers read freely
    // without risking mutation of the store.
    get: function (view) {
      if (!hasView(view)) return {};
      return clone(store[view]);
    },

    // Shallow-merge a patch into the view, then debounce a write. Nested
    // values (e.g. `pills`) must be passed whole — this is not a deep merge.
    set: function (view, patch) {
      if (!hasView(view)) return;
      var v = store[view];
      Object.keys(patch || {}).forEach(function (k) {
        if (Object.prototype.hasOwnProperty.call(SCHEMAS[view], k)) v[k] = clone(patch[k]);
      });
      scheduleWrite();
    },

    // Wipe a view back to schema defaults (e.g. "Clear all filters").
    reset: function (view) {
      if (!hasView(view)) return;
      var schema = SCHEMAS[view];
      store[view] = {};
      Object.keys(schema).forEach(function (name) {
        store[view][name] = clone(schema[name]["default"]);
      });
      scheduleWrite();
    },

    // Escape hatch for migration code (init.js reads the legacy gm.hideGenrePills
    // key once and writes it here). Not for general use.
    _schema: SCHEMAS,
    _key: KEY,
  };
})();