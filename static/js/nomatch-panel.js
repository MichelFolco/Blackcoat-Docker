// NO MATCH review panel: a full-screen overlay for answering beets' interactive prompts from the browser.
// Classic script; attaches GM.nomatchPanel {open, close, isOpen}. Data and actions come from GM.downloads
// (js/downloads.js), parsing from GM.nomatch (js/nomatch-model.js). Closing the panel does NOT end the session:
// it keeps running and the header pill ("Answer needed") brings the panel back.
//
// One rule worth knowing: only the device that owns the session can answer. Everyone else sees the same cards
// read-only with a Take over button, so two browsers can never answer the same prompt.
(function(){
  const GM = window.GM, ui = GM.ui, h = GM.h;
  const LOCK_KEY = 'nomatch-panel';
  const STARTING_GRACE_MS = 4000;

  let panel = null, refs = null, unsub = null, timer = null, openedAt = 0, submitting = false, lastBodyKey = '', lastFootKey = '';

  const TONE = {a: 'primary', s: 'soft', u: 'soft', m: 'soft', b: 'danger'};
  const band = pct => pct >= 90 ? 'high' : pct >= 70 ? 'mid' : 'low';
  const fmtElapsed = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  // ---- cards ------------------------------------------------------------------------------
  function scoreHead(title, pct){
    return h('div', {class: 'nm-card-head'}, h('span', {class: 'nm-card-title', text: title}), h('span', {class: 'nm-score', text: `${pct.toFixed(1)}%`}));
  }

  // What beets reported about a match, the same on the best-match card and on every candidate: source, which
  // fields agree and which differ, missing tracks and the release link.
  function matchDetails(card, e){
    if(e.source) card.append(h('div', {class: 'nm-meta', text: e.source.replace(/,\s*/g, ' \u00b7 ')}));
    const checks = [e.artist && '\u2713 Artist', e.album && '\u2713 Album', e.track && '\u2713 Track'].filter(Boolean);
    if(checks.length) card.append(h('div', {class: 'nm-checks', text: checks.join('   ')}));
    e.changes.forEach(c => card.append(h('div', {class: 'nm-change', text: '\u2260 ' + c})));
    if(e.missingCount !== null){
      card.append(h('div', {class: 'nm-missing-head', text: `Missing ${e.missingCount}/${e.missingTotal} tracks (${e.missingPct}%)`}));
      e.missingTracks.slice(0, 3).forEach(t => card.append(h('div', {class: 'nm-missing', text: `#${t.num}  ${t.name}  ${t.duration}`})));
      if(e.missingTracks.length > 3) card.append(h('div', {class: 'nm-missing', text: `+${e.missingTracks.length - 3} more`}));
    }
    if(e.url) card.append(h('a', {class: 'nm-url', href: e.url, target: '_blank', rel: 'noopener noreferrer', text: e.url}));
    e.extra.forEach(line => card.append(h('div', {class: 'nm-extra', text: line})));
  }

  function matchCard(e){
    const card = h('div', {class: `nm-card nm-card--match nm-score--${band(e.pct)}`}, scoreHead(e.title, e.pct));
    matchDetails(card, e);
    return card;
  }

  // "Why it is here": the leftover sweep's note for this folder, with the match beets printed for it, if any.
  function noteCard(n){
    const card = h('div', {class: 'nm-card nm-card--note'}, h('div', {class: 'nm-note-head', text: 'Why it is here'}), h('div', {class: 'nm-note-text', text: n.text}));
    if(n.match && n.match.title){
      const m = n.match;
      card.append(h('div', {class: 'nm-meta', text: `Best match beets saw: ${m.pct.toFixed(1)}% \u00b7 ${m.title}${m.source ? ' \u00b7 ' + m.source.replace(/,\s*/g, ' \u00b7 ') : ''}`}));
    }
    return card;
  }

  function candidateCard(e, usable){
    const card = h('div', {class: `nm-card nm-card--candidate nm-score--${band(e.pct)}`});
    const head = scoreHead(`${e.rank}. ${e.title}`, e.pct);
    if(usable) head.append(ui.button({label: 'Use', tone: 'soft', size: 'sm', title: `Use candidate ${e.rank}`, onClick: () => send(e.rank)}));
    card.append(head);
    matchDetails(card, e);
    return card;
  }

  // ---- sending ----------------------------------------------------------------------------
  async function send(text){
    const dl = GM.downloads, rv = dl.get().review;
    if(submitting || !rv || !rv.model.state.prompt || !dl.isOwner()) return;
    submitting = true; render(dl.get());
    try{ await dl.answer(String(text)); }
    catch(err){ ui.toast(err.message, {kind: 'error'}); }
    finally{ submitting = false; render(dl.get()); }
  }

  async function run(action, errorPrefix){
    try{ await action(); } catch(err){ ui.toast(`${errorPrefix}${err.message}`, {kind: 'error'}); }
  }

  // ---- build ------------------------------------------------------------------------------
  function build(){
    refs = {};
    refs.title = h('h2', {class: 'nm-title', text: 'Review unmatched files'});
    refs.folder = h('div', {class: 'nm-folder'});
    refs.elapsed = h('span', {class: 'nm-elapsed'});
    refs.prev = ui.iconButton({icon: '\u2039', tone: 'ghost', size: 'sm', title: 'Previous album', onClick: () => step(-1)});
    refs.next = ui.iconButton({icon: '\u203a', tone: 'ghost', size: 'sm', title: 'Next album', onClick: () => step(+1)});
    refs.pos = h('span', {class: 'nm-pos'});
    refs.takeover = ui.button({label: 'Take over', tone: 'primary', size: 'sm', title: 'Answer from this device', onClick: () => run(GM.downloads.takeOver, 'Take over failed: ')});
    refs.cancel = ui.button({label: 'Cancel session', tone: 'danger', size: 'sm', onClick: cancelSession});
    refs.close = ui.iconButton({icon: '\u00d7', tone: 'ghost', size: 'sm', title: 'Hide (the session keeps running)', onClick: close});
    const head = h('header', {class: 'nm-head'},
      h('div', {class: 'nm-head-text'}, refs.title, refs.folder),
      h('div', {class: 'nm-head-tools'}, refs.elapsed, h('div', {class: 'nm-nav'}, refs.prev, refs.pos, refs.next), refs.takeover, refs.cancel, refs.close));

    refs.body = h('main', {class: 'nm-body'});
    refs.status = h('div', {class: 'nm-status', 'aria-live': 'polite'});
    refs.options = h('div', {class: 'nm-options'});
    refs.input = h('input', {class: 'ui-input nm-input', type: 'text', autocomplete: 'off', spellcheck: 'false'});
    refs.sendBtn = ui.button({label: 'Send', tone: 'primary', onClick: () => submitInput()});
    refs.row = h('div', {class: 'nm-answer'}, refs.input, refs.sendBtn);
    refs.input.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); submitInput(); } });
    const foot = h('footer', {class: 'nm-foot'}, refs.status, refs.options, refs.row);

    panel = h('div', {class: 'nm-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Review unmatched files'}, head, refs.body, foot);
    document.body.append(panel);
  }

  function submitInput(){
    const rv = GM.downloads.get().review;
    const p = rv && rv.model.state.prompt;
    let text = refs.input.value;
    if(!text && p && p.selection && p.defaultChoice) text = p.defaultChoice;   // Enter alone accepts the default candidate
    if(!text) return;
    refs.input.value = '';
    send(text);
  }

  function step(delta){
    const rv = GM.downloads.get().review;
    if(!rv) return;
    rv.model.view(delta);
    render(GM.downloads.get());
  }

  async function cancelSession(){
    const rv = GM.downloads.get().review;
    const inRun = (rv && rv.extra && rv.extra.op_id) || (GM.downloads.get().identify && GM.downloads.get().identify.running);
    const ok = await ui.confirm(inRun
      ? {title: 'Cancel this run?', message: 'beets stops after the step it is on. Steps already applied are kept; the rest are skipped.', confirmLabel: 'Cancel run', danger: true}
      : {title: 'Cancel this review?', message: 'beets stops where it is. Albums already applied are kept; the rest stay in the folder.', confirmLabel: 'Cancel session', danger: true});
    if(!ok) return;
    if(inRun) run(GM.downloads.identifyCancel, 'Cancel failed: ');
    else run(GM.downloads.cancelReview, 'Cancel failed: ');
  }

  // ---- render -----------------------------------------------------------------------------
  function render(state){
    if(!panel) return;
    const rv = state.review;
    if(!rv){
      const run = state.identify && state.identify.running ? state.identify : null;
      refs.folder.textContent = run ? `Identify run: step ${run.step} of ${run.total}` : '';
      refs.title.textContent = run ? 'Identify with beets' : 'Review unmatched files';
      refs.body.replaceChildren(h('div', {class: 'nm-empty', text: run ? `Preparing step ${Math.max(run.step, 1)} of ${run.total}\u2026` : Date.now() - openedAt < STARTING_GRACE_MS ? 'Starting beets\u2026' : 'No review is running.'}));
      refs.status.textContent = ''; refs.options.replaceChildren(); refs.row.hidden = true;
      refs.takeover.hidden = true; refs.cancel.hidden = !run || !GM.downloads.isOwner(); refs.cancel.textContent = 'Cancel run';
      refs.prev.disabled = true; refs.next.disabled = true; refs.pos.textContent = '';
      lastBodyKey = lastFootKey = '';
      return;
    }
    const m = rv.model, st = m.state, prompt = st.prompt, owner = GM.downloads.isOwner();
    const last = st.blocks.length - 1, onLive = st.viewIndex === last;

    const step = rv.extra && rv.extra.op_id ? rv.extra : null;
    refs.title.textContent = step ? 'Identify with beets' : 'Review unmatched files';
    refs.folder.textContent = step ? `Step ${step.step} of ${step.total}: ${step.label}` : rv.folder;
    refs.folder.title = refs.folder.textContent;
    refs.cancel.textContent = step ? 'Cancel run' : 'Cancel session';
    refs.pos.textContent = `${st.viewIndex + 1}/${st.blocks.length}`;
    refs.prev.disabled = st.viewIndex <= 0;
    refs.next.disabled = st.viewIndex >= last;
    refs.takeover.hidden = owner;
    refs.cancel.hidden = !owner;
    refs.elapsed.textContent = fmtElapsed(Date.now() - rv.startedAt);

    // Cards: rebuilt only when something they show changed; the scroll position survives output arriving.
    const block = st.blocks[st.viewIndex];
    const usableCandidates = !!(owner && onLive && prompt && prompt.selection && !submitting);
    const bodyKey = [rv.id, st.viewIndex, block.lines.length, usableCandidates, prompt ? prompt.raw : '', (state.skipNotes || []).length].join('|');
    if(bodyKey !== lastBodyKey){
      const sameBlock = lastBodyKey.startsWith(rv.id + '|' + st.viewIndex + '|');
      const keepTop = refs.body.scrollTop;
      const entries = m.entriesFor(st.viewIndex);
      const nodes = [];
      entries.forEach((e, i) => {
        if(e.type === 'match') nodes.push(matchCard(e));
        else if(e.type === 'candidate') nodes.push(candidateCard(e, usableCandidates));
        else {
          nodes.push(h('div', {class: i === 0 ? 'nm-path' : 'nm-line', text: e.text}));
          const note = i === 0 && GM.nomatch.noteFor(state.skipNotes, e.text);
          if(note) nodes.push(noteCard(note));
        }
      });
      refs.body.replaceChildren(...(nodes.length ? nodes : [h('div', {class: 'nm-empty', text: 'Waiting for beets\u2026'})]));
      refs.body.scrollTop = sameBlock ? keepTop : 0;
      lastBodyKey = bodyKey;
    }

    // Footer: status, option buttons and the answer field.
    const footKey = [rv.id, owner, onLive, submitting, prompt ? prompt.raw : '', st.blocks.length].join('|');
    if(footKey === lastFootKey) return;
    lastFootKey = footKey;
    refs.options.replaceChildren();
    refs.row.hidden = true;
    if(!owner){
      refs.status.textContent = 'Another device is answering this session. You can watch, or take it over.';
    } else if(!prompt){
      refs.status.replaceChildren(h('span', {text: 'beets is working\u2026'}), ui.progress({value: null}));
    } else if(!onLive){
      refs.status.replaceChildren(h('span', {text: 'beets is waiting on the latest album.'}), ui.button({label: 'Jump to latest', tone: 'soft', size: 'sm', onClick: () => step(last)}));
    } else {
      refs.status.textContent = prompt.selection ? 'Pick a candidate above, type its number, or choose:'
        : prompt.freeText ? prompt.text : 'What should beets do?';
      for(const o of prompt.options){
        refs.options.append(ui.button({label: o.label, tone: TONE[o.key] || 'ghost', disabled: submitting, title: `Shortcut: ${o.key.toUpperCase()}`, onClick: () => send(o.key)}));
      }
      refs.row.hidden = false;
      refs.input.disabled = submitting;
      refs.input.placeholder = prompt.selection ? `Candidate number${prompt.defaultChoice ? ' (Enter = ' + prompt.defaultChoice + ')' : ''}`
        : prompt.freeText ? 'Type your answer' : 'Or type an answer';
      refs.sendBtn.disabled = submitting;
      if(!submitting && document.activeElement !== refs.input && !GM.isMobile()) refs.input.focus();
    }
  }

  // Single-key shortcuts mirror beets' own prompt: press A for Apply, S for Skip, and so on.
  function onKey(e){
    if(e.key === 'Escape' && !document.querySelector('.modal-overlay')){ close(); return; }
    if(e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1) return;
    if(/^(input|textarea|select)$/i.test((e.target.tagName || ''))) return;
    const rv = GM.downloads.get().review, p = rv && rv.model.state.prompt;
    if(!p || !GM.downloads.isOwner() || submitting || rv.model.state.viewIndex !== rv.model.state.blocks.length - 1) return;
    const key = e.key.toLowerCase();
    if(p.options.some(o => o.key === key)){ e.preventDefault(); send(key); }
    else if(p.selection && /\d/.test(key)){ refs.input.focus(); }     // the digit then lands in the field
  }

  // ---- open / close -----------------------------------------------------------------------
  function open(){
    if(!panel) build();
    if(panel.classList.contains('show')) return;
    openedAt = Date.now(); lastBodyKey = lastFootKey = '';
    panel.classList.add('show');
    ui.scrollLock.on(LOCK_KEY);
    document.addEventListener('keydown', onKey);
    unsub = GM.downloads.subscribe(render);
    timer = setInterval(() => render(GM.downloads.get()), 1000);   // elapsed clock, and the end of the "starting" grace
  }
  function close(){
    if(!panel || !panel.classList.contains('show')) return;
    panel.classList.remove('show');
    ui.scrollLock.off(LOCK_KEY);
    document.removeEventListener('keydown', onKey);
    if(unsub){ unsub(); unsub = null; }
    clearInterval(timer); timer = null;
  }

  GM.nomatchPanel = {open, close, isOpen: () => !!(panel && panel.classList.contains('show'))};
})();
