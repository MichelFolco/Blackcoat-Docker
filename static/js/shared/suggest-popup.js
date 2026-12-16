// static/js/shared/suggest-popup.js
// The mechanics of the filter search popup, shared by the Library (js/filter-bar.js) and the Albums tab
// (views/_shared.js createFilterField): row bookkeeping for keyboard navigation, aria, open / close, request
// sequencing, debounce, positioning, match highlighting and the keyboard + pointer handling. What the popup
// SHOWS (sections, rows, picking) stays with each caller.
//
//   const sp = GM.suggestPopup.create({input, popup, place});
//   sp.reset();                       start a render: forget the previous rows
//   const idx = sp.add(entry);        register one keyboard stop (a row, a category header, the Back button); returns data-idx
//   sp.show(html);                    put the markup in, mark the popup open, position it
//   sp.close();                       hide, forget in-flight requests
//   sp.setIndex(i);                   highlight a stop (wraps), keeps aria-activedescendant current
//   const seq = sp.nextSeq(); ... if(sp.stale(seq)) return;     drop responses that arrive late
//   sp.schedule(fn, ms);              debounce
//   sp.bind({open, pick, back, expand, enterIdle, close, key});  wire the popup's clicks and the input's keys
//   GM.suggestPopup.highlight(name, q)  escaped HTML with the matched part in <mark>
//   GM.suggestPopup.placeFixed(popup, box, ribbon)               the fixed placement under the search box / ribbon
(function(){
  window.GM = window.GM || {};
  const esc = s => GM.escapeHtml(String(s));
  const isPhone = () => window.matchMedia('(max-width: 700px)').matches;

  function highlight(name, q){
    const i = q ? GM.fold(name).indexOf(GM.fold(q)) : -1;
    if(i < 0) return esc(name);
    return esc(name.slice(0, i)) + '<mark>' + esc(name.slice(i, i + q.length)) + '</mark>' + esc(name.slice(i + q.length));
  }

  // position:fixed (a sticky toolbar's scroll container cannot clip it), placed from the search box's rectangle, below
  // the pill ribbon when there is one, and no taller than the space left above the keyboard / phone tab bar.
  function placeFixed(popup, box, ribbon){
    const r = box.getBoundingClientRect();
    const vv = window.visualViewport;
    const bottomEdge = vv ? vv.offsetTop + vv.height : window.innerHeight;
    const reserve = isPhone() ? 64 : 16;
    const anchorBottom = (ribbon && !ribbon.hidden) ? ribbon.getBoundingClientRect().bottom : r.bottom;
    popup.style.left = r.left + 'px';
    popup.style.width = Math.min(r.width, 640) + 'px';
    popup.style.top = (anchorBottom + 6) + 'px';
    popup.style.maxHeight = Math.max(160, bottomEdge - anchorBottom - 6 - reserve) + 'px';
  }

  function create({ input, popup, place }){
    const sp = {
      flat: [], index: -1, open: false, seq: 0, timer: null,

      reset(){ sp.flat = []; sp.index = -1; },
      add(entry){ return sp.flat.push(entry) - 1; },
      nextSeq(){ return ++sp.seq; },
      stale(seq){ return seq !== sp.seq || !sp.open; },
      schedule(fn, ms = 120){ clearTimeout(sp.timer); sp.timer = setTimeout(fn, ms); },
      entryAt(el){ return el ? sp.flat[Number(el.dataset.idx)] : undefined; },

      reposition(){ if(sp.open && place) place(popup); },

      show(html){
        popup.innerHTML = html;
        sp.index = -1;
        sp.open = true;
        input.removeAttribute('aria-activedescendant');
        popup.classList.add('show');
        input.setAttribute('aria-expanded', 'true');
        sp.reposition();
      },

      close(){
        sp.open = false;
        sp.index = -1;
        clearTimeout(sp.timer);
        sp.seq++;                          // ignore anything still in flight
        popup.classList.remove('show');
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
      },

      setIndex(i){
        const n = sp.flat.length;
        if(!n) return;
        sp.index = ((i % n) + n) % n;
        popup.querySelectorAll('[data-idx]').forEach(el => {   // rows, category headers and the Back button
          const on = Number(el.dataset.idx) === sp.index;
          el.classList.toggle('is-active', on);
          if(on){
            if(el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
            input.setAttribute('aria-activedescendant', el.id);
          }
        });
      },

      bind(h){
        // Keep focus in the search box while the popup is used (mousedown would blur it).
        popup.addEventListener('mousedown', e => e.preventDefault());
        popup.addEventListener('click', e => {
          if(e.target.closest('[data-back]')){ h.back(); return; }
          const header = e.target.closest('[data-expand]');
          if(header){ h.expand(header.dataset.expand); return; }
          const el = e.target.closest('.suggest-item');
          if(el) h.pick(sp.entryAt(el), e);
        });
        popup.addEventListener('mousemove', e => {
          const el = e.target.closest('[data-idx]');
          if(el && Number(el.dataset.idx) !== sp.index) sp.setIndex(Number(el.dataset.idx));
        });
        input.addEventListener('keydown', e => {
          // Ctrl/Alt/Meta + arrow belongs to the keybind layer (e.g. "Navigate to last screen"), not to the popup.
          if((e.ctrlKey || e.altKey || e.metaKey) && e.key.startsWith('Arrow')) return;
          if(e.key === 'ArrowDown' || e.key === 'ArrowRight'){
            e.preventDefault();
            if(!sp.open) h.open(); else sp.setIndex(sp.index + 1);
          } else if(e.key === 'ArrowUp' || e.key === 'ArrowLeft'){
            e.preventDefault();
            if(sp.open) sp.setIndex(sp.index < 0 ? sp.flat.length - 1 : sp.index - 1);
          } else if(e.key === 'Enter'){
            if(sp.open && sp.index >= 0){ e.preventDefault(); h.pick(sp.flat[sp.index], e); }
            else h.enterIdle();              // the text filter is already applied live
          } else if(e.key === 'Escape'){
            h.close();
          } else if(h.key){
            h.key(e);
          }
        });
      },
    };
    return sp;
  }

  GM.suggestPopup = { create, highlight, placeFixed };
})();
