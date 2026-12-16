// ---------------- Genre browser panel ----------------
const genrePanelOverlay = document.getElementById('genrePanelOverlay');
const openGenreBrowser = document.getElementById('openGenreBrowser');
const closeGenrePanel = document.getElementById('closeGenrePanel');
const genrePanelSubtitle = document.getElementById('genrePanelSubtitle');
const genrePanelBody = document.getElementById('genrePanelBody');
const genreFilterInput = document.getElementById('genreFilterInput');
const clearGenreFilter = document.getElementById('clearGenreFilter');

let genreCounts = null; // cached [{name, count}, ...] for the lifetime of the panel session
let genrePanelSortKey = 'name', genrePanelSortDir = 1;
let genrePanelFilterText = '';
let genrePanelSelected = new Set(); // genre names currently selected (shows the action bar)

const genrePanelActions = document.getElementById('genrePanelActions');
const genreActionApply = document.getElementById('genreActionApply');
const genreActionDelete = document.getElementById('genreActionDelete');

function renderGenrePanelTable(){
  if(!genreCounts){
    genrePanelBody.innerHTML = `<tr><td colspan="2"><div class="genre-panel-empty">Loading…</div></td></tr>`;
    return;
  }
  const q = GM.fold(genrePanelFilterText.trim());
  let rows = q ? genreCounts.filter(g => GM.fold(g.name).includes(q)) : genreCounts.slice();

  rows.sort((a, b)=>{
    let cmp;
    if(genrePanelSortKey === 'count') cmp = a.count - b.count;
    else cmp = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    return cmp * genrePanelSortDir;
  });

  document.getElementById('genreSortArrowName').textContent = genrePanelSortKey === 'name' ? (genrePanelSortDir === 1 ? '▲' : '▼') : '';
  document.getElementById('genreSortArrowCount').textContent = genrePanelSortKey === 'count' ? (genrePanelSortDir === 1 ? '▲' : '▼') : '';

  genrePanelSubtitle.textContent = `${rows.length} genre${rows.length === 1 ? '' : 's'}`;

  if(!rows.length){
    genrePanelBody.innerHTML = `<tr><td colspan="2"><div class="genre-panel-empty">No genres match.</div></td></tr>`;
    return;
  }

  genrePanelBody.innerHTML = rows.map(g => {
    const cls = [];
    if(pillValues('genre').some(v => v.toLowerCase() === g.name.toLowerCase())) cls.push('active-genre');
    if(genrePanelSelected.has(g.name)) cls.push('panel-selected');
    return `
    <tr class="${cls.join(' ')}" data-name="${escapeHtml(g.name)}" data-count="${g.count}">
      <td>${escapeHtml(g.name)}</td>
      <td class="count-col">${g.count}</td>
    </tr>
  `;
  }).join('');
}

function updateGenrePanelActions(){
  const n = genrePanelSelected.size;
  genrePanelActions.classList.toggle('show', n > 0);
  genreActionApply.disabled = n !== 1;
  genreActionApply.title = n > 1 ? 'Select a single genre to apply it as a filter' : '';
  genreActionDelete.textContent = n > 1 ? `Delete ${n} genres` : 'Delete genre';
}

async function openGenrePanel(){
  genrePanelOverlay.classList.add('show');
  GM.ui.scrollLock.on('genre-panel');
  genreFilterInput.value = genrePanelFilterText;
  clearGenreFilter.classList.toggle('show', genrePanelFilterText.length > 0);
  genrePanelSelected.clear();
  updateGenrePanelActions();

  if(!genreCounts){
    renderGenrePanelTable();
    try{
      genreCounts = await apiGet('/api/genres');
    } catch(err){
      genrePanelBody.innerHTML = `<tr><td colspan="2"><div class="genre-panel-empty">Couldn't load genres. ${escapeHtml(err.message || '')}</div></td></tr>`;
      return;
    }
  }
  renderGenrePanelTable();
}

function closeGenrePanelFn(){
  genrePanelOverlay.classList.remove('show');
  GM.ui.scrollLock.off('genre-panel');
  genrePanelSelected.clear();
  updateGenrePanelActions();
}

openGenreBrowser.addEventListener('click', openGenrePanel);
closeGenrePanel.addEventListener('click', closeGenrePanelFn);
genrePanelOverlay.addEventListener('click', e=>{ if(e.target === genrePanelOverlay) closeGenrePanelFn(); });
document.addEventListener('keydown', e=>{ if(e.key === 'Escape' && genrePanelOverlay.classList.contains('show') && !deleteGenreOverlay.classList.contains('show')) closeGenrePanelFn(); });
genrePanelOverlay.addEventListener('touchmove', e=>{ if(e.target === genrePanelOverlay) e.preventDefault(); }, {passive:false});

genreFilterInput.addEventListener('input', ()=>{
  genrePanelFilterText = genreFilterInput.value;
  clearGenreFilter.classList.toggle('show', genrePanelFilterText.length > 0);
  renderGenrePanelTable();
});
clearGenreFilter.addEventListener('click', ()=>{
  genreFilterInput.value = '';
  genrePanelFilterText = '';
  clearGenreFilter.classList.remove('show');
  renderGenrePanelTable();
  genreFilterInput.focus();
});

document.querySelectorAll('.genre-panel-table th.sortable').forEach(th=>{
  th.addEventListener('click', ()=>{
    const key = th.dataset.key;
    if(genrePanelSortKey === key) genrePanelSortDir *= -1; else { genrePanelSortKey = key; genrePanelSortDir = 1; }
    renderGenrePanelTable();
  });
});

// Clicking a genre row toggles its membership in the selection (multi-select)
// rather than immediately applying — Apply only works with exactly one
// selected; Delete works with one or more.
genrePanelBody.addEventListener('click', e=>{
  const row = e.target.closest('tr[data-name]');
  if(!row) return;
  const name = row.dataset.name;
  if(genrePanelSelected.has(name)) genrePanelSelected.delete(name); else genrePanelSelected.add(name);
  updateGenrePanelActions();
  renderGenrePanelTable();
});

genreActionApply.addEventListener('click', ()=>{
  if(genrePanelSelected.size !== 1) return;
  const name = [...genrePanelSelected][0];
  closeGenrePanelFn();
  applyGenreFilter(name);
});

// ---------------- Delete genre(s) (library-wide, staged) ----------------
const deleteGenreOverlay = document.getElementById('deleteGenreOverlay');
const deleteGenreNames = document.getElementById('deleteGenreNames');
const deleteGenreCount = document.getElementById('deleteGenreCount');
const deleteGenreCapNote = document.getElementById('deleteGenreCapNote');
const deleteGenreCancel = document.getElementById('deleteGenreCancel');
const deleteGenreConfirm = document.getElementById('deleteGenreConfirm');
const DELETE_GENRE_CAP = 5000; // matches the "select all matching" cap elsewhere, applied per genre

// ---- Lastgenre ignore-list option (shown inside the delete modal) ----
const ignoreGenreSection = document.getElementById('ignoreGenreSection');
const ignoreGenreSelectAllRow = document.getElementById('ignoreGenreSelectAllRow');
const ignoreGenreSelectAll = document.getElementById('ignoreGenreSelectAll');
const ignoreGenreList = document.getElementById('ignoreGenreList');
let ignoreGenreChecked = new Set(); // names currently checked for ignore-listing

function renderIgnoreGenreSection(names){
  ignoreGenreChecked = new Set(names); // default: pre-checked for all being deleted
  ignoreGenreList.innerHTML = '';
  ignoreGenreList.className = names.length > 1 ? 'ignore-genre-list' : 'ignore-genre-list single';

  if(names.length > 1){
    ignoreGenreSelectAllRow.style.display = '';
    ignoreGenreSelectAll.checked = true;
    ignoreGenreSelectAll.indeterminate = false;
    names.forEach(name=>{
      const row = document.createElement('label');
      row.className = 'ignore-genre-row';
      row.innerHTML = `<input type="checkbox" checked data-genre="${escapeHtml(name)}"><span>"${escapeHtml(name)}"</span>`;
      ignoreGenreList.appendChild(row);
    });
  } else {
    // Single genre: fold the one option into the "select all" row itself,
    // no separate per-genre list needed.
    ignoreGenreSelectAllRow.querySelector('span').innerHTML =
      `Also add "${escapeHtml(names[0])}" to Last.fm ignore list <em>(applies to every artist)</em>`;
    ignoreGenreSelectAll.checked = true;
    ignoreGenreSelectAll.indeterminate = false;
  }
}

ignoreGenreSelectAll.addEventListener('change', ()=>{
  const checked = ignoreGenreSelectAll.checked;
  ignoreGenreList.querySelectorAll('input[type=checkbox]').forEach(cb=>{ cb.checked = checked; });
  ignoreGenreChecked = checked ? new Set([...genrePanelSelected]) : new Set();
});

ignoreGenreList.addEventListener('change', e=>{
  const cb = e.target.closest('input[type=checkbox][data-genre]');
  if(!cb) return;
  const name = cb.dataset.genre;
  if(cb.checked) ignoreGenreChecked.add(name); else ignoreGenreChecked.delete(name);
  const all = ignoreGenreList.querySelectorAll('input[type=checkbox]');
  const checkedCount = ignoreGenreList.querySelectorAll('input[type=checkbox]:checked').length;
  ignoreGenreSelectAll.checked = checkedCount === all.length;
  ignoreGenreSelectAll.indeterminate = checkedCount > 0 && checkedCount < all.length;
});

function getIgnoreGenreSelection(names){
  // For the single-genre layout there's no per-row checkbox - the top
  // toggle IS the selection.
  if(names.length === 1) return ignoreGenreSelectAll.checked ? [names[0]] : [];
  return names.filter(n => ignoreGenreChecked.has(n));
}

async function applyLastgenreIgnore(names){
  if(!names.length) return;
  try{
    const res = await fetch('/api/settings/lastgenre-ignore', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ genres: names })
    });
    const data = await res.json();
    if(!res.ok) throw new Error(data.detail || 'Failed to update ignore list');
    return data;
  } catch(err){
    return { error: err.message };
  }
}

function formatGenreNameList(names){
  const quoted = names.map(n => `"${n}"`);
  if(quoted.length <= 5) return quoted.join(', ');
  return `${quoted.slice(0,5).join(', ')}, and ${quoted.length - 5} more`;
}

function openDeleteGenreModal(names){
  const totalCount = names.reduce((sum, name)=>{
    const entry = genreCounts.find(g => g.name === name);
    return sum + (entry ? entry.count : 0);
  }, 0);
  deleteGenreNames.textContent = names.length === 1 ? `"${names[0]}"` : formatGenreNameList(names);
  const dupNote = names.length > 1 ? ' (tracks tagged with more than one of these are only counted once, but processed for each)' : '';
  deleteGenreCount.textContent = `${totalCount} track tag${totalCount === 1 ? '' : 's'}${dupNote}`;
  deleteGenreCapNote.textContent = names.some(name => (genreCounts.find(g => g.name === name)?.count || 0) > DELETE_GENRE_CAP)
    ? `One or more of these genres exceed ${DELETE_GENRE_CAP} tracks — only the first ${DELETE_GENRE_CAP} of each will be staged now. Write to files, then run Delete genre again to catch the rest.`
    : '';
  deleteGenreConfirm.disabled = false;
  deleteGenreConfirm.textContent = names.length > 1 ? 'Yes, remove them' : 'Yes, remove it';
  renderIgnoreGenreSection(names);
  deleteGenreOverlay.classList.add('show');
}

function closeDeleteGenreModal(){
  deleteGenreOverlay.classList.remove('show');
}

genreActionDelete.addEventListener('click', ()=>{
  if(genrePanelSelected.size === 0) return;
  openDeleteGenreModal([...genrePanelSelected]);
});

deleteGenreCancel.addEventListener('click', closeDeleteGenreModal);
deleteGenreOverlay.addEventListener('click', e=>{ if(e.target === deleteGenreOverlay) closeDeleteGenreModal(); });
document.addEventListener('keydown', e=>{ if(e.key === 'Escape' && deleteGenreOverlay.classList.contains('show')) closeDeleteGenreModal(); });

deleteGenreConfirm.addEventListener('click', async ()=>{
  const names = [...genrePanelSelected];
  if(!names.length) return;
  deleteGenreConfirm.disabled = true;

  const ignoreNames = getIgnoreGenreSelection(names);

  const succeeded = []; // {name, staged, total}
  const failed = []; // {name, error}

  for(const name of names){
    deleteGenreConfirm.textContent = names.length > 1 ? `Removing ${succeeded.length + failed.length + 1} of ${names.length}…` : 'Removing…';
    try{
      const data = await apiGet(`/api/genres/tracks?genre=${encodeURIComponent(name)}&limit=${DELETE_GENRE_CAP}`);
      data.tracks.forEach(t=>{
        trackCache.set(t.id, t);
        const p = getPending(t.id);
        // clear any staged add of this tag, case-insensitively, then stage removal
        [...p.add].forEach(g=>{ if(g.toLowerCase() === name.toLowerCase()) p.add.delete(g); });
        const actual = ciFind(t.genres, name) || name;
        p.remove.add(actual);
      });
      succeeded.push({ name, staged: data.tracks.length, total: data.total });
    } catch(err){
      failed.push({ name, error: err.message });
    }
  }

  closeDeleteGenreModal();
  closeGenrePanelFn();
  render();

  let ignoreResult = null;
  if(ignoreNames.length){
    ignoreResult = await applyLastgenreIgnore(ignoreNames);
  }

  const cappedLines = succeeded.filter(s => s.total > s.staged).map(s => `"${s.name}": staged ${s.staged} of ${s.total}`);
  const failedLines = failed.map(f => `"${f.name}": ${f.error}`);
  const parts = [];
  if(cappedLines.length) parts.push(`Some genres exceeded the cap and were partially staged — write them to files and run Delete genre again to catch the rest:\n${cappedLines.join('\n')}`);
  if(failedLines.length) parts.push(`Failed to stage:\n${failedLines.join('\n')}`);
  if(ignoreResult && ignoreResult.error) parts.push(`Couldn't update the Last.fm ignore list: ${ignoreResult.error}`);
  if(parts.length) alert(parts.join('\n\n'));
});