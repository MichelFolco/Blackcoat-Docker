// ---------------- Player ----------------
// Basic transport controls for the ▶ column. Next/Prev/auto-advance are
// driven by the backend Queue (queue.js / docs/QUEUE_DESIGN.md); currentPageIds
// remains only for select-all (table.js/init.js).
//
// Loaded as a PLAIN script. State that other files read across script
// boundaries is assigned to window explicitly (see the block right after the
// DOM lookups). Doing it that way avoids both the "x is not defined" and the
// "can't access lexical declaration 'x' before initialization" errors that
// can occur when a top-level `let` is reached for from a script that runs
// before this one has finished evaluating.
const {
  ICON_PLAY,
  ICON_PAUSE,
  setFavoriteState,
  setPlayPauseState,
} = window.GM.controls;

const playerAudio = document.getElementById('playerAudio');
const playerBar = document.getElementById('playerBar');
const pTrack = document.getElementById('pTrack');
const pArtist = document.getElementById('pArtist');
const pAlbum = document.getElementById('pAlbum');
const pYear = document.getElementById('pYear');
const pSep = document.getElementById('pSep');
const pPrev = document.getElementById('pPrev');
const pPlayPause = document.getElementById('pPlayPause');
const pNext = document.getElementById('pNext');
const pShuffle = document.getElementById('pShuffle');
pShuffle.innerHTML = GM.ui.icons.shuffle;   // same glyph as the queue panel's shuffle button
const pGenres = document.getElementById('pGenres');
const pRepeat = document.getElementById('pRepeat');
const pFavorite = document.getElementById('pFavorite');
const pRating = document.getElementById('pRating');
const pSeek = document.getElementById('pSeek');
const pElapsed = document.getElementById('pElapsed');
const pDuration = document.getElementById('pDuration');
const pVolume = document.getElementById('pVolume');
const pVolReadout = document.getElementById('pVolReadout');
const pVolBtn = document.getElementById('pVolBtn');
const volPopup = document.getElementById('volPopup');
const pCollapse = document.getElementById('pCollapse');
const pDetails = document.getElementById('pDetails');
const pClose = document.getElementById('pClose');
const pArt = document.getElementById('pArt');
const pArtImg = document.getElementById('pArtImg');
const pMiniPlayPause = document.getElementById('pMiniPlayPause');

// ---- Mini player extras: rating · favorite · next (left of the play button) ----
// Favorite is the shared .p-favorite; the rating shows the same "4 ★" summary as the album cards and opens the
// shared five-star strip on tap. Every action delegates to the full player's own control, so behaviour can't diverge.
const miniActions = document.createElement('div');
miniActions.className = 'p-mini-actions';
const DJ_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>';
const FULLSCREEN_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const GEAR_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
miniActions.innerHTML = `
  <button type="button" class="p-mini-gear" id="pMiniGear" title="Edit the player drawer" aria-label="Edit the player drawer" aria-pressed="false">${GEAR_ICON}</button>
  <button type="button" class="p-mini-lyrics p-mini-dj" id="pMiniDj" title="Start Auto DJ from this track" aria-label="Start Auto DJ from this track">${DJ_ICON}</button>
  <button type="button" class="p-mini-lyrics p-mini-viz" id="pMiniViz" title="Full screen" aria-label="Full screen">${FULLSCREEN_ICON}</button>
  <span class="p-mini-plays" id="pMiniPlays" title="Times played" hidden></span>
  <div class="p-mini-rating">
    <button type="button" class="p-mini-rating-btn" id="pMiniRatingBtn" title="Rate this track" aria-label="Rate this track"></button>
    <div class="p-mini-rating-pop" id="pMiniRatingPop" hidden>${GM.controls.ratingHTML({rating: 0})}</div>
  </div>
  ${GM.controls.favoriteButtonHTML().replace('class="', 'id="pMiniFavorite" class="p-mini-favorite ')}
  <button type="button" class="ui-icon-btn ui-icon-btn--sm player-control p-mini-next" id="pMiniNext" title="Next track" aria-label="Next track">${GM.ui.icons.next}</button>`;
const pMiniRatingBtn = miniActions.querySelector('#pMiniRatingBtn');
const pMiniRatingPop = miniActions.querySelector('#pMiniRatingPop');
const pMiniFavorite = miniActions.querySelector('#pMiniFavorite');
const pMiniNext = miniActions.querySelector('#pMiniNext');
const pMiniPlays = miniActions.querySelector('#pMiniPlays');
const pMiniGear = miniActions.querySelector('#pMiniGear');
pMiniGear.addEventListener('click', () => { if(GM.queueTray) GM.queueTray.toggleEdit(); });
miniActions.querySelector('#pMiniDj').addEventListener('click', e => startDjFromPlaying(e.currentTarget));
miniActions.querySelector('#pMiniViz').addEventListener('click', () => GM.visualizer && GM.visualizer.open());
document.addEventListener('gm:tray-mode', e => {
  const on = e.detail.mode === 3;
  pMiniGear.classList.toggle('is-active', on); pMiniGear.setAttribute('aria-pressed', String(on));
});
// Phone dock: an ear and the playing track's play count, just above the heart.
const EAR_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8.5a6 6 0 0 1 12 0c0 2.2-1.2 3.4-2.4 4.5-1 1-1.6 1.8-1.6 3a3 3 0 0 1-5.6 1.4"/><path d="M9 8.5a3 3 0 0 1 6 0c0 1.2-.8 1.8-1.5 2.5"/></svg>';
function paintPlays(t){
  const n = t && Number.isFinite(Number(t.play_count)) ? Math.max(0, Number(t.play_count)) : null;
  pMiniPlays.hidden = n === null;
  if(n === null) return;
  const label = n >= 10000 ? Math.round(n / 1000) + 'k' : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);
  pMiniPlays.innerHTML = EAR_ICON + '<span>' + label + '</span>';
  pMiniPlays.title = n === 1 ? 'Played once' : `Played ${n.toLocaleString()} times`;
}
miniActions.addEventListener('click', e => e.stopPropagation());   // never expands the sheet
// The bar clips overflow, so the stars replace the summary in place (like the album card's hover swap).
function setMiniRatingOpen(open){
  pMiniRatingPop.hidden = !open;
  pMiniRatingBtn.hidden = open;
  miniActions.classList.toggle('rating-open', open);   // the strip needs the cluster's whole width: see shell.css
}
pMiniRatingBtn.addEventListener('click', ()=>{
  if(currentTrackId !== null) setMiniRatingOpen(true);
});
pMiniRatingPop.querySelectorAll('button[data-rating]').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    pRating.querySelector(`button[data-rating="${btn.dataset.rating}"]`).click();   // same rate/clear logic as the full player
    setMiniRatingOpen(false);
  });
});
document.addEventListener('click', e=>{ if(!pMiniRatingPop.hidden && !e.target.closest('.p-mini-rating')) setMiniRatingOpen(false); });
pMiniFavorite.addEventListener('click', ()=> pFavorite.click());
pMiniNext.addEventListener('click', ()=> pNext.click());

// Auto DJ glyph: replaces the whole queue with a new Auto DJ run seeded from the playing track.
async function startDjFromPlaying(btn){
  if(currentTrackId === null){ GM.ui.toast('Nothing is playing.'); return; }
  btn.disabled = true;
  btn.classList.add('is-busy');
  try{
    await GM.queue.startDj();
    GM.ui.toast('Auto DJ started.', {kind: 'ok'});
  }catch(err){
    console.warn('Could not start Auto DJ:', err);
    GM.ui.toast(err.message || "Couldn't start Auto DJ.", {kind: 'error'});
  }finally{
    btn.disabled = false;
    btn.classList.remove('is-busy');
  }
}

// ---- Mini player: a tray of the less-used controls, left of the next button -----------------------------
// ⋮ opens a vertical tray: Details, Shuffle, Repeat, Full screen, Add to playlist. Every item triggers the player bar's own
// control (or the queue setting), so nothing is duplicated; the lit state is read back from those controls.
const miniMore = GM.ui.iconButton({ icon: GM.ui.icon('moreV'), size: 'sm', class: 'p-mini-more', title: 'More controls' });
miniMore.id = 'pMiniMore';
miniMore.setAttribute('aria-haspopup', 'true');
miniMore.setAttribute('aria-expanded', 'false');
pMiniNext.before(miniMore);
const MINI_ICONS = {
  details: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r="0.6" fill="currentColor"/></svg>',
  repeat: GM.ui.icon('repeat', 18),
  viz: FULLSCREEN_ICON.replace('width="16" height="16"', 'width="18" height="18"'),
  playlist: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h11M4 12h11M4 17h6"/><path d="M18 12v6M15 15h6"/></svg>',
};
const miniTray = document.createElement('div');
miniTray.className = 'p-mini-tray';
miniTray.hidden = true;
miniTray.setAttribute('role', 'menu');
document.body.append(miniTray);
const miniItem = (key, label, icon, onClick, {keepOpen = false} = {})=>{
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'p-mini-tray-item';
  b.setAttribute('role', 'menuitem');
  b.innerHTML = `<span class="p-mini-tray-icon">${icon}</span><span class="p-mini-tray-label">${label}</span><span class="p-mini-tray-state"></span>`;
  b.addEventListener('click', e=>{ onClick(b, e); if(!keepOpen) setMiniTray(false); });
  miniTray.append(b);
  return b;
};
const miniDetails = miniItem('details', 'Details', MINI_ICONS.details, ()=> pDetails.click());
const miniShuffle = miniItem('shuffle', 'Shuffle', GM.ui.icons.shuffle, ()=> pShuffle.click(), {keepOpen: true});
const miniRepeat = miniItem('repeat', 'Repeat', MINI_ICONS.repeat, ()=> pRepeat.click(), {keepOpen: true});
const miniViz = miniItem('viz', 'Full screen', MINI_ICONS.viz, ()=> GM.visualizer && GM.visualizer.open());
const miniPlaylist = miniItem('playlist', 'Add to playlist', MINI_ICONS.playlist, (b, e)=>{
  // The picker closes on any outside click, including the one that is still travelling up to the document: stop it here.
  e.stopPropagation();
  GM.playlistPicker.open({ anchor: miniMore, getTrackIds: currentIds });
});
const miniLit = (btn, on, text)=>{
  btn.classList.toggle('is-active', !!on);
  btn.setAttribute('aria-checked', String(!!on));
  btn.querySelector('.p-mini-tray-state').textContent = text;
};
function syncMiniTray(){
  const rep = pRepeat.classList.contains('is-repeat-one') ? 'One' : (pRepeat.classList.contains('is-active') ? 'All' : 'Off');
  miniLit(miniShuffle, pShuffle.classList.contains('is-active') || pShuffle.getAttribute('aria-pressed') === 'true', '');
  miniShuffle.querySelector('.p-mini-tray-state').textContent = miniShuffle.classList.contains('is-active') ? 'On' : 'Off';
  miniLit(miniRepeat, rep !== 'Off', rep);
  miniDetails.disabled = miniPlaylist.disabled = miniViz.disabled = currentTrackId === null;
}
function setMiniTray(open){
  if(open){
    syncMiniTray();
    miniTray.hidden = false;
    const r = miniMore.getBoundingClientRect();
    miniTray.style.right = Math.max(8, window.innerWidth - r.right - 4) + 'px';
    miniTray.style.bottom = (window.innerHeight - r.top + 8) + 'px';
  } else miniTray.hidden = true;
  miniMore.setAttribute('aria-expanded', String(open));
}
miniMore.addEventListener('click', e=>{ e.stopPropagation(); setMiniTray(miniTray.hidden); });
document.addEventListener('click', e=>{ if(!miniTray.hidden && !e.target.closest('.p-mini-tray')) setMiniTray(false); });
document.addEventListener('keydown', e=>{ if(e.key === 'Escape' && !miniTray.hidden) setMiniTray(false); });
window.addEventListener('resize', ()=> setMiniTray(false));
new MutationObserver(()=>{ if(!miniTray.hidden) syncMiniTray(); }).observe(pRepeat, {attributes: true});
new MutationObserver(()=>{ if(!miniTray.hidden) syncMiniTray(); }).observe(pShuffle, {attributes: true});
GM.queue.subscribe(()=>{ if(!miniTray.hidden) syncMiniTray(); });

// Add the playing track to a regular playlist. Two buttons, both reading the current track when clicked: one in the full
// desktop bar (before the artist button), one in the top-right glyph cluster of the minimized player (the floating player and the
// phone dock), between the Auto DJ glyph and the full screen glyph.
const currentIds = ()=> currentTrackId !== null ? [currentTrackId] : [];
const pPlaylistBtn = GM.playlistPicker.button({ getTrackIds: currentIds, class: 'p-playlist-btn player-control' });
pPlaylistBtn.id = 'pPlaylistBtn';
document.getElementById('pArtistBtn').before(pPlaylistBtn);
const miniPlaylistBtn = GM.playlistPicker.button({ getTrackIds: currentIds, class: 'p-mini-playlist' });
miniPlaylistBtn.id = 'pMiniPlaylist';
miniPlaylistBtn.addEventListener('click', e => e.stopPropagation());     // never expands the sheet (the cluster's own rule)
miniActions.querySelector('#pMiniDj').after(miniPlaylistBtn);
// Visualizer: full-screen now-playing view (js/visualizer.js), before the artist button.
const pVizBtn = GM.ui.iconButton({ icon: FULLSCREEN_ICON, size: 'sm', class: 'p-viz-btn player-control', title: 'Full screen' });
pVizBtn.id = 'pViz';
pVizBtn.setAttribute('aria-label', 'Full screen');
pVizBtn.addEventListener('click', () => GM.visualizer && GM.visualizer.open());
document.getElementById('pArtistBtn').before(pVizBtn);
// ---- Details lock: Artist / Album details follow the playing track ----
// The lock glyph (desktop player and phone dock) shares one saved switch. On, a track change reloads whichever of the two
// screens is open for the new track (same kind: album -> its album, artist -> its artist), in place, with no history entry.
const LOCK_ICON_OFF = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-1.5"/></svg>';
const LOCK_ICON_ON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const detailsFollowOn = ()=> !!(GM.viewState && GM.viewState.get('queue').detailsFollow);
const detailsLockButtons = [];
function paintDetailsLock(){
  const on = detailsFollowOn();
  const title = on ? 'Details screens follow the playing track (tap to unlock)' : 'Lock the details screens to the playing track';
  detailsLockButtons.forEach(b=>{
    b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on));
    b.title = title; b.setAttribute('aria-label', title); b.innerHTML = on ? LOCK_ICON_ON : LOCK_ICON_OFF;
  });
}
function toggleDetailsLock(){
  if(GM.viewState) GM.viewState.set('queue', { detailsFollow: !detailsFollowOn() });
  paintDetailsLock();
  if(detailsFollowOn() && currentTrackId !== null) followDetailsTo(trackCache.get(currentTrackId));   // locking: catch up at once
}
// The ref a details screen of `kind` needs for track t (null when the track has nothing for that kind).
function detailsRefFor(kind, t){
  if(kind === 'album'){
    if(!t.album) return null;
    return { album: t.album, artist: t.album_artist || '', coverTrackId: t.id };
  }
  if(kind === 'artist'){
    const name = GM.displayArtist(t);
    if(!name) return null;
    return { artist: name, artistId: (name === t.album_artist ? t.album_artist_id : t.artist_id) || '' };
  }
  return null;
}
function followDetailsTo(t){
  if(!t || !detailsFollowOn() || !GM.detail) return;
  const cur = GM.detail.current();
  if(!cur) return;
  const ref = detailsRefFor(cur.kind, t);
  if(!ref) return;
  if(cur.kind === 'album' ? (cur.ref.album === ref.album && (cur.ref.artist || '') === ref.artist) : cur.ref.artist === ref.artist) return;
  GM.detail.open(cur.kind, ref, { replace: true });
}

{
  const b = document.getElementById('pDetailsLock');
  if(b){ detailsLockButtons.push(b); b.addEventListener('click', toggleDetailsLock); }
}

// ---- Phone dock (<= 700px): the only phone player (there is no Now Playing sheet) ----
// Layout lives in shell.css. Row 1: the current-track card: the title, then "Artist · Album (yyyy)" under it, with the rating +
// heart at its right (the .p-mini-actions cluster). The card's background does nothing; the artist opens the artist screen and
// the album the album screen (a second tap closes it). Row 2: the progress line. Row 3: left glyphs (repeat, shuffle),
// the standard transport (previous · PLAY = pMiniPlayPause · next), right glyphs (add to playlist, details). Glyph clusters
// are flat: no button face, an active one is just amber. Everything delegates to the full player's own controls, so no player
// logic is duplicated. The drawer tab and the reorder grip belong to the panel stack (queue-panel.js), which hosts this bar as
// its "player" panel. Hidden on desktop.
const dockNow = document.createElement('div');
dockNow.className = 'p-dock-now';
dockNow.innerHTML = `<div class="p-current-track"><div class="p-current-track-copy"><div class="p-current-track-title"><span class="p-scroll"></span></div><div class="p-current-track-subtitle"><span class="p-scroll"><button type="button" class="p-dock-link p-dock-artist" title="Artist details"></button><span class="p-dock-sep" aria-hidden="true"> · </span><button type="button" class="p-dock-link p-dock-album" title="Album details"></button></span></div></div></div><div class="p-dock-progress-row"><div class="p-dock-progress"><span></span></div><span class="p-dock-duration">0:00</span></div>`;
const dockTrackTitle = dockNow.querySelector('.p-current-track-title');
const dockTrackSubtitle = dockNow.querySelector('.p-current-track-subtitle');
const dockTitleText = dockTrackTitle.firstElementChild;
const dockArtistLink = dockNow.querySelector('.p-dock-artist');
const dockAlbumLink = dockNow.querySelector('.p-dock-album');
const dockSep = dockNow.querySelector('.p-dock-sep');
const dockProgress = dockNow.querySelector('.p-dock-progress');
const dockDuration = dockNow.querySelector('.p-dock-duration');
const dockBtn = (key, icon, title, onClick)=>{
  const b = GM.ui.iconButton({ icon, size: 'sm', class: `player-control p-dock-btn p-dock-${key}`, title });
  b.setAttribute('aria-label', title);
  b.addEventListener('click', e=>{ e.stopPropagation(); onClick(e); });
  return b;
};
const dockPrev = dockBtn('prev', GM.ui.icons.prev, 'Previous track', ()=> pPrev.click());
const dockNext = dockBtn('next', GM.ui.icons.next, 'Next track', ()=> pNext.click());
// The artist and the album open (and a second tap closes) their own details screen. Nothing else on the card does.
dockArtistLink.addEventListener('click', e=>{ e.stopPropagation(); window.toggleCurrentArtistDetails(); });
dockAlbumLink.addEventListener('click', e=>{ e.stopPropagation(); window.toggleCurrentAlbumDetails(); });
playerBar.append(dockNow);
// The mobile rating/favorite cluster belongs inside the current-track card. Move it only
// after dockNow has been created; doing this earlier aborts player.js initialization.
dockNow.querySelector('.p-current-track').append(miniActions);

// Mobile control clusters: utility glyphs on the left, transport centred, playlist/details glyphs on the right.
const dockControls = document.createElement('div');
dockControls.className = 'p-dock-controls';
const dockUtility = document.createElement('div'); dockUtility.className = 'p-dock-utility';
const dockTransport = document.createElement('div'); dockTransport.className = 'p-dock-transport';
const dockRight = document.createElement('div'); dockRight.className = 'p-dock-right';
const dockGlyph = (cls, title, icon, handler) => {
  const b = GM.ui.iconButton({icon, size:'sm', class:`p-dock-glyph ${cls}`, title});
  b.setAttribute('aria-label', title); b.addEventListener('click', e=>{e.stopPropagation(); handler(e);}); return b;
};
const dockShuffle = dockGlyph('p-dock-shuffle','Shuffle',GM.ui.icons.shuffle,()=>pShuffle.click());
const dockRepeat = dockGlyph('p-dock-repeat','Repeat',MINI_ICONS.repeat,()=>pRepeat.click());
const dockDetails = dockGlyph('p-dock-details','Now playing details',GM.ui.icon('more'),()=>pDetails.click());
const dockLock = dockGlyph('p-dock-lock','Lock the details screens to the playing track','',toggleDetailsLock);
detailsLockButtons.push(dockLock);
paintDetailsLock();
dockUtility.append(dockRepeat,dockShuffle);
dockTransport.append(dockPrev,dockNext);
dockRight.append(dockLock,dockDetails);
dockControls.append(dockUtility,dockTransport,dockRight);
playerBar.append(dockControls);
// The play button is the app's standard one (#pMiniPlayPause, the same look as everywhere), not a copy. On the phone it sits
// between previous and next, as it does in the desktop's floating player panel (body.player-dock, queue-panel.js); with
// neither it goes back where the plain minimized bar expects it.
const dockPhoneQuery = window.matchMedia('(max-width: 700px)');
function placeDockPlay(){
  if(dockPhoneQuery.matches || document.body.classList.contains('player-dock')) dockTransport.insertBefore(pMiniPlayPause, dockNext);
  else playerBar.append(pMiniPlayPause);
}
placeDockPlay();
dockPhoneQuery.addEventListener('change', placeDockPlay);
// Keep mobile mirrors synchronized with the existing player controls and seek position.
// The dock's progress line is the only part of the dock that moves while a track plays, so it has its own cheap update
// (the timeupdate event, ~4x a second); the buttons and the duration are brought in line only when something changes.
function syncDockProgress(){
  const dur = Number(playerAudio.duration);
  const value = dur > 0 ? (playerAudio.currentTime / dur * 100) + '%' : '0%';
  if(dockProgress.style.getPropertyValue('--dock-progress') !== value) dockProgress.style.setProperty('--dock-progress', value);
}
const syncDockControls = ()=>{
  dockShuffle.classList.toggle('is-active', pShuffle.classList.contains('is-active') || pShuffle.getAttribute('aria-pressed') === 'true');
  dockRepeat.classList.toggle('is-active', pRepeat.classList.contains('is-active') || pRepeat.classList.contains('is-repeat-one'));
  dockDuration.textContent = pDuration.textContent || '0:00';
  syncDockProgress();
};
[playerAudio,pShuffle,pRepeat,pPlayPause].forEach(el=>el.addEventListener('play',syncDockControls));
playerAudio.addEventListener('pause',syncDockControls);
new MutationObserver(syncDockControls).observe(pDuration,{childList:true,characterData:true,subtree:true});
new MutationObserver(syncDockControls).observe(pShuffle,{attributes:true});
new MutationObserver(syncDockControls).observe(pRepeat,{attributes:true});
GM.queue.subscribe(syncDockControls);

// A line wider than the card slides, inside its own clipping box, until its very end has been shown, holds there, and slides
// back. The moving part is the inner span (.p-scroll): the box only clips. (Sliding the box itself moves the clip with it and
// never reveals the hidden end.) Reduced motion: the line is simply cut off.
const dockReduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let dockFitRaf = 0;
function fitDockMarquee(){
  dockFitRaf = 0;
  for(const box of [dockTrackTitle, dockTrackSubtitle]){
    const inner = box.firstElementChild;
    box.classList.remove('is-marquee');
    inner.style.removeProperty('--dock-overflow');
    inner.style.removeProperty('--dock-marquee-s');
    const overflow = Math.ceil(inner.scrollWidth - box.clientWidth);
    if(overflow > 2 && !dockReduceMotion.matches){
      inner.style.setProperty('--dock-overflow', overflow + 'px');
      inner.style.setProperty('--dock-marquee-s', Math.max(7, 4 + overflow / 28).toFixed(1) + 's');   // ~28 px/s plus the holds
      box.classList.add('is-marquee');
    }
  }
}
const scheduleDockFit = ()=>{ if(!dockFitRaf) dockFitRaf = requestAnimationFrame(fitDockMarquee); };
// Announced for anything that wants it; the phone dock no longer cycles captions.
GM.dockCap = 'track';
// Nothing is loaded: the title says so, and what only makes sense for a track (rating, favourite) is switched off, so
// it can neither be tapped nor look like it works.
const IDLE_TITLE = 'Nothing playing';
function syncDockNow(){
  const title = pTrack.textContent.trim() || IDLE_TITLE;
  const idle = title === IDLE_TITLE;
  for(const btn of [pMiniRatingBtn, document.getElementById('pMiniFavorite'), miniPlaylistBtn]) if(btn && btn.inert !== idle) btn.inert = idle;
  dockTrackTitle.classList.toggle('is-idle', idle);
  const artist = pArtist.textContent.trim();
  const album = pAlbum.textContent.trim();
  const year = pYear.textContent.trim();
  const albumText = album ? (year ? `${album} (${year})` : album) : '';
  dockTitleText.textContent = title;
  dockTrackTitle.title = title;
  dockArtistLink.textContent = artist;
  dockAlbumLink.textContent = albumText;
  dockArtistLink.hidden = !artist;
  dockAlbumLink.hidden = !albumText;
  dockSep.hidden = !(artist && albumText);
  dockTrackSubtitle.title = [artist, albumText].filter(Boolean).join(' · ');
  scheduleDockFit();
  const dur = Number(playerAudio.duration);
  dockDuration.textContent = fmtTime(dur);
  const pct = dur > 0 ? Math.max(0, Math.min(100, Number(playerAudio.currentTime || 0) / dur * 100)) : 0;
  dockProgress.style.setProperty('--dock-progress', pct + '%');
}
if(typeof ResizeObserver !== 'undefined'){
  const ro = new ResizeObserver(scheduleDockFit);
  [dockNow, dockTitleText, dockTrackSubtitle.firstElementChild].forEach(el => ro.observe(el));
}
const dockTextWatch = {childList: true, characterData: true, subtree: true};
[pTrack, pArtist, pAlbum, pYear].forEach(el => new MutationObserver(syncDockNow).observe(el, dockTextWatch));
syncDockNow();

const artLightbox = document.getElementById('artLightbox');
const artLightboxImg = document.getElementById('artLightboxImg');
const artLightboxClose = document.getElementById('artLightboxClose');

/* Cross-script state. Assigned on window *immediately* — before any other
   top-level code runs — so nothing that loads earlier or later ever hits a
   TDZ or "not defined" for these names. */
window.currentTrackId = window.currentTrackId ?? null;
window.isPlaying      = window.isPlaying      ?? false;
window.seeking        = window.seeking        ?? false; // true while the user is dragging the seek handle
// Volume: the slider position (0-100) is not the audio gain. Loudness is heard roughly logarithmically, so a straight slider
// is crowded at the quiet end (the first 10 steps already double the sound several times). The gain follows the position
// squared, which gives fine control where it matters. The position is what is remembered between sessions.
const VOL_KEY = 'gm.volume';
const volGain = pos => Math.pow(Math.max(0, Math.min(100, Number(pos) || 0)) / 100, 2);
const volPos = gain => Math.round(Math.sqrt(Math.max(0, Math.min(1, Number(gain) || 0))) * 100);
function savedVolumePos(){
  try{ const v = localStorage.getItem(VOL_KEY); if(v !== null && isFinite(Number(v))) return Math.max(0, Math.min(100, Number(v))); }catch(_){}
  return 80;
}
window.lastVolume     = window.lastVolume     ?? (volGain(savedVolumePos()) || volGain(80));
window.shuffleEnabled = window.shuffleEnabled ?? false;
window.repeatMode     = window.repeatMode     ?? 0; // 0=off, 1=all, 2=one

// #2: one-shot flag. The queue subscriber fires once with the default empty
// state, then again when refresh() resolves with the real state; restore on
// the first callback that actually has a current item, and never again.
let bootRestoreDone = false;

// Track-to-track loudness normalization. Stays entirely in the browser.
let audioContext = null;
let normalizeGain = null;
let normalizeCompressor = null;
let normalizeAnalyser = null;
let tapOnly = false;               // the graph was built for the visualizer while normalization is off: unity gain, no dynamics
let vizAnalyser = null;            // the visualizer's analyser, a branch after the gain stage (GM.audioTap)
let normalizeFrame = 0;
let normalizeTarget = 0.14;          // the live meter's RMS target (fallback mode only)
let normalizeGainDb = 0;
// How the gain is steered for the current track:
//   'pending' the track's loudness is being fetched; hold unity gain (a guess would be wrong half the time)
//   'static'  a fixed gain from the track's measured loudness (EBU R128 by the server, app/loudness.py): right from the first second
//   'live'    the older level meter below; used when the server cannot measure (no ffmpeg, unreadable file)
let normalizeMode = 'pending';
const trackLoudness = new Map();     // track id -> gain in dB (null: could not be measured), kept for the session
const loudnessPending = new Map();   // track id -> promise of the lookup in flight
let loudnessAvailable = true;        // false once the server says it has no ffmpeg: stop asking

// Gain (dB) that brings a track of measured loudness `lufs` (true peak `peak`, dBFS) to the target loudness. A boost is capped so
// the peaks end up at most 3 dB over full scale, where the limiter after the gain takes over; a cut is limited to 24 dB.
function loudnessGainDb(lufs, peak, target){
  const num = v => typeof v === 'number' && isFinite(v);      // not isFinite(): it accepts null (as 0), and a missing peak is null
  if(!num(lufs) || !num(target)) return null;
  let g = target - lufs;
  const cap = num(peak) ? 3 - peak : 12;
  g = Math.min(g, cap, 12);
  return Math.max(g, -24);
}

// The loudness graph routes the <audio> element through Web Audio. On some Android browsers (Firefox and the ones built
// on it) that audio stops when the screen turns off, because the page, not the element, is then what plays the sound.
// So it is a per-device choice: on by default, off by default on Android. An element that has been routed through
// Web Audio cannot be unrouted, so turning it off takes a reload; turning it on works from the next track.
const NORMALIZE_KEY = 'gm.normalizeLoudness';
const NORMALIZE_TARGET_KEY = 'gm.normalizeTargetLufs';
const NORMALIZE_MODE_KEY = 'gm.normalizeMode';
GM.playerPrefs = {
  normalizeEnabled(){
    let v = null;
    try{ v = localStorage.getItem(NORMALIZE_KEY); }catch(_){}
    if(v === '1') return true;
    if(v === '0') return false;
    return !/Android/i.test(navigator.userAgent || '');
  },
  setNormalize(on){ try{ localStorage.setItem(NORMALIZE_KEY, on ? '1' : '0'); }catch(_){} },
  normalizeTarget(){
    let v = NaN;
    try{ v = Number(localStorage.getItem(NORMALIZE_TARGET_KEY)); }catch(_){}
    return isFinite(v) && v >= -30 && v <= -8 ? Math.round(v) : -16;
  },
  // 'auto': the album's own loudness while an album plays in order, each track on its own otherwise. 'track': always each track
  // on its own. 'album': always the album's loudness (a track played alone then keeps its place within its album).
  normalizeMode(){
    let v = null;
    try{ v = localStorage.getItem(NORMALIZE_MODE_KEY); }catch(_){}
    return v === 'track' || v === 'album' ? v : 'auto';
  },
  setNormalizeMode(v){
    try{ localStorage.setItem(NORMALIZE_MODE_KEY, v === 'track' || v === 'album' ? v : 'auto'); }catch(_){}
    document.dispatchEvent(new CustomEvent('gm:normalize-mode'));
  },
  setNormalizeTarget(v){
    const n = Math.round(Number(v));
    try{ localStorage.setItem(NORMALIZE_TARGET_KEY, isFinite(n) && n >= -30 && n <= -8 ? String(n) : '-16'); }catch(_){}
    document.dispatchEvent(new CustomEvent('gm:normalize-target'));
  },
  graphActive(){ return !!audioContext; },
  graphNormalizes(){ return !!audioContext && !tapOnly; },   // a graph built only for the visualizer is not what "turn off" needs a reload for
};

function ensureAudioGraph(force){
  if(audioContext || (!force && !GM.playerPrefs.normalizeEnabled())) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if(!Ctx) return;
  audioContext = new Ctx();
  // A browser may suspend the context behind our back (screen off, another app took audio focus): wake it while playing.
  audioContext.addEventListener('statechange', ()=>{
    if(audioContext.state === 'suspended' && !playerAudio.paused) audioContext.resume().catch(()=>{});
  });
  const source = audioContext.createMediaElementSource(playerAudio);
  normalizeGain = audioContext.createGain();
  normalizeCompressor = audioContext.createDynamicsCompressor();
  normalizeAnalyser = audioContext.createAnalyser();
  normalizeAnalyser.fftSize = 2048;
  normalizeCompressor.threshold.value = -18;
  normalizeCompressor.knee.value = 12;
  normalizeCompressor.ratio.value = 3;
  normalizeCompressor.attack.value = 0.01;
  normalizeCompressor.release.value = 0.18;
  source.connect(normalizeGain).connect(normalizeCompressor).connect(normalizeAnalyser).connect(audioContext.destination);
  normalizeGain.gain.value = 1;
  tapOnly = !GM.playerPrefs.normalizeEnabled();
  if(tapOnly) configureDynamics('off');
  else startLoudnessMeter();
}

function startLoudnessMeter(){
  if(normalizeFrame || !normalizeAnalyser) return;
  const data = new Float32Array(normalizeAnalyser.fftSize);
  const tick = ()=>{
    normalizeFrame = requestAnimationFrame(tick);
    if(normalizeMode !== 'live' || playerAudio.paused || playerAudio.readyState < 2) return;
    normalizeAnalyser.getFloatTimeDomainData(data);
    let sum = 0;
    for(let i=0;i<data.length;i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    if(!isFinite(rms) || rms < 0.004) return;
    const error = normalizeTarget - rms;
    normalizeGainDb += Math.max(-0.18, Math.min(0.18, error * 1.4));
    normalizeGainDb = Math.max(-8, Math.min(8, normalizeGainDb));
    const linear = Math.pow(10, normalizeGainDb / 20);
    normalizeGain.gain.setTargetAtTime(linear, audioContext.currentTime, 0.35);
  };
  tick();
}

// The node after the gain: a gentle compressor for the live meter (as before), a fast limiter once the gain comes from a
// measurement (it has to catch only the peaks that a boost pushes over full scale, and must not change the sound otherwise).
function configureDynamics(mode){
  if(!normalizeCompressor) return;
  const c = normalizeCompressor;
  if(mode === 'off'){ c.threshold.value = 0; c.knee.value = 0; c.ratio.value = 1; c.attack.value = 0.003; c.release.value = 0.25; return; }   // a pass-through
  if(mode === 'live'){ c.threshold.value = -18; c.knee.value = 12; c.ratio.value = 3; c.attack.value = 0.01; c.release.value = 0.18; }
  else { c.threshold.value = -1.5; c.knee.value = 0; c.ratio.value = 20; c.attack.value = 0.001; c.release.value = 0.08; }
}

function setNormalizeGain(db, seconds){
  if(!normalizeGain || !audioContext) return;
  normalizeGainDb = db;
  const linear = Math.pow(10, db / 20);
  try{
    const now = audioContext.currentTime;
    normalizeGain.gain.cancelScheduledValues(now);
    if(seconds > 0) normalizeGain.gain.setTargetAtTime(linear, now, seconds);
    else normalizeGain.gain.setValueAtTime(linear, now);
  }catch(_){
    try{ normalizeGain.gain.value = linear; }catch(__){ /* the gain is cosmetic; playback must never depend on it */ }
  }
}

// Audio tap for the visualizer (js/visualizer.js): an AnalyserNode branching off after the gain stage and the compressor, so the
// visuals follow what is heard. With normalization off the graph is built on demand (unity gain, pass-through; the track plays as
// before). Not on Android unless the graph already exists: there the Web Audio route can stop playback when the screen turns off.
GM.audioTap = {
  context: () => audioContext,              // for Butterchurn, which builds its own analysers from a node
  node: () => normalizeCompressor,
  canEnable: () => !!audioContext || (!!(window.AudioContext || window.webkitAudioContext) && !/Android/i.test(navigator.userAgent || '')),
  analyser(){
    if(!audioContext){
      if(!GM.audioTap.canEnable()) return null;
      ensureAudioGraph(true);
      if(!audioContext) return null;
    }
    if(!vizAnalyser){
      vizAnalyser = audioContext.createAnalyser();
      vizAnalyser.fftSize = 2048;
      vizAnalyser.smoothingTimeConstant = 0.72;
      normalizeCompressor.connect(vizAnalyser);       // a branch: the analyser needs no output
    }
    if(audioContext.state === 'suspended') audioContext.resume().catch(()=>{});
    return vizAnalyser;
  },
};

// The gain of one track in dB from the server's measurement (null when it cannot be measured). Answers at once for a track already
// looked up; `measure:false` never makes the server wait for a measurement.
function loudnessFor(id){
  id = String(id);
  if(trackLoudness.has(id)) return Promise.resolve(trackLoudness.get(id));
  if(!loudnessAvailable) return Promise.resolve(null);
  if(loudnessPending.has(id)) return loudnessPending.get(id);
  const p = apiGet(`/api/tracks/${encodeURIComponent(id)}/loudness`).then(r=>{
    if(!r || r.available === false){ loudnessAvailable = false; return null; }
    const g = r.lufs === null || r.lufs === undefined ? null : loudnessGainDb(r.lufs, r.peak, GM.playerPrefs.normalizeTarget());
    if(g !== null) trackLoudness.set(id, { lufs: r.lufs, peak: r.peak, db: g });
    return g;
  }).catch(()=> null).finally(()=>{ loudnessPending.delete(id); });
  loudnessPending.set(id, p);
  return p;
}
// trackLoudness keeps the raw measurement, so a change of the target recomputes without asking the server again.
const gainOf = id => { const m = trackLoudness.get(String(id)); return m ? loudnessGainDb(m.lufs, m.peak, GM.playerPrefs.normalizeTarget()) : null; };

// ---- Album mode: keep the loudness differences inside an album ------------------------------------------------------------------
// With every track pulled to the same level, a quiet intro or a soft ballad on an album comes out as loud as the rest. Album mode
// uses ONE gain for the whole album (from the album's loudness, which the server computes from its tracks' measurements), so the
// tracks keep their places relative to each other. In 'auto' mode it applies while an album plays in order: the previous track was
// on the same album, or the next one in the queue is.
const albumLoudness = new Map();     // album key -> { lufs, peak } once every track of the album is measured
const albumPending = new Map();
let lastPlayedAlbumKey = '';
let albumSequential = false;         // decided when the track started (a re-apply after a settings change keeps it)
let currentUsesAlbum = false;

function albumKeyOf(t){
  if(!t || !t.album) return '';
  return `${t.album_id || ''}|${t.album_artist || t.artist || ''}|${t.album}`;
}
function sequentialAlbum(id){
  const key = albumKeyOf(trackCache.get(id));
  if(!key) return false;
  if(lastPlayedAlbumKey === key) return true;
  try{
    const next = GM.queue.getState().items[0];
    return !!next && albumKeyOf(trackCache.get(next.track_id)) === key;
  }catch(_){ return false; }
}
function wantsAlbum(id){
  const mode = GM.playerPrefs.normalizeMode();
  return mode === 'album' || (mode === 'auto' && albumSequential);
}
function albumGainOf(id){
  const m = albumLoudness.get(albumKeyOf(trackCache.get(String(id)) || trackCache.get(id)));
  return m ? loudnessGainDb(m.lufs, m.peak, GM.playerPrefs.normalizeTarget()) : null;
}
// The album's gain, or null while some of its tracks are not measured yet (the server then measures them in the background, and
// the next track of the album asks again).
function loudnessForAlbum(id){
  const key = albumKeyOf(trackCache.get(id));
  if(!key || !loudnessAvailable) return Promise.resolve(null);
  if(albumLoudness.has(key)) return Promise.resolve(albumGainOf(id));
  if(albumPending.has(key)) return albumPending.get(key);
  const p = apiGet(`/api/tracks/${encodeURIComponent(id)}/loudness?scope=album`).then(r=>{
    if(r && r.complete && r.lufs !== null && r.lufs !== undefined) albumLoudness.set(key, { lufs: r.lufs, peak: r.peak });
    return albumGainOf(id);
  }).catch(()=> null).finally(()=>{ albumPending.delete(key); });
  albumPending.set(key, p);
  return p;
}
// The gain the current track should have right now: the album's when this track plays in album mode and it is known, else its own.
function currentGainFor(id){
  const own = gainOf(id);
  if(!currentUsesAlbum) return own;
  const album = albumGainOf(id);
  return album !== null ? album : own;
}

// Called as a track starts (reapply: the settings changed, the same track goes on). A known track gets its gain before the first
// sample; an unknown one waits at unity for the measurement (a moment), then moves to its gain smoothly; one that cannot be
// measured falls back to the live meter. A track that plays in album mode moves on to the album's gain when that arrives.
function applyTrackLoudness(id, reapply){
  if(!normalizeGain) return;
  if(tapOnly){                                  // the graph exists only for the visualizer until normalization is switched on
    if(!GM.playerPrefs.normalizeEnabled()) return;
    tapOnly = false; configureDynamics('static'); startLoudnessMeter();
  }
  try{ applyTrackLoudnessNow(id, !!reapply); }catch(err){ console.warn('Loudness normalization failed for this track:', err); }
}
function applyTrackLoudnessNow(id, reapply){
  if(!reapply) albumSequential = sequentialAlbum(id);
  lastPlayedAlbumKey = albumKeyOf(trackCache.get(id));
  currentUsesAlbum = wantsAlbum(id);
  if(!loudnessAvailable){ normalizeMode = 'live'; configureDynamics('live'); return; }
  const known = currentGainFor(id);
  if(known !== null){
    normalizeMode = 'static'; configureDynamics('static'); setNormalizeGain(known, reapply ? 0.2 : 0);
  }else{
    normalizeMode = 'pending'; configureDynamics('static'); setNormalizeGain(0, 0.05);
    loudnessFor(id).then(()=>{
      if(id !== currentTrackId || !normalizeGain) return;
      const g = currentGainFor(id);
      if(g === null){ normalizeMode = 'live'; configureDynamics('live'); return; }
      normalizeMode = 'static'; setNormalizeGain(g, 0.25);
    });
  }
  if(currentUsesAlbum && albumGainOf(id) === null){
    loudnessForAlbum(id).then(g=>{
      if(g === null || id !== currentTrackId || !currentUsesAlbum || normalizeMode !== 'static') return;
      setNormalizeGain(g, 0.6);
    });
  }
}
// The next tracks of the queue are measured by the server ahead of time, so their gain is known when they start.
function warmUpcomingLoudness(){
  if(!loudnessAvailable || !normalizeGain || tapOnly) return;
  try{
    const ids = GM.queue.getState().items.slice(0, 3).map(i => String(i.track_id)).filter(id => !trackLoudness.has(id));
    if(ids.length) apiPost('/api/loudness/warm', { ids }).catch(()=>{});
  }catch(_){ /* look-ahead is an optimisation */ }
}
document.addEventListener('gm:normalize-target', ()=>{
  if(normalizeMode === 'static' && currentTrackId !== null){ const g = currentGainFor(currentTrackId); if(g !== null) setNormalizeGain(g, 0.2); }
});
document.addEventListener('gm:normalize-mode', ()=>{
  if(currentTrackId !== null && trackCache.has(currentTrackId)) applyTrackLoudness(currentTrackId, true);
});

playerAudio.volume = lastVolume;
pVolume.value = String(volPos(lastVolume));

const ICON_VOL_HIGH = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 9H5v6h4l5 5V4l-5 5z" fill="currentColor"/><path d="M16 9a5 5 0 010 6M18.5 7a8 8 0 010 10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const ICON_VOL_LOW = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 9H5v6h4l5 5V4l-5 5z" fill="currentColor"/><path d="M16 9.5a3.5 3.5 0 010 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const ICON_VOL_MUTE = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 9H5v6h4l5 5V4l-5 5z" fill="currentColor"/><path d="M16 9l5 5M21 9l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

function fmtTime(sec){
  if(!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2,'0')}`;
}

function setRangeFill(input){
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 100;
  const val = Number(input.value);
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  input.style.setProperty('--fill', `${pct}%`);
}

// v0.20.0 — mobile-only behaviors for the docked mini-player / full-screen
// Now Playing sheet. Same breakpoint the CSS uses (see tokens.css --bp-tablet).
function isMobileViewport(){
  // The phone, and the desktop's floating player panel (body.player-dock, queue-panel.js): both are the dock, never the full bar.
  return window.matchMedia('(max-width: 700px)').matches || document.body.classList.contains('player-dock');
}

function setMiniProgress(pct){
  playerBar.style.setProperty('--mini-progress', `${Math.max(0, Math.min(100, pct))}%`);
}

function syncPlayingUI(){
  document.querySelectorAll('.track-index').forEach(el=>{
    const tid = el.dataset.id;
    const active = tid === currentTrackId && isPlaying;
    el.classList.toggle('is-playing', active);
    el.querySelector('.track-index-glyph').textContent = active ? '⏸' : '▶';
    el.setAttribute('aria-label', `${active ? 'Pause' : 'Play'} ${trackCache.get(tid)?.track || ''}`);
  });
  document.querySelectorAll('tbody tr, .ui-track-row').forEach(tr=>{
    tr.classList.toggle('playing-row', tr.dataset.id === currentTrackId);
  });
  setPlayPauseState(pPlayPause, isPlaying);
  setPlayPauseState(pMiniPlayPause, isPlaying);
  pShuffle.classList.toggle('is-active', shuffleEnabled);
  pShuffle.setAttribute('aria-pressed', String(shuffleEnabled));
  pShuffle.title = shuffleEnabled ? 'Shuffle on' : 'Shuffle off';
  pRepeat.classList.toggle('is-active', repeatMode !== 0);
  pRepeat.classList.toggle('is-repeat-one', repeatMode === 2);
  pRepeat.setAttribute('aria-pressed', String(repeatMode !== 0));
  pRepeat.title = repeatMode === 0 ? 'Repeat off' : (repeatMode === 1 ? 'Repeat all' : 'Repeat track');
}

// The player's picture is always the current album's cover (the artist slide show lives in the Queue tab's frame).
const pArtEl = document.getElementById('pArt');

// The player's background (the glow behind the glass): the artist's logo or banner, one of the two picked at random for each track;
// when the artist has neither in their folder, the album cover as before. The small picture in the bar is always the cover.
// The artist's pictures come from /api/artists/pictures (folder.jpg, banner.jpg, logo.png of the artist's folder in the library).
const artistBloom = new Map();       // artist name -> Promise<[{src, kind}]> (the logo and banner that exist)
function artistBloomChoices(name){
  if(!name) return Promise.resolve([]);
  if(!artistBloom.has(name)){
    artistBloom.set(name, apiGet(`/api/artists/pictures?artist=${encodeURIComponent(name)}`).then(r => {
      const out = [];
      if(r && r.banner) out.push({ src: r.banner, kind: 'banner' });
      if(r && r.logo) out.push({ src: r.logo, kind: 'logo' });
      return out;
    }).catch(() => []));
  }
  return artistBloom.get(name);
}
function paintBloom(src, kind){
  playerBar.style.setProperty('--p-art', `url("${src}")`);
  playerBar.classList.toggle('bloom-banner', kind === 'banner');
  playerBar.classList.toggle('bloom-logo', kind === 'logo');
  playerBar.classList.toggle('bloom-pick', kind === 'banner' || kind === 'logo');
}
let bloomChosen = { id: null, picked: false };      // which track the artist's picture was chosen for, and whether there was one

function setCoverArt(id){
  pArtImg.removeAttribute('src');
  bloomChosen = { id, picked: false };
  const t = trackCache.get(id);
  const names = t ? [t.album_artist, t.artist].filter((n, i, all) => n && all.indexOf(n) === i) : [];
  (async () => {
    for(const name of names){
      const choices = await artistBloomChoices(name);
      if(choices.length){
        if(currentTrackId !== id) return;
        const pick = choices[Math.floor(Math.random() * choices.length)];
        const probe = new Image();
        probe.onload = ()=>{ if(currentTrackId === id){ bloomChosen.picked = true; paintBloom(pick.src, pick.kind); } };
        probe.src = pick.src;
        return;
      }
    }
  })();
  const img = new Image();
  img.onload = ()=>{
    if(currentTrackId !== id) return;
    pArtImg.src = img.src;
    if(!bloomChosen.picked) paintBloom(img.src, '');           // art bloom behind the glass (see .p-backdrop); the artist's picture wins when it comes
    playerBar.classList.remove('no-art');
  };
  img.onerror = ()=>{
    if(currentTrackId !== id) return;
    playerBar.classList.add('no-art');
    if(!bloomChosen.picked){ playerBar.classList.remove('bloom-banner', 'bloom-logo', 'bloom-pick'); }
  };
  img.src = `/api/tracks/${id}/cover`;
}

function syncVolIcon(v){
  pVolBtn.innerHTML = v === 0 ? ICON_VOL_MUTE : (v < 0.5 ? ICON_VOL_LOW : ICON_VOL_HIGH);
  pVolBtn.title = v === 0 ? 'Unmute' : 'Mute';
  pVolBtn.classList.toggle('active', volPopup.classList.contains('show') && isMobileViewport());
}

function showPlayerBar(){
  playerBar.classList.add('show');
  document.body.classList.add('player-visible');
}
function hidePlayerBar(){
  playerBar.classList.remove('show');
  document.body.classList.remove('player-visible');
}

let hasScrobbled = false;

function syncTrackExtras(t){
  paintPlays(t);
  // Genre pills follow the playing track; each one opens the Albums tab filtered to that genre.
  pGenres.innerHTML = (t.genres && t.genres.length) ? t.genres.map(g => GM.entityLink.genrePill(g)).join('') : '';
  const starred = !!t.starred;
  setFavoriteState(pFavorite, starred);
  setFavoriteState(pMiniFavorite, starred);
  const rating = Math.max(0, Math.min(5, Math.round(Number(t.rating) || 0)));
  pRating.querySelectorAll('button').forEach(btn=>{
    const n = Number(btn.dataset.rating);
    btn.classList.toggle('is-rated', n <= rating);
  });
  pMiniRatingPop.querySelectorAll('button[data-rating]').forEach(btn=>{
    btn.classList.toggle('is-rated', Number(btn.dataset.rating) <= rating);
  });
  pMiniRatingPop.querySelector('.p-rating').dataset.rating = String(rating);
  document.dispatchEvent(new CustomEvent('gm:track-extras', { detail: { track: t } }));   // queue panel's heart + stars follow
  pMiniRatingBtn.innerHTML = GM.controls.ratingSummaryHTML({rating}) || GM.controls.ratingSummaryHTML({rating: 1}).replace('p-rating-summary ', 'p-rating-summary is-unrated ').replace(/<span class="p-rating-summary-num">1<\/span>/, '');
}

function updateCachedTrack(id, patch){
  const t = trackCache.get(id);
  if(t) Object.assign(t, patch);
}

// Tells the screens that follow the playing track (the lyrics screen) that it changed; id is the new track's id.
function announceTrack(id){
  try{ document.dispatchEvent(new CustomEvent('gm:trackchange', { detail: { id } })); }catch(_){}
}

function playTrackId(id){
  ensureAudioGraph();
  if(audioContext?.state === 'suspended') audioContext.resume().catch(()=>{});
  normalizeGainDb = Math.max(-4, Math.min(4, normalizeGainDb));
  const t = trackCache.get(id);
  if(!t) return;
  window.currentTrackId = id;
  applyTrackLoudness(id);
  warmUpcomingLoudness();
  resumeAt = null; // a real play request supersedes any boot-time resume position
  scrollCurrentTrackIntoView(id);
  hasScrobbled = false;
  playerBar.classList.remove('error');
  pTrack.textContent = GM.trackTitle(t) || '(untitled)';
  // The artist line follows the album artist, except "Various Artists" compilations, which show the track artist.
  pArtist.innerHTML = GM.entityLink.trackArtist(t, GM.displayArtist(t));
  pAlbum.innerHTML = GM.entityLink.trackAlbum(t);
  const yearText = t.year ? String(t.year) : '';
  pYear.textContent = yearText;
  pSep.style.display = (t.album && yearText) ? '' : 'none';
  syncTrackExtras(t);
  followDetailsTo(t);
  announceTrack(id);
  pSeek.value = 0;
  setRangeFill(pSeek);
  setMiniProgress(0);
  pElapsed.textContent = '0:00';
  pDuration.textContent = '0:00';
  setCoverArt(id);
  showPlayerBar();
  updateMediaSession(t, id);
  playerAudio.src = `/api/tracks/${id}/stream`;
  playerAudio.play().then(()=>{
    apiPost(`/api/tracks/${id}/scrobble`, {now_playing: true}).catch(()=>{});
    if(window.GM && GM.nowPlayingToast) GM.nowPlayingToast.notify(id);   // Settings > Playback: the toast over games
  }).catch(()=>{ /* surfaced via the 'error' event listener below */ });
}

// #2: boot restore — load the queue's current item into the player's meta
// and arm the transport (src set, paused at 0:00). Does NOT start playback
// and does NOT scrobble. If the user acts before the fetch resolves, the
// bootRestoreDone check inside bails out so we don't stomp on their action.
async function restoreTrackIntoPlayer(id){
  let t = trackCache.get(id);
  if(!t){
    try{
      t = await apiGet(`/api/tracks/${id}`);
      trackCache.set(id, t);
    }catch(err){
      return; // queue refers to something the cache doesn't know — bail silently
    }
  }
  if(bootRestoreDone === false) return; // superseded by a user action while fetching
  window.currentTrackId = id;
  playerBar.classList.remove('error');
  pTrack.textContent = GM.trackTitle(t) || '(untitled)';
  pArtist.innerHTML = GM.entityLink.trackArtist(t, GM.displayArtist(t));
  pAlbum.innerHTML = GM.entityLink.trackAlbum(t);
  const yearText = t.year ? String(t.year) : '';
  pYear.textContent = yearText;
  pSep.style.display = (t.album && yearText) ? '' : 'none';
  syncTrackExtras(t);
  announceTrack(id);
  pSeek.value = 0;
  setRangeFill(pSeek);
  setMiniProgress(0);
  pElapsed.textContent = '0:00';
  pDuration.textContent = '0:00';
  setCoverArt(id);
  showPlayerBar();
  updateMediaSession(t, id);
  playerAudio.src = `/api/tracks/${id}/stream`; // armed; loadedmetadata sets duration
  // Pick up where the last session left off — only if the saved position belongs to this same track.
  try{
    const saved = JSON.parse(localStorage.getItem(NOW_PLAYING_KEY) || 'null');
    if(saved && String(saved.id) === String(id) && saved.t > 1) resumeAt = saved.t;
  }catch(_){ /* unreadable entry: start from 0:00 */ }
  // No .play(), no scrobble.
  syncPlayingUI();
}

function maybeScrobble(id){
  if(hasScrobbled) return;
  const duration = playerAudio.duration;
  if(!isFinite(duration) || duration <= 0) return;
  const thresholdSeconds = Math.min(duration * 0.5, 240);
  if(playerAudio.currentTime < thresholdSeconds) return;
  hasScrobbled = true;
  apiPost(`/api/tracks/${id}/scrobble`, {now_playing: false}).then(r => {
    // A counted play: the cached track and the ear follow (the server bumped Navidrome's count).
    const t = trackCache.get(id);
    if(r && r.ok !== false && t){ t.play_count = (Number(t.play_count) || 0) + 1; if(currentTrackId === id){ paintPlays(t); document.dispatchEvent(new CustomEvent('gm:track-extras', { detail: { track: t } })); } }
  }).catch(()=>{});
}

function togglePlayTrack(id){
  if(currentTrackId === id){
    if(playerAudio.paused){
      scrollCurrentTrackIntoView(id);
      playerAudio.play();
    } else {
      playerAudio.pause();
    }
  } else {
    playTrackId(id);
  }
}

// ---------------- Queue-driven navigation ----------------
// Played items live in the backend queue (state.history), so Previous, the queue panel and other devices
// all see the same past. Nothing is kept client-side.

async function ensureTrackCached(id){
  // Queue items only carry an ID.  The player needs the lightweight track
  // shape (`track`, `artist`, `album`, etc.), not the full /details payload.
  // A /details response has `editable`/`metadata` sections instead, so
  // caching it here makes the player display "(untitled)" even though the
  // audio stream and cover art still resolve correctly.
  const cached = trackCache.get(id);
  if(cached && Object.prototype.hasOwnProperty.call(cached, 'track')){
    return cached;
  }
  try{
    const t = await apiGet(`/api/tracks/${id}`);
    trackCache.set(id, t);
    return t;
  }catch(err){
    console.warn('Could not load track metadata for queue item', id, err);
    return null;
  }
}

// Start local playback of whatever the backend queue now has as `current`.
async function playQueueCurrent(state){
  const item = state && state.current;
  if(!item) return false;
  const track = await ensureTrackCached(item.track_id);
  if(!track) return false;
  playTrackId(item.track_id);
  return true;
}

// ---------------- Media Session ----------------
// Tells the browser and the phone what is playing: the lock-screen / notification card with its buttons, and, on Android,
// the "this page is playing music" status that keeps playback going with the screen off. Without it Firefox treats the
// page as an ordinary tab and may freeze it after a track or two. Chrome keeps playing either way.
const mediaSession = ('mediaSession' in navigator) ? navigator.mediaSession : null;
function updateMediaSession(t, id){
  if(!mediaSession || !t || typeof MediaMetadata === 'undefined') return;
  try{
    const cover = new URL(`/api/tracks/${encodeURIComponent(id)}/cover`, location.href).href;
    mediaSession.metadata = new MediaMetadata({
      title: GM.trackTitle(t) || '(untitled)',
      artist: GM.displayArtist(t) || '',
      album: GM.albumName(t.album || ''),
      artwork: [{ src: cover, sizes: '512x512' }],
    });
  }catch(_){ /* metadata is cosmetic */ }
}
let lastPositionPush = 0;
function updateMediaPosition(force){
  if(!mediaSession || !mediaSession.setPositionState) return;
  const now = Date.now();
  if(!force && now - lastPositionPush < 4000) return;
  const duration = playerAudio.duration;
  if(!isFinite(duration) || duration <= 0) return;
  lastPositionPush = now;
  try{ mediaSession.setPositionState({ duration, position: Math.max(0, Math.min(duration, playerAudio.currentTime || 0)), playbackRate: playerAudio.playbackRate || 1 }); }catch(_){}
}
if(mediaSession){
  const on = (action, fn)=>{ try{ mediaSession.setActionHandler(action, fn); }catch(_){ /* an action this browser lacks */ } };
  on('play', ()=>{ if(currentTrackId !== null) playerAudio.play().catch(()=>{}); });
  on('pause', ()=>{ playerAudio.pause(); });
  on('stop', ()=>{ playerAudio.pause(); });
  on('previoustrack', ()=> previousQueue());
  on('nexttrack', ()=> skipNext());
  on('seekbackward', d=>{ playerAudio.currentTime = Math.max(0, playerAudio.currentTime - ((d && d.seekOffset) || 10)); updateMediaPosition(true); });
  on('seekforward', d=>{ playerAudio.currentTime = Math.min(playerAudio.duration || Infinity, playerAudio.currentTime + ((d && d.seekOffset) || 10)); updateMediaPosition(true); });
  on('seekto', d=>{ if(d && isFinite(d.seekTime)){ playerAudio.currentTime = d.seekTime; updateMediaPosition(true); } });
  playerAudio.addEventListener('play', ()=>{ mediaSession.playbackState = 'playing'; });
  // A track that ends fires `pause` first; the next one is already on its way, so the card must not flicker to "paused".
  playerAudio.addEventListener('pause', ()=>{ if(!playerAudio.ended) mediaSession.playbackState = 'paused'; });
  playerAudio.addEventListener('loadedmetadata', ()=> updateMediaPosition(true));
  playerAudio.addEventListener('seeked', ()=> updateMediaPosition(true));
  playerAudio.addEventListener('timeupdate', ()=> updateMediaPosition(false));
}

// ---------------- Next track without a pause ----------------
// The usual path (advanceQueue) asks the server to advance the queue and looks the track up BEFORE it touches the
// audio element. With the screen off that silent gap is when a phone browser freezes the page, and playback stops after a
// track or two. The queue already holds what comes next (shuffle is applied by the queue itself), so when the track
// is known the next one starts in the same task and the server catches up afterwards.
const hasTrackShape = id => { const t = trackCache.get(id); return !!t && Object.prototype.hasOwnProperty.call(t, 'track'); };
let prefetchedFor = null;
function prefetchNext(){
  const next = GM.queue.getState().items[0];
  if(next) ensureTrackCached(next.track_id).catch(()=>{});
}
// The upcoming track's details are fetched as soon as the queue shows it (not only in the last 20 seconds of the playing
// one), so a skip pressed early still starts at once.
GM.queue.subscribe(() => prefetchNext());
let fastPending = null;
function advanceFast(){
  if(repeatMode === 2) return false;
  const next = GM.queue.getState().items[0];
  if(!next || !hasTrackShape(next.track_id)) return false;
  playTrackId(next.track_id);
  const p = GM.queue.advance().then(after=>{
    // Another device changed the queue meanwhile: follow the server, as the slow path does.
    if(after && after.current && after.current.id !== next.id && currentTrackId === next.track_id) playQueueCurrent(after);
  }).catch(err=>{ console.warn('Queue advance failed:', err); });
  fastPending = p;
  p.finally(() => { if(fastPending === p) fastPending = null; });
  return true;
}
// A skip pressed by hand (button, keybind, lock screen) takes the same quick path as a track ending. Presses are served
// one after another, each once the server has confirmed the one before, so a quick double press skips two tracks.
let skipChain = Promise.resolve();
function skipNext(){
  skipChain = skipChain.then(() => {
    if(advanceFast()) return fastPending;
    return advanceQueue();
  }).catch(() => {});
}

async function advanceQueue(){
  if(repeatMode === 2){
    playerAudio.currentTime = 0;
    playerAudio.play();
    return;
  }
  // Shuffle is applied by the queue itself (queue_store.set_shuffle), so the first upcoming item is always the
  // one that plays next: nothing to pick here.
  // Repeat-all: once nothing is left to play (and Auto DJ isn't supplying more), wrap to the oldest played item.
  const before = GM.queue.getState();
  if(repeatMode === 1 && !before.items.length && before.history.length){
    const wrapped = await GM.queue.jump(before.history[0].id).catch(err => { console.warn('Repeat-all wrap failed:', err); return null; });
    if(wrapped) await playQueueCurrent(wrapped);
    return;
  }
  const result = await GM.queue.advance().catch(err => { console.warn('Queue advance failed:', err); return null; });
  const after = result || GM.queue.getState();
  // Nothing was left to advance to (queue empty, Auto DJ off or dry): the same item is still current. Stop at the
  // start of it instead of replaying it.
  if(before.current && after.current && after.current.id === before.current.id){
    playerAudio.pause();
    try{ playerAudio.currentTime = 0; }catch(_){}
    return;
  }
  await playQueueCurrent(after);
}

async function previousQueue(){
  const state = GM.queue.getState();
  if(!state.history.length){
    if(currentTrackId){ playerAudio.currentTime = 0; playerAudio.play(); }
    return;
  }
  const result = await GM.queue.previous().catch(err => { console.warn('Queue previous failed:', err); return null; });
  if(result) await playQueueCurrent(result);
}

playerAudio.addEventListener('play', ()=>{ window.isPlaying = true; syncPlayingUI(); });
playerAudio.addEventListener('pause', ()=>{ window.isPlaying = false; syncPlayingUI(); });
playerAudio.addEventListener('ended', ()=>{
  // A finished track restarts from 0:00 next time (matters when the queue has nothing after it).
  try{ if(currentTrackId !== null) localStorage.setItem(NOW_PLAYING_KEY, JSON.stringify({ id: currentTrackId, t: 0 })); }catch(_){}
  if(!advanceFast()) advanceQueue();
});
playerAudio.addEventListener('loadedmetadata', ()=>{
  pSeek.max = String(playerAudio.duration || 0);
  pDuration.textContent = fmtTime(playerAudio.duration);
  if(resumeAt !== null){
    const t = resumeAt;
    resumeAt = null; // clearing it re-enables position saving
    if(isFinite(playerAudio.duration) && t < playerAudio.duration - 1) playerAudio.currentTime = t; // fires timeupdate, which repaints the seek bar
  }
});
// ---------------- Now-playing position persistence ----------------
// Remembers ONLY the current track and how far into it we are (one small entry, not a per-track history),
// so a reload or a later visit resumes the same song, paused, at the same spot. Per-device on purpose (like
// the rest of the client-side view state); the queue itself already lives on the server.
// Not saved while a resume seek is still pending (resumeAt !== null): a reload before metadata arrives
// would otherwise overwrite the saved position with 0:00.
const NOW_PLAYING_KEY = 'gm.nowPlaying.v1';
let resumeAt = null;      // seconds to seek to when the restored track's metadata loads
let lastPositionSave = 0;
function saveNowPlayingPosition(force){
  if(currentTrackId === null || resumeAt !== null) return;
  const now = Date.now();
  if(!force && now - lastPositionSave < 2000) return; // timeupdate fires ~4x/s; two seconds of slack is plenty
  const t = playerAudio.currentTime;
  if(!isFinite(t)) return;
  lastPositionSave = now;
  try{ localStorage.setItem(NOW_PLAYING_KEY, JSON.stringify({ id: currentTrackId, t: Math.round(t * 10) / 10 })); }catch(_){ /* quota / private mode */ }
}
playerAudio.addEventListener('pause', ()=> saveNowPlayingPosition(true));
window.addEventListener('pagehide', ()=> saveNowPlayingPosition(true));
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'hidden') saveNowPlayingPosition(true); });

// What the progress shows: the seek bar, the mini bar's line, the dock's line and the elapsed time. Nobody sees them while
// the page is hidden, so then they are left alone and painted once when it comes back (below). The elapsed text changes
// once a second, so it is written only when it does.
function paintProgress(){
  pSeek.value = String(playerAudio.currentTime);
  setRangeFill(pSeek);
  const dur = playerAudio.duration || 0;
  setMiniProgress(dur > 0 ? (playerAudio.currentTime / dur) * 100 : 0);
  const elapsed = fmtTime(playerAudio.currentTime);
  if(pElapsed.textContent !== elapsed) pElapsed.textContent = elapsed;
  syncDockProgress();
}
function onPlayerTimeUpdate(){
  saveNowPlayingPosition(false);
  if(seeking) return;
  if(!document.hidden) paintProgress();
  // Scrobbling and preloading the next track go on while the page is hidden: the music does.
  if(currentTrackId !== null) maybeScrobble(currentTrackId);
  const dur = playerAudio.duration || 0;
  if(dur > 0 && dur - playerAudio.currentTime < 20 && prefetchedFor !== currentTrackId){ prefetchedFor = currentTrackId; prefetchNext(); }
}
function repaintWhenVisible(){ if(!document.hidden && !seeking) paintProgress(); }
playerAudio.addEventListener('timeupdate', onPlayerTimeUpdate);
document.addEventListener('visibilitychange', repaintWhenVisible);
playerAudio.addEventListener('error', ()=>{
  if(currentTrackId === null) return;
  playerBar.classList.add('error');
  pTrack.textContent = "Couldn't play this track";
  window.isPlaying = false;
  syncPlayingUI();
});

pPlayPause.addEventListener('click', ()=>{
  if(currentTrackId === null) return;
  if(playerAudio.paused){
    scrollCurrentTrackIntoView(currentTrackId);
    playerAudio.play();
  } else {
    playerAudio.pause();
  }
});
pPrev.addEventListener('click', ()=> previousQueue());
pNext.addEventListener('click', ()=> skipNext());
pShuffle.addEventListener('click', ()=>{
  window.shuffleEnabled = !shuffleEnabled;
  syncPlayingUI();
  GM.queue.setShuffle(shuffleEnabled).catch(()=>{});
});
pRepeat.addEventListener('click', ()=>{
  // Repeat is player-local (off / all / one). Auto DJ is its own control in the queue panel.
  window.repeatMode = (repeatMode + 1) % 3;
  syncPlayingUI();
});

pFavorite.addEventListener('click', async ()=>{
  if(currentTrackId === null) return;
  const t = trackCache.get(currentTrackId); if(!t) return;
  const starred = !t.starred;
  pFavorite.disabled = true;
  try{
    const result = await apiPost(`/api/tracks/${currentTrackId}/favorite`, {starred});
    if(!result.ok) throw new Error(result.error || 'Navidrome rejected the favorite change');
    updateCachedTrack(currentTrackId, {starred});
    syncTrackExtras(trackCache.get(currentTrackId));
  }catch(err){ console.warn('Could not update Navidrome favorite:', err); }
  finally{ pFavorite.disabled = false; }
});

pRating.querySelectorAll('button').forEach(btn=>{
  const n = Number(btn.dataset.rating);
  btn.addEventListener('mouseenter', ()=>{
    pRating.setAttribute('data-hover-count', String(n));
  });
  btn.addEventListener('focus', ()=>{
    pRating.setAttribute('data-hover-count', String(n));
  });
  btn.addEventListener('mouseleave', ()=>{
    pRating.removeAttribute('data-hover-count');
  });
  btn.addEventListener('blur', ()=>{
    pRating.removeAttribute('data-hover-count');
  });
  btn.addEventListener('click', async ()=>{
    if(currentTrackId === null) return;
    const rating = Number(btn.dataset.rating);
    const t = trackCache.get(currentTrackId); if(!t) return;
    const next = Number(t.rating || 0) === rating ? 0 : rating;
    try{
      const result = await apiPost(`/api/tracks/${currentTrackId}/rating`, {rating: next});
      if(!result.ok) throw new Error(result.error || 'Navidrome rejected the rating');
      updateCachedTrack(currentTrackId, {rating: next});
      syncTrackExtras(trackCache.get(currentTrackId));
    }catch(err){ console.warn('Could not update Navidrome rating:', err); }
  });
});
pRating.addEventListener('mouseleave', ()=>{
  pRating.removeAttribute('data-hover-count');
});

document.addEventListener('keydown', e=>{
  const tag = e.target?.tagName;
  if(['INPUT','TEXTAREA','SELECT'].includes(tag) || e.target?.isContentEditable) return;
  if(e.key === ' '){ e.preventDefault(); if(currentTrackId !== null) playerAudio.paused ? playerAudio.play() : playerAudio.pause(); }
  else if(e.key === 'ArrowLeft'){ e.preventDefault(); if(currentTrackId !== null) playerAudio.currentTime = Math.max(0, playerAudio.currentTime - 5); }
  else if(e.key === 'ArrowRight'){ e.preventDefault(); if(currentTrackId !== null) playerAudio.currentTime = Math.min(playerAudio.duration || 0, playerAudio.currentTime + 5); }
  else if(e.key === 'MediaPlayPause'){ e.preventDefault(); if(currentTrackId !== null) playerAudio.paused ? playerAudio.play() : playerAudio.pause(); }
  else if(e.key === 'MediaTrackPrevious'){ e.preventDefault(); stepTrack(-1); }
  else if(e.key === 'MediaTrackNext'){ e.preventDefault(); stepTrack(1); }
  else if(e.key === 'MediaStop'){ e.preventDefault(); playerAudio.pause(); }   // like the Media Session's stop: pause, never hide the player
});

pSeek.addEventListener('input', ()=>{
  window.seeking = true;
  setRangeFill(pSeek);
  pElapsed.textContent = fmtTime(Number(pSeek.value));
});
pSeek.addEventListener('change', ()=>{
  playerAudio.currentTime = Number(pSeek.value);
  window.seeking = false;
});

// Click or drag on a progress line to jump there: the line along the bottom of the collapsed player (desktop) and the dock's
// progress line (phone). While the finger or mouse is down only the display follows (no audio seek per pixel); the audio jumps
// once, on release. The big seek slider above is a real range input and needs none of this.
function seekPreview(ratio){
  const dur = Number(playerAudio.duration);
  const t = Math.max(0, Math.min(1, ratio)) * dur;
  setMiniProgress(ratio * 100);
  dockProgress.style.setProperty('--dock-progress', Math.max(0, Math.min(100, ratio * 100)) + '%');
  pSeek.value = String(t);
  setRangeFill(pSeek);
  pElapsed.textContent = fmtTime(t);
  return t;
}
function bindSeekSurface(el){
  let dragging = false, last = 0;
  const ratioAt = e => { const r = el.getBoundingClientRect(); return r.width > 0 ? (e.clientX - r.left) / r.width : 0; };
  el.addEventListener('pointerdown', e=>{
    if((e.button !== undefined && e.button !== 0) || currentTrackId === null || !(Number(playerAudio.duration) > 0)) return;
    dragging = true; window.seeking = true;
    try{ el.setPointerCapture(e.pointerId); }catch(_){}
    e.preventDefault(); e.stopPropagation();
    last = seekPreview(ratioAt(e));
  });
  el.addEventListener('pointermove', e=>{ if(dragging) last = seekPreview(ratioAt(e)); });
  const finish = (e, commit)=>{
    if(!dragging) return;
    dragging = false;
    if(commit) playerAudio.currentTime = last;
    window.seeking = false;
    paintProgress();
  };
  el.addEventListener('pointerup', e=> finish(e, true));
  el.addEventListener('pointercancel', e=> finish(e, false));
  el.addEventListener('click', e=> e.stopPropagation());     // a tap here must not also open the full player
}
const miniSeek = document.createElement('div');
miniSeek.className = 'p-mini-seek';
miniSeek.setAttribute('aria-hidden', 'true');
playerBar.appendChild(miniSeek);
bindSeekSurface(miniSeek);
bindSeekSurface(dockProgress);

function syncVolReadout(){
  if(pVolReadout) pVolReadout.textContent = Math.round(Number(pVolume.value)) + '%';
}
// A small level indicator: it appears for a moment whenever the volume changes by key or wheel (the bar can be out of sight: the
// collapsed player, the floating dock), and not while the slider itself is dragged. Called by the key handler below and the wheel.
GM.flashVolume = () => flashVolHud();
const volHud = document.createElement('div');
volHud.className = 'vol-hud';
volHud.setAttribute('aria-hidden', 'true');
volHud.innerHTML = '<span class="vol-hud-icon"></span><span class="vol-hud-bar"><span></span></span><span class="vol-hud-num"></span>';
document.body.appendChild(volHud);
let volHudTimer = null;
function flashVolHud(){
  const pos = Math.round(Number(pVolume.value));
  volHud.querySelector('.vol-hud-icon').innerHTML = pos === 0 ? ICON_VOL_MUTE : (pos < 50 ? ICON_VOL_LOW : ICON_VOL_HIGH);
  volHud.querySelector('.vol-hud-bar > span').style.width = pos + '%';
  volHud.querySelector('.vol-hud-num').textContent = pos + '%';
  volHud.classList.add('show');
  clearTimeout(volHudTimer);
  volHudTimer = setTimeout(()=> volHud.classList.remove('show'), 1300);
}
pVolume.addEventListener('input', ()=>{
  const pos = Number(pVolume.value);
  const v = volGain(pos);
  playerAudio.volume = v;
  if(v > 0) window.lastVolume = v;
  try{ localStorage.setItem(VOL_KEY, String(pos)); }catch(_){}
  setRangeFill(pVolume);
  syncVolReadout();
  syncVolIcon(v);
});
// The mouse wheel over the volume bar: 2 steps per notch, 1 with Shift (the browser turns Shift+wheel sideways on some systems, hence deltaX).
pVolume.closest('.player-volume').addEventListener('wheel', e=>{
  e.preventDefault();
  const dir = (e.deltaY || e.deltaX) < 0 ? 1 : -1;
  const step = e.shiftKey ? 1 : 2;
  pVolume.value = String(Math.max(0, Math.min(100, Number(pVolume.value) + dir * step)));
  pVolume.dispatchEvent(new Event('input', { bubbles: true }));
  flashVolHud();
}, { passive: false });

function openVolPopup(){
  volPopup.classList.add('show');
  syncVolIcon(playerAudio.volume);
}
function closeVolPopup(){
  volPopup.classList.remove('show');
  syncVolIcon(playerAudio.volume);
}
pVolBtn.addEventListener('click', (e)=>{
  e.stopPropagation();
  if(!isMobileViewport() || volPopup.classList.contains('show')){      // desktop: the bar is always there, the button mutes
    const muted = playerAudio.volume > 0;
    playerAudio.volume = muted ? 0 : lastVolume;
    pVolume.value = String(volPos(playerAudio.volume));
    setRangeFill(pVolume);
    syncVolReadout();
    syncVolIcon(playerAudio.volume);
  } else {
    openVolPopup();
  }
});
document.addEventListener('click', (e)=>{
  if(!volPopup.classList.contains('show')) return;
  if(e.target === pVolBtn || volPopup.contains(e.target)) return;
  closeVolPopup();
});
document.addEventListener('keydown', e=>{ if(e.key === 'Escape' && volPopup.classList.contains('show')) closeVolPopup(); });

let nowPlayingReturnView = null;

// Desktop only: the phone has no Now Playing sheet, its player is always the dock.
function openNowPlaying(){
  if (isMobileViewport() || !playerBar.classList.contains('minimized')) return;
  nowPlayingReturnView = (window.GM && window.GM.router)
    ? window.GM.router.getCurrentView()
    : null;
  setCollapsed(false);
}

window.closeNowPlaying = function closeNowPlaying(){
  setCollapsed(true);
  const target = nowPlayingReturnView;
  nowPlayingReturnView = null;
  if (target && window.GM && window.GM.router) {
    window.GM.router.navigateTo(target, { recordHistory: false });
  }
}

// Tab hotkeys call this so the full-screen Now Playing sheet (phone layout) doesn't cover the new tab.
// Unlike closeNowPlaying it does not navigate anywhere: the caller is already going somewhere.
window.collapseNowPlaying = function collapseNowPlaying(){
  if(!isMobileViewport() || playerBar.classList.contains('minimized')) return;
  nowPlayingReturnView = null;
  setCollapsed(true);
};

function setCollapsed(collapsed){
  playerBar.classList.toggle('minimized', collapsed);
  document.body.classList.toggle('player-minimized', collapsed);
  pCollapse.title = collapsed ? 'Expand player' : 'Collapse player';
  pCollapse.setAttribute('aria-label', pCollapse.title);
  if(collapsed) closeVolPopup();
}
// The phone's player is always the dock: crossing into the phone layout folds an expanded desktop bar.
window.matchMedia('(max-width: 700px)').addEventListener('change', e=>{ if(e.matches) setCollapsed(true); });
pCollapse.addEventListener('click', ()=>{
  if(isMobileViewport()) return;
  setCollapsed(!playerBar.classList.contains('minimized'));
});
pMiniPlayPause.addEventListener('click', (e)=>{
  e.stopPropagation();
  if(currentTrackId === null) return;
  if(playerAudio.paused){
    scrollCurrentTrackIntoView(currentTrackId);
    playerAudio.play();
  } else {
    playerAudio.pause();
  }
});

pDetails.addEventListener('click', ()=>{
  if(currentTrackId === null) return;
  openDetailPanel(currentTrackId);
});

pClose.addEventListener('click', ()=>{
  const stoppedId = currentTrackId;
  try{ localStorage.removeItem(NOW_PLAYING_KEY); }catch(_){} // stopped on purpose: nothing to resume
  playerAudio.pause();
  playerAudio.removeAttribute('src');
  playerAudio.load();
  window.currentTrackId = null;
  window.isPlaying = false;
  pArtImg.removeAttribute('src');
  playerBar.classList.add('no-art');
  closeVolPopup();
  hidePlayerBar();
  closeArtLightbox();
  scrollCurrentTrackIntoView(stoppedId);
  syncPlayingUI();
});

function openArtLightbox(){
  if(playerBar.classList.contains('no-art') || !pArtImg.getAttribute('src')) return;
  artLightboxImg.src = pArtImg.src;
  artLightboxImg.alt = pTrack.textContent || '';
  artLightbox.classList.add('show');
  GM.ui.scrollLock.on('lightbox');
}
function closeArtLightbox(){
  artLightbox.classList.remove('show');
  GM.ui.scrollLock.off('lightbox');
}
// Every click that used to bring up the big cover (the player's art, the queue drawer's Now Playing art) now
// opens the playing track's ALBUM detail screen instead (static/js/details/album.js).
window.openCurrentAlbumDetails = function openCurrentAlbumDetails(){
  const t = currentTrackId !== null ? trackCache.get(currentTrackId) : null;
  if(!t) return;
  if(!t.album){ GM.ui.toast('This track has no album.'); return; }
  // The phone's Now Playing sheet is taller than the detail screen's layer: fold it down to the dock first.
  if(typeof window.collapseNowPlaying === 'function') window.collapseNowPlaying();
  GM.detail.open('album', { album: t.album, artist: t.album_artist || '', coverTrackId: t.id });
};
// Artist details for the playing track. The artist shown in the player (album artist, or the track artist on
// "Various Artists" compilations) decides which id is used.
window.openCurrentArtistDetails = function openCurrentArtistDetails(){
  const t = currentTrackId !== null ? trackCache.get(currentTrackId) : null;
  if(!t) return;
  const name = GM.displayArtist(t);
  if(!name){ GM.ui.toast('This track has no artist.'); return; }
  const isAlbumArtist = name === t.album_artist;
  if(typeof window.collapseNowPlaying === 'function') window.collapseNowPlaying();
  GM.detail.open('artist', { artist: name, artistId: (isAlbumArtist ? t.album_artist_id : t.artist_id) || '' });
};
document.getElementById('pArtistBtn').addEventListener('click', ()=> window.openCurrentArtistDetails());
// Phone: the detail screens are drawers of the dock. The cover and the album caption open the album screen and, with that
// screen showing, close it again; the artist caption does the same for the artist screen.
window.toggleCurrentAlbumDetails = function toggleCurrentAlbumDetails(){
  const t = currentTrackId !== null ? trackCache.get(currentTrackId) : null;
  if(!t) return;
  const cur = GM.detail.current();
  if(cur && cur.kind === 'album' && cur.ref.album === t.album && (cur.ref.artist || '') === (t.album_artist || '')){ GM.detail.close(); return; }
  window.openCurrentAlbumDetails();
};
window.toggleCurrentArtistDetails = function toggleCurrentArtistDetails(){
  const t = currentTrackId !== null ? trackCache.get(currentTrackId) : null;
  if(!t) return;
  const cur = GM.detail.current();
  if(cur && cur.kind === 'artist' && cur.ref.artist === GM.displayArtist(t)){ GM.detail.close(); return; }
  window.openCurrentArtistDetails();
};
pArt.addEventListener('click', ()=>{
  if(isMobileViewport()){ window.toggleCurrentAlbumDetails(); return; }
  if(playerBar.classList.contains('minimized')){ openNowPlaying(); return; }
  window.openCurrentAlbumDetails();
});
pArt.addEventListener('keydown', e=>{ if((e.key === 'Enter' || e.key === ' ') && e.target === pArt){ e.preventDefault(); pArt.click(); } });
artLightboxClose.addEventListener('click', closeArtLightbox);
artLightbox.addEventListener('click', e=>{ if(e.target === artLightbox) closeArtLightbox(); });
document.addEventListener('keydown', e=>{ if(e.key === 'Escape' && artLightbox.classList.contains('show')) closeArtLightbox(); });

setRangeFill(pSeek);
setRangeFill(pVolume);
syncVolReadout();
syncVolIcon(playerAudio.volume);

setCollapsed(true);
showPlayerBar();

syncTrackExtras({ starred: false, rating: 0 });

// Keep shuffle in sync with the backend queue so a toggle on one device reflects on the other
// (docs/QUEUE_DESIGN.md §10). Repeat is player-local; Auto DJ (state.autoplay) has its own button.
GM.queue.subscribe((state)=>{
  window.shuffleEnabled = state.shuffle;
  syncPlayingUI();

  // #2: first callback with a real current item wins; a later one is a live
  // update, not a boot event, so the flag prevents re-restoring.
  if(!bootRestoreDone && state.current && state.current.track_id){
    bootRestoreDone = true;
    restoreTrackIntoPlayer(state.current.track_id);
  }
});

/* ------------------------------------------------------------------ */
/* Keyboard shortcut bridge                                            */
/* ------------------------------------------------------------------ */

(function () {
  function tap(id) {
    var el = document.getElementById(id);
    if (el) el.click();
  }

  // Steps are slider positions, not gain (see volGain): 2 per key press, 1 for the fine keys.
  function setVolume(delta) {
    var slider = document.getElementById('pVolume');
    if (!slider) return;
    var v = parseFloat(slider.value) || 0;
    v = Math.max(0, Math.min(100, v + delta));
    slider.value = v;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    if (window.GM && GM.flashVolume) GM.flashVolume();
  }

  function seek(delta) {
    var audio = document.getElementById('playerAudio');
    if (!audio || !isFinite(audio.duration) || audio.duration <= 0) return;
    var t = Math.max(0, Math.min(audio.duration, audio.currentTime + delta));
    audio.currentTime = t;
    var bar = document.getElementById('pSeek');
    if (bar && audio.duration > 0) bar.value = (t / audio.duration) * 100;
  }

  function rate(stars) {
    var wrap = document.getElementById('pRating');
    if (!wrap) return;
    var btn = wrap.querySelector('button[data-rating="' + stars + '"]');
    if (btn) btn.click();
  }

  document.addEventListener('gm:keybind', function (ev) {
    var id = ev.detail && ev.detail.id;
    if (!id) return;

    switch (id) {
      case 'player.playpause': tap('pPlayPause'); break;
      case 'player.next':      tap('pNext');      break;
      case 'player.prev':      tap('pPrev');      break;
      case 'player.stop':      tap('pClose');     break;

      case 'player.volup':     setVolume(+2);     break;
      case 'player.voldown':   setVolume(-2);     break;
      case 'player.volupfine':   setVolume(+1);   break;
      case 'player.voldownfine': setVolume(-1);   break;
      case 'player.mute':
        var slider = document.getElementById('pVolume');
        if (slider) {
          if (!slider.dataset.prevVol || slider.dataset.prevVol === '0') {
            slider.dataset.prevVol = slider.value;
            slider.value = 0;
          } else {
            slider.value = slider.dataset.prevVol;
            slider.dataset.prevVol = '0';
          }
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          if (window.GM && GM.flashVolume) GM.flashVolume();
        }
        break;

      case 'player.seekFwd':   seek(+5);          break;
      case 'player.seekBack':  seek(-5);          break;

      case 'player.shuffle':   tap('pShuffle');   break;
      case 'player.repeat':    tap('pRepeat');    break;
      case 'player.favorite':  tap('pFavorite');  break;

      case 'player.rate1': rate(1); break;
      case 'player.rate2': rate(2); break;
      case 'player.rate3': rate(3); break;
      case 'player.rate4': rate(4); break;
      case 'player.rate5': rate(5); break;
    }
  });
})();
