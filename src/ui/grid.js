"use strict";
/* rplan — the table side of the Gantt: a grid of cells with one cursor, as in a spreadsheet.

   Two ways to be in it. In a cell: a frame shows where, arrows and Tab move it, typing replaces, Delete empties
   it. With whole rows selected (a click on the row's number or on a bar, or Shift+Space): letters are shortcuts,
   Tab indents, Delete deletes the task. Esc goes from the first to the second. Only the cell being edited holds
   a real input. */

/* ---------- what a cell shows ---------- */
const DASH = '—';
function hl(s) {
  const e = esc(s); if (!search || /^#?\d+$/.test(search.trim())) return e;
  const q = norm(search).trim(), i = norm(s).indexOf(q);
  return i < 0 ? e : esc(s.slice(0, i)) + '<mark>' + esc(s.slice(i, i + q.length)) + '</mark>' + esc(s.slice(i + q.length));
}
function typeLabel(t) {
  if (t.summary) return T('Summary');
  if (t.sub) return T('Sub-project');
  if (t.edur === 0) return T('Milestone');
  if (t.manual != null) return T('Manual');
  if (t.work != null) return t.fixedUnits ? T('Fixed units') : T('Fixed work');
  return t.elapsed ? T('Calendar time') : T('Fixed duration');
}
const endDay = m => Math.floor((m - 1) / 1440);
/** The day in a date column, or null. */
function cellDay(t, k) {
  const b = k[0] === 'b' ? baseOf(t) : null;
  switch (k) {
    case 'start': return sDay(t); case 'finish': return fDay(t); case 'deadline': return t.deadline;
    case 'astart': return t.as != null ? Math.floor(t.as / 1440) : null; case 'afinish': return t.af != null ? endDay(Math.max(t.af, 1)) : null;
    case 'bstart': return b ? Math.floor(b.s / 1440) : null; case 'bfinish': return b ? Math.floor((b.f > b.s ? b.f - 1 : b.f) / 1440) : null;
  }
  if (fieldOf(k)?.kind === 'date' && /^\d{4}-\d\d-\d\d$/.test(t.x[k.slice(2)] || '')) return offOf(t.x[k.slice(2)]);
  return null;
}
const isDateCol = k => ['start', 'finish', 'deadline', 'astart', 'afinish', 'bstart', 'bfinish'].includes(k) || fieldOf(k)?.kind === 'date';
const dateCell = d => d == null ? DASH : `${mmdd(d)} <i>${wdName(wdOf(d))}</i>`;
/** A cell as text: `edit` gives what the editor starts with, otherwise what is copied (dates as 2026-03-09). */
function cellText(t, k, edit) {
  if (isDateCol(k)) { const d = cellDay(t, k); return d == null ? '' : edit ? `${mmdd(d)}/${dateOf(d).getUTCFullYear()}` : dateStr(d); }
  switch (k) {
    case 'num': return String(t.id); case 'wbs': return t.wbs; case 'name': return t.name;
    case 'dur': return t.summary ? fmtDays(t.span) : fmtDur(t.edur, t.elapsed);
    case 'work': return edit ? (t.work != null ? fmtHours(t.work) : '') : t.workT ? fmtHours(t.workT) : '';
    case 'deps': return depsStr(t); case 'who': return whoStr(t); case 'pct': return Math.round(t.summary ? t.pctR : t.pct) + '%';
    case 'cost': return t.cost ? num(t.cost) : ''; case 'slack': return t.done ? '' : fmtDays(t.slack); case 'available': return t.done ? '' : fmtDays(t.free);
    case 'slip': { const s = slipOf(t); return s == null ? '' : s ? (s > 0 ? '+' : '') + fmtDays(s) : '0'; }
    case 'constraint': return t.constraint ? consLabel(t.constraint) : ''; case 'priority': return String(t.priority); case 'type': return typeLabel(t);
    case 'ev': return D.status != null ? num(t.ev) : ''; case 'cpi': return t.acv > 0 ? (t.ev / t.acv).toFixed(2) : ''; case 'note': return t.note || '';
  }
  return t.x[k.slice(2)] || '';
}
/** Why a cell can't be edited, in words; '' when it can. */
function whyNot(t, k) {
  if (k === 'num' || k === 'wbs') return T('Numbers follow the order of the rows. Drag the row number to move a task.');
  if (t.sub && ['dur', 'finish', 'pct', 'work'].includes(k)) return T('This value comes from the sub-project\'s own file');
  if (t.summary && ['dur', 'finish', 'work', 'pct', 'who'].includes(k)) return k === 'who' ? T('People are assigned to the tasks inside a phase, not to the phase') : T('This value is calculated from the tasks in the phase');
  if (['dur', 'finish'].includes(k) && t.work != null && !t.fixedUnits) return T('Calculated from the work and the people assigned');
  if (['start', 'finish'].includes(k) && t.af != null) return T('The task is finished. Change its actual dates in Details.');
  if (k === 'finish' && t.edur === 0) return T('A milestone has no duration: change its start');
  if (t.summary && ['astart', 'afinish'].includes(k)) return T('This value is calculated from the tasks in the phase');
  if (k === 'constraint') return T('Type a start date, or open Details to use other constraints');
  if (['cost', 'slack', 'free', 'bstart', 'bfinish', 'slip', 'type', 'ev', 'cpi'].includes(k)) return T('rplan calculates this value');
  return '';
}
const rowId = (key, n) => `c-${key}-${n}`;
/** The HTML of one cell; n is its position in the row. */
function cell(k, t, key, n) {
  const flat = G.flat, txt = cellText(t, k), f = fieldOf(k), why = whyNot(t, k);
  const box = (cls, html, title = '', style = '') => `<div class="c ${cls}" role="gridcell" id="${rowId(key, n)}" aria-colindex="${n + 1}" data-col="${esc(k)}"${why ? ' aria-readonly="true"' : ''}${title ? ` title="${esc(title)}"` : ''}${style}>${html}</div>`;
  const right = COLUMNS[k]?.r || f?.kind === 'number' ? 'r' : '', plain = cls => box(`${why ? 'ro' : ''} ${right} ${cls || ''}`, esc(txt) || `<i>${DASH}</i>`);
  switch (k) {
    case 'num': return `<div class="c num" role="rowheader" id="${rowId(key, n)}" aria-colindex="1" data-col="num" title="${flat ? '' : T('Click to select the row, drag to move it')}">${flat ? '' : ic('grip')}<span>${t.id}</span></div>`;
    case 'name': {
      const badge = (icon, title, cls = '') => `<span class="badge ${cls}" title="${esc(title)}">${ic(icon)}</span>`, ms = !t.summary && t.edur === 0;
      const badges = [
        t.late ? badge('warning', T('Past its deadline ({0})', niceY(t.deadline)), 'bad') : t.deadline != null ? badge('flag', T('Deadline {0}', niceY(t.deadline))) : '',
        t.conflict ? badge('warning', T('Date constraint can\'t be met'), 'bad') : t.constraint ? badge('pin', consLabel(t.constraint)) : '',
        t.delay > 0 ? badge('level', T('Delayed {0} by leveling', fmtDur(t.delay))) : '',
        t.manual != null ? badge('hand', T('Manually scheduled')) : '',
        t.sub ? badge('folder', T('Sub-project: {0}', t.sub)) : '',
        t.ext.length ? badge('link', T('Waits for: {0}', t.ext.map(x => x.label).join(', '))) : '',
        t.done && !t.summary ? badge('check', T('Completed'), 'good') : '',
        t.note ? badge('note', t.note) : '',
      ].join('');
      const dot = t.inactive ? 'x' : t.summary ? 's' : ms ? 'm' : t.done ? 'd' : t.crit ? 'c' : '', own = G.paint && !t.summary ? ` style="background:${G.paint.of(t)}"` : '';
      const chev = !flat && t.summary ? `<button class="chev ${collapsed.has(t.id) ? 'closed' : ''}" data-act="toggle" data-id="${t.id}" tabindex="-1" aria-expanded="${!collapsed.has(t.id)}" aria-label="${esc(T('Subtasks of {0}', t.name))}">${ic('chev-down')}</button>` : '<span class="chev-sp"></span>';
      return box('nm', `${chev}<span class="dot ${dot}"${own}></span><span class="tn">${hl(t.name)}</span>${badges}`, t.name.length > 24 ? t.name : '', ` style="padding-left:${flat ? 0 : t.level * (isPhone() ? 10 : 16)}px"`);
    }
    case 'who': return box(why ? 'ro' : 'who', t.who.length ? t.who.map(a => { const [, u] = whoStr({ who: [a] }).match(/\[(.*)\]$/) || []; return `<span class="wc">${esc(a.name)}${u ? `<small>${esc(u)}</small>` : ''}</span>`; }).join('') : `<i>${DASH}</i>`, txt.length > 14 ? txt : '');
    case 'pct': { const p = t.summary ? t.pctR : t.pct; return box(`pct r ${why ? 'ro' : ''}`, `${esc(txt)}<span class="mini"><span style="width:${p}%"></span></span>`); }
    case 'cost': case 'ev': return box('ro r', txt ? money(k === 'ev' ? t.ev : t.cost) : DASH);
    case 'slack': return plain(t.slack < 0 && !t.done ? 'bad' : '');
    case 'slip': { const s = slipOf(t); return plain(s > 0 ? 'bad' : s < 0 ? 'goodc' : ''); }
    case 'work': return box(`r ${why ? 'ro' : ''} ${t.work == null ? 'soft' : ''}`, esc(txt) || `<i>${DASH}</i>`);
  }
  if (isDateCol(k)) { const d = cellDay(t, k); return box(`${why ? 'ro' : ''} ${k === 'deadline' && t.late ? 'bad' : ''}`, dateCell(d), d == null ? '' : niceY(d)); }
  if (f?.kind === 'flag') return box('flag', txt === 'yes' ? ic('check') + `<span class="sr">${T('Yes')}</span>` : `<i>${DASH}</i>`);
  return plain();
}

/* ---------- heading ---------- */
function paintHead() {
  const s = colSort() || { k: { finish: 'finish', start: 'start', name: 'name', slack: 'slack', dur: 'dur', cost: 'cost', priority: 'priority' }[sortBy], dir: ['dur', 'cost', 'priority'].includes(sortBy) ? -1 : 1 };
  setHtml($('#ghead'), G.cols.map(([k, l], n) => k === 'num' ? '<div class="h h-num" role="columnheader" aria-colindex="1"><span class="sr">#</span></div>' : `<div class="h h-${esc(k).replace(/\W/g, '-')} ${COLUMNS[k]?.r ? 'r' : ''}" role="columnheader" aria-colindex="${n + 1}" data-hcol="${esc(k)}"${s.k === k ? ` aria-sort="${s.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button class="hb" data-act="col-menu:${esc(k)}" tabindex="-1" aria-haspopup="menu" title="${esc(colName(k))}">${esc(l)}${s.k === k ? ic(s.dir > 0 ? 'chev-up' : 'chev-down') : ''}</button><span class="hz" data-size="${esc(k)}"></span></div>`).join(''));
}
let colFor = 'name';
registerAction('col-menu', (el, k) => { colFor = k; openMenu('col', el); });
registerMenu('col', () => {
  const k = colFor, s = colSort(), fixed = k === 'name';
  return [['h', colName(k)], [`sort-col:+${k}`, T('Sort up'), T('smallest first'), s?.k === k && s.dir > 0 ? 'on' : '', {}], [`sort-col:-${k}`, T('Sort down'), T('largest first'), s?.k === k && s.dir < 0 ? 'on' : '', {}],
    ...(sortBy !== 'file' ? [['sort-col:file', T('Outline order'), '', '', { icon: 'close' }]] : []), ['-'],
    ['col-fit:' + k, T('Fit the width to its contents'), '', '', { icon: 'fit' }], ...(fixed ? [] : [['col-hide:' + k, T('Hide this column'), '', '', { icon: 'minus' }]]), ['columns-menu', T('Columns…'), '', '', { icon: 'columns' }], ['cols-reset', T('Reset to default'), '', '', { icon: 'undo' }]];
});
registerAction('columns-menu', () => openMenu('columns', [$('#toolbar [data-menu="gview"]'), $('#toolbar .tb-more')].find(b => b?.offsetParent) || $('#toolbar')));
registerAction('sort-col', (el, k) => { sortBy = k; store('sort', sortBy); render(); });
registerAction('col-hide', (el, k) => { showCol(k, false); redrawGantt(); });
registerAction('col-fit', (el, k) => fitCol(k));
const pen = document.createElement('canvas').getContext('2d');
function setWidth(k, w) { const own = Array.isArray(gpref().cols) ? {} : { cols: visibleCols() }; setGpref({ ...own, w: { ...gpref().w, [k]: Math.round(Math.max(MIN_COL, Math.min(700, w))) } }); }
/** As wide as its longest content. */
function fitCol(k) {
  const face = getComputedStyle(document.body).fontFamily; let w = 0;
  pen.font = `550 12px ${face}`; w = pen.measureText(G.cols.find(c => c[0] === k)?.[1] || '').width + 26;
  pen.font = `${k === 'name' ? 13 : 12}px ${face}`;
  const shown = t => isDateCol(k) ? (cellDay(t, k) == null ? DASH : `${mmdd(cellDay(t, k))} ${wdName(wdOf(cellDay(t, k)))}`) : k === 'cost' || k === 'ev' ? money(t[k]) : cellText(t, k);
  for (const r of G.rows) if (r.kind === 'task') { const t = D.tasks[r.i]; w = Math.max(w, pen.measureText(shown(t)).width + (k === 'name' ? 44 + (G.flat ? 0 : t.level * 16) + (t.summary ? 6 : 0) + 17 * [t.deadline != null, t.constraint, t.delay > 0, t.manual != null, t.sub, t.ext.length, t.done && !t.summary, t.note].filter(Boolean).length : k === 'who' ? 14 + t.who.length * 12 : 18)); }
  setWidth(k, Math.min(w, k === 'note' ? 360 : 520)); redrawGantt();
}

/* ---------- the row that adds tasks ---------- */
const addRowHtml = () => `<div class="num">${ic('plus')}</div><div class="nm"><input data-id="0" data-f="new" aria-label="${T('Add a task…')}" autocomplete="off" spellcheck="false"></div>`;
function paintAddRow() {
  const i = G.rec.get('new')?.el.querySelector('input'); if (!i) return;
  const after = primary != null ? G.byId.get(primary) : null, shown = new Set(G.rows.filter(r => r.kind === 'task').map(r => r.i)), some = filter !== 'all' || search;
  const n = some ? [...shown].filter(k => !D.tasks[k].summary).length : 0;
  i.placeholder = some ? T('Showing {0} of {1} tasks. Add a task…', n, G.total) : G.pane !== 'both' ? T('Add a task…') : after ? (after.summary ? T('Add a task after #{0}, or paste rows', after.id) : T('Add a task after #{0} and linked to it, or paste rows', after.id)) : T('Add a task: type a name and press Enter, or paste rows from a spreadsheet');
}

/* ---------- the cursor ---------- */
let cur = null;  // { key: row, id, k: column }
let mark = null; // the other corner of a range: { key, k }
let cut = null;  // ids of the tasks waiting to be moved by a paste
const isCut = id => !!cut?.has(id);
const inCell = () => { if (cur && (view !== 'gantt' || primary !== cur.id || !G?.keyRow.has(cur.key) || !G.cols.some(c => c[0] === cur.k))) cur = mark = null; return !!cur; };
const colAt = k => G.cols.findIndex(c => c[0] === k);
const taskAt = r => G.rows[r]?.kind === 'task' ? D.tasks[G.rows[r].i] : null;
/** The cells of the range, as rows and columns: { r0, r1, c0, c1 }. */
function rangeOf() {
  if (!inCell()) return null; const r = G.keyRow.get(cur.key), c = colAt(cur.k), r2 = mark ? G.keyRow.get(mark.key) ?? r : r, c2 = mark ? Math.max(1, colAt(mark.k)) : c;
  return { r0: Math.min(r, r2), r1: Math.max(r, r2), c0: Math.min(c, c2), c1: Math.max(c, c2) };
}
function focusGrid() { const r = $('#rows'); if (r && !ed) r.focus({ preventScroll: true }); }
/** From a cell to its whole row: letters are shortcuts again. */
function rowMode() { const had = !!cur; cur = mark = null; if (document.activeElement === $('#rows')) document.activeElement.blur(); if (had) paintCursor(); }
/** Puts the cursor in a cell. With `more` it stretches the range from where it was. */
function setCur(r, k, more) {
  r = Math.max(0, Math.min(G.rows.length, r));
  if (r === G.rows.length) { rowMode(); showRow(r); const i = $('[data-f="new"]'); i?.focus({ preventScroll: true }); return; }
  const t = taskAt(r); if (!t) return;
  if (more && inCell()) mark ||= { key: cur.key, k: cur.k }; else mark = null;
  cur = { key: G.rows[r].key, id: t.id, k }; primary = t.id;
  const g = mark ? rangeOf() : { r0: r, r1: r }; sel = new Set(); for (let i = g.r0; i <= g.r1; i++) { const x = taskAt(i); if (x) sel.add(x.id); }
  anchor = mark ? taskAt(G.keyRow.get(mark.key))?.id ?? t.id : t.id;
  showRow(r); showCol2(k); showSelection(); focusGrid();
}
function showRow(r) {
  const v = $('#main .view'), y = r * RH, h = v.clientHeight - HDR; const was = v.scrollTop;
  if (y < v.scrollTop) v.scrollTop = y; else if (y + RH > v.scrollTop + h) v.scrollTop = y + RH - h;
  if (was !== v.scrollTop || !G.rec.has(G.rows[r]?.key || 'new')) paintWindow();
}
function showCol2(k) {
  const g = $('#gridl'), n = colAt(k); if (n < 2 || !g) return;
  const x = G.cols.slice(0, n).reduce((a, c) => a + c[2], 0), w = G.cols[n][2], froze = G.cols[0][2] + G.cols[1][2];
  if (x - froze < g.scrollLeft) g.scrollLeft = x - froze; else if (x + w > g.scrollLeft + G.tw) g.scrollLeft = x + w - G.tw;
}
function paintCursor() {
  const box = $('#rows'); if (!box || !G?.win) return;
  $$('.cur,.rng,.rt,.rb,.rl,.rr', box).forEach(x => x.classList.remove('cur', 'rng', 'rt', 'rb', 'rl', 'rr'));
  const g = rangeOf(); box.classList.toggle('incell', !!g);
  if (!g) { box.removeAttribute('aria-activedescendant'); return; }
  const n = colAt(cur.k), here = G.rec.get(cur.key)?.el.children[n];
  here?.classList.add('cur'); if (here) box.setAttribute('aria-activedescendant', here.id);
  if (mark) for (let r = Math.max(g.r0, G.win[0]); r <= Math.min(g.r1, G.win[1] - 1); r++) {
    const el = G.rec.get(G.rows[r]?.key)?.el; if (!el || G.rows[r].kind !== 'task') continue;
    for (let c = g.c0; c <= g.c1; c++) el.children[c].classList.add('rng', ...[r === g.r0 && 'rt', r === g.r1 && 'rb', c === g.c0 && 'rl', c === g.c1 && 'rr'].filter(Boolean));
  }
}
/** Moves the cursor by rows, skipping the headings of groups. */
function stepRow(by, more) {
  let r = G.keyRow.get(cur.key) + by; const dir = Math.sign(by), last = G.rows.length - 1;
  if (Math.abs(by) > 1) r = Math.max(0, Math.min(last, r));
  while (r >= 0 && r <= last && !taskAt(r)) r += dir;
  if (r < 0 || (r > last && more)) return; setCur(r, cur.k, more);
}
/** Tab: the next cell that can be edited, going on to the next row. */
function stepTab(dir) {
  let r = G.keyRow.get(cur.key), c = colAt(cur.k) + dir;
  for (let n = 0; n < 4000; n++) {
    if (c < 1) { do r--; while (r >= 0 && !taskAt(r)); if (r < 0) return; c = G.cols.length - 1; }
    if (c >= G.cols.length) { do r++; while (r < G.rows.length && !taskAt(r)); if (r >= G.rows.length) return setCur(G.rows.length); c = 1; }
    if (!whyNot(taskAt(r), G.cols[c][0])) return setCur(r, G.cols[c][0]);
    c += dir;
  }
}
/** Keys with the cursor in the grid. True when used. */
function gridKey(e) {
  if (view !== 'gantt' || !G || !$('#rows') || $('#choose')) return false;
  if (linkKeys(e)) return true;
  const c = comboOf(e), here = document.activeElement === $('#rows'); if (!c) return false;
  if (c === 'Escape' && cut) { e.preventDefault(); cut = null; showSelection(); return true; }
  if (!here && document.activeElement !== document.body) return false;
  if (!inCell()) {
    // No row yet: the arrows start at the first cell. A whole row: F2 or the right arrow go into it.
    const first = G.rows.findIndex(r => r.kind === 'task'), at = primary != null && sel.size ? G.rowOf.get(primary) : null;
    if (first < 0) return false;
    if (at == null ? ['ArrowDown', 'ArrowUp', 'ArrowRight', 'F2'].includes(c) : ['ArrowRight', 'F2'].includes(c) || (here && ['ArrowDown', 'ArrowUp', 'Tab'].includes(c) && !cur && e.target === $('#rows') && c !== 'Tab')) { e.preventDefault(); setCur(at ?? first, 'name'); if (c === 'F2') openEd(); return true; }
    if (c === 'Shift+F10' || c === 'ContextMenu') { if (at == null) return false; e.preventDefault(); rowMenu(null); return true; }
    if (['Home', 'End'].includes(c) && at != null) { e.preventDefault(); setCur(c === 'Home' ? first : G.rows.length - 1, 'name'); rowMode(); return true; }
    return false;
  }
  // Back from a button of the toolbar: the cursor is still where it was.
  if (!here) focusGrid();
  const t = G.byId.get(cur.id), n = colAt(cur.k), r = G.keyRow.get(cur.key), go = fn => { e.preventDefault(); fn(); return true; }, page = Math.max(1, Math.floor(($('#main .view').clientHeight - HDR) / RH) - 1), shift = e.shiftKey;
  switch (c) {
    case 'ArrowDown': case 'Shift+ArrowDown': return go(() => stepRow(1, shift)); case 'ArrowUp': case 'Shift+ArrowUp': return go(() => stepRow(-1, shift));
    case 'PageDown': case 'Shift+PageDown': return go(() => stepRow(page, shift)); case 'PageUp': case 'Shift+PageUp': return go(() => stepRow(-page, shift));
    case 'ArrowRight': case 'Shift+ArrowRight': return go(() => { if (!shift && cur.k === 'name' && t.summary && collapsed.has(t.id) && !G.flat) setCollapsed(t.id, false); else if (n < G.cols.length - 1) setCur(r, G.cols[n + 1][0], shift); });
    case 'ArrowLeft': case 'Shift+ArrowLeft': return go(() => { if (n > 1) setCur(r, G.cols[n - 1][0], shift); else if (!shift && t.summary && !collapsed.has(t.id) && !G.flat) setCollapsed(t.id, true); });
    case 'Home': case 'Shift+Home': return go(() => setCur(r, 'name', shift)); case 'End': case 'Shift+End': return go(() => setCur(r, G.cols.at(-1)[0], shift));
    case 'Ctrl+Home': case 'Ctrl+Shift+Home': return go(() => setCur(G.rows.findIndex(x => x.kind === 'task'), shift ? cur.k : 'name', shift)); case 'Ctrl+End': case 'Ctrl+Shift+End': return go(() => setCur(G.rows.length - 1, shift ? cur.k : G.cols.at(-1)[0], shift));
    case 'Tab': return go(() => stepTab(1)); case 'Shift+Tab': return go(() => stepTab(-1));
    case 'Enter': case 'F2': return go(() => openEd()); case 'Shift+Enter': return go(() => stepRow(-1));
    case 'Shift+Space': return go(rowMode); case 'Space': return go(() => { if (fieldOf(cur.k)?.kind === 'flag') openEd(); });
    case 'Delete': case 'Backspace': return go(clearCells);
    case 'Escape': return go(() => { if (mark) setCur(r, cur.k); else rowMode(); });
    case 'Shift+F10': case 'ContextMenu': return go(() => rowMenu(null));
  }
  // Anything typed replaces the cell: the input takes the focus now, so the character lands in it.
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !(e.altKey && !e.getModifierState?.('AltGraph'))) { openEd(''); return true; }
  return false;
}

/* ---------- dates as people write them ---------- */
const MONTHS = { en: 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' '), es: 'ene feb mar abr may jun jul ago sep oct nov dic'.split(' ') };
const DAYS = { en: 'sun mon tue wed thu fri sat'.split(' '), es: 'dom lun mar mie jue vie sab'.split(' ') };
/** 2026-03-09, 9/3, 9 mar, mon, today, +3 … → { day, min } counted from `from`; null when empty. Throws in words. */
function parseDate(text, from) {
  const s = norm(text).trim().replace(/\s+de\s+/g, ' ').replace(/,/g, ' '); if (!s) return null;
  const base = from ?? Math.max(0, todayOff()), tm = s.match(/(?:^|[ t])(\d{1,2}):(\d\d)$/), min = tm ? +tm[1] * 60 + +tm[2] : null, x = tm ? s.slice(0, tm.index).trim() : s;
  const bad = () => { throw new Error(T('“{0}” isn\'t a date. Try {1}, “9 mar”, “mon” or “+3” (working days later)', text.trim(), FMT.dayFirst ? '9/3' : '3/9')); };
  const off = (y, m, d) => { const u = Date.UTC(y, m - 1, d), c = new Date(u); if (c.getUTCMonth() !== m - 1 || c.getUTCDate() !== d) bad(); return Math.round((u - START) / 864e5); };
  // Without a year, the one that comes closest.
  const near = (m, d) => { const y = dateOf(base).getUTCFullYear(); return [y - 1, y, y + 1].map(q => { try { return off(q, m, d); } catch (e) { return null; } }).filter(v => v != null).sort((a, b) => Math.abs(a - base) - Math.abs(b - base))[0] ?? bad(); };
  const year = y => +y < 100 ? 2000 + +y : +y, done = day => ({ day, min }); let m;
  if (!x && tm) return done(base);
  if (['today', 'hoy'].includes(x)) return done(todayOff()); if (['tomorrow', 'manana'].includes(x)) return done(todayOff() + 1); if (['yesterday', 'ayer'].includes(x)) return done(todayOff() - 1);
  if ((m = x.match(/^([+-])\s*(\d{1,4})\s*(d|w|s)?[a-z]*$/))) { let d = base, n = +m[2] * (m[3] && m[3] !== 'd' ? 7 : 1); const dir = m[1] === '-' ? -1 : 1; if (m[3] && m[3] !== 'd') return done(d + dir * n); while (n > 0) { d += dir; if (!isOff(d)) n--; if (Math.abs(d - base) > 9000) break; } return done(d); }
  if ((m = x.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) return done(off(+m[1], +m[2], +m[3]));
  if ((m = x.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2}|\d{4}))?$/))) { let [a, b] = [+m[1], +m[2]]; const dayFirst = FMT.dayFirst ? b <= 12 : a > 12; const [d, mo] = dayFirst ? [a, b] : [b, a]; return done(m[3] ? off(year(m[3]), mo, d) : near(mo, d)); }
  const word = w => { for (const l of ['es', 'en']) { const k = MONTHS[l].findIndex(q => w.startsWith(q)); if (k >= 0) return k + 1; } return 0; };
  if ((m = x.match(/^(?:[a-z]+\.? )?(\d{1,2})[ .-]*([a-z]{3,})\.?[ -]*(\d{4}|\d\d)?$/)) && word(m[2])) return done(m[3] ? off(year(m[3]), word(m[2]), +m[1]) : near(word(m[2]), +m[1]));
  if ((m = x.match(/^([a-z]{3,})\.? ?(\d{1,2})(?: (\d{4}))?$/)) && word(m[1])) return done(m[3] ? off(+m[3], word(m[1]), +m[2]) : near(word(m[1]), +m[2]));
  if (/^[a-z]{2,}$/.test(x)) for (const l of [LANG, 'en', 'es']) { const k = (DAYS[l] || []).findIndex(q => x.startsWith(q) || (x.length === 2 && q.startsWith(x))); if (k >= 0) { let d = base + 1; while (wdOf(d) !== k) d++; return done(d); } }
  if ((m = x.match(/^(\d{1,2})$/))) { const c = dateOf(base); return done(off(c.getUTCFullYear(), c.getUTCMonth() + 1, +m[1])); }
  return bad();
}

/* ---------- writing a cell ---------- */
const startOfDay = (h, d) => d * 1440 + (h(d)[0] || [0])[0], endOfDay = (h, d) => d * 1440 + (h(d).at(-1) || [0, 1440])[1];
/** Puts a text into column k of x, a task of a model (t is the same task as it is now). Throws what is wrong. */
function applyCell(x, t, k, text) {
  const v = String(text ?? '').trim(), date = () => parseDate(v, t ? cellDay(t, k) ?? sDay(t) : 0);
  switch (k) {
    case 'name': if (!cl(v)) throw new Error(T('A task needs a name')); x.name = cl(v); return;
    case 'dur': { if (!v) throw new Error(T('Type a duration such as 3d, 4h or 2w; 0 makes a milestone')); const [n, el] = parseDurE(v); if (x.fixedUnits && x.work != null) x.work = Math.round(n * (unitsSum(x) || 1)); else [x.dur, x.elapsed] = [n, el]; return; }
    case 'work': x.work = parseEffort(v); return;
    case 'pct': { const n = v ? parseFloat(v.replace(',', '.')) : 0; if (!(n >= 0 && n <= 100) || /[^\d.,%\s]/.test(v)) throw new Error(T('% done must be 0–100')); x.pct = Math.round(n); if (n < 100) x.af = null; return; }
    case 'priority': { const n = v ? parseInt(v, 10) : 500; if (!(n >= 0 && n <= 1000)) throw new Error(T('Priority must be 0–1000')); x.priority = n; return; }
    case 'who': { const before = unitsSum(x); x.who = parseWho(v); keepDuration(x, before); return; }
    case 'deps': {
      const parts = v.split(/[,;]/).map(s => s.trim()).filter(Boolean).map(s => { if (/^#?\d/.test(s)) return s; const q = norm(s), hit = D.tasks.filter(y => norm(y.name) === q); return hit.length ? String(hit[0].id) : s; });
      const list = parseDeps(parts.join(',')), had = new Set(t ? t.deps.map(d => d.id) : []); let waits;
      for (const d of list) {
        if (d.id === x.id) throw new Error(T("A task can't depend on itself"));
        if (!task(d.id) && !x._new?.has(d.id)) throw new Error(T('There is no task {0}', d.id));
        if (t && !had.has(d.id)) { const why = cantLink(d.id, t.id, waits ||= followers(t.id)); if (why) throw new Error(why); }
      }
      x.deps = list.filter((d, i) => list.findIndex(y => y.id === d.id) === i); return;
    }
    case 'deadline': x.deadline = date()?.day ?? null; return;
    case 'astart': { const d = date(); x.as = d ? d.min != null ? d.day * 1440 + d.min : startOfDay(dayHours, d.day) : null; if (!d) x.af = null; return; }
    case 'afinish': { const d = date(); x.af = d ? d.min != null ? d.day * 1440 + d.min : endOfDay(dayHours, d.day) : null; if (d) { x.pct = 100; x.as ??= t ? t.es : null; if (x.as != null && x.af < x.as) throw new Error(T('It can\'t finish before it starts ({0})', nice(Math.floor(x.as / 1440)))); } return; }
    case 'note': x.note = cl(v); return;
    case 'start': { // Without asking: only for tasks that nothing holds.
      const d = date(); if (!d) { x.constraint = null; return; } if (d.day < 0) throw new Error(T('That date is before the project starts ({0})', niceY(0)));
      const at = d.min != null ? d.day * 1440 + d.min : d.day * 1440; if (x.manual != null) x.manual = d.min != null ? at : startOfDay(dayHours, d.day); else if (x.as != null) x.as = d.min != null ? at : startOfDay(dayHours, d.day); else x.constraint = { type: 'snet', at }; return;
    }
    case 'finish': {
      const d = date(); if (!d) throw new Error(T('Type a date, or change the duration')); const s = t ? t.es : x._start ?? 0, h = t ? taskHours(t) : dayHours, el = x.elapsed;
      const end = d.min != null ? d.day * 1440 + d.min : el ? (d.day + 1) * 1440 : endOfDay(h, d.day); if (end <= s) throw new Error(T('It can\'t finish before it starts ({0})', nice(Math.floor(s / 1440))));
      const n = el ? end - s : workIn(h, s, end); if (n <= 0) throw new Error(T('There is no working time between its start and {0}', nice(d.day)));
      if (x.fixedUnits && x.work != null) x.work = Math.round(n * (unitsSum(x) || 1)); else x.dur = n; return;
    }
  }
  const f = fieldOf(k); if (!f) throw new Error(T('This column can\'t be edited'));
  let val = cl(v);
  if (f.kind === 'flag') val = /^(yes|si|y|s|x|1|true|verdadero|v)$/.test(norm(val)) ? 'yes' : '';
  if (f.kind === 'number' && val) { if (!isFinite(+val.replace(',', '.'))) throw new Error(T('That isn\'t a number')); val = val.replace(',', '.'); }
  if (f.kind === 'date' && val) val = dateStr(date().day);
  if (f.values.length && val) { const hit = f.values.find(y => norm(y) === norm(val)); if (!hit && f.values.length) throw new Error(T('Choose one of: {0}', f.values.join(', '))); val = hit || val; }
  x.x ||= {}; if (val) x.x[f.name] = val; else delete x.x[f.name];
}
/** What the change did, when the cell alone doesn't show it. */
const cellSaid = (t, k) => k === 'finish' ? j => { const n = j.tasks.find(x => x.id === t.id); return T('“{0}” now takes {1} and ends {2}', t.name, fmtDur(n.edur, n.elapsed), nice(fDay(n))); } : k === 'start' ? T('“{0}” starts as soon as it can', t.name) : null;
/** Writes one cell, as if typed. Resolves to '' or to what was wrong, in words. */
async function setCell(id, k, text, at) {
  const t = task(id), why = whyNot(t, k); if (why) return why;
  try {
    if (k === 'start' && String(text).trim()) {
      const d = parseDate(text, sDay(t)); if (d.day < 0) throw new Error(T('That date is before the project starts ({0})', niceY(0)));
      // Links are never overruled in silence: moveTask asks when there are any.
      await moveTask(id, d.day * 1440 + (d.min ?? 0), at); return '';
    }
    applyCell(mt(model(), id), t, k, text);
  } catch (e) { return e.message; }
  let bad = ''; await commit(m => { applyCell(mt(m, id), t, k, text); }, cellSaid(t, k), e => { bad = e; }); return bad;
}

/* ---------- the editor: one input, in the cell ---------- */
let ed = null; // { key, id, k, el, was, typed, fresh, at, opts, month }
const holdsEditor = key => ed?.key === key;
/** Puts the input back after its row was written anew. */
function keepEditor(key, el) {
  if (!holdsEditor(key)) return; const c = el.children[colAt(ed.k)]; if (!c) return closeEd();
  const [a, b] = [ed.el.selectionStart, ed.el.selectionEnd]; mountEd(c); ed.el.focus({ preventScroll: true }); try { ed.el.setSelectionRange(a, b); } catch (e) {}
}
function mountEd(c) { c.classList.add('editing'); if (ed.k === 'name') $('.tn', c).replaceWith(ed.el); else c.replaceChildren(ed.el); }
/** Opens the editor on the cell under the cursor; with a text, instead of what it holds. */
function openEd(text, o = {}) {
  if (!inCell()) return; const t = G.byId.get(cur.id), k = cur.k, why = whyNot(t, k);
  if (why) { cellNote(why); return; }
  if (fieldOf(k)?.kind === 'flag') { setCell(t.id, k, text === '' ? '' : t.x[k.slice(2)] === 'yes' ? '' : 'yes').then(e => e && cellNote(e)); return; }
  mark = null; showCol2(k); const c = G.rec.get(cur.key)?.el.children[colAt(k)]; if (!c) return;
  const el = document.createElement('input'), was = cellText(t, k, true); el.id = 'ced'; el.autocomplete = 'off'; el.spellcheck = false; el.value = text ?? was;
  if (['pct', 'priority'].includes(k)) el.inputMode = 'numeric';
  el.setAttribute('aria-label', `${colName(k)}, ${t.name}`); el.setAttribute('aria-describedby', 'cpop-err');
  if (hasPop(k)) { el.setAttribute('role', 'combobox'); el.setAttribute('aria-expanded', 'true'); el.setAttribute('aria-controls', 'cpop'); }
  hideTip(); hideHint();
  ed = { key: cur.key, id: t.id, k, el, was, typed: text === '', at: -1, opts: [], month: null, ...o };
  mountEd(c); paintCursor(); el.focus({ preventScroll: true }); if (text === undefined || o.all) el.select();
  drawPop();
}
function closeEd(focus = true) {
  if (!ed) return; const e = ed; ed = null; $('#cpop')?.remove(); e.el.remove();
  const r = G.rec.get(e.key), k = G.keyRow.get(e.key);
  if (r && k != null) { const p = rowParts(k); r.el.innerHTML = r.html = p.html; } else if (r) { r.el.remove(); r.bar.remove(); G.rec.delete(e.key); }
  paintCursor(); if (focus) focusGrid();
}
/** Gives up the edit; a task that was just inserted goes away again. */
function cancelEd() { const fresh = ed?.fresh; closeEd(); if (fresh) { doUndo().then(() => { redo.pop(); const x = $('#toasts').lastElementChild; if (x) x.remove(); }); } }
/** Saves the edit. False when the text is wrong: the editor stays, with the reason under it. */
function commitEd(then) {
  if (!ed) return true; const { id, k, el, was, key } = ed, t = task(id), text = el.value;
  if (text.trim() === was.trim() && !ed.bad) { closeEd(); then?.(); return true; }
  try {
    if (k === 'start' && text.trim()) { const d = parseDate(text, sDay(t)); if (d.day < 0) throw new Error(T('That date is before the project starts ({0})', niceY(0))); }
    else applyCell(mt(model(), id), t, k, text);
  } catch (e) { return edError(e.message); }
  const r = el.getBoundingClientRect(), bar = $(`#bars [data-bar="${id}"]`)?.getBoundingClientRect(), v = $('#main .view').getBoundingClientRect(), seen = bar && bar.left > v.left + G.tw * Z() && bar.left < v.right;
  closeEd(); then?.();
  setCell(id, k, text, seen && k === 'start' ? { x: bar.left, y: bar.bottom } : { x: r.left, y: r.bottom }).then(bad => {
    if (!bad) return;
    // Refused by the engine: back to the cell, with what was typed.
    const row = G.keyRow.get(key); if (row == null || ed) return toast(bad, 1); setCur(row, k); openEd(text); if (ed) { ed.was = was; edError(bad); }
  });
  return true;
}
function edError(msg) { ed.bad = msg; ed.el.classList.add('bad'); ed.el.setAttribute('aria-invalid', 'true'); drawPop(); ed.el.focus({ preventScroll: true }); return false; }
/** A short note at the cell, for cells that can't be edited. */
let noteT; function cellNote(msg) {
  $('#cpop')?.remove(); const c = $('#rows .cur'); if (!c) return toast(msg);
  const p = document.createElement('div'); p.id = 'cpop'; p.className = 'cpop note'; p.setAttribute('role', 'status'); p.textContent = msg; document.body.appendChild(p); placePop(p, c);
  clearTimeout(noteT); noteT = setTimeout(() => p.remove(), 4000);
}
addEventListener('keydown', () => { if (!ed) $('#cpop')?.remove(); }, true); addEventListener('scroll', () => { const p = $('#cpop'); if (!p) return; if (ed) placePop(p, ed.el); else p.remove(); }, true);
const hasPop = k => ['deps', 'who', 'pct'].includes(k) || isDateCol(k) || fieldOf(k)?.values.length > 0;
function placePop(p, c) {
  const r = c.getBoundingClientRect(), z = Z(); p.style.left = Math.max(8, Math.min(r.left / z - 1, vw() - p.offsetWidth - 8)) + 'px';
  const y = r.bottom / z + 4; p.style.top = (y + p.offsetHeight > vh() - 6 && r.top / z - p.offsetHeight - 4 > 40 ? r.top / z - p.offsetHeight - 4 : y) + 'px';
}
/* The word being typed in a list with commas: [from, to, text]. */
function token() { const v = ed.el.value, at = ed.el.selectionStart ?? v.length, a = v.lastIndexOf(',', at - 1) + 1; let b = v.indexOf(',', at); if (b < 0) b = v.length; return [a, b, v.slice(a, b).trim()]; }
function putToken(text, more) { const [a, b] = token(), v = ed.el.value, head = v.slice(0, a) + (a ? ' ' : ''), tail = v.slice(b); ed.el.value = head + text + (more && !tail ? ', ' : tail); const at = (head + text).length + (more && !tail ? 2 : 0); ed.el.setSelectionRange(at, at); changedEd(); }
function changedEd() { ed.bad = null; ed.el.classList.remove('bad'); ed.el.removeAttribute('aria-invalid'); ed.moved = false; drawPop(); }
/** What is offered under the editor: errors, dates, people, tasks, quick values. */
function drawPop() {
  const k = ed.k, t = task(ed.id), v = ed.el.value; let top = '', list = [], cal = '', hint = '';
  ed.at = ed.moved ? ed.at : -1;
  if (isDateCol(k)) {
    let day = cellDay(t, k); try { const d = parseDate(v, cellDay(t, k) ?? sDay(t)); if (d) { day = d.day; if (v.trim() !== ed.was.trim()) top = `<p class="read">${esc(niceY(day))}${d.min != null ? ' ' + hm(d.min) : ''}${isOff(day) ? ` · ${T('day off')}` : ''}</p>`; } } catch (e) {}
    ed.day = day; const m = ed.month ?? unitStart('month', day ?? sDay(t)); cal = calHtml(m, day);
    if (k === 'start' && !t.deps.length && t.constraint) hint = T('Empty: starts as soon as it can');
    if (k === 'finish') hint = T('Changes the duration');
  } else if (k === 'who') {
    let who = []; try { who = parseWho(v); } catch (e) {}
    if (who.length) top = `<div class="chips">${who.map((a, i) => `<span class="chipx"><b>${esc(a.name)}</b>${a.form === 'pct' ? `<button data-units="${i}" aria-label="${esc(T('Units of {0}: {1}%', a.name, a.units))}" data-hint="${T('Click to change: 100, 50, 25, 75 %')}">${a.units}%</button>` : ''}<button data-unwho="${i}" aria-label="${esc(T('Remove {0}', a.name))}">${ic('close')}</button></span>`).join('')}</div>`;
    const q = token()[2].replace(/\[.*$/, ''), on = new Set(who.map(a => a.name)), typed = !on.has(q) || !resOf(q) ? norm(q) : '', known = !!resOf(q);
    list = D.resources.filter(r => !on.has(r.name) && (known || !typed || norm(r.name).includes(typed) || norm(r.initials || '') === typed)).slice(0, 8).map(r => ({ html: `${ic(r.kind === 'work' ? 'person' : r.kind === 'material' ? 'material' : 'money')}<span>${esc(r.name)}</span>`, run: () => { if (known) { ed.el.setSelectionRange(v.length, v.length); ed.el.value = v.replace(/[,\s]*$/, '') + ', '; ed.el.setSelectionRange(9999, 9999); } putToken(r.name, true); }, sure: !known && typed.length > 1 && norm(r.name).startsWith(typed) }));
    if (typed && !D.resources.some(r => norm(r.name) === typed)) hint = T('“{0}” isn\'t on the team yet and will be added', q);
  } else if (k === 'deps') {
    const q = token()[2], n = q.match(/^#?(\d+)/), hit = n && task(+n[1]), rel = relatives(tIdx(t.id)), had = new Set((v.match(/\d+/g) || []).map(Number));
    if (hit) top = `<p class="read">${esc(`${hit.id} ${hit.name}`)}</p>`;
    if (!/^#?\d+\s*(fs|ss|ff|sf|[+-])/i.test(q)) {
      const w = norm(q), near = tIdx(t.id);
      list = D.tasks.filter(x => !rel.has(x.id) && (!had.has(x.id) || (n && x.id !== +n[1])) && (!q || (n ? String(x.id).startsWith(n[1]) && x.id !== +n[1] : norm(x.name).includes(w)))).map(x => [Math.abs(tIdx(x.id) - near) + (w && !n && norm(x.name).startsWith(w) ? -1e5 : 0) + (tIdx(x.id) > near ? 2 : 0), x]).sort((a, b) => a[0] - b[0]).slice(0, 8).map(([, x]) => ({ html: `<small>${x.id}</small><span>${esc(x.name)}</span>`, run: () => putToken(String(x.id)), sure: !!q && !n }));
    }
    hint = T('By name or number. 3SS: start together · 3FF: finish together · 3+2d: two days later');
  } else if (k === 'pct') list = [0, 25, 50, 75, 100].map(p => ({ html: `<span>${p}%</span>`, run: () => { ed.el.value = p + '%'; commitEd(); } }));
  else if (fieldOf(k)?.values.length) { const q = norm(v), all = fieldOf(k).values; list = (v.trim() === ed.was.trim() ? all : all.filter(x => norm(x).includes(q))).map(x => ({ html: `<span>${esc(x)}</span>`, run: () => { ed.el.value = x; commitEd(); }, sure: !!q && v.trim() !== ed.was.trim() })); }
  ed.opts = list; if (!ed.moved && list[0]?.sure) ed.at = 0; if (ed.at >= list.length) ed.at = list.length - 1;
  let p = $('#cpop'); if (p?.classList.contains('note')) { p.remove(); p = null; }
  if (!top && !list.length && !cal && !ed.bad && !hint) { p?.remove(); return; }
  if (!p) { p = document.createElement('div'); p.id = 'cpop'; p.addEventListener('pointerdown', e => e.preventDefault()); p.addEventListener('mousedown', e => e.preventDefault()); p.addEventListener('click', popClick); document.body.appendChild(p); }
  p.className = `cpop p-${k.startsWith('x:') ? 'x' : k}`;
  p.innerHTML = `<div class="cerr" id="cpop-err" role="alert">${ed.bad ? ic('error') + `<span>${esc(ed.bad)}</span>` : ''}</div>${top}${list.length ? `<div class="copts" role="listbox" aria-label="${esc(colName(k))}">${list.map((o, i) => `<div class="copt" role="option" id="copt-${i}" data-opt="${i}" aria-selected="${i === ed.at}">${o.html}</div>`).join('')}</div>` : ''}${cal}${hint ? `<p class="chint">${esc(hint)}</p>` : ''}`;
  if (ed.at >= 0) ed.el.setAttribute('aria-activedescendant', 'copt-' + ed.at); else ed.el.removeAttribute('aria-activedescendant');
  placePop(p, ed.el);
}
function calHtml(m, day) {
  const next = unitNext('month', m), from = m - ((wdOf(m) + 6) % 7), td = todayOff(); let h = '';
  for (let d = from; d < next || (d - from) % 7; d++) h += `<button data-cday="${d}" tabindex="-1" class="${d < m || d >= next ? 'o' : ''} ${isOff(d) ? 'off' : ''} ${d === td ? 'td' : ''} ${d === day ? 'on' : ''}" aria-label="${esc(niceY(d))}">${dateOf(d).getUTCDate()}</button>`;
  return `<div class="ccal"><div class="cch"><button data-cmon="${unitStart('month', m - 1)}" tabindex="-1" aria-label="${T('Previous month')}">${ic('chev-left')}</button><b>${esc(FMT.month.format(dateOf(m)))}</b><button data-cmon="${next}" tabindex="-1" aria-label="${T('Next month')}">${ic('chev-right')}</button></div><div class="ccg">${ORDER.map(i => `<i>${esc(wdName(i).slice(0, 2))}</i>`).join('')}${h}</div></div>`;
}
const dayText = d => `${mmdd(d)}/${dateOf(d).getUTCFullYear()}`;
function popClick(e) {
  e.stopPropagation(); const b = e.target.closest('[data-opt],[data-cday],[data-cmon],[data-units],[data-unwho]'); if (!b || !ed) return;
  if (b.dataset.opt) { ed.opts[+b.dataset.opt].run(); ed?.el.focus(); return; }
  if (b.dataset.cday) { ed.el.value = dayText(+b.dataset.cday); return commitEd(); }
  if (b.dataset.cmon) { ed.month = +b.dataset.cmon; return drawPop(); }
  const who = parseWho(ed.el.value), i = +(b.dataset.units ?? b.dataset.unwho);
  if (b.dataset.units) { const u = [100, 50, 25, 75], n = u[(u.indexOf(who[i].units) + 1) % 4]; who[i].units = who[i].amount = n; } else who.splice(i, 1);
  ed.el.value = whoStr({ who }); ed.el.setSelectionRange(9999, 9999); changedEd(); ed.el.focus();
}
/** Keys inside the editor. */
function edKey(e) {
  const c = comboOf(e); if (!c || e.isComposing) return; e.stopPropagation();
  const move = fn => { e.preventDefault(); const pick = ed.at >= 0 && (ed.moved || ed.opts[ed.at].sure) ? ed.opts[ed.at] : null; if (pick) { pick.run(); if (!ed) return fn?.(); if (ed.k === 'who') ed.el.value = ed.el.value.replace(/,\s*$/, ''); } commitEd(fn); };
  if (c === 'Escape') { e.preventDefault(); return cancelEd(); }
  if (c === 'Enter') return move(() => inCell() && stepRow(1)); if (c === 'Shift+Enter') return move(() => inCell() && stepRow(-1));
  if (c === 'Tab') return move(() => inCell() && stepTab(1)); if (c === 'Shift+Tab') return move(() => inCell() && stepTab(-1));
  if (c === 'ArrowDown' || c === 'ArrowUp') {
    const by = c === 'ArrowDown' ? 1 : -1; e.preventDefault();
    if (ed.opts.length) { ed.moved = true; ed.at = (ed.at + by + ed.opts.length + (ed.at < 0 && by < 0 ? 1 : 0)) % ed.opts.length; $$('#cpop .copt').forEach((o, i) => o.setAttribute('aria-selected', i === ed.at)); ed.el.setAttribute('aria-activedescendant', 'copt-' + ed.at); $(`#copt-${ed.at}`)?.scrollIntoView({ block: 'nearest' }); return; }
    if (isDateCol(ed.k)) { let d = (ed.day ?? sDay(task(ed.id))) + by; while (isOff(d) && Math.abs(d) < 9e4) d += by; ed.month = null; ed.el.value = dayText(d); ed.el.select(); return changedEd(); }
    if (ed.typed) return move(() => inCell() && stepRow(by)); return;
  }
  if (c === 'Alt+Enter' || c === 'Ctrl+Enter') return move();
  if (e.ctrlKey && ['s', 'k', 'f', 'p', 'o'].includes(e.key.toLowerCase())) { e.preventDefault(); commitEd(); }
}
document.addEventListener('keydown', e => { if (ed && e.target === ed.el) edKey(e); }, true);
document.addEventListener('input', e => { if (ed && e.target === ed.el) { if (isDateCol(ed.k)) ed.month = null; changedEd(); } });
// A click elsewhere saves; if the text is wrong the click doesn't count, so nothing typed is lost.
addEventListener('pointerdown', e => {
  if (!ed || e.target === ed.el || e.target.closest?.('#cpop')) return;
  if (!commitEd()) { e.preventDefault(); e.stopPropagation(); noClickSoon = true; }
}, true);

/* ---------- new tasks ---------- */
const nextId = m => Math.max(0, ...m.tasks.map(t => t.id)) + 1;
/** Opens the name of a task for typing. */
function nameNew(id, fresh) { const r = G.rowOf.get(id); if (r == null) return; setCur(r, 'name'); openEd(undefined, { all: true, fresh }); }
/** Adds a task above or below the current one and leaves its name open. Esc takes it back. */
function insertTask(above) {
  if (view !== 'gantt') setView('gantt');
  if (primary == null || !task(primary)) { act('add'); return; }
  let id; return commit(m => {
    id = nextId(m); const i = m.tasks.findIndex(t => t.id === primary), p = m.tasks[i], open = !above && task(primary).summary && !collapsed.has(primary) && !G.flat;
    m.tasks.splice(above ? i : open ? i + 1 : subtreeEnd(m.tasks, i), 0, newTask(id, T('New task'), { level: p.level + (open ? 1 : 0) }));
  }).then(ok => { if (!ok) return; if (!G.rowOf.has(id)) return toast(T('The new task is hidden by the filter')); nameNew(id, true); });
}

/* ---------- several cells at once ---------- */
/** Runs fn(x, t, k, r, c) over the range; collects why some cells were left alone. */
function editRange(fn, msg) {
  const g = rangeOf(), bad = []; let done = 0;
  return commit(m => {
    const at = new Map(m.tasks.map(t => [t.id, t]));
    for (let r = g.r0; r <= g.r1; r++) { const t = taskAt(r); if (!t) continue; for (let c = g.c0; c <= g.c1; c++) { const k = G.cols[c][0], why = whyNot(t, k); if (why) { bad.push(why); continue; } try { if (fn(at.get(t.id), t, k, r, c) !== false) done++; } catch (e) { bad.push(e.message); } } }
    if (!done) { cellNote(bad[0] || T('There is nothing to change')); return false; }
  }, () => [msg(done), bad.length ? T(bad.length === 1 ? '1 cell didn\'t change: {1}' : '{0} cells didn\'t change. The first: {1}', bad.length, bad[0]) : ''].filter(Boolean).join('. '));
}
/** A start typed for many tasks at once can't ask about each link. */
const mustAsk = (t, k) => k === 'start' && t.deps.length > 0 && t.manual == null && t.as == null;
const clearCells = () => editRange((x, t, k) => {
  if (k === 'name') throw new Error(T('A task needs a name. {0} deletes the task.', keyLabel('Ctrl+Delete')));
  if (k === 'dur' || k === 'finish') throw new Error(T('Type a duration such as 3d, 4h or 2w; 0 makes a milestone'));
  if (cellText(t, k, true) === '' || (k === 'start' && !t.constraint)) return false; applyCell(x, t, k, '');
}, n => plural(n, 'Cleared 1 cell', 'Cleared {0} cells'));
/** Ctrl+D: the first row of the range goes into the others; a single cell takes the one above. */
function fillDown() {
  if (!inCell()) return; let g = rangeOf(); if (g.r0 === g.r1) { let r = g.r0 - 1; while (r >= 0 && !taskAt(r)) r--; if (r < 0) return; g = { ...g, r0: r }; }
  const from = taskAt(g.r0), wide = mark; if (rangeOf().r0 === rangeOf().r1) mark = { key: G.rows[g.r0].key, k: G.cols[wide ? (colAt(cur.k) === g.c0 ? g.c1 : g.c0) : g.c0][0] };
  const p = editRange((x, t, k, r) => { if (r === g.r0) return false; if (mustAsk(t, k)) throw new Error(T('“{0}” waits for other tasks: change its start in its own row', t.name)); applyCell(x, t, k, cellText(from, k, true)); }, n => plural(n, 'Filled 1 cell', 'Filled {0} cells'));
  mark = wide; return p;
}

/* ---------- clipboard ---------- */
let clip = null; // the last thing copied here: { text, tasks }
const tsv = v => /[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
/** Text with tabs, as spreadsheets write it, into rows of cells. */
function readTsv(s) {
  const rows = [[]]; let v = '', q = false; s = s.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch === '"') { if (s[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += ch; } else if (ch === '"' && v === '') q = true; else if (ch === '\t') { rows.at(-1).push(v); v = ''; } else if (ch === '\n') { rows.at(-1).push(v); v = ''; rows.push([]); } else v += ch; }
  rows.at(-1).push(v); return rows.filter(r => r.some(x => x.trim()));
}
// Headings as Excel, MS Project and rplan write them.
const HEADS = { name: 'name|task|task name|tarea|nombre|nombre de tarea|nombre de la tarea|actividad|activity', dur: 'dur|duration|duracion|days|dias', start: 'start|start date|comienzo|inicio|fecha de inicio', finish: 'finish|end|end date|finish date|fin|fecha de fin|final', deps: 'after|predecessors|despues de|tras|predecesoras|depends on|depende de|after (predecessors)|tras (predecesoras)', who: 'who|people|resource names|resources|quien|personas|nombres de los recursos|recursos|responsable|assigned to', pct: 'done|% done|% complete|% completado|hecho|avance|% avance|progress', work: 'work|trabajo', deadline: 'deadline|fecha limite', priority: 'priority|prioridad', note: 'notes|note|notas', num: '#|id|n.º|no.', wbs: 'wbs|edt', cost: 'cost|costo|coste' };
function readHeads(row) {
  const map = row.map(h => { const q = norm(h).trim().replace(/(?<=\w{2})\.$/, ''); return Object.entries(HEADS).find(([, l]) => l.split('|').includes(q))?.[0] || (D.fields.find(f => norm(f.name) === q) ? 'x:' + D.fields.find(f => norm(f.name) === q).name : null); });
  return map.includes('name') || map.filter(Boolean).length > 1 && map.filter(Boolean).length >= row.length / 2 ? map : null;
}
const rowsText = ts => { const min = Math.min(...ts.map(t => t.level)); return ts.map(t => ['  '.repeat(t.level - min) + t.name, t.summary ? '' : fmtDur(t.edur, t.elapsed), depsStr(t), whoStr(t), t.pct].map(v => tsv(String(v))).join('\t')).join('\n'); };
function copySel(e, cutting) {
  if (view !== 'gantt' || !sel.size) return false;
  const g = rangeOf(), put = (text, msg) => { e.clipboardData.setData('text/plain', text); e.preventDefault(); toast(msg); };
  if (g) {
    const out = []; for (let r = g.r0; r <= g.r1; r++) { const t = taskAt(r); if (t) out.push(G.cols.slice(g.c0, g.c1 + 1).map(c => tsv(cellText(t, c[0]))).join('\t')); }
    clip = null; cut = null; const n = out.length * (g.c1 - g.c0 + 1); e.clipboardData.setData('text/plain', out.join('\n')); e.preventDefault();
    if (cutting) clearCells(); else toast(plural(n, 'Copied 1 cell', 'Copied {0} cells')); return true;
  }
  const take = new Set(sel); D.tasks.forEach((t, i) => { if (sel.has(t.id) && t.summary && (cutting || collapsed.has(t.id))) for (let j = i + 1; j < subtreeEnd(D.tasks, i); j++) take.add(D.tasks[j].id); });
  const ts = D.tasks.filter(t => take.has(t.id)), text = rowsText(ts), at = new Set(take);
  clip = { text, tasks: model().tasks.filter(t => at.has(t.id)) }; cut = cutting ? take : null;
  put(text, cutting ? plural(ts.length, 'Cut 1 task. Paste it in its new place, or press Esc.', 'Cut {0} tasks. Paste them in their new place, or press Esc.') : plural(ts.length, 'Copied 1 task. Paste it here or in a spreadsheet.', 'Copied {0} tasks. Paste them here or in a spreadsheet.'));
  if (cutting) showSelection(); return true;
}
/** Pastes at the cursor: whole tasks, cells over cells, or rows from a spreadsheet as new tasks. */
function pasteAt(text) {
  text = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (clip && clip.text === text) {
    if (cut) { const ids = D.tasks.filter(t => cut.has(t.id)).map(t => t.id), to = primary; cut = null; if (G.flat) return toast(T('Turn off sorting and grouping to indent or move tasks'), 1); return restructure(m => { const i = to == null || ids.includes(to) ? -1 : m.tasks.findIndex(t => t.id === to); if (i < 0) return false; const top = ids.filter(id => { const p = parentsOf(D.tasks)[tIdx(id)]; return p < 0 || !ids.includes(D.tasks[p].id); }); return moveTasksTo(m, top, subtreeEnd(m.tasks, i), m.tasks[i].level); }, plural(ids.length, 'Moved 1 task', 'Moved {0} tasks')).then(ok => { showSelection(); return ok; }); }
    return pasteTasks(clip.tasks);
  }
  const rows = readTsv(text); if (!rows.length) return;
  return inCell() ? pasteCells(rows) : pasteRows(text);
}
/** Copies of whole tasks, with everything they have; links among them point to the copies. */
function pasteTasks(src) {
  const ids = [];
  return commit(m => {
    let [at, base] = insertAt(m), id = nextId(m); const min = Math.min(...src.map(t => t.level)), map = new Map(src.map(t => [t.id, id++]));
    src.forEach((t, k) => { const c = structuredClone(t); c.id = map.get(t.id); ids.push(c.id); c.level = base + t.level - min; c.deps = c.deps.filter(d => map.has(d.id) || m.tasks.some(x => x.id === d.id)).map(d => ({ ...d, id: map.get(d.id) ?? d.id })); c.as = c.af = c.ac = null; c.pct = 0; c.baselines = []; m.tasks.splice(at + k, 0, c); });
  }, plural(src.length, 'Pasted 1 task', 'Pasted {0} tasks')).then(ok => { if (ok) { sel = new Set(ids); primary = anchor = ids[0]; cur = mark = null; showSelection(); showRow(G.rowOf.get(ids[0]) ?? 0); } return ok; });
}
/** Writes cells from the cursor on; rows past the end become new tasks. */
function pasteCells(rows) {
  const g = rangeOf(), heads = rows.length > 1 && readHeads(rows[0]), body = heads ? rows.slice(1) : rows, one = !heads && rows.length === 1 && rows[0].length === 1;
  if (one && mark) return editRange((x, t, k) => { if (mustAsk(t, k)) throw new Error(T('“{0}” waits for other tasks: change its start in its own row', t.name)); applyCell(x, t, k, rows[0][0]); }, n => plural(n, 'Pasted 1 cell', 'Pasted {0} cells'));
  if (one) { const { key, k, id } = cur; return setCell(id, k, rows[0][0], cellPoint()).then(bad => { if (bad) { const r = G.keyRow.get(key); if (r != null && !ed) { setCur(r, k); cellNote(bad); } else toast(bad, 1); } return !bad; }); }
  const cols = heads ? heads : rows[0].map((_, c) => G.cols[g.c0 + c]?.[0]), bad = []; let cells = 0, added = 0;
  return commit(m => {
    const at = new Map(m.tasks.map(t => [t.id, t])); let r = g.r0, id = nextId(m), last = null; const fresh = new Set();
    for (const row of body) {
      while (r < G.rows.length && !taskAt(r)) r++;
      let t = taskAt(r++), x;
      if (t) x = at.get(t.id);
      else { x = newTask(id++, T('Pasted task'), { level: last ? last.level : 0, _new: fresh }); fresh.add(x.id); const i = last ? m.tasks.indexOf(last) + 1 : m.tasks.length; m.tasks.splice(i, 0, x); added++; }
      last = x; const order = ['name', 'dur', 'start', 'finish'], put = row.map((v, c) => [cols[c], v]).filter(([k]) => k).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])), hasDur = put.some(([k, v]) => k === 'dur' && v.trim());
      for (const [k, v] of put) {
        if (['num', 'wbs'].includes(k) || (k === 'finish' && hasDur) || (!t && !v.trim())) continue;
        try { if (t) { const why = whyNot(t, k); if (why) throw new Error(why); if (v.trim() === cellText(t, k).trim()) continue; if (mustAsk(t, k)) throw new Error(T('“{0}” waits for other tasks: change its start in its own row', t.name)); } if (!t && k === 'start') x._start = nextWork((parseDate(v, 0)?.day || 0) * 1440); applyCell(x, t, k, v); cells++; } catch (e) { bad.push(e.message); }
      }
      delete x._new; delete x._start;
    }
    if (!cells) { cellNote(bad[0] || T('There is nothing to change')); return false; }
  }, () => [plural(cells, 'Pasted 1 cell', 'Pasted {0} cells'), added ? plural(added, '1 new task', '{0} new tasks') : '', bad.length ? T(bad.length === 1 ? '1 cell didn\'t change: {1}' : '{0} cells didn\'t change. The first: {1}', bad.length, bad[0]) : ''].filter(Boolean).join('. '));
}
const cellPoint = () => { const r = $('#rows .cur')?.getBoundingClientRect(); return r ? { x: r.left, y: r.bottom } : {}; };
/** Rows from a spreadsheet or a list, as new tasks after the current one. Columns by their headings if there are
    any; otherwise name, duration, links, people, %. Leading spaces indent. */
function pasteRows(text) {
  let rows = readTsv(text); if (!rows.length) return;
  const heads = readHeads(rows[0]); if (heads) rows = rows.slice(1); if (!rows.length) return;
  const usual = ['name', 'dur', null, 'who', 'pct'];
  let cols = heads ? heads.concat(heads.every((k, i) => k === usual[i]) ? usual.slice(heads.length) : []) : usual, links = false; const bad = [];
  if (!heads && rows[0].length > 1 && rows.every(r => /^\s*\d+\s*$/.test(r[0])) && !/^\s*\d+\s*$/.test(rows[0][1])) cols = ['num', ...cols];
  const n = cols.indexOf('name'), num0 = cols.indexOf('num'), lead = r => Math.floor((r[n] || '').match(/^\s*/)[0].length / 2), min = Math.min(...rows.map(lead)); let first;
  return commit(m => {
    let [at, base] = insertAt(m), id = nextId(m); first = id; const fresh = new Set(rows.map((_, i) => id + i)), map = new Map(rows.map((r, i) => [parseInt(r[num0], 10), id + i]));
    rows.forEach((r, i) => {
      const x = newTask(id + i, cl(r[n]) || T('Pasted task'), { level: base + lead(r) - min, _new: fresh });
      cols.forEach((k, c) => {
        let v = (r[c] || '').trim(); if (!k || !v || ['name', 'num', 'wbs', 'cost'].includes(k)) return;
        if (k === 'finish' && cols.some((q, j) => q === 'dur' && (r[j] || '').trim())) return; if (k === 'start') { try { x._start = nextWork(parseDate(v, 0).day * 1440); } catch (e) {} if (cols.includes('deps') && (r[cols.indexOf('deps')] || '').trim()) return; }
        if (k === 'deps') { if (num0 < 0) { links = true; return; } v = v.replace(/(^|[,;]\s*)(\d+)/g, (_, p, q) => p + (map.get(+q) ?? q)); }
        try { applyCell(x, null, k, v); } catch (e) { bad.push(e.message); }
      });
      delete x._new; delete x._start; m.tasks.splice(at + i, 0, x);
    });
    fixFamilyLinks(m); if (!heads && rows.some(r => r[cols.indexOf(null)]?.trim())) links = true;
  }, () => [plural(rows.length, 'Pasted 1 task', 'Pasted {0} tasks') + (links ? ' ' + T('(links are not pasted)') : ''), bad.length ? T(bad.length === 1 ? '1 cell was left out: {1}' : '{0} cells were left out. The first: {1}', bad.length, bad[0]) : ''].filter(Boolean).join('. ')).then(ok => { if (ok) { sel = new Set(rows.map((_, i) => first + i)); primary = anchor = first; cur = mark = null; render(); showRow(G?.rowOf.get(first) ?? 0); } return ok; });
}
const inField = e => e.target.matches?.('input,textarea,select,[contenteditable]');
document.addEventListener('copy', e => { if (!inField(e) && D && !$('dialog[open]')) copySel(e); });
document.addEventListener('cut', e => { if (!inField(e) && D && !$('dialog[open]')) copySel(e, true); });
document.addEventListener('paste', e => {
  const text = e.clipboardData.getData('text/plain'), adding = e.target.dataset?.f === 'new' && /[\t\n]/.test(text.trim());
  if ((inField(e) && !adding) || view !== 'gantt' || !text.trim() || $('dialog[open]')) return;
  e.preventDefault(); if (adding) pasteRows(text); else pasteAt(text);
});

/* ---------- the pointer on the table ---------- */
let handled = false, pressT; // a press already did what its click would do
function gridMounted(v) {
  const g = $('#gridl'), corner = $('.corner', v), bar = $('#tsb');
  g.addEventListener('scroll', () => { corner.scrollLeft = bar.scrollLeft = g.scrollLeft; g.classList.toggle('off0', g.scrollLeft > 0); corner.classList.toggle('off0', g.scrollLeft > 0); }, { passive: true });
  bar.addEventListener('scroll', () => { if (Math.abs(g.scrollLeft - bar.scrollLeft) > 1) g.scrollLeft = bar.scrollLeft; }, { passive: true });
  corner.addEventListener('scroll', () => { if (Math.abs(g.scrollLeft - corner.scrollLeft) > 1) corner.scrollLeft = g.scrollLeft; }, { passive: true });
  corner.addEventListener('pointerdown', headDown);
  corner.addEventListener('dblclick', e => { const z = e.target.closest('.hz'); if (z) fitCol(z.dataset.size); });
  g.addEventListener('pointerdown', cellDown);
  v.addEventListener('contextmenu', e => {
    const h = e.target.closest('[data-hcol]'), row = e.target.closest('[data-row],[data-bar]'); clearTimeout(pressT);
    if (h) { e.preventDefault(); colFor = h.dataset.hcol; menuAt('col', e.clientX, e.clientY, colName(colFor)); }
    else if (row && !(ed && e.target === ed.el)) { e.preventDefault(); pointRow(+(row.dataset.row || row.dataset.bar), e); }
  });
  // Resting a finger on a task opens its menu.
  v.addEventListener('pointerdown', e => {
    clearTimeout(pressT); if (e.pointerType !== 'touch') return; const row = e.target.closest('[data-row],[data-bar]'), at = [e.clientX, e.clientY]; if (!row) return;
    const off = x => { if (x.type === 'pointermove' && Math.hypot(x.clientX - at[0], x.clientY - at[1]) < 8) return; clearTimeout(pressT); v.removeEventListener('pointermove', off); v.removeEventListener('pointerup', off); v.removeEventListener('pointercancel', off); };
    for (const n of ['pointermove', 'pointerup', 'pointercancel']) v.addEventListener(n, off);
    pressT = setTimeout(() => { if (drag?.on || $('#menu')) return; stopDrag(); noClickSoon = true; navigator.vibrate?.(10); pointRow(+(row.dataset.row || row.dataset.bar), { clientX: at[0], clientY: at[1] }); setTimeout(() => { noClickSoon = false; }, 700); }, 500);
  });
  $('#rows').addEventListener('focus', () => { if (!cur && !ed && !$('#menu')) setTimeout(() => { if (document.activeElement !== $('#rows') || cur || !G.rows.length) return; setCur(primary != null ? G.rowOf.get(primary) ?? 0 : G.rows.findIndex(r => r.kind === 'task'), 'name'); }, 0); });
  const sp = $('#split'); sp.addEventListener('pointerdown', splitDown); sp.addEventListener('dblclick', () => { setGpref({ split: G.gw }); redrawGantt(); });
  sp.addEventListener('keydown', e => {
    const by = { ArrowLeft: -16, ArrowRight: 16, PageUp: -80, PageDown: 80 }[e.key], to = by ? G.tw + by : e.key === 'Home' ? NUM_W + 80 : e.key === 'End' ? G.gw : e.key === 'Enter' ? G.gw : null;
    if (to == null) return; e.preventDefault(); e.stopPropagation(); setGpref({ split: Math.max(NUM_W + 80, to) }); redrawGantt();
  });
}
function cellDown(e) {
  if (e.button !== 0 || e.pointerType === 'touch' || drag) return; const row = e.target.closest('.row[data-row]'); if (!row || e.target.closest('button,#ced')) return;
  const id = +row.dataset.row, r = G.keyRow.get(row.dataset.rk), c = e.target.closest('[data-col]'), k = c?.dataset.col; if (r == null) return;
  if (k === 'num' || !k) { e.preventDefault(); document.activeElement.blur(); if (!G.flat && k) startDrag(e, { kind: 'row', ids: sel.has(id) ? D.tasks.filter(t => sel.has(t.id)).map(t => t.id) : [id] }); return; }
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); return; }
  e.preventDefault(); handled = true;
  const again = inCell() && cur.key === row.dataset.rk && cur.k === k && !mark && !e.shiftKey; setCur(r, k, e.shiftKey);
  // Dragging over cells selects a range.
  let moved = false; const over = ev => {
    const q = Math.max(0, Math.min(G.rows.length - 1, rowAtGrid(ev.clientY))), x = (ev.clientX - $('#gridl').getBoundingClientRect().left) / Z(), froze = G.cols[0][2] + G.cols[1][2], at = x < froze ? x : x + $('#gridl').scrollLeft; let n = 0, w = 0; while (n < G.cols.length - 1 && w + G.cols[n][2] <= at) w += G.cols[n++][2];
    const key = G.cols[Math.max(1, n)][0]; if (!moved && q === r && key === k) return; moved = true; if (taskAt(q) && (cur?.key !== G.rows[q].key || cur.k !== key)) { if (!mark) mark = { key: row.dataset.rk, k }; setCur(q, key, true); }
  }, up = () => { removeEventListener('pointermove', over); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); setTimeout(() => { handled = false; }, 0); if (again && !moved && inCell()) openEd(); };
  addEventListener('pointermove', over); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}
const rowAtGrid = y => Math.floor((y - $('#rows').getBoundingClientRect().top) / Z() / RH);
/** A click on a row or a bar that wasn't handled while pressing. */
function pickRow(id, e) {
  if (handled) { handled = false; return; }
  const c = e.target.closest('[data-col]'), row = e.target.closest('.row'), k = c?.dataset.col;
  if (e.target.closest('#ced')) return;
  if (e.detail === 2 && e.target.closest('[data-bar]')) return openDetails(id);
  if (k && k !== 'num' && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.pointerType) { const again = inCell() && cur.key === row.dataset.rk && cur.k === k; if (again) return openEd(); return setCur(G.keyRow.get(row.dataset.rk), k); }
  cur = mark = null; if (document.activeElement === $('#rows')) document.activeElement.blur();
  selectClick(id, e); showSelection(); paintCursor();
}
/** Opens the menu of a row where the pointer is. */
function pointRow(id, e) { if (ed && !commitEd()) return; if (!sel.has(id)) { cur = mark = null; sel = new Set([id]); primary = anchor = id; showSelection(); paintCursor(); } else if (primary !== id && !cur) primary = id; hideTip(); rowMenu(e); }
function menuAt(name, x, y, label) {
  const from = $('#rows'); openMenu(name, from, true); from.removeAttribute('aria-expanded'); const m = $('#menu'); if (!m) return; m.setAttribute('aria-label', label); placeMenu(m, { left: x, right: x, top: y, bottom: y - 4 });
}
function rowMenu(e) {
  let x = e?.clientX, y = e?.clientY; if (!e) { const r = ($('#rows .cur') || G.rec.get(G.rows[G.rowOf.get(primary)]?.key)?.el)?.getBoundingClientRect(); if (!r) return; x = r.left + 24; y = r.bottom; }
  menuAt('task', x, y, sel.size > 1 ? T('{0} tasks', sel.size) : task(primary).name);
}
// Everything that applies to the selected tasks. Other files add items with registerMenu('task', …).
registerMenu('task', () => {
  const t = task(primary); if (!t) return []; const many = sel.size > 1, k = keyLabel, ms = !t.summary && t.edur === 0, leaf = !t.summary && !many;
  return [['h', many ? T('{0} tasks', sel.size) : `${t.id} · ${t.name}`],
    ...(many ? [['link-chain', T('Link the selected tasks in order'), '', '', { icon: 'link' }]] : [['open-details', T('Open the details panel'), k('Alt+Enter'), '', { icon: 'sidebar' }], ['rename', T('Edit the name'), 'F2', '', { icon: 'edit' }], ['to-task', T('Show its bar'), '', '', { icon: 'target' }]]), ['-'],
    ['insert:above', T('Insert a task above'), k('Insert'), '', { icon: 'plus' }], ['insert:below', T('Insert a task below'), k('Ctrl+Enter'), '', { icon: 'plus' }],
    ...(G?.flat ? [] : [['indent', T('Indent — make a subtask'), k('Alt+Shift+ArrowRight'), '', { icon: 'indent' }], ['outdent', T('Outdent'), k('Alt+Shift+ArrowLeft'), '', { icon: 'outdent' }]]), ['-'],
    ['clip:cut', T('Cut'), k('Ctrl+X'), '', { icon: 'close' }], ['clip:copy', T('Copy'), k('Ctrl+C'), '', { icon: 'copy' }], ['clip:paste', T('Paste'), k('Ctrl+V'), '', { icon: 'copy' }], ['-'],
    ...(leaf ? [...(t.done ? [] : [...(t.started || ms ? [] : [['act-start', T('Mark the task as started today'), '', '', { icon: 'flag' }]]), ['act-done', T('Mark the task complete'), '', '', { icon: 'check' }]]), ...(t.sub || t.af != null ? [] : [[`milestone`, ms ? T('Make it a task of one day') : T('Make it a milestone'), '', '', { icon: 'milestone' }]]), ...(t.constraint ? [['free-date', T('Remove its constraint: {0}', consLabel(t.constraint)), '', '', { icon: 'pin' }]] : [])] : []),
    ['inactive', t.inactive ? T('Make it active again') : T('Make it inactive'), '', '', { icon: 'pause' }], ['-'], ['del-sel', many ? T('Delete {0} tasks', sel.size) : T('Delete task'), k('Ctrl+Delete'), '', { icon: 'trash', danger: true }]];
});
registerAction('rename', () => { const r = G.rowOf.get(primary); if (r != null) { setCur(r, 'name'); openEd(); } });
registerAction('to-task', () => { if (isPhone()) { store('gpane', 'chart'); render(); } scrollToTask(primary); });
registerAction('insert', (el, a) => insertTask(a === 'above'));
registerAction('milestone', () => { const t = task(primary); commit(m => { const x = mt(m, t.id); if (t.edur) { x.dur = 0; x.work = null; x.elapsed = false; } else x.dur = dmin(); }, t.edur ? T('“{0}” is a milestone now', t.name) : T('“{0}” is a task again', t.name)); });
registerAction('free-date', () => commit(m => { mt(m, primary).constraint = null; }, T('“{0}” starts as soon as it can', task(primary).name)));
registerAction('inactive', () => { const on = !task(primary).inactive; commit(m => { m.tasks.forEach(t => { if (sel.has(t.id)) t.inactive = on; }); }, on ? T('Inactive: it no longer counts for dates or cost') : T('Active again')); });
registerAction('clip', async (el, a) => {
  if (inCell()) focusGrid();
  if (a !== 'paste') { if (!document.execCommand(a)) toast(T('Press {0}', keyLabel(a === 'cut' ? 'Ctrl+X' : 'Ctrl+C'))); return; }
  let text = ''; try { text = await navigator.clipboard.readText(); } catch (e) { text = clip?.text || ''; } if (text.trim()) pasteAt(text); else toast(T('There is nothing to paste. Copy some rows first, or press {0}', keyLabel('Ctrl+V')));
});

/* ---------- headings and splitter with the pointer ---------- */
function follow(e, move, up) {
  e.preventDefault(); let on = false; const mv = ev => { if (!on && Math.abs(ev.clientX - e.clientX) < 4) return; on = true; document.body.classList.add('dragging-on'); hideHint(); move(ev); };
  const end = ok => ev => { if (ev.type === 'keydown') { if (ev.key !== 'Escape') return; ev.preventDefault(); ev.stopPropagation(); noClickSoon = true; } removeEventListener('pointermove', mv); removeEventListener('pointerup', yes); removeEventListener('pointercancel', no); removeEventListener('keydown', no, true); document.body.classList.remove('dragging-on'); if (on) { if (ok) noClick(); up(ok, ev); } }, yes = end(true), no = end(false);
  addEventListener('pointermove', mv); addEventListener('pointerup', yes); addEventListener('pointercancel', no); addEventListener('keydown', no, true);
}
function headDown(e) {
  if (e.button !== 0) return; if (ed && !commitEd()) return; const z = e.target.closest('.hz'), h = e.target.closest('[data-hcol]'); if (!h) return; const z0 = Z();
  if (z) { const k = z.dataset.size, w = colW(k), was = JSON.stringify(gpref()); return follow(e, ev => { setWidth(k, w + (ev.clientX - e.clientX) / z0); redrawGantt(); }, ok => { if (!ok) { Object.assign(gprefs, { cols: null, w: {} }, JSON.parse(was)); setGpref({}); redrawGantt(); } }); }
  const k = h.dataset.hcol; if (k === 'name' || e.pointerType === 'touch') return;
  let to = null; follow(e, ev => {
    const hs = $$('#ghead [data-hcol]').slice(1), x = ev.clientX; to = hs.findIndex(q => { const r = q.getBoundingClientRect(); return x < r.left + r.width / 2; }); if (to < 0) to = hs.length; h.classList.add('drag');
    let l = $('#coldrop'); if (!l) { l = document.createElement('div'); l.id = 'coldrop'; $('#main').appendChild(l); } const r = (hs[to] || hs.at(-1)).getBoundingClientRect(), m = $('#main').getBoundingClientRect(); l.style.left = ((hs[to] ? r.left : r.right) - m.left) / z0 - 1 + 'px';
  }, ok => { $('#coldrop')?.remove(); h.classList.remove('drag'); if (!ok || to == null) return; const c = visibleCols(), from = c.indexOf(k), at = to > from ? to - 1 : to; c.splice(from, 1); c.splice(at, 0, k); setCols(c); redrawGantt(); });
}
function splitDown(e) {
  if (e.button !== 0) return; const w = G.tw, was = gpref().split ?? null, z = Z(); let raf = 0;
  follow(e, ev => { setGpref({ split: Math.max(NUM_W + 80, w + (ev.clientX - e.clientX) / z) }); if (!raf) raf = requestAnimationFrame(() => { raf = 0; redrawGantt(); }); }, ok => { if (!ok) { setGpref({ split: was }); redrawGantt(); } });
}

addStrings('es', {
  'With whole rows selected: indent': 'Con filas completas seleccionadas: aplicar sangría', 'With whole rows selected: outdent': 'Con filas completas seleccionadas: quitar sangría',
  'Insert a task above': 'Insertar una tarea arriba', 'Insert a task below': 'Insertar una tarea abajo', 'Edit the cell': 'Editar la celda', 'Empty the cell': 'Vaciar la celda',
  'Fill down': 'Rellenar hacia abajo', 'With whole rows selected: delete them': 'Con filas completas seleccionadas: eliminarlas', 'Copy cells or rows': 'Copiar celdas o filas',
  'Cut cells or rows': 'Cortar celdas o filas', 'Paste (also from a spreadsheet)': 'Pegar (también desde una hoja de cálculo)',
  'Go from a cell to its whole row': 'Pasar de una celda a su fila completa', 'Next or previous cell that can be edited': 'Celda editable siguiente o anterior', 'Menu of the task': 'Menú de la tarea',
  'Compare with the baseline': 'Comparar con la línea base', 'Stop comparing': 'Dejar de comparar', 'Choose the columns': 'Elegir las columnas', 'Move it; with Alt, by the hour': 'Moverla; con Alt, por horas',
  'Drag a bar up or down': 'Arrastrar una barra arriba o abajo', 'Move it to another row or phase': 'Moverla a otra fila o fase',
  'Drag either edge of a bar': 'Arrastrar un extremo de una barra', 'Drag the mark inside a bar': 'Arrastrar la marca dentro de una barra', 'Set the % done': 'Cambiar el % de avance',
  'Drag the circle at either end of a bar': 'Arrastrar el círculo de un extremo de la barra', 'Link it to another task': 'Vincularla con otra tarea', 'Click a link': 'Clic en un vínculo',
  'Change or remove it': 'Cambiarlo o quitarlo', 'Drag below the last task': 'Arrastrar debajo de la última tarea', 'Add a task': 'Agregar una tarea',
  'Drag an empty part of the timeline, or Space and drag': 'Arrastrar una zona vacía de la línea de tiempo, o Espacio y arrastrar', 'Move around': 'Desplazarse',
  'Drag a heading or its edge': 'Arrastrar un encabezado o su borde', 'Move or resize a column': 'Mover una columna o cambiar su ancho',
  'Right click, or press and hold': 'Clic derecho, o mantener presionado', 'All the options of a task': 'Todas las opciones de una tarea',
  'Mark it as holiday or working day': 'Marcarla como día festivo o laborable', 'Drag the status date': 'Arrastrar la fecha de estado', 'Change it': 'Cambiarla',
  'Zoom the timeline around the pointer': 'Zoom de la línea de tiempo alrededor del puntero',
  'Numbers follow the order of the rows. Drag the row number to move a task.': 'Los números siguen el orden de las filas. Arrastra el número de fila para mover una tarea.',
  'This value comes from the sub-project\'s own file': 'Este dato viene del archivo del subproyecto',
  'People are assigned to the tasks inside a phase, not to the phase': 'Las personas se asignan a las tareas de la fase, no a la fase',
  'This value is calculated from the tasks in the phase': 'Este dato se calcula con las tareas de la fase',
  'The task is finished. Change its actual dates in Details.': 'La tarea ya terminó. Cambia sus fechas reales en Detalles.',
  'A milestone has no duration: change its start': 'Un hito no tiene duración: cambia su comienzo',
  'Type a start date, or open Details to use other constraints': 'Escribe una fecha de comienzo, o abre Detalles para usar otras restricciones', 'rplan calculates this value': 'rplan calcula este dato',
  'Click to select the row, drag to move it': 'Clic para seleccionar la fila; arrastra para moverla', 'Sort up': 'Orden ascendente', 'smallest first': 'de menor a mayor',
  'Sort down': 'Orden descendente', 'largest first': 'de mayor a menor', 'Fit the width to its contents': 'Ajustar el ancho al contenido', 'Hide this column': 'Ocultar esta columna',
  '“{0}” isn\'t a date. Try {1}, “9 mar”, “mon” or “+3” (working days later)': '“{0}” no es una fecha. Prueba {1}, “9 mar”, “lun” o “+3” (días laborables después)',
  'A task needs a name': 'Una tarea necesita un nombre', 'Type a duration such as 3d, 4h or 2w; 0 makes a milestone': 'Escribe una duración como 3d, 4h o 2w; con 0 se vuelve un hito',
  'There is no task {0}': 'No existe la tarea {0}', 'It can\'t finish before it starts ({0})': 'No puede terminar antes de empezar ({0})',
  'That date is before the project starts ({0})': 'Esa fecha es anterior al comienzo del proyecto ({0})', 'Type a date, or change the duration': 'Escribe una fecha o cambia la duración',
  'There is no working time between its start and {0}': 'No hay tiempo laborable entre su comienzo y el {0}', 'This column can\'t be edited': 'Esta columna no se puede editar',
  'Choose one of: {0}': 'Elige una de estas opciones: {0}', '“{0}” starts as soon as it can': '“{0}” empieza lo antes posible', 'day off': 'día libre',
  'Empty: starts as soon as it can': 'Vacío: empieza lo antes posible', 'Changes the duration': 'Cambia la duración', 'Units of {0}: {1}%': 'Unidades de {0}: {1}%',
  'Click to change: 100, 50, 25, 75 %': 'Clic para cambiar: 100, 50, 25, 75 %', '“{0}” isn\'t on the team yet and will be added': '“{0}” no está en el equipo: se agregará',
  'By name or number. 3SS: start together · 3FF: finish together · 3+2d: two days later': 'Por nombre o número. 3SS: empiezan juntas · 3FF: terminan juntas · 3+2d: dos días después',
  'Previous month': 'Mes anterior', 'Next month': 'Mes siguiente', 'The new task is hidden by the filter': 'El filtro oculta la tarea nueva', 'There is nothing to change': 'No hay nada que cambiar',
  'A task needs a name. {0} deletes the task.': 'Una tarea necesita un nombre. {0} elimina la tarea.',
  '“{0}” waits for other tasks: change its start in its own row': '“{0}” espera a otras tareas: cambia su comienzo directamente en su fila', 'Edit the name': 'Editar el nombre',
  'Show its bar': 'Ver su barra', 'Cut': 'Cortar', 'Copy': 'Copiar', 'Paste': 'Pegar', 'Make it a task of one day': 'Convertirla en tarea de un día',
  'Make it a milestone': 'Convertirla en hito', 'Remove its constraint: {0}': 'Quitar su restricción: {0}', 'Make it active again': 'Volver a activarla', 'Make it inactive': 'Desactivarla',
  'Delete {0} tasks': 'Eliminar {0} tareas', '“{0}” is a milestone now': '“{0}” ahora es un hito', '“{0}” is a task again': '“{0}” vuelve a ser una tarea',
  'Inactive: it no longer counts for dates or cost': 'Inactiva: ya no cuenta para las fechas ni los costos', 'Active again': 'Activa de nuevo', 'Press {0}': 'Presiona {0}',
  'There is nothing to paste. Copy some rows first, or press {0}': 'No hay nada que pegar. Primero copia unas filas, o presiona {0}', '1 cell didn\'t change: {1}': '1 celda no cambió: {1}',
  '{0} cells didn\'t change. The first: {1}': '{0} celdas no cambiaron. La primera: {1}', 'Cleared 1 cell': 'Se vació 1 celda', 'Cleared {0} cells': 'Se vaciaron {0} celdas',
  'Filled 1 cell': 'Se rellenó 1 celda', 'Filled {0} cells': 'Se rellenaron {0} celdas', 'Copied 1 cell': 'Se copió 1 celda', 'Copied {0} cells': 'Se copiaron {0} celdas',
  'Cut 1 task. Paste it in its new place, or press Esc.': 'Se cortó 1 tarea. Pégala en su nuevo lugar o presiona Esc.',
  'Cut {0} tasks. Paste them in their new place, or press Esc.': 'Se cortaron {0} tareas. Pégalas en su nuevo lugar o presiona Esc.', 'Moved 1 task': 'Se movió 1 tarea', 'Moved {0} tasks': 'Se movieron {0} tareas',
  'Pasted 1 cell': 'Se pegó 1 celda', 'Pasted {0} cells': 'Se pegaron {0} celdas', '1 new task': '1 tarea nueva', '{0} new tasks': '{0} tareas nuevas',
  '1 cell was left out: {1}': 'No se incluyó 1 celda: {1}', '{0} cells were left out. The first: {1}': 'No se incluyeron {0} celdas. La primera: {1}',
});
