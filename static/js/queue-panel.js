// ---------------- Queue tab ----------------
// Phone (<= 700px): there is no Queue page and no Queue tab. The same three blocks (QUEUE STATS, SLIDESHOW, UP NEXT) and
// the player itself (the dock, #playerBar) are one stack of panels above the app's tabs: GM.queueTray, built by
// mount(host, null, {tray:true}). The player is always on screen. Mode 1 shows only the minimized player; the tab on the stack's top edge
// (or the Q key) switches Mode 2 on (the player and the pinned panels); the gear in the player's top-right cluster toggles Mode 3
// (every panel with its header, grip and pin). A panel with a pin glyph is shown in Mode 2. Every panel,
// the player included, has a grip and can be dragged into any order (remembered). Space: the stats and now-playing panels
// take what they need, UP NEXT takes whatever is left (its list scrolls inside it).
// Desktop: the Queue tab (#queue, views/queue.js) calls GM.queuePage.mountDesk(left, right): the drawer's panels in Mode 3 (each
// with its header and grip), stats, art and genres in the left column and Up next in the right one, each inside a
// .queue-tray--desk wrapper. The CSS is the phone drawer's (shell.css, scoped to .queue-tray), so the two cannot drift. The
// player is the floating panel (buildFloat), the same on every tab.
// Click any row to play it, drag the grip on an upcoming row to reorder (mouse or touch), × to remove.
// Queue items only carry track_id — metadata comes from trackCache, hydrated from /api/tracks/by-ids.
// The transport buttons delegate to the player bar's own buttons, so behaviour can never diverge from it.
(function(){
  const GM = window.GM;
  const h = GM.h;
  const ui = GM.ui;
  const toggleBtn = document.getElementById('pQueueToggle');
  const inlineList = document.getElementById('playerQueueList');
  const inlineClearBtn = document.getElementById('playerQueueClear');

  const ICON_POPULARITY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 20V11M12 20V4M19 20v-6"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
  const ICON_DJ = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>';
  const HYDRATE_CHUNK = 40;
  const TRAY_PANELS = ['stats', 'now', 'genres', 'up', 'player'];   // default top-to-bottom order; the player is one of the panels
  const PIN_PANELS = ['stats', 'now', 'genres', 'up'];    // the panels that can be pinned (the player is always shown)
  const ICON_PIN = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/></svg>';

  let trayMode = false;     // mounted as the phone tray (panels with grips) instead of the Queue page
  let trayStack = null;     // the tray's scrolling column of panels
  let statsHost = null;     // tray: the panel slot that holds the stats block
  let upSlot = null;        // tray: the Up next panel
  let upHead = null;        // tray: the Up next panel's header row (rebuilt on every queue event)
  let upPeek = null;        // tray: folded, the card of the actual next track sits here
  let modesRO = null;       // tray: mirrors the player's shuffle / repeat state onto the UP NEXT header's glyphs
  let playerSlot = null;    // tray: the panel that holds the player bar
  let playerGrip = null;    // tray: the player's reorder grip
  let genresSlot = null;    // tray: the genre line's panel

  let deskMode = false;     // mounted as the desktop Queue page's left column (Mode 3, no closing, no idle)
  let deskEl = null;        // the two .queue-tray--desk wrappers (left, right)
  let mounted = false;      // the Queue tab is on screen
  let pageEl = null;        // the page body (.queue-page)
  let nowRO = null;         // ResizeObserver on the stats block (sets --q-stats-h on the page)
  let sideEl = null;        // wrapper of the stats block and the art frame
  let scrollEl = null;      // the list
  let subtitleEl = null;    // the page subtitle ("N up next · M played")
  let wired = false;        // the DJ label is read once
  let artFrame = null;      // the picture frame (built once per visit)
  let renderToken = 0;      // guards against a stale fetch-then-render finishing out of order
  let latestState = null;
  let revealCurrent = false; // scroll the current row to the top on the next render (tab just opened)
  let djLabel = 'Navidrome DJ';
  const ICON_TUNE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>';

  const coverUrl = (id, size) => `/api/tracks/${encodeURIComponent(id)}/cover?size=${size}`;

  function trackLabel(item){
    const t = trackCache.get(item.track_id);
    if(t) return { title: GM.trackTitle(t) || '(untitled)', artist: t.artist || '', album: GM.albumLabel(t), subtitle: [t.artist, GM.albumLabel(t)].filter(Boolean).join(' — '), artistHTML: GM.entityLink.trackArtist(t), albumHTML: GM.entityLink.trackAlbum(t, GM.albumLabel(t)), subtitleHTML: [GM.entityLink.trackArtist(t), GM.entityLink.trackAlbum(t, GM.albumLabel(t))].filter(Boolean).join(' — ') };
    return { title: item.track_id, artist: '', album: '', subtitle: '' };
  }

  const sortedCounts = counts => Array.from(counts.entries()).sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));

  function computeStats(allItems){
    const genreCounts = new Map();
    const artistCounts = new Map();
    const albums = new Set();
    let automaticCount = 0;
    for(const item of allItems){
      const t = trackCache.get(item.track_id);
      if(item.is_automatic) automaticCount++;
      if(!t) continue;
      (t.genres || []).forEach(g => genreCounts.set(g, (genreCounts.get(g) || 0) + 1));
      if(t.artist) artistCounts.set(t.artist, (artistCounts.get(t.artist) || 0) + 1);
      if(t.album) albums.add(t.album);
    }
    return { total: allItems.length, genres: sortedCounts(genreCounts), artists: sortedCounts(artistCounts), albumCount: albums.size, automaticCount };
  }

  const STAT_KIND_LABEL = { genre: 'Genre', artist: 'Artist' };
  const STAT_TOP = 3;                                  // pills shown per line until it is expanded
  const statsExpanded = { genre: false, artist: false };   // per line; kept across rebuilds (the block is rebuilt on every queue event)
  let statsRoot = null;

  function statLine(label, value){
    return h('div', {class: 'queue-stat-line'},
      h('span', {class: 'queue-stat-label', text: label}),
      typeof value === 'string' ? h('span', {class: 'queue-stat-value', text: value}) : value,
    );
  }

  // The upcoming items whose track has the genre / is by the artist (what a pill's × removes), and whether the track
  // that is playing is one of them (it is never removed).
  function itemsFor(kind, name){
    const state = latestState || GM.queue.getState();
    const has = t => !!t && (kind === 'genre' ? (t.genres || []).includes(name) : t.artist === name);
    return {
      ids: (state.items || []).filter(it => has(trackCache.get(it.track_id))).map(it => it.id),
      currentHas: !!state.current && has(trackCache.get(state.current.track_id)),
    };
  }

  // × on a pill: delete every upcoming track that has it, after a confirmation that says how many.
  async function removePill(kind, name){
    const { ids, currentHas } = itemsFor(kind, name);
    const label = `${STAT_KIND_LABEL[kind].toLowerCase()} “${GM.escapeHtml(name)}”`;
    if(!ids.length){
      ui.toast(`Only the playing track has ${STAT_KIND_LABEL[kind].toLowerCase()} “${name}”; it keeps playing.`, { kind: 'info' });
      return;
    }
    const ok = await ui.confirm({
      title: 'Remove from queue', danger: true, confirmLabel: 'Remove',
      message: `Remove ${ids.length.toLocaleString()} upcoming track${ids.length === 1 ? '' : 's'} with ${label} from the queue?` + (currentHas ? ' The track that is playing keeps playing.' : ''),
    });
    if(!ok) return;
    try{
      await GM.queue.removeMany(ids);
      ui.toast(`Removed ${ids.length.toLocaleString()} track${ids.length === 1 ? '' : 's'} (${STAT_KIND_LABEL[kind]}: ${name}).`, { kind: 'info' });
    }catch(err){
      console.warn('Could not remove tracks from the queue:', err);
      ui.toast("Couldn't remove those tracks.", { kind: 'error' });
    }
  }

  // Categories as the app's own coloured pills (genre teal, artist amber) with the count on the right and a × that
  // removes those tracks. The top three show; "+N more" expands the line to every pill in the queue.
  function statPills(kind, pairs){
    const open = statsExpanded[kind];
    const shown = open ? pairs : pairs.slice(0, STAT_TOP);
    const wrap = h('div', {class: 'queue-stat-pills' + (open ? ' is-expanded' : '')});
    if(pairs.length > STAT_TOP){
      wrap.append(h('button', {class: 'queue-stat-more', type: 'button',
        text: open ? 'Show less' : `+${pairs.length - STAT_TOP} more`,
        title: open ? 'Show only the top three' : `Show all ${pairs.length} ${kind === 'genre' ? 'genres' : 'artists'} in the queue`,
        onclick: () => { statsExpanded[kind] = !open; repaintStats(); } }));
    }
    shown.forEach(([name, count]) => wrap.append(h('span', {
      class: `filter-pill filter-pill--${kind} stat-pill`, title: `${STAT_KIND_LABEL[kind]}: ${name} (${count})`,
    }, h('span', {class: 'filter-pill-value', text: name}), h('span', {class: 'stat-pill-count', text: String(count)}),
      h('button', {class: 'filter-pill-x stat-pill-x', type: 'button', 'aria-label': `Remove every track with ${STAT_KIND_LABEL[kind].toLowerCase()} ${name} from the queue`,
        title: `Remove the ${count} track${count === 1 ? '' : 's'} with this ${STAT_KIND_LABEL[kind].toLowerCase()}`, text: '×',
        onclick: e => { e.stopPropagation(); removePill(kind, name); } }))));
    return wrap;
  }

  // The queue objects: what was added (newest first), each with a × that takes its tracks back out.
  const ELEMENT_KINDS = {track: 'Track', selection: 'Selection', album: 'Album', artist: 'Artist', playlist: 'Playlist', filter: 'Filter', audiomuse: 'AudioMuse'};

  async function removeElement(el){
    try{ await GM.queue.removeElement(el.id); }
    catch(err){
      console.warn('Could not remove the queue entry:', err);
      ui.toast("Couldn't remove that entry.", { kind: 'error' });
    }
  }

  function elementList(elements){
    return h('ul', {class: 'queue-elements', 'aria-label': 'Added to the queue'}, ...elements.slice().reverse().map(e => {
      const kind = ELEMENT_KINDS[e.kind] || e.kind;
      return h('li', {},
        h('span', {class: 'queue-element-kind', text: kind}),
        h('span', {class: 'queue-element-label', text: e.label, title: e.label}),
        h('span', {class: 'queue-element-count', text: `${e.left}/${e.total}`, title: 'Tracks left / tracks added'}),
        h('button', {class: 'queue-element-x', type: 'button', text: '×', title: 'Remove from the queue',
          'aria-label': `Remove ${kind} ${e.label} from the queue`, onclick: () => removeElement(e)}));
    }));
  }

  function repaintStats(){
    if(!mounted || !statsRoot || !latestState) return;
    const cur = latestState.current, upcoming = latestState.items || [];
    const next = renderStats(computeStats(cur ? [cur, ...upcoming] : upcoming));
    statsRoot.replaceWith(next);
    statsRoot = next;
    trackStatsHeight();
  }

  // Collapsible. The header row is the toggle and, while folded, doubles as a one-line summary. The choice is
  // remembered per device (view-state "queue"); the block is rebuilt on every queue change, so the state is read
  // from the store each time rather than kept in a local variable.
  function renderStats(stats){
    const vs = GM.viewState;
    let collapsed = !!(vs && vs.get('queue').statsCollapsed);

    const chevron = h('span', {class: 'queue-stats-chevron', 'aria-hidden': 'true', html: ICON_CHEVRON});
    const summary = h('span', {class: 'queue-stats-summary',
      text: `${stats.total.toLocaleString()} track${stats.total === 1 ? '' : 's'} · ${stats.albumCount.toLocaleString()} album${stats.albumCount === 1 ? '' : 's'}`});
    const toggle = h('button', {class: 'queue-stats-toggle', type: 'button'}, chevron, h('span', {class: 'queue-stats-title', text: 'Queue stats'}), summary);
    const elements = ((latestState && latestState.elements) || []).filter(e => e.left);   // fully played ones drop out
    const body = h('div', {class: 'queue-stats-body'},
      elements.length ? h('div', {class: 'queue-element-block'}, h('span', {class: 'queue-stat-label', text: `Queued Objects (${elements.length})`}), elementList(elements)) : null,
      statLine('Total tracks', String(stats.total)),
      stats.genres.length ? statLine('Genres', statPills('genre', stats.genres)) : null,
      stats.artists.length ? statLine('Artists', statPills('artist', stats.artists)) : null,
      statLine('Albums', String(stats.albumCount)),
      stats.automaticCount ? statLine('Auto DJ tracks', String(stats.automaticCount)) : null,
    );
    // Every pill showing can make this block tall: it then scrolls away with the page instead of staying pinned.
    const root = h('div', {class: 'queue-stats' + (statsExpanded.genre || statsExpanded.artist ? ' has-all' : '')},
      trayMode ? h('div', {class: 'q-panel-head'}, panelGrip(), panelPin('stats'), toggle) : toggle, body);

    function paint(){
      root.classList.toggle('is-collapsed', collapsed);
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.title = collapsed ? 'Show queue stats' : 'Hide queue stats';
      body.hidden = collapsed;
    }
    toggle.addEventListener('click', () => {
      collapsed = !collapsed;
      if(vs) vs.set('queue', { statsCollapsed: collapsed });
      paint();
    });
    paint();
    return root;
  }

  // ---- tray panels: grip and drag-to-reorder ---------------------------------------------------

  function panelGrip(){
    const grip = h('button', {class: 'q-panel-grip', type: 'button', title: 'Drag to reorder this panel', 'aria-label': 'Drag to reorder this panel', html: ui.icons.grip});
    grip.addEventListener('click', e => e.stopPropagation());
    grip.addEventListener('pointerdown', startPanelDrag);
    return grip;
  }

  function savedTrayOrder(){
    const vs = GM.viewState;
    const saved = vs && vs.get('queue').trayOrder;
    if(!Array.isArray(saved)) return TRAY_PANELS.slice();
    // An order saved before a panel existed keeps its panels: the genre line slots in under the slideshow, the player
    // (which came first) goes last.
    const order = saved.filter((k, i) => TRAY_PANELS.includes(k) && saved.indexOf(k) === i);
    const after = { genres: 'now' };
    TRAY_PANELS.forEach(k => {
      if(order.includes(k)) return;
      const at = after[k] && order.includes(after[k]) ? order.indexOf(after[k]) + 1 : order.length;
      order.splice(at, 0, k);
    });
    return order;
  }

  // ---- pins: a pinned panel stays on screen when the drawer is closed ----------------------------
  function getPinned(){
    const vs = GM.viewState;
    const saved = vs && vs.get('queue').trayPinned;
    return Array.isArray(saved) ? saved.filter(k => PIN_PANELS.includes(k)) : [];
  }
  const isPinned = key => getPinned().includes(key);

  function paintPin(pin){
    if(!PIN_PANELS.includes(pin.dataset.key)) return;   // the genre line's pin has its own state
    const on = isPinned(pin.dataset.key);
    pin.classList.toggle('is-pinned', on);
    pin.setAttribute('aria-pressed', String(on));
    pin.title = on ? 'Unpin: this panel folds away with the drawer' : 'Pin: keep this panel open when the drawer is closed';
    pin.setAttribute('aria-label', pin.title);
  }

  function panelPin(key){
    const pin = h('button', {class: 'q-panel-pin', type: 'button', html: ICON_PIN, 'data-key': key});
    pin.addEventListener('click', e => {
      e.stopPropagation();
      const now = getPinned();
      const next = now.includes(key) ? now.filter(k => k !== key) : [...now, key];
      const vs = GM.viewState;
      if(vs) vs.set('queue', { trayPinned: next });
      applyTrayState();
    });
    paintPin(pin);
    return pin;
  }

  // The dragged panel follows the finger (transform only); the panels it passes slide out of the way; the DOM is
  // reordered on release and the order remembered per device. The mini player is not in the stack, so it never moves.
  function startPanelDrag(e){
    if(e.button !== undefined && e.button !== 0) return;
    const grip = e.currentTarget;
    const panel = grip.closest('.q-panel');
    if(!panel || !trayStack) return;
    e.preventDefault();
    e.stopPropagation();
    grip.setPointerCapture(e.pointerId);
    const panels = Array.from(trayStack.querySelectorAll(':scope > .q-panel')).filter(p => !p.hidden && !p.classList.contains('is-empty'));   // the drawer may be closed: only what is on screen
    const from = panels.indexOf(panel);
    const rects = panels.map(p => p.getBoundingClientRect());
    const startY = e.clientY;
    const height = rects[from].height;
    let to = from;
    panel.classList.add('is-dragging');
    trayStack.classList.add('is-reordering');
    panels.forEach(p => { if(p !== panel) p.classList.add('is-shifting'); });
    const onMove = ev => {
      const dy = ev.clientY - startY;
      panel.style.transform = `translateY(${dy}px)`;
      // Where it lands follows the finger (not the panel's own middle: Up next can be taller than the screen).
      to = panels.filter((p, k) => k !== from && rects[k].top + rects[k].height / 2 < ev.clientY).length;
      panels.forEach((p, k) => {
        if(k === from) return;
        let shift = 0;
        if(from < to && k > from && k <= to) shift = -height;
        else if(from > to && k >= to && k < from) shift = height;
        p.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const finish = commit => {
      grip.removeEventListener('pointermove', onMove);
      grip.removeEventListener('pointerup', onUp);
      grip.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('keydown', onKey, true);
      try{ grip.releasePointerCapture(e.pointerId); }catch(_){}
      panels.forEach(p => { p.style.transform = ''; p.classList.remove('is-dragging', 'is-shifting'); });
      trayStack.classList.remove('is-reordering');
      if(commit && to !== from){
        const rest = panels.filter(p => p !== panel);
        rest.splice(to, 0, panel);
        // Panels folded away keep their places: the shown ones take the shown slots in their new order.
        let k = 0;
        const all = Array.from(trayStack.querySelectorAll(':scope > .q-panel')).map(p => (p.hidden ? p : rest[k++]));
        all.forEach(p => trayStack.append(p));
        const vs = GM.viewState;
        if(vs){
          let order = all.map(p => p.dataset.panel);
          if(deskMode){                   // the left column holds only some panels: they take their slots in the full order
            const mine = new Set(order); let j = 0;
            order = savedTrayOrder().map(k => (mine.has(k) ? order[j++] : k));
          }
          vs.set('queue', { trayOrder: order });
        }
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onKey = ev => { if(ev.key === 'Escape'){ ev.stopPropagation(); finish(false); } };
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onUp);
    grip.addEventListener('pointercancel', onCancel);
    document.addEventListener('keydown', onKey, true);
  }

  // ---- playing --------------------------------------------------------------------------------

  async function playItem(item){
    const state = latestState || GM.queue.getState();
    if(state.current && state.current.id === item.id){
      document.getElementById('pPlayPause').click();   // the row that is already current: play/pause
      return;
    }
    try{
      const next = await GM.queue.jump(item.id);
      if(!next || !next.current) return;
      const track = await ensureTrackCached(next.current.track_id);
      if(track) GM.player.startTrack(track);
    }catch(err){
      console.warn('Could not play queue item:', err);
      ui.toast("Couldn't play that track.", { kind: 'error' });
    }
  }

  // ---- reordering (pointer events: one code path for mouse and touch) ---------------------------

  function startReorder(e, row, item){
    if(e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const allRows = () => Array.from(scrollEl.querySelectorAll('.queue-row.is-upcoming'));
    const startIndex = allRows().indexOf(row);
    let dropIndex = startIndex;
    row.classList.add('dragging');
    scrollEl.classList.add('is-reordering');

    const clearMarks = () => allRows().forEach(r => r.classList.remove('drop-before', 'drop-after'));
    const onMove = ev => {
      // Edge auto-scroll: the list itself when it scrolls (desktop), else the page (phone, where the list is not boxed).
      const inner = scrollEl.scrollHeight > scrollEl.clientHeight + 1;
      const box = inner ? scrollEl.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const by = d => { if(inner) scrollEl.scrollTop += d; else window.scrollBy(0, d); };
      if(ev.clientY < box.top + 48) by(-12);
      else if(ev.clientY > box.bottom - 48) by(12);
      const others = allRows().filter(r => r !== row);
      dropIndex = others.filter(r => { const b = r.getBoundingClientRect(); return ev.clientY > b.top + b.height / 2; }).length;
      clearMarks();
      if(others.length){
        if(dropIndex < others.length) others[dropIndex].classList.add('drop-before');
        else others[others.length - 1].classList.add('drop-after');
      }
    };
    const finish = commit => {
      grip.removeEventListener('pointermove', onMove);
      grip.removeEventListener('pointerup', onUp);
      grip.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('keydown', onKey, true);
      try{ grip.releasePointerCapture(e.pointerId); }catch(_){}
      row.classList.remove('dragging');
      scrollEl.classList.remove('is-reordering');
      clearMarks();
      if(commit && dropIndex !== startIndex){
        GM.queue.move(item.id, dropIndex).catch(err => console.warn('Could not reorder queue:', err));
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onKey = ev => { if(ev.key === 'Escape'){ ev.stopPropagation(); finish(false); } };
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onUp);
    grip.addEventListener('pointercancel', onCancel);
    document.addEventListener('keydown', onKey, true);
  }

  // ---- rows -------------------------------------------------------------------------------------

  // kind: 'past' | 'current' | 'upcoming'.  opts.reorder: show the drag grip (upcoming only).
  function renderRow(item, kind, number, opts = {}){
    const label = trackLabel(item);
    const art = h('img', {class: 'queue-row-art', src: coverUrl(item.track_id, 96), alt: '', loading: 'lazy', draggable: 'false'});
    art.addEventListener('error', () => art.classList.add('no-art'));
    const lead = (kind === 'upcoming' && opts.reorder)
      ? h('button', {class: 'queue-row-grip', type: 'button', title: 'Drag to reorder', 'aria-label': 'Drag to reorder', html: ui.icons.grip})
      : h('div', {class: 'queue-row-number', text: kind === 'upcoming' ? String(number) : ''});
    const row = h('div', {
      class: 'queue-row is-' + kind + (item.is_automatic ? ' is-automatic' : ''),
      tabindex: '0', role: 'button', title: kind === 'current' ? 'Play / pause' : 'Play this track',
    },
      lead,
      art,
      h('div', {class: 'queue-row-main'},
        h('div', {class: 'queue-row-title', text: label.title}),
        label.subtitle ? h('div', {class: 'queue-row-subtitle', html: label.subtitleHTML}) : null,
        item.reason ? h('button', {type: 'button', class: 'queue-row-why', title: 'Why this track?', text: item.reason.text,
          onclick: e => { e.stopPropagation(); const open = e.currentTarget.classList.toggle('is-open');
            e.currentTarget.textContent = open ? item.reason.text + '\n' + item.reason.detail : item.reason.text; },
          onkeydown: e => e.stopPropagation()}) : null,
      ),
      item.is_automatic ? h('span', {class: 'chip queue-row-chip', text: 'Auto DJ'}) : null,
      kind === 'upcoming' ? ui.iconButton({icon: '×', title: 'Remove from queue', tone: 'ghost', size: 'sm',
        onClick: (e)=>{ e.stopPropagation(); GM.queue.remove(item.id).catch(err => console.warn('Could not remove queue item:', err)); }
      }) : null,
    );
    if(kind === 'current') row.setAttribute('aria-current', 'true');
    row.dataset.itemId = item.id;
    row._item = item;   // syncRows() keeps rows of unchanged items and refreshes this; handlers read it, not the closure
    row.addEventListener('click', () => playItem(row._item));
    row.addEventListener('keydown', e => { if((e.key === 'Enter' || e.key === ' ') && e.target === row){ e.preventDefault(); playItem(row._item); } });
    if(kind === 'upcoming' && opts.reorder){
      lead.addEventListener('click', e => e.stopPropagation());
      lead.addEventListener('pointerdown', e => startReorder(e, row, row._item));
    }
    return row;
  }

  // Brings a list in line with the queue instead of rebuilding it: the row of an item that is still there and looks the
  // same stays as it is (no new elements, cover images or listeners), new items get new rows, gone items lose theirs,
  // and only rows that are out of place move. A queue event so costs work in proportion to what changed, not to the
  // length of the queue (a skip removes one row; before, it rebuilt all of them, twice).
  // `head` are the nodes that come first (the section title), `emptyNode` stands in when there are no items.
  function syncRows(container, head, items, opts, emptyNode){
    const existing = new Map();
    for(const child of Array.from(container.children)){
      const id = child._item && child._item.id;   // plain properties: reading dataset for every row is slow
      if(id) existing.set(id, child); else child.remove();   // titles and the empty note are rebuilt each time
    }
    const keep = new Set(items.map(item => item.id));
    for(const [id, row] of existing) if(!keep.has(id)) row.remove();
    const rows = items.map((item, i) => {
      const label = trackLabel(item);
      const sig = [item.id, item.track_id, item.is_automatic ? 1 : 0, label.title, label.subtitleHTML || ''].join('\u0001');
      let row = existing.get(item.id);
      if(row && row._sig === sig){
        row._item = item;
        if(!opts.reorder){   // rows without a grip show their position
          const num = row.querySelector('.queue-row-number'), text = String(i + 1);
          if(num && num.textContent !== text) num.textContent = text;
        }
        return row;
      }
      row = renderRow(item, 'upcoming', i + 1, opts);
      row._sig = sig;
      if(existing.has(item.id)) existing.get(item.id).replaceWith(row);
      return row;
    });
    const desired = [...head, ...(rows.length ? rows : [emptyNode])];
    let ref = container.firstChild;
    for(const node of desired){
      if(node === ref) ref = ref.nextSibling;
      else container.insertBefore(node, ref);
    }
    while(ref){ const next = ref.nextSibling; ref.remove(); ref = next; }
  }

  // Album / artist screens sit above the drawer (z-index), so they simply open over it.
  function openFromQueue(kind){
    if(kind === 'artist') window.openCurrentArtistDetails(); else window.openCurrentAlbumDetails();
  }

  // ---- the art frame ---------------------------------------------------------------------
  // A picture frame, no controls: a slide show of the playing album's cover and every picture in the artist's folder
  // (GET /api/artists/pictures), cross-faded. Built once per visit and kept across queue events, so the show is not
  // restarted by each change; it only starts over when the album or artist changes. Foldable, remembered per device.
  const ICON_CHEVRON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const SLIDE_MS = 7000;
  const picturesCache = new Map();   // album artist -> Promise of {pictures, banner, logo}
  function artistPictures(name){
    const none = {pictures: [], banner: null, logo: null};
    if(!name) return Promise.resolve(none);
    if(!picturesCache.has(name)){
      picturesCache.set(name, GM.api.get('/api/artists/pictures?artist=' + encodeURIComponent(name))
        .then(r => ({pictures: (r && r.pictures) || [], banner: (r && r.banner) || null, logo: (r && r.logo) || null}))
        .catch(() => none));
    }
    return picturesCache.get(name);
  }

  // The artist's flag country and own rating / star for the drawer's portrait slide (cached a minute: a rating changes).
  const frameInfoCache = new Map();
  function artistFrameInfo(name){
    if(!name) return Promise.resolve(null);
    const hit = frameInfoCache.get(name);
    if(hit && Date.now() - hit.at < 60000) return hit.p;
    const p = GM.api.get('/api/artists/frame?artist=' + encodeURIComponent(name)).catch(() => null);
    frameInfoCache.set(name, {at: Date.now(), p});
    return p;
  }

  function buildArtFrame(){
    const vs = GM.viewState;
    let collapsed = !!(vs && vs.get('queue').artCollapsed);
    // The open frame and the folded strip each have their own lock: locked (slideshowOn false) = no rotation; the kind of
    // picture on show (cover, a backdrop, the logo...) carries over to the next track.
    const showKey = () => (collapsed ? 'artSlideshowFolded' : 'artSlideshow');
    const loadShow = () => !(vs && vs.get('queue')[showKey()] === false);
    let slideshowOn = loadShow();
    // What each lock holds is remembered per mode: the folded strip stays on its logo while the open frame is changed, and back.
    const typeKey = () => (collapsed ? 'artLockTypeFolded' : 'artLockType');
    const lockedType = () => (vs && vs.get('queue')[typeKey()]) || '';
    const rememberType = type => { if(vs && type) vs.set('queue', { [typeKey()]: type }); };
    let slides = [], slideTypes = [], at = -1, key = '', front = 0, timer = null;
    // Drawer: a timed slideshow, no picture grid. Folded, it is a strip with the artist's banner and logo only (no art at all:
    // the artist's name in plain text). Open, it is the cover and the artist's pictures, without the logo.
    let curTrack = null;   // the playing track
    let lookupDone = false;   // the artist folder's pictures have been looked up for the playing track

    const mkLayer = () => {
      const img = h('img', {class: 'queue-art-pic', alt: '', draggable: 'false'});
      const layer = h('div', {class: 'queue-art-layer'}, img);
      return {layer, img};
    };
    const layers = [mkLayer(), mkLayer()];
    const dots = h('div', {class: 'queue-art-dots', 'aria-hidden': 'true'});
    const empty = h('span', {class: 'queue-art-empty', html: ui.glyph('note'), 'aria-hidden': 'true'});
    const emptyCaption = h('span', {class: 'queue-art-empty-caption', text: 'No art available', hidden: true});
    const artistName = h('span', {class: 'queue-art-artistname', hidden: true});   // folded strip, nothing to show: the artist in plain text
    const mat = h('div', {class: 'queue-art-mat'}, empty, emptyCaption, artistName, layers[0].layer, layers[1].layer, dots);
    // Drawer, open: on the artist's portrait the details screen's card layout (logo bottom left, flag bottom right, rating top right);
    // on the album cover the album's rating. Read only: the drawer's frame is just a picture.
    const ovl = trayMode ? h('div', {class: 'queue-art-ovl', 'aria-hidden': 'true'}) : null;
    if(ovl) mat.append(ovl);
    // Drawer, Mode 2, folded: the header is hidden, so the picture carries its own unfold chevron (top left; CSS shows it then).
    if(trayMode){
      const expandBtn = h('button', {class: 'queue-art-expand', type: 'button', title: 'Show the artwork', 'aria-label': 'Show the artwork', html: ICON_CHEVRON});
      expandBtn.addEventListener('click', e => { e.stopPropagation(); toggle.click(); });
      mat.append(expandBtn);
    }
    let artistLogo = '', artistInfo = null;
    function paintOverlay(){
      if(!ovl) return;
      ovl.replaceChildren();
      const t = curTrack, type = at >= 0 ? slideTypes[at] : '';
      if(collapsed || !t || (type !== 'cover' && type !== 'artist')) return;
      const artist = t.album_artist || t.artist || '';
      const ra = type === 'artist' ? artistInfo : {rating: t.album_rating, starred: t.album_starred};
      if(type === 'artist'){
        ovl.append(h('span', {class: 'detail-frame-scrim'}));
        const nameEl = () => h('span', {class: 'detail-frame-name', text: artist});
        if(artistLogo){
          const logoEl = h('img', {class: 'detail-frame-logo', src: artistLogo, alt: artist, draggable: 'false'});
          logoEl.addEventListener('error', () => logoEl.replaceWith(nameEl()));
          logoEl.addEventListener('load', () => GM.detail.fitLogo(logoEl));
          ovl.append(logoEl);
          if(logoEl.complete) GM.detail.fitLogo(logoEl);
        } else ovl.append(nameEl());
        const code = artistInfo && artistInfo.country_code;
        if(/^[A-Za-z]{2}(-[A-Za-z]{2,3})?$/.test(code || '')) ovl.append(h('img', {class: 'detail-flag', src: `/assets/flags/${code.toLowerCase()}.svg`, alt: artistInfo.country || '', title: artistInfo.country || '', draggable: 'false'}));
      }
      const rating = Math.max(0, Math.min(5, Math.round(Number(ra && ra.rating) || 0)));
      const starred = !!(ra && ra.starred);
      if(rating || starred){
        const box = h('div', {class: 'art-ovl' + (rating ? ' has-rating' : '')});
        if(rating) box.insertAdjacentHTML('beforeend', GM.controls.ratingSummaryHTML({rating, extraClass: 'art-ovl-rating-summary'}));
        if(starred) box.insertAdjacentHTML('beforeend', GM.controls.favoriteButtonHTML({starred: true, extraClass: 'art-ovl-fav'}));
        ovl.append(box);
      }
    }
    const frame = h('div', trayMode ? {class: 'queue-art-frame'} : {class: 'queue-art-frame', role: 'button', tabindex: '0', title: 'View all pictures', 'aria-label': 'View all pictures'}, mat);
    const stage = h('div', {class: 'queue-art-stage'}, frame);
    // Under the frame, always the same three facts, centred and compact: the track ("01 - Billie Jean") large, then the
    // album ("Thriller (1983)") and the artist on one line. Album and track open the album details, the artist the artist's.
    const capTrack = h('button', {class: 'queue-art-cap-track', type: 'button', title: 'Album details'});
    const capArtist = h('button', {class: 'queue-art-cap-artist', type: 'button', title: 'Artist details'});
    const capAlbum = h('button', {class: 'queue-art-cap-album', type: 'button', title: 'Album details'});
    capTrack.addEventListener('click', () => openFromQueue('album'));
    capAlbum.addEventListener('click', () => openFromQueue('album'));
    capArtist.addEventListener('click', () => openFromQueue('artist'));
    // Three lines: the track, the album artist (amber), the album (green): the app's colours for those kinds.
    const caption = h('div', {class: 'queue-art-caption'}, capTrack, capArtist, capAlbum);
    // Under the caption: the genres, one line high. What does not fit is replaced by a "+N" pill (fitGenres).
    const genresRow = h('div', {class: 'queue-art-genres-row'});
    const genres = h('div', {class: 'queue-art-genres'}, genresRow);
    // In the drawer the genre line is a panel of its own (mount() puts artFrame.genresEl in it).
    // The drawer's panel is the SLIDESHOW. Open, its caption follows the slide: "ALBUM: Thriller (1983)" on the cover,
    // "ARTIST: Michael Jackson" on the artist's pictures; idle (nothing shown / folded) it just says SLIDESHOW.
    const kicker = h('span', {class: 'queue-art-kicker', text: trayMode ? 'Slideshow' : 'Now Playing'});
    function paintKicker(){
      if(!trayMode) return;
      const t = curTrack, type = at >= 0 ? slideTypes[at] : '';
      kicker.replaceChildren();
      if(collapsed || !t || !type){ kicker.textContent = 'Slideshow'; return; }
      kicker.append((type === 'cover' ? 'Album: ' : 'Artist: '), h('span', {class: 'queue-art-kicker-value', text: type === 'cover' ? GM.albumLabel(t) : GM.displayArtist(t)}));
    }
    const toggle = h('button', {class: 'queue-art-toggle', type: 'button'},
      h('span', {class: 'queue-art-chevron', 'aria-hidden': 'true', html: ICON_CHEVRON}),
      kicker);
    const ICON_LOCK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
    const ICON_UNLOCK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-1.5"/></svg>';
    const slideToggle = h('button', {class: 'queue-art-slideshow-toggle', type: 'button', html: ICON_UNLOCK});
    const summaryText = h('span', {class: 'queue-art-summary-text'});
    const summary = h('span', {class: 'queue-art-summary'}, summaryText);
    // Folded: the banner.jpg of the artist's folder when there is one (click: the artist's details).
    const bannerImg = h('img', {class: 'queue-art-banner-img', alt: '', draggable: 'false'});
    const banner = h('button', {class: 'queue-art-banner', type: 'button', title: 'Artist details', 'aria-label': 'Artist details'}, bannerImg);
    banner.hidden = true;
    bannerImg.addEventListener('error', () => { banner.hidden = true; root.classList.remove('has-banner'); });
    banner.addEventListener('click', () => openFromQueue('artist'));
    // No banner? Folded, the folder's logo.png stands in for it (click: the artist's details).
    const logoImg = h('img', {class: 'queue-art-logo-img', alt: '', draggable: 'false'});
    const logo = h('button', {class: 'queue-art-logo', type: 'button', title: 'Artist details', 'aria-label': 'Artist details'}, logoImg);
    logo.hidden = true;
    logoImg.addEventListener('error', () => { logo.hidden = true; root.classList.remove('has-logo'); });
    logo.addEventListener('click', () => openFromQueue('artist'));
    const body = h('div', {class: 'queue-art-body'}, stage, caption, ...(trayMode ? [] : [genres]));
    const bgImg = h('div', {class: 'queue-art-bg-img'});
    const root = h('div', {class: 'queue-art'},
      h('div', {class: 'queue-art-bg', 'aria-hidden': 'true'}, bgImg),
      h('div', {class: 'queue-art-head' + (trayMode ? ' q-panel-head' : '')}, ...(trayMode ? [panelGrip(), panelPin('now')] : []), toggle, summary, slideToggle), banner, logo, body);

    function paintDots(){
      dots.innerHTML = '';
      if(slides.length < 2 || trayMode) return;
      slides.forEach((_, i) => dots.append(h('span', {class: 'queue-art-dot' + (i === at ? ' is-on' : '')})));
    }

    // Genre pills on one line: show as many as fit, then a "+N" pill for the rest.
    let genreList = [];
    function fitGenres(){
      genresRow.innerHTML = genreList.map(g => GM.entityLink.genrePill(g)).join('');
      genres.hidden = !genreList.length;
      if(!genreList.length || body.hidden) return;
      const pills = [...genresRow.children];
      const over = () => genresRow.scrollWidth > genresRow.clientWidth + 1;
      if(!over()) return;
      const more = h('span', {class: 'queue-art-genre-more', title: ''}, '');
      const morePill = n => `<span class="filter-pill filter-pill--field stat-pill"><span class="filter-pill-value">+${n}</span></span>`;
      more.innerHTML = morePill(0);
      genresRow.append(more);
      let hidden = 0;
      for(let i = pills.length - 1; i >= 0 && over(); i--){
        pills[i].hidden = true; hidden++;
        more.innerHTML = morePill(hidden);
        more.title = genreList.slice(genreList.length - hidden).join(', ');
      }
    }
    if(typeof ResizeObserver !== 'undefined') new ResizeObserver(() => fitGenres()).observe(genres);

    // Shows slide `i`: loads it into the hidden layer, then cross-fades. A picture that will not load is dropped.
    function show(i){
      if(!slides.length){
        layers.forEach(l => l.layer.classList.remove('on'));
        const strip = trayMode && collapsed && !!curTrack;            // the folded strip waits for the artist lookup, then shows the name
        artistName.hidden = !(strip && lookupDone);
        empty.hidden = strip; emptyCaption.hidden = strip;
        mat.classList.toggle('no-art', !strip);
        paintDots();
        return;
      }
      artistName.hidden = true;
      i = ((i % slides.length) + slides.length) % slides.length;
      const src = slides[i], mine = key;
      const back = layers[1 - front];
      if(at === i && layers[front].img.dataset.src === src) return;
      const probe = new Image();
      probe.onload = () => {
        if(mine !== key || slides[i] !== src) return;
        if(layers[front].img.dataset.src === src){ at = i; paintKicker(); paintOverlay(); return; }   // same picture: nothing to fade
        back.img.dataset.src = src;                                      // the picture's identity (the shown one may be a trimmed copy)
        back.img.src = slideTypes[i] === 'logo' ? trimmedLogo(probe, src) : src;
        back.layer.style.setProperty('--src', `url("${src}")`);
        back.layer.classList.add('on');
        layers[front].layer.classList.remove('on');
        front = 1 - front;
        at = i;
        paintKicker();
        paintOverlay();
        empty.hidden = true; emptyCaption.hidden = true; artistName.hidden = true; mat.classList.remove('no-art');
        paintDots();
      };
      probe.onerror = () => {
        if(mine !== key) return;
        if(slides[i] === src){ slides.splice(i, 1); slideTypes.splice(i, 1); }
        if(slides.length) show(Math.min(i, slides.length - 1));
        else { layers.forEach(l => l.layer.classList.remove('on')); empty.hidden = false; }
        paintDots();
        const at0 = slides.indexOf(src);
        if(at0 > -1) slides.splice(at0, 1);
        if(slides.length) show(at0 >= slides.length ? 0 : at0);
        else show(0);
      };
      probe.src = src;
    }

    // A logo's PNG usually carries transparent margins, uneven ones too, so "centred" would look off-centre. The slide shows a
    // copy cropped to the visible pixels (same-origin pictures only; anything that cannot be read is shown as it is).
    const trimCache = new Map();
    function trimmedLogo(img, src){
      if(trimCache.has(src)) return trimCache.get(src);
      let out = src;
      try{
        const w = img.naturalWidth, ht = img.naturalHeight;
        const c = w && ht ? document.createElement('canvas') : null;
        const ctx = c && c.getContext && c.getContext('2d');
        if(ctx){
          c.width = w; c.height = ht;
          ctx.drawImage(img, 0, 0);
          const d = ctx.getImageData(0, 0, w, ht).data;
          let x0 = w, y0 = ht, x1 = -1, y1 = -1;
          for(let y = 0; y < ht; y++) for(let x = 0; x < w; x++) if(d[(y * w + x) * 4 + 3] > 16){ if(x < x0) x0 = x; if(x > x1) x1 = x; if(y < y0) y0 = y; if(y > y1) y1 = y; }
          const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
          if(x1 >= 0 && (cw < w || ch < ht)){
            const o = document.createElement('canvas'); o.width = cw; o.height = ch;
            o.getContext('2d').drawImage(c, x0, y0, cw, ch, 0, 0, cw, ch);
            out = o.toDataURL('image/png');
          }
        }
      }catch(_){ /* unreadable: show it as it is */ }
      trimCache.set(src, out);
      return out;
    }

    function restartTimer(){
      clearInterval(timer);
      timer = setInterval(() => { if(slideshowOn && !document.hidden && slides.length > 1 && !gridOpen) show(at + 1); }, SLIDE_MS);
    }

    // Folded header text: too wide to show? It slides back and forth so all of it can be read.
    function fitSummary(){
      summary.classList.remove('is-marquee');
      summary.style.removeProperty('--marq');
      const over = summaryText.scrollWidth - summary.clientWidth;
      if(over > 2){
        summary.style.setProperty('--marq', `-${over}px`);
        summary.style.setProperty('--marq-s', `${Math.max(6, Math.round(over / 28))}s`);
        summary.classList.add('is-marquee');
      }
    }
    if(typeof ResizeObserver !== 'undefined') new ResizeObserver(() => fitSummary()).observe(summary);

    // The playing track changed: same album and artist keeps the show going; otherwise restart with the new cover.
    function update(cur){
      const t = cur ? trackCache.get(cur.track_id) : null;
      const artist = t ? (t.album_artist || t.artist || '') : '';
      const next = cur ? `${(t && t.album) || cur.track_id}|${artist}` : '';
      curTrack = t || null;   // follows every track: the next caption on the same album names the new track
      genreList = (t && t.genres) || [];
      fitGenres();
      const trackText = t ? GM.trackTitle(t) : '';
      // Folded header: "01 - Billie Jean from Thriller (1983)", the album part green.
      summaryText.innerHTML = t ? `${GM.escapeHtml(trackText)}${t.album ? ` <span class="queue-art-summary-from">from</span> <span class="queue-art-summary-album">${GM.escapeHtml(GM.albumLabel(t))}</span>` : ''}` : '';
      capTrack.textContent = trackText;
      capAlbum.textContent = t && t.album ? GM.albumLabel(t) : '';
      capAlbum.hidden = !(t && t.album);
      capArtist.textContent = t ? GM.displayArtist(t) : '';
      artistName.textContent = t ? GM.displayArtist(t) : '';
      caption.hidden = !t;
      fitSummary();
      bgImg.style.setProperty('--q-art', cur ? `url("${coverUrl(cur.track_id, 300)}")` : 'none');
      root.classList.toggle('no-cur', !cur);
      if(next === key && (cur || !key)) return;
      key = next;
      banner.hidden = true; root.classList.remove('has-banner'); bannerImg.removeAttribute('src');
      logo.hidden = true; root.classList.remove('has-logo'); logoImg.removeAttribute('src');
      artistLogo = ''; artistInfo = null;
      const cover = cur ? coverUrl(cur.track_id, 1200) : '';
      const shownType = at >= 0 ? slideTypes[at] : 'cover';
      const previousType = !slideshowOn ? (lockedType() || shownType) : shownType;   // locked: this mode's own remembered kind
      lookupDone = false;
      const strip = trayMode && collapsed;                         // the folded strip never shows the cover
      // Locked on something other than the cover: keep it on screen until the new track's matching picture is known.
      const hold = !slideshowOn && at >= 0 && previousType !== 'cover' && !!cur;
      slides = (cur && !strip && !hold) ? [cover] : [];
      slideTypes = (cur && !strip && !hold) ? ['cover'] : [];
      at = -1;
      if(!hold) show(0);
      paintKicker();
      paintOverlay();
      paintDots();
      if(!cur) { banner.hidden = true; logo.hidden = true; return; }
      const mine = key;
      artistPictures(artist).then(found => {
        if(mine !== key) return;
        lookupDone = true;
        artistLogo = found.logo || '';
        banner.hidden = true; logo.hidden = true;
        if(found.banner){ bannerImg.src = found.banner; banner.hidden = false; root.classList.add('has-banner'); }
        else root.classList.remove('has-banner');
        if(found.logo){ logoImg.src = found.logo; logo.hidden = false; root.classList.add('has-logo'); }
        else root.classList.remove('has-logo');
        const withLogo = found.logo && !trayMode;                      // the drawer's open slideshow leaves the logo out
        const pics = (found.pictures || []).filter(p => p && p !== cover && p !== found.banner && p !== found.logo);
        // Drawer: the album cover, one artist picture, the cover again, the next picture... (never the banner or the logo).
        const expanded = trayMode ? (pics.length ? pics.flatMap(p => [cover, p]) : [cover]) : [cover, ...(withLogo ? [found.logo] : []), ...pics];
        const expandedTypes = trayMode ? (pics.length ? pics.flatMap(() => ['cover', 'artist']) : ['cover']) : ['cover', ...(withLogo ? ['logo'] : []), ...pics.map(() => 'artist')];
        const folded = [found.banner, found.logo].filter(Boolean);
        const foldedTypes = [found.banner ? 'banner' : null, found.logo ? 'logo' : null].filter(Boolean);
        const nextSlides = collapsed ? folded : expanded;
        const nextTypes = collapsed ? foldedTypes : expandedTypes;
        slides = nextSlides;
        slideTypes = nextTypes;
        if(!slideshowOn){
          let choices = slideTypes.map((type, i) => ({type, i})).filter(x => x.type === previousType);
          if(!choices.length && previousType === 'artist') choices = slideTypes.map((type, i) => ({type, i})).filter(x => x.type === 'artist');
          const chosen = choices.length ? choices[Math.floor(Math.random() * choices.length)].i : 0;
          show(chosen);
        } else show(0);
        paintOverlay();
        paintDots();
        restartTimer();
      });
      if(trayMode) artistFrameInfo(artist).then(info => { if(mine !== key) return; artistInfo = info; paintOverlay(); });
      restartTimer();
      return;
    }

    // ---- all the pictures at once ----
    // Phone: a grid of every picture inside the frame itself (tap one to show it, tap anywhere else to go back).
    // Desktop: a full-screen gallery grid (click one to enlarge, Esc / click to go back, Esc again to close).
    const grid = h('div', {class: 'queue-art-grid', hidden: true});
    mat.append(grid);
    let gridOpen = false;
    function closeGrid(){ gridOpen = false; grid.hidden = true; grid.innerHTML = ''; }
    function openGrid(){
      gridOpen = true;
      const n = slides.length, cols = Math.max(1, Math.ceil(Math.sqrt(n)));
      grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
      grid.innerHTML = '';
      slides.forEach((src, i) => {
        const b = h('button', {class: 'queue-art-grid-thumb' + (i === at ? ' is-current' : ''), type: 'button', 'aria-label': `Picture ${i + 1} of ${n}`}, h('img', {src, alt: '', draggable: 'false'}));
        b.addEventListener('click', e => { e.stopPropagation(); closeGrid(); show(i); if(!slideshowOn) rememberType(slideTypes[i]); });
        grid.append(b);
      });
      grid.hidden = false;
    }

    function openGallery(){
      const list = slides.slice();
      const bigImg = h('img', {class: 'queue-gallery-big', alt: '', draggable: 'false'});
      const single = h('div', {class: 'queue-gallery-single', hidden: true}, bigImg);
      const tiles = h('div', {class: 'queue-gallery-grid'});
      const closeBtn = h('button', {class: 'queue-gallery-close ui-icon-btn', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', text: '×'});
      const ov = h('div', {class: 'queue-gallery', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Pictures'}, tiles, single, closeBtn);
      let big = -1;
      const showBig = i => { big = (i + list.length) % list.length; bigImg.src = list[big]; single.hidden = false; tiles.hidden = true; };
      const showTiles = () => { big = -1; single.hidden = true; tiles.hidden = false; };
      list.forEach((src, i) => tiles.append(h('button', {class: 'queue-gallery-thumb', type: 'button', 'aria-label': `Picture ${i + 1} of ${list.length}`, onclick: () => showBig(i)}, h('img', {src, alt: '', draggable: 'false'}))));
      single.addEventListener('click', showTiles);
      const close = () => { document.removeEventListener('keydown', onKey, true); ov.remove(); frame.focus({preventScroll: true}); };
      const onKey = e => {
        if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); if(big >= 0) showTiles(); else close(); }
        else if(big >= 0 && e.key === 'ArrowRight'){ e.preventDefault(); e.stopPropagation(); showBig(big + 1); }
        else if(big >= 0 && e.key === 'ArrowLeft'){ e.preventDefault(); e.stopPropagation(); showBig(big - 1); }
      };
      closeBtn.addEventListener('click', close);
      document.addEventListener('keydown', onKey, true);
      document.body.append(ov);
      closeBtn.focus({preventScroll: true});
    }

    frame.addEventListener('click', () => {
      if(trayMode) return;                          // the drawer's frame is just a picture
      if(gridOpen){ closeGrid(); return; }
      if(!slides.length) return;
      if(window.matchMedia('(max-width: 700px)').matches) openGrid(); else openGallery();
    });
    frame.addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); frame.click(); } });

    const paint = () => {
      root.classList.toggle('is-collapsed', collapsed);
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.title = collapsed ? 'Show the artwork' : 'Hide the artwork';
      slideToggle.classList.toggle('is-active', !slideshowOn);   // lit = locked
      slideToggle.innerHTML = slideshowOn ? ICON_UNLOCK : ICON_LOCK;
      slideToggle.title = slideshowOn ? 'Lock: keep this kind of picture for every track' : 'Unlock: resume the slideshow';
      slideToggle.setAttribute('aria-label', slideToggle.title);
      slideToggle.setAttribute('aria-pressed', String(!slideshowOn));
      body.hidden = collapsed && !trayMode;         // drawer: folded, the same frame shrinks to a strip (CSS) instead of going away
    };
    summary.addEventListener('click', () => toggle.click());   // the folded caption folds and unfolds too
    toggle.addEventListener('click', () => { collapsed = !collapsed; if(vs) vs.set('queue', { artCollapsed: collapsed }); slideshowOn = loadShow(); paint(); if(curTrack){ key = ''; update(latestState && latestState.current); } });
    slideToggle.addEventListener('click', e => { e.stopPropagation(); slideshowOn = !slideshowOn; if(vs) vs.set('queue', { [showKey()]: slideshowOn }); if(!slideshowOn && at >= 0) rememberType(slideTypes[at]); paint(); if(slideshowOn) restartTimer(); else clearInterval(timer); });
    paint();
    return { el: root, genresEl: genres, update, destroy(){ clearInterval(timer); key = ''; } };
  }

  // ---- content ----------------------------------------------------------------------------------

  function sectionTitle(text, extra){
    return h('div', {class: 'queue-section-title'}, text, extra || null);
  }

  // UP NEXT's shuffle / repeat glyphs mirror the player's own buttons (state lives there) and press them.
  function paintModes(){
    if(!upHead) return;
    const sh = document.getElementById('pShuffle'), rp = document.getElementById('pRepeat');
    const sb = upHead.querySelector('.queue-shuffle-btn'), rb = upHead.querySelector('.queue-repeat-btn');
    if(sb && sh){
      const on = sh.classList.contains('is-active');
      sb.classList.toggle('is-active', on); sb.setAttribute('aria-pressed', String(on)); sb.title = sh.title || 'Shuffle';
    }
    if(rb && rp){
      const on = rp.classList.contains('is-active');
      rb.classList.toggle('is-active', on); rb.classList.toggle('is-repeat-one', rp.classList.contains('is-repeat-one'));
      rb.setAttribute('aria-pressed', String(on)); rb.title = rp.title || 'Repeat';
    }
  }

  function renderContent(state){
    const history = state.history || [];
    const upcoming = state.items || [];
    const cur = state.current;

    // Three stacked blocks: the stats, the art frame under it, then the list (below). On a phone the first two stay
    // pinned to the top of the screen; the page scrolls under them. The art frame is built once per visit.
    const nextStats = renderStats(computeStats(cur ? [cur, ...upcoming] : upcoming));
    if(statsRoot && statsRoot.isConnected) statsRoot.replaceWith(nextStats); else statsHost.prepend(nextStats);
    statsRoot = nextStats;
    trackStatsHeight();
    artFrame.update(cur);
    if(genresSlot) genresSlot.classList.toggle('is-empty', artFrame.genresEl.hidden);   // no genres: no panel
    if(deskMode) markLastPanel();
    if(subtitleEl) subtitleEl.textContent = `${upcoming.length} up next`;

    // The list holds only what is up next (the playing track is in the frame above). Its scroll position survives the update.
    const keepScroll = scrollEl.scrollTop;
    const head = [];
    // Clear lives on the list it clears: the upcoming tracks (and the played history, which is not shown); the
    // playing track and Auto DJ tracks stay.
    const hasExplicit = upcoming.some(i => !i.is_automatic);
    const clearBtn = ui.iconButton({icon: ICON_TRASH, size: 'sm', class: 'queue-clear-btn',
      title: 'Clear the queue and the played history (Auto DJ tracks stay)',
      onClick: () => GM.queue.clear({history: true}).catch(err => console.warn('Could not clear queue:', err))});
    clearBtn.setAttribute('aria-label', 'Clear queue');
    clearBtn.disabled = !hasExplicit && !history.length;
    // Sort what is queued by how many people listen to each track on ListenBrainz (Settings turns the feature on).
    const popBtn = ui.iconButton({icon: ICON_POPULARITY, size: 'sm', class: 'queue-pop-btn',
      title: 'Sort up next by popularity (ListenBrainz listeners, most first)',
      onClick: () => GM.queue.sortByPopularity('desc').catch(err => ui.toast(err.message || 'Could not sort by popularity.', {kind: 'error'}))});
    popBtn.setAttribute('aria-label', 'Sort up next by popularity');
    popBtn.disabled = !hasExplicit;
    // Auto DJ is a queue setting, not a player control: it keeps the queue filled, so it sits with the list.
    const djBtn = ui.iconButton({icon: ICON_DJ, size: 'sm', class: 'queue-dj-btn' + (state.autoplay ? ' is-active' : ''),
      title: state.autoplay
        ? `Auto DJ is on (${djLabel}): more tracks are added as you listen. Click to turn off.`
        : `Turn on Auto DJ (${djLabel}): keeps the queue filled when it runs out.`,
      onClick: () => GM.queue.setAutoplay(!GM.queue.getState().autoplay).catch(err => {
        console.warn('Could not toggle Auto DJ:', err);
        ui.toast("Couldn't change Auto DJ.", { kind: 'error' });
      })});
    djBtn.setAttribute('aria-label', 'Auto DJ');
    djBtn.setAttribute('aria-pressed', String(!!state.autoplay));
    const tuneBtn = ui.iconButton({icon: ICON_TUNE, size: 'sm', class: 'queue-tune-btn', title: 'Auto DJ settings',
      onClick: () => GM.djPanel(s => { const p = s.providers.find(x => x.name === s.active); if(p) djLabel = p.label; })});
    tuneBtn.setAttribute('aria-label', 'Auto DJ settings');
    const actions = h('span', {class: 'queue-head-actions'}, popBtn, djBtn, tuneBtn, clearBtn);
    if(trayMode){
      // UP NEXT is a collapsible panel like the other two. Its controls cluster (shuffle, repeat, Auto DJ, clear) is always
      // there; folded, the panel is its header plus the card of the actual next track (no grip).
      const vs = GM.viewState;
      let collapsed = !deskMode && !!(vs && vs.get('queue').upCollapsed);   // the desktop column never folds
      const toggle = h('button', {class: 'queue-up-toggle', type: 'button'},
        h('span', {class: 'queue-up-chevron', 'aria-hidden': 'true', html: ICON_CHEVRON}),
        h('span', {class: 'queue-up-title', text: 'Up next'}));
      const shuffleBtn = GM.controls.shuffleButton({class: 'queue-shuffle-btn', onClick: () => document.getElementById('pShuffle').click()});
      const repeatBtn = ui.iconButton({icon: ui.icon('repeat'), size: 'sm', class: 'queue-repeat-btn', title: 'Repeat',
        onClick: () => document.getElementById('pRepeat').click()});
      repeatBtn.setAttribute('aria-label', 'Repeat');
      const paint = () => {
        upSlot.classList.toggle('is-collapsed', collapsed);
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.title = collapsed ? 'Show up next' : 'Hide up next';
      };
      toggle.addEventListener('click', () => {
        if(deskMode) return;
        collapsed = !collapsed;
        if(vs) vs.set('queue', { upCollapsed: collapsed });
        paint();
        applyTrayState();
      });
      paint();
      actions.prepend(shuffleBtn, repeatBtn);
      upHead.replaceChildren(panelGrip(), panelPin('up'), toggle, actions);
      paintModes();
      upPeek.replaceChildren();
      if(upcoming.length) upPeek.append(renderRow(upcoming[0], 'upcoming', 1, {reorder: false}));
    } else {
      head.push(sectionTitle('Up next', actions));
    }
    syncRows(scrollEl, head, upcoming, {reorder: true},
      h('div', {class: 'empty-state', text: state.autoplay ? 'Auto DJ will add tracks as you listen.' : 'Nothing queued'}));
    scrollEl.scrollTop = keepScroll;
  }

  // The art frame pins under the stats block: it needs that block's height (it changes when folded or expanded).
  function trackStatsHeight(){
    if(nowRO) nowRO.disconnect();
    if(!pageEl || !statsRoot) return;
    const el = statsRoot;
    const set = () => { if(pageEl) pageEl.style.setProperty('--q-stats-h', (el.classList.contains('has-all') ? 0 : el.offsetHeight) + 'px'); };
    set();
    if(typeof ResizeObserver === 'undefined') return;
    nowRO = new ResizeObserver(set);
    nowRO.observe(el);
  }

  // Inline "Up next" on the mobile Now Playing sheet (hidden by CSS; kept so it can be re-enabled).
  function renderInline(state){
    if(!inlineList) return;
    const upcoming = state.items || [];
    inlineClearBtn.disabled = upcoming.length === 0;
    syncRows(inlineList, [], upcoming, {reorder: false}, h('div', {class: 'empty-state', text: 'Nothing queued'}));
  }

  async function hydrate(state){
    const all = [...(state.current ? [state.current] : []), ...(state.items || [])];   // the played history is not shown
    const missing = [...new Set(all.map(i => i.track_id).filter(id => !trackCache.has(id)))];
    for(let i = 0; i < missing.length; i += HYDRATE_CHUNK){
      const params = new URLSearchParams();
      missing.slice(i, i + HYDRATE_CHUNK).forEach(id => params.append('id', id));
      const tracks = await GM.api.get('/api/tracks/by-ids?' + params.toString());
      tracks.forEach(t => trackCache.set(t.id, t));
    }
  }

  async function render(state){
    latestState = state;
    if(!mounted && !inlineList) return;
    const myToken = ++renderToken;
    try{ await hydrate(state); }
    catch(err){ console.warn('Could not hydrate queue track metadata:', err); }
    if(myToken !== renderToken) return;
    if(mounted && scrollEl) renderContent(state);
    renderInline(state);
  }

  // One-time wiring: the Auto DJ label, and the audio events the transport and progress bar follow (play state and
  // position come from the audio element, not the queue).
  function wire(){
    if(wired) return;
    wired = true;
    GM.queue.djInfo().then(info => {
      const active = (info.providers || []).find(p => p.name === info.active);
      if(active) djLabel = active.label;
    }).catch(() => {});
  }

  // The Queue tab's view calls these. `host` is the page body, `subtitle` the page subtitle element.
  function mount(host, subtitle, opts){
    if(!(opts && opts.noReset)) unmount();
    wire();
    trayMode = true;                       // the drawer is the only layout: phone stack and desktop column alike
    deskMode = !!(opts && opts.desk);
    pageEl = host;
    artFrame = buildArtFrame();
    scrollEl = h('div', {class: 'queue-scroll'});
    {
      trayStack = host;
      host.classList.add('queue-tray-stack');
      statsHost = h('div', {class: 'q-panel', 'data-panel': 'stats'});
      upHead = h('div', {class: 'q-panel-head queue-up-head'});
      upPeek = h('div', {class: 'queue-up-peek'});
      upSlot = h('section', {class: 'q-panel q-panel--up', 'data-panel': 'up'}, upHead, upPeek, scrollEl);
      // The player is a panel like the others: the dock bar itself moves in (and back to the page body on unmount).
      // Desktop keeps the standard player bar instead, so there is no player panel there.
      if(!deskMode){
        playerSlot = h('div', {class: 'q-panel q-panel--player', 'data-panel': 'player'});
        const bar = playerBarEl();
        playerGrip = panelGrip();
        playerGrip.classList.add('p-dock-grip');
        playerSlot.append(bar);
        bar.append(playerGrip);
      }
      // The genre line: a panel without a header (grip and pin at its sides), pinnable and orderable like the others.
      genresSlot = h('div', {class: 'q-panel q-panel--genres is-empty', 'data-panel': 'genres'}, panelGrip(), panelPin('genres'), artFrame.genresEl);
      const slots = { stats: statsHost, now: h('div', {class: 'q-panel', 'data-panel': 'now'}, artFrame.el), genres: genresSlot, up: upSlot, player: playerSlot };
      if(deskMode){                       // left column: stats, art, genres in the saved order; Up next fills the right column
        savedTrayOrder().filter(k => k !== 'up' && k !== 'player').forEach(k => host.append(slots[k]));
        opts.rightHost.append(upSlot);
      } else {
        savedTrayOrder().forEach(k => host.append(slots[k]));
      }
      modesRO = new MutationObserver(paintModes);
      ['pShuffle', 'pRepeat'].forEach(id => { const el = document.getElementById(id); if(el) modesRO.observe(el, {attributes: true}); });
    }
    subtitleEl = subtitle || null;
    mounted = true;
    revealCurrent = true;
    if(latestState) renderContent(latestState);   // paint now; the next queue event keeps it live
  }

  // The dock bar, wherever it sits now. Looked up by id while it is in the page, else the element captured at start: a bar
  // inside a detached drawer is not found by id, and losing it here once made the player vanish for good.
  const barRef = document.getElementById('playerBar');
  const playerBarEl = () => document.getElementById('playerBar') || barRef;

  function unmount(){
    mounted = false;
    if(artFrame) artFrame.destroy();
    artFrame = null;
    if(nowRO) nowRO.disconnect();
    nowRO = pageEl = sideEl = scrollEl = subtitleEl = null;
    if(modesRO) modesRO.disconnect();
    modesRO = null;
    if(playerSlot){                                   // the player bar goes back to the page body
      const bar = playerBarEl();
      if(playerGrip) playerGrip.remove();
      if(bar) document.body.append(bar);
    }
    trayMode = false;
    if(deskEl){ deskEl.forEach(el => el.remove()); deskEl = null; }   // the desktop columns' wrappers
    deskMode = false;
    trayStack = statsHost = upSlot = upHead = upPeek = playerSlot = playerGrip = genresSlot = null;
    statsRoot = null;
    renderToken++;     // drop a render still waiting on track metadata
  }
  // The last panel on screen has no divider under it (the phone's applyTrayState does this for the drawer).
  function markLastPanel(){
    if(!trayStack) return;
    const shown = Array.from(trayStack.querySelectorAll(':scope > .q-panel')).filter(p => !p.hidden && !p.classList.contains('is-empty'));
    shown.forEach((p, i) => p.classList.toggle('is-last', i === shown.length - 1));
  }

  // Desktop Queue page: the phone drawer's panels in Mode 3 in two columns: stats, art and genres in `left`, Up next in `right`.
  // The standard player bar stays where it is (floating, as on every other tab).
  function mountDesk(left, right){
    unmount();
    const stack = h('div');
    const upStack = h('div', {class: 'queue-tray-stack'});
    const wrap = (cls, label, inner) => h('div', {class: 'queue-tray queue-tray--desk ' + cls + ' is-open is-shown', role: 'region', 'aria-label': label, 'data-mode': '3'}, inner);
    const leftEl = wrap('queue-tray--desk-left', 'Now playing', stack);
    const rightEl = wrap('queue-tray--desk-right', 'Up next', upStack);
    left.append(leftEl);
    right.append(rightEl);
    deskEl = [leftEl, rightEl];
    mount(stack, null, {tray: true, desk: true, noReset: true, rightHost: upStack});
    upSlot.classList.add('is-last');
    markLastPanel();
  }
  GM.queuePage = { mount, mountDesk, unmount };

  // ---- the phone player stack and its drawer ----------------------------------------------------
  // One column of panels above the app's tabs (--z-player: the detail screens open under it, so playback stays usable):
  // QUEUE STATS, SLIDESHOW, UP NEXT and the player, in any order. Built once on a phone and kept. The drawer is the
  // stack with every panel shown; closed, it shows the player and the pinned panels. No scrim: the tab underneath stays
  // usable. Toggled by the tab on the stack's top edge and the Q key (init.js); opening a tab or a detail screen closes it.
  const isPhone = () => window.matchMedia('(max-width: 700px)').matches;
  // Modes: 1=Minimized (default), 2=Normal Tray, 3=Tray Editing (gear toggle)
  const MODE_MIN = 1, MODE_TRAY = 2, MODE_EDIT = 3;
  let trayOn = false, editOn = false;   // the Mode 2 and Mode 3 switches; both off = Mode 1
  const currentMode = () => editOn ? MODE_EDIT : trayOn ? MODE_TRAY : MODE_MIN;
  const drawerShown = () => trayOn || editOn;
  let trayEl = null, trayTab = null, trayTimer = 0, trayRO = null, idleTimer = 0;

  // Idle (drawer closed, nobody touching the player for a while): the drawer tab fades away and the player folds to its card
  // and progress line (the button row collapses out of sight, the cover bleed stays centred in the smaller frame). A click or
  // touch on the stack brings it all back. Keybinds do not count as interaction. Pinned panels do not hinder any of this.
  const idleMs = () => GM.queueTrayIdleMs || 6000;
  // Settings > Appearance: auto minimize on (default) folds the idle player; off keeps its button row always visible. Device-local.
  const AUTOMIN_KEY = 'gm.playerAutoMinimize';
  const autoMinimize = () => { try { return localStorage.getItem(AUTOMIN_KEY) !== '0'; } catch(_) { return true; } };
  function setAutoMinimize(on){
    try { localStorage.setItem(AUTOMIN_KEY, on ? '1' : '0'); } catch(_) {}
    if(floatEl){
      clearTimeout(floatIdle); floatIdle = 0;
      if(on) floatIdle = setTimeout(floatGoIdle, idleMs()); else floatEl.classList.remove('is-idle');
    }
    if(!trayEl) return;
    clearTimeout(idleTimer); idleTimer = 0;
    if(on) idleTimer = setTimeout(goIdle, idleMs()); else trayEl.classList.remove('is-idle');
    reserveStackSpace();
  }
  function goIdle(){
    idleTimer = 0;
    if(!trayEl || !autoMinimize()) return;
    trayEl.classList.add('is-idle');
    reserveStackSpace();
  }
  let unfoldedAt = 0;
  function wake(){
    if(!trayEl) return;
    if(trayEl.classList.contains('is-idle')) unfoldedAt = Date.now();
    trayEl.classList.remove('is-idle');
    clearTimeout(idleTimer); idleTimer = 0;
    if(autoMinimize()) idleTimer = setTimeout(goIdle, idleMs());
    reserveStackSpace();
  }
  // The unfolding moves the card under the finger: the click that ends the very tap that unfolded the player would land on
  // whatever slid into place (the artist / album link). Real clicks on the player right after an unfold are dropped.
  function dropGhostClick(e){
    if(!e.isTrusted || Date.now() - unfoldedAt > 450) return;
    if(e.target && e.target.closest && e.target.closest('.q-panel--player')){ e.preventDefault(); e.stopPropagation(); }
  }
  // Keybinds drive the player by calling .click() on its buttons: those clicks are not the user touching the player. A real
  // pointer / touch event is trusted; a programmatic click is not, and anything right after a key press is a key's doing.
  let lastKeyAt = 0;
  document.addEventListener('keydown', () => { lastKeyAt = Date.now(); }, true);
  // Taps that do their own job without unfolding the player: the artist / album links, the rating, the heart, the grips.
  const NO_EXPAND = '.p-dock-link, .p-mini-actions, .q-panel-grip, .queue-tray-tab';
  function onTrayTouch(e){
    if(!trayEl) return;
    if(e.type === 'click' && !e.isTrusted) return;            // a keybind's .click()
    if(Date.now() - lastKeyAt < 400) return;                   // keys never count
    const t = e.target && e.target.closest ? e.target : null;
    // Only a touch on the player itself unfolds it; the tab, the gear, the links and the other panels work without that.
    if(!t || t.closest(NO_EXPAND) || !t.closest('.q-panel--player')){
      if(!trayEl.classList.contains('is-idle') && autoMinimize()){ clearTimeout(idleTimer); idleTimer = setTimeout(goIdle, idleMs()); }   // an unfolded player gets a fresh countdown
      return;
    }
    wake();
  }
  const isTrayOpen = () => drawerShown();
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Shows or hides each panel for the current state (drawer open / closed, pins) and keeps the tab and classes in step.
  function applyTrayState(){
    if(!trayEl || !trayStack) return;
    const mode = currentMode();
    const pinned = getPinned();
    const vs = GM.viewState;
    const upFolded = !!(vs && vs.get('queue').upCollapsed);
    const showPins = mode === MODE_TRAY;                       // Mode 1 shows the player only; Mode 3 shows everything
    trayEl.classList.toggle('is-open', mode === MODE_EDIT);    // headers, grips, pins and chevrons
    trayEl.classList.toggle('is-shown', drawerShown());
    trayEl.classList.toggle('has-pinned', showPins && pinned.length > 0);
    trayEl.dataset.mode = String(mode);
    document.body.classList.toggle('queue-tray-open', drawerShown());
    trayStack.querySelectorAll(':scope > .q-panel').forEach(p => {
      const k = p.dataset.panel;
      p.classList.toggle('is-pinned', pinned.includes(k));
      p.hidden = !(mode === MODE_EDIT || k === 'player' || (showPins && pinned.includes(k)));
    });
    const shown = Array.from(trayStack.querySelectorAll(':scope > .q-panel')).filter(p => !p.hidden && !p.classList.contains('is-empty'));
    shown.forEach((p, i) => p.classList.toggle('is-last', i === shown.length - 1));   // no divider under the last panel on screen
    trayEl.querySelectorAll('.q-panel-pin').forEach(paintPin);
    // Up next open (not folded) takes all the height there is: in Mode 3, and pinned in Mode 2.
    trayEl.classList.toggle('has-up-open', !upFolded && (mode === MODE_EDIT || (showPins && pinned.includes('up'))));
    const label = drawerShown() ? 'Hide the player drawer' : 'Show the player drawer';
    trayTab.title = label; trayTab.setAttribute('aria-label', label); trayTab.setAttribute('aria-expanded', String(drawerShown()));
    if(!idleTimer && !trayEl.classList.contains('is-idle') && autoMinimize()) idleTimer = setTimeout(goIdle, idleMs());   // the fold state is the player's own: a mode change leaves it alone
    if(mode !== MODE_EDIT) reserveStackSpace();
    announceMode();
  }
  const announceMode = () => document.dispatchEvent(new CustomEvent('gm:tray-mode', { detail: { mode: currentMode() } }));   // the gear glyph follows

  // Pages keep clear of the stack as it stands with the drawer closed (the player and whatever is pinned): the page's bottom
  // padding and the detail screens' spacer read --player-stack-h. The open drawer overlays the page instead of pushing it.
  function reserveStackSpace(){
    if(!trayEl || editOn) return;
    // A maximised pinned Up next fills the screen on purpose; pages only keep clear of the other panels (it overlays them).
    let h = trayEl.offsetHeight;
    if(trayEl.classList.contains('has-up-open')) h = Array.from(trayStack.querySelectorAll(':scope > .q-panel')).filter(p => !p.hidden && p.dataset.panel !== 'up').reduce((n, p) => n + p.offsetHeight, 0);
    document.documentElement.style.setProperty('--player-stack-h', h + 'px');
  }

  // ---- Desktop: the same player panel, floating at the bottom centre of the screen ----
  // The bar is always its dock layout here (the phone's mini player) inside a .queue-tray--float wrapper, with the phone's idle
  // behaviour: after a few seconds without a click the button row folds away, a click on the player brings it back.
  let floatEl = null, floatRO = null, floatIdle = 0, floatUnfoldedAt = 0;
  function floatGoIdle(){
    floatIdle = 0;
    if(floatEl && autoMinimize()) floatEl.classList.add('is-idle');
  }
  function floatArm(){
    clearTimeout(floatIdle); floatIdle = 0;
    if(autoMinimize()) floatIdle = setTimeout(floatGoIdle, idleMs());
  }
  function floatWake(){
    if(!floatEl) return;
    if(floatEl.classList.contains('is-idle')) floatUnfoldedAt = Date.now();
    floatEl.classList.remove('is-idle');
    floatArm();
  }
  function onFloatClickCapture(e){      // the click that ends the press that unfolded the player must not hit what slid under it
    if(!e.isTrusted || Date.now() - floatUnfoldedAt > 450) return;
    if(e.target && e.target.closest && e.target.closest('.q-panel--player')){ e.preventDefault(); e.stopPropagation(); }
  }
  function onFloatTouch(e){
    if(!floatEl) return;
    if(e.type === 'click' && !e.isTrusted) return;            // a keybind's .click()
    if(Date.now() - lastKeyAt < 400) return;                   // keys never count
    const t = e.target && e.target.closest ? e.target : null;
    if(!t || t.closest(NO_EXPAND)){
      if(!floatEl.classList.contains('is-idle')) floatArm();   // an unfolded player gets a fresh countdown
      return;
    }
    floatWake();
  }
  function reserveFloatSpace(){
    if(!floatEl) return;
    document.documentElement.style.setProperty('--player-stack-h', floatEl.offsetHeight + 'px');
  }
  function buildFloat(){
    if(floatEl || isPhone()) return;
    const bar = playerBarEl();
    const slot = h('div', {class: 'q-panel q-panel--player', 'data-panel': 'player'}, bar);
    floatEl = h('div', {class: 'queue-tray queue-tray--float', role: 'region', 'aria-label': 'Player'}, h('div', {class: 'queue-tray-stack'}, slot));
    document.body.append(floatEl);
    document.body.classList.add('player-dock');
    if(GM.player && GM.player.setCompact) GM.player.setCompact(true);
    if(GM.player && GM.player.dockChanged) GM.player.dockChanged();
    floatEl.addEventListener('click', onFloatClickCapture, true);
    ['pointerdown', 'touchstart', 'click'].forEach(ev => floatEl.addEventListener(ev, onFloatTouch, {capture: true, passive: true}));
    if(autoMinimize()) floatEl.classList.add('is-idle');       // starts folded, like the phone
    if(typeof ResizeObserver !== 'undefined'){
      floatRO = new ResizeObserver(reserveFloatSpace);
      floatRO.observe(floatEl);
    }
    reserveFloatSpace();
  }
  function teardownFloat(){
    clearTimeout(floatIdle); floatIdle = 0;
    if(floatRO){ floatRO.disconnect(); floatRO = null; }
    if(!floatEl) return;
    const bar = playerBarEl();
    if(bar && bar.parentElement !== document.body) document.body.append(bar);   // the bar goes back to the page body first
    floatEl.remove(); floatEl = null;
    document.body.classList.remove('player-dock');
    if(GM.player && GM.player.dockChanged) GM.player.dockChanged();
    document.documentElement.style.removeProperty('--player-stack-h');
  }

  // The player's X hides the bar for good; the drawer's tab, the Q key and the gear are the way back.
  function restorePlayerBar(){
    if(GM.player && GM.player.barVisible && !GM.player.barVisible()) GM.player.showBar();
  }

  function buildStack(){
    if(trayEl || !isPhone()) return;
    const stack = h('div');
    // The tab sits on the stack's top edge: pointing up it opens the drawer, pointing down it folds it away.
    trayTab = h('button', {class: 'queue-tray-tab', type: 'button', html: ICON_CHEVRON});
    trayTab.addEventListener('click', () => { restorePlayerBar(); if(drawerShown()) closeTray(); else openTray(); });
    trayEl = h('div', {class: 'queue-tray', role: 'region', 'aria-label': 'Player and queue'}, trayTab, stack);
    document.body.append(trayEl);
    // Touch and mouse (never keys) wake an idle stack; scrolling a pinned list keeps it awake too.
    trayEl.addEventListener('click', dropGhostClick, true);
    ['pointerdown', 'touchstart', 'touchmove', 'wheel', 'click'].forEach(ev => trayEl.addEventListener(ev, onTrayTouch, {capture: true, passive: true}));
    mount(stack, null, {tray: true});
    if(autoMinimize()) trayEl.classList.add('is-idle');   // Mode 1 at start: the minimized player
    if(typeof ResizeObserver !== 'undefined'){
      trayRO = new ResizeObserver(reserveStackSpace);
      trayRO.observe(trayEl);
    }
    applyTrayState();
  }

  function teardownStack(){
    clearTimeout(trayTimer); trayTimer = 0;
    clearTimeout(idleTimer); idleTimer = 0;
    trayOn = editOn = false;
    if(trayRO){ trayRO.disconnect(); trayRO = null; }
    unmount();                                        // the player bar goes back to the page body (before the drawer leaves the page)
    if(trayEl){ trayEl.remove(); trayEl = null; trayTab = null; }
    document.body.classList.remove('queue-tray-open');
    document.documentElement.style.removeProperty('--player-stack-h');
  }

  // Mode 2 (tab, Q key) or Mode 3 (gear): the drawer sits over any open details screen, which stays behind it.
  function openDrawer(edit){
    if(!isPhone()) return;
    restorePlayerBar();
    buildStack();
    if(!trayEl) return;
    const was = drawerShown();
    clearTimeout(trayTimer); trayTimer = 0;
    trayEl.classList.remove('is-closing', 'to-min');
    if(edit) editOn = true; else trayOn = true;
    applyTrayState();
    if(!was && !reducedMotion()){
      trayEl.classList.add('is-opening');
      trayTimer = setTimeout(() => { trayTimer = 0; if(trayEl) trayEl.classList.remove('is-opening'); }, 320);
    }
  }
  const openTray = () => { if(!(trayOn && !editOn)) openDrawer(false); };

  // All the way to Mode 1 (tab, Q key, a tab or route change, an artist / album link).
  function closeTray(){
    if(!drawerShown()) return;
    trayOn = editOn = false;
    announceMode();
    clearTimeout(trayTimer); trayTimer = 0;
    // Straight to the minimized player with the tab hidden (no waiting for the idle countdown).
    clearTimeout(idleTimer); idleTimer = 0;
    if(autoMinimize()) trayEl.classList.add('is-idle');
    if(reducedMotion()){ trayEl.classList.remove('is-opening'); applyTrayState(); return; }
    // The panels sink away, then leave the layout.
    trayEl.classList.remove('is-opening');
    trayEl.classList.add('is-closing', 'to-min');
    trayTab.setAttribute('aria-expanded', 'false');
    trayTimer = setTimeout(() => {
      trayTimer = 0;
      if(!trayEl) return;
      trayEl.classList.remove('is-closing', 'to-min');
      applyTrayState();
    }, 220);
  }

  // Gear off: back to Mode 2 when it was on underneath, else Mode 1.
  function toggleEdit(){
    if(!editOn){ openDrawer(true); return; }
    if(!trayOn){ closeTray(); return; }
    editOn = false;
    applyTrayState();
  }

  GM.queueTray = { autoMinimize, setAutoMinimize, open: openTray, close: closeTray, toggle: () => { restorePlayerBar(); if(drawerShown()) closeTray(); else openTray(); }, toggleEdit, mode: currentMode, isOpen: isTrayOpen };
  window.matchMedia('(max-width: 700px)').addEventListener('change', e => {
    if(e.matches){ teardownFloat(); buildStack(); } else { teardownStack(); buildFloat(); }
  });

  // The player bar's queue button goes to the Queue tab; again, back to the tab you came from. Phone: the drawer.
  toggleBtn.addEventListener('click', ()=>{
    if(isPhone()){ GM.queueTray.toggle(); return; }
    if(typeof window.collapseNowPlaying === 'function') window.collapseNowPlaying();
    if(GM.router.getCurrentView() === 'queue'){
      if(!GM.router.navigateLastView()) GM.router.navigateTo('albums');
    } else {
      GM.router.navigateTo('queue');
    }
  });

  if(inlineClearBtn){
    inlineClearBtn.addEventListener('click', ()=>{
      GM.queue.clear({history: true}).catch(err => console.warn('Could not clear queue:', err));
    });
  }

  if(isPhone()) buildStack(); else buildFloat();   // the player lives in the stack (phone) or the floating panel (desktop) from the start
  GM.queue.subscribe(render);   // live from the start: the Queue tab paints at once from the latest state when opened
})();
