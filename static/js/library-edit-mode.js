// Edit mode: load a saved smart playlist's rules into the Library, change them there, save them back.
// Classic script; attaches to window.GM.libEdit. Loaded after library-criteria.js. It reads and writes the Library's
// own globals (filters, sortKey, sortDir, randomSeed ... from state.js) at call time, like library-criteria.js does.
//
//   GM.libEdit.begin({id, name, criteria})  async; true once the Library is in edit mode. Asks before replacing an
//                                          edit already in progress. The caller navigates to #genres.
//   GM.libEdit.exit({restore})              THE ONLY WAY EDIT MODE ENDS. restore:true puts the Library's own filter and
//                                          sort (the stash) back; false leaves the working filter as it is.
//   GM.libEdit.save()                       PUT only the rules; name, comment and visibility are not touched.
//   GM.libEdit.saveAsNew()                  the save dialog, prefilled from the held options; exits when it saves.
//   GM.libEdit.discard()                    confirm if the rules changed, then exit({restore: true}).
//   GM.libEdit.active() / target()          is edit mode on / {id, name}
//   GM.libEdit.buildCriteria()              the complete criteria to save (working filter + held options + sort)
//   GM.libEdit.sort()                       the working sort keys (primary from the Library menu, the rest held)
//   GM.libEdit.isRandom()                   the primary sort key is random
//   GM.libEdit.sortLabel()                  "Playlist sort: X" while the primary key is not a Library key, else null
//   GM.libEdit.onSortPicked(key, dir)       the Library sort menu replaced the primary key
//   GM.libEdit.restore()                    boot: re-enter edit mode from view state (before the first list request)
//   GM.libEdit.verify()                     async; ends edit mode when the playlist no longer exists
//   GM.libEdit.refresh()                    repaint the banner (after any change to the working filter)
//
// What is held: the playlist's limit, refresh delay, secondary sort keys, tie-break, "exclude missing" and unknown
// keys (extras) are not Library concepts, so they wait in `held` and go back unchanged. Rules the builder cannot
// edit (preserved) become opaque pills: they can be removed, not edited, and are re-emitted verbatim.
// State persists in view state group `libraryEdit`; the working filter already persists with the Library's.
(function(){
  const GM = window.GM, h = GM.h, ui = GM.ui;
  const LE = GM.libEdit = {};

  let st = null;   // {target:{id,name}, held, primaryKind:'library'|'playlist'|'none', primary, baseline, stash}
  let busy = false;

  const clone = v => JSON.parse(JSON.stringify(v));
  const vs = () => GM.viewState;
  const el = id => document.getElementById(id);
  const plural = (n, one) => `${n.toLocaleString()} ${n === 1 ? one : one + 's'}`;

  // Library sort key <-> catalogue field (library_sort_map), both directions.
  const sortMap = () => (GM.criteria.catalogue() || {}).library_sort_map || {};
  const keyOfField = field => Object.keys(sortMap()).find(k => sortMap()[k] === field) || null;
  const fieldLabel = field => GM.criteria.label(field);

  LE.active = () => !!st;
  LE.target = () => (st ? {id: st.target.id, name: st.target.name} : null);

  // ---- persistence ----------------------------------------------------------------------------------------
  function persist(){
    if(!vs()) return;
    if(!st){ vs().reset('libraryEdit'); return; }
    vs().set('libraryEdit', {active: true, target: st.target, held: st.held, primaryKind: st.primaryKind, primary: st.primary, baseline: st.baseline, stash: st.stash});
  }

  // ---- the working criteria -------------------------------------------------------------------------------
  const pillsToConditions = () => filters.pills.filter(p => !p.opaque).map(p => ({field: p.field, op: p.op, values: p.values.slice(), negate: !!p.negate}));
  const pillsToPreserved = () => filters.pills.filter(p => p.opaque).map(p => ({rule: clone(p.rule)}));

  // Primary key from the Library menu, secondary keys as the playlist had them.
  LE.sort = () => {
    if(!st) return [];
    const rest = st.held.sort.slice(1);
    if(st.primaryKind === 'library'){
      const field = sortMap()[sortKey] || sortMap().artist;
      return [{field, dir: field === 'random' ? 'asc' : (sortDir === -1 ? 'desc' : 'asc')}, ...rest];
    }
    if(st.primaryKind === 'playlist') return [clone(st.primary), ...rest];
    return [];
  };
  LE.isRandom = () => !!st && ((LE.sort()[0] || {}).field === 'random');

  LE.sortLabel = () => {
    if(!st || st.primaryKind === 'library') return null;
    return st.primaryKind === 'none' ? 'Playlist sort: none' : `Playlist sort: ${fieldLabel(st.primary.field)}`;
  };
  LE.sortDirLabel = () => (st && st.primaryKind === 'playlist' ? (st.primary.dir === 'desc' ? '▼' : '▲') : null);

  LE.onSortPicked = () => {
    if(!st) return;
    st.primaryKind = 'library';      // the Library menu now owns the first key
    st.primary = null;
    persist(); LE.refresh();
  };

  LE.buildCriteria = () => {
    if(!st) throw new Error('Not editing a playlist');
    return {
      search: (filters.search || '').trim(),
      conditions: pillsToConditions(),
      preserved: pillsToPreserved(),
      sort: LE.sort(),
      tiebreak: st.held.tiebreak,
      exclude_missing: st.held.exclude_missing,
      limit: clone(st.held.limit),
      refresh_delay: st.held.refresh_delay,
      extras: clone(st.held.extras),
    };
  };

  const hasRules = () => !!((filters.search || '').trim() || filters.pills.length);
  const changed = () => !!st && JSON.stringify(LE.buildCriteria()) !== st.baseline;

  // ---- banner ---------------------------------------------------------------------------------------------
  LE.refresh = () => {
    const banner = el('libEditBanner');
    if(!banner) return;
    banner.hidden = !st;
    if(!st) return;
    const msg = el('libEditMsg');
    msg.textContent = '';
    msg.append(h('span', {class: 'libedit-lead', text: 'Editing playlist '}), h('strong', {class: 'libedit-name', text: st.target.name}));
    if(changed()) msg.append(h('span', {class: 'libedit-dirty', text: ' · changed'}));
    const ok = hasRules() && !busy;
    el('libEditSave').disabled = !ok;
    el('libEditSaveNew').disabled = !hasRules() || busy;
    el('libEditDiscard').disabled = busy;
    el('libEditSave').title = hasRules() ? 'Save the rules to this playlist' : 'A smart playlist needs at least one rule or a search text';
  };

  function setBusy(on){
    busy = on;
    const b = el('libEditSave');
    if(b){ b.classList.toggle('is-busy', on); if(on) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); }
    LE.refresh();
  }

  // ---- begin ----------------------------------------------------------------------------------------------
  LE.begin = async ({id, name, criteria} = {}) => {
    if(!id || !criteria){
      ui.toast("This playlist's rules couldn't be read here, so they can't be edited.", {kind: 'error'});
      return false;
    }
    if(st){
      if(st.target.id === id) return true;
      const ok = await ui.confirm({
        title: 'Discard the current edit?',
        message: `You are editing <strong>${GM.escapeHtml(st.target.name)}</strong>. Discard those changes and edit <strong>${GM.escapeHtml(name)}</strong> instead?`,
        confirmLabel: 'Discard and switch', danger: true,
      });
      if(!ok) return false;
      LE.exit({restore: true});
    }
    try{
      await GM.criteria.load();
    }catch(err){
      ui.toast("Couldn't load the field list from the server.", {kind: 'error'});
      return false;
    }

    const c = criteria;
    if((c.conditions || []).some(x => x.field === 'playlist')) await GM.criteria.loadPlaylists({fresh: true}).catch(() => null);
    const sort = Array.isArray(c.sort) ? c.sort.map(k => ({field: k.field, dir: k.dir === 'desc' ? 'desc' : 'asc'})) : [];
    const first = sort[0] || null;
    const libKey = first ? keyOfField(first.field) : null;

    const stash = {search: filters.search, pills: clone(filters.pills), sortKey, sortDir, randomSeed};
    st = {
      target: {id, name: name || ''},
      held: {
        sort, tiebreak: c.tiebreak !== false, exclude_missing: c.exclude_missing !== false,
        limit: c.limit || {mode: 'none', value: 0}, refresh_delay: c.refresh_delay || null, extras: c.extras || {},
      },
      primaryKind: !first ? 'none' : (libKey ? 'library' : 'playlist'),
      primary: first && !libKey ? clone(first) : null,
      baseline: '',
      stash,
    };

    // The working filter replaces the Library's: search, one pill per condition, one opaque pill per preserved rule.
    GM.conditionEditor.close();
    filters.search = c.search || '';
    searchInput.value = filters.search;
    clearSearch.classList.toggle('show', !!filters.search);
    filters.pills = GM.libCriteria.canonicalize([
      ...(c.conditions || []),
      ...(c.preserved || []).map(p => ({opaque: true, rule: p.rule})),
    ]);
    if(libKey){
      sortKey = libKey;
      sortDir = first.dir === 'desc' ? -1 : 1;
      if(libKey === 'random') randomSeed = newRandomSeed();
    }
    currentPage = 1;
    st.baseline = JSON.stringify(LE.buildCriteria());
    persistGenresState();
    persist();
    syncViewMenu();
    onFiltersChanged(true);
    LE.refresh();
    return true;
  };

  // ---- exit (the one way out) -----------------------------------------------------------------------------
  LE.exit = ({restore = true} = {}) => {
    if(!st) return;
    const s = st;
    st = null;
    busy = false;
    persist();                                  // clears the libraryEdit group
    GM.conditionEditor.close();
    if(restore && s.stash){
      filters.search = s.stash.search || '';
      searchInput.value = filters.search;
      clearSearch.classList.toggle('show', !!filters.search);
      filters.pills = GM.libCriteria.canonicalize(s.stash.pills);
      sortKey = GM.libCriteria.SORT_KEYS.includes(s.stash.sortKey) ? s.stash.sortKey : 'added';
      sortDir = s.stash.sortDir === 1 ? 1 : -1;
      randomSeed = s.stash.randomSeed || '';
      currentPage = 1;
      persistGenresState();
    }
    syncViewMenu();
    onFiltersChanged(true);
    LE.refresh();
  };

  // ---- save / save as new / discard -----------------------------------------------------------------------
  LE.save = async () => {
    if(!st || busy || !hasRules()) return;
    const {id, name} = st.target;
    setBusy(true);
    try{
      const res = await GM.api.put('/api/playlists/' + encodeURIComponent(id), {criteria: LE.buildCriteria()});
      const label = (res.playlist && res.playlist.name) || name;
      const count = res.track_count;
      busy = false;
      LE.exit({restore: true});
      ui.toast(`Saved “${label}”${count == null ? '' : ` (${plural(count, 'track')})`}.`, {
        kind: 'ok',
        action: {label: 'Open', onClick: () => { if(vs()) vs().set('playlists', {activeId: id}); location.hash = '#playlists'; }},
      });
      if(res.region_snapshot) ui.toast(`Country / Area saved as ${res.region_snapshot} ${res.region_snapshot === 1 ? 'artist' : 'artists'} matching today.`, {kind: 'ok'});
      else if(res.local_copy) GM.smartPlaylist.notifyLocalCopy(res.local_copy);   // Country / Area rules: kept in a local copy on the server machine
    }catch(err){
      setBusy(false);
      if(await LE.verify()) ui.toast(err.message || 'Could not save the rules.', {kind: 'error', ms: 12000});
    }
  };

  LE.saveAsNew = async () => {
    if(!st || !hasRules()) return;
    try{ await GM.criteria.load(); }catch(err){ ui.toast("Couldn't load the field list from the server.", {kind: 'error'}); return; }
    GM.smartPlaylist.openSave({
      criteria: LE.buildCriteria(), matchCount: totalMatching, suggestedName: `${st.target.name} copy`,
      onSaved: () => LE.exit({restore: true}),
    });
  };

  LE.discard = async () => {
    if(!st || busy) return;
    if(changed()){
      const ok = await ui.confirm({
        title: 'Discard changes?', message: `The rule changes to <strong>${GM.escapeHtml(st.target.name)}</strong> have not been saved.`,
        confirmLabel: 'Discard', danger: true,
      });
      if(!ok || !st) return;
    }
    LE.exit({restore: true});
  };

  // ---- restore on boot, and "the playlist is gone" --------------------------------------------------------
  LE.restore = () => {
    if(st || !vs()) return;
    const s = vs().get('libraryEdit');
    if(!s.active) return;
    const ok = s.target && s.target.id && s.held && Array.isArray(s.held.sort) && s.stash && typeof s.baseline === 'string'
      && ['library', 'playlist', 'none'].includes(s.primaryKind);
    if(!ok){                                    // unreadable state: never leave a ghost filter behind
      vs().reset('libraryEdit');
      if(s.stash) LE.restoreStash(s.stash);
      return;
    }
    st = {target: s.target, held: s.held, primaryKind: s.primaryKind, primary: s.primary, baseline: s.baseline, stash: s.stash};
    LE.refresh();
  };

  LE.restoreStash = stash => {
    filters.search = stash.search || '';
    filters.pills = GM.libCriteria.canonicalize(stash.pills);
    if(GM.libCriteria.SORT_KEYS.includes(stash.sortKey)) sortKey = stash.sortKey;
    sortDir = stash.sortDir === 1 ? 1 : -1;
    randomSeed = stash.randomSeed || '';
    persistGenresState();
  };

  LE.verify = async () => {
    if(!st) return false;
    const {id, name} = st.target;
    let list;
    try{ list = (await GM.api.get('/api/playlists')).playlists; }catch(_){ return true; }   // cannot tell: keep editing
    if(!st || st.target.id !== id) return !!st;
    if(list.some(p => p.id === id)) return true;
    LE.exit({restore: true});
    ui.toast(`“${name}” no longer exists, so editing was cancelled.`, {kind: 'error'});
    return false;
  };

  // ---- wiring ---------------------------------------------------------------------------------------------
  el('libEditSave').addEventListener('click', LE.save);
  el('libEditSaveNew').addEventListener('click', LE.saveAsNew);
  el('libEditDiscard').addEventListener('click', LE.discard);
  // Another tab may delete the playlist while this one is editing it.
  document.addEventListener('visibilitychange', () => { if(!document.hidden && st) LE.verify(); });
  window.addEventListener('focus', () => { if(st) LE.verify(); });
})();
