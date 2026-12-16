// Condition editor: edits ONE filter condition {field, op, values, negate}. Classic script; attaches to
// window.GM.conditionEditor. Needs GM.h, GM.ui (popover, modal, listNav, button), GM.controls (rating stars) and
// GM.criteria (the field catalogue). It is a popover hung under the pill on desktop and a modal on phones
// (full-screen under 560 px, see components.css).
//
//   GM.conditionEditor.open({field, condition?, anchor, applyLabel?, addMode?, onApply(cond), onRemove?, onCancel({escape})})
//        field      catalogue key; condition (optional) = the existing {op, values, negate} to edit
//        anchor     the element the popover hangs from (ignored on phones)
//        onApply    called once with a valid condition after the editor has closed
//        onRemove   editing only: called (after the editor has closed) when the last value of a multi-value
//                   condition is removed, which removes the condition itself
//        addMode    start with an empty value box ready for one more value (the pill's "+" on a field with no
//                   suggestion list); a single existing value becomes a chip
//        values     optional async (typedText) => {items: [{value, count}], total}: the values that exist for this
//                   field among the tracks (or albums) the OTHER filters leave. Artist, Genre, Album and Label then
//                   show them as a list under the text box, most common first, narrowing as you type; a click or
//                   Enter adds one (as a chip, or as the text of "starts with"). Typing a value that is not listed
//                   still works. Needs a caller that knows the other filters (filter-bar.js, views/_shared.js).
//        onCancel   called once when it closes any other way (Esc, outside click, Cancel); `escape` is true for Esc,
//                   so the caller can put focus back where the person was
//   GM.conditionEditor.close()               cancel the open editor, if any
//   GM.conditionEditor.isOpen()
//   GM.conditionEditor.initial(f, cond)      editor state for a field (and an existing condition)
//   GM.conditionEditor.validate(f, state)    {ok: true, cond} | {ok: false, error}   (pure; no DOM)
//
// Playlist fields ("in playlist") show a searchable checklist of the account's playlists; the condition stores their
// ids and the pill shows their names. A tag the catalogue does not list (a custom tag such as `mood`) edits as text.
// CE.promptCustomTag() asks for such a name ([a-z0-9_]+) and resolves it, or null.
//
// Text and tag fields with "is" or "contains" hold any number of values (any of them matches; with Exclude, none of
// them): every value is a removable chip, and "Add" turns the typed text into one more chip. A condition with a
// single value keeps the plain one-box form until a second value is added.
//
// Values the user types are strings in the editor's state and become numbers, dates (YYYY-MM-DD) or booleans only in
// validate(). The integer "at least / at most" convention is converted through GM.criteria.inclusive / fromInclusive
// and nowhere else. Keyboard: the operator list is a listbox driven by GM.ui.listNav; Enter in a field applies; Esc
// cancels. Ctrl/Alt/Meta combinations are never consumed.
(function(){
  const GM = window.GM, h = GM.h;
  const CE = GM.conditionEditor = {};

  const VALUE_FIELDS = new Set(['albumartist', 'artist', 'album', 'genre', 'recordlabel', 'country', 'area']);   // fields that can list their values
  const VALUE_OPS = new Set(['is', 'contains', 'starts_with']);
  const STAR_FIELDS = new Set(['rating', 'albumrating']);       // single values are picked with stars
  const RANGE = {rating: [0, 5], albumrating: [0, 5]};
  const DEFAULT_OP = {text: 'contains', tags: 'is', number: 'is', decimal: 'gt', date: 'in_last', bool: 'is', playlist: 'in_playlist'};
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  const isNumeric = f => f.type === 'number' || f.type === 'decimal';
  const isMulti = (f, op) => (f.type === 'text' || f.type === 'tags') && (op === 'is' || op === 'contains');
  const hasValue = (vals, v) => vals.some(x => String(x).toLowerCase() === String(v).toLowerCase());
  const negatable = op => !!(GM.criteria.op(op) || {}).negatable;

  function opLabel(f, op, negate){
    if(op === 'missing') return negate ? 'is present' : 'is missing';
    if(op === 'is') return isNumeric(f) ? 'equals' : 'is';
    if(op === 'gt') return f.integer ? 'at least' : 'greater than';
    if(op === 'lt') return f.integer ? 'at most' : 'less than';
    if(op === 'in_last') return 'in the last';
    return (GM.criteria.op(op) || {}).label || op;
  }

  // Rows of the operator list. "missing" is two rows because Missing / Present is one operator with negate flipped.
  function opRows(f){
    const rows = [];
    (f.ops || []).forEach(op => {
      if(op === 'missing'){ rows.push({op, negate: false}); rows.push({op, negate: true}); }
      else rows.push({op, negate: false});
    });
    return rows;
  }

  // ---- State -----------------------------------------------------------------------------------------------
  // {op, negate, a, b, yes, vals}: a and b are the text of the first and second value input; `vals` are the chips of a
  // multi-value "is"/"contains" (a lone value stays in `a`).
  CE.initial = (f, cond) => {
    const st = {op: DEFAULT_OP[f.type] || (f.ops || [])[0] || 'is', negate: false, a: '', b: '', yes: true, vals: []};
    if(STAR_FIELDS.has(f.key) && !cond) st.op = 'gt';
    if(!(f.ops || []).includes(st.op)) st.op = (f.ops || [])[0] || st.op;
    if(!cond) return st;
    const v = cond.values || [];
    st.op = cond.op; st.negate = !!cond.negate;
    if(f.type === 'bool'){ st.yes = v[0] !== false; st.negate = false; return st; }
    if(f.type === 'playlist'){ st.vals = v.map(String); return st; }
    if(cond.op === 'missing') return st;
    if((cond.op === 'gt' || cond.op === 'lt') && f.integer){
      st.a = String(GM.criteria.inclusive(cond.op, Number(v[0])).value);
    } else {
      st.a = v.length ? String(v[0]) : '';
      st.b = v.length > 1 && cond.op === 'between' ? String(v[1]) : '';
    }
    if(isMulti(f, cond.op) && v.length > 1){ st.vals = v.map(String); st.a = ''; }
    return st;
  };

  const realDate = s => {
    if(!DATE_RE.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  };

  function oneNumber(f, text, {whole = f.integer, min, max} = {}){
    const s = String(text).trim();
    if(s === '') return {error: 'Enter a number.'};
    const n = Number(s);
    if(!Number.isFinite(n)) return {error: 'Enter a number.'};
    if(whole && !Number.isInteger(n)) return {error: 'Enter a whole number.'};
    const r = RANGE[f.key];
    if(r && (n < r[0] || n > r[1]) && min === undefined) return {error: `Enter a number from ${r[0]} to ${r[1]}.`};
    if(min !== undefined && n < min) return {error: `Enter a number of ${min} or more.`};
    if(max !== undefined && n > max) return {error: `Enter a number of ${max} or less.`};
    return {n};
  }

  CE.validate = (f, st) => {
    const op = st.op, ok = (values, negate = false) => ({ok: true, cond: {field: f.key, op, values, negate}});
    const fail = error => ({ok: false, error});
    if(f.type === 'bool') return ok([!!st.yes]);
    if(f.type === 'playlist'){
      const ids = (st.vals || []).map(String).filter(Boolean);
      return ids.length ? ok(ids, !!st.negate) : fail('Pick at least one playlist.');
    }
    if(op === 'missing') return ok([], !!st.negate);
    const neg = negatable(op) ? !!st.negate : false;

    if(f.type === 'text' || f.type === 'tags'){
      const t = String(st.a).trim();
      if(!isMulti(f, op)){
        if(!t) return fail('Enter a value.');
        return ok([t], neg);
      }
      const list = (st.vals || []).map(v => String(v).trim()).filter(Boolean);
      if(t && !hasValue(list, t)) list.push(t);
      if(!list.length) return fail('Enter a value.');
      return ok(list, neg);
    }
    if(f.type === 'date'){
      if(op === 'in_last'){
        const r = oneNumber(f, st.a, {whole: true, min: 1});
        return r.error ? fail(r.error.replace('Enter a number.', 'Enter a number of days.')) : ok([r.n], neg);
      }
      const dates = op === 'between' ? [st.a, st.b] : [st.a];
      for(const d of dates){
        const s = String(d).trim();
        if(!s) return fail('Pick a date.');
        if(!realDate(s)) return fail('Enter a real date as YYYY-MM-DD.');
      }
      const vals = dates.map(d => String(d).trim());
      if(op === 'between' && vals[0] > vals[1]) return fail('The first date must not be later than the second.');
      return ok(vals, neg);
    }
    // number / decimal
    if(op === 'between'){
      const lo = oneNumber(f, st.a), hi = oneNumber(f, st.b);
      if(lo.error) return fail(lo.error);
      if(hi.error) return fail(hi.error);
      if(lo.n > hi.n) return fail('The first value must not be larger than the second.');
      return ok([lo.n, hi.n], neg);
    }
    const r = oneNumber(f, st.a);
    if(r.error) return fail(r.error);
    const stored = f.integer && (op === 'gt' || op === 'lt') ? GM.criteria.fromInclusive(op, r.n) : r.n;
    return ok([stored], neg);
  };

  // ---- Dialog ----------------------------------------------------------------------------------------------
  let current = null;
  CE.isOpen = () => !!current;
  CE.close = () => { if(current) current.cancel(); };

  const isPhone = () => window.matchMedia('(max-width: 700px)').matches;
  let uid = 0;

  CE.open = (o = {}) => {
    CE.close();
    const f = GM.criteria.field(o.field) || {key: o.field, label: o.field, group: '', type: 'text', integer: false, ops: ['is', 'contains', 'starts_with', 'ends_with', 'missing']};
    const st = CE.initial(f, o.condition);
    const n = ++uid;
    let done = false, shownError = false, escaped = false, closeHost = () => {};

    const root = h('div', {class: 'cond-editor', role: 'group', 'aria-label': `Filter: ${f.label}`});
    const errEl = h('div', {class: 'cond-error', role: 'alert'});
    const valEl = h('div', {class: 'cond-value'});
    const negEl = h('div', {class: 'view-menu-seg cond-neg', role: 'group', 'aria-label': 'Include or exclude'});
    const opsEl = h('div', {class: 'cond-ops show', role: 'listbox', tabindex: '0', 'aria-label': `${f.label} condition`});

    const showError = msg => { errEl.textContent = msg || ''; };
    const recheck = () => {            // after the first failed Apply the message follows the input
      if(!shownError) return;
      const r = CE.validate(f, st);
      showError(r.ok ? '' : r.error);
    };

    // -- operator list
    const rows = opRows(f);
    const rowEls = rows.map((r, i) => h('div', {
      class: 'cond-op', role: 'option', id: `cond-op-${n}-${i}`, 'data-i': String(i), text: opLabel(f, r.op, r.negate), 'aria-selected': 'false',
    }));
    rowEls.forEach(el => opsEl.append(el));
    const isSelected = r => r.op === st.op && (r.op !== 'missing' || r.negate === !!st.negate);
    function paintOps(){
      rows.forEach((r, i) => {
        const on = isSelected(r);
        rowEls[i].classList.toggle('is-selected', on);
        rowEls[i].setAttribute('aria-selected', on ? 'true' : 'false');
        if(on) opsEl.setAttribute('aria-activedescendant', rowEls[i].id);
      });
    }
    function selectRow(i){
      const r = rows[i];
      if(!r) return;
      const changed = !isSelected(r);
      const wasMissing = st.op === 'missing';
      st.op = r.op;
      if(r.op === 'missing') st.negate = r.negate;
      else if(wasMissing || !negatable(r.op)) st.negate = false;     // "is present" must not leak into Exclude
      paintOps(); paintNeg();
      if(changed){ paintValue(); showError(''); shownError = false; }
    }
    opsEl.addEventListener('click', e => {
      const el = e.target.closest('.cond-op');
      if(el){ selectRow(Number(el.dataset.i)); focusValue(); }
    });
    const nav = GM.ui.listNav({input: opsEl, popup: opsEl, rows: '.cond-op', activate: el => { selectRow(Number(el.dataset.i)); focusValue(); }});

    // -- include / exclude
    function paintNeg(){
      const show = f.type !== 'bool' && st.op !== 'missing' && negatable(st.op);
      negEl.hidden = !show;
      negEl.innerHTML = '';
      if(!show) return;
      const labels = f.type === 'playlist' ? ['In these playlists', 'Not in these'] : ['Include', 'Exclude'];
      [[labels[0], false], [labels[1], true]].forEach(([label, value]) => {
        negEl.append(h('button', {
          type: 'button', class: 'view-menu-opt' + (!!st.negate === value ? ' is-active' : ''), text: label,
          'aria-pressed': !!st.negate === value ? 'true' : 'false',
          onclick: () => { st.negate = value; paintNeg(); },
        }));
      });
    }

    // -- value controls
    function input(key, label, type, extra = {}){
      const id = `cond-in-${n}-${key}`;
      const el = h('input', Object.assign({
        class: 'ui-input cond-input', id, type, value: st[key], autocomplete: 'off', spellcheck: 'false', 'aria-label': label,
      }, extra));
      el.addEventListener('input', () => { st[key] = el.value; el.classList.remove('invalid'); syncStars(); recheck(); });
      return h('label', {class: 'cond-field', for: id}, h('span', {class: 'cond-label', text: label}), el);
    }
    function stars(){
      const wrap = h('div', {class: 'cond-stars', html: GM.controls.ratingHTML({rating: Number(st.a) || 0})});
      wrap.addEventListener('click', e => {
        const b = e.target.closest('button[data-rating]');
        if(!b) return;
        st.a = b.dataset.rating;
        const inp = valEl.querySelector('input'); if(inp) inp.value = st.a;
        syncStars(); recheck();
      });
      return wrap;
    }
    function syncStars(){
      const wrap = valEl.querySelector('.cond-stars .p-rating');
      if(!wrap) return;
      const r = Math.max(0, Math.min(5, Math.round(Number(st.a) || 0)));
      wrap.dataset.rating = String(r);
      wrap.querySelectorAll('button[data-rating]').forEach(b => b.classList.toggle('is-rated', Number(b.dataset.rating) <= r));
    }
    function paintValue(){
      valEl.innerHTML = '';
      if(f.type === 'bool'){
        valEl.append(h('div', {class: 'view-menu-seg cond-yesno', role: 'group', 'aria-label': f.label},
          ...[['Yes', true], ['No', false]].map(([label, value]) => h('button', {
            type: 'button', class: 'view-menu-opt' + (st.yes === value ? ' is-active' : ''), text: label,
            'aria-pressed': st.yes === value ? 'true' : 'false',
            onclick: () => { st.yes = value; paintValue(); },
          }))));
        return;
      }
      if(f.type === 'playlist'){ paintPlaylists(); return; }
      if(st.op === 'missing'){
        valEl.append(h('p', {class: 'cond-hint', text: st.negate ? 'Matches tracks that have a value.' : 'Matches tracks with no value.'}));
        return;
      }
      const numAttrs = {inputmode: f.integer ? 'numeric' : 'decimal', step: f.integer ? '1' : 'any'};
      if(f.type === 'text' || f.type === 'tags'){
        const label = st.op === 'is' ? 'Value' : st.op === 'contains' ? 'Contains' : st.op === 'starts_with' ? 'Starts with' : 'Ends with';
        if(!isMulti(f, st.op)){ const box = input('a', label, 'text'); valEl.append(box); valueList(box.querySelector('input')); }
        else {
          if(st.vals.length){
            valEl.append(h('div', {class: 'cond-chips', role: 'list', 'aria-label': 'Values'}, ...st.vals.map((v, i) => h('span', {class: 'cond-chip', role: 'listitem'},
              h('span', {class: 'cond-chip-text', text: v, title: v}),
              h('button', {type: 'button', class: 'cond-chip-x', 'aria-label': `Remove ${v}`, title: 'Remove', text: '×', onclick: () => removeChip(i)})))));
          }
          const addBtn = GM.ui.button({label: 'Add', tone: 'soft', size: 'sm', title: 'Keep this value and add another', onClick: addChip});
          addBtn.classList.add('cond-add');
          const box = input('a', st.vals.length ? 'Add another' : label, 'text');
          valEl.append(h('div', {class: 'cond-addrow'}, box, addBtn));
          valueList(box.querySelector('input'));
        }
      } else if(f.type === 'date'){
        if(st.op === 'in_last') valEl.append(input('a', 'Days', 'number', {min: '1', step: '1', inputmode: 'numeric'}));
        else if(st.op === 'between') valEl.append(input('a', 'From', 'date'), input('b', 'To', 'date'));
        else valEl.append(input('a', st.op === 'before' ? 'Before' : 'After', 'date'));
      } else if(st.op === 'between'){
        valEl.append(input('a', 'From', 'number', numAttrs), input('b', 'To', 'number', numAttrs));
      } else {
        const r = RANGE[f.key] ? {min: String(RANGE[f.key][0]), max: String(RANGE[f.key][1])} : {};
        valEl.append(input('a', f.integer && st.op === 'gt' ? 'At least' : f.integer && st.op === 'lt' ? 'At most' : 'Value', 'number', Object.assign({}, numAttrs, r)));
        if(STAR_FIELDS.has(f.key)) valEl.append(stars());
      }
    }
    // Searchable checklist of playlists. A playlist that no longer exists stays listed, checked, as "Unknown playlist"
    // so it can be unticked. The playlist being edited in the Library is left out (a playlist cannot contain itself).
    let plistState = {status: 'loading', items: [], filter: ''};
    function paintPlaylists(){
      valEl.innerHTML = '';
      if(plistState.status === 'loading'){ valEl.append(h('p', {class: 'cond-hint', text: 'Loading playlists…'})); return; }
      if(plistState.status === 'error'){
        valEl.append(h('p', {class: 'cond-hint', text: 'Could not load the playlists.'}),
          GM.ui.button({label: 'Try again', size: 'sm', onClick: () => loadPlaylists(true)}));
        return;
      }
      const self = GM.libEdit && GM.libEdit.active() ? GM.libEdit.target().id : null;
      const known = new Set(plistState.items.map(p => p.id));
      const rows = plistState.items.filter(p => p.id !== self)
        .concat(st.vals.filter(id => !known.has(id)).map(id => ({id, name: 'Unknown playlist', owner: '', mine: true, gone: true})));
      const ql = GM.fold(plistState.filter);
      const shown = rows.filter(p => !ql || GM.fold(p.name).includes(ql));
      const filt = h('input', {class: 'ui-input cond-input', type: 'search', placeholder: 'Find a playlist', 'aria-label': 'Find a playlist', value: plistState.filter, autocomplete: 'off', spellcheck: 'false'});
      filt.addEventListener('input', () => { plistState.filter = filt.value; const pos = filt.selectionStart; paintPlaylists(); const again = valEl.querySelector('input[type=search]'); if(again){ again.focus(); again.setSelectionRange(pos, pos); } });
      const list = h('div', {class: 'cond-plist', role: 'group', 'aria-label': 'Playlists'});
      if(!rows.length) list.append(h('p', {class: 'cond-hint', text: 'There are no other playlists yet.'}));
      else if(!shown.length) list.append(h('p', {class: 'cond-hint', text: 'No playlist matches.'}));
      shown.forEach((p, i) => {
        const id = `cond-pl-${n}-${i}`, on = st.vals.includes(p.id);
        const box = h('input', {type: 'checkbox', id, checked: on ? 'checked' : null});
        if(on) box.checked = true;
        box.addEventListener('change', () => {
          st.vals = box.checked ? [...st.vals, p.id] : st.vals.filter(x => x !== p.id);
          showError(''); shownError = false;
        });
        list.append(h('label', {class: 'cond-plist-row' + (p.gone ? ' is-gone' : ''), for: id}, box,
          h('span', {class: 'cond-plist-name', text: p.name}),
          p.owner && !p.mine ? h('span', {class: 'cond-plist-owner', text: p.owner}) : null));
      });
      valEl.append(rows.length > 6 ? filt : null, list);
      if(st.vals.length) valEl.append(h('p', {class: 'cond-hint', text: `${st.vals.length} selected`}));
    }
    // The values of this field that the other filters leave, listed under the text box (see `values` above).
    function valueList(inp){
      if(typeof o.values !== 'function' || !VALUE_FIELDS.has(f.key) || !VALUE_OPS.has(st.op) || !inp) return;
      const list = h('div', {class: 'cond-suggest', role: 'listbox', id: `cond-sug-${n}`, 'aria-label': `${f.label} values`});
      valEl.append(list);
      inp.setAttribute('role', 'combobox');
      inp.setAttribute('aria-autocomplete', 'list');
      inp.setAttribute('aria-controls', list.id);
      inp.setAttribute('aria-expanded', 'false');
      const multi = isMulti(f, st.op);
      let seq = 0, timer = 0;
      const nav = GM.ui.listNav({input: inp, popup: list, rows: '.cond-sug', activate: el => pick(el.dataset.v)});
      const shown = () => list.classList.contains('show');
      function hide(){
        seq++; clearTimeout(timer);
        list.classList.remove('show');
        inp.setAttribute('aria-expanded', 'false');
        nav.reset();
      }
      function render(res){
        const items = (res.items || []).filter(it => !hasValue(st.vals, it.value));
        const left = Math.max(0, (res.total || 0) - (res.items || []).length);
        list.innerHTML = '';
        items.forEach((it, i) => list.append(h('div', {class: 'cond-sug', role: 'option', id: `cond-sug-${n}-${i}`, 'data-v': it.value, 'aria-selected': 'false'},
          h('span', {class: 'cond-sug-name', text: it.value, title: it.value}),
          h('span', {class: 'cond-sug-n', text: String(it.count)}))));
        if(!items.length){
          list.append(h('div', {class: 'cond-sug-note', text: String(st.a).trim()
            ? (multi ? 'No matching values. Add keeps what you typed.' : 'No matching values.')
            : 'No values left with the other filters.'}));
        } else if(left > 0){
          list.append(h('div', {class: 'cond-sug-note', text: `${left} more. Keep typing to narrow the list.`}));
        }
        nav.reset();
        list.classList.add('show');
        inp.setAttribute('aria-expanded', 'true');
      }
      async function load(){
        const mine = ++seq;
        let res;
        try{ res = await o.values(String(st.a).trim()); }catch(_){ return; }      // no list is better than a broken one
        if(mine !== seq || !list.isConnected || done) return;
        render(res || {});
      }
      function pick(v){
        if(!multi){ st.a = v; inp.value = v; hide(); inp.focus(); recheck(); return; }
        if(hasValue(st.vals, v)) return;
        st.vals.push(v);
        st.a = '';
        showError('');
        paintValue();                // a fresh box: its focus lists what is left
        focusValue();
      }
      inp.addEventListener('focus', load);
      inp.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 120); });
      inp.addEventListener('blur', () => setTimeout(() => { if(document.activeElement !== inp) hide(); }, 150));
      inp.addEventListener('keydown', e => {
        if(e.ctrlKey || e.altKey || e.metaKey) return;
        if(e.key === 'Escape' && shown()){ e.preventDefault(); e.stopPropagation(); hide(); return; }   // first Esc closes the list only
        if(e.key === 'ArrowDown' && !shown()){ e.preventDefault(); e.stopPropagation(); load(); return; }
        if(nav.key(e)){ e.stopPropagation(); return; }
      });
      list.addEventListener('mousedown', e => e.preventDefault());                 // the box keeps focus
      list.addEventListener('click', e => { const row = e.target.closest('.cond-sug'); if(row) pick(row.dataset.v); });
    }
    function loadPlaylists(fresh){
      plistState.status = 'loading'; paintPlaylists();
      GM.criteria.loadPlaylists({fresh}).then(items => { plistState = {status: 'ready', items, filter: plistState.filter}; paintPlaylists(); })
        .catch(() => { plistState.status = 'error'; paintPlaylists(); });
    }

    function addChip(){
      const t = String(st.a).trim();
      if(!t){ focusValue(); return; }
      if(hasValue(st.vals, t)){ showError('That value is already in the list.'); focusValue(); return; }   // keep the text
      st.vals.push(t);
      st.a = '';
      showError('');
      paintValue();
      focusValue();
    }
    function removeChip(i){
      st.vals.splice(i, 1);
      if(!st.vals.length && !String(st.a).trim() && o.condition && o.onRemove){   // the last value went: so does the condition
        done = true; current = null;
        closeHost();
        o.onRemove();
        return;
      }
      showError('');
      paintValue();
      focusValue();
    }
    function focusValue(){
      const el = valEl.querySelector('input:not([type=checkbox]), button.is-active') || valEl.querySelector('input, button');
      if(el){ el.focus(); if(el.select && el.type !== 'date') el.select(); } else opsEl.focus();
    }

    // -- apply / cancel
    function apply(){
      const r = CE.validate(f, st);
      if(!r.ok){ shownError = true; showError(r.error); const bad = valEl.querySelector('input'); if(bad){ bad.classList.add('invalid'); bad.focus(); } return; }
      done = true; current = null;
      closeHost();
      if(o.onApply) o.onApply(r.cond);
    }
    function finishCancel(){
      if(done) return;
      done = true; current = null;
      if(o.onCancel) o.onCancel({escape: escaped});
    }
    const applyBtn = GM.ui.button({label: o.applyLabel || 'Apply', tone: 'primary', size: 'sm', onClick: apply});
    const cancelBtn = GM.ui.button({label: 'Cancel', tone: 'ghost', size: 'sm', onClick: () => closeHost()});

    // -- keyboard (one listener on the editor; nothing global)
    root.addEventListener('keydown', e => {
      if(e.ctrlKey || e.altKey || e.metaKey) return;            // navigation shortcuts belong to the keybind layer
      if(e.key === 'Escape'){ escaped = true; return; }         // the popover / modal owns Esc; just note it was Esc
      if(e.target === opsEl){
        const consumed = nav.key(e);
        if(consumed){
          const act = opsEl.querySelector('.cond-op.is-active');
          if(act && e.key !== 'Enter') selectRow(Number(act.dataset.i));   // arrows move the choice like a radio group
          e.stopPropagation();
          return;
        }
      }
      if(e.key === 'Enter' && (e.target.tagName === 'INPUT' || e.target === opsEl)){ e.preventDefault(); apply(); }
      if(e.key !== 'Tab') e.stopPropagation();                  // typed keys and Space must not reach global shortcuts
    });

    // -- assemble
    if(o.addMode && isMulti(f, st.op) && String(st.a).trim() && !st.vals.length){ st.vals = [String(st.a).trim()]; st.a = ''; }
    const phone = isPhone();
    if(!phone) root.append(h('div', {class: 'cond-head'}, h('span', {class: 'cond-title', text: f.label}), f.group ? h('span', {class: 'cond-group', text: f.group}) : null));
    const listOps = f.type !== 'bool' && f.type !== 'playlist';
    if(listOps) root.append(opsEl);
    root.append(negEl, valEl, errEl, h('div', {class: 'cond-actions'}, cancelBtn, applyBtn));
    paintOps(); paintNeg(); paintValue();
    if(f.type === 'playlist') loadPlaylists(true);              // fresh: names and the list may have changed
    if(listOps){                                                // start the listbox highlight on the chosen row
      const fake = {key: 'ArrowDown', ctrlKey: false, altKey: false, metaKey: false, preventDefault(){}};
      rows.forEach((r, i) => { if(isSelected(r)) for(let k = 0; k <= i; k++) nav.key(fake); });
    }

    if(phone){
      const m = GM.ui.modal({title: f.label, body: root, onClose: finishCancel});
      m.modal.classList.add('modal--cond');
      m.overlay.classList.add('modal-overlay--cond');
      closeHost = m.close;
      requestAnimationFrame(focusValue);
    } else {
      const pop = GM.ui.popover({anchor: o.anchor, content: root, align: 'left', toggle: false, onClose: () => { finishCancel(); setTimeout(() => pop.destroy(), 0); }});
      pop.el.classList.add('view-menu--cond');
      closeHost = pop.close;
      // Opened on the next tick: the click that asked for the editor is still bubbling to the document, where the
      // popover's outside-click handler would otherwise close it again at once.
      setTimeout(() => { if(done){ pop.destroy(); return; } pop.open(); focusValue(); }, 0);
    }
    current = {cancel: () => { closeHost(); finishCancel(); }};
    return {close: () => closeHost()};
  };

  // ---- "Custom tag…": ask for the name of a tag the catalogue does not list --------------------------------
  const TAG_RE = /^[a-z0-9_]+$/;
  CE.promptCustomTag = () => new Promise(resolve => {
    let settled = false;
    const finish = v => { if(!settled){ settled = true; resolve(v); } };
    const input = h('input', {class: 'ui-input', type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', placeholder: 'for example mood or composer', 'aria-label': 'Tag name'});
    const err = h('div', {class: 'cond-error', role: 'alert'});
    const body = h('div', {class: 'sp-form'},
      h('p', {class: 'cond-hint', text: 'The name of a tag or role in your files. Use lowercase letters, digits and underscores.'}),
      input, err);
    const ok = () => {
      const name = input.value.trim().toLowerCase();
      if(!name){ err.textContent = 'Enter a tag name.'; input.focus(); return; }
      if(!TAG_RE.test(name)){ err.textContent = 'Use only lowercase letters, digits and underscores (a–z, 0–9, _).'; input.classList.add('invalid'); input.focus(); return; }
      done = true; m.close(); finish(name);
    };
    let done = false;
    const cancel = GM.ui.button({label: 'Cancel', onClick: () => m.close()});
    const add = GM.ui.button({label: 'Add filter', tone: 'primary', onClick: ok});
    const m = GM.ui.modal({title: 'Custom tag', body, buttons: [cancel, add], onClose: () => { if(!done) finish(null); }});
    input.addEventListener('input', () => { input.classList.remove('invalid'); err.textContent = ''; });
    input.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); ok(); } e.stopPropagation(); });
    requestAnimationFrame(() => input.focus());
  });
})();
