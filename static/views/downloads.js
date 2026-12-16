// Downloads: add a link, watch the queue, and run beets on what arrives.
// All data and events come from GM.downloads (js/downloads.js), which keeps running while this view is closed;
// this module only draws it and forwards clicks.
const { ui, h } = window.GM;

let unsubscribe = null;
let beetsMenu = null;

let takeSearch = null;

export async function mount(root) {
  await ui.loadCss(window.GM.assetUrl('/assets/css/views/downloads.css'));
  const dl = window.GM.downloads;
  const PAGE = 30;
  let visible = PAGE;
  const rows = new Map();          // job id -> {el, refs}; cards are patched in place, so progress ticks stay cheap

  // No page header: the tab bar already names the page. Same toolbar row as Albums: search box, then the Beets button.
  const page = ui.page(root, {});
  const searchInput = h('input', {
    type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', id: 'dlSearch',
    placeholder: 'Search an artist, or paste a YouTube Music link\u2026', 'aria-label': 'Search an artist or paste a link',
  });
  const clearX = h('button', { class: 'clear-x', type: 'button', title: 'Clear', 'aria-label': 'Clear search' }, '\u00d7');
  const goBtn = ui.button({ label: 'Search', tone: 'soft', onClick: go });
  const beetsDot = h('span', { class: 'dl-dot', 'aria-hidden': 'true' });
  const beetsBtn = h('button', { class: 'ui-btn dl-beets-btn', type: 'button', 'aria-haspopup': 'true', title: 'beets: identify, review and folders' }, beetsDot, h('span', { text: 'Beets' }));
  const bar = h('div', { class: 'controls page-toolbar filter-bar' }, h('div', { class: 'search-box' }, searchInput, clearX), goBtn, beetsBtn);
  page.page.insertBefore(bar, page.body);

  // ---- Beets and folders: one popover. The queue cards show each download's own beets state; this holds the controls ----
  const autoBox = h('input', { type: 'checkbox', id: 'dlAutoId' });
  const autoLabel = h('label', { class: 'auto-update-toggle', for: 'dlAutoId' }, autoBox, h('span', { text: 'Identify automatically' }));
  const autoHint = h('div', { class: 'field-hint' });
  const destPath = h('span', { class: 'dl-path' });
  const destBtn = ui.button({ label: 'Change', tone: 'ghost', size: 'sm', title: 'Choose where downloads are saved', onClick: chooseSaveDir });
  const beetsFolder = h('span', { class: 'dl-path' });
  const beetsFolderBtn = ui.button({ label: 'Change', tone: 'ghost', size: 'sm', title: 'Choose the folder beets scans', onClick: chooseBeetsFolder });
  const waiting = h('span', { class: 'dl-fact-value' });
  const nomatchCount = h('span', { class: 'dl-fact-value' });
  const importBtn = ui.button({ label: 'Scan and import', tone: 'primary', size: 'sm', title: 'Run beets on the folder now', onClick: runImport });
  const reviewBtn = ui.button({ label: 'No match folder\u2026', tone: 'soft', size: 'sm', title: 'Browse the files beets could not match: move them into the library, match them by hand, or delete them', onClick: () => { beetsMenu.close(); openNoMatch(); } });
  const reviewFolderBtn = ui.button({ label: 'Review a folder\u2026', tone: 'ghost', size: 'sm', title: 'Review a different folder', onClick: () => { beetsMenu.close(); startReviewFolder(); } });
  const beetsStatus = h('div', { class: 'dl-status', 'aria-live': 'polite' });
  const beetsLog = h('pre', { class: 'dl-log' });
  const sect = t => h('div', { class: 'dl-menu-title', text: t });
  beetsMenu = ui.popover({ anchor: beetsBtn, content: h('div', { class: 'dl-menu' },
    sect('Beets'), beetsStatus,
    h('div', { class: 'dl-stats' },
      h('div', { class: 'dl-stat' }, waiting, h('span', { class: 'dl-dest-label', text: 'Waiting' })),
      h('div', { class: 'dl-stat' }, nomatchCount, h('span', { class: 'dl-dest-label', text: 'No match' }))),
    h('div', { class: 'dl-beets-actions' }, importBtn, reviewBtn, reviewFolderBtn),
    h('div', { class: 'field-group' }, autoLabel, autoHint),
    beetsLog,
    sect('Folders'),
    h('div', { class: 'dl-dest' }, h('span', { class: 'dl-dest-label', text: 'Saving to' }), destPath, destBtn),
    h('div', { class: 'dl-dest' }, h('span', { class: 'dl-dest-label', text: 'Scans' }), beetsFolder, beetsFolderBtn)) });

  // ---- Results (artist's albums as cards) above the queue (jobs as cards) ----------------------------------------
  const results = h('section', { class: 'dl-section', 'aria-live': 'polite' });
  results.hidden = true;
  const clearBtn = ui.button({
    label: 'Clear finished', tone: 'soft', size: 'sm',
    title: 'Remove the downloads that are done: matched, imported, or set aside in the NO MATCH folder (waiting and failed ones stay)', onClick: clearFinished,
  });
  const queueCount = h('span', { class: 'dl-count' });
  const queueList = h('div', { class: 'dl-ledger' });
  const moreBtn = ui.button({ label: 'Show more', tone: 'ghost', size: 'sm', onClick: () => { visible += PAGE; render(dl.get()); } });
  const more = h('div', { class: 'dl-more' }, moreBtn);
  const queue = h('section', { class: 'dl-section' },
    h('div', { class: 'dl-queue-head' }, h('h2', { class: 'dl-queue-title', text: 'Queue' }), queueCount, h('span', { class: 'dl-spacer' }), clearBtn),
    queueList, more);
  page.body.append(results, queue);

  // ---- Search box: a link starts a download, anything else searches an artist ---------------------------------------
  const isUrl = s => /^https?:\/\//i.test(s.trim());
  function syncBar() {
    const v = searchInput.value;
    clearX.classList.toggle('show', !!v);
    goBtn.textContent = isUrl(v) ? 'Add link' : 'Search';
  }
  searchInput.addEventListener('input', syncBar);
  searchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); go(); }
    else if (e.key === 'Escape') { searchInput.value = ''; syncBar(); closeResults(); }
  });
  clearX.addEventListener('click', () => { searchInput.value = ''; syncBar(); closeResults(); searchInput.focus(); });
  autoBox.addEventListener('change', async () => {
    const wanted = autoBox.checked;
    try { await dl.saveSettings({ auto_beet_start: wanted }); }
    catch (err) { autoBox.checked = !wanted; ui.toast(err.message, { kind: 'error' }); }
  });

  // ---- Artist search -> the best matching artist -> albums and singles as cards, marked when the library has them ----
  let searchSeq = 0;                 // a slower, older answer must never overwrite a newer one
  function closeResults() { searchSeq++; results.hidden = true; results.replaceChildren(); }
  function note(text, kind) { results.hidden = false; results.replaceChildren(h('p', { class: 'dl-res-note' + (kind ? ' is-error' : ''), text })); }

  async function go() {
    const q = searchInput.value.trim();
    if (!q) { closeResults(); searchInput.focus(); return; }
    if (isUrl(q)) { await startUrl(q, null, goBtn); return; }
    const mine = ++searchSeq;
    setBusy(goBtn, true);
    note('Searching YouTube Music\u2026');
    try {
      const artists = await dl.searchArtists(q);
      if (mine !== searchSeq) return;
      if (!artists.length) { note(`No artist found for \u201c${q}\u201d.`); return; }
      const artist = artists[0];
      const close = ui.iconButton({ icon: '\u00d7', tone: 'ghost', size: 'sm', title: 'Close the results', onClick: closeResults });
      const box = h('div', { class: 'dl-res-body' }, h('p', { class: 'dl-res-note', text: `Loading ${artist.name}\u2026` }));
      results.hidden = false;
      results.replaceChildren(h('div', { class: 'dl-queue-head' }, h('h2', { class: 'dl-queue-title', text: artist.name, title: artist.subscribers || '' }), h('span', { class: 'dl-spacer' }), close), box);
      const r = await dl.artistAlbums(artist.id);
      if (mine !== searchSeq) return;
      const marks = new Map();                      // title -> the cards' library markers, filled in once the library answers
      box.replaceChildren(...albumGroups(r, marks));
      markOwned(artist.name || r.name, marks, mine);
    } catch (err) {
      if (mine === searchSeq) note(err.message, 'error');
    } finally { if (mine === searchSeq) setBusy(goBtn, false); }
  }

  function albumGroups(r, marks) {
    const groups = [['Albums', r.albums], ['Singles and EPs', r.singles]].filter(([, list]) => list && list.length);
    if (!groups.length) return [h('p', { class: 'dl-res-note', text: 'This artist has no albums listed.' })];
    return groups.map(([label, list]) => h('div', { class: 'dl-res-group' },
      h('div', { class: 'dl-res-label' }, h('span', { text: label }), h('span', { class: 'dl-count', text: String(list.length) })),
      h('div', { class: 'album-grid dl-grid' }, ...list.map(a => albumCard(a, marks)))));
  }

  // Same card as the albums tab and the artist page's "Not in your library": cover, download arrow on top, title and year below.
  function albumCard(a, marks) {
    const thumb = a.thumb || (a.thumbs && a.thumbs[0]) || '';
    const btn = h('button', { class: 'missing-download', type: 'button', html: ui.icons.download, title: `Download ${a.title}`, 'aria-label': `Download ${a.title}` });
    const mark = h('span', { class: 'dl-res-own' });
    mark.hidden = true;
    const art = h('div', { class: 'album-card-art' + (thumb ? '' : ' no-art') },
      thumb ? h('img', { src: thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null, mark, btn);
    const sub = [a.type !== 'Album' ? a.type : '', a.explicit ? 'Explicit' : ''].filter(Boolean).join(' \u00b7 ');
    const card = h('div', { class: 'album-card' }, art,
      h('div', { class: 'album-card-info' },
        h('div', { class: 'album-card-title', title: a.title }, h('span', { class: 'album-card-title-text', text: a.title }), a.year ? h('span', { class: 'album-card-year', text: `(${a.year})` }) : null),
        sub ? h('div', { class: 'dl-card-sub', text: sub }) : null));
    btn.addEventListener('click', () => useAlbum(a, btn, thumb));
    if (!marks.has(a.title)) marks.set(a.title, []);
    marks.get(a.title).push({ mark, card });
    return card;
  }

  // One request for the whole list. Best effort: when it fails the cards simply carry no marker.
  async function markOwned(artistName, marks, mine) {
    try {
      const owned = await dl.ownedAlbums(artistName, Array.from(marks.keys()));
      if (mine !== searchSeq) return;
      for (const [title, level] of Object.entries(owned)) {
        for (const { mark, card } of marks.get(title) || []) {
          mark.hidden = false;
          mark.dataset.level = level;
          mark.textContent = level === 'exact' ? 'In library' : 'Similar';
          mark.title = level === 'exact' ? 'This album is already in your library' : 'Your library has an album with a very similar name (edition or spelling differs)';
          card.classList.toggle('is-owned', level === 'exact');
        }
      }
    } catch (_) { /* no markers */ }
  }

  async function useAlbum(a, btn, thumb) {
    btn.classList.add('is-busy'); btn.disabled = true;
    try {
      const r = await dl.albumLink(a.id);
      await startUrl(r.url, thumb);
    } catch (err) { ui.toast(err.message, { kind: 'error' }); }
    finally { btn.classList.remove('is-busy'); btn.disabled = false; }
  }

  // Link -> read its details -> review dialog (names, duplicate check) -> queue.
  async function startUrl(url, thumb, busyBtn) {
    if (busyBtn) setBusy(busyBtn, true);
    try {
      let details = null, problem = '';
      try { details = await dl.previewJob(url); }
      catch (err) { problem = err.message; }      // still let the person add it: the dialog says what failed
      const names = await reviewDownload(url, details, problem);
      if (!names) return;
      await dl.enqueue(url, { ...names, thumb: thumb || (details && details.thumb) || '' });
      if (isUrl(searchInput.value)) { searchInput.value = ''; syncBar(); }
    }
    catch (err) { ui.toast(err.message, { kind: 'error' }); }
    finally { if (busyBtn) setBusy(busyBtn, false); }
  }

  // The names a download will be tagged and filed under, editable before it starts. Resolves {artist, album} (plus
  // `replace`, the duplicates to overwrite, for "Download and overwrite"), or null when cancelled.
  // The library is checked for the same album (or single) as the names are typed; a duplicate turns the buttons into
  // Cancel / Download and overwrite (and, when the names only look alike, Download anyway).
  function reviewDownload(url, details, problem) {
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (done) return; done = true; resolve(v); m.close(); };
      const d = details || { artist: '', album: '', kind: 'playlist', track_count: 0, tracks: [], raw_artist: '' };
      const state = { matches: [], exact: false, checking: false, checked: false };
      const primary = () => { if (state.checking || state.exact) return; finish(read()); };
      const field = (label, value) => {
        const input = h('input', { class: 'ui-input', type: 'text', value, autocomplete: 'off', spellcheck: 'false', 'aria-label': label });
        input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); primary(); } });
        input.addEventListener('input', scheduleCheck);
        return { input, row: h('label', { class: 'dl-review-field' }, h('span', { class: 'dl-review-label', text: label }), input) };
      };
      const artist = field('Artist', d.artist), album = field('Album', d.album);
      const read = () => ({ artist: artist.input.value.trim(), album: album.input.value.trim() });

      const body = h('div', { class: 'dl-review' });
      if (problem) body.append(h('p', { class: 'dl-review-note', text: `Could not read details from the link (${problem}). Type the names, or leave them empty to let the download work them out.` }));
      body.append(artist.row, album.row);
      const dupBox = h('div', { class: 'dl-dup', 'aria-live': 'polite' });
      dupBox.hidden = true;
      body.append(dupBox);
      if (details && d.raw_artist && d.raw_artist !== d.artist) {
        body.append(h('p', { class: 'dl-review-note', text: `YouTube lists the artist as \u201c${d.raw_artist}\u201d; cleaned up here.` }));
      }
      if (d.tracks && d.tracks.length) {
        const count = d.track_count || d.tracks.length;
        body.append(h('div', { class: 'dl-review-tracks' },
          h('div', { class: 'dl-review-label', text: d.kind === 'track' ? 'Track' : `${count} track${count === 1 ? '' : 's'}` }),
          ...d.tracks.map(t => h('div', { class: 'dl-review-track', text: t })),
          count > d.tracks.length ? h('div', { class: 'dl-review-track', text: `+${count - d.tracks.length} more` }) : null));
      }
      body.append(h('p', { class: 'dl-review-note', text: 'Files are saved in a folder named \u201cArtist - Album\u201d, tagged with these names.' }));

      const cancel = ui.button({ label: 'Cancel', onClick: () => finish(null) });
      const ok = ui.button({ label: 'Download', tone: 'primary', onClick: primary });
      const anyway = ui.button({ label: 'Download anyway', tone: 'soft', title: 'Keep the existing one and download this as well', onClick: () => finish(read()) });
      const over = ui.button({ label: 'Download and overwrite', tone: 'danger-solid', title: 'The existing files are replaced once this download has imported; if it does not import they stay',
        onClick: () => finish({ ...read(), replace: state.matches }) });
      const m = ui.modal({ title: 'Review before downloading', body, buttons: [cancel, anyway, over, ok], onClose: () => { if (!done) { done = true; resolve(null); } } });

      const fmtSize = n => { const u = ['B', 'KB', 'MB', 'GB']; let i = 0, v = n || 0; while (v >= 1024 && i < 3) { v /= 1024; i++; } return (i ? v.toFixed(v >= 100 ? 0 : 1) : v) + ' ' + u[i]; };
      function paintButtons() {
        const dup = state.matches.length > 0;
        ok.style.display = dup ? 'none' : '';
        over.style.display = dup ? '' : 'none';
        anyway.style.display = dup && !state.exact ? '' : 'none';
        ok.disabled = state.checking;
      }
      function matchBlock(mt) {
        const files = h('div', { class: 'nmb-files', hidden: '' });
        mt.files.forEach(f => files.append(h('div', { class: 'nmb-file' }, h('span', { class: 'nmb-file-name', text: f.name }), h('span', { class: 'nmb-file-size', text: [f.format, fmtSize(f.size)].filter(Boolean).join(' \u00b7 ') }))));
        if (mt.track_count > mt.files.length) files.append(h('div', { class: 'nmb-file nmb-file--more', text: `+ ${mt.track_count - mt.files.length} more` }));
        const toggle = ui.button({ label: 'Show files', tone: 'ghost', size: 'sm', onClick: () => { files.hidden = !files.hidden; toggle.textContent = files.hidden ? 'Show files' : 'Hide files'; } });
        const facts = [`${mt.track_count} file${mt.track_count === 1 ? '' : 's'}`, mt.formats.join('/'), fmtSize(mt.size), mt.source === 'disk' ? 'in the music folder, not yet in Navidrome' : 'in your library'].filter(Boolean).join(' \u00b7 ');
        return h('div', { class: 'dl-dup-match' }, h('div', { class: 'dl-dup-title' }, h('span', { text: `${mt.artist} \u2014 ${mt.album}` }), toggle), h('div', { class: 'dl-dup-facts', text: facts }), files);
      }
      function paintDup() {
        dupBox.innerHTML = '';
        if (state.checking && !state.matches.length) { dupBox.hidden = false; dupBox.append(h('p', { class: 'dl-review-note', text: 'Checking your library\u2026' })); paintButtons(); return; }
        dupBox.hidden = !state.matches.length;
        if (state.matches.length) {
          dupBox.append(h('div', { class: 'dl-dup-head', text: state.exact ? 'Already in your library' : 'Looks like something you already have' }), ...state.matches.map(matchBlock),
            h('p', { class: 'dl-review-note', text: 'Download and overwrite replaces these files once the new download has imported; if it does not import, they stay.' }));
        }
        paintButtons();
      }
      let timer = null, seq = 0;
      function scheduleCheck() { clearTimeout(timer); timer = setTimeout(check, 450); }
      async function check() {
        const { artist: a, album: b } = read();
        const mine = ++seq;
        if (!a && !b) { state.matches = []; state.exact = false; state.checking = false; paintDup(); return; }
        state.checking = true; paintDup();
        try {
          const r = await dl.checkDuplicates(a, b, d.kind === 'track' ? 'track' : 'playlist', d.tracks || []);
          if (mine !== seq || done) return;
          state.matches = r.matches || []; state.exact = !!r.exact;
        } catch (err) {
          if (mine !== seq || done) return;
          state.matches = []; state.exact = false;      // a failed check must not block the download
        }
        state.checking = false; paintDup();
      }
      paintButtons();
      check();
      (d.artist ? album : artist).input.focus();
    });
  }

  async function chooseSaveDir() {
    const folder = await ui.folderPicker({ title: 'Save downloads to', start: dl.get().saveDir });
    if (folder) { try { await dl.saveSettings({ save_dir: folder }); } catch (err) { ui.toast(err.message, { kind: 'error' }); } }
  }

  async function chooseBeetsFolder() {
    const folder = await ui.folderPicker({ title: 'Folder beets scans', start: dl.importFolder() });
    if (folder) { try { await dl.saveScanPaths(folder); } catch (err) { ui.toast(err.message, { kind: 'error' }); } }
  }

  async function runImport() {
    try {
      const r = await dl.runImport();
      if (r && r.ok === false) ui.toast(r.error || `beets exited with code ${r.returncode}`, { kind: 'error' });
    } catch (err) { ui.toast(err.message, { kind: 'error' }); }
  }

  function openNoMatch() {
    if (dl.get().review) { window.GM.nomatchPanel.open(); return; }     // a review is open: back to it
    window.GM.nomatchBrowser.open();
  }

  async function startReviewFolder() {
    const folder = await ui.folderPicker({ title: 'Folder to review', start: dl.get().settings && dl.get().settings.no_match_dir });
    if (!folder) return;
    try { await dl.startReviewFolder(folder); } catch (err) { ui.toast(err.message, { kind: 'error' }); }
  }

  async function clearFinished() {
    try {
      const r = await dl.clearFinished();
      ui.toast(r && r.removed ? `Cleared ${r.removed} finished download${r.removed === 1 ? '' : 's'}.` : 'Nothing to clear.', { kind: r && r.removed ? 'ok' : 'info' });
    } catch (err) { ui.toast(err.message, { kind: 'error' }); }
  }

  async function removeJob(job) {
    const ok = await ui.confirm({
      title: 'Remove this download?',
      message: 'It leaves the list and the history. Files already downloaded are kept.',
      confirmLabel: 'Remove', danger: true,
    });
    if (!ok) return;
    try { await dl.deleteJob(job.id); } catch (err) { ui.toast(err.message, { kind: 'error' }); }
  }

  function setBusy(btn, busy) {
    btn.classList.toggle('is-busy', busy);
    btn.setAttribute('aria-busy', busy ? 'true' : 'false');
    btn.disabled = busy;
  }

  // ---- Rendering ----------------------------------------------------------------------
  // Each card shows one status chip: the download's phase until it finishes, then beets' state for it.
  const DL_LABEL = { pending: 'Waiting', downloading: 'Downloading', complete: 'Downloaded', partial: 'Partial', error: 'Failed' };

  // Queue ledger: one row per download, no cover. Columns: name and counts | progress | status chip and note | remove.
  function buildRow(job) {
    const del = ui.iconButton({ icon: ui.icons.trash, tone: 'ghost', size: 'sm', hoverDanger: true, title: 'Remove from the list', onClick: () => removeJob(rows.get(job.id).job) });
    del.classList.add('dl-row-del');
    const bar = ui.progress({ value: 0 });
    bar.classList.add('dl-row-bar');
    const title = h('div', { class: 'dl-row-title' });
    const stats = h('div', { class: 'dl-card-sub' });
    const libChip = h('span', { class: 'dl-lib-chip' });
    const libText = h('div', { class: 'dl-card-note' });
    const lib = h('div', { class: 'dl-row-status' }, libChip, libText);
    const err = h('div', { class: 'dl-job-error' });
    const el = h('article', { class: 'dl-job dl-row' },
      h('div', { class: 'dl-row-main' }, title, stats),
      h('div', { class: 'dl-row-prog' }, bar),
      lib, del, err);
    return { el, job, refs: { bar, title, stats, libChip, libText, lib, err } };
  }

  function patchRow(entry, job) {
    entry.job = job;
    const r = entry.refs;
    const phase = job.phase || 'pending';
    entry.el.dataset.phase = phase;
    const name = dl.jobTitle(job);
    r.title.textContent = name;
    r.title.title = (job.url || name) + (job.track && phase === 'downloading' ? `\nNow: ${job.track}` : '');
    r.bar.style.visibility = phase === 'pending' ? 'hidden' : '';
    r.bar.setValue(phase === 'complete' || phase === 'partial' ? 1 : (job.pct || 0));
    r.bar.setTone(phase === 'complete' ? 'ok' : phase === 'error' ? 'error' : null);
    const time = job.completed_at || (job.elapsed && job.elapsed !== '00:00' ? job.elapsed : '');
    r.stats.textContent = phase === 'pending' ? 'Waiting to start' : [`${job.done || 0} / ${job.total || 1} tracks`, time].filter(Boolean).join(' \u00b7 ');
    r.err.textContent = phase === 'error' || phase === 'partial' ? (job.error_msg || '') : '';
    r.err.hidden = !r.err.textContent;
    const info = libraryInfo(job);
    r.libChip.textContent = info ? info.label : (DL_LABEL[phase] || phase);
    r.libChip.dataset.status = info ? job.beets.status : phase;
    r.libText.textContent = info ? info.text : '';
    r.libText.hidden = !info;
    r.lib.title = info ? info.text + (info.title ? `\n${info.title}` : '') : '';
  }

  function render(state) {
    const jobs = dl.sortedJobs();
    const active = dl.activeCount();
    queueCount.textContent = jobs.length ? `${active ? active + ' active \u00b7 ' : ''}${jobs.length} total` : '';
    clearBtn.disabled = !jobs.some(isClearable);

    destPath.textContent = state.saveDir || '\u2026';
    destPath.title = state.saveDir || '';

    const ids = new Set(jobs.map(j => j.id));
    for (const id of Array.from(rows.keys())) if (!ids.has(id)) rows.delete(id);
    const els = jobs.slice(0, visible).map(job => {
      let entry = rows.get(job.id);
      if (!entry) { entry = buildRow(job); rows.set(job.id, entry); }
      patchRow(entry, job);
      return entry.el;
    });
    if (!state.loaded) queueList.replaceChildren(h('div', { class: 'dl-empty', text: 'Loading\u2026' }));
    else if (!els.length) queueList.replaceChildren(h('div', { class: 'dl-empty', html: ui.emptyState(ui.glyph('download'), 'Nothing in the queue yet. Search an artist or paste a link above.') }));
    else queueList.replaceChildren(...els);
    const remaining = Math.max(0, jobs.length - visible);
    more.hidden = remaining === 0;
    moreBtn.textContent = `Show ${Math.min(PAGE, remaining)} more`;

    // Beets popover and its toolbar button (dot: pulsing while beets works, amber when something waits for you)
    const s = state.settings || {};
    autoBox.checked = !!s.auto_beet_start;
    autoHint.textContent = s.auto_beet_start
      ? 'Each download goes to beets as soon as it finishes, one after another. The cards show where each one stands.'
      : 'Off: finished downloads wait until you press Scan and import.';
    beetsFolder.textContent = dl.importFolder() || '\u2026';
    beetsFolder.title = dl.importFolder();
    waiting.textContent = state.waiting == null ? '\u2014' : String(state.waiting);
    const busy = dl.beetsBusy();
    setBusy(importBtn, busy);
    importBtn.disabled = busy || !state.connected;
    nomatchCount.textContent = state.nomatchCount == null ? '\u2014' : String(state.nomatchCount);
    reviewBtn.textContent = state.review ? 'Open review' : 'No match folder\u2026';
    reviewBtn.disabled = !state.connected;
    reviewFolderBtn.disabled = !state.connected || busy;
    beetsDot.dataset.state = busy ? 'busy' : (state.review || state.nomatchCount > 0 || state.waiting > 0) ? 'attention' : '';

    if (state.review) {
      beetsStatus.textContent = dl.isOwner() ? 'A NO MATCH review is open.' : 'A NO MATCH review is open on another device.';
    } else if (busy) {
      beetsStatus.textContent = state.beets.kind === 'nomatch' ? 'beets is busy with a NO MATCH session.' : 'beets is identifying files\u2026';
    } else if (state.lastImport) {
      const r = state.lastImport;
      beetsStatus.textContent = r.error ? `Last run failed: ${r.error}` : r.ok ? (r.swept_count ? `Last run finished. ${r.swept_count} left-behind item${r.swept_count === 1 ? '' : 's'} moved to NO MATCH${sweptBreakdown(r.swept_reasons)}.` : 'Last run finished.') : `Last run ended with code ${r.returncode}.`;
    } else {
      beetsStatus.textContent = state.connected ? 'Idle.' : 'Connecting to the server\u2026';
    }
    beetsLog.textContent = (busy ? state.log : []).join('\n');
    beetsLog.hidden = !(busy && state.log.length);
  }

  unsubscribe = dl.subscribe(render);

  // A search asked for elsewhere (an artist page's "Not in your library" chip).
  takeSearch = () => {
    const q = window.GM.dlSearchRequest;
    if (!q) return;
    window.GM.dlSearchRequest = '';
    searchInput.value = q; syncBar(); go();
  };
  window.addEventListener('gm:dl-search', takeSearch);
  takeSearch();
}

// What beets is doing, or did, with a finished download (job.beets, set by the server as each one is queued, identified
// and settled; see service._identify_job and JobManager.apply_beets_results). Null while the download is still running or failed.
// "Clear finished" removes what needs nothing more (the server applies the same rule: JobManager.is_clearable).
const CLEARABLE = ['matched', 'imported', 'reviewed', 'as_is'];
const CLEARABLE_IF_MOVED = ['no_match', 'duplicate'];
const isClearable = j => {
  if (j.phase !== 'complete' && j.phase !== 'partial') return false;
  const b = j.beets || {};
  return CLEARABLE.includes(b.status) || (CLEARABLE_IF_MOVED.includes(b.status) && !!b.moved);
};

const LIB_LABEL = { waiting: 'Waiting for ID', queued: 'Queued for ID', identifying: 'Identifying\u2026', unresolved: 'Not identified', failed: 'beets failed', matched: 'Matched', no_match: 'No match', duplicate: 'Already in library', as_is: 'Imported as-is', imported: 'Imported', reviewed: 'Reviewed' };
function libraryInfo(job) {
  const b = job && job.beets;
  if (!b || !(job.phase === 'complete' || job.phase === 'partial')) return null;
  const match = b.title ? `${typeof b.pct === 'number' ? b.pct.toFixed(1) + '% \u00b7 ' : ''}${b.title}` : '';
  const moved = b.moved ? ' Moved to NO MATCH.' : '';
  const seen = match ? ` Best match seen: ${match}.` : '';
  let text = '';
  switch (b.status) {
    case 'waiting': text = 'Waiting for beets in the download folder.'; break;
    case 'queued': text = 'Finished downloading; beets takes it as soon as it is free.'; break;
    case 'identifying': text = 'beets is matching and tagging it now.'; break;
    case 'unresolved': text = 'beets ran but the files are still in the download folder. Review the folder, or scan it again.'; break;
    case 'failed': text = (b.error || 'beets could not run.') + ' The files are still in the download folder.'; break;
    case 'matched': text = match || 'beets applied a match.'; break;
    case 'no_match':
      text = (b.reason === 'silent' ? 'beets printed nothing about it: usually already recorded as imported, or unreadable files.' : 'No strong match.') + moved + seen;
      break;
    case 'duplicate': text = 'Already in your library, so beets skipped it.' + moved + seen; break;
    case 'as_is': text = 'No match applied; imported as it is.' + seen; break;
    case 'imported': text = 'Left the download folder.'; break;
    case 'reviewed': text = 'Left NO MATCH after a review.'; break;
    default: return null;
  }
  const rp = job.replace;
  if (rp && rp.state === 'replaced') text += ' The existing album was replaced.';
  else if (rp && rp.state === 'kept') text += ' The existing album was kept, because this one did not import.' + (rp.note ? ` (${rp.note})` : '');
  else if (rp && rp.state === 'failed') text += ' ' + (rp.note || 'Replacing the existing album failed.');
  else if (rp && (rp.state === 'pending' || rp.state === 'held')) text += ' Overwrite: the existing album is replaced once this imports.';
  return { label: LIB_LABEL[b.status] || b.status, text, title: b.source ? b.source.replace(/,\s*/g, ' \u00b7 ') : '' };
}

const SWEPT_LABEL = { duplicate: 'already in library', weak: 'no strong match', silent: 'no reason printed' };
function sweptBreakdown(reasons) {
  const parts = Object.entries(reasons || {}).map(([k, n]) => `${n} ${SWEPT_LABEL[k] || k}`);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

export function unmount() {
  if (takeSearch) { window.removeEventListener('gm:dl-search', takeSearch); takeSearch = null; }
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  if (beetsMenu) { beetsMenu.destroy(); beetsMenu = null; }
}
