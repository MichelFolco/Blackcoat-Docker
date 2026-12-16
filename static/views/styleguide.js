// Developer reference: every shared component, rendered live from the real CSS.
// Open  #styleguide  — a new section should look like this page before it looks like anything else.
const { ui, h, escapeHtml: esc } = window.GM;

const COLOR_TOKENS = ['--bg', '--panel', '--panel-2', '--line', '--text', '--text-dim', '--amber', '--amber-dim', '--teal', '--teal-dim', '--green', '--red', '--red-soft', '--pink'];
const TONES = [['', 'default'], ['primary', 'primary'], ['soft', 'soft'], ['tint', 'tint'], ['danger', 'danger'], ['danger-solid', 'danger-solid'], ['positive', 'positive'], ['muted', 'muted'], ['ghost', 'ghost']];
const FONT_SIZES = ['--fs-2xs', '--fs-xs', '--fs-sm', '--fs-md', '--fs-base', '--fs-lg', '--fs-xl', '--fs-2xl'];
const SPACES = ['--space-1', '--space-2', '--space-3', '--space-4', '--space-5', '--space-6', '--space-8'];

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const section = (title, note, ...content) =>
  h('section', { class: 'sg-section' }, h('h2', { text: title }), note ? h('p', { class: 'sg-note', html: note }) : null, ...content);
const row = (cap, ...items) => h('div', { class: 'sg-row' }, cap ? h('div', { class: 'sg-cap', html: cap }) : null, ...items);

let sgDrawer = null;

export async function mount(root) {
  await ui.loadCss(window.GM.assetUrl('/assets/css/views/styleguide.css'));
  await window.GM.criteria.load().catch(() => null);   // field labels and the not-previewed flags come from the catalogue
  const page = ui.page(root, { title: 'Style guide', subtitle: 'Shared components, live. Build new sections from these.' });
  const sg = h('div', { class: 'sg' });
  page.body.append(sg);

  // ---- Tokens ----
  sg.append(section('Colour tokens', 'Defined in <code>css/tokens.css</code>. Never hard-code a hex value in a component.',
    h('div', { class: 'sg-grid' }, ...COLOR_TOKENS.map(t => h('div', { class: 'sg-swatch' },
      h('div', { class: 'sg-swatch-chip', style: `background:var(${t})` }),
      h('div', { class: 'sg-swatch-meta' }, t, h('span', { text: css(t) })))))));

  sg.append(section('Type scale', 'Display face for titles, mono for data and labels, UI face for body copy.',
    ...FONT_SIZES.map(t => h('div', { class: 'sg-type' }, h('code', { text: `${t} ${css(t)}` }), h('span', { style: `font-size:var(${t})`, text: 'Blackcoat — 0123456789' }))),
    h('div', { class: 'sg-type' }, h('code', { text: '--font-display' }), h('span', { style: 'font-family:var(--font-display);font-size:var(--fs-2xl);text-transform:uppercase;letter-spacing:.03em;font-weight:700', text: 'Blackcoat' })),
    h('div', { class: 'sg-type' }, h('code', { text: '--font-mono' }), h('span', { style: 'font-family:var(--font-mono)', text: 'jazz fusion · 44.1 kHz · 912 kbps' }))));

  sg.append(section('Spacing', '4px grid. Use <code>--space-*</code> for gaps and padding.',
    ...SPACES.map(t => h('div', { class: 'sg-space' }, h('span', { style: 'width:14ch', text: `${t.slice(2)} ${css(t)}` }), h('i', { style: `width:var(${t})` })))));

  // ---- Buttons ----
  sg.append(section('Buttons', 'Text buttons: <code>.ui-btn</code> + tone (<code>--primary</code>, <code>--soft</code>, <code>--danger</code>…) + size (<code>--sm</code>). Height is <code>--control-h</code>, so a button always lines up with an input.',
    row('default size', ...TONES.map(([t, l]) => ui.button({ label: l, tone: t || undefined }))),
    row('--sm', ...TONES.map(([t, l]) => ui.button({ label: l, tone: t || undefined, size: 'sm' }))),
    row('disabled · caps · mono · hover-danger',
      ui.button({ label: 'Disabled', tone: 'primary', disabled: true }), ui.button({ label: 'Apply filter', tone: 'soft', caps: true }),
      ui.button({ label: '‹ Prev', size: 'sm', mono: true, tone: 'muted' }), ui.button({ label: 'Discard', size: 'sm', tone: 'muted', hoverDanger: true }))));

  sg.append(section('Icon buttons', 'Square, <code>--icon-btn</code> wide (= control height). <code>.is-active</code> shows a toggled-on state; <code>--tone-green</code> makes it green.',
    row('default size', ...TONES.map(([t, l]) => ui.iconButton({ icon: ui.icon('settings'), title: l, tone: t || undefined }))),
    row('--sm', ...TONES.map(([t, l]) => ui.iconButton({ icon: '×', title: l, tone: t || undefined, size: 'sm' }))),
    row('toggle · hover-danger',
      h('button', { class: 'ui-icon-btn ui-icon-btn--tone-green is-active', title: 'On', html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/></svg>' }),
      h('button', { class: 'ui-icon-btn ui-icon-btn--tone-green', title: 'Off', html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/></svg>' }),
      ui.iconButton({ icon: '⧉', title: 'Duplicate', size: 'sm' }), ui.iconButton({ icon: '×', title: 'Delete', size: 'sm', hoverDanger: true }))));

  // ---- Fields ----
  sg.append(section('Icons', 'One set of SVGs: <code>GM.ui.icon(name, size)</code>, or <code>GM.ui.glyph(name)</code> to follow the surrounding font size. Never use a text character (↻ ☰ ⚙ ⋯ ★ ♪ ⚠) as an icon.',
    h('div', { class: 'sg-icons' }, ...Object.keys(ui.icons).filter(n => typeof ui.icons[n] === 'string').map(name =>
      h('div', { class: 'sg-icon' }, h('span', { class: 'sg-icon-glyph', html: ui.icon(name, 20) }), h('code', { text: name }))))));

  sg.append(section('Fields & filter controls', 'Inputs and selects use <code>--control-h</code>. <code>.search-box</code>, <code>.filter-pill</code> (artist · album · genre), <code>.suggest-popup</code> and the sort control are the filter-bar parts.',
    row('', h('input', { class: 'ui-input', placeholder: 'Plain text input' }), h('input', { class: 'ui-input invalid', value: 'invalid' }), h('input', { class: 'ui-input valid', value: 'valid' }),
      h('select', { class: 'ui-select' }, h('option', { text: 'Select' }))),
    h('div', { class: 'sg-box' }, h('div', { class: 'page-toolbar', html:
      `<div class="search-box"><input type="text" placeholder="Search…"></div>
       <span class="filter-pill filter-pill--artist"><span class="filter-pill-type">Artist</span><span class="filter-pill-value">Beck</span><button class="filter-pill-x" aria-label="Remove">×</button></span>
       <span class="filter-pill filter-pill--album"><span class="filter-pill-type">Album</span><span class="filter-pill-value">Odelay</span><button class="filter-pill-x" aria-label="Remove">×</button></span>
       <span class="filter-pill filter-pill--genre"><span class="filter-pill-type">Genre</span><span class="filter-pill-value">Rock</span><button class="filter-pill-x" aria-label="Remove">×</button></span>
       <div class="sort-control"><select class="filter"><option>Added</option></select><button class="ui-icon-btn ui-icon-btn--attach-right" title="Direction">▼</button></div>` }),
    h('div', { class: 'sg-box', html:
      `<div class="suggest-popup show" style="position:static; width:320px;">
         <div class="suggest-section"><div class="suggest-title suggest-title--artist">Artists<span class="suggest-total">2</span></div>
           <div class="suggest-item is-active"><span class="suggest-name"><mark>Be</mark>ck</span><span class="suggest-count">6</span></div>
           <div class="suggest-item"><span class="suggest-name"><mark>Be</mark>ckett</span><span class="suggest-count">3</span></div></div>
         <div class="suggest-section"><div class="suggest-title suggest-title--album">Albums<span class="suggest-total">1</span></div>
           <div class="suggest-item"><span class="suggest-name">Odelay</span><span class="suggest-sub">Beck</span><span class="suggest-count">3</span></div></div>
       </div>` }))));

  // ---- Smart playlists: condition pills, editor, dialog, banner ----
  const SMART = ui.icons.smart || '';
  const pillSample = (kind, type, value, { x = true, add = false, off = false, editing = false, opaque = false } = {}) =>
    `<span class="filter-pill filter-pill--${kind}${off ? ' is-preview-off' : ''}${editing ? ' is-editing' : ''}${opaque ? ' filter-pill--opaque' : ''}">
       <button type="button" class="filter-pill-body">${off ? `<span class="filter-pill-mark" aria-hidden="true">${SMART}</span>` : ''}<span class="filter-pill-type">${type}</span><span class="filter-pill-value">${value}</span></button>${add ? '<button type="button" class="filter-pill-add" aria-label="Add another value" style="opacity:1">+</button>' : ''}${x ? '<button type="button" class="filter-pill-x" aria-label="Remove">×</button>' : ''}
     </span>`;
  const condDemo = (label, field, extra = {}) => ui.button({ label, size: 'sm', onClick: e => window.GM.conditionEditor.open({ field, anchor: e.currentTarget, applyLabel: 'Add filter', ...extra,
    onApply: c => ui.toast(`Would add ${JSON.stringify(c)}`, { kind: 'ok' }), onCancel: () => {} }) });
  sg.append(section('Smart playlists: condition pills',
    'A Library pill is a criteria condition (<code>{field, op, values, negate}</code>). Colour follows the field kind: artist amber, album green, genre teal, anything else neutral. The pill text is a button that opens the condition editor; <code>×</code> removes. Excluded conditions say <em>not</em>. A rule only Navidrome can evaluate is dashed (<code>.is-preview-off</code>) with a bolt: the Library list ignores it and the counter says how many rules apply on save.',
    h('div', { class: 'sg-box' }, h('div', { class: 'pill-ribbon', style: 'position:static', html:
      pillSample('artist', 'Artist', 'The Cure', { add: true }) + pillSample('album', 'Album', 'Disintegration') + pillSample('genre', 'Genre', 'Rock, Metal +1', { add: true }) +
      pillSample('genre', 'not Genre', 'Pop, Jazz', { add: true }) + pillSample('field', 'Year', '1980–1990') + pillSample('field', 'Rating', '≥ 4') +
      pillSample('field', 'Title', 'contains “love”', { add: true }) }) ),
    row('editing · dashed (not previewed) · custom rule kept as written',
      h('div', { class: 'criteria-pills', html: pillSample('field', 'Year', '1980–1990', { editing: true }) + pillSample('field', 'Bitrate', '≥ 320', { off: true }) +
        pillSample('field', 'mood', 'calm', { off: true }) + pillSample('field', 'Custom rule', 'any', { x: true, off: true, opaque: true }) })),
    row('read-only (saved playlists, save dialog)', window.GM.criteria.pills({ search: 'live', conditions: [
      { field: 'genre', op: 'is', values: ['Rock', 'Pop'], negate: false }, { field: 'year', op: 'between', values: [1980, 1990], negate: false },
      { field: 'bitrate', op: 'gt', values: [319], negate: false }], preserved: [] }, { preview: true })),
    row('result counter', h('span', { class: 'result-count', text: '1,204 tracks · 2 rules apply on save' }))));

  sg.append(section('Smart playlists: condition editor',
    'One editor for every field: <code>GM.conditionEditor.open()</code>. A popover under the pill on desktop, a full-screen modal on phones. Operators are a listbox (arrow keys), Include / Exclude and Yes / No reuse the segmented control (<code>.view-menu-seg</code>), text fields hold any number of values as chips, playlists are ticked from a list. Enter applies, Esc cancels, errors show inline.',
    row('live (nothing is saved)', condDemo('Year', 'year'), condDemo('Genre', 'genre'), condDemo('Rating (stars)', 'rating'), condDemo('Loved', 'loved'), condDemo('Date added', 'dateadded'),
      condDemo('Average rating', 'averagerating'), condDemo('In playlist', 'playlist'),
      condDemo('Genre, 3 values', 'genre', { condition: { op: 'is', values: ['Rock', 'Pop', 'Metal'], negate: false } }),
      ui.button({ label: 'Custom tag…', size: 'sm', onClick: async () => { const n = await window.GM.conditionEditor.promptCustomTag(); if (n) ui.toast(`Custom tag: ${n}`, { kind: 'ok' }); } })),
    h('div', { class: 'sg-box', html:
      `<div class="cond-chips"><span class="cond-chip"><span class="cond-chip-text">Rock</span><button type="button" class="cond-chip-x" aria-label="Remove Rock">×</button></span><span class="cond-chip"><span class="cond-chip-text">Metal</span><button type="button" class="cond-chip-x" aria-label="Remove Metal">×</button></span></div>
       <div class="cond-plist" style="margin-top:12px;max-width:320px"><label class="cond-plist-row"><input type="checkbox" checked><span class="cond-plist-name">Road trip</span></label><label class="cond-plist-row is-gone"><input type="checkbox" checked><span class="cond-plist-name">Unknown playlist</span></label><label class="cond-plist-row"><input type="checkbox"><span class="cond-plist-name">Focus</span><span class="cond-plist-owner">sam</span></label></div>` })));

  sg.append(section('Smart playlists: save dialog and edit banner',
    'The dialog (<code>GM.smartPlaylist.openSave()</code>) shows the rules as read-only pills, the live match count and, when rules are dashed, how many apply only on save. Limit, keep-list-for and “Then by” sorting sit under Options. The banner shows while a saved playlist’s rules are loaded in the Library (<code>GM.libEdit</code>); Save writes the rules only.',
    row('dry run (Save does not create anything)', ui.button({ label: 'Save as playlist…', onClick: () => window.GM.smartPlaylist.openSave({
      criteria: { search: '', conditions: [{ field: 'genre', op: 'is', values: ['Rock'], negate: false }, { field: 'bitrate', op: 'gt', values: [319], negate: false }], preserved: [],
        sort: [{ field: 'dateadded', dir: 'desc' }, { field: 'title', dir: 'asc' }], tiebreak: true, limit: { mode: 'none', value: 0 }, refresh_delay: null, extras: {} },
      matchCount: 1204, suggestedName: 'Rock favourites',
      submit: async p => { ui.toast(`Dry run: would create “${p.name}” with ${p.criteria.conditions.length} rules`, { kind: 'ok' }); return { playlist: { id: 'demo', name: p.name }, track_count: 0 }; },
    }) })),
    h('div', { class: 'sg-box', html:
      `<div class="libedit-banner"><div class="libedit-banner-inner"><span class="msg">Editing playlist <strong class="libedit-name">Rock 80s</strong><span class="libedit-dirty"> · changed</span></span>
         <button type="button" class="ui-btn ui-btn--sm ui-btn--ghost ui-btn--hover-danger">Discard</button><button type="button" class="ui-btn ui-btn--sm">Save as new</button><button type="button" class="ui-btn ui-btn--sm ui-btn--primary">Save</button></div></div>` })));

  // ---- Chips / states ----
  sg.append(section('Chips, empty state, progress', '',
    row('chips', h('div', { class: 'genre-chips', html: ui.chip('jazz') + ui.chip('lofi', 'chip-clickable') + ui.chip('chill', 'pending-add') + ui.chip('live', 'pending-remove') + ui.chip('no genre', 'empty') })),
    row('progress: <code>GM.ui.progress({value, tone})</code>, value 0..1 or null for unknown', h('div', { class: 'progress-demo' }, ui.progress({ value: 0.45 }), ui.progress({ value: 1, tone: 'ok' }), ui.progress({ value: 0.3, tone: 'error' }), ui.progress({ value: null }))),
    h('div', { class: 'sg-box', html: ui.emptyState(ui.glyph('note'), 'Empty state — used for “no results”, errors and unbuilt sections.') })));

  // ---- Player controls ----
  sg.append(section('Player controls', 'The persistent player bar uses a different visual language from the toolbar. Buttons inside the bar share one recessed-well treatment; the play button is a peer of its neighbours but larger, with a permanent amber glyph, amber outline, and soft amber glow. The favorite heart and rating stars are flat glyphs — no container — so they read as data, not chrome.',
    row('play / pause (static sample)',
      h('button', { class: 'ui-icon-btn p-playpause is-static', title: 'Play', html: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>' })),
    row('transport icons',
      h('button', { class: 'ui-icon-btn ui-icon-btn--sm', title: 'Previous', html: '◀' }),
      h('button', { class: 'ui-icon-btn ui-icon-btn--sm', title: 'Next', html: '▶' }),
      h('button', { class: 'ui-icon-btn ui-icon-btn--sm', title: 'Shuffle', html: '↝' }),
      h('button', { class: 'ui-icon-btn ui-icon-btn--sm', title: 'Repeat', html: ui.icon('repeat') })),
    row('favorite heart — rest · hover · active',
      h('button', { class: 'p-favorite-sg', title: 'Not favorited', html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20.5S3.5 14.5 3.5 8.9a4.4 4.4 0 0 1 8.5-1.6A4.4 4.4 0 0 1 20.5 8.9c0 5.6-8.5 11.6-8.5 11.6z"/></svg>' }),
      h('button', { class: 'p-favorite-sg is-hover', title: 'Hover (pink, solid)', html: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 20.5S3.5 14.5 3.5 8.9a4.4 4.4 0 0 1 8.5-1.6A4.4 4.4 0 0 1 20.5 8.9c0 5.6-8.5 11.6-8.5 11.6z"/></svg>' }),
      h('button', { class: 'p-favorite-sg is-active', title: 'Favorited', html: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 20.5S3.5 14.5 3.5 8.9a4.4 4.4 0 0 1 8.5-1.6A4.4 4.4 0 0 1 20.5 8.9c0 5.6-8.5 11.6-8.5 11.6z"/></svg>' })),
    row('rating stars — empty · 3 of 5 · hover preview of 4',
      h('div', { class: 'p-rating-sg', html: starRow(0) }),
      h('div', { class: 'p-rating-sg', html: starRow(3) }),
      h('div', { class: 'p-rating-sg', 'data-hover-count': '4', html: starRow(0) }))));

  // ---- Feedback ----
  const drawer = ui.drawer({ title: 'Drawer', subtitle: 'Slides in from the right; --left and --wide exist', body: '<div style="padding:16px 22px" class="ui-muted">Drawer content scrolls inside <code>.ui-drawer-body</code>.</div>' });
  sg.append(section('Feedback: toast, modal, confirm, drawer', 'Use these instead of <code>alert()</code>, <code>confirm()</code> and hand-built overlays.',
    row('', ui.button({ label: 'Toast', onClick: () => ui.toast('Saved 3 tracks.', { kind: 'ok' }) }),
      ui.button({ label: 'Error toast', onClick: () => ui.toast('Couldn’t reach Navidrome.', { kind: 'error' }) }),
      ui.button({ label: 'Modal', onClick: () => { const c = ui.button({ label: 'Close' }); const m = ui.modal({ title: 'Modal', body: '<p>Standard dialog: head, scrolling body, action footer.</p>', buttons: [c] }); c.addEventListener('click', m.close); } }),
      ui.button({ label: 'Confirm', tone: 'primary', onClick: async () => ui.toast((await ui.confirm({ title: 'Continue?', message: 'This is a normal confirmation.', confirmLabel: 'Continue' })) ? 'Confirmed' : 'Cancelled') }),
      ui.button({ label: 'Danger confirm', tone: 'danger', onClick: async () => ui.toast((await ui.confirm({ title: 'Delete it?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true })) ? 'Deleted' : 'Cancelled') }),
      ui.button({ label: 'Drawer', onClick: drawer.open }),
      ui.button({ label: 'Folder picker', onClick: async () => { const f = await ui.folderPicker({ title: 'Choose a folder' }); ui.toast(f ? `Chose ${f}` : 'Cancelled'); } }))));

  // ---- Tables & lists ----
  const listHost = h('div', { class: 'sg-box' });
  sg.append(section('Track list', '<code>GM.ui.trackList()</code> — the row every section uses for tracks. Play buttons drive the shared player and stay in sync with it.', listHost));
  try {
    const data = await window.GM.api.get('/api/tracks?page_size=5&sort=added&dir=desc');
    ui.trackList(listHost, data.tracks);
  } catch (e) {
    listHost.innerHTML = ui.emptyState(ui.glyph('warning'), esc(e.message));
  }

  sg.append(section('Table', 'Any plain <code>&lt;table&gt;</code> gets the shared header and row-separator look. Add a table-specific class for interactive rows.',
    h('div', { class: 'sg-box', html: '<table><thead><tr><th>Rule</th><th>Matched</th></tr></thead><tbody><tr><td>Lo-fi cleanup</td><td>13</td></tr><tr><td>Split jazz fusion</td><td>6</td></tr></tbody></table>' })));

  sgDrawer = drawer;
}

// Builds a five-star meter for the style-guide sample. `lit` stars are amber
// (.is-rated), the rest are track-coloured. A `data-hover-count` on the
// wrapping .p-rating-sg previews the hover meter using the same CSS the real
// player uses — see the .p-rating rules in shell.css.
function starRow(lit){
  let html = '';
  for (let i = 1; i <= 5; i++){
    const cls = i <= lit ? ' class="is-rated"' : '';
    html += `<button${cls} data-rating="${i}">${ui.glyph('star').replace('<svg ', '<svg class="star-glyph" ')}</button>`;
  }
  return html;
}

export function unmount() {
  // The drawer lives on <body> (not inside the view root); close and remove it with the view.
  if (sgDrawer) { sgDrawer.close(); sgDrawer.overlay.remove(); sgDrawer = null; }
}
