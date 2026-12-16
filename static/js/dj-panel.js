// Auto DJ settings panel, opened from the queue: GM.djPanel(onChange). Every change saves and refills at once.
(function(){
  const GM = window.GM, h = GM.h;
  const WEIGHTS = [['genre', 'Genre'], ['artist', 'Artist'], ['label', 'Record label'], ['year', 'Year'], ['country', 'Country']];
  const MODES = [['balanced', 'Balanced'], ['favorites', 'Favorites'], ['discover', 'Discover']];
  const HINTS = {balanced: 'Similarity only.', favorites: 'Higher ratings and play counts first.', discover: 'Never-played tracks, newest first.'};

  const ABOUT = {navidrome: 'Navidrome\u2019s similar songs.', crawler: 'Matches by genre, artist, label, year and country.',
    audiomuse: 'Matches by how the music sounds. Unanalysed tracks fall back to Navidrome DJ.'};

  GM.djPanel = async function(onChange){
    let s;
    try{ s = await GM.api.get('/api/queue/dj'); }
    catch(e){ GM.ui.toast(e.message || 'Could not load Auto DJ settings.', {kind: 'error'}); return; }
    const body = h('div', {class: 'fa-body dj-body'});
    const shut = h('button', {type: 'button', class: 'fa-btn', text: 'Close'});
    const root = h('div', {class: 'fa-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Auto DJ settings'},
      h('div', {class: 'fa-panel dj-panel'}, h('div', {class: 'fa-head'}, h('strong', {text: 'Auto DJ settings'}), shut), body));
    const close = () => { window.removeEventListener('keydown', onKey, true); root.remove(); };
    function onKey(e){ if(e.key === 'Escape'){ e.preventDefault(); e.stopImmediatePropagation(); close(); } }
    let busy = false;

    async function save(change){
      if(busy) return;
      busy = true; body.classList.add('is-busy');
      try{
        s = await GM.api.post('/api/queue/dj', change);
        onChange(s);
      }catch(e){ GM.ui.toast(e.message || 'Could not save.', {kind: 'error'}); }
      busy = false; body.classList.remove('is-busy'); paint();
    }
    function row(label, options, value, change, disabled){
      return h('div', {class: 'dj-row'}, h('span', {text: label}), h('div', {class: 'dj-seg'}, ...options.map(([v, text]) => {
        const b = h('button', {type: 'button', class: 'fa-btn', 'aria-pressed': String(v === value), text});
        b.disabled = !!disabled;
        b.addEventListener('click', () => { if(v !== value) save(change(v)); });
        return b;
      })));
    }
    function slider(label, value, change, disabled, min = 0, max = 100){
      const input = h('input', {type: 'range', min: String(min), max: String(max), step: '5', 'aria-label': label});
      const out = h('output', {text: String(value)});
      input.value = value; input.disabled = !!disabled;
      input.addEventListener('input', () => { out.textContent = input.value; });
      input.addEventListener('change', () => save(change(Number(input.value))));     // saved on release
      return h('label', {class: 'dj-slider' + (disabled ? ' is-off' : '')}, h('span', {text: label}), input, out);
    }
    function paint(){
      const blackcoat = s.active === 'crawler';
      body.replaceChildren(
        row('DJ', s.providers.map(p => [p.name, p.label]), s.active, v => ({provider: v})),
        h('p', {class: 'dj-hint', text: ABOUT[s.active] || ''}),
        slider('Songs per refill', s.batch, v => ({batch: v}), false, 5, 50),
        ...(blackcoat ? [
          row('Preference', MODES, s.preference, v => ({preference: v})),
          h('p', {class: 'dj-hint', text: HINTS[s.preference]}),
          slider('Strength', s.strength, v => ({strength: v}), s.preference === 'balanced'),
          h('h4', {text: 'What counts as similar'}),
          ...WEIGHTS.map(([key, label]) => slider(label, s.weights[key], v => ({weights: {[key]: v}}))),
        ] : []),
      );
    }
    shut.addEventListener('click', close);
    root.addEventListener('click', e => { if(e.target === root) close(); });
    window.addEventListener('keydown', onKey, true);
    paint();
    document.body.append(root);
  };
})();
