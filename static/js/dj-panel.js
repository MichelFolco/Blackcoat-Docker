// Auto DJ settings panel, opened from the queue: GM.djPanel(onChange). Every change saves and refills at once.
(function(){
  const GM = window.GM, h = GM.h;
  const WEIGHTS = [['genre', 'Genre'], ['artist', 'Artist'], ['label', 'Record label'], ['year', 'Year'], ['country', 'Country']];
  // The favorites button cycles through these, in this order.
  const FAVORITES = [['off', 'Favorites'], ['album', 'Albums'], ['artist', 'Artists'], ['track', 'Tracks']];

  const ABOUT = {navidrome: 'Navidrome\u2019s similar songs.', crawler: 'Matches by genre, artist, label, year and country.',
    audiomuse: 'Matches by how the music sounds. Unanalysed tracks fall back to Blackcoat DJ.'};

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
    function toggles(){
      const at = Math.max(0, FAVORITES.findIndex(([v]) => v === s.favorite));
      const next = FAVORITES[(at + 1) % FAVORITES.length];
      const button = (pressed, title, change, ...kids) => {
        const b = h('button', {type: 'button', class: 'fa-btn', 'aria-pressed': String(pressed), title}, ...kids);
        b.addEventListener('click', () => save(change));
        return b;
      };
      return h('div', {class: 'dj-row'}, h('span', {text: 'Prefer'}), h('div', {class: 'dj-seg'},
        button(at > 0, `Tap for: ${next[0] === 'off' ? 'off' : 'favorite ' + next[1].toLowerCase()}`, {favorite: next[0]},
          h('span', {class: 'dj-heart', 'aria-hidden': 'true', text: '\u2665\uFE0E'}), h('span', {text: FAVORITES[at][1]})),
        button(!!s.unplayed, 'Songs with no plays yet', {unplayed: !s.unplayed}, h('span', {text: 'Never Played'}))));
    }
    function hint(){
      const picks = [s.favorite !== 'off' ? `favorite ${s.favorite}s` : '', s.unplayed ? 'never-played songs' : ''].filter(Boolean);
      return picks.length ? `Puts ${picks.join(' and ')} first.` : 'Similarity only. Tap the heart to cycle albums, artists, tracks.';
    }
    function paint(){
      const blackcoat = s.active === 'crawler';
      body.replaceChildren(
        row('DJ', s.providers.map(p => [p.name, p.label]), s.active, v => ({provider: v})),
        h('p', {class: 'dj-hint', text: ABOUT[s.active] || ''}),
        slider('Songs per refill', s.batch, v => ({batch: v}), false, 5, 50),
        ...(blackcoat ? [
          toggles(),
          h('p', {class: 'dj-hint', text: hint()}),
          slider('Strength', s.strength, v => ({strength: v}), s.favorite === 'off' && !s.unplayed),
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
