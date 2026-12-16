// Identify with beets: pick tracks or albums, see exactly what will happen, run it, then settle the genres.
// Classic script; attaches GM.identify {open, showDecision, pendingIn}. Data and actions come from GM.downloads
// (js/downloads.js); the interactive part reuses the review panel (js/nomatch-panel.js).
//
//   GM.identify.open({trackIds: [...]})                  // tracks: each one is matched on its own by default
//   GM.identify.open({albumIds: [...], mode: 'album'})   // albums: the whole beets album is matched
//
// Nothing is applied without you: beets asks for each match in the panel, and a copy of its database is made first.
(function(){
  const GM = window.GM, ui = GM.ui, h = GM.h;
  const MAX_STEPS_LISTED = 8;
  const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

  // Unsaved genre edits live in the browser (the global `pending` map in state.js). beets would write its own copy
  // of a track's tags over them, so a run is refused while any selected track still has staged edits.
  function pendingIn(ids){
    if(typeof pending === 'undefined' || !pending || typeof pending.has !== 'function') return 0;
    let n = 0;
    ids.forEach(id => { if(pending.has(id)) n++; });
    return n;
  }

  function open(sel){
    const dl = GM.downloads;
    const trackIds = Array.from(new Set(sel.trackIds || []));
    const albumIds = Array.from(new Set(sel.albumIds || []));
    if(!trackIds.length && !albumIds.length){ ui.toast('Select something to identify first.', {kind: 'error'}); return; }
    let mode = sel.mode || (albumIds.length && !trackIds.length ? 'album' : 'track');
    let plan = null, failed = null, loading = true, started = false;

    const body = h('div', {class: 'id-dialog'});
    const perTrack = h('input', {type: 'checkbox', id: 'idPerTrack'});
    perTrack.checked = mode === 'track';
    perTrack.addEventListener('change', () => { mode = perTrack.checked ? 'track' : 'album'; load(); });
    const modeRow = h('div', {class: 'field-group'},
      h('label', {class: 'auto-update-toggle', for: 'idPerTrack'}, perTrack, h('span', {text: 'Match each track separately'})),
      h('div', {class: 'field-hint', text: 'Right for singles and electronic music. Off matches whole albums, which also includes the other tracks of those albums.'}));
    const startBtn = ui.button({label: 'Identify', tone: 'primary', disabled: true, onClick: begin});
    const cancelBtn = ui.button({label: 'Cancel', onClick: () => dlg.close()});
    const dlg = ui.modal({title: 'Identify with beets', body, buttons: [cancelBtn, startBtn]});

    function line(text, cls){ return h('p', {class: 'id-line' + (cls ? ' ' + cls : ''), text}); }

    function render(){
      body.replaceChildren(modeRow);
      if(loading){ body.append(line('Looking these up in the beets library\u2026')); startBtn.disabled = true; return; }
      if(failed){ body.append(line(failed, 'id-bad')); startBtn.disabled = true; return; }
      const c = plan.counts;
      const trackIdsInPlan = plan.steps.flatMap(s => s.track_ids || []);
      const pend = pendingIn(trackIdsInPlan.concat(trackIds));
      const blockers = plan.blockers.slice();
      if(pend) blockers.push(`${plural(pend, 'selected track')} ${pend === 1 ? 'has' : 'have'} unsaved genre edits. Write them to the files or discard them first.`);

      body.append(line(`${c.found} of ${plural(c.tracks, 'track')} found in the beets library.`));
      if(c.in_place) body.append(line(`${plural(c.in_place, 'step')} will retag files where they are. Nothing is moved or renamed.`));
      if(c.intake_folders) body.append(line(`${plural(c.intake_folders, 'folder')} sit in a download or NO MATCH folder: those are reviewed as a whole and beets may move the files.`));
      if(c.extra_tracks) body.append(line(`${plural(c.extra_tracks, 'more track')} of the same albums ${c.extra_tracks === 1 ? 'is' : 'are'} included.`));
      if(plan.routed_to_album.length) body.append(line(`${plan.routed_to_album.join(', ')} ${plan.routed_to_album.length === 1 ? 'is' : 'are'} the only track of ${plan.routed_to_album.length === 1 ? 'its' : 'their'} beets album, so the whole album is matched.`));
      if(c.not_in_beets) body.append(line(`${plural(c.not_in_beets, 'track')} ${c.not_in_beets === 1 ? 'is' : 'are'} not in the beets library and will be skipped.`, 'id-dim'));

      if(plan.steps.length){
        const list = h('ol', {class: 'id-steps'});
        plan.steps.slice(0, MAX_STEPS_LISTED).forEach(s => list.append(h('li', {text: s.label + (s.note ? ' \u2014 ' + s.note : '')})));
        if(plan.steps.length > MAX_STEPS_LISTED) list.append(h('li', {class: 'id-dim', text: `and ${plan.steps.length - MAX_STEPS_LISTED} more`}));
        body.append(list);
      }
      body.append(line('beets asks you about each match. A copy of its database is made first, and your genres are checked afterwards.', 'id-dim'));
      blockers.forEach(b => body.append(line(b, 'id-bad')));
      startBtn.disabled = blockers.length > 0 || !plan.steps.length || started;
    }

    async function load(){
      loading = true; failed = null; render();
      try{ plan = await dl.identifyPlan({trackIds, albumIds, mode}); }
      catch(err){ failed = err.message; }
      loading = false; render();
    }

    async function begin(){
      if(started) return;
      started = true; startBtn.disabled = true;
      try{
        const r = await dl.identifyStart({trackIds, albumIds, mode}, plan.steps.flatMap(s => s.track_ids || []));
        dlg.close();
        if(GM.nomatchPanel) GM.nomatchPanel.open();
        ui.toast(`Identify started: ${plural(r.steps, 'step')}.`, {kind: 'ok'});
      }catch(err){
        started = false;
        ui.toast(err.message, {kind: 'error'});
        render();
      }
    }
    load();
  }

  // ---- the genre decision ------------------------------------------------------------------------
  async function showDecision(opId){
    const dl = GM.downloads;
    let op;
    try{ op = await dl.identifyOp(opId); }
    catch(err){ ui.toast(err.message, {kind: 'error'}); return; }
    if(!op.awaiting_decision) return;
    const changes = op.genre_changes || [];
    const MAX_ROWS = 200;
    const fmt = g => (g && g.length ? g.join(' / ') : '(none)');
    const table = h('table', {class: 'id-table'}, h('thead', {}, h('tr', {}, ...['Track', 'Before', 'After'].map(t => h('th', {text: t})))));
    const tbody = h('tbody');
    changes.slice(0, MAX_ROWS).forEach(c => tbody.append(h('tr', {},
      h('td', {text: [c.artist, c.title].filter(Boolean).join(' - ') || c.path}), h('td', {text: fmt(c.before)}), h('td', {text: fmt(c.after)}))));
    table.append(tbody);
    const body = h('div', {class: 'id-dialog'},
      h('p', {class: 'id-line', text: `beets changed the genres of ${plural(changes.length, 'track')}. Choose which genres to keep. These files stay locked for genre edits until you choose.`}),
      h('div', {class: 'id-table-wrap'}, table),
      changes.length > MAX_ROWS ? h('p', {class: 'id-line id-dim', text: `Showing the first ${MAX_ROWS}.`}) : null);

    let dlg;
    const settle = async action => {
      keepBtn.disabled = newBtn.disabled = true;
      try{
        const r = await dl.identifyDecide(opId, action);
        if(r.status === 'partial'){
          ui.toast(`${plural(r.failed.length, 'file')} could not be restored: ${r.failed[0].error}`, {kind: 'error', ms: 12000});
          keepBtn.disabled = newBtn.disabled = false;
          return;
        }
        if(window.trackCache) changes.forEach(c => c.track_id && window.trackCache.delete(c.track_id));
        dlg.close();
        ui.toast(action === 'keep' ? 'Kept your previous genres.' : 'Using the new genres.', {kind: 'ok'});
      }catch(err){
        ui.toast(err.message, {kind: 'error'});
        keepBtn.disabled = newBtn.disabled = false;
      }
    };
    const keepBtn = ui.button({label: 'Keep previous genres', tone: 'primary', onClick: () => settle('keep')});
    const newBtn = ui.button({label: 'Use new genres', tone: 'soft', onClick: () => settle('overwrite')});
    dlg = ui.modal({title: 'Genres changed', body, buttons: [newBtn, keepBtn], dismissible: false, wide: true});
  }

  GM.identify = {open, showDecision, pendingIn};
})();
