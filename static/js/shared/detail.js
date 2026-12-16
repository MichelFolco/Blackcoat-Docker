// Detail screens — one full-screen "detailed view" per object kind (album now; track, artist, genre later).
//
//   GM.detail.register(kind, provider)   add a kind (see the provider contract below)
//   GM.detail.open(kind, ref)            show the screen for one object; `ref` is whatever the provider needs
//   GM.detail.close()                    one step BACK: to the screen you came from, or hide it when there is none
//                                        (Esc and the header arrow call this)
//   GM.detail.closeAll()                 hide it and forget the history (tab keybinds, route changes, "Show in Library")
//   GM.detail.current()                  {kind, ref} while open, else null
//   GM.detail.has(kind)                  true once a provider is registered
//
// The shell (header, art, title block, chips, actions, facts, sections, loading/error, scroll lock, focus)
// lives here ONCE. A provider only says what to show, so adding a kind never touches the layout or CSS:
//
//   provider = {
//     label: 'Album',                          header kicker
//     async load(ref) -> data                  fetch what the screen needs; throw on failure
//     model(data, ctx) -> {                    describe the screen; may be called again via ctx.refresh()
//       art:       {src, alt, fallback?}?      hero image (square, as large as the layout allows); `fallback` is tried once if src fails
//       title:     string,
//       subtitle:  string?,                    e.g. the artist and year (or `subtitleHTML`: trusted markup, e.g. entity links)
//       metaLine:  string?                     one more plain line under the subtitle (e.g. an album's record label)
//       chips:     string[]?                   genre-style pills
//       rating:    {value, onChange(n) -> Promise}?  compact "4★" display (empty star when 0); clicking it opens the 5-star setter
//       favorite:  {starred, onChange(bool) -> Promise}? heart, same rule
//       play:      {onPlay, onShuffle, onQueue}  the standard play / shuffle / add-to-queue set (GM.controls.playActions), first in the bar
//       actions:   [{title, icon, onClick(ctx)}]  glyph-only small soft buttons under the cover (desktop) / title (phone); `title` is the tooltip / aria-label
//       facts:     [[label, value]]            small key/value list (values are plain text)
//       sections:  [{title, className?, side?, render(el, ctx)}]  free-form blocks (e.g. the track list). Desktop: in the right column
//                                              under the title; `side: true` puts one in the left column under the buttons. Phone: one column.
//       below:     [{title, className?, render(el, ctx)}]  full-width blocks UNDER the hero (e.g. an artist's album grid)
//     }
//   }
//   ctx = {kind, ref, data, close(), closeAll(), refresh()}    refresh() re-reads the data and repaints in place
//   Opening a screen while another is showing stacks them: Back returns to the previous one (album -> artist -> album ...).
//
//   Browser history: every screen is one history entry (same URL; the state holds the chain of screens under it). The
//   browser's Back / Forward (Alt+Left / Alt+Right, a mouse's side buttons, the phone's Back gesture) step through the
//   screens exactly like the header arrow does, and from the first screen Back returns to where it was opened. An entry
//   rebuilds its screens from its own state, so Forward and a reload work too. The header arrow and Esc are history.back().
//
// Adding a kind = one file in static/js/details/ that calls GM.detail.register(...), plus one <script> tag.
// See docs/DETAIL_VIEWS.md.
(function(){
  const GM = window.GM = window.GM || {};
  const {h, escapeHtml: esc} = GM;
  const providers = new Map();
  let root = null, els = null;
  let cur = null;            // {kind, ref, data, provider, token}
  let openSeq = 0;           // guards against a slow load finishing after the user opened something else
  const stack = [];          // screens we came from: {kind, ref, scrollTop}
  let returnFocusEl = null;
  const scrolls = [];        // scroll position of the screen at each depth: {sig, top}, so Back / Forward land where you were

  // ---- Browser history ----------------------------------------------------------------------------------
  const sigOf = s => s.kind + '|' + JSON.stringify(s.ref || {});
  const ownEntry = () => !!(history.state && Array.isArray(history.state.gmChain));   // the current entry belongs to a detail screen
  const chainNow = () => stack.map(s => ({kind: s.kind, ref: s.ref})).concat(cur ? [{kind: cur.kind, ref: cur.ref}] : []);
  function remember(){ if(cur && els) scrolls[stack.length] = {sig: sigOf(cur), top: els.body.scrollTop}; }
  function pushEntry(){
    // A ref the browser cannot store just gets no entry: the screen and its in-app Back still work.
    try{ history.pushState({gmChain: chainNow()}, ''); }catch(_){}
  }
  function scrollFor(depth, screen){ const m = scrolls[depth]; return m && m.sig === sigOf(screen) ? m.top : 0; }
  // Show the screens an entry describes (Back, Forward, or a reload landing on one).
  function applyChain(chain){
    const top = chain[chain.length - 1];
    if(cur && stack.length === chain.length - 1 && sigOf(cur) === sigOf(top)) return;   // already showing it
    remember();
    stack.length = 0;
    chain.slice(0, -1).forEach((c, i) => stack.push({kind: c.kind, ref: c.ref, scrollTop: scrollFor(i, c)}));
    api.open(top.kind, top.ref, {fromHistory: true, scrollTop: scrollFor(chain.length - 1, top)});
  }
  // Phone: the screen rises out of the dock and sinks back into it (shell.css: detail-rise / detail-sink).
  const ICON_BACK_CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>';
  const phoneMotion = () => window.matchMedia('(max-width: 700px)').matches && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let leaveTimer = 0;
  function finishLeave(){
    clearTimeout(leaveTimer); leaveTimer = 0;
    if(!root) return;
    root.classList.remove('show', 'is-leaving');
    if(!cur) els.body.innerHTML = '';
  }
  function closeLocal(){
    stack.length = 0;
    if(!root || !cur) return;
    cur = null; openSeq++;
    GM.ui.scrollLock.off('detail-screen');
    if(phoneMotion() && root.classList.contains('show')){
      root.classList.add('is-leaving');           // slides down into the dock, then hides
      leaveTimer = setTimeout(finishLeave, 260);
    } else {
      root.classList.remove('show');
      els.body.innerHTML = '';
    }
    if(returnFocusEl && document.contains(returnFocusEl)) returnFocusEl.focus({preventScroll: true});
    returnFocusEl = null;
  }

  function build(){
    if(root) return;
    // Desktop: ←. Phone: the app's amber chevron (shell.css); pressing it turns it a quarter turn, then the screen folds into the dock.
    const back  = h('button', {type: 'button', class: 'detail-close detail-logo-close', title: 'Close details', 'aria-label': 'Close details', onclick: () => api.close()},
      h('img', {src: window.GM.logoSrc(), alt: '', 'aria-hidden': 'true', onerror: e => window.GM.logoFallback(e.target)}));
    const kicker = h('span', {class: 'detail-kicker'}, h('span', {class: 'detail-kicker-text'}));
    const head = h('div', {class: 'detail-head'}, back, kicker);
    const body = h('div', {class: 'detail-body'});
    // Cover bloom, same recipe as the Now Playing sheet (.p-backdrop): the art, blown up and blurred.
    const backdrop = h('div', {class: 'detail-backdrop', 'aria-hidden': 'true'}, h('div', {class: 'detail-backdrop-img'}));
    root = h('div', {class: 'detail-screen', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Details'}, backdrop, head, body);
    document.body.append(root);
    els = {back, kicker, body, backdrop};
    watchInsets();
  }

  // The player dock and the tab bar float OVER the bottom of this screen. Measure what is actually covering
  // it (they differ by layout, and the player hides/shows) and pad the scrolling body by that much, so the
  // last rows can always be scrolled clear of them. Re-measured whenever either bar changes size or state.
  // What floats over the screen's bottom: on a phone the player stack (the player and any pinned panels; the player bar is
  // inside it), otherwise the player bar; and the tab bar.
  function bottomBars(){
    return [document.querySelector('.queue-tray:not(.queue-tray--desk)') || document.getElementById('playerBar'), document.getElementById('bottomTabBar')].filter(Boolean);
  }
  function syncInsets(){
    if(!root) return;
    let top = window.innerHeight;
    bottomBars().forEach(bar => {
      const cs = getComputedStyle(bar);
      if(cs.display === 'none' || cs.visibility === 'hidden') return;
      const r = bar.getBoundingClientRect();
      if(r.width > 0 && r.height > 0 && r.top < window.innerHeight) top = Math.min(top, r.top);
    });
    root.style.setProperty('--detail-bottom-inset', Math.max(0, window.innerHeight - top) + 'px');
  }
  function watchInsets(){
    const bars = bottomBars();
    const ro = new ResizeObserver(syncInsets);
    const mo = new MutationObserver(syncInsets);
    bars.forEach(b => { ro.observe(b); mo.observe(b, {attributes: true, attributeFilter: ['class']}); });
    window.addEventListener('resize', syncInsets);
    // The dock slides in/out with a transform transition; measure again once it has settled.
    bars.forEach(b => b.addEventListener('transitionend', syncInsets));
  }

  // Heart and stars on the picture, top right, with the album cards' conventions (views/albums.css):
  // not hovered: the rating summary ("4 ★") with the heart to its left when favorited;
  // hovered, or tapped on a touch screen (the first tap reveals): the picture dims, stars on row 1, heart on row 2.
  function artControls(m){
    const ovl = h('div', {class: 'art-ovl'});
    let rating = Math.max(0, Math.min(5, Math.round(Number(m.rating && m.rating.value) || 0)));
    const canRate = !!(m.rating && m.rating.onChange);
    ovl.innerHTML = '<span class="art-ovl-dim" aria-hidden="true"></span>'
      + (canRate ? GM.controls.ratingHTML({rating}) : '')
      + (m.favorite ? GM.controls.favoriteButtonHTML({starred: !!m.favorite.starred, extraClass: 'art-ovl-fav'}) : '')
      + '<span class="art-ovl-summary"></span>';
    const stars = ovl.querySelector('.p-rating'), fav = ovl.querySelector('.p-favorite'), sum = ovl.querySelector('.art-ovl-summary');
    const paint = () => { sum.innerHTML = rating ? GM.controls.ratingSummaryHTML({rating, extraClass: 'art-ovl-rating-summary'}) : ''; if(stars) GM.controls.setRatingState(stars, rating); ovl.classList.toggle('has-rating', rating > 0); };
    paint();
    if(stars) stars.addEventListener('click', async e => {
      const star = e.target.closest('button[data-rating]');
      if(!star) return;
      const before = rating, clicked = Number(star.dataset.rating);
      rating = before === clicked ? 0 : clicked;   // the same star again clears, like everywhere else
      paint();
      try{ await m.rating.onChange(rating); }
      catch(err){ rating = before; paint(); GM.ui.toast("Couldn't update the rating.", {kind: 'error'}); }
    });
    if(fav) fav.addEventListener('click', async () => {
      const next = fav.getAttribute('aria-pressed') !== 'true';
      GM.controls.setFavoriteState(fav, next);
      try{ await m.favorite.onChange(next); }
      catch(err){ GM.controls.setFavoriteState(fav, !next); GM.ui.toast("Couldn't update the favourite.", {kind: 'error'}); }
    });
    // The controls own their taps: the cover's zoom / pan must not start under them, and a tap on them is not a "reveal".
    ['pointerdown', 'dblclick', 'wheel'].forEach(t => ovl.addEventListener(t, e => { if(e.target.closest('.p-rating, .p-favorite')) e.stopPropagation(); }));
    return ovl;
  }
  // A text sheet over the cover (the artist's biography, the album's description): an ink-and-quill button, shown on hover
  // or after a tap, opens a darkened sheet with the text; the same button closes it. The text scrolls by hand, with no
  // scroll bar and no automatic movement.  GM.detailSheet.attach(frame, {text, empty, label})
  const ICON_QUILL = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 3.5c-7 .3-11.6 4.3-13 11.2l-1.4 4.6 4.6-1.4C17 16.5 19.8 11 20 3.5z"/><path d="M5.6 19.4 14.5 10.5"/><path d="M3 22h8"/></svg>';
  GM.detailSheet = {
    attach(frame, {text, empty = '', label = 'Text'} = {}){
      const body = text || empty;
      if(!body) return;
      const sheet = h('div', {class: 'detail-sheet', hidden: ''}, h('p', {class: 'detail-sheet-text', text: body}));
      const quill = h('button', {type: 'button', class: 'detail-quill', title: label, 'aria-label': label, 'aria-pressed': 'false', html: ICON_QUILL});
      quill.addEventListener('click', e => {
        e.stopPropagation();
        const open = sheet.hidden;
        sheet.hidden = !open;
        if(open) sheet.scrollTop = 0;
        quill.setAttribute('aria-pressed', String(open));
        quill.classList.toggle('is-on', open);
        frame.classList.toggle('sheet-open', open);     // the cover's hover dim must not dim the text
      });
      // The cover's own handlers (touch reveal) are not for the button.
      ['pointerdown', 'dblclick'].forEach(t => quill.addEventListener(t, e => e.stopPropagation()));
      frame.append(sheet, quill);
    },
  };

  // Touch screens have no hover: the first tap on the cover reveals the controls, a tap elsewhere hides them.
  document.addEventListener('click', e => {
    const art = e.target.closest && e.target.closest('.detail-art');
    document.querySelectorAll('.detail-art.is-revealed').forEach(el => { if(el !== art) el.classList.remove('is-revealed'); });
    if(art && window.matchMedia('(hover: none)').matches && !e.target.closest('button, .detail-sheet')) art.classList.toggle('is-revealed');
  });

  function chipsHTML(list){
    return list && list.length ? `<div class="detail-chips">${list.map(g => GM.entityLink.genrePill(g)).join('')}</div>` : '';
  }

  // Paints the screen from provider.model(). Rebuilt from scratch on refresh: the models are small and this
  // keeps providers free of DOM bookkeeping.
  // The header caption: too long to fit? It slides back and forth so all of it can be read (keyframes: queue-marq).
  function setKicker(label, title){
    const k = els.kicker, t = k.firstElementChild;
    t.innerHTML = `<span class="detail-kicker-label">${esc(label)}</span>${title ? `<span class="detail-kicker-sep">: </span><span class="detail-kicker-title">${esc(title)}</span>` : ''}`;   // "ALBUM: Thriller (1983)": only the label is capitals
    k.classList.remove('is-marquee');
    requestAnimationFrame(() => {
      const over = t.scrollWidth - k.clientWidth;
      if(over > 2){
        k.style.setProperty('--marq', `-${over}px`);
        k.style.setProperty('--marq-s', `${Math.max(6, Math.round(over / 28))}s`);
        k.classList.add('is-marquee');
      }
    });
  }

  // One of the given pictures at random, among the (nearly) square ones: width / height within SQUARE_TOLERANCE of 1.
  // Resolves to '' when none is square (the caller keeps its default picture).
  const SQUARE_TOLERANCE = 0.12;
  function pickSquareArt(urls){
    const probe = url => new Promise(resolve => {
      const im = new Image();
      const done = ok => { clearTimeout(t); resolve(ok ? url : ''); };
      const t = setTimeout(() => done(false), 2500);
      im.onload = () => done(im.naturalWidth > 0 && im.naturalHeight > 0 && Math.abs(im.naturalWidth / im.naturalHeight - 1) <= SQUARE_TOLERANCE);
      im.onerror = () => done(false);
      im.src = url;
    });
    return Promise.all(urls.map(probe)).then(list => {
      const square = list.filter(Boolean);
      return square.length ? square[Math.floor(Math.random() * square.length)] : '';
    });
  }

  // A section caption. Collapsible ones are a button with a chevron (same glyph as the Queue's blocks) that folds the body.
  const folded = new Set();   // captions folded this session
  const ICON_CHEV = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  function sectionTitle(text, collapsible, body){
    if(!collapsible) return h('h3', {class: 'detail-section-title', text});
    const btn = h('button', {type: 'button', class: 'detail-section-toggle'},
      h('span', {class: 'detail-section-chevron', 'aria-hidden': 'true', html: ICON_CHEV}), h('span', {text}));
    const title = h('h3', {class: 'detail-section-title detail-section-title--toggle'}, btn);
    const paint = () => {
      const closed = folded.has(text);
      title.classList.toggle('is-folded', closed);
      btn.setAttribute('aria-expanded', String(!closed));
      body.hidden = closed;
    };
    btn.addEventListener('click', () => { if(folded.has(text)) folded.delete(text); else folded.add(text); paint(); });
    paint();
    return title;
  }

  // The play control: the standard (square) play button, centred, with its small buttons on each side
  // (m.playTray.left / .right: {title, icon, onClick}). Always open; pressing play runs onPlay at once.
  function buildPlayTray(t, ctx){
    const mk = a => {
      const b = GM.ui.iconButton({icon: a.icon, size: 'sm', title: a.title, class: 'player-control detail-action'});
      b.setAttribute('aria-label', a.title);
      b.addEventListener('click', () => a.onClick(ctx));
      return b;
    };
    const left = h('div', {class: 'detail-tray-side detail-tray-side--left'}, ...(t.left || []).map(mk));
    const right = h('div', {class: 'detail-tray-side detail-tray-side--right'}, ...(t.right || []).map(mk));
    // The standard play button: the square one of the mini player and the transport rows.
    const tpl = document.createElement('template');
    tpl.innerHTML = GM.controls.playPauseButtonHTML({extraClass: 'detail-tray-play'}).trim();
    const play = tpl.content.firstElementChild;
    play.title = t.playTitle || 'Clear the queue and play';
    const row = h('div', {class: 'detail-tray is-open'}, left, play, right);
    play.addEventListener('click', () => t.onPlay(ctx));
    return row;
  }

  function paint(){
    const {provider, data, kind, ref} = cur;
    const ctx = makeCtx();
    const m = provider.model(data, ctx);
    setKicker(provider.label || kind, m.title);   // "Album: Thriller (1983)", "Artist: Michael Jackson"
    const scrollTop = els.body.scrollTop;
    els.body.innerHTML = '';

    // Desktop: two columns. LEFT (.detail-side): cover, heart + rating, genre pills, buttons, side sections.
    // RIGHT (.detail-info): title, subtitle, facts, sections. Phone: both wrappers vanish (display: contents) and
    // the children stack in the order set by `order` in shell.css, so the phone layout is one column as before.
    const hero = h('div', {class: 'detail-hero'});
    const side = h('div', {class: 'detail-side'});
    let artFrame = null;
    const info = h('div', {class: 'detail-info'});
    els.backdrop.style.setProperty('--detail-art', m.art && m.art.src ? `url("${m.art.src}")` : 'none');
    els.backdrop.classList.toggle('has-art', !!(m.art && m.art.src));
    els.backdrop.classList.remove('has-fanart');
    if(m.art && m.art.src){
      const img = h('img', {class: 'detail-art-img', src: m.art.src, alt: m.art.alt || '', draggable: 'false'});
      img.addEventListener('error', () => {
        if(m.art.fallback && img.dataset.fallback !== '1'){   // e.g. no artist picture: use an album cover instead
          img.dataset.fallback = '1';
          els.backdrop.style.setProperty('--detail-art', `url("${m.art.fallback}")`);
          img.src = m.art.fallback;
          return;
        }
        hero.classList.add('no-art'); img.remove();
        els.backdrop.classList.remove('has-art');
      });
      // m.art.candidates (the artist's folder pictures): one at random, among the square ones. The picture waits (invisible)
      // until the choice is made; a screen that is repainted in place keeps its pick.
      if(m.art.candidates && m.art.candidates.length){
        const reveal = () => { img.style.opacity = ''; };
        img.style.opacity = '0'; img.style.transition = 'opacity .25s ease';
        const apply = src => {
          if(src && src !== img.getAttribute('src')) img.src = src;      // the frame only; the background has its own pick (m.backdropPool)
          if(img.complete) reveal(); else img.addEventListener('load', reveal, {once: true});
        };
        if(cur && cur.artPick !== undefined) apply(cur.artPick);
        else { const mine = cur; pickSquareArt(m.art.candidates).then(src => { if(mine) mine.artPick = src || ''; apply(src); }); }
        setTimeout(reveal, 2500);                                  // never leave the frame empty
      }
      const frame = h('div', {class: 'detail-art'}, img, h('span', {class: 'detail-art-fallback', 'aria-hidden': 'true', html: GM.ui.glyph('note')}));
      artFrame = frame;
      if(m.favorite || m.rating) frame.append(artControls(m));
      if(m.layout !== 'stack' && m.onFrame) m.onFrame(frame, ctx);   // stack layout calls it after the re-ordering
      side.append(frame);
    } else {
      hero.classList.add('no-art');
      artFrame = h('div', {class: 'detail-art'}, h('span', {class: 'detail-art-fallback', 'aria-hidden': 'true', html: GM.ui.glyph('note')}));
      side.append(artFrame);
    }

    // Optional pictures (artist screen: from the artist's folder in the library). Each one is used only once it has
    // loaded, so a missing or broken file leaves the screen exactly as it is without them.
    //   m.backdrop {src}: replaces the blurred cover bloom with a sharper wide picture.
        //   m.logo     {src, alt}: shown instead of the title text (the text stays for screen readers).
    if(m.backdrop && m.backdrop.src){
      const probe = new Image();
      probe.onload = () => {
        if(!hero.isConnected) return;
        els.backdrop.style.setProperty('--detail-art', `url("${m.backdrop.src}")`);
        els.backdrop.classList.add('has-art', 'has-fanart');
      };
      probe.src = m.backdrop.src;
    }
    // m.backdropPool: pictures (or a promise of them) the screen's background is picked from at random, independent of the picture in the
    // frame (the artist's folder pictures, never the logo or banner). The pick is kept while the screen is repainted in place. A wide
    // picture is drawn sharp like a fanart; any other keeps the soft bloom. Without a pool the background stays the frame's cover.
    if(m.backdropPool){
      const mine = cur;
      const show = src => {
        if(!src) return;
        const probe = new Image();
        probe.onload = () => {
          if(!hero.isConnected) return;
          els.backdrop.style.setProperty('--detail-art', `url("${src}")`);
          els.backdrop.classList.add('has-art');
          els.backdrop.classList.toggle('has-fanart', probe.naturalWidth / Math.max(1, probe.naturalHeight) >= 1.3);
        };
        probe.src = src;
      };
      if(mine && mine.bgPick !== undefined) show(mine.bgPick);
      else Promise.resolve(m.backdropPool).then(list => {
        const pool = (list || []).filter(Boolean);
        const src = pool.length ? pool[Math.floor(Math.random() * pool.length)] : '';
        if(mine) mine.bgPick = src;
        show(src);
      }).catch(() => {});
    }
    if(m.logo && m.logo.src){
      const logo = h('img', {class: 'detail-logo', src: m.logo.src, alt: m.logo.alt || '', draggable: 'false', hidden: ''});
      logo.addEventListener('load', () => { logo.hidden = false; info.classList.add('has-logo'); });
      logo.addEventListener('error', () => logo.remove());
      info.append(logo);
    }
    info.append(h('h2', {class: 'detail-title' + (m.titleTone ? ' detail-title--' + m.titleTone : ''), text: m.title || ''}));
    if(m.subtitleHTML) info.append(h('div', {class: 'detail-subtitle', html: m.subtitleHTML}));
    else if(m.subtitle) info.append(h('div', {class: 'detail-subtitle', text: m.subtitle}));
    if(m.metaLine) info.append(h('div', {class: 'detail-subtitle detail-subtitle--meta', text: m.metaLine}));

    if((m.favorite || m.rating) && !(m.art && m.art.src)){   // with a picture, the heart and stars sit on it (artControls)
      const row = h('div', {class: 'detail-annot'});
      if(m.favorite) row.insertAdjacentHTML('beforeend', GM.controls.favoriteButtonHTML({starred: !!m.favorite.starred, extraClass: 'detail-fav'}));
      if(m.rating)   row.append(GM.controls.ratingPicker({rating: m.rating.value || 0, onChange: m.rating.onChange, extraClass: 'detail-rating'}));
      row.addEventListener('click', async e => {
        const fav = e.target.closest('.p-favorite');
        if(fav && m.favorite){
          const next = fav.getAttribute('aria-pressed') !== 'true';
          GM.controls.setFavoriteState(fav, next);
          try{ await m.favorite.onChange(next); }
          catch(err){ GM.controls.setFavoriteState(fav, !next); GM.ui.toast("Couldn't update the favourite.", {kind: 'error'}); }
        }
      });
      side.append(row);
    }

    const chipsAsSection = !!m.chipsSection;   // the genres as a collapsible "Genres" section placed after the buttons
    if(m.chips && m.chips.length && !chipsAsSection) side.insertAdjacentHTML('beforeend', chipsHTML(m.chips));

    if(m.playTray){
      const bar = h('div', {class: 'detail-actions detail-actions--tray'});
      bar.append(buildPlayTray(m.playTray, makeCtx()));
      if(artFrame) artFrame.append(bar); else side.append(bar);
    } else if(m.play || (m.actions && m.actions.length)){
      const bar = h('div', {class: 'detail-actions'});
      if(m.play) bar.append(GM.controls.playActions(m.play));
      (m.actions || []).forEach(a => {
        // The same small glyph button as the player's transport (.ui-icon-btn--sm); the title is tooltip + label.
        const b = GM.ui.iconButton({icon: a.icon, size: 'sm', title: a.title, class: 'player-control detail-action', onClick: () => a.onClick(makeCtx())});
        b.setAttribute('aria-label', a.title);
        bar.append(b);
      });
      if(artFrame) artFrame.append(bar); else side.append(bar);
    }

    if(m.facts && m.facts.length){
      info.insertAdjacentHTML('beforeend',
        `<dl class="detail-facts">${m.facts.filter(f => f[1] !== '' && f[1] != null).map(([k, v]) =>
          `<div><dt>${esc(k)}</dt><dd>${esc(String(v))}</dd></div>`).join('')}</dl>`);
    }

    if(chipsAsSection && m.chips && m.chips.length){
      const sec = h('section', {class: 'detail-section detail-side-section detail-genres-section'});
      const content = h('div', {class: 'detail-section-body', html: chipsHTML(m.chips)});
      sec.append(sectionTitle('Genres', true, content), content);
      side.append(sec);
    }

    (m.sections || []).forEach(s => {
      const sec = h('section', {class: 'detail-section' + (s.side ? ' detail-side-section' : '') + (s.className ? ' ' + s.className : '')});
      const content = h('div', {class: 'detail-section-body'});
      if(s.title){
        const heading = sectionTitle(s.title, !!s.collapsible, content);
        if(s.className && s.className.split(/\s+/).includes('detail-albums-section') && m.albumTrackCount){
          heading.append(h('span', {class: 'detail-section-count', text: m.albumTrackCount}));
        }
        sec.append(heading);
      }
      sec.append(content);
      (s.side ? side : info).append(sec);
      s.render(content, makeCtx());
    });

    if(m.titleTone) hero.classList.add('detail-hero--' + m.titleTone);
    if(m.layout === 'stack'){
      // One centred column, top to bottom: logo (or the name as text), picture, buttons, genres, facts, counter, sections.
      // The pieces above were built into the two columns; they are only re-ordered here.
      const pick = (root, sel) => root.querySelector(sel);
      const loc = m.locationLine ? h('div', {class: 'detail-location', text: m.locationLine}) : null;   // "From France, Bordeaux"
      const sideSecs = [...side.querySelectorAll(':scope > .detail-section')];
      const genres = sideSecs.find(x => x.classList.contains('detail-genres-section'));
      // Order: (title, kept for screen readers only) picture, location line, caption lines (an album's artist and label),
      // buttons, genres, then the sections.
      const parts = [pick(info, '.detail-title'), pick(side, '.detail-art'), loc, ...info.querySelectorAll(':scope > .detail-subtitle'),
        pick(side, ':scope > .detail-actions'), pick(side, ':scope > .detail-chips'), genres].filter(Boolean);
      const secs = [...info.querySelectorAll(':scope > .detail-section'), ...sideSecs.filter(x => x !== genres)];
      info.replaceChildren(...parts, ...secs);
      info.classList.add('detail-stack');
      hero.classList.add('detail-hero--stack');
      hero.append(info);
      const frame = info.querySelector('.detail-art');
      if(frame && m.onFrame) m.onFrame(frame, makeCtx());
    } else {
      hero.append(side, info);
    }
    els.body.append(hero);
    if(m.below && m.below.length){
      const below = h('div', {class: 'detail-below'});
      m.below.forEach(s => {
        const sec = h('section', {class: 'detail-section' + (s.className ? ' ' + s.className : '')});
        if(s.title) sec.append(h('h3', {class: 'detail-section-title', text: s.title}));
        const content = h('div', {class: 'detail-section-body'});
        sec.append(content);
        below.append(sec);
        s.render(content, makeCtx());
      });
      els.body.append(below);
    }
    // A real element (not just padding) that keeps the last rows scrollable clear of the floating player dock
    // and tab bar; its height comes from --detail-bottom-inset (measured, see syncInsets) with a CSS floor.
    els.body.append(h('div', {class: 'detail-bottom-spacer', 'aria-hidden': 'true'}));
    els.body.scrollTop = scrollTop;
    root.dataset.kind = kind;
    syncInsets();
    setTimeout(syncInsets, 400);   // the dock slides in with a transition; measure again once it settles
    if(GM.player) GM.player.refresh();   // play buttons rendered by sections pick up the playing state
  }

  function makeCtx(){
    return {
      kind: cur.kind, ref: cur.ref, data: cur.data,
      close: () => api.close(),
      closeAll: () => api.closeAll(),
      // Re-fetches (the provider's data may have changed, e.g. a rating) and repaints in place.
      refresh: async () => {
        const seq = cur && cur.token;
        const data = await cur.provider.load(cur.ref);
        if(!cur || cur.token !== seq) return;
        cur.data = data;
        paint();
      },
    };
  }

  // ---- Entity links --------------------------------------------------------------------------
  // Any caption that names an artist or an album is rendered with these helpers, so it opens that object's
  // detail screen. They return HTML strings (escaped); one delegated listener below handles every click,
  // so nothing needs wiring after rendering. A link never triggers the row / card / bar it sits in.
  const L = GM.entityLink = {
    artist(name, id){
      if(!name) return '';
      return `<span class="entity-link" role="link" tabindex="0" data-link="artist" data-name="${esc(name)}" data-id="${esc(id || '')}">${esc(name)}</span>`;
    },
    album(album, albumArtist, label){
      if(!album) return '';
      return `<span class="entity-link" role="link" tabindex="0" data-link="album" data-name="${esc(album)}" data-artist="${esc(albumArtist || '')}">${esc(label || GM.albumName(album))}</span>`;
    },
    // Track conveniences. The id follows whichever artist the name matches (album artist or track artist).
    trackArtist(t, name){
      name = name || t.artist || '';
      return L.artist(name, name === t.album_artist ? t.album_artist_id : t.artist_id);
    },
    trackAlbum(t, label){ return L.album(t.album, t.album_artist || '', label); },
    // The same genre as the stats pills in the Queue tab (filter-pill, teal), and also a link: it opens the Albums tab with
    // that genre selected. Used by the Queue frame, the artist and album details and the player's sheet.
    genrePill(name){
      if(!name) return '';
      return `<span class="filter-pill filter-pill--genre stat-pill entity-link" role="link" tabindex="0" data-link="genre" data-name="${esc(name)}" title="Show albums in this genre"><span class="filter-pill-value">${esc(name)}</span></span>`;
    },
    // A genre chip that is also a link (tables and cards).
    genre(name){
      if(!name) return '';
      return GM.ui.chip(name, 'chip-clickable entity-link', `role="link" tabindex="0" data-link="genre" data-name="${esc(name)}" title="Show albums in this genre"`);
    },
  };

  function followLink(el){
    // Overlays that sit above the detail layer (queue drawer, track drawer) and the phone's Now Playing sheet step aside.
    const over = el.closest('.ui-drawer-overlay, .modal-overlay');
    if(over){ const x = over.querySelector('.modal-close'); if(x) x.click(); }
    if(typeof window.collapseNowPlaying === 'function') window.collapseNowPlaying();
    if(el.dataset.link === 'genre'){ api.closeAll(); GM.filters.showGenreInAlbums(el.dataset.name); return; }
    if(el.dataset.link === 'artist') api.open('artist', {artist: el.dataset.name, artistId: el.dataset.id || ''});
    else api.open('album', {album: el.dataset.name, artist: el.dataset.artist || ''});
  }
  document.addEventListener('click', e => {
    const el = e.target.closest && e.target.closest('.entity-link');
    if(!el) return;
    e.preventDefault(); e.stopPropagation();   // capture phase: the surrounding row / card never sees this click
    followLink(el);
  }, true);
  document.addEventListener('keydown', e => {
    if(e.key !== 'Enter') return;
    const el = e.target.closest && e.target.closest('.entity-link');
    if(!el) return;
    e.preventDefault(); e.stopPropagation();
    followLink(el);
  }, true);

  const api = GM.detail = {
    register(kind, provider){
      if(!kind || !provider || typeof provider.load !== 'function' || typeof provider.model !== 'function')
        throw new Error(`GM.detail.register("${kind}"): provider needs load() and model()`);
      providers.set(kind, provider);
    },
    has: kind => providers.has(kind),
    current: () => cur ? {kind: cur.kind, ref: cur.ref} : null,
    // A picture frame's logo (bottom left): wide wordmarks keep 30px, the squarer the logo the taller (so wider) it is drawn: constant-area
    // curve h = 60 / sqrt(aspect), clamped 30..64px. Call once the image has loaded.
    fitLogo: img => {
      if(!img.naturalWidth || !img.naturalHeight) return;
      img.style.setProperty('--logo-h', Math.round(Math.max(30, Math.min(64, 60 / Math.sqrt(img.naturalWidth / img.naturalHeight)))) + 'px');
    },

    async open(kind, ref, opts = {}){
      const provider = providers.get(kind);
      if(!provider){ GM.ui.toast('That details screen is not available yet.'); return; }
      // Opening a details screen replaces any other active overlay/detail screen rather than stacking over it.
      // The Queue drawer is mutually exclusive with details as well.
      // opts.replace: the same screen swaps to another object in place (the details lock following the playing track): no
      // new history entry, the stack and the open drawer state are left alone.
      const keep = opts.fromStack || opts.fromHistory || opts.replace;
      if(!keep){
        if(GM.queueTray?.isOpen?.()) GM.queueTray.close();
        if(cur){
          closeLocal();
          if(ownEntry()){ try{ history.replaceState(null, ''); }catch(_){} }
        }
        stack.length = 0;
      }
      build();
      const token = ++openSeq;
      if(!cur) returnFocusEl = document.activeElement;
      if(leaveTimer){ clearTimeout(leaveTimer); leaveTimer = 0; root.classList.remove('is-leaving'); }   // reopened while folding away
      els.back.classList.remove('is-turned');
      cur = {kind, ref, provider, data: null, token};
      if(!keep) pushEntry();
      else if(opts.replace && ownEntry()){ try{ history.replaceState({gmChain: chainNow()}, ''); }catch(_){} }
      setKicker(provider.label || kind);
      els.body.innerHTML = '<div class="detail-status">Loading…</div>';
      els.backdrop.classList.remove('has-art');
      root.dataset.kind = kind;
      syncInsets();
      root.classList.add('show');
      GM.ui.scrollLock.on('detail-screen');
      els.back.focus({preventScroll: true});
      try{
        const data = await provider.load(ref);
        if(!cur || cur.token !== token) return;   // superseded or closed while loading
        cur.data = data;
        paint();
        if(opts.scrollTop) els.body.scrollTop = opts.scrollTop;   // coming Back: land where the user left off
      }catch(err){
        if(!cur || cur.token !== token) return;
        console.warn(`Could not load ${kind} details:`, err);
        els.body.innerHTML = GM.ui.emptyState(GM.ui.glyph('warning'), `Couldn't load these details.`);
      }
    },

    // One step back: the previous screen if there is one, otherwise hide. With a history entry this is the browser's
    // Back (the popstate handler below shows the previous screen); without one (a ref the browser could not store) it
    // steps through the app's own stack.
    close(){
      if(!root || !cur) return;
      if(ownEntry()){
        const token = cur.token;
        history.back();
        setTimeout(() => { if(cur && cur.token === token) stepBack(); }, 500);   // no earlier entry to go back to: do it here
        return;
      }
      stepBack();
    },

    // Hide it and forget the screens (tab keybinds, route changes, "Show in Library"). The entry that was showing a
    // screen becomes an ordinary one, so Back does not land on an empty page.
    closeAll(){
      closeLocal();
      if(ownEntry()){ try{ history.replaceState(null, ''); }catch(_){} }
    },
  };

  function stepBack(){
    const prev = stack.pop();
    if(prev){ api.open(prev.kind, prev.ref, {fromStack: true, scrollTop: prev.scrollTop}); return; }
    api.closeAll();
  }

  // Back / Forward in the browser: show the screens the entry describes, or hide them on an ordinary entry.
  window.addEventListener('popstate', e => {
    const chain = e.state && Array.isArray(e.state.gmChain) ? e.state.gmChain : null;
    if(chain && chain.length){ applyChain(chain); return; }
    remember();
    closeLocal();
  });
  // A reload on a detail entry shows its screen again.
  window.addEventListener('load', () => { if(ownEntry() && !cur) applyChain(history.state.gmChain); });

  // Leaving the section (tab click, hash change, Show in Library…) must never leave the screen covering it.
  // (Going Back or Forward onto a detail entry also changes the hash when the entry was made in another section: that
  // entry shows its screen, so it is left alone.)
  window.addEventListener('hashchange', () => { if(!ownEntry()) api.closeAll(); });
})();
