import { createFilterField } from "./_shared.js";

// Rule editor modal — full edit of a saved rule's filter (search + artist/
// album/genre pills, matching the main filter bar's pill model) and its
// add/remove genre lists (pill-based, matching the genre-edit panel's
// pattern). The filter field is the shared createFilterField (see
// _shared.js — also used by the Albums view); the genre-list pill fields
// are specific to this editor since nothing else needs a plain-string
// genre pill input yet.
const { escapeHtml, api, ui } = window.GM;

let libraryGenreNames = null; // lazy-loaded, shared across both genre pill fields for one modal open

async function loadLibraryGenreNames(){
  if(libraryGenreNames) return libraryGenreNames;
  try{
    const genres = await api.get('/api/genres');
    libraryGenreNames = genres.map(g => g.name);
  }catch(_){
    libraryGenreNames = [];
  }
  return libraryGenreNames;
}


// ---- genre pill field: free-text genre pills with library-wide autocomplete ----
function createGenreField(initialValues, kind){
  const values = initialValues.slice();
  const wrap = document.createElement('div');
  wrap.className = 'rl-token-field';
  const pillsHost = document.createElement('div');
  pillsHost.className = 'rl-token-pills';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'rl-token-input';
  input.placeholder = kind === 'add' ? 'Add genre…' : 'Remove genre…';
  const popup = document.createElement('div');
  popup.className = 'rl-token-popup';
  wrap.append(pillsHost, input, popup);

  function renderPills(){
    pillsHost.innerHTML = '';
    values.forEach((v, i) => {
      const pill = document.createElement('span');
      pill.className = `genre-edit-pill genre-edit-pill--${kind}`;
      pill.innerHTML = `<span class="genre-edit-pill-label">${escapeHtml(v)}</span>` +
        `<button type="button" class="genre-edit-pill-x" data-i="${i}" aria-label="Remove">×</button>`;
      pillsHost.appendChild(pill);
    });
  }

  function commit(raw){
    const val = (raw || '').trim();
    if(!val) return;
    if(values.some(v => v.toLowerCase() === val.toLowerCase())) { input.value = ''; closePopup(); return; }
    values.push(val);
    renderPills();
    input.value = '';
    closePopup();
  }

  function closePopup(){ popup.classList.remove('show'); }

  async function openPopup(){
    const all = await loadLibraryGenreNames();
    const q = input.value.trim().toLowerCase();
    const already = new Set(values.map(v => v.toLowerCase()));
    let items = all.filter(g => !already.has(g.toLowerCase()));
    if(q) items = items.filter(g => g.toLowerCase().includes(q));
    items = items.slice(0, 40);
    let html = '';
    if(q && !already.has(q) && !all.some(g => g.toLowerCase() === q)){
      html += `<div class="rl-token-popup-create" data-create="1">+ Use "${escapeHtml(input.value.trim())}"</div>`;
    }
    html += items.map(g => `<div class="rl-token-popup-item" data-val="${escapeHtml(g)}">${escapeHtml(g)}</div>`).join('');
    popup.innerHTML = html || `<div class="rl-token-popup-empty">No matches.</div>`;
    popup.classList.add('show');
    nav.reset(); // re-rendered: drop the old highlight
  }

  // Arrow keys / Enter over the rows (create row + genre rows), same behaviour as the other filter popups.
  const nav = window.GM.ui.listNav({
    input, popup, rows: '.rl-token-popup-create, .rl-token-popup-item',
    activate: el => commit(el.dataset.create ? input.value : el.dataset.val),
  });

  input.addEventListener('input', openPopup);
  input.addEventListener('focus', openPopup);
  input.addEventListener('blur', () => setTimeout(closePopup, 150));
  input.addEventListener('keydown', e => {
    if(nav.key(e)) return;
    if(e.key === 'ArrowDown' && !popup.classList.contains('show')){ e.preventDefault(); openPopup(); }
    else if(e.key === 'Enter'){ e.preventDefault(); commit(input.value); }
    else if(e.key === 'Escape') closePopup();
    else if(e.key === 'Backspace' && !input.value && values.length){ values.pop(); renderPills(); }
  });
  popup.addEventListener('mousedown', e => e.preventDefault());
  popup.addEventListener('click', e => {
    if(e.target.closest('[data-create]')){ commit(input.value); return; }
    const item = e.target.closest('[data-val]');
    if(item) commit(item.dataset.val);
  });
  pillsHost.addEventListener('click', e => {
    const x = e.target.closest('.genre-edit-pill-x');
    if(x){ values.splice(Number(x.dataset.i), 1); renderPills(); }
  });

  renderPills();
  return { el: wrap, getValues: () => values.slice() };
}

// `create: true` edits a draft that does not exist yet: Save POSTs a new rule, Cancel leaves nothing behind.
export function openRuleEditor(rule, { onSaved, create = false } = {}){
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'ui-input rl-editor-name';
  nameInput.value = rule.name;

  const enabledLabel = document.createElement('label');
  enabledLabel.className = 'rl-editor-enabled';
  const enabledCheck = document.createElement('input');
  enabledCheck.type = 'checkbox';
  enabledCheck.checked = rule.enabled;
  enabledLabel.append(enabledCheck, document.createTextNode(' Include when rules run'));

  const filterField = createFilterField({
    initialPills: rule.filter.pills || [],
    initialSearch: rule.filter.search || '',
    placeholder: 'Search text, or add artist, album and genre filters…',
  });
  const addField = createGenreField(rule.add || [], 'add');
  const removeField = createGenreField(rule.remove || [], 'remove');

  function section(title, ...children){
    const s = document.createElement('div');
    s.className = 'field-group';
    const h = document.createElement('div');
    h.className = 'field-label';
    h.textContent = title;
    s.append(h, ...children);
    return s;
  }

  const body = document.createElement('div');
  body.className = 'rl-editor-body';
  body.append(
    section('Name', nameInput, enabledLabel),
    section('Match tracks', filterField.el),
    section('Add genres', addField.el),
    section('Remove genres', removeField.el),
  );

  const cancelBtn = ui.button({ label: 'Cancel' });
  const saveBtn = ui.button({ label: 'Save', tone: 'primary' });

  const { modal, close } = ui.modal({
    title: create ? 'New genre rule' : 'Edit genre rule',
    wide: true,
    buttons: [cancelBtn, saveBtn],
    body,
  });

  cancelBtn.addEventListener('click', close);
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    saveBtn.classList.add('is-busy');   // label stays; progress bar on the edge
    saveBtn.setAttribute('aria-busy', 'true');
    try{
      const payload = {
        name: nameInput.value.trim() || (create ? undefined : rule.name),
        enabled: enabledCheck.checked,
        filter: { search: filterField.getSearch(), pills: filterField.getPills() },
        add: addField.getValues(),
        remove: removeField.getValues(),
      };
      const saved = create ? await api.post('/api/rules', payload) : await api.put(`/api/rules/${rule.id}`, payload);
      close();
      if(onSaved) onSaved(saved);
    }catch(e){
      ui.toast("Couldn't save rule: " + e.message, { kind: 'error' });
      saveBtn.disabled = false;
      saveBtn.classList.remove('is-busy');
      saveBtn.removeAttribute('aria-busy');
    }
  });
}
