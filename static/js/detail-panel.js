// ---------------- Track details panel ----------------
const detailOverlay = document.getElementById('detailOverlay');
const detailPanel = document.getElementById('detailPanel');
const closeDetail = document.getElementById('closeDetail');
const detailTitleText = document.getElementById('detailTitleText');
const detailSubtitle = document.getElementById('detailSubtitle');
const detailBody = document.getElementById('detailBody');

let detailRequestToken = 0;

function renderDetailSection(title, obj){
  const entries = Object.entries(obj || {});
  if(!entries.length) return '';
  const rows = entries.map(([k,v])=>
    `<div class="detail-row"><div class="detail-key">${escapeHtml(k)}</div><div class="detail-val">${escapeHtml(v)}</div></div>`
  ).join('');
  return `<div class="detail-section"><div class="detail-section-title">${escapeHtml(title)}</div>${rows}</div>`;
}

function copyToClipboard(text, btn){
  const done = ()=>{
    if(!btn) return;
    const original = btn.textContent;
    btn.textContent = 'Copied';
    btn.classList.add('copied');
    setTimeout(()=>{ btn.textContent = original; btn.classList.remove('copied'); }, 1400);
  };
  if(navigator.clipboard && window.isSecureContext){
    navigator.clipboard.writeText(text).then(done).catch(()=> fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}
function fallbackCopy(text, done){
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  try{ document.execCommand('copy'); done(); } catch(err){ /* clipboard unavailable, silently ignore */ }
  document.body.removeChild(ta);
}

function renderEditableSection(trackId, fields){
  if(!fields || !fields.length) return '';
  const rows = fields.map(f=>
    `<div class="detail-row editable">
      <div class="detail-key">${escapeHtml(f.label)}</div>
      <div class="detail-val">
        <input type="text" data-tag-key="${escapeHtml(f.key)}" value="${escapeHtml(f.value || '')}">
        <div class="detail-field-error" data-error-for="${escapeHtml(f.key)}" style="display:none;"></div>
      </div>
    </div>`
  ).join('');
  return `
    <div class="detail-section">
      <div class="detail-section-title">Metadata</div>
      ${rows}
      <div class="detail-edit-actions">
        <button class="ui-btn ui-btn--soft" id="detailSaveTagsBtn">Save changes</button>
        <span class="detail-save-status" id="detailSaveStatus"></span>
      </div>
    </div>
  `;
}

async function saveTagEdits(trackId, originalFields){
  const saveBtn = document.getElementById('detailSaveTagsBtn');
  const statusEl = document.getElementById('detailSaveStatus');
  if(!saveBtn) return;

  // Only send fields that actually changed — an unchanged field being
  // "written" as its own current value is harmless, but sending only diffs
  // keeps the request minimal and the per-field error reporting focused on
  // what the user actually touched.
  const originalByKey = new Map(originalFields.map(f=>[f.key, f.value || '']));
  const updates = {};
  document.querySelectorAll('.detail-row.editable input[type=text]').forEach(input=>{
    const key = input.dataset.tagKey;
    const val = input.value;
    if(val !== originalByKey.get(key)) updates[key] = val;
    input.classList.remove('field-error');
    const errEl = document.querySelector(`.detail-field-error[data-error-for="${key}"]`);
    if(errEl) errEl.style.display = 'none';
  });

  if(Object.keys(updates).length === 0){
    statusEl.textContent = 'No changes to save';
    statusEl.className = 'detail-save-status';
    return;
  }

  saveBtn.disabled = true;
  statusEl.textContent = 'Saving…';
  statusEl.className = 'detail-save-status';

  try{
    const res = await apiPost(`/api/tracks/${trackId}/tags`, { updates });
    const fieldResults = (res.result && res.result.results) || {};
    const failedKeys = Object.entries(fieldResults).filter(([,v])=> v !== true);

    if(failedKeys.length === 0){
      statusEl.textContent = 'Saved';
      statusEl.className = 'detail-save-status ok';
      // Update the diff baseline so a second save in this same panel
      // session only sends fields actually changed since this save, not
      // ones already written above.
      originalFields.forEach(f=>{
        if(updates[f.key] !== undefined) f.value = updates[f.key];
      });
      const trackCacheEntry = trackCache.get(trackId);
      if(trackCacheEntry){
        if(updates.title !== undefined) trackCacheEntry.track = updates.title;
        if(updates.artist !== undefined) trackCacheEntry.artist = updates.artist;
        if(updates.album !== undefined) trackCacheEntry.album = updates.album;
      }
      debouncedRender();
    } else {
      statusEl.textContent = `${failedKeys.length} field${failedKeys.length===1?'':'s'} couldn't be saved`;
      statusEl.className = 'detail-save-status err';
      failedKeys.forEach(([key, errMsg])=>{
        const input = document.querySelector(`.detail-row.editable input[data-tag-key="${key}"]`);
        const errEl = document.querySelector(`.detail-field-error[data-error-for="${key}"]`);
        if(input) input.classList.add('field-error');
        if(errEl){ errEl.textContent = String(errMsg); errEl.style.display = 'block'; }
      });
    }
  } catch(err){
    statusEl.textContent = err.message || 'Save failed';
    statusEl.className = 'detail-save-status err';
  } finally {
    saveBtn.disabled = false;
  }
}

async function openDetailPanel(trackId){
  const token = ++detailRequestToken;
  const cached = trackCache.get(trackId);
  detailTitleText.textContent = cached ? cached.track : 'Track details';
  detailSubtitle.innerHTML = cached ? [GM.entityLink.trackArtist(cached), GM.entityLink.trackAlbum(cached)].filter(Boolean).join(' — ') : '';
  detailBody.innerHTML = `<div class="detail-loading">Loading details…</div>`;
  detailOverlay.classList.add('show');
  GM.ui.scrollLock.on('detail');

  try{
    const d = await apiGet(`/api/tracks/${trackId}/details`);
    if(token !== detailRequestToken) return; // a newer panel request superseded this one

    const parts = [];
    if(d.path){
      parts.push(`
        <div class="detail-section">
          <div class="detail-section-title">Path</div>
          <div class="detail-path-row">
            <div class="detail-val mono" style="flex:1;">${escapeHtml(d.path)}</div>
            <button class="ui-btn ui-btn--sm ui-btn--muted detail-copy-btn" id="detailCopyPathBtn">Copy</button>
          </div>
        </div>
      `);
    }
    parts.push(renderDetailSection('File', d.file));
    parts.push(renderDetailSection('Spec', d.spec));
    parts.push(renderEditableSection(trackId, d.editable));
    parts.push(renderDetailSection('Genre & notes', d.metadata));

    if(d.advanced && Object.keys(d.advanced).length){
      const advRows = Object.entries(d.advanced).map(([k,v])=>
        `<div class="detail-row"><div class="detail-key">${escapeHtml(k)}</div><div class="detail-val mono">${escapeHtml(v)}</div></div>`
      ).join('');
      parts.push(`
        <div class="detail-section">
          <button class="detail-advanced-toggle" id="detailAdvancedToggle"><span class="chevron">›</span> Advanced / MusicBrainz</button>
          <div class="detail-advanced-body" id="detailAdvancedBody">${advRows}</div>
        </div>
      `);
    }

    detailBody.innerHTML = parts.filter(Boolean).join('');

    const copyBtn = document.getElementById('detailCopyPathBtn');
    if(copyBtn) copyBtn.addEventListener('click', ()=> copyToClipboard(d.path, copyBtn));

    const saveBtn = document.getElementById('detailSaveTagsBtn');
    if(saveBtn) saveBtn.addEventListener('click', ()=> saveTagEdits(trackId, d.editable || []));

    const advToggle = document.getElementById('detailAdvancedToggle');
    const advBody = document.getElementById('detailAdvancedBody');
    if(advToggle) advToggle.addEventListener('click', ()=>{
      advToggle.classList.toggle('open');
      advBody.classList.toggle('show');
    });
  } catch(err){
    if(token !== detailRequestToken) return;
    detailBody.innerHTML = `<div class="detail-error">Couldn't load track details. ${escapeHtml(err.message || '')}</div>`;
  }
}

function closeDetailPanel(){
  detailOverlay.classList.remove('show');
  GM.ui.scrollLock.off('detail');
}

closeDetail.addEventListener('click', closeDetailPanel);
detailOverlay.addEventListener('click', e=>{ if(e.target === detailOverlay) closeDetailPanel(); });
document.addEventListener('keydown', e=>{ if(e.key === 'Escape' && detailOverlay.classList.contains('show')) closeDetailPanel(); });
// The overlay itself has touch-action:none (see CSS) so it can't be dragged to
// scroll the page behind it; this stops any touchmove that still reaches it
// (e.g. on the sliver outside the panel) from bubbling to a scrollable ancestor.
detailOverlay.addEventListener('touchmove', e=>{ if(e.target === detailOverlay) e.preventDefault(); }, {passive:false});