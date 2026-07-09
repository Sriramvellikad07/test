/* ============================================================
   Audit Workspace — application logic
   Vanilla JS ES module, no build step. Reference content (checklist
   items, the FS-area/risk/OBT procedure library, assertions) comes
   from data.json, read-only. Everything a team does on top of that —
   status, remarks, sign-offs, custom items, materiality — is synced
   live through Firebase Auth + Firestore (firebase-init.js).

   Information architecture, deliberately not a copy of any prior
   layout: the engagement lifecycle (Pre-Engagement → Planning →
   Execution → Completion) is the primary nav, with the procedure
   library, an assertion-coverage matrix, an open-queries register and
   a sign-off tracker as cross-cutting oversight views.
   ============================================================ */
import {
  onAuth, currentUser, signUp, signIn, signOutUser, resetPassword,
  watchEngagements, createEngagement, updateEngagementFields, watchEngagement,
  watchChecklistState, emptyChecklistState, setItemField, hideItem, unhideItem,
  clearHidden as fbClearHidden, resetChecklist as fbResetChecklist, addCustomSection, addCustomColumn, addCustomItem,
  setCustomColumnValue, bulkSetStatus, setSignoff, linkLibraryProcedure,
  logActivity, watchActivity, IS_LOCAL_DEV
} from './firebase-init.js';

/* ---------------- lifecycle / data model constants ---------------- */
const PHASES = [
  { key: 'pre', label: 'Pre-Engagement', icon: '①', checklists: ['appointment', 'paf'] },
  { key: 'planning', label: 'Planning', icon: '②', checklists: ['planning'] },
  { key: 'execution', label: 'Execution', icon: '③', checklists: ['execution', 'procedures'] },
  { key: 'completion', label: 'Completion', icon: '④', checklists: ['epeqcr', 'balanceconf', 'closing'] }
];
const PHASE_CHECKLIST_KEYS = PHASES.flatMap(p => p.checklists);
const LINKABLE_CHECKLISTS = ['execution', 'procedures']; // where library procedures get pulled into
const LIBRARY_DEFS = [
  { key: 'lib_area', label: 'By FS Area', short: 'FS Area' },
  { key: 'lib_risk', label: 'By Risk', short: 'Risk' },
  { key: 'lib_residual', label: 'Residual Risks', short: 'Residual' },
  { key: 'lib_obt', label: 'Opening Balance Testing', short: 'OBT' }
];
const STATUS_OPTIONS = ['Not started', 'In Progress', 'Done', 'N/A', 'Query'];
const ASSERTIONS = [
  { k: 'C', cls: 'c', label: 'Completeness' },
  { k: 'E', cls: 'e', label: 'Existence' },
  { k: 'A', cls: 'a', label: 'Accuracy' },
  { k: 'V', cls: 'v', label: 'Valuation' },
  { k: 'P', cls: 'p', label: 'Presentation' }
];
const SIGNOFF_ROLES = [
  { k: 'preparer', label: 'Preparer' },
  { k: 'reviewer', label: 'Reviewer' },
  { k: 'eqcr', label: 'EQCR' }
];

/* ---------------- global state ---------------- */
const STATE = {
  DATA: null,
  checklistByKey: {},
  libraryByKey: {},
  user: null,
  engagementId: null,
  engagement: null,
  engagements: [],
  checklists: {},   // key -> live checklistState doc
  readyKeys: new Set(),
  activity: [],
  unsubs: [],
  route: { page: 'overview' },
  ui: {
    collapsedSections: {},
    checklistFilter: {},          // key -> {q, status, showHidden}
    libTab: 'lib_area',
    libQuery: '',
    libAssertions: {},            // {C:true,...} — active filter toggles
    searchQuery: '',
    pendingLink: null
  }
};

/* ---------------- generic utilities ---------------- */
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function highlight(text, q) {
  const safe = escapeHtml(text);
  if (!q) return safe;
  try {
    const re = new RegExp('(' + escapeRegExp(escapeHtml(q)) + ')', 'ig');
    return safe.replace(re, '<mark>$1</mark>');
  } catch { return safe; }
}
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
function timeAgo(ts) {
  if (!ts) return 'just now';
  const d = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
  const diff = Math.round((Date.now() - d.getTime()) / 1000);
  if (diff < 10) return 'just now';
  if (diff < 60) return diff + 's ago';
  if (diff < 3600) return Math.round(diff / 60) + 'm ago';
  if (diff < 86400) return Math.round(diff / 3600) + 'h ago';
  return Math.round(diff / 86400) + 'd ago';
}
function fmtNum(n) {
  if (n === null || n === undefined || n === '' || isNaN(n)) return '—';
  return Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
}
function slug(s) { return String(s || 'engagement').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'engagement'; }
function csvEscape(v) { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function downloadBlob(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

/* ---------------- sync status pill ---------------- */
let syncResetTimer;
function noteWrite() {
  const pill = document.getElementById('saveStatus');
  if (!pill) return;
  pill.textContent = '● Saving…';
  pill.className = 'sync-pill syncing';
  clearTimeout(syncResetTimer);
  syncResetTimer = setTimeout(() => {
    pill.textContent = '● Synced';
    pill.className = 'sync-pill';
  }, 900);
}

/* ---------------- typing guard: avoid cursor-jump on live snapshots ---------------- */
let pendingRerender = false;
function isTypingInContent() {
  const el = document.activeElement;
  const content = document.getElementById('content');
  return !!(el && content && content.contains(el) && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type !== 'checkbox')));
}
function requestRender() {
  if (isTypingInContent()) { pendingRerender = true; return; }
  render();
}
document.addEventListener('focusout', () => {
  if (pendingRerender) { pendingRerender = false; setTimeout(render, 30); }
}, true);

/* ---------------- data-layer helpers over data.json + live Firestore state ---------------- */
function getChecklistDef(key) { return STATE.checklistByKey[key]; }
function getChecklistState(key) { return STATE.checklists[key] || emptyChecklistState(); }

function getSectionsFor(key) {
  const def = getChecklistDef(key);
  if (!def) return [];
  const live = getChecklistState(key);
  const customItems = live.customItems || {};
  const builtIn = def.sections.map((s, i) => ({
    sectionKey: 's' + i,
    label: s.label,
    items: (s.items || []).concat(customItems['s' + i] || [])
  }));
  const custom = (live.customSections || []).map(cs => ({
    sectionKey: cs.key,
    label: cs.label,
    items: customItems[cs.key] || [],
    custom: true
  }));
  return builtIn.concat(custom);
}
function allItemsFor(key) { return getSectionsFor(key).flatMap(s => s.items); }
function getItemState(key, itemId) {
  const live = getChecklistState(key);
  return (live.items && live.items[itemId]) || {};
}
function getItemStatus(key, itemId) { return getItemState(key, itemId).status || 'Not started'; }

function visibleItems(key, items, filter) {
  const live = getChecklistState(key);
  const f = filter || {};
  return items.filter(it => {
    const hidden = !!(live.hidden && live.hidden[it.id]);
    if (hidden && !f.showHidden) return false;
    if (f.status && f.status !== 'all' && getItemStatus(key, it.id) !== f.status) return false;
    if (f.q) {
      const st = getItemState(key, it.id);
      const hay = (it.text + ' ' + (it.reference || '') + ' ' + (it.tag || '') + ' ' + (st.remarks || '')).toLowerCase();
      if (!hay.includes(f.q.toLowerCase())) return false;
    }
    return true;
  });
}

function computeChecklistProgress(key) {
  const live = getChecklistState(key);
  const items = allItemsFor(key).filter(it => !(live.hidden && live.hidden[it.id]));
  const total = items.length;
  const done = items.filter(it => { const s = getItemStatus(key, it.id); return s === 'Done' || s === 'N/A'; }).length;
  const open = items.filter(it => getItemStatus(key, it.id) === 'Query').length;
  return { total, done, open, pct: total ? Math.round((done / total) * 100) : 0 };
}
function computePhaseProgress(phaseKey) {
  const phase = PHASES.find(p => p.key === phaseKey);
  let total = 0, done = 0, open = 0;
  phase.checklists.forEach(k => { const p = computeChecklistProgress(k); total += p.total; done += p.done; open += p.open; });
  return { total, done, open, pct: total ? Math.round((done / total) * 100) : 0 };
}
function checklistSignoffCount(key) {
  const so = getChecklistState(key).signoff || {};
  return SIGNOFF_ROLES.filter(r => so[r.k]).length;
}
function engagementTotals() {
  let total = 0, done = 0, open = 0;
  PHASE_CHECKLIST_KEYS.forEach(k => { const p = computeChecklistProgress(k); total += p.total; done += p.done; open += p.open; });
  return { total, done, open, pct: total ? Math.round((done / total) * 100) : 0 };
}
function allQueryItems() {
  const out = [];
  PHASE_CHECKLIST_KEYS.forEach(key => {
    allItemsFor(key).forEach(it => {
      if (getItemStatus(key, it.id) === 'Query') {
        out.push({ checklistKey: key, item: it, state: getItemState(key, it.id) });
      }
    });
  });
  return out;
}

/* ---------------- local optimistic mutation (instant UI, write follows) ---------------- */
function localSetItem(key, itemId, patch) {
  if (!STATE.checklists[key]) STATE.checklists[key] = emptyChecklistState();
  const cs = STATE.checklists[key];
  cs.items = cs.items || {};
  cs.items[itemId] = Object.assign({}, cs.items[itemId], patch);
}
function localSetCustomCol(key, itemId, col, val) {
  if (!STATE.checklists[key]) STATE.checklists[key] = emptyChecklistState();
  const cs = STATE.checklists[key];
  cs.items = cs.items || {};
  const cur = cs.items[itemId] || {};
  cs.items[itemId] = Object.assign({}, cur, { custom: Object.assign({}, cur.custom, { [col]: val }) });
}
function localToggleHidden(key, itemId, hidden) {
  if (!STATE.checklists[key]) STATE.checklists[key] = emptyChecklistState();
  const cs = STATE.checklists[key];
  cs.hidden = Object.assign({}, cs.hidden);
  if (hidden) cs.hidden[itemId] = true; else delete cs.hidden[itemId];
}
const pendingRemarksWrites = {}; // tk -> { timer, flush }
function scheduleRemarksWrite(key, itemId, val) {
  const tk = key + ':' + itemId;
  if (pendingRemarksWrites[tk]) clearTimeout(pendingRemarksWrites[tk].timer);
  const flush = () => {
    delete pendingRemarksWrites[tk];
    setItemField(STATE.engagementId, key, itemId, { remarks: val });
    noteWrite();
  };
  pendingRemarksWrites[tk] = { timer: setTimeout(flush, 550), flush };
}
function flushPendingWrites() {
  Object.values(pendingRemarksWrites).forEach(p => { clearTimeout(p.timer); p.flush(); });
}

/* ---------------- manual "sync now": flush pending edits + confirm round-trip ---------------- */
async function syncNow() {
  flushPendingWrites();
  clearTimeout(syncResetTimer);
  const pill = document.getElementById('saveStatus');
  if (pill) { pill.textContent = '● Syncing…'; pill.className = 'sync-pill syncing'; }
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000));
  try {
    await Promise.race([updateEngagementFields(STATE.engagementId, {}), timeout]);
    if (pill) { pill.textContent = '● Synced'; pill.className = 'sync-pill'; }
    toast('Synced');
  } catch {
    if (pill) { pill.textContent = '● Offline — will retry'; pill.className = 'sync-pill offline'; }
    toast('No connection right now — your edits are saved locally and will sync once you’re back online.');
  }
}

/* ---------------- routing ---------------- */
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const parts = h.split('/').filter(Boolean);
  if (!parts.length) return { page: 'overview' };
  if (parts[0] === 'phase') return { page: 'phase', phase: parts[1] };
  if (parts[0] === 'checklist') return { page: 'checklist', key: parts[1] };
  if (parts[0] === 'library') return { page: 'library', lib: parts[1] || 'lib_area' };
  return { page: parts[0] };
}
function navigateTo(hash) { location.hash = hash; }
window.addEventListener('hashchange', () => { STATE.route = parseHash(); render(); window.scrollTo(0, 0); });

/* ---------------- rail nav ---------------- */
function railNavHtml() {
  const r = STATE.route;
  const link = (href, icon, label, badge, badgeWarn, active) => `
    <li><button class="rail-link${active ? ' active' : ''}" data-act="goto" data-href="${href}">
      <span class="ic">${icon}</span><span class="lbl">${label}</span>
      ${badge !== undefined ? `<span class="badge${badgeWarn ? ' warn' : ''}">${badge}</span>` : ''}
    </button></li>`;
  let html = '<div class="rail-group-label">Overview</div><ul style="list-style:none;padding:0;margin:0;">';
  html += link('#/overview', '⌂', 'Overview', undefined, false, r.page === 'overview');
  html += '</ul><div class="rail-group-label">Audit Lifecycle</div><ul style="list-style:none;padding:0;margin:0;">';
  PHASES.forEach(p => {
    const prog = computePhaseProgress(p.key);
    const active = r.page === 'phase' && r.phase === p.key || (r.page === 'checklist' && p.checklists.includes(r.key));
    html += link('#/phase/' + p.key, p.icon, p.label, prog.pct + '%', false, active);
  });
  html += '</ul><div class="rail-group-label">Reference</div><ul style="list-style:none;padding:0;margin:0;">';
  html += link('#/library', '\u{1F4DA}', 'Procedure Library', undefined, false, r.page === 'library');
  html += '</ul><div class="rail-group-label">Oversight</div><ul style="list-style:none;padding:0;margin:0;">';
  const openCount = allQueryItems().length;
  html += link('#/coverage', '▦', 'Assertion Coverage', undefined, false, r.page === 'coverage');
  html += link('#/queries', '⚑', 'Query Log', openCount || 0, openCount > 0, r.page === 'queries');
  html += link('#/signoff', '✓', 'Sign-off Status', undefined, false, r.page === 'signoff');
  html += '</ul><div class="rail-group-label">Tools</div><ul style="list-style:none;padding:0;margin:0;">';
  html += link('#/search', '\u{1F50D}', 'Search', undefined, false, r.page === 'search');
  html += link('#/help', '?', 'Help', undefined, false, r.page === 'help');
  html += '</ul>';
  return html;
}
function renderRail() { document.getElementById('railNav').innerHTML = railNavHtml(); }
function renderEngagementBrand() {
  const eng = STATE.engagement || {};
  document.getElementById('engSwitcherName').textContent = eng.clientName || 'Untitled engagement';
}

/* ---------------- stage bar (breadcrumb + engagement chips) ---------------- */
function breadcrumbHtml() {
  const r = STATE.route;
  const parts = [['#/overview', 'Overview']];
  if (r.page === 'phase') {
    const phase = PHASES.find(p => p.key === r.phase);
    parts.push([null, phase ? phase.label : r.phase]);
  } else if (r.page === 'checklist') {
    const phase = PHASES.find(p => p.checklists.includes(r.key));
    if (phase) parts.push(['#/phase/' + phase.key, phase.label]);
    const def = getChecklistDef(r.key);
    parts.push([null, def ? def.title : r.key]);
  } else if (r.page === 'library') parts.push([null, 'Procedure Library']);
  else if (r.page === 'coverage') parts.push([null, 'Assertion Coverage']);
  else if (r.page === 'queries') parts.push([null, 'Query Log']);
  else if (r.page === 'signoff') parts.push([null, 'Sign-off Status']);
  else if (r.page === 'search') parts.push([null, 'Search']);
  else if (r.page === 'help') parts.push([null, 'Help']);
  return parts.map(([href, label], i) => (i > 0 ? '<span class="crumb-sep">/</span>' : '') +
    (href ? `<span class="crumb-link" data-act="goto" data-href="${href}">${escapeHtml(label)}</span>` : `<span>${escapeHtml(label)}</span>`)).join('');
}
function stageBarHtml() {
  const eng = STATE.engagement || {};
  const mat = eng.materiality;
  return `
    <div class="crumb">${breadcrumbHtml()}</div>
    <span class="chip">${escapeHtml(eng.clientName || 'Engagement')}</span>
    ${eng.fsPeriod ? `<span class="chip">${escapeHtml(eng.fsPeriod)}</span>` : ''}
    ${mat && mat.overall ? `<span class="chip gold">Materiality ${escapeHtml(mat.currency || '₹')}${fmtNum(mat.overall)}</span>` : ''}
  `;
}
function renderStageBar() { document.getElementById('stageBar').innerHTML = stageBarHtml(); }

/* ================================================================
   PAGE: OVERVIEW
   ================================================================ */
function phaseCardHtml(phase) {
  const prog = computePhaseProgress(phase.key);
  const signed = phase.checklists.reduce((n, k) => n + checklistSignoffCount(k), 0);
  const totalSignoffs = phase.checklists.length * SIGNOFF_ROLES.length;
  return `
    <div class="card phase-card" data-act="goto" data-href="#/phase/${phase.key}">
      <div class="phase-card-top"><span class="ic">${phase.icon}</span><span class="sub">${phase.checklists.length} checklist${phase.checklists.length > 1 ? 's' : ''}</span></div>
      <h3>${phase.label}</h3>
      <div class="progress-track"><div class="progress-fill" style="width:${prog.pct}%"></div></div>
      <div class="progress-label"><span>${prog.done}/${prog.total} items</span><span>${prog.pct}%</span></div>
      <div class="sub" style="margin-top:8px;">${signed}/${totalSignoffs} sign-offs${prog.open ? ` · ${prog.open} open quer${prog.open === 1 ? 'y' : 'ies'}` : ''}</div>
    </div>`;
}
function activityListHtml(limit) {
  const acts = (STATE.activity || []).slice(0, limit || 8);
  if (!acts.length) return '<div class="activity-empty">No activity yet on this engagement.</div>';
  return '<ul class="activity-list">' + acts.map(a => `
    <li><span class="a-dot"></span><span><span class="a-who">${escapeHtml(a.byName || 'Someone')}</span> ${escapeHtml(a.text || describeActivity(a))}</span><span class="a-when">${timeAgo(a.at)}</span></li>
  `).join('') + '</ul>';
}
function describeActivity(a) {
  if (a.type === 'signoff') return `${a.action === 'signed' ? 'signed' : 'un-signed'} as ${a.role} on ${a.checklist}`;
  if (a.type === 'link') return `linked a library procedure into ${a.checklist}`;
  return 'updated the engagement';
}
function overviewHtml() {
  const eng = STATE.engagement || {};
  const totals = engagementTotals();
  const mat = eng.materiality || {};
  return `
    <div class="section-heading" style="margin-top:0;">
      <h2>${escapeHtml(eng.clientName || 'Engagement')} — audit lifecycle</h2>
      <button class="see-all" data-act="edit-engagement">Edit details</button>
    </div>
    <div class="stat-row">
      <div class="stat-card accent"><div class="num">${totals.pct}%</div><div class="lbl">Overall progress</div></div>
      <div class="stat-card"><div class="num">${totals.done}/${totals.total}</div><div class="lbl">Items resolved</div></div>
      <div class="stat-card ${totals.open ? 'warn' : ''}"><div class="num">${totals.open}</div><div class="lbl">Open queries</div></div>
      <div class="stat-card"><div class="num">${fmtNum(mat.overall)}</div><div class="lbl">Overall materiality (${escapeHtml(mat.currency || '₹')})</div></div>
    </div>

    <div class="grid-cards">${PHASES.map(phaseCardHtml).join('')}</div>

    <div class="card" style="margin-bottom:22px;">
      <div class="section-heading" style="margin-top:0;">
        <h2>Materiality</h2>
        <button class="see-all" data-act="toggle-materiality-form">${mat.overall ? 'Recalculate' : 'Set up'}</button>
      </div>
      ${mat.overall ? `
        <div class="materiality-box">
          <div class="materiality-item"><div class="num">${escapeHtml(mat.currency || '₹')}${fmtNum(mat.overall)}</div><div class="lbl">Overall materiality (${escapeHtml(mat.benchmarkLabel || '')} × ${mat.overallPct}%)</div></div>
          <div class="materiality-item"><div class="num">${escapeHtml(mat.currency || '₹')}${fmtNum(mat.performance)}</div><div class="lbl">Performance materiality (${mat.perfPct}%)</div></div>
          <div class="materiality-item"><div class="num">${escapeHtml(mat.currency || '₹')}${fmtNum(mat.trivial)}</div><div class="lbl">Clearly trivial threshold (${mat.trivialPct}%)</div></div>
        </div>` : `<p class="sub" style="color:var(--ink-muted);font-size:13px;">Not set for this engagement yet — set a benchmark to compute overall / performance materiality and the trivial threshold.</p>`}
      <div id="materialityForm" style="display:none;">${materialityFormHtml(mat)}</div>
    </div>

    <div class="section-heading"><h2>Recent activity</h2></div>
    <div class="card">${activityListHtml(10)}</div>
  `;
}
function materialityFormHtml(mat) {
  return `
    <div class="materiality-form">
      <label>Currency<input type="text" id="matCurrency" value="${escapeHtml(mat.currency || '₹')}"></label>
      <label>Benchmark<select id="matBenchmark">
        ${['Profit before tax', 'Revenue', 'Total assets', 'Net worth', 'Total expenditure'].map(b => `<option ${mat.benchmarkLabel === b ? 'selected' : ''}>${b}</option>`).join('')}
      </select></label>
      <label>Benchmark value<input type="number" id="matValue" value="${mat.benchmarkValue || ''}" placeholder="e.g. 50000000"></label>
      <label>Overall %<input type="number" step="0.1" id="matOverallPct" value="${mat.overallPct ?? 5}"></label>
      <label>Performance %<input type="number" step="1" id="matPerfPct" value="${mat.perfPct ?? 70}"></label>
      <label>Trivial %<input type="number" step="1" id="matTrivialPct" value="${mat.trivialPct ?? 5}"></label>
    </div>
    <div style="margin-top:12px;"><button class="btn primary small" data-act="save-materiality">Save materiality</button></div>
  `;
}

/* ================================================================
   PAGE: PHASE (lists its checklists as cards)
   ================================================================ */
function checklistCardHtml(key) {
  const def = getChecklistDef(key);
  const prog = computeChecklistProgress(key);
  const signed = checklistSignoffCount(key);
  return `
    <div class="card phase-card" data-act="goto" data-href="#/checklist/${key}">
      <div class="phase-card-top"><h3>${escapeHtml(def.title)}</h3></div>
      <div class="sub">${def.description || ''}</div>
      <div class="progress-track"><div class="progress-fill" style="width:${prog.pct}%"></div></div>
      <div class="progress-label"><span>${prog.done}/${prog.total} items</span><span>${prog.pct}%</span></div>
      <div class="signoff-dots">${SIGNOFF_ROLES.map(r => `<div class="so-dot${(getChecklistState(key).signoff || {})[r.k] ? ' signed' : ''}" title="${r.label}">${r.label[0]}</div>`).join('')}</div>
      ${prog.open ? `<div class="sub" style="margin-top:8px;color:var(--st-query);">${prog.open} open quer${prog.open === 1 ? 'y' : 'ies'}</div>` : ''}
    </div>`;
}
function phaseHtml(phaseKey) {
  const phase = PHASES.find(p => p.key === phaseKey);
  if (!phase) return '<div class="empty-state">Unknown phase.</div>';
  return `
    <div class="section-heading" style="margin-top:0;"><h2>${phase.icon} ${phase.label}</h2></div>
    <div class="grid-cards">${phase.checklists.map(checklistCardHtml).join('')}</div>
  `;
}

/* ================================================================
   PAGE: CHECKLIST WORKSPACE
   ================================================================ */
function assertionRowHtml(assertions) {
  return `<div class="assertion-row">${ASSERTIONS.map(a => `<div class="as-chip ${a.cls}${assertions[a.k] ? ' on' : ''}" title="${a.label}${assertions[a.k] ? ' — tested' : ' — not tested'}">${a.k}</div>`).join('')}</div>`;
}
function itemRowHtml(key, it, filter) {
  const state = getItemState(key, it.id);
  const status = state.status || 'Not started';
  const live = getChecklistState(key);
  const hidden = !!(live.hidden && live.hidden[it.id]);
  const customCols = live.customColumns || [];
  const q = filter && filter.q;
  return `
  <div class="item-row" data-item="${escapeHtml(it.id)}" data-status="${escapeHtml(status)}" style="${hidden ? 'opacity:.45' : ''}">
    <div class="item-no mono">${escapeHtml(it.no || '')}</div>
    <div class="item-body">
      <div class="item-text">
        ${it.tag ? `<span class="item-tag">${escapeHtml(it.tag)}</span>` : ''}
        ${it.sourceLibraryId ? `<span class="item-tag" style="color:var(--gold);background:var(--gold-soft)">From Library</span>` : ''}
        ${highlight(it.text, q)}
      </div>
      ${it.reference ? `<div class="item-ref">${highlight(it.reference, q)}</div>` : ''}
      ${it.assertions ? assertionRowHtml(it.assertions) : ''}
      <div class="item-controls">
        <select class="status-select" data-act="set-status" data-item="${escapeHtml(it.id)}" data-v="${status}">
          ${STATUS_OPTIONS.map(s => `<option value="${s}" ${s === status ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
        <textarea class="remarks-input" rows="1" data-act="remarks" data-item="${escapeHtml(it.id)}" placeholder="Remarks / working note…">${escapeHtml(state.remarks || '')}</textarea>
        ${customCols.map(c => `<input class="custom-col-input" data-act="custom-col" data-item="${escapeHtml(it.id)}" data-col="${escapeHtml(c.key)}" value="${escapeHtml((state.custom && state.custom[c.key]) || '')}" placeholder="${escapeHtml(c.label)}">`).join('')}
        ${state.updatedByName ? `<span class="item-meta-chip">${escapeHtml(state.updatedByName)} · ${timeAgo(state.updatedAt)}</span>` : ''}
        <button class="item-hide-btn" data-act="toggle-hide" data-item="${escapeHtml(it.id)}" title="${hidden ? 'Unhide' : 'Hide'}">${hidden ? '◎' : '⊘'}</button>
      </div>
    </div>
  </div>`;
}
function sectionBlockHtml(key, section, filter) {
  const items = visibleItems(key, section.items, filter);
  const collapsed = !!STATE.ui.collapsedSections[key + ':' + section.sectionKey];
  if (filter.q && items.length === 0) return '';
  return `
  <div class="section-block${collapsed ? ' collapsed' : ''}">
    <div class="section-head" data-act="toggle-section" data-section="${key}:${section.sectionKey}">
      <span class="caret">▼</span><h3>${escapeHtml(section.label)}</h3><span class="count">${items.length}</span>
      <select class="status-select" data-act="bulk-section" data-section-key="${section.sectionKey}" title="Set all in this section to…" onclick="event.stopPropagation()">
        <option value="">Set all to…</option>
        ${STATUS_OPTIONS.map(s => `<option value="${s}">${s}</option>`).join('')}
      </select>
    </div>
    ${items.map(it => itemRowHtml(key, it, filter)).join('') || '<div class="empty-state">No items match the current filter.</div>'}
  </div>`;
}
function checklistSectionsHtml(key) {
  const filter = STATE.ui.checklistFilter[key] || {};
  return getSectionsFor(key).map(s => sectionBlockHtml(key, s, filter)).join('') || '<div class="empty-state">No sections.</div>';
}
function checklistHtml(key) {
  const def = getChecklistDef(key);
  if (!def) return '<div class="empty-state">Checklist not found.</div>';
  const so = getChecklistState(key).signoff || {};
  const filter = STATE.ui.checklistFilter[key] || {};
  return `
    <div class="section-heading" style="margin-top:0;">
      <h2>${escapeHtml(def.title)}</h2>
      <div style="display:flex;gap:8px;">
        <button class="btn small" data-act="add-section">+ Section</button>
        <button class="btn small" data-act="add-column">+ Column</button>
        <button class="btn small" data-act="export-csv">⤓ Export CSV</button>
        <button class="btn small" data-act="clear-hidden">◎ Unhide all</button>
        <button class="btn small danger" data-act="reset-checklist">⟲ Reset checklist</button>
      </div>
    </div>
    ${def.description ? `<p class="sub" style="color:var(--ink-muted);margin-bottom:16px;">${escapeHtml(def.description)}</p>` : ''}

    <div class="signoff-panel">
      ${SIGNOFF_ROLES.map(r => {
        const s = so[r.k];
        return `<div class="signoff-card${s ? ' signed' : ''}" data-act="signoff" data-role="${r.k}">
          <div class="role">${r.label}</div>
          <div class="who">${s ? escapeHtml(s.byName || 'Signed') : 'Not signed'}</div>
          <div class="when">${s ? timeAgo(s.at) : 'Click to sign as yourself'}</div>
        </div>`;
      }).join('')}
    </div>

    <div class="toolbar">
      <input type="text" placeholder="Filter items or remarks…" data-act="filter-q" value="${escapeHtml(filter.q || '')}">
      <select data-act="filter-status">
        <option value="all">All statuses</option>
        ${STATUS_OPTIONS.map(s => `<option value="${s}" ${filter.status === s ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
      <label style="font-size:12.5px;display:flex;align-items:center;gap:5px;">
        <input type="checkbox" data-act="filter-hidden" ${filter.showHidden ? 'checked' : ''}> Show hidden
      </label>
      <span class="spacer"></span>
      <button class="btn small" data-act="add-item" data-section-key="s0">+ Item to first section</button>
    </div>

    <div id="checklistList">${checklistSectionsHtml(key)}</div>
  `;
}

/* ================================================================
   PAGE: PROCEDURE LIBRARY
   ================================================================ */
function libItemCardHtml(libKey, sectionLabel, it) {
  const q = STATE.ui.libQuery;
  const fsa = it.meta && it.meta['FSA affected'];
  return `
  <div class="item-row" style="grid-template-columns:1fr;">
    <div class="item-body">
      <div class="item-text">${highlight(it.text, q)}</div>
      ${it.reference ? `<div class="item-ref">${highlight(it.reference, q)}</div>` : ''}
      ${fsa ? `<div class="item-meta-chip" style="margin-top:5px;">FS areas: ${escapeHtml(fsa)}</div>` : ''}
      ${it.assertions ? assertionRowHtml(it.assertions) : ''}
      <div class="item-controls">
        <button class="item-link-btn" data-act="link-library" data-lib="${libKey}" data-item="${escapeHtml(it.id)}" data-section="${escapeHtml(sectionLabel)}">↪ Link to engagement checklist</button>
      </div>
    </div>
  </div>`;
}
function libraryResultsHtml() {
  const libKey = STATE.ui.libTab;
  const def = STATE.libraryByKey[libKey];
  if (!def) return '<div class="empty-state">Library not found.</div>';
  const q = (STATE.ui.libQuery || '').toLowerCase();
  const activeAssertions = ASSERTIONS.filter(a => STATE.ui.libAssertions[a.k]).map(a => a.k);
  let anyResults = false;
  const html = def.sections.map(s => {
    const items = s.items.filter(it => {
      if (q) {
        const hay = (it.text + ' ' + (it.reference || '') + ' ' + ((it.meta && it.meta['FSA affected']) || '')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (activeAssertions.length) {
        if (!it.assertions) return false;
        if (!activeAssertions.every(k => it.assertions[k])) return false;
      }
      return true;
    });
    if (!items.length) return '';
    anyResults = true;
    const collapsed = !!STATE.ui.collapsedSections['lib:' + libKey + ':' + s.label];
    return `
      <div class="section-block${collapsed ? ' collapsed' : ''}">
        <div class="section-head" data-act="toggle-section" data-section="lib:${libKey}:${escapeHtml(s.label)}">
          <span class="caret">▼</span><h3>${escapeHtml(s.label)}</h3><span class="count">${items.length}</span>
        </div>
        ${items.map(it => libItemCardHtml(libKey, s.label, it)).join('')}
      </div>`;
  }).join('');
  return anyResults ? html : '<div class="empty-state">No procedures match this search / assertion filter.</div>';
}
function libraryHtml() {
  STATE.ui.libTab = STATE.route.lib || STATE.ui.libTab || 'lib_area';
  return `
    <div class="section-heading" style="margin-top:0;"><h2>Procedure Library</h2></div>
    <p class="sub" style="color:var(--ink-muted);margin-bottom:14px;">Reference procedures from the APT library, organised by FS area, risk, residual risk and opening-balance testing. Link any procedure into this engagement's Execution or Substantive Procedures checklist to make it a working item.</p>
    <div class="lib-tabs">
      ${LIBRARY_DEFS.map(l => `<button class="lib-tab${STATE.ui.libTab === l.key ? ' active' : ''}" data-act="lib-tab" data-lib="${l.key}">${l.label}</button>`).join('')}
    </div>
    <div class="toolbar">
      <input type="text" id="libSearchInput" placeholder="Search procedures…" value="${escapeHtml(STATE.ui.libQuery || '')}">
      <div class="assertion-filter">
        ${ASSERTIONS.map(a => `<button class="as-toggle${STATE.ui.libAssertions[a.k] ? ' on ' + a.cls : ''}" data-act="lib-assertion-toggle" data-k="${a.k}" title="${a.label}">${a.k}</button>`).join('')}
      </div>
    </div>
    <div id="libraryResults">${libraryResultsHtml()}</div>
  `;
}

/* ---------------- link-to-engagement modal ---------------- */
function findLibraryItem(libKey, itemId) {
  const def = STATE.libraryByKey[libKey];
  for (const s of def.sections) { const it = s.items.find(x => x.id === itemId); if (it) return it; }
  return null;
}
function openLinkModal(libKey, itemId, sectionLabel) {
  const item = findLibraryItem(libKey, itemId);
  if (!item) return;
  STATE.ui.pendingLink = { libKey, item, sectionLabel };
  const backdrop = document.createElement('div');
  backdrop.className = 'link-modal-backdrop';
  backdrop.id = 'linkModalBackdrop';
  const defExec = getChecklistDef('execution');
  const sectionsHtml = (checklistKey) => getSectionsFor(checklistKey).map(s => `<option value="${s.sectionKey}">${escapeHtml(s.label)}</option>`).join('');
  backdrop.innerHTML = `
    <div class="link-modal">
      <h3>Link procedure into engagement</h3>
      <p>${escapeHtml(item.text.slice(0, 140))}${item.text.length > 140 ? '…' : ''}</p>
      <label>Target checklist
        <select id="linkTargetChecklist">
          ${LINKABLE_CHECKLISTS.map(k => `<option value="${k}">${escapeHtml(getChecklistDef(k).title)}</option>`).join('')}
        </select>
      </label>
      <label>Target section
        <select id="linkTargetSection">${sectionsHtml(LINKABLE_CHECKLISTS[0])}</select>
      </label>
      <div class="actions">
        <button class="btn" id="linkCancelBtn">Cancel</button>
        <button class="btn primary" id="linkConfirmBtn">Link procedure</button>
      </div>
    </div>`;
  document.body.appendChild(backdrop);
  const sel = backdrop.querySelector('#linkTargetChecklist');
  const secSel = backdrop.querySelector('#linkTargetSection');
  sel.addEventListener('change', () => { secSel.innerHTML = sectionsHtml(sel.value); });
  backdrop.querySelector('#linkCancelBtn').addEventListener('click', closeLinkModal);
  backdrop.addEventListener('click', e => { if (e.target === backdrop) closeLinkModal(); });
  backdrop.querySelector('#linkConfirmBtn').addEventListener('click', () => {
    const targetChecklist = sel.value, targetSection = secSel.value;
    linkLibraryProcedure(STATE.engagementId, targetChecklist, targetSection, item, sectionLabel, libKey);
    logActivity(STATE.engagementId, { type: 'link', checklist: targetChecklist });
    noteWrite();
    toast('Linked into ' + getChecklistDef(targetChecklist).title);
    closeLinkModal();
  });
}
function closeLinkModal() {
  const el = document.getElementById('linkModalBackdrop');
  if (el) el.remove();
  STATE.ui.pendingLink = null;
}

/* ================================================================
   PAGE: ASSERTION COVERAGE MATRIX
   ================================================================ */
function heatBucket(n) {
  if (n <= 0) return 0;
  if (n <= 3) return 1;
  if (n <= 7) return 2;
  if (n <= 12) return 3;
  if (n <= 20) return 4;
  return 5;
}
function coverageHtml() {
  const areaDef = STATE.libraryByKey['lib_area'];
  if (!areaDef) return '<div class="empty-state">Library not loaded.</div>';
  // linked counts: how many procedures from each FS-area section have been pulled into this engagement
  const linkedBySection = {};
  LINKABLE_CHECKLISTS.forEach(key => {
    allItemsFor(key).forEach(it => {
      if (it.sourceLibraryKey === 'lib_area' && it.sourceSectionLabel) {
        linkedBySection[it.sourceSectionLabel] = (linkedBySection[it.sourceSectionLabel] || 0) + 1;
      }
    });
  });
  const rows = areaDef.sections.map(s => {
    const counts = { C: 0, E: 0, A: 0, V: 0, P: 0 };
    s.items.forEach(it => { if (it.assertions) ASSERTIONS.forEach(a => { if (it.assertions[a.k]) counts[a.k]++; }); });
    return { label: s.label, counts, linked: linkedBySection[s.label] || 0 };
  });
  return `
    <div class="section-heading" style="margin-top:0;"><h2>Assertion Coverage — Procedure Library by FS Area</h2></div>
    <p class="sub" style="color:var(--ink-muted);margin-bottom:14px;">How many library procedures test each assertion, per FS area — use this to spot gaps in the reference library. The "Linked" column counts procedures actually pulled into this engagement's Execution / Substantive Procedures checklists.</p>
    <div class="coverage-wrap">
      <table class="coverage">
        <thead><tr><th class="row-label">FS Area</th>${ASSERTIONS.map(a => `<th title="${a.label}">${a.k}</th>`).join('')}<th>Linked</th></tr></thead>
        <tbody>
          ${rows.map(r => `<tr>
            <td class="row-label">${escapeHtml(r.label)}</td>
            ${ASSERTIONS.map(a => { const n = r.counts[a.k]; const b = heatBucket(n); return `<td class="heat-cell heat-${b}">${n || ''}</td>`; }).join('')}
            <td class="heat-cell heat-${r.linked ? Math.min(5, Math.ceil(r.linked / 2) + 1) : 0}">${r.linked || ''}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="legend-row">
      <span>Fewer procedures</span>
      ${[0, 1, 2, 3, 4, 5].map(b => `<span class="legend-swatch heat-${b}"></span>`).join('')}
      <span>More procedures</span>
    </div>
  `;
}

/* ================================================================
   PAGE: QUERY LOG
   ================================================================ */
function queriesListHtml() {
  const queries = allQueryItems();
  if (!queries.length) return '<div class="empty-state">No open queries — nothing flagged for follow-up right now.</div>';
  return queries.map(q => `
    <div class="query-item">
      <div class="query-top">
        <span class="query-source" data-act="goto" data-href="#/checklist/${q.checklistKey}">${escapeHtml(getChecklistDef(q.checklistKey).title)}</span>
        <button class="btn small" data-act="resolve-query" data-checklist="${q.checklistKey}" data-item="${escapeHtml(q.item.id)}">Mark resolved</button>
      </div>
      <div class="query-text">${escapeHtml(q.item.text)}</div>
      ${q.state.remarks ? `<div class="query-remark">"${escapeHtml(q.state.remarks)}"</div>` : ''}
    </div>
  `).join('');
}
function queriesHtml() {
  return `
    <div class="section-heading" style="margin-top:0;"><h2>Open Queries</h2></div>
    <p class="sub" style="color:var(--ink-muted);margin-bottom:14px;">Every checklist item currently marked "Query" across the engagement, in one place, so nothing waits on a reviewer unnoticed.</p>
    <div id="queriesList">${queriesListHtml()}</div>
  `;
}

/* ================================================================
   PAGE: SIGN-OFF STATUS
   ================================================================ */
function signoffStatusHtml() {
  return `
    <div class="section-heading" style="margin-top:0;"><h2>Sign-off Status</h2></div>
    <p class="sub" style="color:var(--ink-muted);margin-bottom:14px;">A lightweight review trail per checklist — not a substitute for the firm's formal EQCR process, but enough for the team to see at a glance who has prepared, reviewed and quality-checked each phase.</p>
    <table class="signoff-table">
      <thead><tr><th>Checklist</th>${SIGNOFF_ROLES.map(r => `<th>${r.label}</th>`).join('')}</tr></thead>
      <tbody>
        ${PHASE_CHECKLIST_KEYS.map(key => {
          const def = getChecklistDef(key);
          const so = getChecklistState(key).signoff || {};
          return `<tr>
            <td>${escapeHtml(def.title)}</td>
            ${SIGNOFF_ROLES.map(r => {
              const s = so[r.k];
              return `<td><button class="signoff-cell-btn${s ? ' signed' : ''}" data-act="signoff-table" data-checklist="${key}" data-role="${r.k}">${s ? escapeHtml(s.byName || 'Signed') : 'Sign'}</button></td>`;
            }).join('')}
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  `;
}

/* ================================================================
   PAGE: SEARCH
   ================================================================ */
function searchResultsHtml() {
  const q = (STATE.ui.searchQuery || '').trim();
  if (!q) return '<div class="empty-state">Type at least 2 characters to search across every checklist and the procedure library.</div>';
  if (q.length < 2) return '<div class="empty-state">Keep typing…</div>';
  const ql = q.toLowerCase();
  const results = [];
  PHASE_CHECKLIST_KEYS.forEach(key => {
    allItemsFor(key).forEach(it => {
      const hay = (it.text + ' ' + (it.reference || '')).toLowerCase();
      if (hay.includes(ql)) results.push({ src: getChecklistDef(key).title, text: it.text, href: '#/checklist/' + key });
    });
  });
  LIBRARY_DEFS.forEach(l => {
    STATE.libraryByKey[l.key].sections.forEach(s => {
      s.items.forEach(it => {
        const hay = (it.text + ' ' + (it.reference || '')).toLowerCase();
        if (hay.includes(ql)) results.push({ src: l.label, text: it.text, href: '#/library/' + l.key });
      });
    });
  });
  if (!results.length) return '<div class="empty-state">No matches.</div>';
  return results.slice(0, 100).map(r => `
    <div class="search-result" data-act="goto" data-href="${r.href}">
      <div class="src">${escapeHtml(r.src)}</div>
      <div>${highlight(r.text, q)}</div>
    </div>`).join('') + (results.length > 100 ? `<div class="sub" style="color:var(--ink-muted);margin-top:8px;">${results.length - 100} more matches not shown — refine your search.</div>` : '');
}
function searchHtml() {
  return `
    <div class="section-heading" style="margin-top:0;"><h2>Search everything</h2></div>
    <div class="toolbar"><input type="search" id="globalSearchInput" placeholder="Search checklist items, references, procedure library…" value="${escapeHtml(STATE.ui.searchQuery || '')}" style="min-width:340px;"></div>
    <div id="searchResults">${searchResultsHtml()}</div>
  `;
}

/* ================================================================
   PAGE: HELP
   ================================================================ */
function helpHtml() {
  return `
    <div class="section-heading" style="margin-top:0;"><h2>Help</h2></div>
    <div class="help-copy card">
      <p>Audit Workspace turns the APT checklist and the FS-area / risk / OBT procedure library into one shared, live-synced file per engagement. Everyone signed in with a firm account sees the same data, in real time.</p>
      <h3>Lifecycle</h3>
      <p>The left rail follows the actual audit lifecycle — <strong>Pre-Engagement</strong> (appointment formalities, permanent file index), <strong>Planning</strong>, <strong>Execution</strong> (the Stage III/IV checklist plus substantive procedures), and <strong>Completion</strong> (EP/EQCR sign-offs, balance confirmations, closing formalities). Open a phase to see its checklists, and a checklist to work through its items.</p>
      <h3>Status &amp; queries</h3>
      <p>Every item carries one status: <code>Not started</code>, <code>In Progress</code>, <code>Done</code>, <code>N/A</code>, or <code>Query</code>. Mark an item <code>Query</code> to flag it for follow-up — it will show up automatically in the Query Log until resolved.</p>
      <h3>Procedure Library &amp; assertion coverage</h3>
      <p>Browse reference procedures by FS area, risk, residual risk or opening-balance testing. Each carries the assertions it tests (Completeness, Existence, Accuracy, Valuation, Presentation). Use <em>Link to engagement checklist</em> to pull a procedure into Execution or Substantive Procedures as a working item — linked items keep their assertions, which feed the Assertion Coverage matrix.</p>
      <h3>Sign-off</h3>
      <p>Each checklist has its own Preparer / Reviewer / EQCR sign-off, independent of individual item status — click a card (or the Sign-off Status page) to sign as yourself.</p>
      <h3>Data &amp; sync</h3>
      <p>Data is stored in Firebase (Auth + Firestore) under this engagement's document. ${IS_LOCAL_DEV ? 'This session is running against the local Firebase Emulator Suite.' : 'Changes sync to every teammate within moments; you can keep working offline and it will catch up once you’re back online.'}</p>
    </div>
  `;
}

/* ================================================================
   MASTER RENDER
   ================================================================ */
function render() {
  if (!STATE.engagementId) return;
  renderRail();
  renderStageBar();
  renderEngagementBrand();
  const el = document.getElementById('content');
  const r = STATE.route;
  if (r.page === 'phase') el.innerHTML = phaseHtml(r.phase);
  else if (r.page === 'checklist') el.innerHTML = checklistHtml(r.key);
  else if (r.page === 'library') el.innerHTML = libraryHtml();
  else if (r.page === 'coverage') el.innerHTML = coverageHtml();
  else if (r.page === 'queries') el.innerHTML = queriesHtml();
  else if (r.page === 'signoff') el.innerHTML = signoffStatusHtml();
  else if (r.page === 'search') el.innerHTML = searchHtml();
  else if (r.page === 'help') el.innerHTML = helpHtml();
  else el.innerHTML = overviewHtml();
}
function rerenderList() {
  const r = STATE.route;
  if (r.page === 'checklist') { const el = document.getElementById('checklistList'); if (el) el.innerHTML = checklistSectionsHtml(r.key); }
  else if (r.page === 'library') { const el = document.getElementById('libraryResults'); if (el) el.innerHTML = libraryResultsHtml(); }
  else if (r.page === 'queries') { const el = document.getElementById('queriesList'); if (el) el.innerHTML = queriesListHtml(); }
}
const rerenderListDebounced = debounce(rerenderList, 180);
function updateSearchResults() { const el = document.getElementById('searchResults'); if (el) el.innerHTML = searchResultsHtml(); }
const updateSearchDebounced = debounce(updateSearchResults, 150);

/* ================================================================
   ENGAGEMENT FLOWS
   ================================================================ */
function editEngagementDetailsFlow() {
  const eng = STATE.engagement || {};
  const clientName = prompt('Client name:', eng.clientName || '');
  if (clientName === null) return;
  const fsPeriod = prompt('Financial statement period (e.g. FY 2025-26):', eng.fsPeriod || '');
  if (fsPeriod === null) return;
  const industry = prompt('Industry (optional):', eng.industry || '');
  updateEngagementFields(STATE.engagementId, { clientName, fsPeriod, industry: industry || '' });
  noteWrite();
}
function saveMaterialityFlow() {
  const currency = document.getElementById('matCurrency').value || '₹';
  const benchmarkLabel = document.getElementById('matBenchmark').value;
  const benchmarkValue = Number(document.getElementById('matValue').value) || 0;
  const overallPct = Number(document.getElementById('matOverallPct').value) || 0;
  const perfPct = Number(document.getElementById('matPerfPct').value) || 0;
  const trivialPct = Number(document.getElementById('matTrivialPct').value) || 0;
  const overall = benchmarkValue * overallPct / 100;
  const performance = overall * perfPct / 100;
  const trivial = overall * trivialPct / 100;
  updateEngagementFields(STATE.engagementId, {
    materiality: { currency, benchmarkLabel, benchmarkValue, overallPct, perfPct, trivialPct, overall, performance, trivial }
  });
  logActivity(STATE.engagementId, { type: 'materiality', text: 'updated materiality' });
  noteWrite();
  toast('Materiality saved');
}

/* ---------------- CSV export ---------------- */
function exportChecklistCsv(key) {
  const def = getChecklistDef(key);
  const rows = [['No', 'Tag', 'Text', 'Reference', 'Status', 'Remarks']];
  allItemsFor(key).forEach(it => {
    const st = getItemState(key, it.id);
    rows.push([it.no || '', it.tag || '', it.text || '', (it.reference || '').replace(/\n/g, ' '), st.status || 'Not started', st.remarks || '']);
  });
  const csv = rows.map(r => r.map(csvEscape).join(',')).join('\r\n');
  downloadBlob(csv, `${key}-${slug((STATE.engagement || {}).clientName)}.csv`, 'text/csv');
}

/* ================================================================
   DELEGATED EVENT HANDLING
   ================================================================ */
function onContentClick(e) {
  const gotoEl = e.target.closest('[data-act="goto"]');
  if (gotoEl) { navigateTo(gotoEl.dataset.href); return; }

  const secHead = e.target.closest('[data-act="toggle-section"]');
  if (secHead && !e.target.closest('select')) {
    const block = secHead.closest('.section-block');
    const key = secHead.dataset.section;
    const collapsed = block.classList.toggle('collapsed');
    STATE.ui.collapsedSections[key] = collapsed;
    return;
  }
  const hideBtn = e.target.closest('[data-act="toggle-hide"]');
  if (hideBtn) {
    const key = STATE.route.key; const itemId = hideBtn.dataset.item;
    const live = getChecklistState(key);
    const hidden = !!(live.hidden && live.hidden[itemId]);
    localToggleHidden(key, itemId, !hidden);
    if (hidden) unhideItem(STATE.engagementId, key, itemId); else hideItem(STATE.engagementId, key, itemId);
    noteWrite();
    rerenderList();
    return;
  }
  const soCard = e.target.closest('[data-act="signoff"]');
  if (soCard) {
    const key = STATE.route.key; const role = soCard.dataset.role;
    const signed = soCard.classList.contains('signed');
    setSignoff(STATE.engagementId, key, role, !signed);
    logActivity(STATE.engagementId, { type: 'signoff', checklist: key, role, action: signed ? 'unsigned' : 'signed' });
    noteWrite();
    return;
  }
  const soTableBtn = e.target.closest('[data-act="signoff-table"]');
  if (soTableBtn) {
    const key = soTableBtn.dataset.checklist; const role = soTableBtn.dataset.role;
    const signed = soTableBtn.classList.contains('signed');
    setSignoff(STATE.engagementId, key, role, !signed);
    logActivity(STATE.engagementId, { type: 'signoff', checklist: key, role, action: signed ? 'unsigned' : 'signed' });
    noteWrite();
    return;
  }
  if (e.target.closest('[data-act="add-section"]')) {
    const key = STATE.route.key;
    const label = prompt('New section name:');
    if (label) addCustomSection(STATE.engagementId, key, { key: 'cs-' + Date.now(), label });
    return;
  }
  if (e.target.closest('[data-act="add-column"]')) {
    const key = STATE.route.key;
    const label = prompt('New column name (e.g. "Workpaper Ref"):');
    if (label) addCustomColumn(STATE.engagementId, key, { key: 'col-' + Date.now(), label });
    return;
  }
  const addItemBtn = e.target.closest('[data-act="add-item"]');
  if (addItemBtn) {
    const key = STATE.route.key;
    const text = prompt('New checklist item text:');
    if (text) addCustomItem(STATE.engagementId, key, addItemBtn.dataset.sectionKey, {
      id: 'custom-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), no: '', tag: 'Custom', text, reference: ''
    });
    return;
  }
  if (e.target.closest('[data-act="export-csv"]')) { exportChecklistCsv(STATE.route.key); return; }
  if (e.target.closest('[data-act="clear-hidden"]')) {
    const key = STATE.route.key;
    if (getChecklistState(key).hidden && Object.keys(getChecklistState(key).hidden).length) {
      fbClearHidden(STATE.engagementId, key);
      const cs = STATE.checklists[key]; if (cs) cs.hidden = {};
      noteWrite(); rerenderList();
    } else toast('No hidden items on this checklist.');
    return;
  }
  if (e.target.closest('[data-act="reset-checklist"]')) {
    const key = STATE.route.key;
    if (confirm(`Reset "${getChecklistDef(key).title}"? This clears every status, remark and custom item on this checklist for everyone on the engagement.`)) {
      fbResetChecklist(STATE.engagementId, key);
      STATE.checklists[key] = emptyChecklistState();
      logActivity(STATE.engagementId, { type: 'reset', checklist: key, text: `reset the ${getChecklistDef(key).title} checklist` });
      noteWrite(); render();
    }
    return;
  }
  if (e.target.closest('[data-act="edit-engagement"]')) { editEngagementDetailsFlow(); return; }
  if (e.target.closest('[data-act="toggle-materiality-form"]')) {
    const f = document.getElementById('materialityForm');
    if (f) f.style.display = f.style.display === 'none' ? 'block' : 'none';
    return;
  }
  if (e.target.closest('[data-act="save-materiality"]')) { saveMaterialityFlow(); return; }
  const libTabBtn = e.target.closest('[data-act="lib-tab"]');
  if (libTabBtn) { STATE.ui.libTab = libTabBtn.dataset.lib; render(); return; }
  const asToggle = e.target.closest('[data-act="lib-assertion-toggle"]');
  if (asToggle) { const k = asToggle.dataset.k; STATE.ui.libAssertions[k] = !STATE.ui.libAssertions[k]; asToggle.classList.toggle('on'); rerenderList(); return; }
  const linkBtn = e.target.closest('[data-act="link-library"]');
  if (linkBtn) { openLinkModal(linkBtn.dataset.lib, linkBtn.dataset.item, linkBtn.dataset.section); return; }
  const resolveBtn = e.target.closest('[data-act="resolve-query"]');
  if (resolveBtn) {
    const key = resolveBtn.dataset.checklist; const itemId = resolveBtn.dataset.item;
    localSetItem(key, itemId, { status: 'Done' });
    setItemField(STATE.engagementId, key, itemId, { status: 'Done' });
    noteWrite(); rerenderList();
    return;
  }
}
function onContentChange(e) {
  const t = e.target;
  if (t.matches('[data-act="set-status"]')) {
    const key = STATE.route.key; const itemId = t.dataset.item; const val = t.value;
    t.dataset.v = val;
    const row = t.closest('.item-row'); if (row) row.dataset.status = val;
    localSetItem(key, itemId, { status: val });
    setItemField(STATE.engagementId, key, itemId, { status: val });
    noteWrite();
    renderRail();
    return;
  }
  if (t.matches('[data-act="custom-col"]')) {
    const key = STATE.route.key; const itemId = t.dataset.item; const col = t.dataset.col; const val = t.value;
    localSetCustomCol(key, itemId, col, val);
    setCustomColumnValue(STATE.engagementId, key, itemId, col, val);
    noteWrite();
    return;
  }
  if (t.matches('[data-act="filter-status"]')) {
    const key = STATE.route.key;
    STATE.ui.checklistFilter[key] = Object.assign({}, STATE.ui.checklistFilter[key], { status: t.value });
    rerenderList();
    return;
  }
  if (t.matches('[data-act="filter-hidden"]')) {
    const key = STATE.route.key;
    STATE.ui.checklistFilter[key] = Object.assign({}, STATE.ui.checklistFilter[key], { showHidden: t.checked });
    rerenderList();
    return;
  }
  if (t.matches('[data-act="bulk-section"]')) {
    const key = STATE.route.key; const status = t.value; if (!status) return;
    const section = getSectionsFor(key).find(s => s.sectionKey === t.dataset.sectionKey);
    if (!section) return;
    const filter = STATE.ui.checklistFilter[key] || {};
    const ids = visibleItems(key, section.items, filter).map(i => i.id);
    ids.forEach(id => localSetItem(key, id, { status }));
    bulkSetStatus(STATE.engagementId, key, ids, status);
    noteWrite(); t.value = ''; rerenderList();
    return;
  }
}
function onContentInput(e) {
  const t = e.target;
  if (t.matches('[data-act="remarks"]')) {
    const key = STATE.route.key; const itemId = t.dataset.item; const val = t.value;
    localSetItem(key, itemId, { remarks: val });
    scheduleRemarksWrite(key, itemId, val);
    return;
  }
  if (t.matches('[data-act="filter-q"]')) {
    const key = STATE.route.key;
    STATE.ui.checklistFilter[key] = Object.assign({}, STATE.ui.checklistFilter[key], { q: t.value });
    rerenderListDebounced();
    return;
  }
  if (t.id === 'libSearchInput') { STATE.ui.libQuery = t.value; rerenderListDebounced(); return; }
  if (t.id === 'globalSearchInput') { STATE.ui.searchQuery = t.value; updateSearchDebounced(); return; }
}

/* ================================================================
   AUTH + ENGAGEMENT GATE
   ================================================================ */
let authMode = 'signin';
function showScreen(id) {
  ['authScreen', 'engagementGate', 'app'].forEach(s => { document.getElementById(s).style.display = s === id ? (s === 'app' ? 'grid' : 'flex') : 'none'; });
}
function friendlyAuthError(err) {
  const code = err && err.code || '';
  if (code.includes('email-already-in-use')) return 'That email already has an account — try signing in instead.';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) return 'Incorrect email or password.';
  if (code.includes('weak-password')) return 'Password should be at least 6 characters.';
  if (code.includes('invalid-email')) return 'That doesn’t look like a valid email address.';
  return err && err.message ? err.message : 'Something went wrong — please try again.';
}
function setupAuthScreen() {
  const form = document.getElementById('authForm');
  const nameWrap = document.getElementById('authNameWrap');
  const heading = document.getElementById('authHeading');
  const submit = document.getElementById('authSubmit');
  const errorEl = document.getElementById('authError');
  document.getElementById('authToggleMode').addEventListener('click', () => {
    authMode = authMode === 'signin' ? 'signup' : 'signin';
    nameWrap.style.display = authMode === 'signup' ? 'block' : 'none';
    heading.textContent = authMode === 'signup' ? 'Create your account' : 'Sign in to Audit Workspace';
    submit.textContent = authMode === 'signup' ? 'Create account' : 'Sign in';
    document.getElementById('authToggleMode').textContent = authMode === 'signup' ? 'Already have an account? Sign in' : 'Need an account? Create one';
    errorEl.textContent = '';
  });
  document.getElementById('authForgot').addEventListener('click', async () => {
    const email = document.getElementById('authEmail').value.trim();
    if (!email) { errorEl.textContent = 'Enter your email above first.'; return; }
    try { await resetPassword(email); toast('Password reset email sent.'); } catch (err) { errorEl.textContent = friendlyAuthError(err); }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.textContent = '';
    submit.disabled = true;
    const email = document.getElementById('authEmail').value.trim();
    const password = document.getElementById('authPassword').value;
    const name = document.getElementById('authName').value.trim();
    try {
      if (authMode === 'signup') await signUp(email, password, name || email.split('@')[0]);
      else await signIn(email, password);
    } catch (err) { errorEl.textContent = friendlyAuthError(err); }
    submit.disabled = false;
  });
}
function renderEngagementList() {
  const el = document.getElementById('engagementList');
  if (!STATE.engagements.length) { el.innerHTML = '<div class="engagement-empty">No engagements yet — create the first one below.</div>'; return; }
  el.innerHTML = STATE.engagements.map(eng => `
    <button class="engagement-item" data-eng="${eng.id}">
      <div class="eng-name">${escapeHtml(eng.clientName || 'Untitled engagement')}</div>
      <div class="eng-meta">${escapeHtml(eng.fsPeriod || '')}${eng.industry ? ' · ' + escapeHtml(eng.industry) : ''}</div>
    </button>`).join('');
  el.querySelectorAll('.engagement-item').forEach(btn => btn.addEventListener('click', () => openEngagement(btn.dataset.eng)));
}
function setupEngagementGate() {
  document.getElementById('btnNewEngagement').addEventListener('click', () => {
    document.getElementById('newEngagementForm').style.display = 'block';
  });
  document.getElementById('btnCancelNewEngagement').addEventListener('click', () => {
    document.getElementById('newEngagementForm').style.display = 'none';
  });
  document.getElementById('btnCreateEngagement').addEventListener('click', async () => {
    const clientName = document.getElementById('neClient').value.trim();
    const fsPeriod = document.getElementById('neFsPeriod').value.trim();
    const industry = document.getElementById('neIndustry').value.trim();
    if (!clientName) { toast('Client name is required.'); return; }
    const id = await createEngagement({ clientName, fsPeriod, industry });
    document.getElementById('newEngagementForm').style.display = 'none';
    openEngagement(id);
  });
  document.getElementById('btnSignOutGate').addEventListener('click', () => signOutUser());
}
function teardownEngagementSubs() {
  STATE.unsubs.forEach(u => { try { u(); } catch {} });
  STATE.unsubs = [];
  STATE.checklists = {};
  STATE.readyKeys = new Set();
  STATE.engagement = null;
}
const LAST_ENGAGEMENT_KEY = 'auditWorkspace.lastEngagementId';
function openEngagement(id) {
  teardownEngagementSubs();
  STATE.engagementId = id;
  try { localStorage.setItem(LAST_ENGAGEMENT_KEY, id); } catch {}
  const unsubEng = watchEngagement(id, eng => { STATE.engagement = eng; requestRender(); });
  STATE.unsubs.push(unsubEng);
  PHASE_CHECKLIST_KEYS.forEach(key => {
    const unsub = watchChecklistState(id, key, data => {
      STATE.checklists[key] = data;
      STATE.readyKeys.add(key);
      requestRender();
    });
    STATE.unsubs.push(unsub);
  });
  const unsubAct = watchActivity(id, acts => { STATE.activity = acts; requestRender(); });
  STATE.unsubs.push(unsubAct);
  showScreen('app');
  setupAccountRow();
  if (!location.hash || location.hash === '#/') location.hash = '#/overview';
  STATE.route = parseHash();
  render();
}
function setupAccountRow() {
  const user = STATE.user;
  const initials = ((user && (user.displayName || user.email)) || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  document.getElementById('accountRow').innerHTML = `
    <div class="account-avatar">${escapeHtml(initials)}</div>
    <div class="account-info">
      <div class="account-name">${escapeHtml((user && (user.displayName || user.email)) || '')}</div>
      <div class="account-email">${escapeHtml((user && user.email) || '')}</div>
    </div>
    <button class="account-signout" id="btnSignOut" title="Sign out">⏻</button>
  `;
  document.getElementById('btnSignOut').addEventListener('click', () => signOutUser());
}
let engagementSwitcherBound = false;
function bindAppShellOnce() {
  if (engagementSwitcherBound) return;
  engagementSwitcherBound = true;
  document.getElementById('engagementSwitcher').addEventListener('click', () => {
    teardownEngagementSubs();
    STATE.engagementId = null;
    showScreen('engagementGate');
  });
  document.getElementById('btnSyncNow').addEventListener('click', syncNow);
  const content = document.getElementById('content');
  content.addEventListener('click', onContentClick);
  content.addEventListener('change', onContentChange);
  content.addEventListener('input', onContentInput);
  // Rail nav links (Overview / phases / library / coverage / etc.) live
  // outside #content, but share the same data-act="goto" handling.
  document.getElementById('rail').addEventListener('click', onContentClick);
}

/* ================================================================
   BOOT
   ================================================================ */
async function boot() {
  const data = await fetch('./data.json').then(r => r.json());
  STATE.DATA = data;
  data.checklists.forEach(c => {
    if (c.key.startsWith('lib_')) STATE.libraryByKey[c.key] = c;
    else STATE.checklistByKey[c.key] = c;
  });
  setupAuthScreen();
  setupEngagementGate();
  bindAppShellOnce();
  onAuth(user => {
    if (!user) {
      STATE.user = null;
      teardownEngagementSubs();
      STATE.engagementId = null;
      showScreen('authScreen');
      return;
    }
    STATE.user = user;
    showScreen('engagementGate');
    let autoRejoinDone = false;
    let remembered = null;
    try { remembered = localStorage.getItem(LAST_ENGAGEMENT_KEY); } catch {}
    const unsub = watchEngagements(list => {
      STATE.engagements = list;
      renderEngagementList();
      if (!autoRejoinDone && remembered && list.some(e => e.id === remembered)) {
        autoRejoinDone = true;
        openEngagement(remembered);
      }
    });
    STATE.unsubs.push(unsub);
  });
}
boot();
