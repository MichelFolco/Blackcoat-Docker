// Shared UI building blocks. Classic script (see core.js for why); attaches to window.GM.ui.
// Visual rules live in css/components.css — these helpers only assemble the markup for them,
// so a section built from GM.ui.* automatically looks like every other section.
(function(){
  const GM = window.GM, h = GM.h, esc = GM.escapeHtml;
  const ui = GM.ui = {};

  // ---- Scroll lock (keyed) ----------------
  // Keyed so each owner's on()/off() is idempotent: opening a drawer twice, or closing one that
  // isn't open, can never leave the page stuck locked or unlock someone else's overlay.
  const locks = new Set();
  const applyLock = () => {
    document.documentElement.classList.toggle('is-scroll-locked', locks.size > 0);
    document.body.classList.toggle('is-scroll-locked', locks.size > 0);
  };
  ui.scrollLock = {
    on(key){ locks.add(key); applyLock(); },
    off(key){ locks.delete(key); applyLock(); },
  };

  // ---- Buttons ------------------------------------------------------------------------------
  // opts: {label, icon, title, tone:'primary'|'soft'|'tint'|'danger'|'danger-solid'|'positive'|'muted'|'ghost',
  //        size:'sm', mono, caps, hoverDanger, onClick, disabled, id}
  function classes(base, o){
    const c = [base];
    if(o.tone) c.push(`${base}--${o.tone}`);
    if(o.size) c.push(`${base}--${o.size}`);
    if(o.hoverDanger) c.push(`${base}--hover-danger`);
    if(o.mono) c.push(`${base}--mono`);
    if(o.caps) c.push(`${base}--caps`);
    if(o.class) c.push(o.class);
    return c.join(' ');
  }
  ui.button = (o = {}) => h('button', {
    class: classes('ui-btn', o), id: o.id, title: o.title, type: 'button', disabled: !!o.disabled, onclick: o.onClick,
  }, o.icon ? h('span', {html: o.icon}) : null, o.label);
  ui.iconButton = (o = {}) => h('button', {
    class: classes('ui-icon-btn', o), id: o.id, title: o.title, 'aria-label': o.title || o.label, type: 'button',
    disabled: !!o.disabled, onclick: o.onClick, html: o.icon,
  });

  // ---- Small fragments returned as HTML strings ---------------------------------------------
  // kind: '' (default teal) | 'pending-add' | 'pending-remove' | 'empty'
  ui.chip = (text, kind = '', attrs = '') => `<span class="chip${kind ? ' ' + kind : ''}" ${attrs}>${esc(text)}</span>`;
  // linked: each genre pill opens the Albums tab filtered to that genre (GM.entityLink.genre, shared/detail.js).
  ui.chips = (genres, extraClass = '', linked = false) =>
    `<div class="genre-chips ${extraClass}">${(genres && genres.length) ? genres.map(g => linked ? GM.entityLink.genre(g) : ui.chip(g)).join('') : ui.chip('no genre', 'empty')}</div>`;
  ui.emptyState = (glyph, text) => `<div class="empty-state">${glyph ? `<div class="glyph">${glyph}</div>` : ''}${text}</div>`;

  // ---- Page scaffold ------------------------------------------------------------------------
  // Builds .page > (.page-head)? (.page-toolbar)? .page-body inside `root` and returns the pieces.
  //   const p = GM.ui.page(root, {title:'Albums', subtitle:'…', actions:[GM.ui.button(...)], toolbar:true});
  //   p.body.innerHTML = …
  ui.page = (root, o = {}) => {
    root.innerHTML = '';
    const page = h('div', {class: 'page'});
    let head = null, actions = null, toolbar = null;
    if(o.title){
      actions = h('div', {class: 'page-actions'}, ...(o.actions || []));
      head = h('div', {class: 'page-head'},
        h('div', {}, h('h1', {class: 'page-title', text: o.title}), o.subtitle ? h('div', {class: 'page-subtitle', text: o.subtitle}) : null),
        actions);
      page.append(head);
    }
    if(o.toolbar){ toolbar = h('div', {class: 'page-toolbar'}); page.append(toolbar); }
    const body = h('div', {class: 'page-body' + (o.flush ? ' page-body--flush' : '')});
    page.append(body);
    root.append(page);
    return {page, head, actions, toolbar, body};
  };

  // ---- Filter toolbar + selection bar ------------------------------------------------------------
  // The "find" area every list section shares, so switching tabs never changes where things are:
  //   [search box] [extra buttons…] [View button]     <- one row
  //   [active-filter pill ribbon + Clear]             <- under the row, only while filters exist
  //   [selection line]                                <- only while something is selected
  // The DOM and class names are identical to the Genres tab's static markup in index.html, so the glass card,
  // sticky phone behaviour and every rule in genres.css / components.css apply to it unchanged. Behaviour stays
  // with the caller: use createFilterField({toolbar}) (views/_shared.js) for the search + pills, and
  // toolbar.setView() / a ui.popover on toolbar.viewBtn for the View menu.
  const PILL_LABEL = {artist: 'Artist', album: 'Album', genre: 'Genre', country: 'Country', area: 'Area'};
  const ICON_VIEW = '<svg class="toolbar-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="14" cy="6" r="2"/><path d="M4 6h8M16 6h4"/><circle cx="8" cy="12" r="2"/><path d="M4 12h2M10 12h10"/><circle cx="17" cy="18" r="2"/><path d="M4 18h11M19 18h1"/></svg>';
  ui.icons = Object.assign(ui.icons || {}, {
    view: ICON_VIEW,
    selectPage: '<svg class="toolbar-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12.5l2.7 2.7L16 9.8"/></svg>',
    queueAll: '<svg class="toolbar-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h11M4 12h11M4 18h6"/><path d="M18 14v6M15 17h6"/></svg>',
    play: '<svg class="toolbar-btn-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>',
    prev: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M6 5h2v14H6z"/><path d="M19 5.5v13L9.5 12z"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M16 5h2v14h-2z"/><path d="M5 5.5v13L14.5 12z"/></svg>',
    // One shuffle glyph for the player bar and the queue panel (they must never drift apart).
    shuffle: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>',
    // Add to queue: used by GM.controls.playActions on every page.
    queueAdd: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h11M4 12h11M4 18h6M18 14v7M14.5 17.5h7"/></svg>',
    // Artist glyph: the Artists tab (index.html carries a static copy), the artist-details buttons and the player.
    person: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
    grip: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
    // Visibility and smart-playlist glyphs (Playlists tab): lock = private, open lock = public, bolt = rules keep it up to date.
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    unlock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/></svg>',
identify: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    smart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/></svg>',
  });

  // ---- Glyph set (v0.75): the app's one icon vocabulary. Text characters (↻ ☰ ⚙ ⋯ ★ ♪ ⚠ ...) are not used as icons.
  // ui.icon(name, size) returns the markup (16px by default); ui.glyph(name) sizes it to the surrounding font (empty states).
  // index.html carries static copies of the header and navigation ones; keep both in step.
  const svgS = body => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const svgF = body => `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">${body}</svg>`;
  ui.icons = Object.assign(ui.icons || {}, {
    // Navigation: the main tabs and their sections (index.html carries static copies of the three main ones).
    library: svgS(`<path d="M4 4v16M9 4v16M14 5l5 15"/>`),
    compass: svgS(`<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>`),
    sparkle: svgS(`<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>`),
    radar: svgS(`<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12l6.5-6.5"/>`),
    playlist: svgS(`<path d="M3 6h11M3 12h7M3 18h5"/><circle cx="16" cy="18" r="2.5"/><path d="M18.5 18V6l3 1.5"/>`),
    waves: svgS(`<path d="M4 10v4M8 6v12M12 3v18M16 8v8M20 11v2"/>`),
    chevronUp: svgS(`<path d="M6 15l6-6 6 6"/>`),
    repeat: svgS(`<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>`),
    refresh: svgS(`<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>`),
    menu: svgS(`<path d="M4 6h16M4 12h16M4 18h16"/>`),
    queue: svgS(`<path d="M4 6h11M4 12h11M4 18h7"/><path d="M18 14.5v5l4-2.5z" fill="currentColor"/>`),
    settings: svgS(`<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>`),
    more: svgF(`<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>`),
    moreV: svgF(`<circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/>`),
    chevronRight: svgS(`<path d="M9 6l6 6-6 6"/>`),
    disc: svgS(`<circle cx="12" cy="12" r="9.2"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="1" fill="currentColor"/><path d="M15.1 8.9l2.2-2.2"/>`),
    download: svgS(`<path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/>`),
    // Service marks, single-colour white, inline so nothing loads from the internet. Last.fm: Simple Icons (CC0);
    // MusicBrainz / ListenBrainz: metabrainz-logos, inner artwork knocked out.
    lastfm: `<svg viewBox="0 0 24 24" width="22" height="22" fill="#fff" aria-hidden="true"><path d="M10.584 17.21l-.88-2.392s-1.43 1.594-3.573 1.594c-1.897 0-3.244-1.649-3.244-4.288 0-3.382 1.704-4.591 3.381-4.591 2.42 0 3.189 1.567 3.849 3.574l.88 2.749c.88 2.666 2.529 4.81 7.285 4.81 3.409 0 5.718-1.044 5.718-3.793 0-2.227-1.265-3.381-3.63-3.931l-1.758-.385c-1.21-.275-1.567-.77-1.567-1.595 0-.934.742-1.484 1.952-1.484 1.32 0 2.034.495 2.144 1.677l2.749-.33c-.22-2.474-1.924-3.492-4.729-3.492-2.474 0-4.893.935-4.893 3.932 0 1.87.907 3.051 3.189 3.601l1.87.44c1.402.33 1.869.907 1.869 1.704 0 1.017-.99 1.43-2.86 1.43-2.776 0-3.93-1.457-4.59-3.464l-.907-2.75c-1.155-3.573-2.997-4.893-6.653-4.893C2.144 5.333 0 7.89 0 12.233c0 4.18 2.144 6.434 5.993 6.434 3.106 0 4.591-1.457 4.591-1.457z"/></svg>`,
    musicbrainz: `<svg viewBox="0 0 27 30" width="22" height="22" fill="#fff" fill-rule="evenodd" aria-hidden="true"><path d="M13.94 1 13.94 29 25.9 22 25.9 8 13.94 1z M13.06 1 1.1 8 1.1 22 13.06 29 13.06 1z M13.06,11.21,7.52,14.42V12.08l5.54-3.2V4.5L6.64,8.38h0l-.06,0,0,0,0,0,0,0,0,.05s0,0,0,.05,0,0,0,0a.14.14,0,0,0,0,.06.43.43,0,0,0,0,.05v10a2.61,2.61,0,0,0-1.56.3A1.9,1.9,0,0,0,4,21.53a1.86,1.86,0,0,0,2.57.18,2.43,2.43,0,0,0,1-1.46c0-.06,0-4.37,0-4.37l5.54-3.21Z M23.35,17.36a1.94,1.94,0,0,0-1.66-.92,1.9,1.9,0,0,0-.58.09,5.17,5.17,0,0,0-2.5-1.65,8.61,8.61,0,0,0,1.72-1.79,2.06,2.06,0,0,0,1.5-.24,2,2,0,1,0-2.72-.62l.12.17a6.85,6.85,0,0,1-2.77,2.27h0a5.38,5.38,0,0,1-2.51.62v1.46a6.36,6.36,0,0,0,2.92-.85,4.33,4.33,0,0,1,3.2,1.39,2,2,0,0,0,2.68,2.79,2,2,0,0,0,.61-2.72Zm-3-6.83a.75.75,0,0,1,.41-.12.76.76,0,0,1,.41,1.41.73.73,0,0,1-.41.12.72.72,0,0,1-.4-.12.69.69,0,0,1-.24-.24A.76.76,0,0,1,20.37,10.53Zm2.06,8a.77.77,0,0,1-.74.6.77.77,0,0,1-.45-1.39l0,0a.77.77,0,0,1,1,.24A.72.72,0,0,1,22.43,18.58Z"/></svg>`,
    listenbrainz: `<svg viewBox="0 0 27 30" width="22" height="22" fill="#fff" fill-rule="evenodd" aria-hidden="true"><path d="M13.04 1 1.1 7.85 1.1 22.32 13.04 29.17 13.04 1z M9.72,19.55s-.1-.01-.14-.04c-.11-.08-.13-.23-.06-.34,.05-.08,.1-.16,.15-.25,.29-.58,.25-1.25-.1-1.79-.07-.11-.04-.26,.07-.33,.11-.07,.26-.04,.33,.07,.44,.68,.48,1.55,.13,2.27-.05,.11-.12,.21-.18,.31-.05,.07-.12,.1-.2,.1 M10.83,20.13s-.1-.02-.14-.05c-.11-.08-.13-.23-.05-.34,.09-.12,.17-.26,.24-.39,.45-.9,.35-1.96-.25-2.77-.08-.11-.06-.26,.05-.34,.11-.08,.26-.06,.34,.05,.71,.95,.82,2.21,.3,3.27-.08,.16-.18,.32-.28,.47-.05,.06-.12,.1-.2,.1 M8.63,18.94s-.08-.01-.12-.03c-.12-.07-.16-.21-.09-.33,.15-.27,.17-.59,.04-.87-.06-.12,0-.26,.12-.32,.12-.06,.26,0,.32,.12,.19,.42,.17,.91-.05,1.31-.04,.08-.13,.12-.21,.12 M12.18,8.09c-2.02,0-4.07,.73-5.35,1.91-1.38,1.27-2.1,3.25-2.07,5.6-.39,.06-.68,.39-.68,.79v3.62c0,.44,.36,.8,.8,.8h.41c.06,0,.12,0,.18-.02v.32c0,.44,.31,.8,.7,.8h.38c.39,0,.7-.36,.7-.8v-5.93c0-.44-.31-.8-.7-.8h-.38c-.34,0-.63,.28-.69,.66,.01-.37,.04-.73,.09-1.02,.23-1.45,.82-2.65,1.74-3.5,1.13-1.05,3.05-1.72,4.87-1.72,.21,0,.65,0,.86,.03v-.7c-.24-.02-.63-.03-.86-.03Zm-6.89,11.84c-.29,0-.53-.24-.53-.53v-2.4c0-.29,.24-.53,.53-.53h.18v3.46h-.18Z M13.91 1.11 13.91 29.17 25.9 22.15 25.9 8.12 13.91 1.11z M23.35,17.5c-.36-.58-.99-.92-1.67-.92-.19,0-.39,.03-.57,.09-.77-.91-1.7-1.4-2.51-1.65,.65-.5,1.23-1.1,1.73-1.8,.51,.12,1.06,.04,1.51-.24,.92-.59,1.2-1.81,.62-2.73-.37-.58-.99-.92-1.67-.92-.38,0-.74,.11-1.06,.31-.92,.58-1.2,1.81-.62,2.73,.04,.06,.08,.12,.12,.17-.73,1.01-1.67,1.77-2.78,2.28h0c-1.03,.47-1.64,.62-2.52,.62v1.46c1.17,0,1.73-.33,2.93-.85,.4,0,2.03,.05,3.21,1.39-.44,.63-.48,1.49-.05,2.18,.36,.58,.99,.92,1.67,.92,.37,0,.74-.11,1.05-.31,.45-.28,.76-.73,.88-1.24,.12-.51,.02-1.04-.26-1.49Zm-2.99-6.84c.12-.08,.26-.12,.41-.12,.26,0,.51,.13,.65,.36,.23,.35,.12,.83-.24,1.06-.12,.08-.26,.12-.41,.12s-.28-.04-.41-.11c-.1-.06-.18-.14-.24-.24-.23-.36-.12-.83,.24-1.06Zm2.06,8.07c-.05,.2-.16,.37-.34,.48-.12,.08-.26,.12-.41,.12-.26,0-.51-.13-.65-.36-.22-.34-.13-.8,.2-1.03l.03-.02c.35-.22,.84-.11,1.05,.24,.11,.17,.15,.38,.1,.57Z"/></svg>`,
    note: svgS(`<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>`),
    warning: svgS(`<path d="M12 3 2.5 20h19z"/><path d="M12 10v5"/><circle cx="12" cy="17.6" r=".6" fill="currentColor"/>`),
    star: svgF(`<path d="M12 2.5l2.9 6.1 6.6.9-4.8 4.7 1.2 6.6L12 17.7 6.1 20.8l1.2-6.6L2.5 9.5l6.6-.9z"/>`),
    funnel: svgS(`<path d="M3 4h18l-7 8.5V19l-4 2v-8.5z"/>`),
    pencil: svgS(`<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>`),
  });
  ui.icon = (name, size = 16) => (ui.icons[name] || '').replace('width="16" height="16"', `width="${size}" height="${size}"`);
  ui.glyph = name => ui.icon(name, '1em');

  // opts: {placeholder, viewTitle, buttons: [Node]}  (buttons sit between the search box and the View button)
  // Returns {el, bar, searchBox, input, clearBtn, ribbon, ribbonScroll, clearAllBtn, viewBtn, resultCount, setView(label, dirSymbol, title),
  //          renderPills(pills), append(node)}. Put the returned .el where the page body would start.
  ui.filterToolbar = (o = {}) => {
    const input = h('input', {type: 'text', placeholder: o.placeholder || 'Search or filter…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list'});
    const clearBtn = h('button', {class: 'clear-x', type: 'button', title: 'Clear', 'aria-label': 'Clear search'}, '×');
    const searchBox = h('div', {class: 'search-box'}, input, clearBtn);

    const viewLabel = h('span', {class: 'view-btn-label'});
    const viewDir = h('span', {class: 'view-btn-dir', 'aria-hidden': 'true'});
    const viewBtn = h('button', {class: 'ui-btn view-btn', type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', title: o.viewTitle || 'Sort and view options'}, viewLabel, viewDir);
    viewBtn.insertAdjacentHTML('afterbegin', ICON_VIEW);

    const bar = h('div', {class: 'controls page-toolbar filter-bar'}, searchBox, ...(o.buttons || []), viewBtn);

    const ribbonScroll = h('div', {class: 'pill-ribbon-scroll', 'aria-label': 'Active filters (all must match)'});
    const clearAllBtn = h('button', {class: 'ui-btn ui-btn--sm ui-btn--ghost pill-clear-all', type: 'button', title: 'Remove all filters'}, 'Clear');
    const resultCount = h('span', {class: 'result-count', 'aria-live': 'polite'});
    clearAllBtn.hidden = true;
    // The ribbon is always visible now: with no pills it is just the result counter (Genres uses the same markup).
    // "Save as playlist": the view shows it while there is a search or a filter (see GM.smartPlaylist.saveFilter).
    const saveBtn = h('button', {class: 'ui-btn ui-btn--sm ui-btn--ghost pill-save', type: 'button', title: 'Save this filter as a smart playlist', 'aria-label': 'Save this filter as a smart playlist'});
    saveBtn.insertAdjacentHTML('afterbegin', '<svg class="toolbar-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/></svg><span class="pill-save-label">Save as playlist</span>');
    saveBtn.hidden = true;
    const ribbon = h('div', {class: 'pill-ribbon'}, ribbonScroll, resultCount, saveBtn, clearAllBtn);

    const body = h('div', {class: 'filter-tools-body'}, bar, ribbon);
    const el = h('div', {class: 'mobile-sticky-tools glass-edge'}, body);

    return {
      el, bar, searchBox, input, clearBtn, ribbon, ribbonScroll, clearAllBtn, viewBtn, saveBtn,
      // Same three pieces the Genres toolbar shows: sort name, direction arrow, and a tooltip spelling both out.
      setView(label, dirSymbol, title){
        viewLabel.textContent = label;
        viewDir.textContent = dirSymbol;
        viewBtn.title = title || `Sort by ${label}`;
      },
      // Same markup filter-bar.js writes for the Genres ribbon.
      // opts (condition pills only): addable(cond) -> true when the pill takes another value (draws its "+");
      // editingIndex: the pill whose editor is open; scopedIndex: the pill the suggestion popup is adding values to.
      renderPills(pills, opts = {}){
        clearAllBtn.hidden = pills.length === 0;
        ribbonScroll.innerHTML = pills.map((p, i) => {
          if(p.type === 'field'){   // a condition (Year, Rating ...): click the body to edit it, × removes it
            const d = GM.criteria.describe(p.cond), label = (d.negate ? 'not ' : '') + d.label;
            const add = opts.addable && opts.addable(p.cond)
              ? `<button type="button" class="filter-pill-add" data-i="${i}" aria-label="Add another value to ${esc(label)} filter ${esc(d.text)}" title="Add another value">+</button>`
              : '';
            return `
          <span class="filter-pill filter-pill--${d.kind}${i === opts.editingIndex ? ' is-editing' : ''}${i === opts.scopedIndex ? ' is-scoped' : ''}" data-i="${i}">
            <button type="button" class="filter-pill-body" data-i="${i}" aria-haspopup="dialog" title="Edit: ${esc(label)} ${esc(d.text)}">
              <span class="filter-pill-type">${esc(label)}</span><span class="filter-pill-value">${esc(d.text)}</span>
            </button>${add}
            <button class="filter-pill-x" type="button" data-i="${i}" aria-label="Remove filter ${esc(label)} ${esc(d.text)}">×</button>
          </span>`;
          }
          return `
          <span class="filter-pill filter-pill--${p.type}" title="${PILL_LABEL[p.type]}: ${esc(p.value)}">
            <span class="filter-pill-type">${PILL_LABEL[p.type]}</span>
            <span class="filter-pill-value">${esc(p.value)}</span>
            <button class="filter-pill-x" type="button" data-i="${i}" aria-label="Remove ${PILL_LABEL[p.type]} filter ${esc(p.value)}">×</button>
          </span>`;
        }).join('');
      },
      // Live "N albums" for the current filter, shown at the right of the ribbon. Pass null to blank it (loading/error).
      setCount(n, noun){
        resultCount.textContent = n == null ? '' : `${n.toLocaleString()} ${n === 1 ? noun : noun + 's'}`;
      },
      append(node){ body.append(node); },
    };
  };

  // Selection line, same as the Genres one: [select page] [N selected ✕ · M <noun>] ...... [actions]
  // opts: {noun:'albums', onSelectPage(checked), onClear(), buttons:[Node]}
  // Returns {el, update({selected, total, pageAllSelected, pageSomeSelected})}. Pass buttons built with
  // ui.toolbarButton() so their labels collapse to icons on a phone, like Edit tags.
  ui.selectionBar = (o = {}) => {
    const noun = o.noun || 'items';
    const pageBox = h('input', {type: 'checkbox', class: 'select-tristate', 'aria-label': `Select all ${noun} on this page`});
    const pageLabel = h('label', {class: 'select-all-on-page', title: `Select every ${noun.replace(/s$/, '')} on this page`}, pageBox, h('span', {text: 'Select page'}));
    const counts = h('span', {class: 'bulk-counts'});
    const clearBtn = h('button', {class: 'clear-sel-x', type: 'button', title: 'Clear selection', 'aria-label': 'Clear selection'}, '✕');
    const info = h('span', {class: 'bulk-info'}, counts, clearBtn);
    const tools = h('div', {class: 'results-tools'}, ...(o.buttons || []));
    const el = h('div', {class: 'bulk-bar selection-panel'}, h('div', {class: 'bulk-bar-top selection-panel-inner'}, pageLabel, info, tools));
    // Four-state box, see ui.selectionBox. One click moves it forward: page -> every match -> nothing.
    pageBox.addEventListener('change', () => {
      const step = ui.selectionBox.next(pageBox.dataset.state);
      if(step === 'page' && o.onSelectPage) o.onSelectPage(true);
      else if(step === 'all' && o.onSelectAll) o.onSelectAll();
      else if(o.onClear) o.onClear();
      else if(o.onSelectPage) o.onSelectPage(false);
    });
    clearBtn.addEventListener('click', () => { if(o.onClear) o.onClear(); });
    return {
      el,
      update({selected = 0, total = 0, pageAllSelected = false, pageSomeSelected = false} = {}){
        el.classList.toggle('show', selected > 0);
        clearBtn.classList.toggle('show', selected > 0);
        // Only the selected-count pill lives here; the match total is already in the ribbon's result counter.
        counts.innerHTML = `<span class="bulk-count bulk-count--selected">${selected.toLocaleString()} selected</span>`;
        ui.selectionBox.apply(pageBox, ui.selectionBox.state({selected, total, pageAll: pageAllSelected, pageSome: pageSomeSelected}), noun);
      },
    };
  };

  // ---- Four-state select box --------------------------------------------------------------------
  //   none  unchecked                  nothing selected
  //   some  dash (indeterminate)       something is selected, but not the whole page
  //   page  check mark                 every row on this page is selected
  //   all   hamburger (three lines)    every match across all pages is selected
  // Clicking moves forward: none/some -> page -> all -> none. When the page already IS every match,
  // "all" is reached directly, so the box never offers a step that changes nothing.
  ui.selectionBox = {
    state({selected = 0, total = 0, pageAll = false, pageSome = false} = {}){
      if(total > 0 && selected >= total) return 'all';
      if(pageAll) return 'page';
      if(selected > 0 || pageSome) return 'some';
      return 'none';
    },
    next(state){ return state === 'page' ? 'all' : (state === 'all' ? 'none' : 'page'); },
    apply(box, state, noun = 'items'){
      box.dataset.state = state;
      box.checked = state === 'page' || state === 'all';
      box.indeterminate = state === 'some';
      const one = noun.replace(/s$/, '');
      const label = {
        none: `Select every ${one} on this page`,
        some: `Select every ${one} on this page`,
        page: `Select every matching ${one}`,
        all: 'Clear the selection',
      }[state];
      box.setAttribute('aria-label', label);
      if(box.parentElement) box.parentElement.title = label;
    },
  };

  // ---- Keyboard navigation for a popup list that sits beside a text input -------------------------
  // The input keeps focus; arrows only move a highlight (.is-active) over the rows matched by `rows`.
  //   opts: {input, popup, rows: selector, activate(el)}
  //   returns {reset(), key(e)}: call reset() whenever the popup is re-rendered, and key(e) from the
  //   input's keydown. key() returns true when it consumed the event. Down/Right = next, Up/Left = previous
  //   (wrapping), Enter = activate the highlighted row (with nothing highlighted Enter is left to the caller).
  //   Combos with Ctrl/Alt/Meta are never consumed, so navigation shortcuts still reach the keybind layer.
  ui.listNav = (o = {}) => {
    const {input, popup} = o;
    let idx = -1;
    const rows = () => [...popup.querySelectorAll(o.rows)];
    function paint(){
      rows().forEach((el, i) => {
        const on = i === idx;
        el.classList.toggle('is-active', on);
        if(on){ el.scrollIntoView({block: 'nearest'}); if(el.id) input.setAttribute('aria-activedescendant', el.id); }
      });
    }
    function move(i){ const n = rows().length; if(!n) return; idx = ((i % n) + n) % n; paint(); }
    popup.addEventListener('mousemove', e => {
      const el = e.target.closest(o.rows);
      const i = el ? rows().indexOf(el) : -1;
      if(i >= 0 && i !== idx){ idx = i; paint(); }
    });
    return {
      reset(){ idx = -1; input.removeAttribute('aria-activedescendant'); rows().forEach(el => el.classList.remove('is-active')); },
      key(e){
        if(e.ctrlKey || e.altKey || e.metaKey || !popup.classList.contains('show')) return false;
        if(e.key === 'ArrowDown' || e.key === 'ArrowRight'){ e.preventDefault(); move(idx + 1); return true; }
        if(e.key === 'ArrowUp' || e.key === 'ArrowLeft'){ e.preventDefault(); move(idx < 0 ? rows().length - 1 : idx - 1); return true; }
        if(e.key === 'Enter' && idx >= 0){
          const el = rows()[idx];
          if(el){ e.preventDefault(); o.activate(el); return true; }
        }
        return false;
      },
    };
  };

  // Toolbar button with an icon and a label that collapses to icon-only on a phone (same as Edit tags).
  ui.toolbarButton = (o = {}) => {
    const btn = ui.button({tone: o.tone, title: o.title, onClick: o.onClick, class: 'toolbar-btn--collapse'});
    btn.insertAdjacentHTML('beforeend', (o.icon || '') + `<span class="toolbar-btn-label">${esc(o.label || '')}</span>`);
    if(o.title) btn.setAttribute('aria-label', o.title);
    return btn;
  };

  // ---- Toast ---------------------------------------------------------------------------------
  // A transient card: a small uppercase kicker (where it comes from), a title and, when there is more to say, a detail line. On
  // desktop it is drawn like the now-playing toast (Settings > Playback): amber accent, Barlow Condensed title, IBM Plex Mono detail, bottom
  // right. On a phone it keeps the old single-line pill (top, centred): the kicker is hidden and title and detail run together.
  let toastHost = null;
  // opts: {kind: 'info'|'ok'|'error', ms, action: {label, onClick}, source, title, detail, items}. A toast with an action button stays
  // longer (8 s); one with items 7 s. `items` is a short list of things the toast names: [{title, sub, art}]; on desktop each is a row
  // with its cover (art: image URL) under the text, on a phone they run on as plain lines ("sub \u2014 title"). `source` names the kicker (Library, Beets, Downloads...); without it the kicker comes from the file that raised
  // the toast (TOAST_SOURCES), so every toast of the app gets one without each call saying so. `title` and `detail` split the
  // message; without them the first line, or else the first sentence of a long message, is the title.
  const TOAST_SOURCES = [
    [/library-sync$/, 'Library'], [/library-edit-mode$|selection-actions$/, 'Library'],
    [/beets-settings$|identify$/, 'Beets'],
    [/downloads$|downloads-settings$|views\/downloads$|nomatch-[\w]+$/, 'Downloads'],
    [/player$/, 'Player'], [/queue(-panel)?$/, 'Queue'], [/lyrics$/, 'Lyrics'],
    [/playlists$|playlist-picker$|playlist-image$|smart-playlist-dialog$/, 'Playlists'],
    [/details\/album$|views\/albums$/, 'Albums'], [/details\/artist$|views\/artists$/, 'Artists'],
    [/rules$|rule-editor$/, 'Rules'], [/devices$/, 'Devices'], [/settings$/, 'Settings'],
  ];
  function toastSource(stack = new Error().stack){
    try{
      for(const line of String(stack || '').split('\n').slice(1)){
        if(/\/shared\/ui\.js/.test(line)) continue;
        const m = line.match(/\/static\/js\/((?:[\w-]+\/)*[\w-]+)\.js|\/static\/(views\/[\w-]+)\.js/) || line.match(/\/((?:views|js)\/(?:[\w-]+\/)*[\w-]+)\.js/);
        if(!m) continue;
        const path = (m[1] || m[2] || '').replace(/^js\//, '').replace(/^shared\//, '');
        for(const [re, label] of TOAST_SOURCES) if(re.test(path)) return label;
        return '';
      }
    }catch(_){ /* the kicker is cosmetic */ }
    return '';
  }
  function splitToast(message, title, detail){
    if(title) return {title, detail: detail || '', sep: '\n'};
    const text = String(message || '');
    const nl = text.indexOf('\n');
    if(nl > 0) return {title: text.slice(0, nl), detail: text.slice(nl + 1), sep: '\n'};
    if(text.length > 64){
      const m = text.match(/^(.{12,}?[.!?])\s+(\S[\s\S]*)$/);
      if(m) return {title: m[1], detail: m[2], sep: ' '};
    }
    return {title: text, detail: '', sep: ''};
  }
  ui.toast = (message, {kind = 'info', ms, action, source, title, detail, items} = {}) => {
    if(kind === 'error' && GM.guardToastAt && Date.now() - GM.guardToastAt < 1500) return;   // the "too many tracks" message already said why
    if(!toastHost){ toastHost = h('div', {class: 'ui-toast-host', 'aria-live': 'polite'}); document.body.append(toastHost); }
    const src = source !== undefined ? source : toastSource();
    const kicker = kind === 'error' ? (src ? `${src} \u00b7 Error` : 'Error') : (src || 'Notice');
    const parts = splitToast(message, title, detail);
    const body = h('div', {class: 'ui-toast-body'}, h('span', {class: 'ui-toast-title', text: parts.title}));
    if(parts.detail) body.append(document.createTextNode(parts.sep || ' '), h('span', {class: 'ui-toast-detail', text: parts.detail}));
    const rows = (items || []).filter(i => i && i.title).slice(0, 6);
    if(rows.length) body.append(document.createTextNode('\n'), h('span', {class: 'ui-toast-list-text', text: rows.map(i => `\u2022 ${i.sub ? i.sub + ' \u2014 ' : ''}${i.title}`).join('\n')}));
    const t = h('div', {class: 'ui-toast' + (kind === 'info' ? '' : ` ui-toast--${kind}`)}, h('span', {class: 'ui-toast-kicker', text: kicker}), body);
    if(rows.length){
      const list = h('div', {class: 'ui-toast-items'});
      for(const i of rows){
        const art = h('span', {class: 'ui-toast-item-art', text: '\u266a'});
        if(i.art){
          const img = h('img', {src: i.art, alt: '', decoding: 'async'});
          img.addEventListener('load', () => art.replaceChildren(img), {once: true});
        }
        list.append(h('div', {class: 'ui-toast-item'}, art,
          h('div', {class: 'ui-toast-item-text'}, h('span', {class: 'ui-toast-item-title', text: i.title}), i.sub ? h('span', {class: 'ui-toast-item-sub', text: i.sub}) : null)));
      }
      t.append(list);
    }
    if(action) t.append(h('button', {type: 'button', class: 'ui-toast-action', text: action.label, onclick: () => { t.remove(); action.onClick(); }}));
    toastHost.append(t);
    setTimeout(() => t.remove(), ms ?? (action ? 8000 : rows.length ? 7000 : 4000));
    return t;
  };

  // ---- Popover menu ---------------------------------------------------------------------------
  // A fixed-position menu hung under a button (styled by .view-menu in components.css). Fixed rather than
  // absolute because the toolbar it hangs from may be sticky or clip its overflow.
  //   opts: {anchor: Element, content: Node|string, align: 'right'|'left', toggle: true, onOpen, onClose}
  //   returns {el, open, close, toggle, isOpen, reposition, destroy}
  // `toggle: false` leaves the anchor's click alone: the caller opens and closes the popover itself (a popover built
  // per use, for an anchor that is re-rendered or removed, such as a filter pill).
  // While open it closes on outside click and Escape, and follows the anchor on scroll/resize.
  // Call destroy() when the view unmounts (removes the element and any listeners still attached).
  ui.popover = (o = {}) => {
    const anchor = o.anchor;
    const el = h('div', {class: 'view-menu', role: 'dialog'});
    if(typeof o.content === 'string') el.innerHTML = o.content; else if(o.content) el.append(o.content);
    document.body.append(el);

    function reposition(){
      if(!el.classList.contains('show')) return;
      const r = anchor.getBoundingClientRect(), w = el.offsetWidth, hgt = el.offsetHeight;
      let left = o.align === 'left' ? r.left : o.align === 'center' ? r.left + (r.width - w) / 2 : r.right - w;
      left = Math.max(12, Math.min(left, window.innerWidth - w - 12));
      let top = r.bottom + 6;
      if(top + hgt > window.innerHeight - 8 && r.top - hgt - 6 > 8) top = r.top - hgt - 6; // flip above when it would run off the bottom
      el.style.left = left + 'px';
      el.style.top = top + 'px';
    }
    // "Outside" is decided from the event's path, fixed when the click started: a click on a button that repaints its own
    // panel (the editor's Add, a value list row) has removed the target by the time it reaches the document, and
    // el.contains(target) would then call it a click outside.
    const onDoc = e => {
      const path = e.composedPath ? e.composedPath() : [];
      const inside = path.length ? path.includes(el) || path.includes(anchor) : el.contains(e.target) || anchor.contains(e.target);
      if(!inside) close();
    };
    const onKey = e => { if(e.key === 'Escape'){ close(); anchor.focus(); } };
    function open(){
      if(el.classList.contains('show')) return;
      el.classList.add('show');
      anchor.setAttribute('aria-expanded', 'true');
      reposition();
      document.addEventListener('click', onDoc);
      document.addEventListener('keydown', onKey);
      window.addEventListener('resize', reposition);
      window.addEventListener('scroll', reposition, {passive: true});
      if(o.onOpen) o.onOpen();
    }
    function close(){
      if(!el.classList.contains('show')) return;
      el.classList.remove('show');
      anchor.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition);
      if(o.onClose) o.onClose();
    }
    if(o.toggle !== false){
      anchor.setAttribute('aria-haspopup', 'true');
      anchor.setAttribute('aria-expanded', 'false');
      anchor.addEventListener('click', e => { e.stopPropagation(); el.classList.contains('show') ? close() : open(); });
    }
    return {
      el, open, close, reposition,
      toggle(){ el.classList.contains('show') ? close() : open(); },
      isOpen: () => el.classList.contains('show'),
      destroy(){ close(); el.remove(); },
    };
  };

  // ---- Modal ---------------------------------------------------------------------------------
  // opts: {title, body: string|Node, buttons: [Node], wide, danger, icon, dismissible=true, onClose}
  // Returns {overlay, modal, body, close}.
  ui.modal = (o = {}) => {
    const overlay = h('div', {class: 'modal-overlay show' + (o.danger ? ' modal-overlay--danger' : '')});
    const modal = h('div', {class: 'modal' + (o.wide ? ' modal--wide' : '') + (o.danger ? ' modal--danger' : '')});
    const closeBtn = ui.iconButton({class: 'modal-close', tone: 'ghost', size: 'sm', icon: '×', title: 'Close'});
    const head = h('div', {class: 'modal-head'}, o.icon ? h('span', {class: 'danger-icon', html: o.icon}) : null, h('h2', {text: o.title || ''}), o.danger ? null : closeBtn);
    const body = h('div', {class: 'modal-body'});
    if(typeof o.body === 'string') body.innerHTML = o.body; else if(o.body) body.append(o.body);
    modal.append(head, body);
    if(o.buttons && o.buttons.length) modal.append(h('div', {class: 'modal-foot'}, h('div', {class: 'actions'}, ...o.buttons)));
    overlay.append(modal);
    document.body.append(overlay);

    const onKey = e => { if(e.key === 'Escape') close(); };
    function close(){
      overlay.remove(); document.removeEventListener('keydown', onKey);
      if(o.onClose) o.onClose();
    }
    closeBtn.addEventListener('click', close);
    if(o.dismissible !== false){
      overlay.addEventListener('mousedown', e => { if(e.target === overlay) close(); });
      document.addEventListener('keydown', onKey);
    }
    return {overlay, modal, body, close};
  };

  // Promise-based replacement for window.confirm(). Resolves true / false.
  ui.confirm = ({title = 'Are you sure?', message = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false} = {}) =>
    new Promise(resolve => {
      let done = false;
      const finish = v => { if(done) return; done = true; resolve(v); m.close(); };
      const cancel = ui.button({label: cancelLabel, onClick: () => finish(false)});
      const ok = ui.button({label: confirmLabel, tone: danger ? 'danger-solid' : 'primary', caps: danger, onClick: () => finish(true)});
      const m = ui.modal({title, danger, icon: danger ? ui.icon('warning', 20) : '', body: `<p class="danger-lead">${message}</p>`, buttons: [cancel, ok], onClose: () => { if(!done){ done = true; resolve(false); } }});
      ok.focus();
    });

  // Promise-based text prompt (window.prompt() replacement). Resolves the trimmed string, or null when
  // cancelled / dismissed. Save stays disabled while the field is empty, so a blank name can't be submitted.
  ui.prompt = ({title = 'Enter a value', label = '', value = '', placeholder = '', confirmLabel = 'Save', cancelLabel = 'Cancel', maxLength = 120} = {}) =>
    new Promise(resolve => {
      let done = false;
      const finish = v => { if(done) return; done = true; resolve(v); m.close(); };
      const input = h('input', {class: 'ui-input', type: 'text', value, placeholder, maxlength: String(maxLength), autocomplete: 'off', spellcheck: 'false', 'aria-label': label || title});
      const cancel = ui.button({label: cancelLabel, onClick: () => finish(null)});
      const ok = ui.button({label: confirmLabel, tone: 'primary', onClick: () => finish(input.value.trim())});
      const sync = () => { ok.disabled = !input.value.trim(); };
      input.addEventListener('input', sync);
      input.addEventListener('keydown', e => {
        if(e.key === 'Enter' && input.value.trim()){ e.preventDefault(); finish(input.value.trim()); }
      });
      const body = h('div', {}, label ? h('label', {class: 'danger-lead', text: label}) : null, input);
      const m = ui.modal({title, body, buttons: [cancel, ok], onClose: () => { if(!done){ done = true; resolve(null); } }});
      sync();
      input.focus();
      input.select();
    });

  // ---- Drawer ----------------------------------------------------------------------------------
  // opts: {title, subtitle, body: string|Node, side:'right'|'left', wide}
  // Returns {overlay, drawer, body, open, close}. Backdrop click and Escape close it.
  ui.drawer = (o = {}) => {
    const key = 'drawer-' + Math.random().toString(36).slice(2);
    const overlay = h('div', {class: 'ui-drawer-overlay'});
    const drawer = h('div', {class: 'ui-drawer' + (o.side === 'left' ? ' ui-drawer--left' : '') + (o.wide ? ' ui-drawer--wide' : '')});
    const closeBtn = ui.iconButton({class: 'modal-close', tone: 'ghost', size: 'sm', icon: '×', title: 'Close'});
    drawer.append(h('div', {class: 'ui-drawer-head'},
      h('div', {}, h('h2', {text: o.title || ''}), o.subtitle ? h('div', {class: 'ui-drawer-subtitle', text: o.subtitle}) : null), closeBtn));
    const body = h('div', {class: 'ui-drawer-body'});
    if(typeof o.body === 'string') body.innerHTML = o.body; else if(o.body) body.append(o.body);
    drawer.append(body); overlay.append(drawer); document.body.append(overlay);
    const onKey = e => { if(e.key === 'Escape') close(); };
    function open(){ overlay.classList.add('show'); ui.scrollLock.on(key); document.addEventListener('keydown', onKey); }
    function close(){ overlay.classList.remove('show'); ui.scrollLock.off(key); document.removeEventListener('keydown', onKey); }
    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', e => { if(e.target === overlay) close(); });
    overlay.addEventListener('touchmove', e => { if(e.target === overlay) e.preventDefault(); }, {passive: false});
    return {overlay, drawer, body, open, close};
  };

  // ---- Pagination --------------------------------------------------------------------------
  // opts: { onPageChange(newPage), onPageSizeChange(newSize), pageSizeOptions, defaultPageSize }
  // → { el, setState({ total, page, pageSize }) }
  //
  // The control does not own the current page — the view does. Button clicks
  // fire onPageChange(newPage); the view refetches and calls setState(...) to
  // update the range text, indicator, disabled states, and page-size select.
  // Visibility is derived: the bar hides itself when there is one page and
  // the total fits within the current page size.
  ui.pagination = (o = {}) => {
    const sizeOptions = o.pageSizeOptions || [25, 50, 100, 250, 500];
    let current = { total: 0, page: 1, pageSize: o.defaultPageSize || 100 };

    const rangeEl = h('span', {class: 'page-range', text: ''});
    const indicatorEl = h('span', {class: 'page-indicator', text: ''});
    const sizeSelect = h('select', {class: 'filter', 'aria-label': 'Rows per page', title: 'Rows per page'});
    sizeOptions.forEach(n => sizeSelect.append(h('option', {value: String(n), text: String(n)})));
    sizeSelect.value = String(current.pageSize);
    sizeSelect.addEventListener('change', () => {
      const n = Number(sizeSelect.value) || current.pageSize;
      if (o.onPageSizeChange) o.onPageSizeChange(n);
    });

    const firstBtn = ui.iconButton({size: 'sm', mono: true, muted: true, icon: '«', title: 'First page'});
    const prevBtn  = ui.iconButton({size: 'sm', mono: true, muted: true, icon: '‹', title: 'Previous page'});
    const nextBtn  = ui.iconButton({size: 'sm', mono: true, muted: true, icon: '›', title: 'Next page'});
    const lastBtn  = ui.iconButton({size: 'sm', mono: true, muted: true, icon: '»', title: 'Last page'});

    const totalPages = () => Math.max(1, Math.ceil(current.total / current.pageSize));
    const clampPage = p => Math.min(Math.max(1, p), totalPages());
    const fire = p => { if (o.onPageChange) o.onPageChange(clampPage(p)); };

    firstBtn.addEventListener('click', () => fire(1));
    prevBtn .addEventListener('click', () => fire(current.page - 1));
    nextBtn .addEventListener('click', () => fire(current.page + 1));
    lastBtn .addEventListener('click', () => fire(totalPages()));

    const controls = h('div', {class: 'page-controls'},
      firstBtn, prevBtn, indicatorEl, nextBtn, lastBtn, sizeSelect);
    const el = h('div', {class: 'pagination-bar'},
      rangeEl, controls);

    function setState({ total, page, pageSize }){
      current.total = Number(total) || 0;
      current.page = Number(page) || 1;
      if (pageSize) {
        current.pageSize = Number(pageSize);
        sizeSelect.value = String(current.pageSize);
      }
      const tp = totalPages();
      current.page = clampPage(current.page);

      const start = current.total === 0 ? 0 : (current.page - 1) * current.pageSize + 1;
      const end = Math.min(current.page * current.pageSize, current.total);
      rangeEl.textContent = current.total === 0
        ? 'No results'
        : `${start}–${end} of ${current.total}`;
      indicatorEl.textContent = `Page ${current.page} of ${tp}`;

      firstBtn.disabled = prevBtn.disabled = current.page <= 1;
      lastBtn.disabled  = nextBtn.disabled = current.page >= tp;

      el.classList.toggle('hide', tp <= 1 && current.total <= current.pageSize);
    }

    setState(current);
    return { el, setState };
  };

  // ---- Track list (for sections that list tracks; the Genre Manager keeps its own table) --------
  // GM.ui.trackList(container, tracks, {chips:true, onSelect(track)})
  // Rows use the shared .track-index play control (GM.controls.trackIndexHTML); the player keeps its glyph in sync.
  ui.trackList = (container, tracks, o = {}) => {
    const showChips = o.chips !== false;
    container.innerHTML = '';
    if(!tracks.length){ container.innerHTML = ui.emptyState(ui.glyph('note'), o.emptyText || 'No tracks.'); return; }
    const ids = tracks.map(t => t.id);
    const list = h('div', {class: 'ui-tracklist'});
    tracks.forEach(t => {
      const sub = [GM.entityLink.trackArtist(t), t.album ? GM.entityLink.trackAlbum(t, GM.albumLabel(t)) : ''].filter(Boolean).join(' — ');
      const row = h('div', {class: 'ui-track-row', 'data-id': t.id, html:
        `${GM.controls.trackIndexHTML({id: t.id, title: t.track, number: ''})}
         <div class="ui-track-main"><div class="ui-track-title">${esc(GM.trackTitle(t))}</div><div class="ui-track-sub">${sub}</div></div>
         ${showChips ? ui.chips(t.genres, 'ui-track-chips') : ''}
         <div class="ui-track-year">${esc(t.year ?? '')}</div>`});
      const startHere = e => { e.stopPropagation(); GM.player.play(t, {queue: ids}); };
      row.querySelector('.track-index').addEventListener('click', startHere);
      row.querySelector('.track-index').addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); startHere(e); } });
      if(o.onSelect) row.addEventListener('click', () => o.onSelect(t));
      list.append(row);
    });
    container.append(list);
    if(GM.player) GM.player.refresh();
  };

  // ---- Per-view stylesheet loader (view CSS is only fetched when the view is first shown) --------
  const loaded = new Set();
  // ---- Progress bar ----------------------------------------------------------------------------
  // opts: {value: 0..1 | null (indeterminate), tone: 'ok'|'error'}. Returns the element; call el.setValue(v) to update
  // (null switches to indeterminate) and el.setTone(tone) to recolour. Looks come from .ui-progress in components.css.
  ui.progress = (o = {}) => {
    const fill = h('div', {class: 'ui-progress__fill'});
    const el = h('div', {class: 'ui-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100'}, fill);
    el.setValue = v => {
      const indeterminate = v == null || Number.isNaN(v);
      el.classList.toggle('ui-progress--indeterminate', indeterminate);
      if(indeterminate){ el.removeAttribute('aria-valuenow'); el.style.removeProperty('--value'); return; }
      const pct = Math.max(0, Math.min(1, v)) * 100;
      el.style.setProperty('--value', pct.toFixed(1) + '%');
      el.setAttribute('aria-valuenow', String(Math.round(pct)));
    };
    el.setTone = t => {
      el.classList.remove('ui-progress--ok', 'ui-progress--error');
      if(t) el.classList.add('ui-progress--' + t);
    };
    el.setValue(o.value === undefined ? 0 : o.value);
    el.setTone(o.tone);
    return el;
  };

  ui.loadCss = href => {
    if(loaded.has(href)) return Promise.resolve();
    loaded.add(href);
    return new Promise(res => { const l = h('link', {rel: 'stylesheet', href}); l.onload = l.onerror = res; document.head.append(l); });
  };
})();
