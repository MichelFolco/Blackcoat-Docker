/* Keyboard shortcuts — registry, matcher, and persistence.
 *
 * Actions are namespaced ("player.next"). A binding is a normalised combo
 * string ("shift+arrowup"). The matcher runs on keydown at the document level
 * and is suppressed whenever focus is inside a text input, textarea, select,
 * contenteditable, or any open modal/drawer/lightbox.
 *
 * Settings → Keyboard tab lets the user rebind, clear, or reset each action.
 */

(function (GM) {
  'use strict';

  var STORAGE_KEY = 'gm.keybinds.v1';

  /* Default-set version, stored next to the bindings. save() persists EVERY binding (defaults included), so a
   * changed default never reaches an existing install by itself. When the stored version is older, each action
   * listed below is moved to its new default ONLY if it still holds its old default; a binding the user chose
   * themselves is left alone. (An old value of null means "was unbound by default", which also counts as untouched.)
   *   v2 (0.30.0): tabs on A/S/D/F/P, Ctrl+, settings, Ctrl+F search, Shift+S/P/R/F for shuffle/prev/repeat/favourite,
   *                Shift+A select page.
   *   v3 (0.134.0): P next track; tabs on A (Tracks), D (Albums), F (Playlists), G (Downloads), H (AudioMuse). */
  var DEFAULTS_VERSION = 4;
  var DEFAULT_MIGRATIONS = [
    { since: 2, id: 'ui.albums',      from: null,     to: 'a' },
    { since: 2, id: 'ui.artists',     from: null,     to: 's' },
    { since: 2, id: 'ui.genres',      from: 'g',      to: 'd' },
    { since: 2, id: 'ui.downloads',   from: 'd',      to: 'f' },
    { since: 2, id: 'ui.playlists',   from: null,     to: 'p' },
    { since: 2, id: 'ui.settings',    from: ',',      to: 'ctrl+,' },
    { since: 2, id: 'ui.focusSearch', from: '/',      to: 'ctrl+f' },
    { since: 2, id: 'ui.selectPage',  from: 'ctrl+a', to: 'shift+a' },
    { since: 2, id: 'player.shuffle', from: 's',      to: 'shift+s' },
    { since: 2, id: 'player.prev',    from: 'p',      to: 'shift+p' },
    { since: 2, id: 'player.repeat',  from: 'r',      to: 'shift+r' },
    { since: 2, id: 'player.favorite', from: 'f',     to: 'shift+f' },
    { since: 3, id: 'player.next',     from: 'n', to: 'p' },
    { since: 3, id: 'ui.genres',       from: 'd', to: 'a' },
    { since: 3, id: 'ui.albums',       from: 'a', to: 'd' },
    { since: 3, id: 'ui.playlists',    from: 'p', to: 'f' },
    { since: 3, id: 'ui.downloads',    from: 'f', to: 'g' },
    { since: 3, id: 'ui.audiomuse',    from: null, to: 'h' },
    /* 1.0.1: N next, P previous, S Albums, D Artists. */
    { since: 4, id: 'player.next',     from: 'p',       to: 'n' },
    { since: 4, id: 'player.prev',     from: 'shift+p', to: 'p' },
    { since: 4, id: 'ui.albums',       from: 'd',       to: 's' },
    { since: 4, id: 'ui.artists',      from: 's',       to: 'd' }
  ];

  /* Modifier order is fixed so combos compare equal regardless of how the
   * user physically pressed them. */
  var MOD_ORDER = ['ctrl', 'alt', 'shift', 'meta'];

  var MOD_ALIASES = {
    ctrl: 'ctrl', control: 'ctrl',
    alt: 'alt', option: 'alt',
    shift: 'shift',
    meta: 'meta', cmd: 'meta', command: 'meta', win: 'meta', super: 'meta'
  };

  /* Friendly names for the capture buttons. Anything not listed falls back
   * to the raw key, uppercased. */
  var KEY_LABELS = {
    arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→',
    ' ': 'Space', space: 'Space', spacebar: 'Space',
    escape: 'Esc', esc: 'Esc',
    enter: 'Enter', return: 'Enter',
    backspace: '⌫', delete: 'Del', del: 'Del',
    tab: 'Tab', home: 'Home', end: 'End',
    pageup: 'PgUp', pagedown: 'PgDn',
    '+': '+', '=': '=', '-': '−', '_': '_',
    ',': ',', '.': '.', '/': '/', ';': ';', "'": "'",
    '[': '[', ']': ']', '\\': '\\', '`': '`'
  };

  /* Action catalogue. `default` may be null (unbound out of the box).
   * `scopes` limits where the action is allowed to fire; "global" means
   * anywhere in the app, "player" means only when the player bar is shown. */
  var ACTIONS = [
    { id: 'player.playpause', label: 'Play / Pause',           group: 'Playback', default: 'space',       scopes: ['player'] },
    { id: 'player.next',      label: 'Next track',             group: 'Playback', default: 'n',           scopes: ['player'] },
    { id: 'player.prev',      label: 'Previous track',         group: 'Playback', default: 'p',     scopes: ['player'] },

    { id: 'player.volup',     label: 'Volume up',              group: 'Volume',   default: 'arrowup',     scopes: ['player'], repeat: true },
    { id: 'player.voldown',   label: 'Volume down',            group: 'Volume',   default: 'arrowdown',   scopes: ['player'], repeat: true },
    { id: 'player.volupfine',   label: 'Volume up (fine)',     group: 'Volume',   default: 'shift+arrowup',   scopes: ['player'], repeat: true },
    { id: 'player.voldownfine', label: 'Volume down (fine)',   group: 'Volume',   default: 'shift+arrowdown', scopes: ['player'], repeat: true },
    { id: 'player.mute',      label: 'Mute / Unmute',          group: 'Volume',   default: 'm',           scopes: ['player'] },

    { id: 'player.seekFwd',   label: 'Seek forward 5s',        group: 'Seek',     default: 'arrowright',  scopes: ['player'], repeat: true },
    { id: 'player.seekBack',  label: 'Seek back 5s',           group: 'Seek',     default: 'arrowleft',   scopes: ['player'], repeat: true },

    { id: 'player.shuffle',   label: 'Toggle shuffle',         group: 'Modes',    default: 'shift+s',     scopes: ['player'] },
    { id: 'player.repeat',    label: 'Cycle repeat mode',      group: 'Modes',    default: 'shift+r',     scopes: ['player'] },

    { id: 'player.favorite',  label: 'Toggle favourite',       group: 'Library',  default: 'shift+f',     scopes: ['player'] },
    { id: 'player.rate1',     label: 'Rate 1 star',            group: 'Library',  default: '1',           scopes: ['player'] },
    { id: 'player.rate2',     label: 'Rate 2 stars',           group: 'Library',  default: '2',           scopes: ['player'] },
    { id: 'player.rate3',     label: 'Rate 3 stars',           group: 'Library',  default: '3',           scopes: ['player'] },
    { id: 'player.rate4',     label: 'Rate 4 stars',           group: 'Library',  default: '4',           scopes: ['player'] },
    { id: 'player.rate5',     label: 'Rate 5 stars',           group: 'Library',  default: '5',           scopes: ['player'] },

    /* Tabs, ordered by their position in the side panel (Explore, Library, Playlists, Player). The settings panel order in
     * Settings -> Keyboard follows this catalogue order. Queue has no separate key: Q opens it and, pressed again, returns
     * to the previous tab. On a phone Q toggles the player drawer instead. The cycle keys step through one group's tabs
     * (in panel order): the first press opens the group's first tab, presses within 2 s of each other step on, a pause restarts. */
    { id: 'ui.foryou',        label: 'Go to For you',          group: 'Navigation', default: 'w',          scopes: ['global'] },
    { id: 'ui.discover',      label: 'Go to Discover',         group: 'Navigation', default: 'e',          scopes: ['global'] },
    { id: 'ui.downloads',     label: 'Go to Downloads',        group: 'Navigation', default: 'g',          scopes: ['global'] },
    { id: 'ui.cycleExplore',  label: 'Cycle Explore tabs (For you, Discover, Download)', group: 'Navigation', default: 'x', scopes: ['global'] },
    { id: 'ui.genres',        label: 'Go to Tracks',           group: 'Navigation', default: 'a',          scopes: ['global'] },
    { id: 'ui.albums',        label: 'Go to Albums',           group: 'Navigation', default: 's',          scopes: ['global'] },
    { id: 'ui.artists',       label: 'Go to Artists',          group: 'Navigation', default: 'd',          scopes: ['global'] },
    { id: 'ui.cycleLibrary',  label: 'Cycle Library tabs (Tracks, Albums, Artists)', group: 'Navigation', default: 'z', scopes: ['global'] },
    { id: 'ui.playlists',     label: 'Go to Playlists',        group: 'Navigation', default: 'f',          scopes: ['global'] },
    { id: 'ui.audiomuse',     label: 'Go to Playlist Generator',        group: 'Navigation', default: 'h',          scopes: ['global'] },
    { id: 'ui.cyclePlaylists', label: 'Cycle Playlists tabs (My Playlists, Playlist Generator)', group: 'Navigation', default: 'c', scopes: ['global'] },
    { id: 'ui.queue',         label: 'Go to Queue / player drawer', group: 'Navigation', default: 'q',     scopes: ['global'] },
    /* Not a ui.* action on purpose: ui.* closes every open screen first, and the side panel works beside the screens. */
    { id: 'nav.panel',        label: 'Show / hide the side panel', group: 'Navigation', default: 'ctrl+b', scopes: ['global'], allowInText: true },
    /* Not a ui.* action on purpose: ui.* closes every open screen first, which would make the key close the lyrics instead of toggling them. */
    { id: 'player.lyrics',    label: 'Open / close Lyrics',    group: 'Navigation', default: 'l',          scopes: ['player'] },
    /* Inside the Visualizer, the lyrics key toggles its lyrics layer. */
    { id: 'player.visualizer', label: 'Open / close Visualizer', group: 'Navigation', default: 'v',         scopes: ['player'] },
    { id: 'player.visualizerPreset', label: 'Next preset (Milkdrop visual)', group: 'Navigation', default: 'b', scopes: ['player'] },
    { id: 'player.visualizerNext', label: 'Next visual (in the Visualizer)', group: 'Navigation', default: 'shift+v', scopes: ['player'] },
    /* allowInText: also fires while a text field has focus, but only for a combo that includes Ctrl/Alt/Meta
     * (a bare letter must stay a letter). Alt/Ctrl+Left in a search box used to be swallowed as word-jump. */
    { id: 'ui.lastView',      label: 'Navigate to last screen', group: 'Navigation', default: 'alt+arrowleft', scopes: ['global'], allowInText: true },
    { id: 'ui.settings',      label: 'Toggle Settings panel',  group: 'Navigation', default: 'ctrl+,',     scopes: ['global'], allowInText: true },
    { id: 'ui.focusSearch',   label: 'Focus search field',     group: 'Navigation', default: 'ctrl+f',     scopes: ['global'], allowInText: true },
    { id: 'ui.closeOverlay',  label: 'Close panel / modal / Now Playing', group: 'Navigation', default: 'escape', scopes: ['global'] },
    { id: 'ui.selectPage',    label: 'Select all on page (toggle)', group: 'Selection', default: 'shift+a', scopes: ['global'] },
    { id: 'ui.selectAllMatches', label: 'Select all matches (toggle)', group: 'Selection', default: 'ctrl+shift+a', scopes: ['global'] },
    /* Unbound by default: assign a key in Settings -> Keyboard. Works on the Library tab only. */
    { id: 'library.saveSmartPlaylist', label: 'Save filter as smart playlist', group: 'Library', default: null, scopes: ['global'] }
  ];

  var ACTION_BY_ID = {};
  ACTIONS.forEach(function (a) { ACTION_BY_ID[a.id] = a; });

  var bindings = {};       /* id -> combo string or null */
  var listeners = [];      /* fn(id) */
  var captureEl = null;    /* the DOM button currently listening */
  var capturePrev = null;  /* its previous combo, to restore on escape */

  /* ------------------------------------------------------------------ */
  /* Combo normalisation                                                 */
  /* ------------------------------------------------------------------ */

  function normalise(raw) {
    if (!raw) return null;
    var parts = String(raw).toLowerCase().split('+').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!parts.length) return null;

    var mods = [];
    var key = null;

    parts.forEach(function (p) {
      var alias = MOD_ALIASES[p];
      if (alias) {
        if (mods.indexOf(alias) === -1) mods.push(alias);
      } else {
        key = p;
      }
    });

    if (!key) return null;

    mods.sort(function (a, b) { return MOD_ORDER.indexOf(a) - MOD_ORDER.indexOf(b); });

    /* A bare modifier is not a valid combo. */
    if (MOD_ALIASES[key]) return null;

    return mods.concat([key]).join('+');
  }

  function comboFromEvent(ev) {
    var parts = [];
    if (ev.ctrlKey)  parts.push('ctrl');
    if (ev.altKey)   parts.push('alt');
    if (ev.shiftKey) parts.push('shift');
    if (ev.metaKey)  parts.push('meta');

    var key = ev.key;

    /* Firefox normally supplies the same key names as Chromium, but use
     * KeyboardEvent.code as a fallback for layouts/events that report an
     * unidentified key. This keeps captured bindings and live matching on
     * the same canonical names (especially Alt+ArrowLeft/Right). */
    if (!key || key === 'Unidentified') {
      var codeKeys = {
        ArrowUp: 'arrowup', ArrowDown: 'arrowdown',
        ArrowLeft: 'arrowleft', ArrowRight: 'arrowright',
        Escape: 'escape', Enter: 'enter', Space: 'space',
        Backspace: 'backspace', Delete: 'delete', Tab: 'tab'
      };
      key = codeKeys[ev.code] || ev.code || '';
    }

    /* Ignore lone modifier presses — we wait for the real key. */
    if (key === 'Control' || key === 'Alt' || key === 'Shift' || key === 'Meta' ||
        key === 'OS' || key === 'AltGraph') {
      return null;
    }

    if (key === ' ') key = 'space';
    else if (key === 'Esc') key = 'escape';
    else if (key === 'Return') key = 'enter';
    else if (key === 'Spacebar') key = 'space';
    else if (key.length === 1) key = key.toLowerCase();
    else key = key.toLowerCase();

    parts.push(key);
    return parts.join('+');
  }

  function label(combo) {
    if (!combo) return 'Unset';
    return combo.split('+').map(function (p) {
      if (p === 'ctrl') return 'Ctrl';
      if (p === 'alt') return 'Alt';
      if (p === 'shift') return 'Shift';
      if (p === 'meta') return '⌘';
      return KEY_LABELS[p] || (p.length === 1 ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1));
    }).join(' + ');
  }

  /* ------------------------------------------------------------------ */
  /* Persistence                                                         */
  /* ------------------------------------------------------------------ */

  function defaults() {
    var out = {};
    ACTIONS.forEach(function (a) { out[a.id] = a.default || null; });
    return out;
  }

  function load() {
    var stored = null;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) stored = JSON.parse(raw);
    } catch (e) { stored = null; }

    bindings = defaults();
    if (stored && typeof stored === 'object') {
      Object.keys(bindings).forEach(function (id) {
        if (Object.prototype.hasOwnProperty.call(stored, id)) {
          bindings[id] = stored[id] ? normalise(stored[id]) : null;
        }
      });

      /* Default-set migration (see DEFAULT_MIGRATIONS). */
      var storedVersion = Number(stored._v) || 1;
      if (storedVersion < DEFAULTS_VERSION) {
        DEFAULT_MIGRATIONS.forEach(function (m) {
          if (m.since <= storedVersion) return;
          /* Read the working value, so an older install chains through every step (v1 -> v2 -> v3). */
          var cur = Object.prototype.hasOwnProperty.call(stored, m.id) ? bindings[m.id] : m.from;
          if (cur === m.from) { bindings[m.id] = m.to; stored[m.id] = m.to; }
        });
        save();
      }

      /* The last-screen default changed in 0.29.4 (I) and is now
       * Alt+Left.  Existing installs can still have the previous default
       * persisted, so migrate those legacy defaults.  Other bindings remain
       * untouched. */
      if (bindings['ui.lastView'] === 'alt+s' || bindings['ui.lastView'] === 'i') {
        bindings['ui.lastView'] = 'alt+arrowleft';
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.assign({ _v: DEFAULTS_VERSION }, bindings)));
        } catch (e) { /* private mode / quota */ }
      }
    }
  }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.assign({ _v: DEFAULTS_VERSION }, bindings))); } catch (e) { /* quota / private mode */ }
    listeners.forEach(function (fn) { try { fn(); } catch (e) {} });
  }

  /* ------------------------------------------------------------------ */
  /* Conflict detection                                                  */
  /* ------------------------------------------------------------------ */

  function conflicts() {
    var byCombo = {};
    Object.keys(bindings).forEach(function (id) {
      var c = bindings[id];
      if (!c) return;
      (byCombo[c] = byCombo[c] || []).push(id);
    });
    var out = {};
    Object.keys(byCombo).forEach(function (c) {
      if (byCombo[c].length > 1) {
        byCombo[c].forEach(function (id) {
          out[id] = byCombo[c].filter(function (x) { return x !== id; });
        });
      }
    });
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Dispatch                                                            */
  /* ------------------------------------------------------------------ */

  function isTextEntry(el) {
    if (!el) return false;
    var tag = el.tagName;
    if (tag === 'INPUT') {
      var t = (el.type || 'text').toLowerCase();
      return t !== 'checkbox' && t !== 'radio' && t !== 'range' && t !== 'button' && t !== 'submit' && t !== 'reset';
    }
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function overlayOpen() {
    return !!document.querySelector(
      '.modal-overlay.show, .ui-drawer-overlay.show, .art-lightbox.show, .detail-screen.show, .viz-screen.show'
    );
  }

  /* Close every open overlay through its own close button, exactly what
   * Esc does, so per-panel cleanup (scroll lock, listeners) still runs. */
  function closeAllOverlays(keepDetails) {
    var list = document.querySelectorAll(
      '.modal-overlay.show, .ui-drawer-overlay.show, .art-lightbox.show, .viz-screen.show' + (keepDetails ? '' : ', .detail-screen.show')
    );
    Array.prototype.forEach.call(list, function (ov) {
      var btn = ov.querySelector('.modal-close, .art-lightbox-close, .detail-close, .viz-close');
      if (btn) btn.click();
    });
  }

  function playerVisible() {
    var bar = document.getElementById('playerBar');
    return !!(bar && bar.classList.contains('show'));
  }

  function scopeAllows(action) {
    if (!action.scopes || action.scopes.indexOf('global') !== -1) return true;
    if (action.scopes.indexOf('player') !== -1) return playerVisible();
    return false;
  }

  function handleKeydown(ev) {
    /* While capturing, the capture element owns the event. */
    if (captureEl) return;

    if (ev.defaultPrevented) return;

    var combo = comboFromEvent(ev);
    if (!combo) return;

    /* Never hijack plain keys while typing. A Ctrl/Alt/Meta combo may still match an action flagged
     * allowInText (checked once the action is known, below). */
    var typing = isTextEntry(document.activeElement);
    if (typing && !(ev.ctrlKey || ev.altKey || ev.metaKey)) return;

    /* ESC always closes an overlay, even if the user has rebound it. */
    if (combo === 'escape' && overlayOpen()) {
      var closeBtn = document.querySelector(
        '.modal-overlay.show .modal-close, .ui-drawer-overlay.show .modal-close, .art-lightbox.show .art-lightbox-close, .detail-screen.show .detail-close, .viz-screen.show .viz-close'
      );
      if (closeBtn) { closeBtn.click(); ev.preventDefault(); }
      return;
    }

    /* The expanded player is the mobile Now Playing screen. Closing it returns
     * to the other side of the two-view navigation buffer, matching Alt+S. */
    if (combo === 'escape') {
      var playerBar = document.getElementById('playerBar');
      if (playerBar && playerBar.classList.contains('show') &&
          !playerBar.classList.contains('minimized')) {
        if (typeof window.closeNowPlaying === 'function') {
          window.closeNowPlaying();
        } else {
          var collapse = document.getElementById('pCollapse');
          if (collapse) collapse.click();
          if (window.GM && window.GM.router) window.GM.router.navigateLastView();
        }
        ev.preventDefault();
        return;
      }
    }

    var match = null;
    for (var i = 0; i < ACTIONS.length; i++) {
      var a = ACTIONS[i];
      if (bindings[a.id] === combo) { match = a; break; }
    }
    if (!match) return;
    if (typing && !match.allowInText) return;

    /* Overlays used to swallow every shortcut. On desktop that made hotkeys
     * useless exactly where you want them (queue, settings, Now Playing), so
     * everything passes through now. Navigation (ui.*) first closes whatever
     * is open, so the new tab is not hidden behind a stale panel. */
    var isNav = match.id.indexOf('ui.') === 0;
    if (overlayOpen()) {
      /* Space on a focused button/link would also "click" it on keyup, so
       * Play/Pause could trigger a Save or Delete button. Leave it alone. */
      if (combo === 'space') {
        var ae = document.activeElement;
        if (ae && ae.closest && ae.closest('button, a[href], [role="button"], summary, input[type="checkbox"], input[type="radio"]')) return;
      }
    }

    if (!scopeAllows(match)) return;

    /* Auto-repeat de-dup for actions that don't opt into it. Keeps a held
     * key from strobing a toggle like shuffle. */
    if (!match.repeat && ev.repeat) { ev.preventDefault(); return; }

    ev.preventDefault();
    ev.stopPropagation();

    if (isNav && overlayOpen()) {
      /* Settings key while Settings is open acts as a toggle. */
      var st = document.getElementById('settingsOverlay');
      if (match.id === 'ui.settings' && st && st.classList.contains('show')) {
        closeAllOverlays();
        return;
      }
      /* Phone: Q toggles the player drawer, which sits over any details screen: those stay. */
      closeAllOverlays(match.id === 'ui.queue' && window.matchMedia('(max-width: 700px)').matches && !!(window.GM && window.GM.queueTray));
    }
    fire(match.id);
  }

  function fire(id) {
    var ev;
    try {
      ev = new CustomEvent('gm:keybind', { detail: { id: id, action: ACTION_BY_ID[id] || null } });
    } catch (e) {
      ev = document.createEvent('CustomEvent');
      ev.initCustomEvent('gm:keybind', true, true, { id: id });
    }
    document.dispatchEvent(ev);
  }

  /* ------------------------------------------------------------------ */
  /* Capture mode                                                        */
  /* ------------------------------------------------------------------ */

  function startCapture(btn) {
    if (captureEl === btn) return;
    stopCapture(true);
    captureEl = btn;
    capturePrev = btn.dataset.combo || '';
    btn.classList.add('is-listening');
    btn.textContent = 'Press a key…';
    document.addEventListener('keydown', captureHandler, true);
    document.addEventListener('mousedown', captureOutside, true);
  }

  function stopCapture(restore) {
    if (!captureEl) return;
    var btn = captureEl;
    captureEl = null;
    btn.classList.remove('is-listening');
    if (restore) {
      btn.dataset.combo = capturePrev || '';
      btn.textContent = label(capturePrev);
      btn.classList.toggle('is-unset', !capturePrev);
    }
    capturePrev = null;
    document.removeEventListener('keydown', captureHandler, true);
    document.removeEventListener('mousedown', captureOutside, true);
  }

  function captureOutside(ev) {
    if (captureEl && !captureEl.contains(ev.target)) stopCapture(true);
  }

  function captureHandler(ev) {
    if (!captureEl) return;

    ev.preventDefault();
    ev.stopPropagation();

    if (ev.key === 'Escape') { stopCapture(true); return; }

    var combo = comboFromEvent(ev);
    if (!combo) return;   /* lone modifier — keep listening */

    var id = captureEl.dataset.action;
    if (!id) { stopCapture(true); return; }

    bindings[id] = combo;
    captureEl.dataset.combo = combo;
    captureEl.textContent = label(combo);
    captureEl.classList.remove('is-unset');
    stopCapture(false);
    save();

    /* Refresh the warning banner without rebuilding the whole panel. */
    var panel = document.getElementById('settingsKeybindsPanel');
    if (panel) refreshWarnings(panel);
  }

  /* ------------------------------------------------------------------ */
  /* Settings UI                                                         */
  /* ------------------------------------------------------------------ */

  function buildPanel(container) {
    if (!container) return;
    container.innerHTML = '';

    /* Group actions in catalogue order, preserving first-seen group. */
    var groups = [];
    ACTIONS.forEach(function (a) {
      if (groups.indexOf(a.group) === -1) groups.push(a.group);
    });

    groups.forEach(function (group) {
      var wrap = document.createElement('div');
      wrap.className = 'field-group';

      var head = document.createElement('div');
      head.className = 'field-label';
      head.textContent = group;
      wrap.appendChild(head);

      var list = document.createElement('div');
      list.className = 'keybind-list';

      ACTIONS.filter(function (a) { return a.group === group; }).forEach(function (a) {
        list.appendChild(buildRow(a));
      });

      wrap.appendChild(list);
      container.appendChild(wrap);
    });

    /* Warning banner (shared, updated by refreshWarnings). */
    var warn = document.createElement('div');
    warn.className = 'keybind-warning';
    warn.id = 'keybindWarning';
    warn.innerHTML =
      '<span class="keybind-warning-icon">' + GM.ui.icon('warning') + '</span>' +
      '<span class="keybind-warning-text" id="keybindWarningText"></span>';
    container.appendChild(warn);

    /* Footer actions. */
    var actions = document.createElement('div');
    actions.className = 'keybind-actions';

    var reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'ui-btn ui-btn--sm ui-btn--muted';
    reset.id = 'keybindResetAll';
    reset.textContent = 'Reset all to defaults';
    reset.addEventListener('click', function () {
      bindings = defaults();
      save();
      refreshPanel(container);
    });

    var clearAll = document.createElement('button');
    clearAll.type = 'button';
    clearAll.className = 'ui-btn ui-btn--sm ui-btn--muted ui-btn--hover-danger';
    clearAll.id = 'keybindClearAll';
    clearAll.textContent = 'Clear all';
    clearAll.addEventListener('click', function () {
      Object.keys(bindings).forEach(function (id) { bindings[id] = null; });
      save();
      refreshPanel(container);
    });

    actions.appendChild(reset);
    actions.appendChild(clearAll);
    container.appendChild(actions);

    refreshWarnings(container);
  }

  function buildRow(action) {
    var row = document.createElement('div');
    row.className = 'keybind-row';
    row.dataset.action = action.id;

    var meta = document.createElement('div');
    meta.className = 'keybind-meta';
    var lbl = document.createElement('div');
    lbl.className = 'keybind-label';
    lbl.textContent = action.label;
    meta.appendChild(lbl);
    if (action.scopes && action.scopes.indexOf('global') === -1) {
      var d = document.createElement('div');
      d.className = 'keybind-desc';
      d.textContent = 'Player only';
      meta.appendChild(d);
    }
    row.appendChild(meta);

    var combo = bindings[action.id] || '';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'keybind-capture' + (combo ? '' : ' is-unset');
    btn.dataset.action = action.id;
    btn.dataset.combo = combo;
    btn.textContent = label(combo);
    btn.title = 'Click, then press a key combination';
    btn.addEventListener('click', function () { startCapture(btn); });
    row.appendChild(btn);

    var clr = document.createElement('button');
    clr.type = 'button';
    clr.className = 'keybind-clear';
    clr.textContent = '×';
    clr.title = 'Clear binding';
    clr.disabled = !combo;
    clr.addEventListener('click', function () {
      bindings[action.id] = null;
      save();
      refreshPanel(row.closest('#settingsKeybindsPanel'));
    });
    row.appendChild(clr);

    return row;
  }

  function refreshPanel(container) {
    if (!container) {
      container = document.getElementById('settingsKeybindsPanel');
      if (!container) return;
    }
    /* Preserve scroll position on the modal body around the rebuild. */
    var scrollHost = container.closest('.modal-body');
    var scrollTop = scrollHost ? scrollHost.scrollTop : 0;

    buildPanel(container);

    if (scrollHost) scrollHost.scrollTop = scrollTop;
  }

  function refreshWarnings(container) {
    if (!container) container = document.getElementById('settingsKeybindsPanel');
    if (!container) return;

    var warn = container.querySelector('#keybindWarning');
    var text = container.querySelector('#keybindWarningText');
    if (!warn || !text) return;

    var c = conflicts();
    var rows = container.querySelectorAll('.keybind-row');
    Array.prototype.forEach.call(rows, function (r) {
      r.classList.toggle('is-conflict', !!c[r.dataset.action]);
    });

    var ids = Object.keys(c);
    if (!ids.length) { warn.classList.remove('show'); text.textContent = ''; return; }

    var lines = ids.map(function (id) {
      var a = ACTION_BY_ID[id];
      var others = c[id].map(function (o) { return ACTION_BY_ID[o] ? ACTION_BY_ID[o].label : o; });
      return '"' + label(bindings[id]) + '" is used by ' + (a ? a.label : id) +
             ' and ' + others.join(', ');
    });

    text.textContent = lines.join(' · ');
    warn.classList.add('show');
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  function init() {
    load();
    document.addEventListener('keydown', handleKeydown, false);
    /* Anything showing a binding (the side panel's tips) was built before this ran: tell it the bindings are in. */
    listeners.forEach(function (fn) { try { fn(); } catch (e) {} });
  }

  function on(event, fn) {
    if (event === 'change') listeners.push(fn);
  }

  function get(id) { return bindings[id] || null; }
  function set(id, combo) { bindings[id] = combo ? normalise(combo) : null; save(); }

  GM.keybinds = {
    init: init,
    actions: ACTIONS,
    actionById: function (id) { return ACTION_BY_ID[id] || null; },
    get: get,
    set: set,
    conflicts: conflicts,
    label: label,
    normalise: normalise,
    on: on,
    buildPanel: buildPanel,
    refreshPanel: refreshPanel,
    refreshWarnings: refreshWarnings,
    defaults: defaults,
    startCapture: startCapture,
    stopCapture: stopCapture
  };
})(window.GM = window.GM || {});
