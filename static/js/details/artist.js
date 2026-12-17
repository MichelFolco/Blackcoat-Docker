// Artist detail screen (GM.detail kind "artist"). ref = {artist, artistId?}
// `artistId` (Navidrome's id, carried on every track as artist_id / album_artist_id) is optional: without it the
// backend matches the NAME. Layout (desktop): left column = picture, heart + rating, genres, buttons, similar artists;
// right column = title, albums, biography.
(function(){
  const GM = window.GM;
  const enc = encodeURIComponent;
  const svg = p => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const ICON_TAG   = svg('<path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.6" fill="currentColor" stroke="none"/>');
  const ICON_LINK  = svg('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>');

  const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
  const albumRefs = d => d.albums.map(a => ({album: a.album, artist: a.artist}));

  // Round country flag (flag-icons, MIT): bundled in static/flags, so it works offline and on every OS.
  const flagSrc = code => /^[A-Za-z]{2}(-[A-Za-z]{2,3})?$/.test(code || '') ? `/assets/flags/${code.toLowerCase()}.svg` : '';


  // "From France, Bordeaux": the area (else the country), then where the artist began; one value when only one is
  // known or both are the same.
  function fromLine(d){
    const place = (d.area || d.country || '').trim(), began = (d.begin_area || '').trim();
    const vals = [place, began].filter((v, i, a) => v && a.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
    return vals.length ? `From ${vals.join(', ')}` : '';
  }

  // Two labelled rows. Navidrome's own similar artists show at once; ListenBrainz's are added when they arrive.
  const ROW = 10;
  function findInDownloads(name){
    GM.dlSearchRequest = name;
    GM.detail.closeAll();
    if(GM.router.getCurrentView() === 'downloads') window.dispatchEvent(new Event('gm:dl-search'));
    else GM.router.navigateTo('downloads');
  }

  function chipRow(el, label){
    const box = GM.h('div', {});
    const head = GM.h('h4', {class: 'detail-pics-label', text: label});
    const wrap = GM.h('div', {class: 'detail-chips'});
    box.append(head, wrap);
    el.append(box);
    return (items, make, emptyText) => {
      let shown = ROW;
      const paint = () => {
        wrap.replaceChildren(...items.slice(0, shown).map(make));
        if(!items.length) wrap.append(GM.h('span', {class: 'field-hint', text: emptyText}));
        if(items.length > shown){
          const more = GM.h('button', {type: 'button', class: 'detail-bio-more', text: `Show ${items.length - shown} more`});
          more.addEventListener('click', () => { shown = items.length; paint(); });
          wrap.append(more);
        }
      };
      paint();
    };
  }

  function renderSimilar(el, d){
    const owned = chipRow(el, 'In your library');
    const missing = chipRow(el, 'Not in your library');
    const ownedChip = s => {
      const b = GM.h('button', {type: 'button', class: 'chip detail-similar', text: s.name, title: `Open ${s.name}`});
      b.addEventListener('click', () => GM.detail.open('artist', {artist: s.name, artistId: s.id}));
      return b;
    };
    const missingChip = s => {
      const b = GM.h('button', {type: 'button', class: 'chip detail-similar-missing', text: s.name, title: `Find ${s.name} in Downloads`});
      b.addEventListener('click', () => findInDownloads(s.name));
      return b;
    };
    const local = d.similar;
    owned(local, ownedChip, 'Looking\u2026');
    missing([], missingChip, 'Looking\u2026');
    fetch(`/api/artists/similar?artist=${enc(d.artist)}${d.remote && d.musicbrainz_id ? `&mbid=${enc(d.musicbrainz_id)}` : ''}`)
      .then(r => { if(!r.ok) throw new Error(); return r.json(); })
      .then(res => {
        const seen = new Set(local.map(s => s.name.toLowerCase()));
        owned(local.concat(res.library.filter(s => !seen.has(s.name.toLowerCase()))), ownedChip, res.note || 'None of them yet.');
        missing(res.missing.filter(s => !seen.has(s.name.toLowerCase())), missingChip, res.note || 'You have all of them.');
      })
      .catch(() => {
        owned(local, ownedChip, 'Could not load suggestions.');
        missing([], missingChip, 'Could not load suggestions.');
      });
  }

  // The artist's albums as the Albums tab's cards: cover, title (year), and the same overlay: play in the middle,
  // heart and stars top right (summary pill + heart when not hovered; on touch the first tap reveals the controls).
  // Behaviour mirrors views/albums.js; a tap elsewhere on a card opens that album's details (Back returns here).
  function renderAlbums(el, d){
    if(!d.albums.length){
      el.innerHTML = GM.ui.emptyState(GM.ui.glyph('note'), 'No albums in the library for this artist.');
      return;
    }
    const C = GM.controls, esc = GM.escapeHtml;
    const isTouch = window.matchMedia('(hover: none)').matches;
    // The same small buttons as the album screen's picture frame, either side of the card's play button: identify and show in
    // the library on the left, add to the queue and play next on the right (shown on hover / after the first tap).
    const ico = d => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const ACT_ICONS = {
      identify: GM.ui.icons.identify,
      library: ico('<path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.6" fill="currentColor" stroke="none"/>'),
      queue: ico('<path d="M4 6h11M4 11h11M4 16h6"/><path d="M18 13v7M14.5 16.5h7"/>'),
      next: ico('<path d="M4 5h16M4 19h16M4 14h6"/><path d="M15 8v8M12 13l3 3 3-3"/>'),
    };
    const actBtn = (act, title) => `<button type="button" class="ui-icon-btn ui-icon-btn--sm player-control album-card-act" data-act="${act}" title="${title}" aria-label="${title}">${ACT_ICONS[act]}</button>`;
    const card = a => {
      const rating = Math.max(0, Math.min(5, Math.round(Number(a.rating) || 0)));
      return `<div class="album-card" data-cover-track-id="${esc(String(a.cover_track_id))}" data-album-id="${esc(a.album_id || '')}" data-album="${esc(a.album)}" data-artist="${esc(a.artist || '')}">
        <div class="album-card-art">
          <img src="/api/tracks/${enc(a.cover_track_id)}/cover?size=400" loading="lazy" alt="" onerror="this.closest('.album-card-art').classList.add('no-art'); this.remove();">
          ${C.ratingHTML({rating, extraClass: 'album-card-rating'})}
          ${C.favoriteButtonHTML({starred: !!a.starred, extraClass: 'album-card-fav'})}
          ${C.ratingSummaryHTML({rating, extraClass: 'album-card-rating-summary'})}
          ${C.playPauseButtonHTML({extraClass: 'album-card-play'})}
          <div class="album-card-tray">
            <div class="album-card-tray-side">${actBtn('identify', 'Identify with beets')}${actBtn('library', 'Show in Library')}</div>
            <div class="album-card-tray-side">${actBtn('queue', 'Add to queue')}${actBtn('next', 'Insert in queue (play next)')}</div>
          </div>
        </div>
        <div class="album-card-info">
          <div class="album-card-title"><span class="album-card-title-text">${esc(GM.albumName(a.album))}</span>${a.year ? `<span class="album-card-year">(${a.year})</span>` : ''}</div>
        </div>
      </div>`;
    };
    const grid = GM.h('div', {class: 'album-grid detail-album-cards', html: d.albums.map(card).join('')});
    let revealed = null;
    const collapse = () => { if(revealed){ delete revealed.dataset.revealed; revealed = null; } };
    grid.addEventListener('click', async ev => {
      const c = ev.target.closest('.album-card');
      if(!c) return;
      const albumId = c.dataset.albumId || '';
      if(isTouch && c.dataset.revealed !== 'true'){ collapse(); c.dataset.revealed = 'true'; revealed = c; return; }   // the first tap only reveals
      const act = ev.target.closest('.album-card-act');
      if(act){
        const ref = {album: c.dataset.album, artist: c.dataset.artist};
        const what = act.dataset.act;
        if(what === 'identify'){
          if(!albumId){ GM.ui.toast('This album has no Navidrome id yet: reload the library.', {kind: 'error'}); return; }
          GM.detail.closeAll(); GM.identify.open({albumIds: [albumId], mode: 'album'});
        } else if(what === 'library'){
          GM.detail.closeAll(); GM.filters.showAlbum(ref.album); location.hash = '#genres';
        } else {
          const mode = what === 'queue' ? 'add' : 'next';
          GM.api.post('/api/queue/play-albums', {albums: [ref], mode, source: 'album'})
            .then(() => GM.ui.toast(what === 'queue' ? 'Added the album to the queue.' : 'The album plays next.'))
            .catch(() => GM.ui.toast(what === 'queue' ? "Couldn't add the album to the queue." : "Couldn't queue the album.", {kind: 'error'}));
        }
        return;
      }
      const play = ev.target.closest('.album-card-play');
      const fav = ev.target.closest('.p-favorite');
      const star = ev.target.closest('.p-rating button[data-rating]');
      if(!play && !fav && !star){   // (the small action buttons returned above)
        GM.detail.open('album', {album: c.dataset.album, artist: c.dataset.artist, albumId, coverTrackId: c.dataset.coverTrackId});
        return;
      }
      if(play){
        if(play.disabled) return;
        play.disabled = true;
        try{
          const res = await GM.api.post('/api/queue/play-album', {album: c.dataset.album, artist: c.dataset.artist, source: 'album'});
          if(res.started_track) GM.player.startTrack(res.started_track);
        }catch(err){ GM.ui.toast("Couldn't play that album.", {kind: 'error'}); }
        finally{ play.disabled = false; }
        return;
      }
      if(!albumId){ GM.ui.toast('This album has no Navidrome id yet: reload the library.', {kind: 'error'}); return; }
      if(fav){
        const starred = fav.getAttribute('aria-pressed') !== 'true';
        C.setFavoriteState(fav, starred);
        fav.disabled = true;
        try{ const r = await GM.api.post(`/api/albums/${enc(albumId)}/favorite`, {starred}); if(!r.ok) throw new Error(r.error || 'favorite failed'); }
        catch(err){ C.setFavoriteState(fav, !starred); GM.ui.toast(`Couldn't update the favourite: ${(err && err.message) || 'unknown error'}`, {kind: 'error'}); }
        finally{ fav.disabled = false; }
        return;
      }
      const host = star.closest('.p-rating');
      const clicked = Number(star.dataset.rating), current = Number(host.dataset.rating) || 0, next = current === clicked ? 0 : clicked;
      C.setRatingState(host, next);
      const sum = c.querySelector('.album-card-rating-summary');
      try{
        const r = await GM.api.post(`/api/albums/${enc(albumId)}/rating`, {rating: next});
        if(!r.ok) throw new Error(r.error || 'rating failed');
        if(sum) sum.outerHTML = C.ratingSummaryHTML({rating: next, extraClass: 'album-card-rating-summary'});
      }catch(err){ C.setRatingState(host, current); GM.ui.toast(`Couldn't update the rating: ${(err && err.message) || 'unknown error'}`, {kind: 'error'}); }
    });
    if(isTouch) document.addEventListener('pointerdown', e => { if(!grid.isConnected) return; if(!e.target.closest('.album-card')) collapse(); }, true);
    el.append(grid);
  }

  // One group of pictures from the artist's folder (Jellyfin naming). A tile opens the
  // picture full size. Arrows browse within the group.
  function renderPictures(el, d, pics, kind){
    const grid = GM.h('div', {class: `detail-pics detail-pics--${kind}`});
    const images = pics.map(src => ({src, alt: `${d.artist} picture`}));
    pics.forEach((src, i) => {
      const tile = GM.h('button', {type: 'button', class: 'detail-pic', title: 'View picture'}, GM.h('img', {src, alt: '', loading: 'lazy', draggable: 'false'}));
      tile.querySelector('img').addEventListener('error', () => tile.remove());
      tile.addEventListener('click', () => GM.imageViewer.open({images, index: i, title: d.artist}));   // full screen; chevrons and the arrow keys browse
      grid.append(tile);
    });
    el.append(grid);
  }

  GM.detail.register('artist', {
    label: 'Artist',

    load: ref => GM.api.get(`/api/artists/detail?artist=${enc(ref.artist)}${ref.artistId ? `&artist_id=${enc(ref.artistId)}` : ''}${ref.mbid ? `&mbid=${enc(ref.mbid)}` : ''}`),

    model(d, ctx){
      const fallback = d.fallback_cover_track_id ? `/api/tracks/${enc(d.fallback_cover_track_id)}/cover?size=1200` : '';
      const local = d.local_art || {};                 // images found in the artist's folder; {} keeps the layout as it was
      const navArt = d.image_art ? `/api/artists/image?art=${enc(d.image_art)}&size=1200` : '';
      const pictures = [...(local.backdrops || []), local.thumb, local.clearart, ...(local.extras || [])].filter(Boolean);
      // The Pictures section lists every file, by type; `pictures` stays the frame / background pool (no logos or banners).
      const groups = [
        ['portrait', 'Portraits and other', [local.primary, local.thumb, ...(local.extras || [])]],
        ['background', 'Backgrounds', local.backdrops || []],
        ['logo', 'Logos', [...(local.logos || []), local.clearart]],
        ['banner', 'Banners', local.banners || []],
      ].map(([kind, label, list]) => ({kind, label, list: list.filter(Boolean)})).filter(g => g.list.length);
      const total = groups.reduce((n, g) => n + g.list.length, 0);
      const play = (mode, shuffle = false) => GM.api.post('/api/queue/play-albums', {albums: albumRefs(d), mode, source: 'album', shuffle, element: {kind: 'artist', label: d.artist, spec: {artist: d.artist}}});
      const playNow = shuffle => play('replace', shuffle).then(r => { if(r && r.started_track) GM.player.startTrack(r.started_track); })
        .catch(() => GM.ui.toast("Couldn't play this artist.", {kind: 'error'}));
      const playSet = {
        onPlay: () => playNow(false),
        onShuffle: () => playNow(true),
        onQueue: async () => {
          if(GM.queue.tooMany(d.track_count)) return;
          play('add').then(() => GM.ui.toast(`Added ${plural(d.track_count, 'track')} to the queue.`))
            .catch(() => GM.ui.toast("Couldn't add this artist to the queue.", {kind: 'error'}));
        },
      };
      const actions = [
        // What the Library filter does for an artist pill.
        {title: 'Show in Library', icon: ICON_TAG, onClick: c => {
          c.closeAll(); GM.filters.showArtist(d.artist); location.hash = '#genres';
        }},
      ];
      // Last.fm, MusicBrainz and ListenBrainz logo links under the name (the cover's button tray only has room for two buttons). Without the URL / id
      // Navidrome may not have, they go to the artist's Last.fm page by name and to a MusicBrainz search.
      const lastfmUrl = d.lastfm_url || `https://www.last.fm/music/${enc(d.artist)}`;
      const mbUrl = d.musicbrainz_id ? `https://musicbrainz.org/artist/${enc(d.musicbrainz_id)}` : `https://musicbrainz.org/search?type=artist&query=${enc(d.artist)}`;
      const lbUrl = d.musicbrainz_id ? `https://listenbrainz.org/artist/${enc(d.musicbrainz_id)}/` : `https://listenbrainz.org/search/?search_term=${enc(d.artist)}&search_type=artist`;
      const link = (href, icon, title) => `<a class="detail-ext-link" href="${GM.escapeHtml(href)}" target="_blank" rel="noopener noreferrer" title="${GM.escapeHtml(title)}" aria-label="${GM.escapeHtml(title)}">${icon}</a>`;
      const extLinks = `<span class="detail-ext-links">${link(lastfmUrl, GM.ui.icons.lastfm, 'Open this artist on Last.fm')}${link(mbUrl, GM.ui.icons.musicbrainz, d.musicbrainz_id ? 'Open this artist on MusicBrainz' : 'Search for this artist on MusicBrainz')}${link(lbUrl, GM.ui.icons.listenbrainz, d.musicbrainz_id ? 'Open this artist on ListenBrainz' : 'Search for this artist on ListenBrainz')}</span>`;

      return {
        subtitleHTML: extLinks,
        art: {
          src: local.primary || navArt || fallback || d.discover_image || '',
          fallback: local.primary ? (navArt || fallback) : fallback,
          alt: `${d.artist} picture`,
          // The folder's pictures that can be the frame's picture (the screen picks one square one at random).
          candidates: [local.primary, ...(local.backdrops || []), local.thumb, ...(local.extras || [])].filter(Boolean),
        },
        // The background is one of the folder's pictures at random (not the logo, banner or clear art), whatever the frame shows.
        backdropPool: [local.primary, ...(local.backdrops || []), local.thumb, ...(local.extras || [])].filter(Boolean),
        layout: 'stack',                    // one column: picture (logo and flag on it), location, play tray, genres, counter, albums ...
        title: d.artist,
        chips: d.genres,
        chipsSection: true,                  // a collapsible "Genres" section under the play tray
        // One line: "From France, Bordeaux" (area, then where the artist began; a missing or equal value is shown once).
        locationLine: fromLine(d),
        // On the picture: the quill (top left, on hover) opens the biography, the country flag sits bottom right.
        onFrame: frame => {
          GM.detailSheet.attach(frame, {text: d.bio, label: 'Biography'});
          // Clicking the picture shows it full screen, among the folder's pictures (the shown one first when it is not one of them).
          GM.imageViewer.zoomable(frame, img => {
            const shown = img.getAttribute('src') || '';
            const images = pictures.map(src => ({src, alt: `${d.artist} picture`}));
            let index = images.findIndex(p => p.src === shown);
            if(index < 0){ images.unshift({src: shown, alt: `${d.artist} picture`}); index = 0; }
            return {images, index, title: d.artist};
          });
          // Bottom left: the folder's logo.png (30px tall, taller for squarer logos); the artist's name as text when there is no logo.
          frame.append(GM.h('span', {class: 'detail-frame-scrim', 'aria-hidden': 'true'}));
          const name = GM.h('span', {class: 'detail-frame-name', text: d.artist});
          if(local.logo){
            const logo = GM.h('img', {class: 'detail-frame-logo', src: local.logo, alt: d.artist, title: d.artist, draggable: 'false'});
            logo.addEventListener('error', () => logo.replaceWith(name));
            logo.addEventListener('load', () => GM.detail.fitLogo(logo));   // squarer logos are drawn taller
            frame.append(logo);
            if(logo.complete) GM.detail.fitLogo(logo);
          } else frame.append(name);
          const flag = flagSrc(d.country_code);
          if(flag){
            const img = GM.h('img', {class: 'detail-flag', src: flag, alt: d.country || '', title: d.country || '', draggable: 'false'});
            img.addEventListener('error', () => img.remove());
            frame.append(img);
          }
        },
        favorite: d.artist_id ? {
          starred: d.starred,
          onChange: async starred => {
            const r = await GM.api.post(`/api/artists/${enc(d.artist_id)}/favorite`, {starred});
            if(!r.ok) throw new Error(r.error || 'favorite failed');
            d.starred = starred;
          },
        } : null,
        rating: d.artist_id ? {
          value: d.rating,
          onChange: async rating => {
            const r = await GM.api.post(`/api/artists/${enc(d.artist_id)}/rating`, {rating});
            if(!r.ok) throw new Error(r.error || 'rating failed');
            d.rating = rating;
          },
        } : null,
        // The standard play button with a tray on each side (first press opens, second clears the queue and plays).
        // Left: Show in Library, shuffled play. Right: add to the queue, insert after the playing track. No dialogs.
        playTray: d.remote ? null : {
          onPlay: () => playNow(false),
          left: [actions[0], {title: 'Play shuffled', icon: GM.ui.icons.shuffle, onClick: () => playNow(true)}],
          right: [
            GM.controls.queueAction('add', () => play('add').then(() => GM.ui.toast(`Added ${plural(d.track_count, 'track')} to the queue.`))
              .catch(() => GM.ui.toast("Couldn't add this artist to the queue.", {kind: 'error'}))),
            GM.controls.queueAction('next', () => play('next').then(() => GM.ui.toast(`Inserted ${plural(d.track_count, 'track')} after the playing track.`))
              .catch(() => GM.ui.toast("Couldn't insert this artist in the queue.", {kind: 'error'}))),
          ],
        },
        // Desktop: albums sit right of the cover under the title, then the biography; similar artists go in the
        // left column under the buttons (`side`). No stats block: the subtitle already carries the counts.
        albumTrackCount: `${plural(d.album_count ?? (d.albums || []).length, 'album')} · ${plural(d.track_count, 'track')}`,
        sections: [
          d.remote ? null : {title: 'Albums', collapsible: true, className: 'detail-albums-section', render: el => renderAlbums(el, d)},
          {title: 'Not in your library', collapsible: true, render: el => {
            // An artist you do not own: one button searches the whole artist in Downloads, the discography below downloads single albums.
            if(d.remote){
              const find = GM.h('button', {type: 'button', class: 'fa-btn', text: 'Find in Downloads'});
              find.addEventListener('click', () => findInDownloads(d.artist));
              el.append(find);
            }
            const box = GM.h('div', {});
            el.append(box);
            GM.artistMissing(box, d.artist);
          }},
          d.remote ? null : {title: total ? `Pictures (${total})` : 'Pictures', render: el => {
            const get = GM.h('button', {type: 'button', class: 'fa-btn', text: 'Get from Fanart.tv'});
            get.addEventListener('click', () => GM.artistFanart(d.artist, () => ctx.refresh()));
            el.append(get);
            groups.forEach(g => {
              el.append(GM.h('h4', {class: 'detail-pics-label', text: `${g.label} (${g.list.length})`}));
              renderPictures(el, d, g.list, g.kind);
            });
          }},
          {title: 'Similar artists', side: true, render: el => renderSimilar(el, d)},
        ].filter(Boolean),
      };
    },
  });
})();
