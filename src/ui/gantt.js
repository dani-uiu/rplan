"use strict";
/* rplan — Gantt view: which columns and rows, the frame of the view and its painter. The table's cells and
   keys live in grid.js; the time scale, bars, links and dragging in timeline.js.

   Only the rows in sight are in the page. Each has a node in the table and one in the chart, kept from one
   drawing to the next in G.rec: a change rewrites the rows whose HTML differs and leaves the rest alone. */

const COLUMNS = {
  wbs: { label: () => T('WBS'), w: 48 },
  name: { label: () => T('Task'), w: 220 },
  dur: { label: () => T('Dur'), long: () => T('Duration'), w: 56, r: 1 },
  work: { label: () => T('Work'), w: 64, r: 1 },
  start: { label: () => T('Start'), w: 92 },
  finish: { label: () => T('Finish'), w: 92 },
  deps: { label: () => T('After'), long: () => T('After (predecessors)'), w: 84 },
  who: { label: () => T('Who'), w: 108 },
  pct: { label: () => T('% done'), w: 64, r: 1 },
  cost: { label: () => T('Cost'), w: 78, r: 1 },
  slack: { label: () => T('Slack'), w: 60, r: 1 },
  free: { label: () => T('Free slack'), w: 78, r: 1 },
  astart: { label: () => T('Actual start'), w: 96 },
  afinish: { label: () => T('Actual finish'), w: 96 },
  bstart: { label: () => T('Baseline start'), w: 104 },
  bfinish: { label: () => T('Baseline finish'), w: 104 },
  slip: { label: () => T('Slip'), long: () => T('Variance from the baseline'), w: 60, r: 1 },
  constraint: { label: () => T('Constraint'), w: 150 },
  deadline: { label: () => T('Deadline'), w: 92 },
  priority: { label: () => T('Priority'), w: 66, r: 1 },
  type: { label: () => T('Type'), w: 110 },
  ev: { label: () => T('Earned value'), w: 92, r: 1 },
  cpi: { label: () => 'CPI', w: 50, r: 1 },
  note: { label: () => T('Notes'), w: 180 },
};
const DEFAULT_COLS = ['wbs', 'dur', 'start', 'finish', 'deps', 'who', 'pct'];

/* ---------- what is remembered for each project: columns, widths, splitter ---------- */
let gprefs = null, gprefsFor = null;
function gpref() {
  if (gprefsFor !== D.path) { gprefsFor = D.path; try { gprefs = JSON.parse(store('gantt:' + D.path)) || {}; } catch (e) { gprefs = {}; } }
  return gprefs;
}
function setGpref(patch) { Object.assign(gpref(), patch); store('gantt:' + D.path, JSON.stringify(gprefs)); }
const allCols = () => [...Object.keys(COLUMNS).filter(k => k !== 'name'), ...(D?.fields || []).map(f => 'x:' + f.name)];
const colName = k => COLUMNS[k] ? (COLUMNS[k].long || COLUMNS[k].label)() : k.slice(2);
const fieldOf = k => D.fields.find(f => 'x:' + f.name === k);
/** The columns after the name, in the order shown. */
function visibleCols() {
  const known = new Set(allCols()), own = gpref().cols;
  if (Array.isArray(own)) return own.filter(k => known.has(k));
  // Columns chosen before they were kept per project.
  try { const c = JSON.parse(store('cols') || 'null'); if (Array.isArray(c)) return c.filter(k => known.has(k)); } catch (e) {}
  let c = [...DEFAULT_COLS];
  if (D.tasks.some(t => t.cost > 0)) c.push('cost');
  if (D.tasks.some(t => t.slip)) c.push('slip');
  // Until columns are chosen, the chart keeps at least 45 % of the width: drop the least needed ones.
  for (const k of ['wbs', 'cost', 'pct', 'deps', 'slip', 'who', 'start', 'dur']) {
    if (NUM_W + colW('name') + c.reduce((a, x) => a + colW(x), 0) <= vw() * 0.55) break;
    c = c.filter(x => x !== k);
  }
  return c;
}
function setCols(list) { setGpref({ cols: list }); if (!list) { store('cols', 'null'); setGpref({ w: {}, split: null }); } }
/** Shows or hides a column; a new one goes next to its usual neighbours. */
function showCol(k, on) {
  const c = visibleCols().filter(x => x !== k), order = allCols();
  if (on) { const at = c.findIndex(x => order.indexOf(x) > order.indexOf(k)); c.splice(at < 0 ? c.length : at, 0, k); }
  setCols(c);
}
const NUM_W = 46, MIN_COL = 36;
const colW = k => gpref().w?.[k] || COLUMNS[k]?.w || (fieldOf(k)?.kind === 'flag' ? 60 : 100);
// On a phone the Gantt shows the names or the timeline, never both.
const ganttPane = () => !isPhone() ? 'both' : store('gpane') === 'chart' ? 'chart' : 'names';
/** [key, heading, width] of every column of the table, the row number and the name first. */
function colsDef() {
  if (isPhone()) return [['num', '#', 40], ['name', COLUMNS.name.label(), Math.max(120, vw() - 40 - 100 - 60)], ['finish', COLUMNS.finish.label(), 100], ['pct', COLUMNS.pct.label(), 60]];
  return [['num', '#', NUM_W], ...['name', ...visibleCols()].map(k => [k, COLUMNS[k] ? COLUMNS[k].label() : k.slice(2), colW(k)])];
}
/** Width of the table's side. The splitter sets it; by default the chart keeps 45 % or more. */
function tableW(gw = colsDef().reduce((a, c) => a + c[2], 0)) {
  if (isPhone()) return ganttPane() === 'chart' ? 0 : vw();
  const room = vw() - inspW(), own = gpref().split;
  return Math.round(own ? Math.max(NUM_W + 80, Math.min(own, room - 160)) : Math.min(gw, Math.max(NUM_W + colW('name'), room * 0.55)));
}

/* ---------- row height ---------- */
let BAR_Y = 6, MID = 15; // where bars start in a row, and their middle
function setDensity() {
  RH = isPhone() ? 44 : store('density') === 'compact' ? 26 : 32;
  BAR_Y = Math.round((RH - 18) / 2) - 1; MID = BAR_Y + 9;
}

/* ---------- which rows to show ---------- */
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function matchesSearch(t) {
  if (!search) return true;
  const q = norm(search).trim();
  if (/^#?\d+$/.test(q)) return String(t.id) === q.replace('#', '');
  return [t.name, t.note, t.wbs, ...t.who.map(a => a.name)].some(x => norm(x).includes(q));
}
function matchesFilter(t) {
  const now = nowRel();
  if (filter.startsWith('person:')) return t.who.some(a => a.name === filter.slice(7));
  switch (filter) {
    case 'critical': return t.crit;
    case 'late': return t.late;
    case 'behind': return behindOf(t, now);
    case 'notstarted': return !t.summary && !t.started;
    case 'inprogress': return !t.summary && t.started && !t.done;
    case 'done': return t.done;
    case 'milestones': return !t.summary && t.edur === 0;
    case 'summaries': return t.summary;
    case 'unassigned': return !t.summary && t.edur > 0 && !t.who.length;
    case 'inactive': return t.inactive;
    default: return true;
  }
}
/* Sorting by a header is kept as "+start" or "-start" next to the ready-made orders of the Sort menu. */
const colSort = () => /^[+-]/.test(sortBy) ? { k: sortBy.slice(1), dir: sortBy[0] === '-' ? -1 : 1 } : null;
function sortVal(k, t) {
  const base = t.baselines.find(b => b.n === cmpN());
  switch (k) {
    case 'name': return t.name;
    case 'wbs': return t.wbs;
    case 'dur': return t.edur;
    case 'work': return t.workT;
    case 'start': return t.es;
    case 'finish': return t.ef;
    case 'deps': return t.deps[0]?.id;
    case 'who': return whoStr(t);
    case 'constraint': return t.constraint ? consLabel(t.constraint) : '';
    case 'type': return typeLabel(t);
    case 'bstart': return base?.s;
    case 'bfinish': return base?.f;
    case 'slip': return slipOf(t);
    case 'cpi': return t.acv > 0 ? t.ev / t.acv : null;
    case 'astart': return t.as;
    case 'afinish': return t.af;
  }
  if (!k.startsWith('x:')) return t[k];
  const v = t.x[k.slice(2)]; return fieldOf(k)?.kind === 'number' && v ? +v.replace(',', '.') : v;
}
const isFlat = () => sortBy !== 'file' || groupBy !== 'none';
function rowsModel() {
  const ts = D.tasks, n = ts.length, par = parentsOf(ts), rows = [];
  const filtering = filter !== 'all' || !!search;
  const match = ts.map(t => matchesFilter(t) && matchesSearch(t));
  if (!isFlat()) {
    const keep = new Array(n).fill(!filtering);
    if (filtering) ts.forEach((t, i) => { if (match[i]) { keep[i] = true; for (let p = par[i]; p >= 0; p = par[p]) keep[p] = true; } });
    const hidden = [];
    ts.forEach((t, i) => { const p = par[i]; hidden[i] = p >= 0 && (hidden[p] || (!search && collapsed.has(ts[p].id))); });
    ts.forEach((t, i) => { if (keep[i] && !hidden[i]) rows.push({ kind: 'task', i, dim: filtering && !match[i] }); });
    return rows;
  }
  let idx = ts.map((t, i) => i).filter(i => match[i] && (filter === 'summaries' || !ts[i].summary));
  const key = {
    start: i => ts[i].es, finish: i => ts[i].ef, dur: i => -ts[i].edur, slack: i => ts[i].slack, cost: i => -ts[i].cost, priority: i => -ts[i].priority,
  }[sortBy], col = colSort();
  if (col) {
    // From a column's header: that column up or down, empty cells last.
    const val = idx.map(i => sortVal(col.k, ts[i])), at = new Map(idx.map((i, n) => [i, val[n]])), none = v => v == null || v === '';
    idx.sort((a, b) => { const x = at.get(a), y = at.get(b); return none(x) || none(y) ? none(x) - none(y) || a - b : (typeof x === 'string' ? x.localeCompare(y, LANG, { numeric: true }) : x - y) * col.dir || a - b; });
  } else if (sortBy === 'name') idx.sort((a, b) => ts[a].name.localeCompare(ts[b].name, LANG));
  else if (key) idx.sort((a, b) => key(a) - key(b) || a - b);
  if (groupBy === 'none') return idx.map(i => ({ kind: 'task', i }));
  const groups = new Map();
  const put = (g, i) => { if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i); };
  for (const i of idx) {
    const t = ts[i];
    if (groupBy === 'person') { if (t.who.length) t.who.forEach(a => put(a.name, i)); else put(T('Unassigned'), i); }
    else if (groupBy === 'phase') { let a = i; while (par[a] >= 0) a = par[a]; put(a === i ? T('(no phase)') : ts[a].name, i); }
    else if (groupBy === 'status') put(t.done ? T('Completed') : t.started ? T('In progress') : t.late ? T('Past deadline') : T('Not started'), i);
    else if (groupBy === 'critical') put(t.crit ? T('Critical') : T('Not critical'), i);
    else if (groupBy.startsWith('x:')) put(t.x[groupBy.slice(2)] || T('(empty)'), i);
  }
  for (const [g, list] of groups) { rows.push({ kind: 'group', label: g, count: list.length, list }); list.forEach(i => rows.push({ kind: 'task', i })); }
  return rows;
}

/* ---------- the view ---------- */
let G = null; // what the current drawing is made of
function buildGantt(rec) {
  setDensity();
  const cols = colsDef(), gw = cols.reduce((a, c) => a + c[2], 0), tw = tableW(gw), days = spanDays(tw), rows = rowsModel();
  const rowOf = new Map(), keyRow = new Map(), byId = new Map(D.tasks.map(t => [t.id, t])), seen = new Map(), links = [];
  rows.forEach((r, k) => {
    // A task can show up twice when grouped by person: the key tells its rows apart.
    if (r.kind === 'task') { const id = D.tasks[r.i].id, n = (seen.get(id) || 0) + 1; seen.set(id, n); r.key = n > 1 ? `${id}_${n}` : String(id); if (n === 1) rowOf.set(id, k); } else r.key = 'g:' + r.label;
    keyRow.set(r.key, k);
  });
  for (const t of D.tasks) {
    const rb = rowOf.get(t.id); if (rb == null) continue;
    for (const d of t.deps) { const ra = rowOf.get(d.id); if (ra != null) links.push({ a: d.id, b: t.id, d, ra, rb, crit: byId.get(d.id).crit && t.crit }); }
  }
  G = { cols, gw, tw, days, W: (days + PAD) * dw, H: (rows.length + 1) * RH, rows, rowOf, keyRow, byId, links, flat: isFlat(), total: D.tasks.filter(t => !t.summary).length, rec: rec || new Map(), win: null, twin: null, geo: [], paint: colorMap(), pane: ganttPane(), labels: barLabels(), named: store('barlab') != null, cmp: cmpOn(), lrec: rec && G?.lrec || new Map() };
  G.inside = G.labels.includes('name') && !G.cmp && document.documentElement.dataset.style !== 'classic';
}
// What can't be patched: another pane, language or empty state means drawing the frame again.
const ganttShape = () => [ganttPane(), LANG, isPhone(), !D.tasks.length, D.path].join('|');
const gtClass = () => `gt ${G.flat ? 'flat' : ''} ${cmpOn() ? 'tracking' : ''} ${RH < 32 ? 'compact' : ''} ${colorBy() !== 'none' ? 'colored' : ''} ${G.gw > G.tw + 1 ? 'tscroll' : ''}`;
const viewClass = () => `view pane-${ganttPane()} ${focusCrit ? 'dim' : ''}`;
function gtVars(el) {
  const s = el.style; s.setProperty('--tw', G.tw + 'px'); s.setProperty('--gw', G.gw + 'px'); s.setProperty('--cols', G.cols.map(c => c[2] + 'px').join(' ')); s.setProperty('--rh', RH + 'px'); s.setProperty('--bar-y', BAR_Y + 'px');
}
function gantt() {
  buildGantt();
  return `<div class="${viewClass()}" data-v="gantt" data-shape="${esc(ganttShape())}"><div class="${gtClass()}" style="--tw:${G.tw}px;--rh:${RH}px">
    <div class="corner"><div class="cols" id="ghead" role="row"></div></div>
    <div class="thead" id="thead" style="width:${G.W}px"></div>
    <div class="gridl" id="gridl" style="min-height:${G.H}px"><div class="rows" id="rows" role="treegrid" tabindex="0" aria-multiselectable="true" aria-owns="ghead" aria-label="${esc(T('Tasks of {0}', D.name))}"></div></div>
    <div class="tbody" id="tbody"><div id="back"></div>
      <svg class="links" id="links"><defs>
        <marker id="ar" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0.5 L8,4 L0,7.5z" fill="var(--link)"/></marker>
        <marker id="arc" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0.5 L8,4 L0,7.5z" fill="var(--crit)"/></marker>
        <marker id="aron" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0.5 L8,4 L0,7.5z" fill="var(--acc)"/></marker>
      </defs><g id="lnks"></g><path id="pline" class="pline"/></svg>
      <div id="bars"></div><div id="over"></div>
    </div></div></div>
    <div class="tsb" id="tsb" aria-hidden="true"><div></div></div>
    <div class="split" id="split" role="separator" tabindex="0" aria-orientation="vertical" aria-controls="gridl" aria-label="${T('Width of the table')}" data-hint="${T('Drag to change the width. Double-click to fit the table.')}"></div>
    <div class="legend" id="legend" hidden></div>${welcomeHtml()}`;
}
function welcomeHtml() {
  if (D.tasks.length) return '';
  const card = (act, icon, title, sub) => `<button data-act="${act}">${ic(icon)}<span><b>${title}</b><small>${sub}</small></span></button>`;
  return `<div class="welcome"><h3>${T('Start planning “{0}”', esc(D.name))}</h3>
    <p>${T('Type the tasks, how long each one takes and which goes before which. rplan calculates the dates from <b>{0}</b> on.', niceY(0))}</p>
    <button class="btn primary" data-act="add">${ic('plus')}${T('Add the first task')}</button>
    <div class="ways">${card('paste-rows', 'copy', T('Paste from Excel'), T('Names, durations and dates, one task per row'))}
      ${typeof startTemplate === 'function' ? card('start-template', 'board', T('Use a template'), T('A plan with tasks and links to adapt')) : ''}
      ${card('import', 'import', T('Import a file'), T('From ProjectLibre or MS Project'))}
      ${card('sample', 'gantt', T('See an example'), T('A complete plan to try rplan with'))}</div>
    <div class="also"><button class="linkish" data-act="open">${T('Open a project')}</button><button class="linkish" data-act="calendar">${T('Set working hours')}</button></div></div>`;
}
/** Redraws without starting over. False when the frame itself has to change. */
function updateGantt(v) {
  if (v.dataset.shape !== ganttShape()) return false;
  buildGantt(G?.rec);
  v.className = viewClass();
  frameGantt();
  return true;
}
function frameGantt() {
  const v = $('#main .view'), gt = $('.gt', v);
  gt.className = gtClass(); gtVars(gt);
  $('#main').style.setProperty('--tw', G.tw + 'px'); $('#main').style.setProperty('--sb', v.offsetHeight - v.clientHeight + 'px');
  $('#thead').style.width = $('#tbody').style.width = G.W + 'px';
  $('#rows').style.height = G.H + 'px'; $('#gridl').style.minHeight = $('#tbody').style.minHeight = G.H + 'px';
  $('#links').setAttribute('width', G.W); $('#links').setAttribute('height', G.H);
  $('#rows').setAttribute('aria-rowcount', G.rows.length + 2); $('#rows').setAttribute('aria-colcount', G.cols.length);
  paintHead();
  $('#tsb').hidden = G.gw <= G.tw + 1 || isPhone(); $('#tsb').firstElementChild.style.width = G.gw + 'px';
  const sp = $('#split'); sp.hidden = isPhone();
  sp.setAttribute('aria-valuemin', 0); sp.setAttribute('aria-valuemax', 100); sp.setAttribute('aria-valuenow', Math.round(G.tw / Math.max(1, vw() - inspW()) * 100));
  paintLegend(); paintWindow(true);
}
function mountGantt(v, kept) {
  if (!kept) {
    frameGantt();
    let raf = 0;
    v.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paintWindow(); }); }, { passive: true });
    gridMounted(v); timelineMounted(v);
  }
}
/** Draws the Gantt again after a change that only concerns it (zoom, columns, splitter…). */
function redrawGantt() {
  const v = $('#main .view'); if (view !== 'gantt' || !v || !v.dataset.shape) return render();
  if (!updateGantt(v)) return render();
  freshTools();
}
/** The toolbar follows the selection and the scale without drawing the rest of the shell. */
let toolsHtml = '';
function freshTools() { if (view === 'gantt' && ganttToolbar() !== toolsHtml) renderShell(viewDef()); }

/* ---------- painting ---------- */
const rowTpl = document.createElement('template');
function nodesOf(html) { rowTpl.innerHTML = html; return [...rowTpl.content.children]; }
function rowParts(k) {
  const r = G.rows[k];
  if (!r) return { key: 'new', cls: 'row cols add', html: '', bcls: 'brow add', bhtml: `<span class="drawhint">${ic('plus')}${T('Drag here to add a task')}</span>` };
  if (r.kind === 'group') return { key: r.key, cls: 'row grp', html: groupHtml(r), bcls: 'brow grp', bhtml: groupBar(r) };
  const t = D.tasks[r.i], on = sel.has(t.id) ? 'sel' : '';
  return { key: r.key, t, cls: `row cols ${on} ${t.crit ? 'crit' : ''} ${t.summary ? 'sum' : ''} ${r.dim ? 'dimmed' : ''} ${t.inactive ? 'off' : ''} ${isCut(t.id) ? 'cut' : ''}`, html: G.cols.map((c, n) => cell(c[0], t, r.key, n)).join(''), bcls: `brow ${on} ${r.dim ? 'dimmed' : ''}`, bhtml: barHtml(t) };
}
function paintWindow(force) {
  const v = $('#main .view'); if (!v || !G || v.dataset.v !== 'gantt') return;
  // Where it is scrolled to is read once, before anything is written: asking later would lay out the page twice.
  const at = { l: v.scrollLeft, w: v.clientWidth - G.tw }, y = v.scrollTop, a = Math.floor(y / RH), b = Math.ceil((y + v.clientHeight - HDR) / RH), n = G.rows.length + 1;
  if (force || !G.win || (a - 2 < G.win[0] && G.win[0] > 0) || (b + 2 > G.win[1] && G.win[1] < n)) {
    G.win = [Math.max(0, a - 8), Math.min(n, b + 8)];
    paintRows(force);
    const segs = paintLinks();
    dodgeLabels(segs);
    paintCursor();
  }
  paintTime(force, at);
  paintEdges(v, at);
  if (chainFor == null) chainSet = litNow();
  if (chainSet || v.classList.contains('chain')) markChain();
}
function paintRows(force) {
  const box = $('#rows'), bars = $('#bars'), [from, to] = G.win, rec = G.rec, used = new Set(), fresh = [];
  const focus = document.activeElement;
  for (let k = from; k < to; k++) {
    const key = G.rows[k] ? G.rows[k].key : 'new', old = rec.get(key);
    used.add(key);
    if (old && !force) continue;
    const p = rowParts(k);
    if (!old) { fresh.push([k, p]); continue; }
    if (old.cls !== p.cls) { old.el.className = p.cls + (old.hov ? ' hov' : ''); old.cls = p.cls; }
    if (old.html !== p.html) { old.el.innerHTML = p.html; old.html = p.html; keepEditor(key, old.el); }
    if (old.bcls !== p.bcls) { old.bar.className = p.bcls + (old.hov ? ' hov' : ''); old.bcls = p.bcls; }
    if (old.bhtml !== p.bhtml) { old.bar.innerHTML = p.bhtml; old.bhtml = p.bhtml; old.shift = 0; }
    place(old, k, p.t);
  }
  for (const [key, r] of rec) if (!used.has(key) && !holdsEditor(key)) { r.el.remove(); r.bar.remove(); rec.delete(key); }
  if (fresh.length) {
    const els = nodesOf(fresh.map(([, p]) => `<div class="${p.cls}" role="row" data-rk="${esc(p.key)}"${p.t ? ` data-row="${p.t.id}"` : ''}>${p.key === 'new' ? addRowHtml() : p.html}</div>`).join(''));
    const bs = nodesOf(fresh.map(([, p]) => `<div class="${p.bcls}" data-rk="${esc(p.key)}">${p.bhtml}</div>`).join(''));
    fresh.forEach(([k, p], i) => { const r = { el: els[i], bar: bs[i], cls: p.cls, html: p.html, bcls: p.bcls, bhtml: p.bhtml, shift: 0 }; rec.set(p.key, r); place(r, k, p.t); });
    bars.append(...bs);
  }
  // In the page the rows follow the order on screen, for screen readers.
  let at = box.firstChild;
  for (let k = from; k < to; k++) {
    const el = rec.get(G.rows[k] ? G.rows[k].key : 'new').el;
    if (el === at) at = at.nextSibling; else box.insertBefore(el, at);
  }
  if (focus && focus !== document.activeElement && focus.isConnected && box.contains(focus)) focus.focus({ preventScroll: true });
  paintAddRow();
}
function place(r, k, t) {
  if (r.k !== k || r.rh !== RH) { r.k = k; r.rh = RH; r.el.style.top = r.bar.style.top = k * RH + 'px'; r.el.setAttribute('aria-rowindex', k + 2); }
  if (!t) return;
  const aria = `${t.level + 1}|${t.summary ? !collapsed.has(t.id) : ''}|${sel.has(t.id)}`;
  if (r.aria === aria) return;
  r.aria = aria; r.el.setAttribute('aria-level', t.level + 1); r.el.setAttribute('aria-selected', sel.has(t.id));
  if (t.summary && !G.flat) r.el.setAttribute('aria-expanded', !collapsed.has(t.id)); else r.el.removeAttribute('aria-expanded');
}
/** Shows a changed selection: only the rows' looks, the toolbar and the details panel. */
function showSelection() {
  if (view !== 'gantt' || !$('#rows')) return render();
  // Opening or closing the details panel changes the width of everything.
  if ($('#insp').hidden === inspShown()) return render();
  if (G.win) { paintRows(true); paintCursor(); }
  freshTools();
  if (inspShown()) inspector();
}
function scrollToTask(id) {
  const v = $('#main .view'); if (!v || !G || !v.dataset.shape) return;
  const r = G.rowOf.get(id); if (r == null) return;
  const y = r * RH;
  if (y < v.scrollTop || y > v.scrollTop + v.clientHeight - HDR - RH) v.scrollTop = Math.max(0, y - v.clientHeight / 2);
  const t = G.byId.get(id), room = v.clientWidth - G.tw; if (t && (X(t.es) < v.scrollLeft || X(t.es) > v.scrollLeft + room - 60)) v.scrollLeft = Math.max(0, X(t.es) - Math.min(160, room / 4));
  paintWindow();
}

/* ---------- group rows: how much, how long, from when to when ---------- */
function groupTotals(r) {
  const ts = r.list.map(i => D.tasks[i]);
  return { work: ts.reduce((a, t) => a + t.workT, 0), cost: ts.reduce((a, t) => a + t.cost, 0), s: Math.min(...ts.map(t => t.es)), f: Math.max(...ts.map(t => t.ef)), crit: ts.some(t => t.crit) };
}
function groupHtml(r) {
  const g = r.tot ||= groupTotals(r), s = Math.floor(g.s / 1440), f = Math.floor((g.f - 1) / 1440);
  return `<div class="gl" role="gridcell"><b>${esc(r.label)}</b><small>${[plural(r.count, '1 task', '{0} tasks'), g.work ? fmtHours(g.work) : '', g.cost ? money(g.cost) : '', isPhone() ? '' : f > s ? `${nice(s)} – ${nice(f)}` : nice(s)].filter(Boolean).map(esc).join(' · ')}</small></div>`;
}
const groupBar = r => { const g = r.tot ||= groupTotals(r); return `<div class="gbar" style="left:${X(g.s)}px;width:${Math.max(4, X(g.f) - X(g.s))}px"></div>`; };

/* ---------- comparing with a baseline ---------- */
const cmpOn = () => store('tracking') === '1';
const cmpN = () => cmpOn() ? +(store('cmpbase') || 0) : 0;
const baseOf = (t, n = cmpN()) => t.baselines.find(b => b.n === n);
/** Working minutes the finish moved from the compared baseline (+ later), or null without one. */
function slipOf(t) { if (cmpN() === 0) return t.slip; const b = baseOf(t); return b ? workBetween(b.f, t.ef) : null; }
function slipWords(t) {
  const m = slipOf(t); if (m == null) return '';
  const n = Math.round(Math.abs(m) / dmin() * 10) / 10; if (n < 0.1) return T('on the baseline');
  return m > 0 ? n === 1 ? T('1 day late') : T('{0} days late', FMT.num.format(n)) : n === 1 ? T('1 day early') : T('{0} days early', FMT.num.format(n));
}

/* ---------- colour by… ---------- */
const colorBy = () => { const c = store('colorby') || 'none'; return c.startsWith('x:') && !fieldOf(c) ? 'none' : c; };
const COLOR_BY = () => [['none', T('On the critical path')], ['phase', T('Phase (top summary)')], ['person', T('Person')], ['status', T('Status')], ...D.fields.map(f => ['x:' + f.name, f.name])];
function colorMap() {
  const by = colorBy(); if (by === 'none') return null;
  const cat = new Map(), n = new Map(), par = by === 'phase' ? parentsOf(D.tasks) : null;
  D.tasks.forEach((t, i) => {
    if (t.summary) return;
    let c;
    if (by === 'phase') { let a = i; while (par[a] >= 0) a = par[a]; c = a === i ? T('(no phase)') : D.tasks[a].name; }
    else if (by === 'person') c = t.who.find(a => (resOf(a.name)?.kind || 'work') === 'work')?.name || T('Unassigned');
    else if (by === 'status') c = t.done ? T('Completed') : t.late ? T('Past deadline') : t.started ? T('In progress') : T('Not started');
    else c = t.x[by.slice(2)] === 'yes' ? T('Yes') : t.x[by.slice(2)] || T('(empty)');
    cat.set(t.id, c); n.set(c, (n.get(c) || 0) + 1);
  });
  // Phases keep their order in the plan; the rest go by how often they appear. Eleven colours, then grey.
  const names = [...n.keys()]; if (by !== 'phase') names.sort((a, b) => n.get(b) - n.get(a) || a.localeCompare(b, LANG));
  const none = new Set([T('Unassigned'), T('(empty)'), T('(no phase)')]);
  let k = 0; const color = new Map(names.map(c => [c, none.has(c) || k > 10 ? 'var(--ctl)' : k < 6 ? `var(--lv${k++})` : `color-mix(in srgb,var(--lv${k++ - 6}) 62%,var(--fg))`]));
  return { cat, color, of: t => color.get(cat.get(t.id)) };
}
function paintLegend() {
  const el = $('#legend'), p = G.paint; el.hidden = !p || ganttPane() === 'names'; if (el.hidden) return;
  const all = [...p.color], show = all.slice(0, 11);
  setHtml(el, `<b>${esc(COLOR_BY().find(c => c[0] === colorBy())?.[1] || '')}</b>${show.map(([c, v]) => `<span><i style="background:${v}"></i>${esc(c)}</span>`).join('')}${all.length > show.length ? `<span>${T('and {0} more', all.length - show.length)}</span>` : ''}<span><i class="k"></i>${T('Critical')}</span><button class="x" data-act="color:none" aria-label="${T('Remove the colors')}">${ic('close')}</button>`);
}

/* ---------- toolbar: most used first. What doesn't fit goes into its More menu ---------- */
const SCALES = () => [['30', T('D'), T('Days')], ['10', T('W'), T('Weeks')], ['3', T('M'), T('Months')], ['1', T('Q'), T('Quarters')], ['0.35', T('Y'), T('Years')]];
function ganttToolbar() {
  const n = sel.size, scales = SCALES(), cur = scales.reduce((b, s) => Math.abs(Math.log(s[0] / dw)) < Math.abs(Math.log(b[0] / dw)) ? s : b)[0];
  const leveled = D.tasks.some(t => t.delay > 0), arranged = filter !== 'all' || search || isFlat(), phone = isPhone(), names = ganttPane() === 'names';
  return [
    tbBtn({ act: 'add', icon: 'plus', label: T('New task'), text: T('Task'), keys: 'N', primary: true, p: 0 }),
    phone ? tbSeg('gpane', [['names', T('Names')], ['chart', T('Bars')]], ganttPane(), T('Show'), 0) : '',
    tbBtn({ act: 'outdent', icon: 'outdent', label: T('Outdent'), keys: 'Alt+Shift+ArrowLeft', disabled: !n, p: 4 }), tbBtn({ act: 'indent', icon: 'indent', label: T('Indent — make a subtask'), keys: 'Alt+Shift+ArrowRight', disabled: !n, p: 4 }),
    tbSep(), tbUndo(1), tbSep(),
    finding || search ? `<label class="search" data-p="0">${ic('search')}<input id="q" value="${esc(search)}" placeholder="${T('Find in the list')}" aria-label="${T('Find in the list')}" autocomplete="off"></label>` : '',
    tbBtn({ menu: 'filter', icon: 'filter', label: T('Filter'), text: filterName(), on: filter !== 'all', p: 3 }),
    tbBtn({ menu: 'sort', icon: 'sort', label: T('Sort'), on: sortBy !== 'file', p: 7 }), tbBtn({ menu: 'group', icon: 'group', label: T('Group'), on: groupBy !== 'none', p: 7 }),
    tbBtn({ menu: 'gview', icon: 'columns', label: T('Rows, bars and columns'), text: T('Show'), on: colorBy() !== 'none', p: 5 }),
    arranged ? tbBtn({ act: 'clear-filters', icon: 'close', label: T('Clear filter, sort and group'), text: T('Clear'), p: 2 }) : '',
    tbSep(),
    tbBtn({ act: 'crit', icon: 'critical', label: T('Focus the critical path'), text: T('Critical path'), keys: 'C', on: focusCrit, p: 5 }),
    tbBtn({ menu: 'baseline', icon: 'baseline', label: T('Baselines'), text: cmpOn() ? T('vs {0}', baseName(cmpN())) : T('Baseline'), on: cmpOn(), p: 6 }), tbBtn({ menu: 'level', icon: 'level', label: T('Resource leveling'), text: T('Level'), on: leveled, p: 6 }),
    tbGrow(),
    tbBtn({ act: 'today', icon: 'today', label: T('Go to today'), text: T('Today'), keys: 'T', p: names ? 9 : 4 }),
    tbSeg('scale', scales, cur, T('Time scale'), 5),
    tbBtn({ act: 'zout', icon: 'zoom-out', label: T('Zoom out'), keys: '-', p: 6 }), tbBtn({ act: 'zin', icon: 'zoom-in', label: T('Zoom in'), keys: '+', p: 6 }), tbBtn({ act: 'fit', icon: 'fit', label: T('Fit to window'), keys: 'F', p: 4 }),
    tbSep(), tbBtn({ act: 'details', icon: 'sidebar', label: T('Details panel'), keys: 'Alt+Enter', on: inspOpen, p: 2 }),
  ].join('');
}
const baseName = n => n ? T('baseline {0}', n) : T('baseline');
const filterName = () => filter.startsWith('person:') ? filter.slice(7) : FILTER_NAMES()[filter] || T('Filter');
const FILTER_NAMES = () => ({ critical: T('Critical'), late: T('Past deadline'), behind: T('Behind schedule'), notstarted: T('Not started'), inprogress: T('In progress'), done: T('Completed'), milestones: T('Milestones'), summaries: T('Summary tasks'), unassigned: T('Unassigned'), inactive: T('Inactive') });
registerView({ id: 'gantt', tasks: true, label: () => T('Gantt'), icon: 'gantt', order: 20, keys: '1', group: 'main', render: gantt, update: updateGantt, mounted: mountGantt, toolbar: () => toolsHtml = ganttToolbar(), side: () => isPhone() ? 0 : tableW(), zoomTo: (to, x) => zoomGantt(to, x) });

/* ---------- menus ---------- */
const BAR_LABELS = () => [['name', T('Task name')], ['who', T('People')], ['pct', T('Progress')], ['dates', T('Dates')]];
const barLabels = () => { const s = store('barlab'); return s == null ? ['name', 'who', 'pct'] : s.split(',').filter(Boolean); };
const lvlMax = () => D.tasks.reduce((a, t) => t.summary ? Math.max(a, t.level) : a, -1);
registerMenu('gview', () => {
  const lab = barLabels(), dens = store('density') === 'compact', deep = lvlMax(), by = colorBy();
  return [
    ...(isPhone() ? [] : [['seg', T('Rows'), [['density:comfortable', T('Comfortable'), !dens], ['density:compact', T('Compact'), dens]]]]),
    ...(deep >= 0 && !isFlat() ? [['seg', T('Expand'), [['expand:0', T('None'), false, T('Collapse all')], ...Array.from({ length: Math.min(3, deep) }, (_, k) => [`expand:${k + 1}`, String(k + 1), false, T('Expand to level {0}', k + 1)]), ['expand:all', T('All'), false, T('Expand all')]]]] : []),
    ['-'], ['h', T('On the bars')], ...BAR_LABELS().map(([k, l]) => [`barlab:${k}`, l, '', lab.includes(k) ? 'on' : '', { stay: true }]),
    ['h', T('Color of the bars')], ...COLOR_BY().map(([k, l]) => [`color:${k}`, l, '', by === k ? 'on' : '', { stay: true }]),
    ['-'], ['progline', T('Progress line'), T('shows what is ahead or behind'), store('progline') === '1' ? 'on' : '', { stay: true }],
    ['columns-menu', T('Columns…'), '', '', { icon: 'columns' }],
  ];
});
registerMenu('baseline', () => {
  const have = [...Array(11).keys()].filter(n => D.tasks.some(t => t.baselines.some(b => b.n === n)));
  return [['h', T('Compare with')], ...(have.length ? have.map(n => [`cmp:${n}`, n ? T('Baseline {0}', n) : T('Baseline'), '', cmpOn() && cmpN() === n ? 'on' : '']) : [['cmp:0', T('Baseline'), T('save one first'), '', { disabled: true }]]), ['cmp:off', T('Nothing'), '', cmpOn() ? '' : 'on']];
});
registerMenu('gantt-more', () => {
  const how = store('linkmove') || 'ask';
  return [['h', T('Moving a task that waits for others')], ...[['ask', T('Ask each time')], ['lag', T('Keep the link, add lag')], ['pin', T('Pin the date')]].map(([v, l]) => [`linkmove:${v}`, l, '', how === v ? 'on' : ''])];
});
registerAction('density', (el, v) => { store('density', v); redrawGantt(); refreshMenu(); });
registerAction('barlab', (el, k) => { const l = barLabels(); store('barlab', BAR_LABELS().map(x => x[0]).filter(x => l.includes(x) !== (x === k)).join(',')); redrawGantt(); refreshMenu(); });
registerAction('color', (el, k) => { store('colorby', k); redrawGantt(); refreshMenu(); });
registerAction('progline', () => { store('progline', store('progline') === '1' ? '0' : '1'); redrawGantt(); refreshMenu(); });
registerAction('linkmove', (el, v) => { store('linkmove', v); toast({ ask: T('rplan will ask when you move a task that waits for others'), lag: T('Moving a linked task will add lag'), pin: T('Moving a linked task will pin its date') }[v]); });
registerAction('cmp', (el, n) => { store('tracking', n === 'off' ? '0' : '1'); if (n !== 'off') store('cmpbase', n); if (view !== 'gantt') setView('gantt'); else redrawGantt(); });
registerAction('expand', (el, n) => {
  collapsed = new Set(n === 'all' ? [] : D.tasks.filter(t => t.summary && t.level >= +n).map(t => t.id));
  store('collapsed:' + D.path, JSON.stringify([...collapsed])); redrawGantt();
});
registerAction('start-template', () => startTemplate());
registerAction('paste-rows', async () => {
  let text = ''; try { text = await navigator.clipboard.readText(); } catch (e) {}
  if (text.trim()) pasteRows(text); else toast(T('Copy the rows in your spreadsheet, come back here and press {0}', keyLabel('Ctrl+V')));
});

addStrings('es', {
  'Dur': 'Dur.', 'Duration': 'Duración', 'After (predecessors)': 'Después de (predecesoras)', 'Variance from the baseline': 'Desviación de la línea base', 'Tasks of {0}': 'Tareas de {0}',
  'Width of the table': 'Ancho de la tabla', 'Drag to change the width. Double-click to fit the table.': 'Arrastra para cambiar el ancho. Doble clic para ajustarlo a la tabla.',
  'Type the tasks, how long each one takes and which goes before which. rplan calculates the dates from <b>{0}</b> on.': 'Escribe las tareas, cuánto dura cada una y cuál va antes de cuál. rplan calcula las fechas a partir del <b>{0}</b>.',
  'Paste from Excel': 'Pegar desde Excel', 'Names, durations and dates, one task per row': 'Nombres, duraciones y fechas, una tarea por fila', 'Use a template': 'Usar una plantilla', 'A plan with tasks and links to adapt': 'Un plan con tareas y vínculos para adaptar',
  'Import a file': 'Importar un archivo', 'From ProjectLibre or MS Project': 'De ProjectLibre o MS Project', 'See an example': 'Ver un ejemplo', 'A complete plan to try rplan with': 'Un plan completo para probar rplan',
  'Drag here to add a task': 'Arrastra aquí para agregar una tarea', 'on the baseline': 'según la línea base', '1 day late': '1 día de atraso', '{0} days late': '{0} días de atraso', '1 day early': '1 día antes', '{0} days early': '{0} días antes',
  'On the critical path': 'Ruta crítica', 'Yes': 'Sí', 'and {0} more': 'y {0} más', 'Remove the colors': 'Quitar los colores', 'Rows, bars and columns': 'Filas, barras y columnas', 'Show': 'Mostrar',
  'vs {0}': 'vs. {0}', 'baseline': 'línea base', 'baseline {0}': 'línea base {0}', 'Go to today': 'Ir a hoy', 'Today': 'Hoy', 'Task name': 'Nombre de la tarea', 'Dates': 'Fechas', 'Rows': 'Filas', 'Comfortable': 'Cómodas', 'Compact': 'Compactas',
  'Expand': 'Desplegar', 'None': 'Nada', 'All': 'Todo', 'Collapse all': 'Contraer todo', 'Expand all': 'Desplegar todo', 'Expand to level {0}': 'Desplegar hasta el nivel {0}', 'On the bars': 'En las barras', 'Color of the bars': 'Color de las barras',
  'Progress line': 'Línea de avance', 'shows what is ahead or behind': 'muestra adelantos y atrasos', 'Columns…': 'Columnas…', 'Compare with': 'Comparar con', 'Baseline {0}': 'Línea base {0}', 'save one first': 'primero guarda una', 'Nothing': 'Nada',
  'Moving a task that waits for others': 'Al mover una tarea que espera a otras', 'Ask each time': 'Preguntar cada vez', 'Keep the link, add lag': 'Conservar el vínculo y agregar retraso', 'Pin the date': 'Fijar la fecha',
  'rplan will ask when you move a task that waits for others': 'rplan preguntará cuando muevas una tarea que espera a otras', 'Moving a linked task will add lag': 'Al mover una tarea vinculada se agregará retraso', 'Moving a linked task will pin its date': 'Al mover una tarea vinculada se fijará su fecha',
  'Copy the rows in your spreadsheet, come back here and press {0}': 'Copia las filas en tu hoja de cálculo, regresa aquí y presiona {0}',
});
