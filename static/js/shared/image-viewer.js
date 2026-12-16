// Full-screen picture viewer.   GM.imageViewer.open({images, index, title?})
//   images: [{src, alt?}] (or plain URL strings), index: the one to show first, title: a caption (the artist's name, the album).
// Fills the window. With several pictures: chevrons left / right (the buttons, and the Left / Right arrow keys, which also wrap
// round; Home / End jump to the ends) and a "3 / 12" counter. Esc, the close button, or a click on the dark background closes it.
// The keys are taken in the capture phase so the player's Left / Right (seek) and Esc (close the screen underneath) never also
// fire. Used by the artist screen (pictures, the main picture) and the album screen (the cover).
(function(){
  const GM = window.GM = window.GM || {};
  const h = GM.h;
  const CHEV_L = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  const CHEV_R = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
  const X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  let active = null;                                   // one viewer at a time

  function open(opts){
    if(active) active.close();
    const list = (opts.images || []).map(i => typeof i === 'string' ? {src: i} : i).filter(i => i && i.src);
    if(!list.length) return;
    let idx = Math.max(0, Math.min(list.length - 1, opts.index || 0));
    const many = list.length > 1;
    const returnTo = document.activeElement;

    const img = h('img', {class: 'image-viewer-img', alt: '', draggable: 'false'});
    const count = h('div', {class: 'image-viewer-count'});
    const cap = h('div', {class: 'image-viewer-caption', text: opts.title || ''});
    const closeBtn = h('button', {type: 'button', class: 'art-lightbox-close', title: 'Close', 'aria-label': 'Close picture', html: X});
    const prev = many ? h('button', {type: 'button', class: 'image-viewer-nav image-viewer-nav--prev', title: 'Previous picture', 'aria-label': 'Previous picture', html: CHEV_L}) : null;
    const next = many ? h('button', {type: 'button', class: 'image-viewer-nav image-viewer-nav--next', title: 'Next picture', 'aria-label': 'Next picture', html: CHEV_R}) : null;
    const stage = h('div', {class: 'image-viewer-stage'}, img);
    const root = h('div', {class: 'art-lightbox image-viewer show', role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title || 'Picture'}, stage, closeBtn);
    if(prev) root.append(prev, next);
    root.append(cap, count);

    function show(i){
      idx = (i + list.length) % list.length;
      img.src = list[idx].src;
      img.alt = list[idx].alt || opts.title || '';
      count.textContent = many ? `${idx + 1} / ${list.length}` : '';
      cap.hidden = !opts.title;
      if(many){                                         // warm the neighbours so the next press is instant
        [idx - 1, idx + 1].forEach(j => { const n = list[(j + list.length) % list.length]; if(n) new Image().src = n.src; });
      }
    }
    function close(){
      if(active !== api) return;
      active = null;
      window.removeEventListener('keydown', onKey, true);
      root.remove();
      if(GM.ui && GM.ui.scrollLock) GM.ui.scrollLock.off('image-viewer');
      if(returnTo && document.contains(returnTo)) try{ returnTo.focus({preventScroll: true}); }catch(_){}
    }
    function onKey(e){
      if(e.ctrlKey || e.altKey || e.metaKey) return;
      let used = true;
      if(e.key === 'Escape') close();
      else if(e.key === 'ArrowLeft' && many) show(idx - 1);
      else if(e.key === 'ArrowRight' && many) show(idx + 1);
      else if(e.key === 'Home' && many) show(0);
      else if(e.key === 'End' && many) show(list.length - 1);
      else used = false;
      if(used){ e.preventDefault(); e.stopImmediatePropagation(); }
    }
    closeBtn.addEventListener('click', e => { e.stopPropagation(); close(); });
    if(prev){ prev.addEventListener('click', e => { e.stopPropagation(); show(idx - 1); }); next.addEventListener('click', e => { e.stopPropagation(); show(idx + 1); }); }
    root.addEventListener('click', e => { if(e.target === root || e.target === stage) close(); });   // the dark background, not the picture
    window.addEventListener('keydown', onKey, true);
    document.body.append(root);
    if(GM.ui && GM.ui.scrollLock) GM.ui.scrollLock.on('image-viewer');
    show(idx);
    (closeBtn).focus({preventScroll: true});
    const api = active = {close};
  }

  // A details screen's picture frame opens the viewer when its picture is clicked (not on a touch screen, where the first tap
  // reveals the frame's controls). `pick(img)` returns {images, index, title} for the picture now showing.
  function zoomable(frame, pick){
    frame.classList.add('is-zoomable');
    frame.addEventListener('click', e => {
      const img = e.target.closest && e.target.closest('.detail-art-img');
      if(!img || window.matchMedia('(hover: none)').matches) return;
      const o = pick(img);
      if(o) open(o);
    });
  }

  GM.imageViewer = {open, zoomable, isOpen: () => !!active, close: () => { if(active) active.close(); }};
})();
