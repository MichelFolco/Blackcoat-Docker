// Album detail screen (GM.detail kind "album"). ref = {album, artist, albumId?, coverTrackId?}
// Identity is (album, album artist) — the same key the Albums grid and the queue use.
(function(){
  const albumElement = d => ({kind: 'album', label: [d.artist, d.album].filter(Boolean).join(' - '), spec: {album: d.album, artist: d.artist}});
  const GM = window.GM;
  const q = o => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

  const ICON_PERSON = GM.ui.icons.person;
  const ICON_LINK = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
  const ICON_TAG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.6" fill="currentColor" stroke="none"/></svg>';

  // Track list: the queue's track cards (play / number, cover, title, artist), with the heart, the stars and a "⋯" on
  // every track. Disc headers only when the album really has several discs.
  //   - the number is the play button; a click anywhere else on the card plays from that track too;
  //   - "⋯" opens the track details panel, as in the Library tab.
  // A rating / favourite changed: keep this screen's track, the shared track cache and the player's heart in step.
  // Last.fm, MusicBrainz and ListenBrainz logo links after the artist. Without the URL / id Navidrome may not have, they go to the album's
  // Last.fm page by name and to a MusicBrainz release search.
  function extLinks(d){
    const enc = encodeURIComponent, esc = GM.escapeHtml, name = GM.albumName(d.album), artist = d.artist || '';
    const lastfm = d.lastfm_url || (artist ? `https://www.last.fm/music/${enc(artist)}/${enc(name)}` : `https://www.last.fm/search/albums?q=${enc(name)}`);
    const mb = d.musicbrainz_id ? `https://musicbrainz.org/release/${enc(d.musicbrainz_id)}` : `https://musicbrainz.org/search?type=release&query=${enc((name + ' ' + artist).trim())}`;
    const lb = d.musicbrainz_id ? `https://listenbrainz.org/release/${enc(d.musicbrainz_id)}/` : `https://listenbrainz.org/search/?search_term=${enc((name + ' ' + artist).trim())}&search_type=album`;
    const a = (href, icon, title) => `<a class="detail-ext-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}" aria-label="${esc(title)}">${icon}</a>`;
    return ` <span class="detail-ext-links">${a(lastfm, GM.ui.icons.lastfm, 'Open this album on Last.fm')}${a(mb, GM.ui.icons.musicbrainz, d.musicbrainz_id ? 'Open this release on MusicBrainz' : 'Search for this album on MusicBrainz')}${a(lb, GM.ui.icons.listenbrainz, d.musicbrainz_id ? 'Open this release on ListenBrainz' : 'Search for this album on ListenBrainz')}</span>`;
  }

  function annotated(t, patch){
    Object.assign(t, patch);
    try{
      updateCachedTrack(t.id, patch);
      if(String(window.currentTrackId) === String(t.id)) syncTrackExtras(trackCache.get(t.id));
    }catch(err){ /* the cache is a convenience: the change itself is saved */ }
  }

  // A title too long for its card slides back and forth so it can be read (keyframes: queue-marq).
  function fitTitles(list){
    list.querySelectorAll('.queue-row-title').forEach(box => {
      const text = box.firstElementChild;
      box.classList.remove('is-marquee');
      const over = text.scrollWidth - box.clientWidth;
      if(over > 2){
        box.style.setProperty('--marq', `-${over}px`);
        box.style.setProperty('--marq-s', `${Math.max(6, Math.round(over / 28))}s`);
        box.classList.add('is-marquee');
      }
    });
  }

  function renderTracks(el, d){
    const tracks = d.tracks;
    const ids = tracks.map(t => t.id);
    const multiDisc = d.disc_count > 1;
    const list = GM.h('div', {class: 'detail-tracks'});
    let disc = null;
    tracks.forEach(t => {
      if(multiDisc && (t.disc_no || 1) !== disc){
        disc = t.disc_no || 1;
        list.append(GM.h('div', {class: 'detail-disc', text: `Disc ${disc}`}));
      }
      // The title (it slides when too long), then stars, heart and ⋯ on the right. No cover: the whole screen is this album's.
      const row = GM.h('div', {class: 'queue-row detail-track-card ui-track-row', 'data-id': t.id, tabindex: '0', role: 'button', title: 'Play from this track', html:
        `<div class="queue-row-main"><div class="queue-row-title"><span class="detail-track-title-text">${GM.escapeHtml(GM.trackTitle(t))}</span></div></div>
         <span class="detail-track-annot"><span class="detail-track-rate"></span>${GM.controls.favoriteButtonHTML({starred: !!t.starred})}
           <button type="button" class="detail-track-more ui-icon-btn ui-icon-btn--sm" title="Track details" aria-label="Track details">${GM.ui.icon('more')}</button></span>`});
      row.querySelector('.detail-track-rate').append(GM.controls.ratingPicker({
        rating: t.rating || 0,
        onChange: async rating => {
          const r = await GM.api.post(`/api/tracks/${encodeURIComponent(t.id)}/rating`, {rating});
          if(!r.ok) throw new Error(r.error || 'rating failed');
          annotated(t, {rating});
        },
      }));
      const playHere = () => GM.player.play(t, {queue: ids, source: 'album', element: albumElement(d)});
      row.querySelector('.detail-track-more').addEventListener('click', e => { e.stopPropagation(); window.openDetailPanel(t.id); });
      row.addEventListener('click', e => { if(!e.target.closest('.detail-track-annot, a, .entity-link')) playHere(); });
      row.addEventListener('keydown', e => { if((e.key === 'Enter' || e.key === ' ') && e.target === row){ e.preventDefault(); playHere(); } });
      list.append(row);
    });
    // One delegated handler for every row's heart: optimistic, rolled back on failure. The rating is a ratingPicker (display ⇄ 5-star setter).
    list.addEventListener('click', async e => {
      const row = e.target.closest('.detail-track-card');
      if(!row) return;
      const t = tracks.find(x => String(x.id) === row.dataset.id);
      if(!t) return;
      const fav = e.target.closest('.p-favorite');
      if(fav){
        const next = fav.getAttribute('aria-pressed') !== 'true';
        GM.controls.setFavoriteState(fav, next);
        try{
          const r = await GM.api.post(`/api/tracks/${encodeURIComponent(t.id)}/favorite`, {starred: next});
          if(!r.ok) throw new Error(r.error || 'favorite failed');
          annotated(t, {starred: next});
        }catch(err){ GM.controls.setFavoriteState(fav, !next); GM.ui.toast("Couldn't update the favourite.", {kind: 'error'}); }
      }
    });
    el.append(list);
    requestAnimationFrame(() => fitTitles(list));
    if(typeof ResizeObserver !== 'undefined') new ResizeObserver(() => fitTitles(list)).observe(list);
  }


  GM.detail.register('album', {
    label: 'Album',

    load: ref => GM.api.get(`/api/albums/detail?${q({album: ref.album, artist: ref.artist || ''})}`),

    model(d, ctx){
      const artist = d.artist || 'Unknown artist';
      const played = async () => {
        // Same call the grid's play button makes: the backend queues the whole album in disc/track order.
        const res = await GM.api.post('/api/queue/play-album', {album: d.album, artist: d.artist, source: 'album'});
        if(res.started_track) GM.player.startTrack(res.started_track);
      };
      return {
        art: {src: `/api/tracks/${encodeURIComponent(d.cover_track_id)}/cover?size=1200`, alt: `${d.album} cover`},
        // Captions: "Thriller (1983)", then the album artist, then the label.
        title: d.year ? `${GM.albumName(d.album)} (${d.year})` : GM.albumName(d.album),
        // The background: a random picture from the album artist's folder (the cover stays in the frame).
        backdropPool: d.artist ? GM.api.get(`/api/artists/pictures?artist=${encodeURIComponent(d.artist)}`).then(r => (r && r.backdrop_pool) || []).catch(() => []) : [],
        titleTone: 'album',                  // green: the app's colour for albums (artist = amber, genre = teal)
        layout: window.matchMedia('(min-width: 701px)').matches ? 'stack' : undefined,   // desktop: the phone's one centred column
        subtitleHTML: (GM.entityLink.artist(d.artist, d.artist_id) || GM.escapeHtml(artist)) + extLinks(d),
        metaLine: (d.labels || []).join(', '),
        chips: d.genres,
        chipsSection: true,                  // a collapsible "Genres" section under the buttons
        // The description is on the cover: the quill (top left, on hover) opens it as a dark sheet.
        onFrame: frame => {
          GM.detailSheet.attach(frame, {text: d.description, label: 'Description'});
          // Clicking the cover shows it full screen.
          GM.imageViewer.zoomable(frame, () => ({images: [{src: `/api/tracks/${encodeURIComponent(d.cover_track_id)}/cover?size=1200`, alt: `${d.album} cover`}], title: d.year ? `${GM.albumName(d.album)} (${d.year})` : GM.albumName(d.album)}));
        },
        favorite: d.album_id ? {
          starred: d.starred,
          onChange: async starred => {
            const r = await GM.api.post(`/api/albums/${encodeURIComponent(d.album_id)}/favorite`, {starred});
            if(!r.ok) throw new Error(r.error || 'favorite failed');
            d.starred = starred;
          },
        } : null,
        rating: d.album_id ? {
          value: d.rating,
          onChange: async rating => {
            const r = await GM.api.post(`/api/albums/${encodeURIComponent(d.album_id)}/rating`, {rating});
            if(!r.ok) throw new Error(r.error || 'rating failed');
            d.rating = rating;
          },
        } : {value: d.rating},   // no Navidrome id yet: display only
        // One big play button; the first press opens two small trays, the second clears the queue and plays the album.
        // Left: identify (magnifier) and Show in Library (tag). Right: add to the queue, insert after the playing track.
        // Queue operations here never ask for confirmation.
        playTray: {
          onPlay: () => played().catch(() => GM.ui.toast("Couldn't play that album.", {kind: 'error'})),
          left: [
            {title: 'Identify with beets', icon: GM.ui.icons.identify, onClick: c => {
              c.closeAll();
              GM.identify.open({trackIds: d.tracks.map(t => t.id), mode: 'album'});
            }},
            {title: 'Show in Library', icon: ICON_TAG, onClick: c => {
              c.closeAll();
              GM.filters.showAlbum(d.album);
              location.hash = '#genres';
            }},
          ],
          right: [
            GM.controls.queueAction('add', () => {
              const n = d.tracks.length, what = `${n} track${n === 1 ? '' : 's'}`;
              GM.queue.add(d.tracks.map(t => t.id), {source: 'album', element: albumElement(d)})
                .then(() => GM.ui.toast(`Added ${what} to the queue.`))
                .catch(() => GM.ui.toast("Couldn't add the album to the queue.", {kind: 'error'}));
            }),
            GM.controls.queueAction('next', () => {
              const n = d.tracks.length, what = `${n} track${n === 1 ? '' : 's'}`;
              GM.queue.playNext(d.tracks.map(t => t.id), {source: 'album', element: albumElement(d)})
                .then(() => GM.ui.toast(`Inserted ${what} after the playing track.`))
                .catch(() => GM.ui.toast("Couldn't insert the album in the queue.", {kind: 'error'}));
            }),
          ],
        },
        sections: [
          {title: 'Tracks', collapsible: true, render: el => renderTracks(el, d)},
        ],
      };
    },
  });
})();
