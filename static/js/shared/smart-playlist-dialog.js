// "Save as smart playlist" dialog. Classic script; attaches to window.GM.smartPlaylist. Needs ui.js and criteria.js.
//
//   GM.smartPlaylist.openSave({criteria, matchCount?, suggestedName?, onSaved?, submit?})
//   GM.smartPlaylist.openDetails({playlist, criteria?, note?, onSaved?})
//   GM.smartPlaylist.notifyLocalCopy(localCopy)   tells the user a local copy of the rules was written on the server machine
//                                                (the server returns `local_copy` when Country / Area rules cannot go to Navidrome)
//
// `criteria` is the app's filter model (see app/criteria/model.py): search, conditions, sort… The dialog adds the
// things only a playlist has: name, comment, visibility, an optional limit and "keep list for", then POSTs
// /api/playlists. The Library builds `criteria` from its own filter (library-criteria.js); "Save as new" while
// editing a playlist passes the held limit, refresh delay and sort keys in `criteria`, which prefill those controls.
// The first sort key is the Library's (shown, not editable here, so a server-only key set while editing a playlist is
// kept); "Then by" adds up to two more keys from every sortable field, including ones only Navidrome can sort by.
// Rules the Library cannot preview are dashed in the rule pills and counted in the summary.
// `onSaved(res)` runs after a successful save. `submit(payload)` replaces the POST (the style guide uses it for a dry run).
//  openDetails changes only name, comment and visibility of an existing
// playlist (PUT without rules) and shows its rules read-only: for playlists whose rules cannot be edited rule by rule.
(function(){
  const GM = window.GM, h = GM.h, ui = GM.ui;
  const SP = GM.smartPlaylist = {};

  const FALLBACK_REFRESH = [
    {value: '', label: 'Live'}, {value: '1h', label: '1 hour'}, {value: '6h', label: '6 hours'},
    {value: '1d', label: '1 day'}, {value: '1w', label: '1 week'},
  ];

  // Country and Area exist only in this app. When a playlist is saved with such rules the server keeps a full copy of the
  // criteria on its own machine; this says so, with the place, because the user cannot see that happen.
  SP.notifyLocalCopy = function notifyLocalCopy(copy){
    if(!copy) return;
    const n = copy.dropped || 0;
    const what = n === 1 ? '1 rule (Country or Area)' : `${n} rules (Country or Area)`;
    const body = h('div', {class: 'sp-form'},
      h('p', {class: 'sp-hint', text: `Navidrome has no Country or Area field, so ${what} could not be saved with the playlist. The playlist in Navidrome holds only the other rules.`}));
    if(copy.path){
      body.append(h('p', {class: 'sp-hint', text: 'A copy with every rule was saved on the machine that runs Blackcoat:'}), h('div', {class: 'sp-path', text: copy.path}));
    } else {
      body.append(h('p', {class: 'sp-error', text: `The local copy could not be written${copy.error ? ': ' + copy.error : '.'}`}));
    }
    const ok = ui.button({label: 'OK', tone: 'primary', onClick: () => m.close()});
    const m = ui.modal({title: 'Some rules were not saved to Navidrome', body, buttons: [ok]});
    ok.focus();
  };

  // The Albums and Artists tabs' filter as a smart playlist: their pills are criteria conditions already. The playlist holds
  // the TRACKS of the albums / artists that match. Albums search text is the Library's search (title, artist, album); the
  // Artists tab's search, which also reads country and place, is saved as "Artist contains".
  SP.saveFilter = async function saveFilter({scope = 'albums', search = '', conditions = []} = {}){
    const text = String(search || '').trim();
    if(!text && !conditions.length) return;
    try {
      await GM.criteria.load();
    } catch(err) {
      ui.toast("Couldn't load the field list from the server.", {kind: 'error'});
      return;
    }
    const cat = GM.criteria.catalogue() || {};
    const sortField = (cat.library_sort_map || {}).artist || 'albumartist';
    const conds = conditions.map(c => ({field: c.field, op: c.op, values: (c.values || []).slice(), negate: !!c.negate}));
    let searchText = text;
    if(scope === 'artists' && text){ conds.push({field: 'albumartist', op: 'contains', values: [text], negate: false}); searchText = ''; }
    const criteria = {search: searchText, conditions: conds, preserved: [], sort: [{field: sortField, dir: 'asc'}]};
    let matchCount = null;
    try {
      const r = await GM.api.post('/api/criteria/tracks', {criteria, library_sort: {key: 'artist', dir: 'asc'}, page: 1, page_size: 1});
      if(r && typeof r.total === 'number') matchCount = r.total;
    } catch(_) { /* the count is only a courtesy */ }
    let suggestedName = text;
    const first = conds[0];
    if(first){
      if(['albumartist', 'album', 'genre'].includes(first.field) && first.op === 'is' && !first.negate) suggestedName = String(first.values[0]);
      else { const d = GM.criteria.describe(first); suggestedName = `${d.negate ? 'not ' : ''}${d.label} ${d.text}`.trim(); }
    }
    SP.openSave({criteria, matchCount, suggestedName});
  };

  SP.openSave = async function openSave({criteria, matchCount = null, suggestedName = '', onSaved = null, submit = null}){
    await GM.criteria.load().catch(() => null);    // labels for the rule pills and the refresh choices; both have fallbacks
    const cat = GM.criteria.catalogue() || {};
    const vs = GM.viewState;
    let visibility = vs && vs.get('smartPlaylist').lastVisibility === 'public' ? 'public' : 'private';
    const isRandom = (criteria.sort || []).some(k => k.field === 'random');
    const startLimit = criteria.limit || {mode: 'none', value: 0};

    // ---- fields ----
    const nameInput = h('input', {class: 'ui-input', type: 'text', maxlength: '120', autocomplete: 'off', spellcheck: 'false',
      value: suggestedName || 'New smart playlist', 'aria-label': 'Playlist name'});
    const commentInput = h('input', {class: 'ui-input', type: 'text', maxlength: '300', autocomplete: 'off',
      placeholder: 'Optional', 'aria-label': 'Comment'});

    const visHint = h('p', {class: 'sp-hint'});
    const optPrivate = h('button', {type: 'button', class: 'view-menu-opt', role: 'radio', text: 'Private'});
    const optPublic = h('button', {type: 'button', class: 'view-menu-opt', role: 'radio', text: 'Public'});
    const paintVisibility = () => {
      [[optPrivate, 'private'], [optPublic, 'public']].forEach(([btn, v]) => {
        btn.classList.toggle('is-active', visibility === v);
        btn.setAttribute('aria-checked', String(visibility === v));
      });
      visHint.textContent = visibility === 'public' ? 'Everyone on this server can see and play it.' : 'Only you can see it.';
    };
    optPrivate.addEventListener('click', () => { visibility = 'private'; paintVisibility(); });
    optPublic.addEventListener('click', () => { visibility = 'public'; paintVisibility(); });

    const countLine = h('div', {class: 'sp-count'});
    const rules = h('div', {class: 'sp-rules'}, GM.criteria.pills(criteria, {preview: true}));
    const sortLine = h('div', {class: 'sp-hint'});
    rules.append(sortLine);
    // How many rules the Library list could not apply (not previewable fields, rules kept from elsewhere).
    const offCount = (criteria.conditions || []).filter(c => !GM.criteria.isLocal(c.field)).length + (criteria.preserved || []).length;
    rules.append(countLine);
    // Country and Area filter this app's lists only; Navidrome has no such field, so the playlist is saved without them.
    const appOnlyCount = (criteria.conditions || []).filter(c => GM.criteria.isAppOnly(c.field)).length;
    // Only Country / Area: nothing else for Navidrome to keep, so the server saves the artists that match today instead.
    const regionOnly = appOnlyCount > 0 && appOnlyCount === (criteria.conditions || []).length && !(criteria.search || '').trim() && !(criteria.preserved || []).length;
    if(regionOnly){
      rules.append(h('div', {class: 'sp-hint', text: 'Navidrome has no Country or Area field, so this playlist is saved as the artists in your library that match today. Artists added later join it when you save it again. A copy with the Country / Area rule is kept on the Blackcoat machine.'}));
    } else if(appOnlyCount){
      rules.append(h('div', {class: 'sp-hint', text: `${appOnlyCount} ${appOnlyCount === 1 ? 'rule (Country or Area) is' : 'rules (Country or Area) are'} not saved to Navidrome (it has no such field), so the playlist keeps only the other rules. A copy with every rule is kept on the Blackcoat machine.`}));
    }

    // ---- options (collapsed unless the list is random, where "keep list for" matters most) ----
    const limitMode = h('select', {class: 'ui-select', 'aria-label': 'Limit'},
      h('option', {value: 'none', text: 'No limit'}), h('option', {value: 'count', text: 'Number of tracks'}), h('option', {value: 'percent', text: 'Percent of matches'}));
    const limitValue = h('input', {class: 'ui-input sp-num', type: 'number', min: '1', max: '100000', value: '50', 'aria-label': 'Limit value'});
    limitValue.hidden = true;
    const refreshOpts = cat.refresh_delay_options && cat.refresh_delay_options.length ? cat.refresh_delay_options : FALLBACK_REFRESH;
    const refreshSel = h('select', {class: 'ui-select', 'aria-label': 'Keep list for'},
      ...refreshOpts.map(o => h('option', {value: o.value, text: o.label})));
    if(criteria.refresh_delay && !refreshOpts.some(o => o.value === criteria.refresh_delay)){   // a value set elsewhere, e.g. 2d
      refreshSel.append(h('option', {value: criteria.refresh_delay, text: criteria.refresh_delay}));
    }
    refreshSel.value = criteria.refresh_delay || '';
    limitMode.value = ['count', 'percent'].includes(startLimit.mode) ? startLimit.mode : 'none';
    if(startLimit.mode !== 'none' && startLimit.value) limitValue.value = String(startLimit.value);
    const refreshHint = h('p', {class: 'sp-hint', text: isRandom
      ? 'Random lists reshuffle every time Navidrome refreshes them. Keeping the list for a while keeps it stable.'
      : 'Navidrome re-checks the rules whenever the playlist is opened. Keeping the list freezes the tracks for this long.'});
    // ---- sorting: the first key as it came; "Then by" rows for the next two; any further keys ride along ----
    const primary = (criteria.sort || [])[0] || null;
    const heldRest = (criteria.sort || []).slice(3);
    const sortFields = (cat.fields || []).filter(f => f.sortable && f.type !== 'special' && (f.enabled || f.sort_local));
    const sortLabel = key => key === 'random' ? 'Random' : GM.criteria.label(key);
    const thenRows = [0, 1].map(i => {
      const start = (criteria.sort || [])[1 + i] || null;
      const sel = h('select', {class: 'ui-select', 'aria-label': `Then by ${i + 1}`}, h('option', {value: '', text: 'None'}));
      const groups = {};
      sortFields.forEach(f => { (groups[f.group] = groups[f.group] || []).push(f); });
      (cat.groups || Object.keys(groups)).forEach(g => {
        if(!groups[g]) return;
        sel.append(h('optgroup', {label: g}, ...groups[g].map(f => h('option', {value: f.key, text: f.label}))));
      });
      if(start && !sortFields.some(f => f.key === start.field)) sel.append(h('option', {value: start.field, text: sortLabel(start.field)}));   // kept as it was
      sel.value = start ? start.field : '';
      const dir = h('select', {class: 'ui-select', 'aria-label': `Then by ${i + 1} direction`},
        h('option', {value: 'asc', text: 'Ascending'}), h('option', {value: 'desc', text: 'Descending'}));
      dir.value = start && start.dir === 'desc' ? 'desc' : 'asc';
      return {sel, dir};
    });
    const currentSort = () => {
      const out = [];
      const seen = new Set();
      const push = k => { if(k && !seen.has(k.field)){ seen.add(k.field); out.push({field: k.field, dir: k.field === 'random' ? 'asc' : k.dir}); } };
      push(primary);
      thenRows.forEach(r => { if(r.sel.value) push({field: r.sel.value, dir: r.dir.value}); });
      heldRest.forEach(push);
      return out;
    };
    const paintSort = () => {
      const keys = currentSort();
      sortLine.textContent = keys.length
        ? 'Sorted by ' + keys.map(k => sortLabel(k.field) + (k.field === 'random' ? '' : (k.dir === 'desc' ? ' ↓' : ' ↑'))).join(', ')
        : 'No sort order: Navidrome\'s own order';
    };
    thenRows.forEach(r => { r.sel.addEventListener('change', () => { r.dir.disabled = !r.sel.value; paintSort(); }); r.dir.addEventListener('change', paintSort); r.dir.disabled = !r.sel.value; });
    const sortField = h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Then by'}),
      ...thenRows.map(r => h('div', {class: 'sp-row'}, r.sel, r.dir)),
      h('p', {class: 'sp-hint', text: 'Ties in the sort above are broken by these, then by album order.'}));

    const options = h('div', {class: 'sp-options'},
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Limit'}), h('div', {class: 'sp-row'}, limitMode, limitValue)),
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Keep list for'}), refreshSel, refreshHint),
      sortField);
    let optionsOpen = isRandom || startLimit.mode !== 'none' || !!criteria.refresh_delay || (criteria.sort || []).length > 1;
    const optionsToggle = h('button', {type: 'button', class: 'sp-options-toggle', 'aria-expanded': String(optionsOpen)});
    const paintOptions = () => {
      options.hidden = !optionsOpen;
      optionsToggle.setAttribute('aria-expanded', String(optionsOpen));
      optionsToggle.textContent = (optionsOpen ? '▾ ' : '▸ ') + 'Options';
    };
    optionsToggle.addEventListener('click', () => { optionsOpen = !optionsOpen; paintOptions(); });

    const currentLimit = () => {
      const mode = limitMode.value;
      const n = Math.max(1, Math.floor(Number(limitValue.value) || 0));
      if(mode === 'none') return {mode: 'none', value: 0};
      return {mode, value: mode === 'percent' ? Math.min(100, n) : n};
    };
    const paintCount = () => {
      limitValue.hidden = limitMode.value === 'none';
      limitValue.max = limitMode.value === 'percent' ? '100' : '100000';
      const lim = currentLimit();
      const parts = [];
      if(matchCount != null) parts.push(`${matchCount.toLocaleString()} ${matchCount === 1 ? 'track matches' : 'tracks match'} right now.`);
      if(lim.mode === 'count') parts.push(`The playlist keeps the first ${lim.value.toLocaleString()}.`);
      if(lim.mode === 'percent') parts.push(`The playlist keeps the first ${lim.value}%.`);
      if(appOnlyCount && !regionOnly) parts.push('The count above includes the Country / Area filter, which the saved playlist will not have.');
      if(offCount) parts.push(`${offCount} ${offCount === 1 ? 'rule applies' : 'rules apply'} only when the playlist is saved, so the real list may differ from this count.`);
      countLine.textContent = parts.join(' ');
    };
    limitMode.addEventListener('change', paintCount);
    limitValue.addEventListener('input', paintCount);

    const error = h('div', {class: 'sp-error', role: 'alert'});
    error.hidden = true;
    const showError = msg => { error.textContent = msg; error.hidden = !msg; };

    // Also make a regular (standard) playlist holding the tracks that match right now. It is a snapshot: it does not follow the rules.
    const stdBox = h('input', {type: 'checkbox', id: 'spStandardBox'});
    const stdName = h('input', {class: 'ui-input', type: 'text', maxlength: '120', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Standard playlist name'});
    let stdNameEdited = false;
    const stdSuffix = ' (list)';
    const stdHint = h('p', {class: 'sp-hint', text: 'A regular playlist with the tracks that match right now (limit applied). It keeps those tracks and does not follow the rules afterwards.' +
      (appOnlyCount ? ' Country / Area rules are applied to it.' : '')});
    const stdWrap = h('div', {class: 'sp-standard'}, stdName, stdHint);
    stdWrap.hidden = true;
    const paintStd = () => { stdWrap.hidden = !stdBox.checked; };
    stdBox.addEventListener('change', () => { paintStd(); if(stdBox.checked){ stdName.focus(); stdName.select(); } });
    stdName.addEventListener('input', () => { stdNameEdited = true; });
    nameInput.addEventListener('input', () => { if(!stdNameEdited) stdName.value = nameInput.value.trim() + stdSuffix; });
    stdName.value = (nameInput.value.trim() || 'New playlist') + stdSuffix;
    const standardField = h('div', {class: 'sp-field'},
      h('label', {class: 'sp-check', for: 'spStandardBox'}, stdBox, h('span', {text: 'Also save a standard playlist'})), stdWrap);

    const body = h('div', {class: 'sp-form'},
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Name'}), nameInput),
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Comment'}), commentInput),
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Visibility'}),
        h('div', {class: 'view-menu-seg', role: 'radiogroup', 'aria-label': 'Visibility'}, optPrivate, optPublic), visHint),
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Rules'}), rules),
      optionsToggle, options, standardField, error);

    // ---- save ----
    let saving = false;
    const save = async () => {
      if(saving) return;
      const name = nameInput.value.trim();
      if(!name){ showError('Give the playlist a name.'); nameInput.focus(); return; }
      const stdWanted = stdBox.checked;
      const stdNameValue = stdName.value.trim();
      if(stdWanted && !stdNameValue){ showError('Give the standard playlist a name.'); stdName.focus(); return; }
      showError('');
      saving = true;
      saveBtn.disabled = true; saveBtn.classList.add('is-busy'); saveBtn.setAttribute('aria-busy', 'true');
      const payload = {
        name, comment: commentInput.value.trim(), public: visibility === 'public',
        criteria: Object.assign({}, criteria, {limit: currentLimit(), refresh_delay: refreshSel.value || null, sort: currentSort()}),
      };
      if(stdWanted) payload.standard_copy = stdNameValue;
      try {
        const res = await (submit ? submit(payload) : GM.api.post('/api/playlists', payload));
        if(vs) vs.set('smartPlaylist', {lastVisibility: visibility});
        modal.close();
        if(onSaved) onSaved(res);
        const id = res.playlist.id;
        const std = res.standard;
        const tracks = n => `${n.toLocaleString()} ${n === 1 ? 'track' : 'tracks'}`;
        ui.toast(`Saved “${res.playlist.name}” (${tracks(res.track_count)})` + (std ? ` and “${std.playlist.name}” (${tracks(std.track_count)}).` : '.'), {
          kind: 'ok',
          action: {label: 'Open', onClick: () => { if(vs) vs.set('playlists', {activeId: id}); location.hash = '#playlists'; }},
        });
        if(res.standard_error) ui.toast(`The smart playlist was saved, but the standard playlist was not: ${res.standard_error}`, {kind: 'error', ms: 9000});
        if(res.region_snapshot) ui.toast(`Country / Area saved as ${res.region_snapshot} ${res.region_snapshot === 1 ? 'artist' : 'artists'} matching today.`, {kind: 'ok'});
        else if(res.local_copy) SP.notifyLocalCopy(res.local_copy);
      } catch(err) {
        showError(err.message || 'Could not save the playlist.');
        saving = false;
        saveBtn.disabled = false; saveBtn.classList.remove('is-busy'); saveBtn.removeAttribute('aria-busy');
      }
    };

    const cancelBtn = ui.button({label: 'Cancel', onClick: () => modal.close()});
    const saveBtn = ui.button({label: 'Save', tone: 'primary', onClick: save});
    const modal = ui.modal({title: 'Save as smart playlist', body, buttons: [cancelBtn, saveBtn]});
    nameInput.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); save(); } });
    commentInput.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); save(); } });

    paintVisibility(); paintOptions(); paintCount(); paintSort();
    nameInput.focus(); nameInput.select();
  };

  // ---- details of an existing playlist: name, comment, visibility; rules shown, not editable ----
  SP.openDetails = async function openDetails({playlist, criteria = null, note = '', onSaved = null}){
    if(criteria) await GM.criteria.load().catch(() => null);
    let isPublic = !!playlist.public;
    const nameInput = h('input', {class: 'ui-input', type: 'text', maxlength: '120', autocomplete: 'off', spellcheck: 'false', value: playlist.name || '', 'aria-label': 'Playlist name'});
    const commentInput = h('input', {class: 'ui-input', type: 'text', maxlength: '300', autocomplete: 'off', value: playlist.comment || '', placeholder: 'Optional', 'aria-label': 'Comment'});
    const optPrivate = h('button', {type: 'button', class: 'view-menu-opt', role: 'radio', text: 'Private'});
    const optPublic = h('button', {type: 'button', class: 'view-menu-opt', role: 'radio', text: 'Public'});
    const paint = () => [[optPrivate, false], [optPublic, true]].forEach(([b, v]) => { b.classList.toggle('is-active', isPublic === v); b.setAttribute('aria-checked', String(isPublic === v)); });
    optPrivate.addEventListener('click', () => { isPublic = false; paint(); });
    optPublic.addEventListener('click', () => { isPublic = true; paint(); });
    const error = h('div', {class: 'sp-error', role: 'alert'});
    error.hidden = true;
    const showError = msg => { error.textContent = msg; error.hidden = !msg; };

    const rules = h('div', {class: 'sp-rules'});
    if(criteria){ rules.append(GM.criteria.pills(criteria)); const meta = GM.criteria.metaText(criteria); if(meta) rules.append(h('div', {class: 'sp-hint', text: meta})); }
    else rules.append(h('div', {class: 'sp-hint', text: 'These rules could not be read here.'}));
    rules.append(h('div', {class: 'sp-hint', text: note || "These rules can't be edited rule by rule here. Change them in Navidrome."}));

    const body = h('div', {class: 'sp-form'},
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Name'}), nameInput),
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Comment'}), commentInput),
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Visibility'}),
        h('div', {class: 'view-menu-seg', role: 'radiogroup', 'aria-label': 'Visibility'}, optPrivate, optPublic)),
      h('div', {class: 'sp-field'}, h('span', {class: 'sp-label', text: 'Rules (read-only)'}), rules), error);

    let saving = false;
    const save = async () => {
      if(saving) return;
      const name = nameInput.value.trim();
      if(!name){ showError('Give the playlist a name.'); nameInput.focus(); return; }
      showError('');
      saving = true; saveBtn.disabled = true; saveBtn.classList.add('is-busy'); saveBtn.setAttribute('aria-busy', 'true');
      try{
        const res = await GM.api.put('/api/playlists/' + encodeURIComponent(playlist.id), {name, comment: commentInput.value.trim(), public: isPublic});
        modal.close();
        ui.toast(`Saved “${res.playlist.name}”.`, {kind: 'ok'});
        if(onSaved) onSaved(res);
      }catch(err){
        showError(err.message || 'Could not save the playlist.');
        saving = false; saveBtn.disabled = false; saveBtn.classList.remove('is-busy'); saveBtn.removeAttribute('aria-busy');
      }
    };
    const cancelBtn = ui.button({label: 'Cancel', onClick: () => modal.close()});
    const saveBtn = ui.button({label: 'Save', tone: 'primary', onClick: save});
    const modal = ui.modal({title: 'Playlist details', body, buttons: [cancelBtn, saveBtn]});
    nameInput.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); save(); } });
    commentInput.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); save(); } });
    paint(); nameInput.focus(); nameInput.select();
  };
})();
