// Bridge between the Library tab's own state and the shared criteria model. Classic script; attaches to
// window.GM.libCriteria. It reads state.js's top-level `filters`, `sortKey`, `sortDir` and `totalMatching` only when
// called (never at load), so it can load before state.js.
//
// A Library pill IS a criteria condition: {field, op, values, negate}. Pills saved by older versions
// ({type: 'artist'|'album'|'genre', value}) are converted on boot by canonicalize().
//
//   GM.libCriteria.canonicalize(pills)  legacy or canonical pills -> canonical pills (bad ones dropped). While a saved
//                                  playlist is being edited (library-edit-mode.js) a pill can also be OPAQUE:
//                                  {opaque: true, rule}, a rule the builder cannot edit, kept and re-emitted verbatim.
//   GM.libCriteria.pruneUnknown()  drop pills whose field/operator the catalogue does not offer; true if any went
//   GM.libCriteria.pillValues(type) values of the plain "is" pills of one Library kind ('artist' | 'album' | 'genre' | 'country' | 'area')
//   GM.libCriteria.legacyPill(type, value)  a canonical pill for one of those kinds
//   GM.libCriteria.toLegacyPills() pills in the Rule List's {type, value} shape, or null if any pill cannot be one
//   GM.libCriteria.addable()       catalogue fields a pill can be made for (enabled, with operators)
//   GM.libCriteria.usesPlaylists() true while a pill is an "in playlist" rule (its names must be loaded to read well)
//   GM.libCriteria.canSave()       true while there is a search or a pill (a playlist with no rules is not allowed; Country / Area alone is saved as an artist list)
//   GM.libCriteria.SORT_KEYS       every Library sort key the server understands (the sort menu's keys)
//   GM.libCriteria.criteria(o)     the Library's filter (search + pills) as a criteria object, no sort;
//                                  {search: false} leaves the text out, {skip: i} leaves pill i out
//   GM.libCriteria.requestBody(o)  body for POST /api/criteria/tracks | track-ids: criteria, the Library sort key (the
//                                  server maps it), the random seed, group_albums and, unless {paged: false}, page and page_size
//   GM.libCriteria.fromLibrary()   filter and sort as a complete criteria object for saving (needs the catalogue)
//   GM.libCriteria.openSave()      open the "Save as smart playlist" dialog for the current Library view
//
// Every Library read (list, select-all, queue-all, suggestions) builds its request here; nothing else turns pills into
// query parameters. Later parts grow this file: canonical condition pills, edit mode.
(function(){
  const GM = window.GM;
  const LC = GM.libCriteria = {};

  // Library pill type -> catalogue field. The artist pill has always matched the ALBUM artist.
  const PILL_FIELD = {artist: 'albumartist', album: 'album', genre: 'genre', country: 'country', area: 'area'};

  const LEGACY_TYPE = {albumartist: 'artist', album: 'album', genre: 'genre'};
  const NO_VALUE_OPS = new Set(['missing']);

  LC.legacyPill = (type, value) => {
    const field = PILL_FIELD[type], v = String(value == null ? '' : value).trim();
    return field && v ? {field, op: 'is', values: [v], negate: false} : null;
  };

  // One pill of either shape -> canonical, or null when it is unusable (a pill is never half-valid in memory).
  const canon = p => {
    if(!p || typeof p !== 'object') return null;
    if(p.opaque) return p.rule && typeof p.rule === 'object' ? {opaque: true, rule: JSON.parse(JSON.stringify(p.rule))} : null;
    if('type' in p || 'value' in p) return LC.legacyPill(p.type, p.value);   // saved by an older version
    const field = String(p.field || '').trim().toLowerCase(), op = String(p.op || '');
    if(!field || !op || !Array.isArray(p.values)) return null;
    if(!NO_VALUE_OPS.has(op) && !p.values.length) return null;
    return {field, op, values: p.values.slice(), negate: !!p.negate};
  };
  LC.canonicalize = pills => (Array.isArray(pills) ? pills : []).map(canon).filter(Boolean);

  // The catalogue arrives after the first paint. Anything it does not offer (a field removed or not yet enabled, an
  // operator that no longer applies) is dropped rather than sent to the server to fail every request.
  LC.pruneUnknown = () => {
    const cat = GM.criteria.catalogue();
    if(!cat) return false;
    if(GM.libEdit && GM.libEdit.active()) return false;   // a playlist's own rules are never dropped silently
    const before = filters.pills.length;
    filters.pills = filters.pills.filter(p => {
      if(p.opaque) return true;
      const f = GM.criteria.field(p.field);
      return f && f.enabled && (f.ops || []).includes(p.op);
    });
    return filters.pills.length !== before;
  };

  LC.usesPlaylists = () => filters.pills.some(p => p.field === 'playlist');

  LC.addable = () => {
    const cat = GM.criteria.catalogue();
    return cat ? cat.fields.filter(f => f.enabled && f.type !== 'special' && (f.ops || []).length) : [];
  };

  const isPlainIs = (p, field) => p.field === field && p.op === 'is' && !p.negate;
  LC.pillValues = type => {
    const field = PILL_FIELD[type], out = [];
    filters.pills.forEach(p => { if(field && isPlainIs(p, field)) out.push(...p.values.map(String)); });
    return out;
  };

  // Rule List compatibility: its filters are {search, pills: [{type, value}]}, one value per pill, always "is".
  LC.toLegacyPills = () => {
    const out = [];
    for(const p of filters.pills){
      const type = LEGACY_TYPE[p.field];
      if(!type || p.op !== 'is' || p.negate || p.values.length !== 1) return null;
      out.push({type, value: String(p.values[0])});
    }
    return out;
  };

  // Country and Area are not kept by Navidrome; a playlist whose only rules are those is saved by the server as the artists
  // that match today (routes/playlists.py _region_snapshot), so any search or pill can be saved.
  LC.canSave = () => !!(filters.search.trim() || filters.pills.length);

  const conditions = (skip = -1) => filters.pills
    .filter((p, i) => i !== skip && !p.opaque)
    .map(p => ({field: p.field, op: p.op, values: p.values.slice(), negate: !!p.negate}));

  // A "filter object": the Tracks tab's search and pills as one queue element (null when nothing narrows the list).
  LC.queueElement = () => {
    const c = LC.criteria();
    const parts = c.conditions.map(x => `${x.field} ${x.negate ? 'not ' : ''}${x.op} ${x.values.join(', ')}`);
    if(c.search.trim()) parts.unshift(`“${c.search.trim()}”`);
    return parts.length ? {kind: 'filter', label: parts.join(' · '), spec: c} : null;
  };

  // Keys of the Library sort menu; the server maps each to a catalogue field (library_sort_map).
  LC.SORT_KEYS = ['added', 'track', 'track_no', 'artist', 'album', 'year', 'rating', 'plays', 'popularity', 'album_added', 'random'];

  // The typed text goes as typed: "led " narrows differently from "led", exactly as the list always has.
  // `search: false` leaves it out (the suggest popup takes the typed text separately).
  // Opaque pills ride along as `preserved`: the server cannot evaluate them locally and says so (skipped_preserved).
  LC.criteria = ({search = true, skip = -1} = {}) => ({
    search: search ? (filters.search || '') : '',
    conditions: conditions(skip),
    preserved: filters.pills.filter((p, i) => i !== skip && p.opaque).map(p => ({rule: p.rule})),
  });

  LC.requestBody = ({page = currentPage, page_size = PAGE_SIZE, search = true, paged = true} = {}) => {
    const editing = GM.libEdit && GM.libEdit.active();
    const body = editing
      // Editing a playlist: the playlist's own sort keys and tie-break, so the preview orders as the playlist will.
      ? {criteria: {...LC.criteria({search}), sort: GM.libEdit.sort(), tiebreak: GM.libEdit.buildCriteria().tiebreak},
         random_seed: GM.libEdit.isRandom() ? (randomSeed || '') : ''}
      : {criteria: LC.criteria({search}),
         library_sort: {key: sortKey, dir: sortDir === -1 ? 'desc' : 'asc'},
         random_seed: sortKey === 'random' ? (randomSeed || '') : ''};
    body.group_albums = !editing && !!groupAlbums;   // the Library's "Group by album" switch (not while a saved playlist is edited)
    if(paged){ body.page = page; body.page_size = page_size; }
    return body;
  };

  LC.fromLibrary = () => {
    if(GM.libEdit && GM.libEdit.active()) return GM.libEdit.buildCriteria();
    const cat = GM.criteria.catalogue();
    if(!cat) throw new Error('The field list has not loaded');
    const map = cat.library_sort_map || {};
    const field = map[sortKey] || map.artist;
    return {
      ...LC.criteria(),
      search: (filters.search || '').trim(),
      sort: [field === 'random' ? {field, dir: 'asc'} : {field, dir: sortDir === -1 ? 'desc' : 'asc'}],
    };
  };

  LC.suggestedName = () => {
    const first = filters.pills[0];
    if(!first) return (filters.search || '').trim();
    if(first.opaque) return (filters.search || '').trim() || 'New smart playlist';
    if(LEGACY_TYPE[first.field] && first.op === 'is' && !first.negate) return String(first.values[0]);
    const d = GM.criteria.describe(first);
    return `${d.negate ? 'not ' : ''}${d.label} ${d.text}`.trim();
  };

  LC.openSave = async () => {
    if(!LC.canSave()) return;
    if(GM.libEdit && GM.libEdit.active()){ GM.libEdit.saveAsNew(); return; }   // "Save as new" of the playlist being edited
    try {
      await GM.criteria.load();
    } catch(err) {
      GM.ui.toast("Couldn't load the field list from the server.", {kind: 'error'});
      return;
    }
    GM.smartPlaylist.openSave({criteria: LC.fromLibrary(), matchCount: totalMatching, suggestedName: LC.suggestedName()});
  };
})();
