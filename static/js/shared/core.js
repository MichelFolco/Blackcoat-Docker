// Shared foundation for every section of the app.
//
// Loaded FIRST, as a classic script, so it works from both worlds:
//   - the classic scripts that make up the Blackcoat (they call GM.* directly), and
//   - the ES-module views under /assets/views/ (they use window.GM — modules can't see the
//     classic scripts' top-level `let`/`const`, but they can see this one namespace).
// Everything a new section needs that isn't visual lives under GM: escaping, formatting,
// the API client, breakpoints. Visual building blocks live in shared/ui.js.
(function(){
  const GM = window.GM = window.GM || {};

  // Adds this page's asset version (the ?v= on this very script's URL, put there by the server) to a /assets/ URL, so
  // a view or stylesheet loaded later is cached like the rest of the page. Every load of the same file must go
  // through here, or the browser holds two copies (two instances of a module). Without a version: the URL as given.
  GM.assetUrl = (function(){
    let v = '';
    try{
      const s = document.currentScript;
      if(s && s.src) v = new URL(s.src).searchParams.get('v') || '';
    } catch(_){}
    return path => (v && String(path).startsWith('/assets/') && !String(path).includes('?')) ? `${path}?v=${v}` : path;
  })();

  // The app's logo is /assets/logo.png, and it is also the Close button of every details screen. If the file is missing
  // the page must not show a broken-image icon there: an inline amber tag mark (the Library's icon) stands in, and
  // logos made later use it at once instead of asking for the missing file again.
  const LOGO_FALLBACK = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#e8a33d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.6" fill="#e8a33d" stroke="none"/></svg>');
  let logoMissing = false;
  GM.logoFallback = img => {
    logoMissing = true;
    if(img.getAttribute('src') !== LOGO_FALLBACK) img.setAttribute('src', LOGO_FALLBACK);
  };
  GM.logoSrc = () => logoMissing ? LOGO_FALLBACK : GM.assetUrl('/assets/logo.png');
  document.querySelectorAll('img.app-logo').forEach(img => {
    if(img.complete && img.naturalWidth === 0 && img.getAttribute('src') !== LOGO_FALLBACK) GM.logoFallback(img);   // it failed before this ran
    else img.addEventListener('error', () => GM.logoFallback(img), {once: true});
  });

  // Keep in sync with the media queries in css/*.css (queries can't read CSS variables).
  GM.bp = { tablet: 700, phone: 560 };
  GM.isMobile = () => window.matchMedia(`(max-width: ${GM.bp.tablet}px)`).matches;

  // Display title for a track: "03 - Name". One helper so the table, player and shared track list
  // can't drift apart. track_no is 0 when the tag is missing, in which case the bare title is shown.
  GM.trackTitle = function trackTitle(t){
    const name = (t && t.track) || '';
    const no = t && Number(t.track_no) > 0 ? String(t.track_no).padStart(2, '0') : '';
    return no && name ? `${no} - ${name}` : name;
  };

  // An album name as it is shown: without its pressing. "Discovery (2001 UK Pressing)", "Discovery [1st Pressing]" and "Discovery -
  // Japanese Pressing" read "Discovery"; "(1st Pressing, Remastered)" keeps "(Remastered)"; other edition words stay. The stored
  // name, and everything that looks an album up by it, is untouched. Twin: app/display_names.py (same cases, tools/fixtures).
  const PRESSING = /\b(?:re-?)?pressings?\b/i;
  const PRESSING_GROUP = /\s*[(\[{]([^)\]}]*)[)\]}]/g;
  const PRESSING_TRAILING = /\s+[-\u2013\u2014:]\s*(?:[^-\u2013\u2014:()\[\]]{0,40}\s)?(?:re-?)?pressings?\s*$/i;
  GM.albumName = function albumName(name){
    const text = name || '';
    if(!PRESSING.test(text)) return text;
    let out = text.replace(PRESSING_GROUP, (whole, inner) => {
      if(!PRESSING.test(inner)) return whole;
      const kept = inner.split(/[,;/]/).map(p => p.trim()).filter(p => p && !PRESSING.test(p));
      if(!kept.length) return '';
      const open = whole.trimStart()[0];
      return ` ${open}${kept.join(', ')}${{'(': ')', '[': ']', '{': '}'}[open]}`;
    });
    out = out.replace(PRESSING_TRAILING, '').replace(/\s{2,}/g, ' ').trim();
    return out || text;
  };

  // "Album (yyyy)" caption; just the album when the year is unknown, '' when there is no album.
  GM.albumLabel = function albumLabel(t){
    const al = GM.albumName((t && t.album) || '');
    return al && t && t.year ? `${al} (${t.year})` : al;
  };

  // Artist line for the player. Follows the album artist, except on compilations: "Various Artists" says
  // nothing about the song, so those fall back to the track's own artist.
  const VARIOUS = new Set(['various artists', 'various artist', 'various', 'v.a.', 'v/a', 'va']);
  GM.displayArtist = function displayArtist(t){
    const aa = ((t && t.album_artist) || '').trim();
    if(aa && !VARIOUS.has(aa.toLowerCase())) return aa;
    return (t && t.artist) || aa;
  };

  GM.escapeHtml = function escapeHtml(s){
    return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  };

  // Case- and accent-insensitive form for typed search text: "Beyoncé" -> "beyonce". Same idea as _fold() in
  // navidrome_reader.py. NFD splits é into e + a combining mark; the regex drops the marks (length is kept for
  // precomposed letters, so indexOf on folded text still lines up with the original for <mark> highlighting).
  GM.fold = function fold(s){
    return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  };

  GM.fmt = {
    // 245 -> "4:05"
    duration(sec){
      if(!isFinite(sec) || sec < 0) return '0:00';
      const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
      return `${m}:${String(s).padStart(2, '0')}`;
    },
    plural(n, one, many){ return `${n} ${n === 1 ? one : (many || one + 's')}`; },
  };

  // Tiny element builder:  GM.h('button', {class:'ui-btn', onclick: fn, title:'x'}, 'Label', childNode)
  GM.h = function h(tag, props, ...children){
    const el = document.createElement(tag);
    for(const [k, v] of Object.entries(props || {})){
      if(v === false || v == null) continue;
      if(k === 'class') el.className = v;
      else if(k === 'text') el.textContent = v;
      else if(k === 'html') el.innerHTML = v;
      else if(k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for(const c of children.flat()){
      if(c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  };

  // JSON API client. Every failure surfaces as Error(detail) so callers can show err.message.
  //   GM.api.get('/api/tracks?...')   GM.api.post(path, body)   GM.api.put(path, body)   GM.api.del(path)
  // This device's id. Every device has its own queue (app/queue_store.py), found by this id: it is sent as the
  // X-Client-Id header on /api/queue and /api/foryou requests and as ?client_id= on the queue WebSocket. Kept in localStorage, so
  // it is per browser storage, not per tab: an installed PWA and a normal tab on one phone are two devices, and
  // clearing site data starts a fresh queue. getRandomValues (not randomUUID) because randomUUID needs https.
  GM.clientId = (() => {
    const KEY = 'gm.clientId';
    const valid = v => typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v);
    try{
      const saved = localStorage.getItem(KEY);
      if(valid(saved)) return saved;
    }catch(_){ /* storage blocked: fall through to an id that lasts until reload */ }
    let id;
    try{ id = Array.from(crypto.getRandomValues(new Uint8Array(16))).map(b => b.toString(16).padStart(2, '0')).join(''); }
    catch(_){ id = Array.from({length: 32}, () => Math.floor(Math.random() * 16).toString(16)).join(''); }
    try{ localStorage.setItem(KEY, id); }catch(_){ /* not saved */ }
    return id;
  })();

  async function request(path, method, body){
    const headers = {};
    if(body !== undefined) headers['Content-Type'] = 'application/json';
    if(path.startsWith('/api/queue') || path.startsWith('/api/foryou')) headers['X-Client-Id'] = GM.clientId;   // For you's Continue shelf reads this device's queue
    const res = await fetch(path, {
      method,
      headers: Object.keys(headers).length ? headers : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if(!res.ok){
      const err = await res.json().catch(() => ({detail: res.statusText}));
      const failure = new Error(err.detail || `Request failed (${res.status})`);
      failure.status = res.status;
      // 413 = a queue add refused as too large (app/routes/queue.py): say so at once, whoever asked. The caller's own
      // generic "Couldn't ..." toast that follows is swallowed by ui.toast for a moment.
      if(res.status === 413 && GM.ui && GM.ui.toast){ GM.ui.toast(failure.message, {kind: 'error', ms: 7000}); GM.guardToastAt = Date.now(); }
      throw failure;
    }
    return res.status === 204 ? null : res.json();
  }
  GM.api = {
    get:   path => request(path, 'GET'),
    post:  (path, body) => request(path, 'POST', body === undefined ? {} : body),
    put:   (path, body) => request(path, 'PUT', body === undefined ? {} : body),
    patch: (path, body) => request(path, 'PATCH', body === undefined ? {} : body),
    del:   (path, body) => request(path, 'DELETE', body),
  };
})();
