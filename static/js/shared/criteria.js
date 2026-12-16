// Criteria helpers: field catalogue, readable descriptions and read-only rule pills for smart playlists.
// Classic script; attaches to window.GM.criteria. Needs core.js (GM.h, GM.api) and nothing else, so it loads
// right after ui.js's neighbours. The catalogue itself lives on the server (app/criteria/fields.py) and is
// fetched once by C.load(); every function below also works before it arrives (labels fall back to the field key),
// so a slow or failed catalogue request never blocks the screen that shows the rules.
//
//   GM.criteria.load()                -> Promise<catalogue>   fetch /api/criteria/fields once (cached)
//   GM.criteria.field(key) / op(id)   catalogue entries, or undefined before load / for unknown keys. A well-formed
//                                     name the catalogue lacks ([a-z0-9_]+, e.g. `mood`) is a custom tag: a text
//                                     field Navidrome evaluates (never previewed), label = its name
//   GM.criteria.isLocal(key)          true when the Library can preview the field from its cache (unknown: true)
//   GM.criteria.isAppOnly(key)        true for Country and Area: only this app evaluates them, a saved playlist leaves them out
//   GM.criteria.loadPlaylists({fresh}) -> Promise<[{id,name,owner,mine}]>  playlists, for the "in playlist" rule
//   GM.criteria.playlistName(id)      -> name | 'Unknown playlist' once loaded, null before
//   GM.criteria.describe(condition)   {kind, label, text, negate, local}  one readable pill
//   GM.criteria.kind(field)           'artist' | 'album' | 'genre' | 'field'   the pill colour class suffix
//   GM.criteria.pills(criteria, {max, preview}) -> Node            read-only pills (+N chip expands the rest);
//                                                                  preview: true dashes the ones not previewed
//   GM.criteria.metaText(criteria)    -> string                    "Sorted by Date added ↓ · Limit 25 · …"
//   GM.criteria.inclusive(op, value)  -> {symbol, value}           integer "at least" convention (see below)
//   GM.criteria.fromInclusive(op, shown) -> stored value           the inverse: what the model stores for a shown value
//
// Integer convention: the model stores only strict > and <. For whole-number fields (year, rating…) the UI shows
// them as inclusive: stored `gt 3` reads "≥ 4", stored `lt 5` reads "≤ 4". This file is the ONLY place that converts.
(function(){
  const GM = window.GM, h = GM.h;
  const C = GM.criteria = {};

  let catalogue = null, loading = null;
  const byKey = {}, byOp = {}, refreshLabel = {};
  let labels = {};

  C.load = () => {
    if(catalogue) return Promise.resolve(catalogue);
    if(!loading){
      loading = GM.api.get('/api/criteria/fields').then(c => {
        catalogue = c;
        labels = c.labels || {};
        (c.fields || []).forEach(f => { byKey[f.key] = f; });
        (c.ops || []).forEach(o => { byOp[o.id] = o; });
        (c.refresh_delay_options || []).forEach(o => { if(o.value) refreshLabel[o.value] = o.label; });
        return c;
      }).catch(err => { loading = null; throw err; });   // a failed fetch can be retried
    }
    return loading;
  };
  C.catalogue = () => catalogue;
  const CUSTOM_RE = /^[a-z0-9_]+$/;
  const customCache = {};
  // A tag the catalogue does not list: text, evaluated by Navidrome only (the server accepts any well-formed name).
  const custom = key => customCache[key] || (customCache[key] = {
    key, label: key, group: 'Advanced', type: 'text', integer: false, enabled: true, local: false, sortable: false, sort_local: false,
    ops: ['is', 'contains', 'starts_with', 'ends_with', 'missing'], custom: true,
  });
  C.field = key => {
    if(byKey[key]) return byKey[key];
    return catalogue && typeof key === 'string' && CUSTOM_RE.test(key) ? custom(key) : undefined;   // not before load: unknown then
  };
  C.op = id => byOp[id];
  C.isLocal = key => { const f = C.field(key); return f ? !!f.local : true; };
  C.isAppOnly = key => { const f = C.field(key); return !!(f && f.app_only); };

  // Playlist names for the "in playlist" rule. Ids are stored; names are looked up here.
  let playlistCache = null, playlistLoading = null;
  C.loadPlaylists = ({fresh = false} = {}) => {
    if(fresh){ playlistCache = null; playlistLoading = null; }
    if(playlistCache) return Promise.resolve(playlistCache);
    if(!playlistLoading){
      playlistLoading = GM.api.get('/api/playlists').then(r => {
        playlistCache = (r.playlists || []).map(p => ({id: p.id, name: p.name, owner: p.owner || '', mine: !!p.mine, smart: !!p.smart}));
        return playlistCache;
      }).catch(err => { playlistLoading = null; throw err; });
    }
    return playlistLoading;
  };
  C.playlistName = id => {
    if(!playlistCache) return null;
    const p = playlistCache.find(x => x.id === id);
    return p ? p.name : 'Unknown playlist';
  };

  const prettify = key => String(key).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
  // The three kinds the Library has always had pills for read right even before the catalogue arrives.
  const EARLY = {albumartist: {label: 'Artist', type: 'text'}, album: {label: 'Album', type: 'text'}, genre: {label: 'Genre', type: 'tags'},
    country: {label: 'Country', type: 'tags'}, area: {label: 'Area', type: 'tags'}};
  C.label = key => (byKey[key] || {}).label || (EARLY[key] || {}).label || labels[key] || prettify(key);
  const fieldInfo = key => C.field(key) || {key, label: C.label(key), type: (EARLY[key] || {}).type || 'text', integer: false};
  const quote = v => `“${v}”`;
  const list = (vals, fmt = String, max = 2) =>
    vals.length <= max ? vals.map(fmt).join(', ') : vals.slice(0, max).map(fmt).join(', ') + ` +${vals.length - max}`;

  C.inclusive = (op, value) => {
    if(op === 'gt') return {symbol: '≥', value: value + 1};
    if(op === 'lt') return {symbol: '≤', value: value - 1};
    return {symbol: op === 'between' ? '–' : '=', value};
  };

  C.fromInclusive = (op, shown) => op === 'gt' ? shown - 1 : op === 'lt' ? shown + 1 : shown;

  // Pill colour: the three kinds the Library already colours, everything else neutral.
  const KIND = {albumartist: 'artist', album: 'album', genre: 'genre', country: 'country', area: 'area'};

  C.kind = field => KIND[field] || 'field';

  C.describe = cond => {
    const f = fieldInfo(cond.field), v = cond.values || [], neg = !!cond.negate;
    let text;
    switch(cond.op){
      case 'is':
        text = f.type === 'bool' ? (v[0] ? 'yes' : 'no') : list(v);
        break;
      case 'contains': text = 'contains ' + list(v, quote); break;
      case 'starts_with': text = 'starts with ' + quote(v[0]); break;
      case 'ends_with': text = 'ends with ' + quote(v[0]); break;
      case 'gt': case 'lt': {
        if(f.integer){ const i = C.inclusive(cond.op, Number(v[0])); text = `${i.symbol} ${i.value}`; }
        else text = `${cond.op === 'gt' ? '>' : '<'} ${v[0]}`;
        break;
      }
      case 'between': text = `${v[0]}–${v[1]}`; break;
      case 'before': text = 'before ' + v[0]; break;
      case 'after': text = 'after ' + v[0]; break;
      case 'in_last': text = `last ${v[0]} day${Number(v[0]) === 1 ? '' : 's'}`; break;
      case 'missing': text = neg ? 'present' : 'missing'; break;
      case 'in_playlist': {
        const names = v.map(id => C.playlistName(String(id)));
        text = names.some(n => n === null) ? (v.length === 1 ? 'a playlist' : `${v.length} playlists`) : list(names);
        break;
      }
      default: text = list(v);
    }
    return {kind: KIND[cond.field] || 'field', label: f.label, text, negate: neg && cond.op !== 'missing', local: C.isLocal(cond.field), appOnly: C.isAppOnly(cond.field)};
  };

  const PREVIEW_OFF = 'Applies when the playlist is saved; not previewed here';
  C.PREVIEW_OFF = PREVIEW_OFF;
  const APP_ONLY = 'Filters this app\u2019s lists only; Navidrome cannot keep it, so it is not saved with the playlist';
  C.APP_ONLY = APP_ONLY;
  const pillEl = (d, title, preview = false) => h('span', {
    class: `filter-pill filter-pill--${d.kind} is-readonly` + (preview && (d.local === false || d.appOnly) ? ' is-preview-off' : ''),
    title: (title || `${d.negate ? 'not ' : ''}${d.label} ${d.text}`) + (preview && d.appOnly ? `. ${APP_ONLY}.` : preview && d.local === false ? `. ${PREVIEW_OFF}.` : '')},
    h('span', {class: 'filter-pill-type', text: (d.negate ? 'not ' : '') + d.label}),
    h('span', {class: 'filter-pill-value', text: d.text}));

  // Every rule of a criteria as read-only pills: the search text, each condition, each rule kept from elsewhere.
  C.pills = (criteria, {max = 6, preview = false} = {}) => {
    const items = [];
    if(criteria.search) items.push(pillEl({kind: 'field', label: 'Search', text: quote(criteria.search), negate: false}));
    (criteria.conditions || []).forEach(c => items.push(pillEl(C.describe(c), null, preview)));
    (criteria.preserved || []).forEach(p => {
      const op = Object.keys(p.rule || {})[0] || 'rule';
      items.push(pillEl({kind: 'field', label: 'Custom', text: op, negate: false, local: false}, `Kept as written: ${JSON.stringify(p.rule)}`, preview));
    });

    const box = h('div', {class: 'criteria-pills'});
    let expanded = false;
    const paint = () => {
      box.innerHTML = '';
      const shown = expanded ? items : items.slice(0, max);
      shown.forEach(el => box.append(el));
      if(items.length > max){
        box.append(h('button', {
          class: 'filter-pill filter-pill--field criteria-more', type: 'button', 'aria-expanded': String(expanded),
          title: expanded ? 'Show fewer rules' : `Show all ${items.length} rules`,
          text: expanded ? 'Show less' : `+${items.length - max}`,
          onclick: () => { expanded = !expanded; paint(); },
        }));
      }
    };
    paint();
    return box;
  };

  // "Sorted by Date added ↓ · Limit 25 · Keeps list 1 day": what the pills do not show.
  C.metaText = criteria => {
    const parts = [];
    if((criteria.sort || []).length){
      parts.push('Sorted by ' + criteria.sort.map(k => (k.field === 'random' ? 'Random' : fieldInfo(k.field).label) + (k.field === 'random' ? '' : (k.dir === 'desc' ? ' ↓' : ' ↑'))).join(', '));
    }
    const lim = criteria.limit || {};
    if(lim.mode === 'count') parts.push(`Limit ${lim.value}`);
    else if(lim.mode === 'percent') parts.push(`Limit ${lim.value}%`);
    if(criteria.refresh_delay) parts.push(`Keeps list ${refreshLabel[criteria.refresh_delay] || criteria.refresh_delay}`);
    return parts.join(' · ');
  };
})();
