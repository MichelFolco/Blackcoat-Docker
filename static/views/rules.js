// Rule list section. Styles: /assets/css/views/rules.css (linked in index.html).
// Shared helpers (API client, escaping, buttons, modal, toast) come from window.GM — see js/shared/.
import { openRuleEditor } from "./rule-editor.js";

const { escapeHtml, api, ui } = window.GM;

let state = {
  rules: [],
  dragId: null,
  renamingId: null,
  justCreatedId: null,
  backupDefault: true,
};

let root = null;

export async function mount(mountRoot) {
  root = mountRoot;
  render();
  await Promise.all([loadRules(), loadBackupDefault()]);
  render();
}

export function unmount() {
  root = null;
}

async function loadRules() {
  try {
    state.rules = await api.get("/api/rules");
  } catch (e) {
    console.error("Failed to load rules:", e);
    state.rules = [];
  }
}

async function loadBackupDefault() {
  try {
    const settings = await api.get("/api/settings");
    if (typeof settings.rule_list_backup_default === "boolean") {
      state.backupDefault = settings.rule_list_backup_default;
    }
  } catch (_) {
    // Non-fatal — keep the built-in default.
  }
}

/**
 * Called from index.html's own script when the person clicks "Save filter
 * as Rule" in the main filter toolbar. Creates a rule from whatever
 * filter/add/remove values are currently live in the UI — no separate
 * creation form. With `name` the rule is created under that name; without it,
 * the new row drops straight into rename mode so the default "New Rule N"
 * name can be replaced inline.
 */
export async function createFromFilter(filter, add, remove, name) {
  if (!root) return null;
  let created;
  try {
    created = await api.post("/api/rules", { name: name || undefined, filter, add: add || [], remove: remove || [] });
  } catch (e) {
    ui.toast("Couldn't save rule: " + e.message, { kind: "error" });
    return null;
  }
  await loadRules();
  // A caller-supplied name is final; only fall back to inline rename for the default name.
  state.renamingId = name ? null : created.id;
  state.justCreatedId = created.id;
  render();
  return created;
}

// Opens the editor on an empty draft; nothing is stored until Save (Cancel leaves no stray rule).
function newRule() {
  const draft = { id: null, name: "", enabled: true, filter: { search: "", pills: [] }, add: [], remove: [] };
  openRuleEditor(draft, {
    create: true,
    onSaved: async (created) => {
      await loadRules();
      state.justCreatedId = created.id;
      render();
    },
  });
}

async function deleteRule(id) {
  const ok = await ui.confirm({
    title: "Delete rule",
    message: "Delete this rule? This can't be undone.",
    confirmLabel: "Delete",
    danger: true,
  });
  if (!ok) return;
  try {
    await api.del(`/api/rules/${id}`);
    await loadRules();
    render();
  } catch (e) {
    ui.toast("Couldn't delete rule: " + e.message, { kind: "error" });
  }
}

async function duplicateRule(id) {
  try {
    await api.post(`/api/rules/${id}/duplicate`);
    await loadRules();
    render();
  } catch (e) {
    ui.toast("Couldn't duplicate rule: " + e.message, { kind: "error" });
  }
}

async function toggleEnabled(id, enabled) {
  try {
    await api.put(`/api/rules/${id}`, { enabled });
    await loadRules();
    render();
  } catch (e) {
    ui.toast("Couldn't update rule: " + e.message, { kind: "error" });
  }
}

async function renameRule(id, name) {
  const trimmed = name.trim();
  if (!trimmed) {
    // Empty name: leave the existing (default template) name as-is rather
    // than saving a blank rule name.
    state.renamingId = null;
    render();
    return;
  }
  try {
    await api.put(`/api/rules/${id}`, { name: trimmed });
    await loadRules();
  } catch (e) {
    ui.toast("Couldn't rename rule: " + e.message, { kind: "error" });
  }
  state.renamingId = null;
  render();
}

async function persistOrder() {
  const orderedIds = state.rules.map((r) => r.id);
  try {
    await api.post("/api/rules/reorder", { ordered_ids: orderedIds });
  } catch (e) {
    console.error("Reorder failed:", e);
    await loadRules();
    render();
  }
}

function onDragStart(id) {
  state.dragId = id;
}

function onDragOver(overId, e) {
  e.preventDefault();
  if (!state.dragId || state.dragId === overId) return;
  const fromIdx = state.rules.findIndex((r) => r.id === state.dragId);
  const toIdx = state.rules.findIndex((r) => r.id === overId);
  if (fromIdx < 0 || toIdx < 0) return;
  const [moved] = state.rules.splice(fromIdx, 1);
  state.rules.splice(toIdx, 0, moved);
  render();
}

function onDragEnd() {
  state.dragId = null;
  persistOrder();
}

// The filter as the same coloured pills the filter bar uses (artist amber, album green, genre teal),
// so a rule reads exactly like the filter that produced it. Rules saved from the pill bar carry `pills`;
// older ones use the single-value fields.
function filterPills(filter) {
  const out = [];
  (filter.pills || []).forEach((p) => out.push({ type: p.type, value: p.value }));
  if (filter.genre) out.push({ type: "genre", value: filter.genre });
  if (filter.artist) out.push({ type: "artist", value: filter.artist });
  if (filter.album) out.push({ type: "album", value: filter.album });
  return out;
}

const KIND_LABEL = { artist: "Artist", album: "Album", genre: "Genre" };

function ruleSummaryHTML(rule) {
  const bits = [];
  if (rule.filter.search) bits.push(`<span class="rl-search" title="Search text">“${escapeHtml(rule.filter.search)}”</span>`);
  filterPills(rule.filter).forEach((p) => bits.push(
    `<span class="filter-pill filter-pill--${p.type} rl-pill" title="${KIND_LABEL[p.type]}: ${escapeHtml(p.value)}"><span class="filter-pill-type">${KIND_LABEL[p.type]}</span><span class="filter-pill-value">${escapeHtml(p.value)}</span></span>`));
  if (!bits.length) bits.push(`<span class="rl-search rl-search--all">All tracks</span>`);
  // Same staged-edit chips the track table shows for pending genre changes.
  const changes = [
    ...rule.add.map((g) => `<span class="chip pending-add" title="Adds this genre">${escapeHtml(g)}</span>`),
    ...rule.remove.map((g) => `<span class="chip pending-remove" title="Removes this genre">${escapeHtml(g)}</span>`),
  ];
  return `<div class="rl-row-filter">${bits.join("")}</div>` +
    (changes.length ? `<div class="rl-row-changes">${changes.join("")}</div>` : `<div class="rl-row-changes"><span class="chip empty">no genre changes</span></div>`);
}

function iconBtn(icon, title, onClick, extra = {}) {
  return ui.iconButton({ icon, title, size: "sm", tone: extra.tone, hoverDanger: extra.hoverDanger, onClick });
}

function renderRuleRow(rule, index) {
  const row = document.createElement("div");
  row.className = "rl-row"
    + (state.justCreatedId === rule.id ? " just-created" : "")
    + (state.dragId === rule.id ? " dragging" : "")
    + (rule.enabled ? "" : " is-disabled");
  row.draggable = state.renamingId !== rule.id;
  row.addEventListener("dragstart", () => onDragStart(rule.id));
  row.addEventListener("dragover", (e) => onDragOver(rule.id, e));
  row.addEventListener("dragend", onDragEnd);

  // Grip + position: rules run top to bottom, so the order is shown rather than explained.
  const lead = document.createElement("div");
  lead.className = "rl-row-lead";
  lead.title = "Drag to reorder";
  lead.innerHTML = `<span class="rl-grip">${ui.icons.grip}</span><span class="rl-order">${index + 1}</span>`;
  row.appendChild(lead);

  const check = document.createElement("input");
  check.type = "checkbox";
  check.className = "rl-enabled";
  check.checked = rule.enabled;
  check.title = rule.enabled ? "Enabled: included when rules run" : "Disabled: skipped when rules run";
  check.setAttribute("aria-label", `Enable rule ${rule.name}`);
  check.addEventListener("click", (e) => e.stopPropagation());
  check.addEventListener("change", () => toggleEnabled(rule.id, check.checked));
  row.appendChild(check);

  const main = document.createElement("div");
  main.className = "rl-row-main";

  if (state.renamingId === rule.id) {
    const input = document.createElement("input");
    input.type = "text";
    input.className = "ui-input rl-row-name-input";
    input.value = rule.name;
    input.setAttribute("aria-label", "Rule name");
    main.appendChild(input);
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") input.blur();
      if (e.key === "Escape") {
        state.renamingId = null;
        render();
      }
    });
    input.addEventListener("blur", () => renameRule(rule.id, input.value));
  } else {
    const nameEl = document.createElement("div");
    nameEl.className = "rl-row-name";
    nameEl.title = "Click to rename";
    nameEl.textContent = rule.name;
    nameEl.addEventListener("click", () => {
      state.renamingId = rule.id;
      render();
    });
    main.appendChild(nameEl);
  }

  const summary = document.createElement("div");
  summary.className = "rl-row-summary";
  summary.innerHTML = ruleSummaryHTML(rule);
  main.appendChild(summary);
  row.appendChild(main);

  const actions = document.createElement("div");
  actions.className = "rl-row-actions";
  actions.append(
    iconBtn(ui.icons.edit, "Edit rule", (e) => {
      e.stopPropagation();
      openRuleEditor(rule, { onSaved: async () => { await loadRules(); render(); } });
    }),
    iconBtn(ui.icons.copy, "Duplicate rule", (e) => { e.stopPropagation(); duplicateRule(rule.id); }),
    iconBtn(ui.icons.trash, "Delete rule", (e) => { e.stopPropagation(); deleteRule(rule.id); }, { hoverDanger: true }),
  );
  row.appendChild(actions);

  return row;
}

// One caption for the whole panel: the drawer subtitle. It states what is here (counts), not how to use it.
function updateSubtitle() {
  const el = document.getElementById("ruleListSubtitle");
  if (!el) return;
  const total = state.rules.length;
  if (!total) { el.textContent = "Saved filters that add or remove genres"; return; }
  const on = state.rules.filter((r) => r.enabled).length;
  el.textContent = `${total} rule${total === 1 ? "" : "s"} · ${on} enabled · run top to bottom`;
}

function render() {
  if (!root) return;
  root.innerHTML = "";
  updateSubtitle();

  const wrap = document.createElement("div");
  wrap.className = "rl-wrap";

  const newBtn = ui.button({ label: "New rule", tone: "soft", onClick: newRule });
  newBtn.insertAdjacentHTML("afterbegin", ui.icons.plus);
  newBtn.title = "Create a rule from scratch";

  if (state.rules.length === 0) {
    const bar = document.createElement("div");
    bar.className = "rl-toolbar";
    bar.appendChild(newBtn);
    wrap.appendChild(bar);
    wrap.insertAdjacentHTML("beforeend", ui.emptyState(ui.glyph("queue"),
      `<div class="rl-empty-title">No genre rules yet</div>
       <div class="rl-empty-text">Choose <b>New rule</b>, or filter the track list, stage genre changes in the Tag Editor, then choose <b>Save as Genre Rule</b>.</div>`));
    root.appendChild(wrap);
    return;
  }

  const runBtn = ui.button({ label: "Run enabled rules", tone: "primary", onClick: openPreview });
  runBtn.insertAdjacentHTML("afterbegin", ui.icons.play);
  runBtn.disabled = !state.rules.some((r) => r.enabled);
  runBtn.title = runBtn.disabled ? "Enable at least one rule to run" : "Preview the changes before anything is written";
  const toolbar = document.createElement("div");
  toolbar.className = "rl-toolbar";
  toolbar.append(newBtn, runBtn);
  wrap.appendChild(toolbar);

  const listPanel = document.createElement("div");
  listPanel.className = "rl-list-panel";
  state.rules.forEach((rule, i) => listPanel.appendChild(renderRuleRow(rule, i)));
  wrap.appendChild(listPanel);

  root.appendChild(wrap);
}

// ---------------------------------------------------------------------
// Run / preview / commit
// ---------------------------------------------------------------------

async function openPreview() {
  let preview;
  try {
    preview = await api.post("/api/rules/preview", {});
  } catch (e) {
    ui.toast("Preview failed: " + e.message, { kind: "error" });
    return;
  }
  showPreviewModal(preview);
}

// Only the genres that actually change: removed ones as struck-through red pills, added ones as dashed amber "+"
// pills. Genres present both before and after are left out (compared case-insensitively, like the rules engine).
function genreDiffChips(before, after) {
  const key = (g) => String(g).trim().toLowerCase();
  const was = new Set(before.map(key));
  const now = new Set(after.map(key));
  const removed = before.filter((g) => !now.has(key(g)));
  const added = after.filter((g) => !was.has(key(g)));
  const chips = [
    ...removed.map((g) => ui.chip(g, "pending-remove")),
    ...added.map((g) => ui.chip(g, "pending-add")),
  ];
  // Same genres in a different order: nothing to show as a pill, but the row should not look empty.
  return chips.length ? chips.join("") : ui.chip("order only", "empty");
}

function showPreviewModal(preview) {
  const ruleRows = preview.rule_results
    .map((r) => `<tr><td>${escapeHtml(r.name)}</td><td class="num">${r.matched}</td></tr>`)
    .join("");

  const changeRows = preview.changes
    .slice(0, 500)
    .map(
      (c) => `
      <tr>
        <td>${escapeHtml(c.artist)}</td>
        <td>${escapeHtml(c.album)}</td>
        <td>${escapeHtml(c.track)}</td>
        <td><div class="rl-genre-diff">${genreDiffChips(c.before, c.after)}</div></td>
      </tr>`
    )
    .join("");

  const closeBtn = ui.button({ label: "Close" });
  const plural = preview.changed_count === 1 ? "" : "s";
  const applyBtn = ui.button({
    label: `Apply ${preview.changed_count} change${plural}`,
    tone: "primary",
    disabled: preview.changed_count === 0,
  });

  const { modal, close } = ui.modal({
    title: "Review changes",
    wide: true,
    buttons: [closeBtn, applyBtn],
    body: `
      <div class="rl-preview-summary">
        <span>Matched <b>${preview.touched_count}</b></span>
        <span>Will change <b>${preview.changed_count}</b></span>
        <span>Already correct <b>${preview.noop_count}</b></span>
      </div>
      <div class="rl-preview-rules">
        <table><thead><tr><th>Rule</th><th class="num">Tracks</th></tr></thead><tbody>${ruleRows || '<tr><td colspan="2">None of the enabled rules matched a track.</td></tr>'}</tbody></table>
      </div>
      <div class="rl-preview-changes">
        <table>
          <thead><tr><th>Artist</th><th>Album</th><th>Title</th><th>Genres</th></tr></thead>
          <tbody>${changeRows || '<tr><td colspan="4">Every matched track already has the right genres.</td></tr>'}</tbody>
        </table>
      </div>
      ${preview.changes.length > 500 ? `<div class="rl-toast">Showing first 500 of ${preview.changes.length} changed tracks.</div>` : ""}
      <label class="rl-backup-toggle">
        <input type="checkbox" id="rlBackupToggle" ${state.backupDefault ? "checked" : ""}>
        Back up files before writing changes
      </label>
      <div class="rl-toast" id="rlApplyStatus"></div>
    `,
  });
  closeBtn.addEventListener("click", close);

  applyBtn.addEventListener("click", async () => {
    const statusEl = modal.querySelector("#rlApplyStatus");
    const backup = modal.querySelector("#rlBackupToggle").checked;
    applyBtn.disabled = true;
    applyBtn.classList.add("is-busy"); // label stays; a thin progress bar runs along the button's edge
    applyBtn.setAttribute("aria-busy", "true");
    try {
      const result = await api.post("/api/rules/commit", { changes: preview.changes, backup });
      const succeeded = result.results.filter((r) => r.success).length;
      const failed = result.results.filter((r) => !r.success);
      statusEl.textContent =
        `Wrote ${succeeded} of ${result.results.length} tracks.` +
        (failed.length ? `\n${failed.length} failed:\n` + failed.map((f) => `${f.id}: ${f.error}`).join("\n") : "") +
        (result.navidrome_scan && result.navidrome_scan.triggered === false
          ? `\nNavidrome scan not triggered: ${result.navidrome_scan.error}`
          : "");
      applyBtn.textContent = "Done";
    } catch (e) {
      statusEl.textContent = "Writing to the files failed: " + e.message;
      applyBtn.disabled = false;
      applyBtn.textContent = `Apply ${preview.changed_count} change${plural}`;
    } finally {
      applyBtn.classList.remove("is-busy");
      applyBtn.removeAttribute("aria-busy");
    }
  });
}
