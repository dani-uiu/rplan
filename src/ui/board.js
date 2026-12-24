"use strict";
/* rplan — Board: the tasks as cards in columns. Moving a card changes what the column stands for: progress, person,
   phase or a field. Cards have one height, so only the ones in sight are drawn. */

const BD_H = 98, BD_GAP = 8, BD_HEAD = 44, BD_LANE = 34;
let bdBy = store('boardBy') || 'status', bdLanes = store('boardLanes') === '1';
let B = null; // what the current paint needs
let bdAdd = null; // the column with the field for a new card
let bdCur = null; // { id, col } of the card that has the keyboard
let bdMenu = null; // the card whose menu is open
registerView({ id: 'board', label: () => T('Board'), icon: 'board', order: 30, keys: 'G B', group: 'main', tasks: true, words: 'kanban cards columns tablero', render: () => board(), mounted: el => bdMounted(el), toolbar: () => bdToolbar() });

const bdFields = () => D.fields.filter(f => f.values.length || f.kind === 'flag');
const BOARD_BY = () => [['status', T('Status')], ['person', T('Person')], ['phase', T('Phase')], ['critical', T('On the critical path')], ...bdFields().map(f => ['x:' + f.name, f.name])];
const bdWhat = () => BOARD_BY().find(b => b[0] === bdBy) || BOARD_BY()[0];

/* ---------- words for dates ---------- */
const inDays = (n, today, tomorrow, many, far) => n === 0 ? today : n === 1 ? tomorrow : n <= 7 ? T(many, n) : far;
/** When it starts, is due or ended, as a person would say it: { text, cls }. */
function whenWords(t) {
  const ref = refDay(), s = sDay(t), f = fDay(t), date = d => sayDate(d);
  if (t.done) return { text: ref - f === 0 ? T('finished today') : ref - f === 1 ? T('finished yesterday') : T('finished {0}', date(f)), cls: '' };
  if (!t.started) {
    if (s < ref || (s === ref && t.es < nowRel() && D.status == null && t.ef < nowRel())) return { text: plural(Math.max(1, workDays(s + 1, ref)), 'should have started 1 day ago', 'should have started {0} days ago'), cls: 'bad' };
    if (!t.edur) return { text: inDays(s - ref, T('today'), T('tomorrow'), 'in {0} days', date(s)), cls: '' };
    return { text: inDays(s - ref, T('starts today'), T('starts tomorrow'), 'starts in {0} days', T('starts {0}', date(s))), cls: '' };
  }
  if (f < ref) return { text: plural(Math.max(1, workDays(f + 1, ref)), '1 day late', '{0} days late'), cls: 'bad' };
  return { text: inDays(f - ref, T('due today'), T('due tomorrow'), 'due in {0} days', T('due {0}', date(f))), cls: '' };
}

/* ---------- columns ---------- */
function bdModel() {
  const ts = D.tasks, par = parentsOf(ts), top = [], by = bdWhat()[0], workers = D.resources.filter(r => r.kind === 'work').map(r => r.name), isWorker = new Set(workers);
  ts.forEach((t, i) => { top[i] = par[i] < 0 ? i : top[par[i]]; });
  const phases = ts.map((t, i) => i).filter(i => par[i] < 0 && ts[i].summary && !ts[i].inactive), loose = ts.some((t, i) => par[i] < 0 && !t.summary && !t.inactive);
  const phaseKey = i => top[i] === i ? '' : String(ts[top[i]].id), phaseCols = [...phases.map(i => ({ key: String(ts[i].id), label: ts[i].name })), ...(loose || !phases.length ? [{ key: '', label: T('(no phase)') }] : [])];
  let cols, keys;
  if (by === 'person') { cols = [...workers.map(n => ({ key: n, label: n, av: true })), { key: '', label: T('Unassigned') }]; keys = (t, i) => { const k = t.who.filter(a => isWorker.has(a.name)).map(a => a.name); return k.length ? k : ['']; }; }
  else if (by === 'phase') { cols = phaseCols; keys = (t, i) => [phaseKey(i)]; }
  else if (by === 'critical') { cols = [{ key: 'yes', label: T('Critical'), fixed: true }, { key: 'no', label: T('Not critical'), fixed: true }]; keys = t => [t.crit ? 'yes' : 'no']; }
  else if (by.startsWith('x:')) {
    const f = D.fields.find(f => f.name === by.slice(2)), flag = f.kind === 'flag';
    // Values that aren't in the list still get a column: no task disappears.
    const values = flag ? ['yes'] : [...new Set([...f.values, ...ts.map(t => t.x[f.name]).filter(Boolean)])];
    cols = [...values.map(v => ({ key: v, label: flag ? T('Yes') : v })), { key: '', label: flag ? T('No') : T('(empty)') }]; keys = t => [t.x[f.name] || ''];
  } else { cols = [{ key: 'todo', label: T('Not started') }, { key: 'doing', label: T('In progress') }, { key: 'done', label: T('Done') }]; keys = t => [statusOf(t)]; }
  const lanes = bdLanes && by !== 'phase' ? phaseCols : [null], cell = lanes.map(() => cols.map(() => [])), colAt = new Map(cols.map((c, k) => [c.key, k])), laneAt = new Map(lanes.map((l, k) => [l?.key, k]));
  let total = 0, shown = 0;
  ts.forEach((t, i) => {
    if (t.summary || t.inactive) return; total++;
    if (!matchesFilter(t) || !matchesSearch(t)) return; shown++;
    const l = lanes[0] ? laneAt.get(phaseKey(i)) : 0; if (l == null) return;
    for (const k of keys(t, i)) { const c = colAt.get(k); if (c != null) cell[l][c].push(i); }
  });
  // What comes first on top; what is done, the latest first.
  const order = (a, b) => ts[a].done - ts[b].done || (ts[a].done ? ts[b].ef - ts[a].ef : (ts[a].started ? ts[a].ef : ts[a].es) - (ts[b].started ? ts[b].ef : ts[b].es)) || a - b;
  for (const l of cell) for (const c of l) c.sort(order);
  return { by, cols, lanes, cell, total, shown, phaseOf: i => top[i] === i ? '' : ts[top[i]].name };
}
function board() {
  if (!D.tasks.some(t => !t.summary && !t.inactive) && bdAdd == null) return `<div class="view bd" data-v="board"><div class="ov-empty">${ic('board')}<h2>${T('A board to track the week')}</h2><p>${T('Each task is a card. Drag it to “In progress” when it starts and to “Done” when it ends: the dates and the Gantt are updated.')}</p><div class="btnrow"><button class="btn primary" data-act="board-add:todo">${ic('plus')}${T('Add a card')}</button><button class="btn" data-act="sample">${ic('board')}${T('Try the sample project')}</button></div></div></div>`;
  B = bdModel();
  const n = B.cols.length, phone = isPhone(), room = vw() - inspW() - 24 - 12, W = phone ? Math.min(320, vw() - 56) : Math.max(248, Math.min(460, Math.floor((room - (n - 1) * 12) / n)));
  Object.assign(B, { W, top: [], painted: '' });
  let y = 0;
  B.lanes.forEach((l, k) => { if (l) y += BD_LANE; B.top[k] = y; y += Math.max(1, ...B.cell[k].map(c => c.length)) * (BD_H + BD_GAP) + (l ? 12 : 0); });
  B.H = Math.max(y, 0);
  const count = k => B.cell.reduce((s, l) => s + l[k].length, 0), full = n * W + (n - 1) * 12;
  const heads = B.cols.map((c, k) => {
    const h = c.av ? [...c.key].reduce((a, x) => (a * 31 + x.charCodeAt(0)) % 360, 0) : 0;
    return `<div class="bd-h" data-col="${k}">${bdAdd === c.key ? `<input id="bd-new" placeholder="${T('Type the name of the task and press Enter')}" aria-label="${esc(T('New card in {0}', c.label))}" autocomplete="off">` : `${c.av ? `<span class="av" style="--h:${h}">${esc((resOf(c.key)?.initials || c.key.slice(0, 2)).toUpperCase().slice(0, 3))}</span>` : ''}<h3 id="bdh-${k}">${esc(c.label)}</h3><small>${count(k)}</small>${c.fixed ? '' : `<button class="x" data-act="board-add:${esc(c.key)}" id="bd-add-${k}" aria-label="${esc(T('Add a card to {0}', c.label))}" data-hint="${T('Add a card')}">${ic('plus')}</button>`}`}</div>`;
  }).join('');
  const none = !B.shown ? `<div class="bd-none">${T('No task matches the filter or the search.')} <button class="ov-more" data-act="clear-filters">${T('Show all')}</button></div>` : '';
  return `<div class="view bd" data-v="board"><div class="bd-in" style="--w:${W}px;width:${full}px;--n:${n}">
    <div class="bd-heads">${heads}</div>
    <div class="bd-body" style="height:${B.H}px" id="bd-body" role="group" aria-label="${esc(T('Cards by {0}', bdWhat()[1].toLocaleLowerCase(LANG)))}">
      ${B.cols.map((c, k) => `<div class="bd-col" data-col="${k}" style="left:${k * (W + 12)}px"></div>`).join('')}
      ${B.lanes.map((l, k) => l ? `<h4 class="bd-lane" style="top:${B.top[k] - BD_LANE}px"><span>${esc(l.label)} <small>${B.cell[k].reduce((s, c) => s + c.length, 0)}</small></span></h4>` : '').join('')}
      <div id="bd-cards"></div></div></div>${none}</div>`;
}
function bdToolbar() {
  const on = filter !== 'all', what = bdWhat();
  return tbBtn({ act: 'board-add', icon: 'plus', label: T('Add a card'), text: T('Card'), keys: 'N', primary: true, p: 0 }) + tbSep() + tbUndo(4) + tbSep()
    + tbBtn({ menu: 'board-by', icon: 'columns', label: T('Columns by'), text: T('Columns: {0}', what[1]), on: what[0] !== 'status', p: 1 })
    + tbBtn({ act: 'board-lanes', icon: 'group', label: T('Lanes by phase'), text: T('Lanes'), on: bdLanes, disabled: what[0] === 'phase', p: 5 }) + tbSep()
    + (finding || search ? `<label class="search" data-p="0">${ic('search')}<input id="q" value="${esc(search)}" placeholder="${T('Find in the board')}" aria-label="${T('Find in the board')}" autocomplete="off"></label>` : tbBtn({ act: 'find', icon: 'search', label: T('Find in the board'), keys: 'Ctrl+F', p: 5 }))
    + tbBtn({ menu: 'filter', icon: 'filter', label: T('Filter'), text: filterName(), on, p: 3 }) + (on || search ? tbBtn({ act: 'clear-filters', icon: 'close', label: T('Clear filter, sort and group'), text: T('Clear'), p: 2 }) : '')
    + tbGrow() + tbBtn({ act: 'details', icon: 'sidebar', label: T('Details panel'), on: inspOpen, p: 6 });
}

/* ---------- cards ---------- */
const bdId = (id, col) => `bc-${id}-${col}`;
function bdCard(i, col, y, k, n) {
  const t = D.tasks[i], w = whenWords(t), phase = B.phaseOf(i), ppl = t.who.filter(a => a.form === 'pct'), late = t.late, here = bdCur ? bdCur.id === t.id && bdCur.col === col : false;
  const said = [t.name, phase, w.text, t.edur ? `${t.pct}%` : T('milestone'), ppl.map(a => a.name).join(', ') || T('Unassigned'), t.crit ? T('critical') : '', late ? T('past deadline') : '', T('{0} of {1}', k + 1, n)].filter(Boolean).join(', ');
  const av = ppl.slice(0, 3).map(a => `<span class="av" style="--h:${[...a.name].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 360, 0)}" data-hint="${esc(a.name)}">${esc((resOf(a.name)?.initials || a.name.slice(0, 2)).toUpperCase().slice(0, 3))}</span>`).join('') + (ppl.length > 3 ? `<span class="av add">+${ppl.length - 3}</span>` : '');
  return `<article class="bcard ${t.crit && !t.done ? 'c' : ''} ${t.done ? 'd' : ''} ${sel.has(t.id) ? 'sel' : ''}" id="${bdId(t.id, col)}" data-node="${t.id}" data-col="${col}" style="left:${col * (B.W + 12)}px;top:${y}px" tabindex="${here ? 0 : -1}" role="group" aria-roledescription="${T('card')}" aria-label="${esc(said)}">
    <div class="t"><b>${t.edur ? '' : '<i class="dot m"></i>'}${esc(t.name)}</b><button class="x" tabindex="-1" data-menu="board-card" aria-haspopup="menu" aria-label="${esc(T('Move “{0}” or change it', t.name))}">${ic('more')}</button></div>
    <div class="p">${phase ? esc(phase) : ''}</div>
    <div class="f"><span class="w ${late && !t.done ? 'bad' : w.cls}">${late || w.cls ? ic('warning') : t.done ? ic('check') : ''}<span>${esc(late && !t.done && !w.cls ? T('past deadline') + ' · ' + w.text : w.text)}</span></span>${t.crit && !t.done ? `<span class="k" data-hint="${T('Critical: if it is late, the project is late')}">${ic('critical')}</span>` : ''}<span class="grow"></span>${av}</div>
    ${t.pct > 0 && t.pct < 100 ? `<div class="pb" data-hint="${t.pct}%"><div style="width:${t.pct}%"></div></div>` : ''}</article>`;
}
function bdPaint(force) {
  const v = $('#main .view.bd'), box = $('#bd-cards'); if (!v || !box || !B) return;
  const step = BD_H + BD_GAP, y0 = v.scrollTop - BD_HEAD - 300, y1 = v.scrollTop + v.clientHeight + 300, x0 = v.scrollLeft - B.W - 40, x1 = v.scrollLeft + v.clientWidth + 40;
  const parts = [], focus = document.activeElement?.closest?.('.bcard')?.id || (bdCur && bdId(bdCur.id, bdCur.col));
  B.lanes.forEach((l, li) => B.cols.forEach((c, ci) => {
    const list = B.cell[li][ci], x = ci * (B.W + 12); if (!list.length || x > x1 || x < x0) return;
    const a = Math.max(0, Math.floor((y0 - B.top[li]) / step)), b = Math.min(list.length, Math.ceil((y1 - B.top[li]) / step));
    if (a < b) parts.push([li, ci, a, b]);
  }));
  const key = JSON.stringify(parts); if (!force && key === B.painted) return; B.painted = key;
  let html = '', kept = false;
  for (const [li, ci, a, b] of parts) for (let k = a; k < b; k++) { const i = B.cell[li][ci][k]; html += bdCard(i, ci, B.top[li] + k * step, k, B.cell[li][ci].length); if (bdId(D.tasks[i].id, ci) === focus) kept = true; }
  // The card with the keyboard stays in the page while it is out of sight.
  if (!kept && bdCur) { const p = bdFind(bdCur.id, bdCur.col); if (p) html += bdCard(B.cell[p.lane][p.col][p.k], p.col, B.top[p.lane] + p.k * step, p.k, B.cell[p.lane][p.col].length); }
  keepFocus(() => { box.innerHTML = html; });
  if (!box.querySelector('[tabindex="0"]')) box.querySelector('.bcard')?.setAttribute('tabindex', '0');
}
function bdFind(id, col) {
  for (const c of col == null ? B.cols.keys() : [col]) for (let l = 0; l < B.lanes.length; l++) { const k = B.cell[l][c]?.findIndex(i => D.tasks[i].id === id) ?? -1; if (k >= 0) return { lane: l, col: c, k }; }
  return null;
}
/** Puts the keyboard on a card, scrolling to it if needed. */
function bdFocus(id, col) {
  const v = $('#main .view.bd'), p = B && (bdFind(id, col) || bdFind(id)); if (!v || !p) return;
  bdCur = { id, col: p.col };
  const y = B.top[p.lane] + p.k * (BD_H + BD_GAP), x = p.col * (B.W + 12);
  if (y < v.scrollTop + 4) v.scrollTop = y - 4; else if (y + BD_H + BD_HEAD + 16 > v.scrollTop + v.clientHeight) v.scrollTop = y + BD_H + BD_HEAD + 16 - v.clientHeight;
  if (x < v.scrollLeft || x + B.W + 24 > v.scrollLeft + v.clientWidth) v.scrollLeft = Math.max(0, x - 12);
  bdPaint(true); $('#' + bdId(id, p.col))?.focus({ preventScroll: true });
}
function bdStep(dl, dk) {
  const at = document.activeElement?.closest?.('.bcard'), cur = at ? bdFind(+at.dataset.node, +at.dataset.col) : null;
  if (!cur) { const l = B?.lanes.findIndex((x, k) => B.cell[k].some(c => c.length)) ?? -1; if (l < 0) return; const c = B.cell[l].findIndex(c => c.length); return bdFocus(D.tasks[B.cell[l][c][0]].id, c); }
  let { lane, col, k } = cur;
  if (dk) {
    k += dk;
    if (k >= B.cell[lane][col].length) { do lane++; while (B.lanes[lane] && !B.cell[lane][col].length); k = 0; } else if (k < 0) { do lane--; while (B.lanes[lane] && !B.cell[lane][col].length); k = lane >= 0 && B.lanes[lane] ? B.cell[lane][col].length - 1 : 0; }
  } else { do col += dl; while (B.cols[col] && !B.cell[lane][col].length); if (!B.cols[col]) return; k = Math.min(k, B.cell[lane][col].length - 1); }
  const i = B.cell[lane]?.[col]?.[k]; if (i != null) bdFocus(D.tasks[i].id, col);
}
const bdOn = () => view === 'board' && !!document.activeElement?.closest?.('.bcard');
const bdCard_ = () => { const a = document.activeElement.closest('.bcard'); return { id: +a.dataset.node, col: +a.dataset.col, el: a }; };

/* ---------- moving a card ---------- */
/** Moves task `id` from one column to another. Resolves to whether something changed. */
async function moveCard(id, from, to, at = {}) {
  const t = task(id), a = B.cols[from], b = B.cols[to], no = msg => { if (msg) toast(msg, 1); render(); return false; }; if (!t || !b || from === to) return no();
  const by = B.by, after = ok => { if (ok) bdFocus(id, to); return ok; };
  if (b.fixed) return no(T('The critical path is calculated from the links and the dates; it can\'t be set by hand.'));
  if (by === 'status') return after(await setStatus(id, b.key, at));
  if (by === 'person') return after(await commit(m => {
    const x = mt(m, id), before = unitsSum(x), k = x.who.findIndex(w => w.name === a.key), has = x.who.some(w => w.name === b.key);
    if (k >= 0) { if (!b.key || has) x.who.splice(k, 1); else x.who[k].name = b.key; }
    else if (b.key && !has) x.who.push({ name: b.key, units: 100, amount: 100, form: 'pct' });
    keepDuration(x, before);
  }, !b.key ? T('{0} is no longer on “{1}”', a.key, t.name) : a.key ? T('“{0}” goes from {1} to {2}', t.name, a.key, b.key) : T('{0} is now on “{1}”', b.key, t.name)));
  if (by === 'phase') return after(await restructure(m => putInPhase(m, id, b.key), T('Moved “{0}” to “{1}”', t.name, b.label)));
  const name = by.slice(2);
  return after(await commit(m => { const x = mt(m, id); if (b.key) x.x[name] = b.key; else delete x.x[name]; }, T('“{0}”: {1} is now {2}', t.name, name, b.label)));
}
// Moves a task to the end of a phase ('' = outside all of them).
function putInPhase(m, id, phase) {
  const i = m.tasks.findIndex(t => t.id === id), [x] = m.tasks.splice(i, 1);
  // A phase can't stay empty: it would turn into a task.
  if (i > 0 && x.level > m.tasks[i - 1].level && (!m.tasks[i] || m.tasks[i].level < x.level)) throw new Error(T('“{0}” is the only task of its phase. Add another one there first.', x.name));
  const p = phase ? m.tasks.findIndex(t => String(t.id) === phase) : -1;
  x.level = p < 0 ? 0 : m.tasks[p].level + 1; m.tasks.splice(p < 0 ? m.tasks.length : subtreeEnd(m.tasks, p), 0, x);
}
/** Adds a task that belongs in that column, starting today or on the status date (never in the past). */
function addCard(name, key) {
  const by = B?.by || 'status', day = Math.max(0, refDay()), later = D.tasks.length > 0 && day > 0; let id;
  return commit(m => {
    id = Math.max(0, ...m.tasks.map(t => t.id)) + 1;
    const x = newTask(id, name, { constraint: later ? { type: 'snet', at: day * 1440 } : null });
    m.tasks.push(x);
    if (by === 'person' && key) x.who = [{ name: key, units: 100, amount: 100, form: 'pct' }];
    else if (by === 'phase' && key) putInPhase(m, id, key);
    else if (by.startsWith('x:') && key) x.x = { [by.slice(2)]: key };
    else if (by === 'status' && key !== 'todo') { x.constraint = null; const s = nextWork(day * 1440); writeStatus(x, { started: false, es: s, ef: addWork(s, x.dur), edur: x.dur }, key, Math.floor(s / 1440)); }
  }, j => T('Added “{0}”, starting {1}', name, nice(sDay(j.tasks.find(t => t.id === id))))).then(ok => { if (ok) { sel = new Set([id]); primary = anchor = id; render(); } return ok; });
}

registerMenu('board-by', () => [['h', T('One column per')], ...BOARD_BY().map(([v, l]) => [`board-by:${v}`, l, '', tick(bdWhat()[0], v)]), ...(bdFields().length ? [] : [['-'], ['calendar', T('Add a custom field with a list…'), '', '', { icon: 'settings' }]])]);
registerMenu('board-card', () => {
  const t = bdMenu && task(bdMenu.id); if (!t || !B) return '';
  const data = { task: t.id };
  return [...(B.cols[0].fixed ? [] : [['h', T('Move to')], ...B.cols.map((c, k) => [`board-to:${k}`, c.label, '', k === bdMenu.col ? 'on' : '', { data }]), ['-']]),
    ['open-details', T('Open its details'), keyLabel('Enter'), '', { icon: 'sidebar', data }], ['board-gantt', T('Show in the Gantt'), '', '', { icon: 'gantt', data }], ['del-sel', T('Delete “{0}”', t.name), '', '', { icon: 'trash', data, danger: true }]];
});
registerMenu('board-more', () => [['board-lanes', T('Lanes by phase'), '', bdLanes ? 'on' : ''], ['calendar', T('Working calendar and settings…'), '', '', { icon: 'calendar' }]]);
registerAction('board-by', (el, arg) => { bdBy = arg; store('boardBy', arg); bdCur = null; bdAdd = null; render(); });
registerAction('board-lanes', () => { bdLanes = !bdLanes; store('boardLanes', bdLanes ? '1' : '0'); render(); });
registerAction('board-to', (el, arg) => { const r = $('#' + bdId(bdMenu.id, bdMenu.col))?.getBoundingClientRect(); return moveCard(bdMenu.id, bdMenu.col, +arg, r ? { x: r.left, y: r.bottom - 20 } : {}); });
registerAction('board-gantt', () => jumpTo(primary));
registerAction('board-add', (el, arg) => {
  if (view !== 'board') { view = 'board'; setView('board'); }
  const k = arg ?? (bdWhat()[0] === 'critical' ? null : B?.cols.at(bdWhat()[0] === 'person' ? -1 : 0)?.key ?? 'todo');
  if (k == null) return toast(T('The critical path is calculated. To add a card, choose other columns.'), 1);
  bdAdd = k; render(); $('#bd-new')?.focus();
});

function bdMounted(v) {
  G = null; if (!$('#bd-cards')) return;
  if (bdCur && !bdFind(bdCur.id, bdCur.col)) bdCur = null;
  bdPaint(true);
  let raf = 0; v.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; bdPaint(); }); }, { passive: true });
  const cardOf = e => e.target.closest?.('.bcard');
  v.addEventListener('focusin', e => { const c = cardOf(e); if (c) { bdCur = { id: +c.dataset.node, col: +c.dataset.col }; $$('.bcard[tabindex="0"]', v).forEach(x => { if (x !== c) x.tabIndex = -1; }); c.tabIndex = 0; } });
  // Before the menu of a card opens: whose it is.
  v.addEventListener('click', e => { if (e.target.closest('[data-menu="board-card"]')) { const c = cardOf(e); bdMenu = { id: +c.dataset.node, col: +c.dataset.col }; } });
  v.addEventListener('contextmenu', e => { const c = cardOf(e); if (!c || dragging) return; e.preventDefault(); bdMenu = { id: +c.dataset.node, col: +c.dataset.col }; openMenu('board-card', $('[data-menu]', c)); });
  v.addEventListener('keydown', e => {
    if (e.target.id === 'bd-new') {
      if (e.key === 'Enter') { e.preventDefault(); const name = e.target.value.trim(), key = bdAdd; if (name) { e.target.value = ''; addCard(name, key).then(ok => { const el = $('#bd-new'); if (el) { if (!ok) el.value = name; el.focus(); } }); } }
      else if (e.key === 'Escape') { e.preventDefault(); const k = B?.cols.findIndex(c => c.key === bdAdd); bdAdd = null; e.target.value = ''; render(); $(`#bd-add-${k}`)?.focus(); }
    } else if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.bcard')) { e.preventDefault(); const id = +e.target.dataset.node; if (e.key === 'Enter') openDetails(id); else { selectClick(id, e); render(); } }
  });
  v.addEventListener('focusout', e => { if (e.target.id === 'bd-new' && !e.target.value.trim()) setTimeout(() => { if (bdAdd != null && document.activeElement?.id !== 'bd-new' && !chooseDone && document.hasFocus() && view === 'board' && !$('#bd-new')?.value) { bdAdd = null; render(); } }, 120); });
  dragPointer(v, {
    pick: e => { const c = cardOf(e); return c && !e.target.closest('button') ? { id: +c.dataset.node, from: +c.dataset.col, el: c } : null; },
    start: (o, e) => {
      const r = o.el.getBoundingClientRect(); o.dx = e.clientX - r.left; o.dy = e.clientY - r.top;
      o.ghost = o.el.cloneNode(true); o.ghost.removeAttribute('id'); o.ghost.classList.add('ghost'); o.ghost.style.width = r.width / Z() + 'px'; o.ghost.setAttribute('aria-hidden', 'true'); document.body.appendChild(o.ghost); o.el.classList.add('lifted');
    },
    move: (o, e) => {
      o.ghost.style.left = (e.clientX - o.dx) / Z() + 'px'; o.ghost.style.top = (e.clientY - o.dy) / Z() + 'px';
      o.to = bdColAt(e.clientX); $$('.bd-col,.bd-h').forEach(c => c.classList.toggle('over', +c.dataset.col === o.to && o.to !== o.from));
    },
    drop: (o, e) => { const to = bdColAt(e.clientX); if (to != null && to !== o.from) moveCard(o.id, o.from, to, { x: e.clientX, y: e.clientY }); },
    end: o => { o.ghost?.remove(); $$('.bcard.lifted').forEach(c => c.classList.remove('lifted')); $$('.bd .over').forEach(c => c.classList.remove('over')); },
  });
}
function bdColAt(x) { const r = $('#bd-body')?.getBoundingClientRect(); if (!r) return null; const k = Math.floor(((x - r.left) / Z() + 6) / (B.W + 12)); return k >= 0 && k < B.cols.length ? k : null; }

/* ---------- commands ---------- */
(() => {
  const on = () => view === 'board', cmd = (id, group, icon, label, o) => registerCommand({ id, group, icon, label, run: () => act(id), ...o });
  cmd('board-add', 'edit', 'plus', () => T('Add a card to the board'), { keys: 'N', when: on, words: 'new task' });
  registerCommand({ id: 'board-card-new', group: 'edit', icon: 'plus', label: () => T('Add a card to the board'), when: () => !on(), words: 'new task', run: () => { setView('board'); act('board-add'); } });
  for (const [v, l] of [['status', () => T('Status')], ['person', () => T('Person')], ['phase', () => T('Phase')], ['critical', () => T('On the critical path')]])
    cmd('board-by:' + v, 'view', 'board', () => `${T('Board columns')}: ${l()}`, { run: () => { act('board-by:' + v); setView('board'); } });
  cmd('board-lanes', 'view', 'group', () => T('Board: lanes by phase'), { when: on });
  const key = (id, keys, icon, label, run, when = on) => registerCommand({ id, group: 'select', icon, label, keys, when, hidden: true, run });
  key('board-down', 'ArrowDown', 'chev-down', () => T('Board: next card'), () => bdStep(0, 1)); key('board-up', 'ArrowUp', 'chev-up', () => T('Board: previous card'), () => bdStep(0, -1));
  key('board-right', 'ArrowRight', 'chev-right', () => T('Board: card in the next column'), () => bdStep(1, 0)); key('board-left', 'ArrowLeft', 'chev-left', () => T('Board: card in the previous column'), () => bdStep(-1, 0));
  const shift = d => { const c = bdCard_(), to = c.col + d; if (!B.cols[to]) return; const r = c.el.getBoundingClientRect(); return moveCard(c.id, c.col, to, { x: r.left, y: r.bottom - 20 }); };
  key('board-move-right', 'Alt+ArrowRight', 'arrow', () => T('Board: move the card to the next column'), () => shift(1), bdOn); key('board-move-left', 'Alt+ArrowLeft', 'arrow', () => T('Board: move the card to the previous column'), () => shift(-1), bdOn);
  key('board-move', 'M', 'arrow', () => T('Board: move the card to…'), () => { const c = bdCard_(); bdMenu = { id: c.id, col: c.col }; openMenu('board-card', $('[data-menu]', c.el), true); menuFrom = '#' + c.el.id; }, bdOn);
})();

addStrings('es', {
  'Board': 'Tablero', 'Phase': 'Fase', 'On the critical path': 'Ruta crítica', 'Yes': 'Sí', 'No': 'No', 'card': 'tarjeta', 'Card': 'Tarjeta', '{0} of {1}': '{0} de {1}',
  'finished today': 'terminó hoy', 'finished yesterday': 'terminó ayer', 'finished {0}': 'terminó el {0}', 'should have started 1 day ago': 'debía empezar hace 1 día', 'should have started {0} days ago': 'debía empezar hace {0} días',
  'tomorrow': 'mañana', 'in {0} days': 'en {0} días', 'starts today': 'empieza hoy', 'starts tomorrow': 'empieza mañana', 'starts in {0} days': 'empieza en {0} días', 'starts {0}': 'empieza el {0}',
  '1 day late': '1 día de atraso', '{0} days late': '{0} días de atraso', 'due today': 'termina hoy', 'due tomorrow': 'termina mañana', 'due in {0} days': 'termina en {0} días', 'due {0}': 'termina el {0}',
  'A board to track the week': 'Tablero para el seguimiento semanal', 'Each task is a card. Drag it to “In progress” when it starts and to “Done” when it ends: the dates and the Gantt are updated.': 'Cada tarea es una tarjeta. Arrástrala a “En curso” cuando empiece y a “Terminado” cuando termine: las fechas y el Gantt se actualizan.',
  'Add a card': 'Agregar una tarjeta', 'Type the name of the task and press Enter': 'Escribe el nombre de la tarea y presiona Enter', 'New card in {0}': 'Nueva tarjeta en {0}', 'Add a card to {0}': 'Agregar una tarjeta en {0}', 'No task matches the filter or the search.': 'Ninguna tarea coincide con el filtro o la búsqueda.', 'Show all': 'Ver todas',
  'Cards by {0}': 'Tarjetas por {0}', 'Columns by': 'Columnas por', 'Columns: {0}': 'Columnas: {0}', 'Lanes by phase': 'Carriles por fase', 'Lanes': 'Carriles', 'Find in the board': 'Buscar en el tablero',
  'Move “{0}” or change it': 'Mover o cambiar “{0}”', 'Critical: if it is late, the project is late': 'Crítica: si se atrasa, se atrasa el proyecto',
  'The critical path is calculated from the links and the dates; it can\'t be set by hand.': 'La ruta crítica se calcula con los vínculos y las fechas; no se puede cambiar a mano.',
  '{0} is no longer on “{1}”': '{0} ya no está en “{1}”', '“{0}” goes from {1} to {2}': '“{0}” pasa de {1} a {2}', '{0} is now on “{1}”': '{0} ahora está en “{1}”', 'Moved “{0}” to “{1}”': '“{0}” se movió a “{1}”', '“{0}”: {1} is now {2}': '“{0}”: {1} ahora es {2}',
  '“{0}” is the only task of its phase. Add another one there first.': '“{0}” es la única tarea de su fase. Agrega otra ahí primero.', 'Added “{0}”, starting {1}': 'Se agregó “{0}”, que empieza el {1}',
  'One column per': 'Una columna por', 'Add a custom field with a list…': 'Agregar un campo personalizado con una lista…', 'Move to': 'Mover a', 'Open its details': 'Abrir sus detalles', 'Show in the Gantt': 'Ver en el Gantt',
  'The critical path is calculated. To add a card, choose other columns.': 'La ruta crítica se calcula. Para agregar una tarjeta, elige otras columnas.',
  'Add a card to the board': 'Agregar una tarjeta al tablero', 'Board columns': 'Columnas del tablero', 'Board: lanes by phase': 'Tablero: carriles por fase', 'Board: next card': 'Tablero: tarjeta siguiente', 'Board: previous card': 'Tablero: tarjeta anterior', 'Board: card in the next column': 'Tablero: tarjeta de la columna siguiente', 'Board: card in the previous column': 'Tablero: tarjeta de la columna anterior',
  'Board: move the card to the next column': 'Tablero: mover la tarjeta a la columna siguiente', 'Board: move the card to the previous column': 'Tablero: mover la tarjeta a la columna anterior', 'Board: move the card to…': 'Tablero: mover la tarjeta a…',
});
