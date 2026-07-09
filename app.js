/* ============================================================
   APT Audit Checklist — application logic
   Vanilla JS, no build step, no backend. State lives in
   localStorage so the tool works fully offline once loaded.
   ============================================================ */

const STORAGE_KEY = 'apt_checklist_state_v1';
const STATUS_OPTIONS = ['Open', 'In Progress', 'Done', 'NA'];
const MAIN_KEYS = ['appointment', 'planning', 'execution', 'procedures', 'epeqcr', 'balanceconf', 'closing'];
const LIB_KEYS = ['lib_area', 'lib_risk', 'lib_residual', 'lib_obt'];
const REF_KEYS = ['paf'];
const DASHBOARD_KEYS = [...MAIN_KEYS, ...REF_KEYS]; // library excluded: it's a reference/selection tool, not a stage to "complete"
const ASSERT_KEYS = ['C', 'E', 'A', 'V', 'P'];
const ASSERT_LABELS = { C: 'Completeness', E: 'Existence', A: 'Accuracy/Cut-off', V: 'Valuation', P: 'Presentation & disclosure' };
const SORT_OPTIONS = [
  { value: 'default', label: 'Original order' },
  { value: 'text-asc', label: 'Item A–Z' },
  { value: 'text-desc', label: 'Item Z–A' },
  { value: 'status', label: 'Status' },
  { value: 'no', label: 'No.' }
];

let DATA = null;
let STATE = loadState();
let currentPage = { type: 'checklist', key: null };
let searchTerm = '';
let statusFilter = 'All';

/* ---------------- state persistence ---------------- */
function defaultState() {
  return {
    engagement: { clientName: '', fsPeriod: '', natureOfAssignment: '', teamLead: '', engagementPartner: '' },
    items: {},
    collapsed: {},
    seenTutorial: false,
    hidden: {},          // { [checklistKey]: { [itemId]: true } }
    customItems: {},     // { [sectionKey]: [item, ...] }
    customSections: {},  // { [checklistKey]: [{key, label}, ...] }
    customColumns: {},   // { [checklistKey]: [{key, label}, ...] }
    sortBy: {}           // { [checklistKey]: 'default' | 'text-asc' | ... }
  };
}
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const base = defaultState();
    return Object.assign(base, parsed, {
      engagement: Object.assign(base.engagement, parsed.engagement || {}),
      items: parsed.items || {},
      collapsed: parsed.collapsed || {},
      hidden: parsed.hidden || {},
      customItems: parsed.customItems || {},
      customSections: parsed.customSections || {},
      customColumns: parsed.customColumns || {},
      sortBy: parsed.sortBy || {}
    });
  } catch (e) { return defaultState(); }
}
function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(STATE));
  lastSavedAt = new Date();
  updateSaveStatus();
}
let lastSavedAt = null;
function formatTime(d) {
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function updateSaveStatus() {
  const el = document.getElementById('saveStatus');
  if (!el) return;
  el.textContent = lastSavedAt ? ('Saved ' + formatTime(lastSavedAt)) : 'Not saved yet';
}

/* ---------------- helpers ---------------- */
function normalizeDefaultStatus(raw) {
  if (raw === 'Closed') return 'Done';
  if (STATUS_OPTIONS.includes(raw)) return raw;
  return 'Open';
}
function getItemState(item) {
  return STATE.items[item.id] || {
    status: normalizeDefaultStatus(item.defaultStatus),
    remarks: item.defaultRemarks || ''
  };
}
function setItemState(item, patch) {
  const cur = getItemState(item);
  STATE.items[item.id] = Object.assign({}, cur, patch);
  saveState();
}
function isResolved(st) { return st.status === 'Done' || st.status === 'NA'; }

/* -- editable-field helpers: user overrides live in STATE.items[id], fall back to source -- */
function getEffectiveText(item) {
  const st = STATE.items[item.id];
  return (st && st.text !== undefined) ? st.text : item.text;
}
function getEffectiveReference(item) {
  const st = STATE.items[item.id];
  return (st && st.reference !== undefined) ? st.reference : (item.reference || '');
}
function getEffectiveAssertions(item) {
  const st = STATE.items[item.id];
  if (st && st.assertions) return st.assertions;
  return item.assertions || null;
}
function toggleAssertion(item, key) {
  const cur = STATE.items[item.id] || {};
  const base = item.assertions || { C: false, E: false, A: false, V: false, P: false };
  const assertions = Object.assign({}, base, cur.assertions || {});
  assertions[key] = !assertions[key];
  STATE.items[item.id] = Object.assign({}, cur, { assertions });
  saveState();
}
function getCustomValue(item, colKey) {
  const st = STATE.items[item.id];
  return (st && st.custom && st.custom[colKey] !== undefined) ? st.custom[colKey] : '';
}
function setCustomValue(item, colKey, value) {
  const cur = STATE.items[item.id] || {};
  const custom = Object.assign({}, cur.custom || {});
  custom[colKey] = value;
  STATE.items[item.id] = Object.assign({}, cur, { custom });
  saveState();
}

/* -- explicit edit-mode: fields only become editable after clicking the pencil button -- */
function fieldContainerFor(btn) {
  const field = btn.getAttribute('data-field');
  if (field === 'section-label') return btn.closest('.section-header');
  if (field === 'reference') return btn.closest('.reference-pop');
  return btn.closest('.item-textline');
}
function selectAllText(el) {
  const range = document.createRange(); range.selectNodeContents(el);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
}
function enterEditMode(btn) {
  const field = btn.getAttribute('data-field');
  const container = fieldContainerFor(btn);
  const target = container.querySelector(`[data-field="${field}"]`);
  target.setAttribute('contenteditable', 'true');
  target.classList.add('editing');
  if (field === 'reference' && target.querySelector('.ref-placeholder')) target.textContent = '';
  target.focus();
  selectAllText(target);
  btn.setAttribute('data-action', 'save-edit');
  btn.textContent = field === 'reference' ? '✓ Save' : '✓';
  btn.title = 'Save';
}
function commitEdit(target) {
  if (!target || target.getAttribute('contenteditable') !== 'true') return; // already saved (avoids double-fire on blur+click)
  const field = target.getAttribute('data-field');
  const container = field === 'section-label' ? target.closest('.section-header') : (field === 'reference' ? target.closest('.reference-pop') : target.closest('.item-textline'));
  const btn = container.querySelector('[data-action="save-edit"]');
  const value = (field === 'reference' ? target.innerText : target.textContent).trim();
  target.setAttribute('contenteditable', 'false');
  target.classList.remove('editing');

  if (field === 'text') {
    const item = findItemById(target.getAttribute('data-item'));
    const finalText = value || 'Untitled item';
    if (item) setItemState(item, { text: finalText });
    target.textContent = finalText;
  } else if (field === 'reference') {
    const item = findItemById(target.getAttribute('data-item'));
    if (item) setItemState(item, { reference: value });
    target.innerHTML = value ? escapeHtml(value) : '<span class="ref-placeholder">No reference yet.</span>';
  } else if (field === 'section-label') {
    const key = target.getAttribute('data-section');
    const c = DATA.checklists.find(c => c.key === currentPage.key);
    const list = (c && STATE.customSections[c.key]) || [];
    const sec = list.find(s => s.key === key);
    const finalLabel = value || (sec ? sec.label : value);
    if (sec) { sec.label = finalLabel; saveState(); }
    target.textContent = finalLabel;
  }
  if (btn) {
    btn.setAttribute('data-action', 'start-edit');
    btn.textContent = field === 'reference' ? '✎ Edit' : '✎';
    btn.title = field === 'section-label' ? 'Edit section name' : (field === 'reference' ? 'Edit reference / notes' : 'Edit this line');
  }
}

/* -- sections/items that merge in custom rows + hide removed rows -- */
function sectionKeyFor(checklistKey, si) { return checklistKey + '::' + si; }
function checklistSections(c) {
  const hiddenMap = STATE.hidden[c.key] || {};
  const secs = c.sections.map((s, si) => {
    const key = sectionKeyFor(c.key, si);
    const extra = STATE.customItems[key] || [];
    const items = s.items.concat(extra).filter(it => !hiddenMap[it.id]);
    return { key, label: s.label, items, custom: false };
  });
  const customSecs = (STATE.customSections[c.key] || []).map(cs => {
    const items = (STATE.customItems[cs.key] || []).filter(it => !hiddenMap[it.id]);
    return { key: cs.key, label: cs.label, items, custom: true };
  });
  return secs.concat(customSecs);
}
function allItems(checklist) {
  const out = [];
  checklistSections(checklist).forEach(s => s.items.forEach(it => out.push(it)));
  return out;
}
function findItemById(id) {
  for (const c of DATA.checklists) {
    for (const s of checklistSections(c)) {
      for (const it of s.items) if (it.id === id) return it;
    }
  }
  return null;
}
function hiddenCountFor(checklistKey) {
  return Object.keys(STATE.hidden[checklistKey] || {}).length;
}
function sortItems(items, mode) {
  if (!mode || mode === 'default') return items;
  const arr = items.slice();
  if (mode === 'text-asc') arr.sort((a, b) => getEffectiveText(a).localeCompare(getEffectiveText(b)));
  else if (mode === 'text-desc') arr.sort((a, b) => getEffectiveText(b).localeCompare(getEffectiveText(a)));
  else if (mode === 'status') {
    const order = { 'Open': 0, 'In Progress': 1, 'Done': 2, 'NA': 3 };
    arr.sort((a, b) => order[getItemState(a).status] - order[getItemState(b).status]);
  } else if (mode === 'no') {
    arr.sort((a, b) => (parseFloat(a.no) || 9999) - (parseFloat(b.no) || 9999));
  }
  return arr;
}
function computeProgress(checklist) {
  const items = allItems(checklist);
  if (!items.length) return { done: 0, total: 0, pct: 0 };
  const done = items.filter(it => isResolved(getItemState(it))).length;
  return { done, total: items.length, pct: Math.round((done / items.length) * 100) };
}
function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function highlight(text, term) {
  const safe = escapeHtml(text);
  if (!term) return safe;
  const idx = safe.toLowerCase().indexOf(term.toLowerCase());
  if (idx === -1) return safe;
  return safe.slice(0, idx) + '<mark>' + safe.slice(idx, idx + term.length) + '</mark>' + safe.slice(idx + term.length);
}
function autoGrow(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.max(el.scrollHeight, 30) + 'px';
}
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._h);
  toast._h = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------------- ring svg ---------------- */
function ringSvg(pct, size = 26) {
  const r = (size - 4) / 2, c = 2 * Math.PI * r;
  const off = c * (1 - pct / 100);
  return `<svg class="tab-ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <circle class="track" cx="${size/2}" cy="${size/2}" r="${r}" fill="none" stroke-width="2.5"/>
    <circle class="bar" cx="${size/2}" cy="${size/2}" r="${r}" fill="none" stroke-width="2.5"
      stroke-dasharray="${c}" stroke-dashoffset="${off}" transform="rotate(-90 ${size/2} ${size/2})"/>
  </svg>`;
}

/* ---------------- sidebar ---------------- */
function renderSidebar() {
  const navDashboard = document.getElementById('navDashboard');
  const navChecklists = document.getElementById('navChecklists');
  const navLibrary = document.getElementById('navLibrary');
  const navReference = document.getElementById('navReference');
  const navHelp = document.getElementById('navHelp');

  const mainKeys = MAIN_KEYS, libKeys = LIB_KEYS, refKeys = REF_KEYS;

  navDashboard.innerHTML = `<li class="nav-tab util" data-page="dashboard"><span class="tab-label">📊 Dashboard</span></li>
    <li class="nav-tab util" data-page="libdash"><span class="tab-label">📚 Library Dashboard</span></li>
    <li class="nav-tab util" data-page="flagged"><span class="tab-label">🚩 Flagged Items</span></li>
    <li class="nav-tab util" data-page="search"><span class="tab-label">🔎 Search everywhere</span></li>`;
  navChecklists.innerHTML = DATA.checklists.filter(c => mainKeys.includes(c.key)).map(navTabHtml).join('');
  navLibrary.innerHTML = DATA.checklists.filter(c => libKeys.includes(c.key)).map(navTabHtml).join('');
  navReference.innerHTML = DATA.checklists.filter(c => refKeys.includes(c.key)).map(navTabHtml).join('')
    + `<li class="nav-tab util" data-page="guidances"><span class="tab-label">Internal Guidances</span></li>`;
  navHelp.innerHTML = `<li class="nav-tab util" data-page="guide"><span class="tab-label">📘 User Guide</span></li>`;

  document.getElementById('firmName').textContent = DATA.meta.firm || '';

  document.querySelectorAll('.nav-tab[data-page]').forEach(el => {
    el.addEventListener('click', () => {
      const key = el.getAttribute('data-page');
      const type = mainKeys.includes(key) || libKeys.includes(key) || refKeys.includes(key) ? 'checklist' : key;
      navigateTo(type, key);
    });
  });
  markActiveTab();
}
function navTabHtml(c) {
  const p = computeProgress(c);
  return `<li class="nav-tab" data-page="${c.key}" id="navtab-${c.key}">
      ${ringSvg(p.pct)}
      <span class="tab-label">${escapeHtml(c.title)}</span>
    </li>`;
}
function updateTabProgress(key) {
  const c = DATA.checklists.find(c => c.key === key);
  if (!c) return;
  const el = document.getElementById('navtab-' + key);
  if (!el) return;
  const p = computeProgress(c);
  el.querySelector('.tab-ring').outerHTML = ringSvg(p.pct);
}
function markActiveTab() {
  document.querySelectorAll('.nav-tab').forEach(el => el.classList.remove('active'));
  const key = currentPage.type === 'checklist' ? currentPage.key : currentPage.type;
  const el = document.querySelector(`.nav-tab[data-page="${key}"]`);
  if (el) el.classList.add('active');
}

/* ---------------- navigation ---------------- */
function navigateTo(type, key) {
  currentPage = { type, key };
  searchTerm = ''; statusFilter = 'All';
  window.location.hash = type === 'checklist' ? `/${key}` : `/${type}`;
  render();
}
function parseHash() {
  const h = (window.location.hash || '').replace(/^#\/?/, '');
  if (!h) return { type: 'dashboard', key: 'dashboard' };
  const staticPages = ['guide', 'guidances', 'dashboard', 'search', 'libdash', 'flagged'];
  if (staticPages.includes(h)) return { type: h, key: h };
  return { type: 'checklist', key: h };
}

/* ---------------- topbar + engagement card ---------------- */
function renderTopbar() {
  const topbar = document.getElementById('topbar');
  const engCard = document.getElementById('engagementCard');

  const staticTypes = ['guide', 'guidances', 'dashboard', 'search', 'libdash', 'flagged'];
  if (staticTypes.includes(currentPage.type)) {
    const titles = { guide: 'User Guide & Tutorial', guidances: 'Internal Guidances (Reference)', dashboard: 'Dashboard', search: 'Search everywhere', libdash: 'Library Dashboard', flagged: 'Flagged Items' };
    const descs = {
      guide: 'How to use this checklist, how the data was sourced, and how to deploy or customize it.',
      guidances: 'Historical list of internal technical guidance notes referenced across the checklist. Read-only reference.',
      dashboard: 'Live overview across every checklist — completion, status mix, and the sections that most need attention.',
      search: 'Find any line across every checklist and the procedure library at once, then jump straight to it.',
      libdash: 'How the Procedure Library is being used on this engagement — selection progress by area, and assertion coverage of what\'s been selected so far.',
      flagged: 'Every line, anywhere in the tool, that currently has a remark or is marked In Progress — a live follow-up list.'
    };
    topbar.innerHTML = `<div class="topbar-row1">
        <div><h1 class="page-title">${titles[currentPage.type]}</h1><p class="page-desc">${descs[currentPage.type]}</p></div>
      </div>`;
    engCard.style.display = 'none';
    return;
  }

  const c = DATA.checklists.find(c => c.key === currentPage.key);
  const p = computeProgress(c);
  topbar.innerHTML = `
    <div class="topbar-row1">
      <div>
        <h1 class="page-title">${escapeHtml(c.title)}</h1>
        <p class="page-desc">${escapeHtml(c.description)}</p>
      </div>
      <div class="overall-progress">
        <div class="progress-track"><div class="progress-fill" style="width:${p.pct}%"></div></div>
        <span class="num">${p.done}/${p.total} · ${p.pct}%</span>
      </div>
    </div>
    <div class="toolbar">
      <div class="search-box">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="#666" stroke-width="2"/><path d="M21 21l-4.3-4.3" stroke="#666" stroke-width="2" stroke-linecap="round"/></svg>
        <input type="text" id="searchInput" placeholder="Search this checklist…" value="${escapeHtml(searchTerm)}">
      </div>
      <select class="filter-select" id="statusFilterSelect">
        ${['All', ...STATUS_OPTIONS].map(s => `<option value="${s}" ${s===statusFilter?'selected':''}>${s === 'All' ? 'All statuses' : s}</option>`).join('')}
      </select>
      <select class="filter-select" id="sortSelect" title="Sort items">
        ${SORT_OPTIONS.map(o => `<option value="${o.value}" ${ (STATE.sortBy[c.key]||'default')===o.value ? 'selected':''}>Sort: ${o.label}</option>`).join('')}
      </select>
      <button class="btn" id="btnExpandAll">Expand all</button>
      <button class="btn" id="btnCollapseAll">Collapse all</button>
      <button class="btn" id="btnBulkDone" title="Set every currently visible line to Done">✓ Mark visible Done</button>
      <button class="btn" id="btnBulkNA" title="Set every currently visible line to N/A">— Mark visible N/A</button>
      <button class="btn" id="btnAddSection">+ Add section</button>
      <button class="btn" id="btnAddColumn">+ Add column</button>
      ${hiddenCountFor(c.key) ? `<button class="btn" id="btnRestoreHidden">↺ Restore ${hiddenCountFor(c.key)} hidden</button>` : ''}
      <button class="btn" id="btnExportCsv">⭳ Export CSV</button>
      <button class="btn" id="btnPrint">🖶 Print / Save PDF</button>
    </div>
  `;
  document.getElementById('searchInput').addEventListener('input', e => { searchTerm = e.target.value; applyFilters(); });
  document.getElementById('statusFilterSelect').addEventListener('change', e => { statusFilter = e.target.value; applyFilters(); });
  document.getElementById('sortSelect').addEventListener('change', e => {
    STATE.sortBy[c.key] = e.target.value; saveState(); renderChecklist(c);
  });
  document.getElementById('btnExpandAll').addEventListener('click', () => setAllCollapsed(c, false));
  document.getElementById('btnCollapseAll').addEventListener('click', () => setAllCollapsed(c, true));
  document.getElementById('btnBulkDone').addEventListener('click', () => bulkSetStatus(c, 'Done'));
  document.getElementById('btnBulkNA').addEventListener('click', () => bulkSetStatus(c, 'NA'));
  document.getElementById('btnAddSection').addEventListener('click', () => {
    const label = prompt('New section name:');
    if (!label || !label.trim()) return;
    const key = 'custom-' + Date.now();
    STATE.customSections[c.key] = (STATE.customSections[c.key] || []).concat([{ key, label: label.trim() }]);
    STATE.customItems[key] = [];
    saveState();
    renderChecklist(c);
    toast('Section added');
  });
  document.getElementById('btnAddColumn').addEventListener('click', () => {
    const label = prompt('New column name (applies to every row in this checklist):');
    if (!label || !label.trim()) return;
    const existing = STATE.customColumns[c.key] || [];
    let key = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'col';
    let n = 1; const baseKey = key;
    while (existing.some(col => col.key === key)) { n++; key = baseKey + '-' + n; }
    STATE.customColumns[c.key] = existing.concat([{ key, label: label.trim() }]);
    saveState();
    renderChecklist(c);
    toast('Column added');
  });
  const restoreBtn = document.getElementById('btnRestoreHidden');
  if (restoreBtn) restoreBtn.addEventListener('click', () => {
    STATE.hidden[c.key] = {};
    saveState();
    renderChecklist(c);
    toast('Hidden rows restored');
  });
  document.getElementById('btnExportCsv').addEventListener('click', () => exportCsv(c));
  document.getElementById('btnPrint').addEventListener('click', () => { setAllCollapsed(c, false); setTimeout(() => window.print(), 150); });

  engCard.style.display = 'grid';
  const eng = STATE.engagement;
  const fields = [
    ['clientName', 'Client Name'], ['fsPeriod', 'F/S Period'], ['natureOfAssignment', 'Nature of Assignment'],
    ['teamLead', 'Team Lead'], ['engagementPartner', 'Engagement Partner']
  ];
  engCard.innerHTML = fields.map(([k, label]) => `
    <div class="engagement-field">
      <label>${label}</label>
      <input type="text" data-eng="${k}" value="${escapeHtml(eng[k])}" placeholder="—">
    </div>`).join('');
  engCard.querySelectorAll('input[data-eng]').forEach(inp => {
    inp.addEventListener('input', e => { STATE.engagement[e.target.getAttribute('data-eng')] = e.target.value; saveState(); });
  });
}

/* ---------------- content: checklist ---------------- */
function renderChecklist(c) {
  const content = document.getElementById('content');
  const sections = checklistSections(c);
  if (!sections.some(s => s.items.length) && !sections.length) {
    content.innerHTML = `<div class="empty-state"><h3>Nothing here yet</h3><p>This checklist has no items.</p></div>`;
    return;
  }
  const sortMode = STATE.sortBy[c.key] || 'default';
  content.innerHTML = sections.map((s, idx) => sectionHtml(c, s, idx, sections.length, sortMode)).join('');
  applyFilters();
  content.querySelectorAll('.remarks-input').forEach(autoGrow);
  if (window.__focusNewItem) {
    const btn = content.querySelector(`[data-action="start-edit"][data-field="text"][data-item="${window.__focusNewItem}"]`);
    if (btn) enterEditMode(btn);
    window.__focusNewItem = null;
  }
}
function sectionHtml(c, s, idx, totalSections, sortMode) {
  const collapsed = STATE.collapsed[s.key] ?? (s.custom ? false : (idx > 0 && totalSections > 3));
  const done = s.items.filter(it => isResolved(getItemState(it))).length;
  const pct = s.items.length ? Math.round((done / s.items.length) * 100) : 0;
  const items = sortItems(s.items, sortMode);
  return `
  <div class="section-block ${collapsed ? 'collapsed' : ''}" data-section="${s.key}">
    <div class="section-header" data-toggle-section="${s.key}">
      <svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M6 9l6 6 6-6" stroke="#1B2A41" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <div class="section-title-wrap">
        <span class="section-title" data-field="section-label" data-section="${s.key}">${escapeHtml(s.label)}</span>
        ${s.custom ? `<button class="edit-btn" data-action="start-edit" data-field="section-label" data-section="${s.key}" title="Edit section name">✎</button>` : ''}
      </div>
      <span class="section-count">${done}/${s.items.length}</span>
      <div class="section-mini-progress"><div style="width:${pct}%"></div></div>
    </div>
    <div class="section-body">
      ${items.map(it => itemHtml(it, c)).join('')}
      <div class="add-item-row"><button class="btn ghost" data-action="add-item" data-section="${s.key}">+ Add item to this section</button></div>
    </div>
  </div>`;
}
function itemHtml(item, checklist) {
  const st = getItemState(item);
  const text = getEffectiveText(item);
  const reference = getEffectiveReference(item);
  const assertions = getEffectiveAssertions(item);
  const showAssertions = checklist.key.indexOf('lib_') === 0 && assertions;
  const metaChips = Object.entries(item.meta || {}).map(([k, v]) => `<span class="meta-chip">${escapeHtml(k)}: ${escapeHtml(v)}</span>`).join('');
  const customCols = STATE.customColumns[checklist.key] || [];
  const customColsHtml = customCols.map(col => `
      <div class="custom-col">
        <label>${escapeHtml(col.label)}</label>
        <textarea class="remarks-input" rows="1" data-action="custom-col" data-item="${item.id}" data-col="${escapeHtml(col.key)}">${escapeHtml(getCustomValue(item, col.key))}</textarea>
      </div>`).join('');
  const assertHtml = showAssertions ? `<div class="assert-row">${ASSERT_KEYS.map(k => `<button type="button" class="assert-btn ${assertions[k] ? 'on' : ''}" data-action="toggle-assert" data-item="${item.id}" data-key="${k}" title="${ASSERT_LABELS[k]}">${k}</button>`).join('')}</div>` : '';
  const searchable = [item.no, item.tag, text, reference, Object.values(item.meta || {}).join(' ')].join(' ').toLowerCase();
  return `
  <div class="item-row ${isResolved(st) ? 'is-done' : ''}" data-item="${item.id}" data-search="${escapeHtml(searchable)}" data-status="${st.status}">
    <input type="checkbox" class="item-check" ${isResolved(st) ? 'checked' : ''} data-action="toggle-check" data-item="${item.id}">
    <div class="item-main">
      <div class="item-textline">
        ${item.no ? `<span class="item-no">#${escapeHtml(item.no)}</span>` : ''}
        ${item.tag ? `<span class="item-tag">${escapeHtml(item.tag)}</span>` : ''}
        <span class="item-text" data-field="text" data-item="${item.id}">${escapeHtml(text)}</span>
        <button class="edit-btn" data-action="start-edit" data-field="text" data-item="${item.id}" title="Edit this line">✎</button>
        <button class="edit-btn" data-action="duplicate-item" data-item="${item.id}" title="Duplicate this line">⎘</button>
        <button class="help-btn" data-action="toggle-help" data-item="${item.id}" title="Reference / guidance">?</button>
        <button class="row-del" data-action="remove-item" data-item="${item.id}" title="Remove this line">×</button>
      </div>
      ${metaChips ? `<div class="item-meta">${metaChips}</div>` : ''}
      ${assertHtml}
      <div class="reference-pop" data-help="${item.id}">
        <div class="reference-view" data-field="reference" data-item="${item.id}">${reference ? escapeHtml(reference) : '<span class="ref-placeholder">No reference yet.</span>'}</div>
        <button class="edit-btn small" data-action="start-edit" data-field="reference" data-item="${item.id}" title="Edit reference / notes">✎ Edit</button>
      </div>
      ${customColsHtml}
    </div>
    <div class="item-controls">
      <select class="status-select" data-action="status" data-item="${item.id}" data-status="${st.status}">
        ${STATUS_OPTIONS.map(o => `<option value="${o}" ${o===st.status?'selected':''}>${o}</option>`).join('')}
      </select>
      <textarea class="remarks-input" rows="1" placeholder="Remarks — what you did, or what's blocking it…" data-action="remarks" data-item="${item.id}">${escapeHtml(st.remarks)}</textarea>
    </div>
  </div>`;
}

/* ---------------- filters ---------------- */
function applyFilters() {
  const rows = document.querySelectorAll('.item-row');
  const term = searchTerm.trim().toLowerCase();
  rows.forEach(row => {
    const matchesSearch = !term || row.getAttribute('data-search').includes(term);
    const matchesStatus = statusFilter === 'All' || row.getAttribute('data-status') === statusFilter;
    row.classList.toggle('is-hidden', !(matchesSearch && matchesStatus));
  });
  document.querySelectorAll('.section-block').forEach(block => {
    const rows = block.querySelectorAll('.item-row');
    const visible = rows.length === 0 || Array.from(rows).some(r => !r.classList.contains('is-hidden'));
    block.style.display = visible ? '' : 'none';
    if (term && visible) block.classList.remove('collapsed');
  });
}
function setAllCollapsed(c, collapsed) {
  checklistSections(c).forEach(s => { STATE.collapsed[s.key] = collapsed; });
  saveState();
  renderChecklist(c);
}
function bulkSetStatus(c, status) {
  const rows = Array.from(document.querySelectorAll('.item-row')).filter(r => !r.classList.contains('is-hidden'));
  if (!rows.length) { toast('Nothing visible to update'); return; }
  if (!confirm(`Set ${rows.length} currently visible line(s) to "${status}"? This includes any search/status filter you have applied.`)) return;
  rows.forEach(row => {
    const item = findItemById(row.getAttribute('data-item'));
    if (!item) return;
    setItemState(item, { status });
    row.classList.add('is-done');
    row.setAttribute('data-status', status);
    row.querySelector('.item-check').checked = true;
    const sel = row.querySelector('.status-select');
    sel.value = status; sel.setAttribute('data-status', status);
  });
  updateTopProgress();
  toast(`${rows.length} line(s) set to ${status}`);
}

/* ---------------- dashboard ---------------- */
const STATUS_COLORS = { 'Open': '#C7BEA8', 'In Progress': '#2A5CAA', 'Done': '#2F6F62', 'NA': '#9AA3AF' };

function renderDashboard() {
  const content = document.getElementById('content');
  const checklists = DATA.checklists.filter(c => DASHBOARD_KEYS.includes(c.key));
  const items = [];
  checklists.forEach(c => allItems(c).forEach(it => items.push(it)));

  const counts = { 'Open': 0, 'In Progress': 0, 'Done': 0, 'NA': 0 };
  items.forEach(it => { counts[getItemState(it).status]++; });
  const total = items.length;
  const doneCount = counts['Done'] + counts['NA'];
  const overallPct = total ? Math.round((doneCount / total) * 100) : 0;

  const statCards = [
    { label: 'Overall complete', num: overallPct + '%', cls: 'accent' },
    { label: 'Total checklist items', num: total, cls: '' },
    { label: 'Done / NA', num: doneCount, cls: 'accent' },
    { label: 'Still open', num: counts['Open'] + counts['In Progress'], cls: 'amber' }
  ];

  const barsHtml = checklists.map(c => {
    const p = computeProgress(c);
    return `<div class="bar-row" data-nav-checklist="${c.key}">
      <span class="bar-label">${escapeHtml(c.title)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${p.pct}%"></div></div>
      <span class="bar-pct">${p.pct}%</span>
    </div>`;
  }).join('');

  const donut = donutSvg(counts);
  const legend = Object.keys(counts).map(k => `
    <div class="lg-item"><span class="swatch" style="background:${STATUS_COLORS[k]}"></span>${k}<span class="lg-num">${counts[k]}</span></div>
  `).join('');

  const sectionStats = [];
  checklists.forEach(c => checklistSections(c).forEach(s => {
    if (!s.items.length) return;
    const done = s.items.filter(it => isResolved(getItemState(it))).length;
    const pct = Math.round((done / s.items.length) * 100);
    if (pct < 100) sectionStats.push({ checklist: c.key, checklistTitle: c.title, label: s.label, open: s.items.length - done, pct });
  }));
  sectionStats.sort((a, b) => a.pct - b.pct);
  const attnHtml = sectionStats.slice(0, 6).map(s => `
    <li data-nav-checklist="${s.checklist}"><span>${escapeHtml(s.checklistTitle)} › ${escapeHtml(s.label)}</span><span class="attn-count">${s.open} open</span></li>
  `).join('') || '<li>Everything is complete. Nice work.</li>';

  content.innerHTML = `
    <div class="dash-grid">
      ${statCards.map(s => `<div class="stat-card ${s.cls}"><div class="stat-num">${s.num}</div><div class="stat-label">${s.label}</div></div>`).join('')}
    </div>
    <div class="dash-panels">
      <div class="panel">
        <h3>Completion by checklist</h3>
        ${barsHtml}
      </div>
      <div class="panel">
        <h3>Status mix (all checklists)</h3>
        <div class="donut-wrap">
          ${donut}
          <div class="donut-legend">${legend}</div>
        </div>
      </div>
    </div>
    <div class="panel" style="margin-top:16px;">
      <h3>Needs attention — lowest completion sections</h3>
      <ul class="attn-list">${attnHtml}</ul>
    </div>
    ${libraryPanelHtml()}
  `;
  content.querySelectorAll('[data-nav-checklist]').forEach(el => {
    el.addEventListener('click', () => navigateTo('checklist', el.getAttribute('data-nav-checklist')));
  });
}

function libraryPanelHtml() {
  const libChecklists = DATA.checklists.filter(c => LIB_KEYS.includes(c.key));
  if (!libChecklists.length) return '';
  const rows = libChecklists.map(c => {
    const p = computeProgress(c);
    return `<div class="bar-row" data-nav-checklist="${c.key}">
      <span class="bar-label">${escapeHtml(c.title.replace('Procedure Library — ', ''))}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${p.pct}%"></div></div>
      <span class="bar-pct">${p.done}/${p.total}</span>
    </div>`;
  }).join('');
  return `<div class="panel" style="margin-top:16px;">
    <h3>Procedure Library — selected for this engagement</h3>
    <p style="font-size:12.5px; color:var(--muted); margin:-6px 0 14px;">The library is a reference catalogue, not a stage to complete — this just tracks how many procedures you've flagged (Done/NA) as relevant so far. Excluded from the completion stats above.</p>
    ${rows}
  </div>`;
}

function donutSvg(counts, size = 120) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
  const r = size / 2 - 10, c = 2 * Math.PI * r, cx = size / 2, cy = size / 2;
  let offset = 0;
  const segs = Object.entries(counts).filter(([, v]) => v > 0).map(([k, v]) => {
    const frac = v / total;
    const dash = frac * c;
    const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${STATUS_COLORS[k]}" stroke-width="16"
      stroke-dasharray="${dash} ${c - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})"/>`;
    offset += dash;
    return seg;
  }).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${segs}
    <circle cx="${cx}" cy="${cy}" r="${r-9}" fill="var(--card)"/>
  </svg>`;
}

/* ---------------- library dashboard ---------------- */
function renderLibraryDashboard() {
  const content = document.getElementById('content');
  const libChecklists = LIB_KEYS.map(k => DATA.checklists.find(c => c.key === k)).filter(Boolean);

  const statCards = libChecklists.map(c => {
    const p = computeProgress(c);
    return `<div class="stat-card"><div class="stat-num">${p.done}/${p.total}</div><div class="stat-label">${escapeHtml(c.title.replace('Procedure Library — ', ''))}</div></div>`;
  });

  const areaChecklist = DATA.checklists.find(c => c.key === 'lib_area');
  const areaBars = areaChecklist ? checklistSections(areaChecklist).map(s => {
    const done = s.items.filter(it => isResolved(getItemState(it))).length;
    const pct = s.items.length ? Math.round(done / s.items.length * 100) : 0;
    return `<div class="bar-row" data-nav-checklist="lib_area">
      <span class="bar-label">${escapeHtml(s.label)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
      <span class="bar-pct">${done}/${s.items.length}</span>
    </div>`;
  }).join('') : '';

  const riskChecklist = DATA.checklists.find(c => c.key === 'lib_risk');
  const riskBars = riskChecklist ? checklistSections(riskChecklist).map(s => {
    const done = s.items.filter(it => isResolved(getItemState(it))).length;
    const pct = s.items.length ? Math.round(done / s.items.length * 100) : 0;
    return `<div class="bar-row" data-nav-checklist="lib_risk">
      <span class="bar-label">${escapeHtml(s.label)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
      <span class="bar-pct">${done}/${s.items.length}</span>
    </div>`;
  }).join('') : '';

  const assertCounts = { C: 0, E: 0, A: 0, V: 0, P: 0 };
  let selectedWithAssertions = 0;
  libChecklists.forEach(c => allItems(c).forEach(it => {
    const st = getItemState(it);
    if (!isResolved(st)) return;
    const a = getEffectiveAssertions(it);
    if (!a) return;
    selectedWithAssertions++;
    ASSERT_KEYS.forEach(k => { if (a[k]) assertCounts[k]++; });
  }));
  const maxAssert = Math.max(1, ...Object.values(assertCounts));
  const assertBars = ASSERT_KEYS.map(k => `
    <div class="bar-row">
      <span class="bar-label">${k} — ${ASSERT_LABELS[k]}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.round(assertCounts[k]/maxAssert*100)}%; background:var(--amber);"></div></div>
      <span class="bar-pct">${assertCounts[k]}</span>
    </div>`).join('');

  content.innerHTML = `
    <div class="dash-grid">${statCards.join('')}</div>
    <div class="panel" style="margin-bottom:16px;">
      <h3>Assertion coverage of selected procedures</h3>
      <p style="font-size:12.5px; color:var(--muted); margin:-6px 0 14px;">${selectedWithAssertions ? `Across ${selectedWithAssertions} selected (Done/NA) library line${selectedWithAssertions===1?'':'s'}, tallied by which assertion each addresses.` : 'Nothing selected yet — tick items Done or NA in the Procedure Library to see assertion coverage build up here.'}</p>
      ${assertBars}
    </div>
    <div class="dash-panels">
      <div class="panel" style="max-height:420px; overflow-y:auto;">
        <h3>Selection by FS Area</h3>
        ${areaBars || '<p class="muted-note">No data.</p>'}
      </div>
      <div class="panel" style="max-height:420px; overflow-y:auto;">
        <h3>Selection by Risk / Cycle</h3>
        ${riskBars || '<p class="muted-note">No data.</p>'}
      </div>
    </div>
  `;
  content.querySelectorAll('[data-nav-checklist]').forEach(el => {
    el.addEventListener('click', () => navigateTo('checklist', el.getAttribute('data-nav-checklist')));
  });
}

/* ---------------- flagged items dashboard ---------------- */
function renderFlaggedDashboard() {
  const content = document.getElementById('content');
  const flagged = [];
  DATA.checklists.forEach(c => {
    checklistSections(c).forEach(s => {
      s.items.forEach(it => {
        const st = getItemState(it);
        const hasRemark = (st.remarks || '').trim().length > 0;
        const inProgress = st.status === 'In Progress';
        if (hasRemark || inProgress) flagged.push({ c, s, it, st });
      });
    });
  });
  if (!flagged.length) {
    content.innerHTML = `<div class="empty-state"><h3>Nothing flagged yet</h3><p>Remarks and lines marked "In Progress" anywhere in the tool will show up here as a live follow-up list.</p></div>`;
    return;
  }
  const rows = flagged.map(f => `
    <div class="global-result" data-checklist="${f.c.key}" data-term="${escapeHtml(getEffectiveText(f.it).split(' ').slice(0,4).join(' '))}">
      <div class="gr-path">${escapeHtml(f.c.title)} › ${escapeHtml(f.s.label)}
        <span class="flag-status flag-status-${f.st.status.replace(/\s/g,'')}">${escapeHtml(f.st.status)}</span>
      </div>
      <div class="gr-text">${escapeHtml(getEffectiveText(f.it))}</div>
      ${f.st.remarks ? `<div class="gr-remark">💬 ${escapeHtml(f.st.remarks)}</div>` : ''}
    </div>`).join('');
  content.innerHTML = `<div class="doc-page" style="padding:22px 26px;">
    <p class="muted-note">${flagged.length} line${flagged.length===1?'':'s'} with a remark or marked In Progress.</p>
    <div class="global-results">${rows}</div>
  </div>`;
  content.querySelectorAll('.global-result').forEach(el => {
    el.addEventListener('click', () => jumpToItem(el.getAttribute('data-checklist'), el.getAttribute('data-term')));
  });
}

/* ---------------- static pages ---------------- */
function renderGlobalSearch() {
  const content = document.getElementById('content');
  content.innerHTML = `
    <div class="doc-page" style="padding:22px 26px;">
      <div class="search-box" style="max-width:480px; margin-bottom:6px;">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="#666" stroke-width="2"/><path d="M21 21l-4.3-4.3" stroke="#666" stroke-width="2" stroke-linecap="round"/></svg>
        <input type="text" id="globalSearchInput" placeholder="Search every checklist and the procedure library…">
      </div>
      <div id="globalSearchResults" class="global-results"></div>
    </div>`;
  const input = document.getElementById('globalSearchInput');
  const results = document.getElementById('globalSearchResults');
  function run() {
    const raw = input.value.trim();
    const term = raw.toLowerCase();
    if (term.length < 2) { results.innerHTML = `<p class="muted-note">Type at least 2 characters to search across all ${DATA.checklists.length} checklists.</p>`; return; }
    const matches = [];
    DATA.checklists.forEach(c => {
      checklistSections(c).forEach(s => {
        s.items.forEach(it => {
          const hay = [it.no, it.tag, getEffectiveText(it), getEffectiveReference(it), Object.values(it.meta || {}).join(' ')].join(' ').toLowerCase();
          if (hay.includes(term)) matches.push({ c, s, it });
        });
      });
    });
    if (!matches.length) { results.innerHTML = `<p class="muted-note">No matches for "${escapeHtml(raw)}".</p>`; return; }
    const capped = matches.slice(0, 300);
    results.innerHTML = `<p class="muted-note">${matches.length} match${matches.length===1?'':'es'}${matches.length>300?' — showing the first 300':''}</p>` +
      capped.map(m => `
        <div class="global-result" data-checklist="${m.c.key}" data-term="${escapeHtml(raw)}">
          <div class="gr-path">${escapeHtml(m.c.title)} › ${escapeHtml(m.s.label)}</div>
          <div class="gr-text">${escapeHtml(getEffectiveText(m.it))}</div>
        </div>`).join('');
    results.querySelectorAll('.global-result').forEach(el => {
      el.addEventListener('click', () => jumpToItem(el.getAttribute('data-checklist'), el.getAttribute('data-term')));
    });
  }
  input.addEventListener('input', run);
  input.focus();
}
function jumpToItem(checklistKey, term) {
  currentPage = { type: 'checklist', key: checklistKey };
  searchTerm = term; statusFilter = 'All';
  window.location.hash = `/${checklistKey}`;
  render();
}

function renderGuidances() {
  const content = document.getElementById('content');
  const rows = DATA.internalGuidances.map(g => `<tr><td>${escapeHtml(g.no)}</td><td>${escapeHtml(g.date)}</td><td>${escapeHtml(g.topic)}</td><td>${escapeHtml(g.reference)}</td></tr>`).join('');
  content.innerHTML = `<div class="doc-page" style="padding:0; border:none; box-shadow:none; background:none;">
    <table class="guidance-table">
      <thead><tr><th>No.</th><th>Date</th><th>Topic</th><th>Reference No.</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}
function renderGuide() {
  const content = document.getElementById('content');
  content.innerHTML = `<div class="doc-page">
    <h2>What this is</h2>
    <p>This is a working, interactive version of the <strong>APT Audit Checklist</strong> — originally an Excel workbook — rebuilt as a web app so a team can tick items off, leave remarks, and track completion live during an engagement, from any browser.</p>

    <h2>Procedure Library</h2>
    <p>The <strong>Procedure Library</strong> group holds the full APT substantive-procedures catalogue (SAP/OSP), organised four ways: by financial-statement area, by the specific risk each procedure addresses, by residual/client-specific risks, and by opening-balance-testing procedures. It works the same as any checklist — tick, set a status, add remarks — but think of "Done" here as <em>"selected as relevant to this engagement"</em> rather than "completed": it's a reference catalogue you pick from, not a sequence of steps. That's also why it's tracked separately from the main completion stats on the Dashboard, in its own "selected for this engagement" panel.</p>

    <h2>Dashboard</h2>
    <p>The <strong>Dashboard</strong> (the app's home page) gives a live, read-only overview across the audit-stage checklists and the PAF index: overall % complete, a completion bar per checklist, a donut chart of Open / In Progress / Done / NA, and a "needs attention" list of the sections furthest behind. Click any bar or list row to jump straight into that checklist. It updates instantly as you tick items off — nothing to refresh.</p>

    <h2>Library Dashboard</h2>
    <p>A dedicated dashboard for the Procedure Library: how many procedures are selected (Done/NA) in each of the four library views, a selection breakdown by FS area and by risk/cycle, and an <strong>assertion coverage</strong> chart — tallying, across everything you've selected so far, how many procedures address each of Completeness, Existence, Accuracy, Valuation, and Presentation. Useful for spotting an assertion nobody's covering yet.</p>

    <h2>Flagged Items</h2>
    <p>A live, cross-tool list of every line — in any checklist or the library — that currently has a <strong>remark</strong> or is marked <strong>In Progress</strong>. Click any entry to jump straight to it. Good as a standing "things to follow up" view without hunting through each checklist individually.</p>

    <h2>Search everywhere</h2>
    <p><strong>Search everywhere</strong> (Overview section, sidebar) searches every checklist and the whole Procedure Library at once — type two or more characters and click any result to jump straight to it, pre-filtered to your search term.</p>

    <h2>Bulk actions</h2>
    <p>On any checklist, <strong>Mark visible Done</strong> / <strong>Mark visible N/A</strong> (toolbar) apply to whatever is currently on screen — combine with search or the status filter first (e.g. filter to "Open", search "impairment") to bulk-resolve just that subset, rather than the whole checklist.</p>

    <h2>Duplicate a line</h2>
    <p>The "⎘" button next to a line's edit pencil makes an editable copy directly below it in the same section — handy for near-identical procedures (e.g. the same test repeated for a different entity or period).</p>

    <h2>Keyboard shortcuts</h2>
    <ul>
      <li><kbd>/</kbd> — jump to the search box on the current page.</li>
      <li><kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>S</kbd> — save now, from anywhere.</li>
    </ul>

    <h2>Editing — just like the spreadsheet</h2>
    <ul>
      <li><strong>Edit any item's text</strong> — click directly on the line and type; it saves when you click away.</li>
      <li><strong>Edit the reference/notes</strong> — open the "?" popover and type inside it; it's a normal editable text box.</li>
      <li><strong>Assertions (C/E/A/V/P)</strong> — on Procedure Library pages, click the letter buttons to toggle which assertions a procedure addresses.</li>
      <li><strong>+ Add item</strong> — at the bottom of every section, adds a new blank line ready to edit.</li>
      <li><strong>+ Add section</strong> (toolbar) — adds a whole new named section at the end of the checklist.</li>
      <li><strong>+ Add column</strong> (toolbar) — adds a text field to every row in that checklist, e.g. "Working paper ref." — just like inserting a column in Excel.</li>
      <li><strong>× to remove a line</strong> — appears on hover at the end of each row's text. Removed lines aren't deleted forever: use <strong>"Restore N hidden"</strong> in the toolbar to bring them all back.</li>
      <li><strong>Sort</strong> dropdown (toolbar) — reorder the current view by item text, status, or number, without changing the underlying data.</li>
    </ul>
    <div class="callout">All edits, added rows/sections/columns, and assertion changes save to your browser's local storage the same way checkbox/status/remarks do — see "Saving your progress" below for backing them up.</div>

    <h2>Password</h2>
    <p>The site asks for a password on every visit. This is a simple front-door lock, not real security — anyone who views the page source can read the password, and it does not encrypt or protect the data itself. It's meant to keep the link from being casually stumbled on, not to secure sensitive information.</p>

    <h2>Using the checklist</h2>
    <ul>
      <li><strong>Checkbox</strong> — quick-marks an item as Done (or back to Open if unchecked).</li>
      <li><strong>Status</strong> dropdown — more precise state: Open, In Progress, Done, or NA (not applicable). NA counts as resolved in the progress bar, same as Done.</li>
      <li><strong>Remarks</strong> — free text per line, e.g. who is following up or why something is blocked.</li>
      <li><strong>"?" button</strong> — opens the original reference / guidance note for that line (standard citation, audit manual paragraph, etc.), where one exists.</li>
      <li><strong>Sections</strong> collapse and expand — click the section header, or use "Expand all / Collapse all" in the toolbar.</li>
      <li><strong>Search</strong> filters the current checklist's text, reference and tags. The <strong>status filter</strong> narrows to just Open items, for example.</li>
      <li>The five fields above the checklist (Client Name, F/S Period, etc.) are saved automatically and appear if you print or export.</li>
    </ul>

    <h2>Writing good remarks (for preparers)</h2>
    <p>This ships as a blank template — no lines are pre-ticked and no sample notes are left behind. The <strong>Remarks</strong> box on each line is free text, but a few habits make it far more useful to whoever reviews after you:</p>
    <ul>
      <li><strong>Say what you did, not just that you did it.</strong> "Agreed to bank confirmation dated 12-Apr, no exceptions" tells a reviewer more than "Done".</li>
      <li><strong>If it's Open or In Progress, say what's blocking it</strong> and who owns the next step — e.g. "Awaiting signed confirmation from client, requested 3-Jul, follow up with [name]".</li>
      <li><strong>If you mark something NA, say why</strong> — e.g. "NA — entity has no borrowings this year" — so it doesn't read as skipped.</li>
      <li><strong>Reference where the evidence lives</strong> if it's outside this tool — a workpaper name, folder, or file reference — since this checklist doesn't store attachments itself.</li>
      <li><strong>Keep client-sensitive specifics appropriately brief</strong> — enough for an experienced reviewer to follow without re-performing the work, per the usual audit-documentation standard.</li>
      <li>Anything you flag this way shows up automatically on the <strong>Flagged Items</strong> dashboard, so a consistent style there also makes that page more useful as a team follow-up list.</li>
    </ul>

    <h2>Saving your progress</h2>
    <p>Everything you tick or type is saved straight to your browser's local storage — nothing is sent to a server. That means:</p>
    <ul>
      <li>Your progress is there when you come back, on the same browser and device.</li>
      <li>It is <em>not</em> shared automatically between teammates or devices.</li>
      <li>To back up your progress, or hand off to a colleague, use <strong>Export progress (.json)</strong> in the sidebar, and have them use <strong>Import progress</strong> on their machine.</li>
      <li><strong>Export CSV</strong> (on any checklist page) gives you a spreadsheet-friendly snapshot of that checklist for a file note or working paper.</li>
      <li><strong>Print / Save as PDF</strong> expands all sections and opens your browser's print dialog — choose "Save as PDF" as the destination for a document copy.</li>
      <li><strong>Reset all progress</strong> clears every checkbox, status and remark. This cannot be undone, so export a backup first if in doubt.</li>
    </ul>

    <div class="callout"><strong>Tip:</strong> because this runs entirely in the browser, clearing your browser's site data (or using a private/incognito window) will also clear your saved progress.</div>

    <h2>Deploying this to Netlify</h2>
    <p>This app is a plain static site — <code>index.html</code>, <code>styles.css</code>, <code>app.js</code> and <code>data.json</code> — so there is nothing to build or install.</p>
    <h3>Option A — drag and drop (fastest)</h3>
    <ol>
      <li>Go to <a href="https://app.netlify.com/drop" target="_blank" rel="noopener">app.netlify.com/drop</a>.</li>
      <li>Drag the whole project folder onto the page.</li>
      <li>Netlify gives you a live URL in a few seconds. Done.</li>
    </ol>
    <h3>Option B — connect a Git repository</h3>
    <ol>
      <li>Push this folder to a GitHub/GitLab/Bitbucket repository.</li>
      <li>In Netlify: <strong>Add new site → Import an existing project</strong>, and pick the repo.</li>
      <li>Leave the build command empty and set the publish directory to <code>/</code> (the project root) — there is a <code>netlify.toml</code> included that already sets this.</li>
      <li>Deploy. Every future push updates the live site automatically.</li>
    </ol>
    <div class="callout">Because there's no backend, anyone with the URL who opens the site gets their own private, local copy of the checklist progress — it is not shared between visitors. For a shared/team-wide live tracker you would need to add a small database or a service like Netlify Forms/Functions, which is a further step beyond this version.</div>

    <h3>Option C — Firebase Hosting</h3>
    <p>A <code>firebase.json</code> is included, already configured. From inside the project folder:</p>
    <pre><code>npm install -g firebase-tools
firebase login
firebase use --add        # pick or create a project
firebase deploy --only hosting</code></pre>
    <p>Firebase prints your live URL (<code>https://&lt;project-id&gt;.web.app</code>) when it finishes. Re-run <code>firebase deploy --only hosting</code> any time you change the files. The free Spark plan covers a static site like this one.</p>

    <h3>Option D — auto-updating from GitHub (push = live update)</h3>
    <p>Simplest: push this folder to a GitHub repo, then <strong>Settings → Pages → Deploy from a branch → main /root</strong>. Every future push updates the site automatically, no workflow file needed. A ready-made GitHub Actions workflow for auto-deploying to Firebase instead is also included at <code>.github/workflows/firebase-deploy.yml</code> — see the README for the two secrets/values it needs. Delete that file if you're using GitHub Pages instead so it doesn't show as a failing check.</p>

    <h2>Tailoring it to a specific client</h2>
    <p>The checklist content lives entirely in <code>data.json</code> in plain, readable JSON — one object per checklist, each with <code>sections</code> and <code>items</code>. Per the original workbook's own instructions, "all the mentioned points and procedures in the checklist can be tailored as specific to the client." To adjust:</p>
    <ul>
      <li>Edit item text, add or remove <code>items</code> inside a section, directly in <code>data.json</code>.</li>
      <li>Re-deploy (or just re-upload the folder to Netlify) to publish the change.</li>
      <li>If you'd rather regenerate <code>data.json</code> straight from an updated Excel workbook, ask Claude to re-run the parser against your new file.</li>
    </ul>

    <h2>FAQ</h2>
    <h3>Is my data private?</h3>
    <p>Yes — this version stores everything locally in your browser only. Nothing is uploaded anywhere.</p>
    <h3>Can several people work on the same engagement together, live?</h3>
    <p>Not in this version — each browser has its own copy. Use Export/Import to pass a working file between reviewers, the same way you might circulate the original Excel file.</p>
    <h3>What if I want to start over for a new engagement?</h3>
    <p>Use <strong>Reset all progress</strong>, then fill in the engagement fields again for the new client.</p>
  </div>`;
}

/* ---------------- export / import ---------------- */
function exportCsv(c) {
  const customCols = STATE.customColumns[c.key] || [];
  const hasAssertions = c.key.indexOf('lib_') === 0;
  const header = ['No', 'Tag', 'Item', 'Reference', 'Status', 'Remarks'];
  if (hasAssertions) header.push('Assertions (C/E/A/V/P)');
  customCols.forEach(col => header.push(col.label));
  const lines = [header.join(',')];
  allItems(c).forEach(it => {
    const st = getItemState(it);
    const row = [it.no, it.tag, getEffectiveText(it), getEffectiveReference(it), st.status, st.remarks];
    if (hasAssertions) {
      const a = getEffectiveAssertions(it) || {};
      row.push(ASSERT_KEYS.filter(k => a[k]).join(' '));
    }
    customCols.forEach(col => row.push(getCustomValue(it, col.key)));
    lines.push(row.map(csvEscape).join(','));
  });
  downloadBlob(lines.join('\n'), `${c.key}-checklist.csv`, 'text/csv');
  toast('CSV exported');
}
function csvEscape(v) {
  const s = String(v ?? '').replace(/"/g, '""');
  return /[",\n]/.test(s) ? `"${s}"` : s;
}
function downloadBlob(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
function exportProgress() {
  downloadBlob(JSON.stringify(STATE, null, 1), 'apt-checklist-progress.json', 'application/json');
  toast('Progress exported');
}
function importProgress(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      const base = defaultState();
      STATE = Object.assign(base, parsed, {
        engagement: Object.assign(base.engagement, parsed.engagement || {}),
        items: parsed.items || {}, collapsed: parsed.collapsed || {},
        hidden: parsed.hidden || {}, customItems: parsed.customItems || {},
        customSections: parsed.customSections || {}, customColumns: parsed.customColumns || {},
        sortBy: parsed.sortBy || {}
      });
      saveState();
      render();
      toast('Progress imported');
    } catch (e) { toast('Could not read that file'); }
  };
  reader.readAsText(file);
}

/* ---------------- event delegation ---------------- */
function bindContentEvents() {
  const content = document.getElementById('content');
  content.addEventListener('click', e => {
    const editBtn = e.target.closest('[data-action="start-edit"], [data-action="save-edit"]');
    if (editBtn) {
      if (editBtn.getAttribute('data-action') === 'start-edit') enterEditMode(editBtn);
      else commitEdit(fieldContainerFor(editBtn).querySelector(`[data-field="${editBtn.getAttribute('data-field')}"]`));
      return;
    }
    const secToggle = e.target.closest('[data-toggle-section]');
    if (secToggle) {
      const key = secToggle.getAttribute('data-toggle-section');
      STATE.collapsed[key] = !STATE.collapsed[key];
      saveState();
      secToggle.closest('.section-block').classList.toggle('collapsed', STATE.collapsed[key]);
      return;
    }
    const helpBtn = e.target.closest('[data-action="toggle-help"]');
    if (helpBtn) {
      const id = helpBtn.getAttribute('data-item');
      const pop = content.querySelector(`.reference-pop[data-help="${id}"]`);
      if (pop) pop.classList.toggle('open');
      return;
    }
    const assertBtn = e.target.closest('[data-action="toggle-assert"]');
    if (assertBtn) {
      const item = findItemById(assertBtn.getAttribute('data-item'));
      toggleAssertion(item, assertBtn.getAttribute('data-key'));
      assertBtn.classList.toggle('on');
      return;
    }
    const dupBtn = e.target.closest('[data-action="duplicate-item"]');
    if (dupBtn) {
      const item = findItemById(dupBtn.getAttribute('data-item'));
      const sectionKey = dupBtn.closest('.section-block').getAttribute('data-section');
      const copy = {
        id: 'custom-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
        no: '', tag: item.tag || '', text: getEffectiveText(item) + ' (copy)',
        reference: getEffectiveReference(item), meta: Object.assign({}, item.meta || {}),
        assertions: item.assertions ? Object.assign({}, getEffectiveAssertions(item)) : undefined
      };
      STATE.customItems[sectionKey] = (STATE.customItems[sectionKey] || []).concat([copy]);
      saveState();
      window.__focusNewItem = copy.id;
      const c = DATA.checklists.find(c => c.key === currentPage.key);
      renderChecklist(c);
      toast('Line duplicated — edit the copy below');
      return;
    }
    const delBtn = e.target.closest('[data-action="remove-item"]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-item');
      if (!confirm('Remove this line from the checklist? You can restore it later from "Restore hidden" in the toolbar.')) return;
      STATE.hidden[currentPage.key] = STATE.hidden[currentPage.key] || {};
      STATE.hidden[currentPage.key][id] = true;
      saveState();
      const c = DATA.checklists.find(c => c.key === currentPage.key);
      renderTopbar();
      renderChecklist(c);
      toast('Row removed');
      return;
    }
    const addBtn = e.target.closest('[data-action="add-item"]');
    if (addBtn) {
      const sectionKey = addBtn.getAttribute('data-section');
      const c = DATA.checklists.find(c => c.key === currentPage.key);
      const newItem = {
        id: 'custom-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
        no: '', tag: '', text: 'New item', reference: '', meta: {},
        assertions: c.key.indexOf('lib_') === 0 ? { C: false, E: false, A: false, V: false, P: false } : undefined
      };
      STATE.customItems[sectionKey] = (STATE.customItems[sectionKey] || []).concat([newItem]);
      saveState();
      window.__focusNewItem = newItem.id;
      renderChecklist(c);
      return;
    }
  });
  content.addEventListener('focusout', e => {
    const editable = e.target.closest('[data-field][contenteditable="true"]');
    if (!editable) return;
    if (e.relatedTarget && e.relatedTarget.getAttribute && e.relatedTarget.getAttribute('data-action') === 'save-edit') return;
    commitEdit(editable);
  });
  content.addEventListener('keydown', e => {
    const field = e.target.closest('[data-field][contenteditable="true"]');
    if (field && e.key === 'Enter' && field.getAttribute('data-field') !== 'reference') {
      e.preventDefault();
      e.target.blur();
    }
  });
  content.addEventListener('change', e => {
    const chk = e.target.closest('[data-action="toggle-check"]');
    if (chk) {
      const item = findItemById(chk.getAttribute('data-item'));
      const st = getItemState(item);
      const nowChecked = chk.checked;
      setItemState(item, { status: nowChecked ? 'Done' : 'Open' });
      const row = chk.closest('.item-row');
      row.classList.toggle('is-done', nowChecked);
      row.setAttribute('data-status', nowChecked ? 'Done' : 'Open');
      const sel = row.querySelector('.status-select');
      sel.value = nowChecked ? 'Done' : 'Open';
      sel.setAttribute('data-status', sel.value);
      updateTopProgress();
      return;
    }
    const sel = e.target.closest('[data-action="status"]');
    if (sel) {
      const item = findItemById(sel.getAttribute('data-item'));
      setItemState(item, { status: sel.value });
      sel.setAttribute('data-status', sel.value);
      const row = sel.closest('.item-row');
      const resolved = sel.value === 'Done' || sel.value === 'NA';
      row.classList.toggle('is-done', resolved);
      row.setAttribute('data-status', sel.value);
      row.querySelector('.item-check').checked = resolved;
      updateTopProgress();
      return;
    }
  });
  let remarksTimer = null;
  content.addEventListener('input', e => {
    const inp = e.target.closest('[data-action="remarks"]');
    if (inp) {
      autoGrow(inp);
      clearTimeout(remarksTimer);
      const item = findItemById(inp.getAttribute('data-item'));
      remarksTimer = setTimeout(() => setItemState(item, { remarks: inp.value }), 250);
      return;
    }
    const colInp = e.target.closest('[data-action="custom-col"]');
    if (colInp) {
      autoGrow(colInp);
      clearTimeout(remarksTimer);
      const item = findItemById(colInp.getAttribute('data-item'));
      const col = colInp.getAttribute('data-col');
      remarksTimer = setTimeout(() => setCustomValue(item, col, colInp.value), 250);
    }
  });
}
function updateTopProgress() {
  if (currentPage.type !== 'checklist') return;
  const c = DATA.checklists.find(c => c.key === currentPage.key);
  const p = computeProgress(c);
  const fill = document.querySelector('.progress-fill');
  const num = document.querySelector('.overall-progress .num');
  if (fill) fill.style.width = p.pct + '%';
  if (num) num.textContent = `${p.done}/${p.total} · ${p.pct}%`;
  updateTabProgress(c.key);
  checklistSections(c).forEach(s => {
    const block = document.querySelector(`.section-block[data-section="${s.key}"]`);
    if (!block) return;
    const done = s.items.filter(it => isResolved(getItemState(it))).length;
    block.querySelector('.section-count').textContent = `${done}/${s.items.length}`;
    block.querySelector('.section-mini-progress > div').style.width = `${s.items.length ? Math.round(done/s.items.length*100) : 0}%`;
  });
}

/* ---------------- master render ---------------- */
function render() {
  markActiveTab();
  renderTopbar();
  if (currentPage.type === 'guide') renderGuide();
  else if (currentPage.type === 'guidances') renderGuidances();
  else if (currentPage.type === 'dashboard') renderDashboard();
  else if (currentPage.type === 'search') renderGlobalSearch();
  else if (currentPage.type === 'libdash') renderLibraryDashboard();
  else if (currentPage.type === 'flagged') renderFlaggedDashboard();
  else {
    const c = DATA.checklists.find(c => c.key === currentPage.key);
    renderChecklist(c);
  }
  window.scrollTo(0, 0);
}

/* ---------------- tutorial ---------------- */
const TUTORIAL_STEPS = [
  { title: 'Welcome to the APT Audit Checklist', body: 'This short tour covers the main features: checklists, dashboards, search, and saving your work. It takes about a minute.', target: null },
  { title: 'The Dashboard', body: 'Your landing page. Live stat cards, a completion bar per checklist, a status-mix donut, and a "needs attention" list of the sections furthest behind — click any bar or row to jump straight there.', target: '#navDashboard' },
  { title: 'Search everywhere', body: 'Finds any line across every checklist and the whole Procedure Library at once — click a result to jump straight to it.', target: '#navDashboard' },
  { title: 'Pick a checklist', body: 'Each tab is one stage of the audit — Appointment, Planning, Execution, Procedures, sign-offs, and Closing. The ring around a tab fills in as you complete items in it.', target: '#navChecklists' },
  { title: 'Engagement details', body: 'Fill these in once per engagement — client name, F/S period, team lead, partner. They are saved automatically and appear on printed or exported copies.', target: '#engagementCard' },
  { title: 'Search and filter', body: 'Use the search box to find any line by keyword, and the status filter to show just Open items (handy right before a review meeting).', target: '.toolbar' },
  { title: 'Work a checklist line', body: 'Tick the checkbox for a quick "done", or use the Status dropdown for Open / In Progress / Done / NA. Add a note in Remarks, and tap the "?" for the original audit reference where available.', target: '.item-row' },
  { title: 'Export, print, and reset', body: 'From the left sidebar you can export your progress as a backup file, import one from a colleague, or reset everything to start a fresh engagement. Each checklist also has its own CSV export and a Print/PDF button.', target: '.sidebar-foot' },
  { title: "You're set", body: 'Open the User Guide any time from the Help section in the sidebar for the full written walkthrough, including how to deploy this to Netlify.', target: null }
];
let tutorialStep = 0;
function startTutorial() {
  tutorialStep = 0;
  if (currentPage.type !== 'checklist' || currentPage.key !== 'planning') navigateTo('checklist', 'planning');
  setTimeout(showTutorialStep, 80);
}
function showTutorialStep() {
  removeTutorialEls();
  const step = TUTORIAL_STEPS[tutorialStep];
  if (!step) { STATE.seenTutorial = true; saveState(); return; }

  if (step.target) {
    const el = document.querySelector(step.target);
    if (el) {
      const r = el.getBoundingClientRect();
      const pad = 8;
      const spot = document.createElement('div');
      spot.className = 'spotlight';
      spot.style.left = (r.left - pad) + 'px';
      spot.style.top = (r.top - pad) + 'px';
      spot.style.width = (r.width + pad * 2) + 'px';
      spot.style.height = (r.height + pad * 2) + 'px';
      spot.id = 'tutorialSpotlight';
      document.body.appendChild(spot);
    }
  }
  const scrim = document.createElement('div');
  scrim.className = 'tutorial-scrim';
  scrim.id = 'tutorialScrim';
  if (step.target) scrim.style.background = 'transparent';
  scrim.innerHTML = `
    <div class="tutorial-card">
      <div class="step-eyebrow">Step ${tutorialStep + 1} of ${TUTORIAL_STEPS.length}</div>
      <h3>${escapeHtml(step.title)}</h3>
      <p>${escapeHtml(step.body)}</p>
      <div class="tutorial-actions">
        <div class="tutorial-dots">${TUTORIAL_STEPS.map((_, i) => `<span class="${i===tutorialStep?'active':''}"></span>`).join('')}</div>
        <div class="tutorial-buttons">
          <button class="btn ghost" id="tutSkip">Skip</button>
          ${tutorialStep > 0 ? `<button class="btn" id="tutBack">Back</button>` : ''}
          <button class="btn primary" id="tutNext">${tutorialStep === TUTORIAL_STEPS.length - 1 ? 'Finish' : 'Next'}</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(scrim);
  document.getElementById('tutNext').addEventListener('click', () => { tutorialStep++; showTutorialStep(); });
  document.getElementById('tutSkip').addEventListener('click', endTutorial);
  const back = document.getElementById('tutBack');
  if (back) back.addEventListener('click', () => { tutorialStep--; showTutorialStep(); });
}
function removeTutorialEls() {
  const s = document.getElementById('tutorialScrim'); if (s) s.remove();
  const sp = document.getElementById('tutorialSpotlight'); if (sp) sp.remove();
}
function endTutorial() {
  removeTutorialEls();
  STATE.seenTutorial = true;
  saveState();
}

/* ---------------- access gate ----------------
   NOTE: this is a soft, client-side gate only — the password lives in this
   file and is visible to anyone who views source or the network tab. It
   keeps casual visitors out, but is not real security for sensitive data. */
const SITE_PASSWORD = 'Sriram';
function setupLock() {
  const screen = document.getElementById('lockScreen');
  const input = document.getElementById('lockInput');
  const err = document.getElementById('lockError');
  const app = document.getElementById('app');
  function tryUnlock() {
    if (input.value === SITE_PASSWORD) {
      screen.style.display = 'none';
      app.style.display = 'grid';
      init();
    } else {
      err.classList.add('show');
      input.value = '';
      input.focus();
    }
  }
  document.getElementById('lockSubmit').addEventListener('click', tryUnlock);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') tryUnlock(); });
  input.focus();
}

/* ---------------- boot ---------------- */
function init() {
  fetch('data.json').then(r => r.json()).then(data => {
    DATA = data;
    renderSidebar();
    updateSaveStatus();
    currentPage = parseHash();
    render();
    bindContentEvents();

    document.getElementById('btnTutorial').addEventListener('click', startTutorial);
    document.getElementById('btnSaveNow').addEventListener('click', () => { saveState(); toast('Progress saved'); });
    document.getElementById('btnExport').addEventListener('click', exportProgress);
    document.getElementById('btnImport').addEventListener('click', () => document.getElementById('fileImport').click());
    document.getElementById('fileImport').addEventListener('change', e => { if (e.target.files[0]) importProgress(e.target.files[0]); });
    document.getElementById('btnReset').addEventListener('click', () => {
      if (confirm('Reset all checklist progress? This clears every checkbox, status, remark, added row/section/column, and cannot be undone.')) {
        STATE.items = {}; STATE.collapsed = {}; STATE.hidden = {}; STATE.customItems = {};
        STATE.customSections = {}; STATE.customColumns = {}; STATE.sortBy = {};
        saveState(); render();
        toast('All progress reset');
      }
    });
    window.addEventListener('hashchange', () => { currentPage = parseHash(); render(); });
    document.addEventListener('keydown', e => {
      const tag = (e.target.tagName || '').toLowerCase();
      const isEditable = e.target.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select';
      if (e.key === '/' && !isEditable) {
        e.preventDefault();
        const si = document.getElementById('searchInput') || document.getElementById('globalSearchInput');
        if (si) si.focus();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveState();
        toast('Progress saved');
      }
    });

    if (!STATE.seenTutorial) setTimeout(startTutorial, 500);
  }).catch(err => {
    document.getElementById('content').innerHTML = `<div class="empty-state"><h3>Could not load data.json</h3><p>Make sure data.json is in the same folder as index.html, and that you're viewing this via a local/dev server or Netlify (not a bare file:// URL).</p></div>`;
    console.error(err);
  });
}
setupLock();
