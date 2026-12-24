"use strict";
/* rplan — People: who does what, who has too much and who is free. One view with three ways of looking (planner,
   workload, list), the usage tables, a person's page and the people of a task. */

registerView({ id: 'resources', label: () => T('People'), icon: 'people', order: 50, keys: '5', group: 'main', tasks: true, words: 'resources team planner workload recursos equipo carga', render: () => peopleHtml(false), mounted: v => peopleMounted(v), toolbar: () => peopleToolbar(), side: () => pplMode() === 'planner' ? plSide() : 0 });
registerView({ id: 'usage', label: () => T('Usage'), icon: 'usage', order: 80, keys: '4', group: 'more', details: true, words: 'workload hours cost horas costo', render: () => usageHtml(false), mounted: v => tableMounted(v), toolbar: () => usageToolbar() });
/** Which way of looking: planner, load, list or tree (the breakdown by team). */
const pplMode = () => ({ load: 'load', list: 'list', table: 'list', rbs: 'tree', tree: 'tree' })[store('peopleMode')] || 'planner';
const pplPlanner = () => view === 'resources' && pplMode() === 'planner';
// The print studio needs everything on the page, not only what fits the screen.
const people = () => peopleHtml(true), usageView = () => usageHtml(true);

/* ---------- hours and capacity ---------- */
const offThat = (r, d) => r.off.some(([a, b]) => a <= d && d <= b);
/** The minutes a person can work on a day, with their capacity. */
function personMinutes(r, d) {
  if (offThat(r, d)) return 0;
  const h = EXC.has(d) ? EXC.get(d).hours : (r.week || D.week)[wdOf(d)];
  return hoursLen(h) * capOn(r, d) / 100;
}
function periods(unit, most = 400) {
  const lastDay = Math.ceil(D.finish / 1440) + 1, out = [];
  let d = unitStart(unit, 0);
  while (d <= lastDay && out.length < most) { const n = unitNext(unit, d); out.push([d, n]); d = n; }
  return out;
}
function bucket(days, ps) {
  const out = new Array(ps.length).fill(0);
  let k = 0;
  for (const [d, m] of days) { while (k < ps.length && d >= ps[k][1]) k++; if (k < ps.length && d >= ps[k][0]) out[k] += m; }
  return out;
}
function weekSummary(w) {
  if (!w) return T('Project hours');
  const days = ORDER.filter(i => w[i].length);
  return days.length ? `${days.map(wdName).join(' ')} · ${FMT.num.format(days.reduce((a, i) => a + hoursLen(w[i]), 0) / 60)}h/${T('wk')}` : T('Never');
}

/* What the views ask about people over and over, worked out once per version of the project. */
let PD = null;
function pdata() {
  if (PD?.of === D) return PD;
  const byName = l => new Map(l.map(x => [x.name, x])), tasks = new Map(), nobody = [];
  for (const t of D.tasks) {
    if (t.summary || t.inactive) continue;
    for (const a of t.who) { if (!tasks.has(a.name)) tasks.set(a.name, []); tasks.get(a.name).push({ t, a }); }
    if (!t.who.length && t.edur > 0 && !t.sub && !t.done) nobody.push({ t, a: null });
  }
  const last = Math.max(finishDay(), 0, ...D.otherLoads.map(o => o.days.at(-1)?.[0] || 0));
  return PD = { of: D, at: byName(D.resources), loads: byName(D.loads), others: byName(D.otherLoads), tasks, nobody, days: new Map(), caps: new Map(), stats: new Map(), lo: -7, hi: last + 60 };
}
const workers = () => D.resources.filter(r => r.kind === 'work');
const tasksOf = name => pdata().tasks.get(name) || [];
/** A person's days with work: day → { m: minutes here, u: percent here, ids, o and ou: the same in other projects, in: their names, over }. */
function pdays(name) {
  const P = pdata(); let out = P.days.get(name); if (out) return out;
  out = new Map(); const r = P.at.get(name);
  for (const [d, u, m, ids] of P.loads.get(name)?.days || []) out.set(d, { m, u, ids, o: 0, ou: 0, in: [] });
  for (const [d, u, m, from] of P.others.get(name)?.days || []) { const x = out.get(d) || { m: 0, u: 0, ids: [] }; out.set(d, { ...x, o: m, ou: u, in: from }); }
  if (r) for (const [d, x] of out) x.over = x.u + x.ou > capOn(r, d);
  P.days.set(name, out); return out;
}
/** personMinutes from a table: asking for a year of 200 people has to be quick. */
function capAt(r, d) {
  const P = pdata(); if (d < P.lo || d >= P.hi) return personMinutes(r, d);
  let a = P.caps.get(r.name);
  if (!a) {
    a = new Float64Array(P.hi - P.lo); const wk = (r.week || D.week).map(hoursLen), w0 = wdOf(P.lo), steps = r.caps || [];
    let c = r.capacity || 100, k = 0;
    for (let i = 0, day = P.lo; i < a.length; i++, day++) { while (k < steps.length && steps[k][0] <= day) c = steps[k++][1]; a[i] = (EXC.has(day) ? hoursLen(EXC.get(day).hours) : wk[(w0 + i) % 7]) * c / 100; }
    for (const [x, y] of r.off) for (let day = Math.max(x, P.lo); day <= y && day < P.hi; day++) a[day - P.lo] = 0;
    P.caps.set(r.name, a);
  }
  return a[d - P.lo];
}
const overMins = (r, d, x) => x?.over ? Math.max(0, x.m + x.o - capAt(r, d)) : 0;
/** A person in figures, over the length of the project. */
function pstat(name) {
  const P = pdata(); let s = P.stats.get(name); if (s) return s;
  const r = P.at.get(name), days = pdays(name), from = Math.max(0, Math.min(refDay(), P.hi - 40));
  s = { m: 0, o: 0, over: 0, overM: 0, cap: 0, free: null, firstOver: null };
  for (let d = 0; d <= finishDay(); d++) s.cap += capAt(r, d);
  for (const [d, x] of days) { s.m += x.m; s.o += x.o; if (x.over) { s.over++; s.overM += overMins(r, d, x); if (s.firstOver == null || d < s.firstOver) s.firstOver = d; } }
  for (let d = from; d < P.hi && s.free == null; d++) { const c = capAt(r, d), x = days.get(d); if (c > 0 && (!x || x.m + x.o < c / 2)) s.free = d; }
  P.stats.set(name, s); return s;
}
const hrs = m => FMT.num.format(m / 60) + 'h';
const overWords = m => m >= 15 ? T('{0} over', hrs(m)) : T('double-booked');
/** How someone is doing, in a few words. */
function pwords(name) {
  const s = pstat(name);
  if (s.over) return plural(s.over, 'over-booked on 1 day', 'over-booked on {0} days');
  if (!s.m && !s.o) return T('no work assigned');
  return [s.cap ? T('{0}% booked', Math.round((s.m + s.o) / s.cap * 100)) : '', s.free != null ? s.free <= Math.max(0, refDay()) ? T('available now') : T('available from {0}', nice(s.free)) : ''].filter(Boolean).join(' · ');
}

/* ---------- trying someone on a task ---------- */
/** The minutes per day a task would take from a person who starts on it at `start`, on their own calendar: [[day, minutes], …]. */
function placed(r, t, a, start = t.es) {
  const first = Math.floor(start / 1440), units = (a?.form === 'pct' ? a.units : defUnits(r, first)) / 100, out = [];
  let left = a?.work != null ? a.work / units : t.edur;
  for (let d = first, n = 0; left > 0 && n < 3000; d++, n++) {
    if (t.elapsed && a?.work == null) { const h = capAt(r, d) / capOn(r, d) * 100; left -= 1440; if (h) out.push([d, h * units]); continue; }
    if (offThat(r, d)) continue;
    let h = 0;
    for (const [x, y] of EXC.has(d) ? EXC.get(d).hours : (r.week || D.week)[wdOf(d)]) h += Math.max(0, y - (d === first ? Math.max(x, start - d * 1440) : x));
    if (!h) continue;
    h = Math.min(h, left); left -= h; out.push([d, h * units]);
  }
  return out;
}
// Someone who works half time takes a task half time.
const defUnits = (r, d) => Math.min(100, capOn(r, d));
/** What giving a task to someone does to them: { over, left (minutes), a, b (days), on (they already have it) }. */
function tryOn(r, t, a, start = t.es) {
  const add = placed(r, t, a, start), mine = tasksOf(r.name).find(x => x.t.id === t.id), was = new Map(mine ? placed(r, t, mine.a) : []), days = pdays(r.name);
  let over = 0, left = 0;
  for (const [d, m] of add) { const x = days.get(d), room = capAt(r, d) - (x ? x.m + x.o - Math.min(x.m, was.get(d) || 0) : 0); over += Math.max(0, m - Math.max(0, room)); left += Math.max(0, room); }
  return { r, over: over < 15 ? 0 : over, left, a: add[0]?.[0] ?? Math.floor(start / 1440), b: add.at(-1)?.[0] ?? Math.floor(start / 1440), on: !!mine };
}
/** Everyone who could do a task, the one with most room first; the same team wins a tie. */
function whoFree(t, a, start = t.es) {
  const team = a && resOf(a.name)?.group;
  return workers().filter(r => !t.who.some(x => x.name === r.name)).map(r => ({ ...tryOn(r, t, a, start), team: !!team && r.group === team }))
    .sort((x, y) => (x.over > 0) - (y.over > 0) || (x.over && y.over ? x.over - y.over : 0) || y.team - x.team || y.left - x.left);
}
const spanSay = (a, b) => unitStart('week', a) === unitStart('week', b) ? T('that week') : `${nice(a)} – ${nice(b)}`;
const trySay = x => x.over ? T('{0}: {1} over {2}', x.r.name, hrs(x.over), spanSay(x.a, x.b)) : T('{0} has time available {1}', x.r.name, spanSay(x.a, x.b));
const freeSay = (list, n = 3) => { const f = list.filter(x => !x.over); return f.length ? T('Available on those dates: {0}', f.slice(0, n).map(x => x.r.name).join(', ') + (f.length > n ? ' ' + T('and {0} more', f.length - n) : '')) : T('Nobody has enough hours available on those dates.'); };

/* ---------- giving tasks ---------- */
function giveIn(m, id, from, to) {
  const x = mt(m, id); if (!x) return false;
  const before = unitsSum(x), k = x.who.findIndex(a => a.name === from);
  if (to == null) { if (k < 0) return false; x.who.splice(k, 1); }
  else if (k >= 0) x.who[k].name = to; // units, hours and contour go along
  else { const u = defUnits(resOf(to), sDay(task(id))); x.who.push({ name: to, units: u, amount: u, form: 'pct' }); }
  keepDuration(x, before);
}
/** Gives a task to someone: `from` is who has it now (null: one more person), `to` null takes it from them. */
function giveTask(id, from, to) {
  const t = task(id); if (!t) return Promise.resolve(false);
  if (to != null && t.who.some(a => a.name === to)) { if (to !== from) toast(T('{0} already works on “{1}”', to, t.name), 1); return Promise.resolve(false); }
  return commit(m => giveIn(m, id, from, to), to == null ? T('{0} no longer works on “{1}”', from, t.name) : from ? T('“{0}” goes from {1} to {2}', t.name, from, to) : T('“{0}” is assigned to {1}', t.name, to));
}

/* ---------- the rows: teams and people ---------- */
const pplGrouped = () => { const s = store('peopleGroup'); return s ? s === '1' : D.resources.some(r => r.kind === 'work' && r.group); };
let pplShut = null;
const shutTeams = () => { if (pplShut?.of !== D.path) { let l = []; try { l = JSON.parse(store('peopleShut:' + D.path) || '[]'); } catch (e) {} pplShut = { of: D.path, set: new Set(l) }; } return pplShut.set; };
registerAction('ppl-team', (el, arg) => { const s = shutTeams(); s.has(arg) ? s.delete(arg) : s.add(arg); store('peopleShut:' + D.path, JSON.stringify([...s])); render(); });
const teamPath = r => (r.group || '').split(/[\/.]/).map(x => x.trim()).filter(Boolean);
/** People in the order of the file, under their teams when grouping: { kind: 'team', key, name, depth, all } and { kind: 'person', r, i, depth }. */
function pplRows() {
  const only = filter.startsWith('person:') ? filter.slice(7) : null, q = norm(search).trim();
  const list = workers().filter(r => (!only || r.name === only) && (!q || norm(`${r.name} ${r.initials} ${r.group} ${r.email}`).includes(q) || tasksOf(r.name).some(x => matchesSearch(x.t))));
  const person = depth => r => ({ kind: 'person', r, i: D.resources.indexOf(r), depth });
  if (!pplGrouped()) return list.map(person(0));
  const root = { kids: new Map(), own: [] }, out = [];
  for (const r of list) { let n = root; for (const g of teamPath(r)) { if (!n.kids.has(g)) n.kids.set(g, { kids: new Map(), own: [] }); n = n.kids.get(g); } n.own.push(r); }
  const all = n => [...n.own, ...[...n.kids.values()].flatMap(all)];
  const walk = (n, depth, path) => {
    for (const [g, k] of n.kids) { const key = path + g; out.push({ kind: 'team', key, name: g, depth, all: all(k), shut: shutTeams().has(key) }); if (!shutTeams().has(key)) { out.push(...k.own.map(person(depth + 1))); walk(k, depth + 1, key + '/'); } }
  };
  walk(root, 0, '');
  if (root.own.length) { const shut = shutTeams().has('/'); if (root.kids.size) out.push({ kind: 'team', key: '/', name: T('No team'), depth: 0, all: root.own, shut }); if (!root.kids.size || !shut) out.push(...root.own.map(person(root.kids.size ? 1 : 0))); }
  return out;
}
const hue = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 0);
const avatar = r => `<span class="av" style="--h:${hue(r.name)}" aria-hidden="true">${esc((r.initials || r.name.slice(0, 2)).toUpperCase().slice(0, 3))}</span>`;
const teamBtn = (g, id) => `<button class="pteam" id="${id}" data-act="ppl-team:${esc(g.key)}" aria-expanded="${!g.shut}" tabindex="-1" style="padding-left:${8 + g.depth * 14}px">${ic('chev-down', g.shut ? 'shut' : '')}<b>${esc(g.name)}</b><small>${plural(g.all.length, '1 person', '{0} people')}</small></button>`;
const whoBtn = (row, id, words = pwords(row.r.name), bad = pstat(row.r.name).over > 0) => `<button class="pwho" id="${id}" data-act="res-hours" data-name="${esc(row.r.name)}" tabindex="-1" style="padding-left:${10 + row.depth * 14}px" data-hint="${esc(T('Open the details of {0}', row.r.name))}">${avatar(row.r)}<span><b>${esc(row.r.name)}</b><small class="${bad ? 'bad' : ''}">${esc(words)}</small></span></button>`;

/* ---------- drawing only what is in sight ----------
   o: { body: the element the rows go in, y: where it starts, tops: the top of each row and the end of the last one,
   row(i, a, b) → one element as HTML with what lies between a and b px across, across(a, b): called when that changes }. */
let VW = null;
function virtual(v, o) {
  const live = new Map(), find = y => { let a = 0, b = o.tops.length - 2; while (a < b) { const c = (a + b + 1) >> 1; if (o.tops[c] <= y) a = c; else b = c - 1; } return a; };
  o.find = find;
  o.paint = () => {
    const STEP = 600, a = Math.max(0, Math.floor((v.scrollLeft - 200) / STEP) * STEP), b = Math.ceil((v.scrollLeft + v.clientWidth + 200) / STEP) * STEP, key = a + ':' + b;
    const y = v.scrollTop - o.y, n = o.tops.length - 1, from = find(Math.max(0, y - 200)), to = n ? find(Math.max(0, y + v.clientHeight + 200)) : -1;
    const at = document.activeElement, id = at && v.contains(at) ? at.id : '';
    if (key !== o.key) { o.key = key; o.across?.(a, b); }
    for (const [i, el] of live) if ((i < from || i > to) && i !== o.hold && !el.contains(at)) { el.remove(); live.delete(i); }
    const add = []; for (let i = from; i <= to; i++) { const el = live.get(i); if (!el || (el._k !== key && i !== o.hold)) add.push(i); }
    if (add.length) {
      const box = document.createElement('div'); box.innerHTML = add.map(i => o.row(i, a, b)).join('');
      [...box.children].forEach((el, k) => { const old = live.get(add[k]); el._k = key; if (old) old.replaceWith(el); else o.body.appendChild(el); live.set(add[k], el); });
    }
    if (id && document.activeElement !== at) document.getElementById(id)?.focus({ preventScroll: true });
    o.painted?.();
  };
  let raf = 0; v.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (v.isConnected) o.paint(); }); }, { passive: true });
  VW = o; o.paint(); return o;
}
const topsOf = hs => { const t = new Float64Array(hs.length + 1); hs.forEach((h, i) => { t[i + 1] = t[i] + h; }); return t; };
// Scrolls just enough to see a box (in the content's own pixels), leaving out what stays fixed.
function reveal(v, x1, x2, y1, y2, left, top, bottom = 0) {
  if (y1 != null) { if (y1 < v.scrollTop + top) v.scrollTop = y1 - top - 4; else if (y2 > v.scrollTop + v.clientHeight - bottom) v.scrollTop = y2 - v.clientHeight + bottom + 4; }
  if (x1 != null) { const room = v.clientWidth - left; if (x1 < v.scrollLeft) v.scrollLeft = Math.max(0, x1 - 24); else if (x2 > v.scrollLeft + room) v.scrollLeft = Math.min(x1 - 24, x2 - room + 24); }
}

/* ---------- the view ---------- */
const MODES = () => [['planner', T('Planner'), T('Who does what, day by day')], ['load', T('Workload'), T('Hours assigned and hours available')], ['list', T('List'), T('Rates, hours and days off')]];
const UNITS = () => [['day', T('Days')], ['week', T('Weeks')], ['month', T('Months')], ['quarter', T('Quarters')]];
const useUnit = () => { const u = store('usagePeriod'); return UNITS().some(x => x[0] === u) ? u : 'week'; };
function peopleToolbar() {
  const mode = pplMode(), phone = isPhone(), scales = [['30', T('D'), T('Days')], ['10', T('W'), T('Weeks')], ['3', T('M'), T('Months')]], has = workers().length > 0;
  const cur = scales.reduce((b, s) => Math.abs(Math.log(s[0] / dw)) < Math.abs(Math.log(b[0] / dw)) ? s : b)[0], t = primary != null ? task(primary) : null, plan = mode === 'planner';
  const over = has && (plan || mode === 'load') ? workers().reduce((n, r) => n + pstat(r.name).over, 0) : 0;
  return tbBtn({ menu: 'ppl-add', icon: 'plus', label: T('Add people'), text: phone ? '' : T('People'), keys: 'N', primary: true, p: 0 }) + tbSeg('people-mode', MODES(), mode, T('Show'), 0) + tbSep() + tbUndo(4)
    + (over ? tbBtn({ act: 'ppl-next', icon: 'warning', label: T('Go to the next over-booked day'), text: plural(over, '1 day over-booked', '{0} days over-booked'), keys: 'O', p: 1 }) : '')
    + (plan && has ? tbBtn({ menu: 'ppl-who', icon: 'person', label: T('Assign the task to…'), text: T('Assign to…'), keys: 'A', disabled: !t || t.summary, p: 3 }) : '')
    + (has && mode !== 'list' ? tbBtn({ menu: 'level', icon: 'level', label: T('Resource leveling'), text: T('Level'), on: D.tasks.some(x => x.delay > 0), p: 5 }) : '')
    + (has && mode !== 'tree' ? tbBtn({ act: 'ppl-group', icon: 'group', label: T('Group by team'), on: pplGrouped(), p: 6 }) : '')
    + (finding || search ? `<label class="search" data-p="0">${ic('search')}<input id="q" value="${esc(search)}" placeholder="${T('Find a person or a task')}" aria-label="${T('Find a person or a task')}" autocomplete="off"></label>` : has ? tbBtn({ act: 'find', icon: 'search', label: T('Find a person or a task'), keys: 'Ctrl+F', p: 7 }) : '')
    + (filter !== 'all' && (plan || filter.startsWith('person:')) ? tbBtn({ menu: 'filter', icon: 'filter', label: T('Filter'), text: filterName(), on: true, p: 3 }) : '')
    + (search || filter !== 'all' && (plan || filter.startsWith('person:')) ? tbBtn({ act: 'clear-filters', icon: 'close', label: T('Clear filter, sort and group'), text: T('Clear'), p: 2 }) : '') + tbGrow()
    + (plan ? tbBtn({ act: 'ppl-today', icon: 'today', label: T('Go to today'), keys: 'T', p: 7 }) + tbSeg('scale', scales, cur, T('Time scale'), 5) + tbBtn({ act: 'zout', icon: 'zoom-out', label: T('Zoom out'), keys: '-', p: 8 }) + tbBtn({ act: 'zin', icon: 'zoom-in', label: T('Zoom in'), keys: '+', p: 8 }) + tbBtn({ act: 'fit', icon: 'fit', label: T('Fit to window'), keys: 'F', p: 8 })
      : mode === 'load' ? tbSeg('usage-period', UNITS(), useUnit(), T('Period'), 3) : '')
    + (mode !== 'list' ? tbBtn({ act: 'details', icon: 'sidebar', label: T('Details panel'), on: inspOpen, p: 7 }) : '');
}
registerMenu('resources-more', () => [['rbs', T('Resource breakdown (RBS)'), '', pplMode() === 'tree' ? 'on' : '', { icon: 'tree' }], ['calendar', T('Shared team file and working hours…'), '', '', { icon: 'calendar' }]]);
registerAction('rbs', () => { store('peopleMode', pplMode() === 'tree' ? 'planner' : 'rbs'); setView('resources'); });
registerAction('ppl-group', () => { store('peopleGroup', pplGrouped() ? '0' : '1'); if (pplGrouped() && !D.resources.some(r => r.group)) toast(T('There are no teams yet. Type them in the Team column of the list.')); render(); });
function peopleHtml(full) {
  const mode = pplMode();
  if (mode !== 'list' && !workers().length && !(mode === 'planner' && pdata().nobody.length)) return noPeople();
  return mode === 'load' ? loadHtml(full) : mode === 'list' ? listHtml(full) : mode === 'tree' ? rbsView() : plannerHtml(full);
}
function peopleMounted(v) { const m = pplMode(); VW = null; if (!v.querySelector('.pempty')) { if (m === 'planner') plannerMounted(v); else if (m === 'load') tableMounted(v); else if (m === 'list') listMounted(v); else if (gridSeen.tree !== D.path) { gridSeen.tree = D.path; v.scrollLeft = (v.scrollWidth - v.clientWidth) / 2; } } }
const addField = (kind, id) => `<input id="${id}" data-pp="add" data-kind="${kind}" autocomplete="off" placeholder="${kind === 'work' ? T('Ana, Bo, Cy…') : kind === 'material' ? T('Cement, Paint…') : T('Travel, Permits…')}" aria-label="${kind === 'work' ? T('Names, separated by commas') : kind === 'material' ? T('Materials, separated by commas') : T('Costs, separated by commas')}">`;
const noPeople = () => `<div class="view" data-v="resources"><div class="pempty">${ic('people')}<h3>${T('Add the people on the project')}</h3><p>${T('Type their names, or paste a column from a spreadsheet. Names you type in the Who column of a task also appear here.')}</p><div class="paddrow">${addField('work', 'ppl-first')}<button class="btn primary" data-act="ppl-addgo:ppl-first">${T('Add')}</button></div><p class="mut">${T('Do you share people between projects?')} <button class="plink" data-act="calendar">${T('Use a shared team file')}</button></p></div></div>`;
registerMenu('ppl-add', () => `<div class="popform"><p class="ppl-q">${T('Add people to the team')}</p>${addField('work', 'ppl-new')}<span class="hint">${T('Separate the names with commas, or paste a column from a spreadsheet.')}</span><button class="btn primary" data-act="ppl-addgo:ppl-new" data-stay="1">${T('Add')}</button></div>`);
registerAction('ppl-addgo', (el, arg) => { const f = document.getElementById(arg); if (f && !f.value.trim()) f.focus(); });
/** Adds people from what was typed or pasted: names, each with an optional rate, email or team after a tab. */
function addPeople(text, kind = 'work') {
  const rows = (/[\n\t]/.test(text) ? text.split(/\r?\n/).map(l => l.split('\t')) : text.split(/[,;]/).map(x => [x])).map(c => c.map(x => x.trim())).filter(c => rn(c[0] || ''));
  const have = new Set(D.resources.map(r => r.name)), fresh = [], old = [];
  for (const [first, ...rest] of rows) {
    const name = rn(first); if (have.has(name)) { old.push(name); continue; } have.add(name);
    const r = { name, kind };
    for (const x of rest.filter(Boolean)) if (/^\D?[\d.,]+$/.test(x)) r.rate = +x.replace(/[^\d.,]/g, '').replace(',', '.') || 0; else if (/@/.test(x)) r.email = cl(x); else r.group = cl(x);
    fresh.push(r);
  }
  if (!fresh.length) { if (old.length) toast(T('Already on the team: {0}', old.join(', '))); return Promise.resolve(false); }
  return commit(m => { for (const f of fresh) Object.assign(ensureRes(m, f.name), f); }, [T('Added {0}', fresh.slice(0, 5).map(f => f.name).join(', ') + (fresh.length > 5 ? ' ' + T('and {0} more', fresh.length - 5) : '')), old.length ? T('Already on the team: {0}', old.join(', ')) : ''].filter(Boolean).join('. '));
}

/* ---------- planner ---------- */
const plSide = () => isPhone() ? 0 : vw() < 1100 ? 176 : 212;
const PLB = 24, PLG = 3, PLS = 18, PLH = 48; // a bar, the gap below it, the strip with the free hours, the header
const plTop = () => isPhone() ? 44 : 6;
const dx = d => (d + PAD) * dw;
/* Where a moment falls: a working day fills the width of its day, so that work from 8 to 17 leaves no gaps. */
function wx(m, end) {
  const d = Math.floor((end ? m - 1 : m) / 1440), h = dayHours(d), t = m - d * 1440;
  return dx(d) + dw * (h.length ? Math.max(0, Math.min(1, (t - h[0][0]) / (h.at(-1)[1] - h[0][0]))) : t / 1440);
}
let PL = null; // what the planner is showing
let plAll = false; // every task nobody has, not only the first ones
let plKeep = null; // the day in the middle, to zoom around it
/** Puts items in lanes so that they never overlap. Items: { s, f } in minutes; adds x1, x2, lane and next (where the lane goes on). */
function plPack(items) {
  const ends = [], last = [];
  for (const x of items) { x.ms = !x.other && x.t.edur === 0; x.x1 = wx(x.s) - (x.ms ? 8 : 0); x.x2 = x.ms ? x.x1 + 16 : Math.max(x.x1 + 5, wx(x.f, true)); }
  items.sort((a, b) => a.x1 - b.x1 || b.x2 - a.x2);
  for (const x of items) { let k = ends.findIndex(e => e <= x.x1 + .5); if (k < 0) k = ends.length; if (last[k]) last[k].next = x.x1; ends[k] = x.x2; last[k] = x; x.lane = k; x.next = Infinity; }
  return ends.length;
}
function plItems(name) {
  const days = pdays(name), out = tasksOf(name).map(({ t, a }) => {
    let s = t.es, f = t.ef;
    // Their part can be shorter than the task.
    if (a.delay || a.work != null) { let x = null, y = null; for (const [d, v] of days) if (v.ids.includes(t.id)) { x = x == null ? d : Math.min(x, d); y = y == null ? d : Math.max(y, d); } if (x != null) { s = Math.max(s, x * 1440); f = Math.min(f, (y + 1) * 1440); } }
    return { t, a, s, f };
  });
  let run = null;
  for (const d of [...days.keys()].sort((a, b) => a - b)) { const x = days.get(d); if (!x.o) continue; const key = x.in.join(', '); if (run && run.key === key && !gapWork(run.d, d, resOf(name))) { run.f = (d + 1) * 1440; run.m += x.o; run.d = d; } else out.push(run = { other: true, key, s: d * 1440, f: (d + 1) * 1440, m: x.o, d }); }
  return out;
}
// Is there a day between a and b on which this person works?
function gapWork(a, b, r) { for (let d = a + 1; d < b; d++) if (capAt(r, d) > 0) return true; return false; }
/** Stretches of days alike: over-booked, free or with some hours left. */
function plRuns(name, last) {
  const r = resOf(name), days = pdays(name), out = []; let run = null;
  for (let d = 0; d <= last; d++) {
    const c = capAt(r, d), x = days.get(d), m = x ? x.m + x.o : 0; if (!c && !m) continue;
    const kind = x?.over ? 'over' : m < c * .1 ? 'free' : c - m >= Math.max(30, c * .1) ? 'part' : 'full';
    if (run?.kind === kind) { run.b = d; run.n++; run.m += kind === 'over' ? overMins(r, d, x) : c - m; } else out.push(run = { kind, a: d, b: d, n: 1, m: kind === 'over' ? overMins(r, d, x) : c - m });
  }
  if (run?.kind === 'free' && run.b > finishDay()) run.open = true;
  return out;
}
function plannerModel() {
  const side = plSide(), rows = pplRows(), wide = vw() - side - inspW(), k = plKeep?.of === D.path ? plKeep : null, // zooming or scrolled: the days in sight stay there
    room = Math.ceil((wide + (!k ? 0 : k.dw === dw ? k.left : Math.max(0, dx(k.day) - wide / 2))) / dw) - PAD, days = Math.max(pdata().hi - 60 + Math.ceil(80 / dw) + 5, room), top = plTop();
  const lanes = rows.map(row => { if (row.kind === 'team') return { row, h: 30 }; const items = plItems(row.r.name), n = plPack(items); return { row, items, n, h: top + Math.max(1, n) * (PLB + PLG) + PLS + 6 }; });
  const none = pdata().nobody.map(({ t }) => ({ t, a: null, s: t.es, f: t.ef })), nn = plPack(none), shown = plAll ? nn : Math.min(nn, 3), more = none.filter(x => x.lane >= shown).length;
  return { side, days, lanes, none, shown, more, nh: none.length ? Math.max(isPhone() ? 0 : 48, top + shown * (PLB + PLG) + 5) : 0, W: Math.ceil((days + PAD) * dw), tops: topsOf(lanes.map(l => l.h)), top };
}
function plannerHtml(full) {
  const M = plannerModel(), H = M.tops.at(-1); if (!full) PL = M;
  const body = full ? M.lanes.map((_, i) => plLane(M, i, 0, M.W)).join('') : '';
  return `<div class="view pl" data-v="resources"><div class="pl-in" style="--side:${M.side}px;width:${M.side + M.W}px"><div class="pl-bg" style="top:${PLH}px;height:${M.nh + H}px">${full ? plStripes(M, 0, M.W) : ''}</div>
    <div class="pl-h"><div class="pl-c">${M.side ? esc(T('Person')) : ''}</div><div class="pl-t">${full ? plHead(M, 0, M.W) : ''}</div></div>
    ${M.none.length ? `<div class="pl-n${M.shown > 3 ? ' tall' : ''}" style="height:${M.nh}px" data-lane="none"><div class="pl-s"><div class="pwho none"><span class="av none">${ic('person')}</span><span><b>${T('Unassigned')}</b><small>${M.more ? `<button class="plink" data-act="ppl-nobody">${T('Show all {0}', M.none.length)}</button>` : M.shown > 3 ? `<button class="plink" data-act="ppl-nobody">${T('Show fewer')}</button>` : plural(M.none.length, '1 task to assign', '{0} tasks to assign')}</small></span></div></div><div class="pl-x">${full ? plBars(M, M.none, null, 'n', 0, M.W) : ''}</div></div>` : ''}
    <div class="pl-b" style="height:${H}px" role="list" aria-label="${T('People and their tasks')}">${body}<div class="pl-ghost" hidden></div></div>
    ${workers().length ? M.lanes.length ? '' : `<div class="pl-tip">${T('Nobody matches the filter or the search.')} <button class="plink" data-act="clear-filters">${T('Show all')}</button></div>` : `<div class="pl-tip"><p>${T('These tasks have nobody assigned. Add the people on the team, then drag each task to whoever will do it.')}</p><div class="paddrow">${addField('work', 'ppl-first')}<button class="btn primary" data-act="ppl-addgo:ppl-first">${T('Add')}</button></div></div>`}
    ${workers().length && M.lanes.length && !D.tasks.length ? `<div class="pl-tip">${T('Nobody has tasks yet. Tasks you assign in the Gantt or on the board appear here.')} <button class="plink" data-act="view:gantt">${T('Add tasks')}</button></div>` : ''}</div></div>`;
}
function plHead(M, a, b) {
  const [topU, botU] = scaleUnits(), d0 = Math.floor(a / dw) - PAD, d1 = Math.min(M.days, Math.ceil(b / dw) - PAD), td = todayOff();
  const tier = (unit, top) => { let h = ''; for (let d = unitStart(unit, d0); d < d1; d = unitNext(unit, d)) { const n = unitNext(unit, d), x = Math.max(dx(d), 0), w = Math.min(dx(n), M.W) - x; if (w <= 0) continue; const day = unit === 'day', ex = day && EXC.get(d); h += `<div class="${day && isOff(d) ? ex ? 'hol' : 'we' : ''}${day && d === td ? ' today' : ''}" style="left:${x}px;width:${w}px"${day ? ` data-hint="${esc(niceY(d) + (ex?.name ? '\n' + ex.name : ''))}"` : ''}><span>${w > (day ? 17 : 26) ? unitLabel(unit, d, top) : ''}</span></div>`; } return `<div class="pt ${top ? '' : 'b'}">${h}</div>`; };
  const now = dx(td) + dw * .5;
  return tier(topU, true) + tier(botU, false) + (td >= 0 && td < M.days && dw < 16 ? `<i class="pl-now" style="left:${now}px"></i>` : '');
}
function plStripes(M, a, b) {
  const d0 = Math.floor(a / dw) - PAD, d1 = Math.min(M.days, Math.ceil(b / dw) - PAD), td = todayOff(); let h = '';
  if (dw >= 3) for (let d = d0; d < d1; d++) if (isOff(d)) h += `<i class="${EXC.has(d) ? 'hol' : ''}" style="left:${dx(d)}px;width:${dw}px"></i>`;
  if (td >= 0 && td < M.days) h += `<i class="now" style="left:${dx(td) + dw * .5}px"></i>`;
  if (D.status != null) h += `<i class="st" style="left:${dx(D.status + 1)}px"></i>`;
  return h;
}
function plBars(M, items, name, key, a, b) {
  const only = filter !== 'all' && !filter.startsWith('person:') || search; let h = '';
  for (const x of items) {
    if (x.x2 < a && x.next > b || x.x1 > b || x.x2 < a - 180 || (key === 'n' && x.lane >= M.shown)) continue;
    const y = M.top + x.lane * (PLB + PLG), w = x.x2 - x.x1;
    if (x.other) { h += `<div class="plb other" style="left:${x.x1}px;top:${y}px;width:${w - 1}px" data-hint="${esc(T('{0} in {1}, another project with the same team', hrs(x.m), x.key))}"><span>${esc(T('{0} in {1}', hrs(x.m), x.key))}</span></div>`; continue; }
    const { t, a: asg } = x, part = asg && asg.units !== 100 ? asg.units + '%' : '', dim = only && (!matchesFilter(t) || !matchesSearch(t)), mates = t.who.length > 1 && name ? t.who.filter(p => p.name !== name).map(p => p.name) : [];
    const said = [t.name, t.edur ? `${nice(sDay(t))} – ${nice(fDay(t))}` : nice(sDay(t)), name || T('unassigned'), part, mates.length ? T('with {0}', mates.join(', ')) : '', t.crit && !t.done ? T('critical') : '', t.done ? T('done') : '', t.late ? T('past deadline') : ''].filter(Boolean).join(', ');
    const cls = `${t.crit ? ' c' : ''}${t.done ? ' done' : ''}${t.late ? ' late' : ''}${sel.has(t.id) ? ' sel' : ''}${dim ? ' dim' : ''}`, attr = `id="pb-${t.id}-${key}" data-pb="${t.id}" data-task="${t.id}" data-act="ppl-open"${name ? ` data-from="${esc(name)}"` : ''} data-tip="${t.id}" role="button" tabindex="-1" aria-label="${esc(said)}"`;
    const out = (x.ms || w < 52) && x.next - x.x2 > 36 ? `<span class="po" style="left:${x.x2 + 4}px;top:${y}px;max-width:${Math.min(170, x.next - x.x2 - 8)}px${dim ? ';opacity:.4' : ''}" aria-hidden="true">${esc(t.name)}</span>` : '';
    if (x.ms) { h += `<div class="plb pms${cls}" style="left:${x.x1}px;top:${y}px" ${attr}><i class="pdia${t.crit && !t.done ? ' c' : ''}${t.done ? ' done' : ''}"></i></div>${out}`; continue; }
    h += `<div class="plb${name ? '' : ' none'}${cls}" style="left:${x.x1}px;top:${y}px;width:${Math.max(4, w - 1)}px" ${attr}>${t.pct ? `<i class="prog" style="width:${t.pct}%"></i>` : ''}${w >= 30 ? `<span>${t.done ? ic('check') : ''}<b>${esc(t.name)}</b>${part ? `<small>${part}</small>` : ''}${mates.length && w > 90 ? ic('people') : ''}</span>` : ''}</div>${out}`;
  }
  return h;
}
function plLane(M, i, a, b) {
  const L = M.lanes[i], row = L.row, at = `style="top:${M.tops[i]}px;height:${L.h}px" data-lane="${i}"`;
  if (row.kind === 'team') { const over = row.all.filter(r => pstat(r.name).over).length; return `<div class="pl-l team" ${at} role="listitem"><div class="pl-s">${teamBtn(row, 'pw-' + i)}</div>${over ? `<span class="pl-sum bad">${plural(over, '1 person over-booked', '{0} people over-booked')}</span>` : ''}</div>`; }
  const r = row.r, d0 = Math.max(-PAD, Math.floor(a / dw) - PAD), d1 = Math.min(M.days, Math.ceil(b / dw) - PAD), y = L.h - PLS - 3; let off = '', strip = '', run = null;
  // Where this person's days differ from the project's.
  if (dw >= 1) for (let d = d0; d <= d1; d++) {
    const mine = d < d1 && (offThat(r, d) ? 'own' : capAt(r, d) > 0 ? isOff(d) ? 'on' : '' : isOff(d) ? '' : 'we'), kind = mine && (mine === 'own' || dw >= 3) ? mine : '';
    if (run && run.kind === kind) continue;
    if (run?.kind) off += `<i class="po-${run.kind}" style="left:${dx(run.a)}px;width:${(d - run.a) * dw}px">${run.kind === 'own' && (d - run.a) * dw > 70 ? `<span>${T('not working')}</span>` : ''}</i>`;
    run = { kind, a: d };
  }
  L.runs ??= plRuns(r.name, Math.min(M.days, pdata().hi) - 1);
  for (const x of L.runs) {
    const x1 = dx(x.a), w = x.open ? M.W - x1 : dx(x.b + 1) - x1; if (x.kind === 'full' || x1 > b || x1 + w < a) continue;
    const said = x.kind === 'over' ? overWords(x.m) : x.open ? x.a <= Math.max(0, refDay()) ? T('Available') : T('Available from {0}', nice(x.a)) : x.kind === 'free' ? plural(x.n, '1 day available', '{0} days available') : T('{0} left', hrs(x.m)), fits = w > said.length * 6 + 6, days = x.a === x.b ? nice(x.a) : `${nice(x.a)} – ${nice(x.b)}`;
    strip += x.kind === 'over' ? `<i class="pl-ov" style="left:${x1}px;width:${w}px"></i><button class="pr over" id="pr-${i}-${x.a}" style="left:${x1}px;width:${w - 1}px;top:${y}px" data-act="ppl-over" data-name="${esc(r.name)}" data-a="${x.a}" data-b="${x.b}" tabindex="-1" aria-haspopup="dialog" aria-label="${esc(`${r.name}, ${days}: ${said}`)}" data-hint="${esc(`${said}\n${days}`)}">${fits ? `<span>${esc(said)}</span>` : w > 13 ? ic('warning') : ''}</button>`
      : `<span class="pr ${x.kind}" style="left:${x1}px;width:${w - 1}px;top:${y}px" data-hint="${esc(`${said}\n${days}`)}">${fits ? `<span>${esc(said)}</span>` : ''}</span>`;
  }
  return `<div class="pl-l${pstat(r.name).over ? ' over' : ''}" ${at} role="listitem"><div class="pl-x">${off}${strip}${plBars(M, L.items, r.name, i, a, b)}</div><div class="pl-s">${whoBtn(row, 'pw-' + i)}</div></div>`;
}
function plannerMounted(v) {
  const M = PL, inner = v.firstElementChild, body = $('.pl-b', v), none = $('.pl-n .pl-x', v);
  if (plKeep?.of === D.path && plKeep.dw === dw) { if (!v.scrollLeft) v.scrollLeft = plKeep.left; }
  else if (plKeep?.of === D.path) v.scrollLeft = Math.max(0, dx(plKeep.day) - (v.clientWidth - M.side) / 2);
  else v.scrollLeft = Math.max(0, dx(Math.min(Math.max(0, refDay()), Math.max(0, finishDay()))) - 120);
  const o = virtual(v, { body, y: PLH + M.nh, tops: M.tops, row: (i, a, b) => plLane(M, i, a, b), across: (a, b) => { $('.pl-t', v).innerHTML = plHead(M, a, b); $('.pl-bg', v).innerHTML = plStripes(M, a, b); if (none) none.innerHTML = plBars(M, M.none, null, 'n', a, b); },
    painted: () => { plKeep = { of: D.path, dw, left: v.scrollLeft, day: (v.scrollLeft + (v.clientWidth - M.side) / 2) / dw - PAD }; const f = v.querySelector('[id][tabindex="0"]'); if (!f) { const el = plAtEl() || v.querySelector('[id][tabindex="-1"]'); if (el) el.tabIndex = 0; } if (plDrag) plMark(); } });
  v.addEventListener('focusin', e => { const el = e.target.closest?.('[id][tabindex]'); if (!el || !v.contains(el)) return; $$('[id][tabindex="0"]', v).forEach(x => { x.tabIndex = -1; }); el.tabIndex = 0; plAt = el.id; });
  v.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.plb')) { e.preventDefault(); e.target.click(); } });
  v.addEventListener('contextmenu', e => { const b = e.target.closest('.plb[data-pb]'); if (!b || plDrag) return; e.preventDefault(); plPick(b); render(); const n = document.getElementById(b.id); if (n) openMenu('ppl-who', n, false); });
  v.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); e.stopPropagation(); zoom(e.deltaY < 0 ? 1.1 : .9); }, { passive: false });
  const laneAt = e => {
    const r = v.getBoundingClientRect(), y = (e.clientY - r.top) / Z(), n = $('.pl-n', v)?.getBoundingClientRect();
    if (n && e.clientY >= n.top && e.clientY < n.bottom) return 'none';
    const top = y + v.scrollTop - PLH - M.nh; if (y < PLH || top < 0 || top >= M.tops.at(-1)) return null;
    const i = o.find(top); return M.lanes[i].row.kind === 'person' ? i : null;
  };
  dragPointer(v, {
    pick: e => { const b = e.target.closest('.plb[data-pb]'); if (!b) return null; const from = b.dataset.from || null, lane = b.closest('[data-lane]').dataset.lane, list = lane === 'none' ? M.none : M.lanes[+lane].items; return { x: list.find(x => x.t?.id === +b.dataset.pb), from, lane, x0: e.clientX, s0: v.scrollLeft }; },
    start: g => { plDrag = g; if (g.lane !== 'none') o.hold = +g.lane; plMark(); },
    move: (g, e) => {
      const px = (e.clientX - g.x0) / Z() + v.scrollLeft - g.s0; g.days = Math.abs(px) < Math.max(10, dw * .5) ? 0 : Math.round(px / dw); g.to = laneAt(e); g.e = { clientX: e.clientX, clientY: e.clientY };
      plMark(); plSay(g);
    },
    drop: async (g, e) => {
      const t = g.x.t, to = g.to, name = to === 'none' ? null : to == null ? undefined : M.lanes[to].row.r.name, at = { x: e.clientX, y: e.clientY }; if (name === undefined) return;
      plPick({ dataset: { pb: t.id, from: g.from || '' } });
      if (name !== null && name !== g.from && t.who.some(a => a.name === name)) return void toast(T('{0} already works on “{1}”', name, t.name), 1);
      // The date first: whoever cancels its question cancels everything.
      if (g.days && !await moveTask(t.id, (sDay(t) + g.days) * 1440, at)) return;
      if (name !== g.from) { if (await giveTask(t.id, g.from, name)) plFocus(t.id, name); else render(); }
    },
    end: () => { plDrag = null; o.hold = null; clearTimeout(plAsk.t); plAsk.key = ''; plMark(); },
  });
}
let plDrag = null, plAt = null;
const plAtEl = () => plAt ? document.getElementById(plAt) : null;
const plAsk = { key: '', t: 0, line: '' }; // what the scheduler says about the drop under the pointer
/** Shows where the bar being dragged would go. */
function plMark() {
  const v = $('.view.pl'); if (!v) return; const g = plDrag, M = PL, ghost = $('.pl-ghost', v);
  $$('.drop', v).forEach(x => x.classList.remove('drop')); $$('.lifted', v).forEach(x => x.classList.remove('lifted'));
  if (!g) { if (ghost) ghost.hidden = true; return; }
  $$(`.plb[data-pb="${g.x.t.id}"]`, v).forEach(b => { if ((b.dataset.from || null) === g.from) b.classList.add('lifted'); });
  ghost.hidden = g.to == null || g.to === 'none'; if (g.to == null) return;
  $(`[data-lane="${g.to}"]`, v)?.classList.add('drop'); if (g.to === 'none') return;
  const same = String(g.to) === g.lane; ghost.style.left = M.side + g.x.x1 + (g.days || 0) * dw + 'px'; ghost.style.width = g.x.x2 - g.x.x1 + 'px'; ghost.style.top = M.tops[g.to] + M.top + (same ? g.x.lane * (PLB + PLG) : 0) + 'px'; ghost.textContent = g.x.t.name;
}
/** Before the drop: who gets it, how that leaves them, who is free and what happens to the finish. */
function plSay(g) {
  const { t, a } = g.x, row = g.to != null && g.to !== 'none' ? PL.lanes[g.to].row : null, ghost = $('.pl-ghost'), start = g.days ? (sDay(t) + g.days) * 1440 : t.es;
  if (g.to == null) { ghost.classList.remove('over'); return showTip(g.e, `<h5>${esc(t.name)}</h5>${T('Drop it on a person')}`); }
  if (!row) return showTip(g.e, `<h5>${esc(t.name)}</h5>${g.from ? T('Take it from {0}: it is left unassigned', esc(g.from)) : T('Drop it on a person')}`);
  const name = row.r.name, moved = g.days ? `<div>${T('Starts {0}', `<b>${esc(nice(sDay(t) + g.days))}</b>`)}</div>` : '';
  if (name !== g.from && t.who.some(x => x.name === name)) return showTip(g.e, `<h5>${esc(t.name)}</h5>${esc(T('{0} already works on “{1}”', name, t.name))}`);
  const x = tryOn(row.r, t, a, start); ghost.classList.toggle('over', x.over > 0);
  const key = `${name}|${g.days}`, give = name !== g.from && !g.days;
  if (plAsk.key !== key) {
    plAsk.key = key; plAsk.line = ''; clearTimeout(plAsk.t);
    if (give) plAsk.t = setTimeout(async () => {
      const m = model(); giveIn(m, t.id, g.from, name); const j = await api('POST', '/api/whatif', toText(m).text); if (plAsk.key !== key || !j.ok || !plDrag) return;
      const was = finishDay(), is = Math.floor((j.finish - 1) / 1440); plAsk.line = is === was ? T('The finish date stays the same: {0}', nice(was)) : is > was ? T('The finish date changes to {0}, {1}', nice(is), plural(workDays(was + 1, is), '1 working day later', '{0} working days later')) : T('The finish date changes to {0}, {1}', nice(is), plural(workDays(is + 1, was), '1 working day earlier', '{0} working days earlier')); plSay(g);
    }, 220);
  }
  showTip(g.e, `<h5>${esc(t.name)}</h5>${name !== g.from ? `<div>${g.from ? T('From {0} to {1}', esc(g.from), `<b>${esc(name)}</b>`) : T('For {0}', `<b>${esc(name)}</b>`)}</div>` : ''}${moved}<div class="pl-try ${x.over ? 'bad' : 'goodc'}">${ic(x.over ? 'warning' : 'check')}${esc(trySay(x))}</div>${x.over ? `<div class="mut">${esc(freeSay(whoFree(t, a, start)))}</div>` : ''}${plAsk.line ? `<div class="mut">${esc(plAsk.line)}</div>` : ''}`);
}
let plFrom = null; // whose bar was picked: the one "Assign to…" changes
function plPick(el) { const id = +el.dataset.pb; sel = new Set([id]); primary = anchor = id; plFrom = el.dataset.from || null; }
/** Whose copy of the task the commands are about. */
const fromOf = t => t.who.some(a => a.name === plFrom) ? plFrom : t.who.find(a => (resOf(a.name)?.kind || 'work') === 'work')?.name ?? null;
registerAction('ppl-open', el => { plPick(el); inspOpen = true; if (!isPhone()) store('insp', '1'); render(); });
registerAction('ppl-nobody', () => { plAll = !plAll; render(); });
registerAction('ppl-today', () => { const v = $('.view.pl'); if (v) v.scrollLeft = Math.max(0, dx(todayOff()) - 160); });
/** Shows a bar and puts the keyboard on it. */
function plFocus(id, name) {
  const v = $('.view.pl'); if (!v || !PL) return;
  const i = name == null ? -1 : PL.lanes.findIndex(l => l.row.r?.name === name), x = (i < 0 ? PL.none : PL.lanes[i].items).find(y => y.t?.id === id); if (!x) return;
  const y = i < 0 ? null : PLH + PL.nh + PL.tops[i];
  reveal(v, x.x1, Math.min(x.x2, x.x1 + 200), y, i < 0 ? null : y + PL.lanes[i].h, PL.side, PLH + PL.nh); VW.paint();
  document.getElementById(`pb-${id}-${i < 0 ? 'n' : i}`)?.focus({ preventScroll: true });
}
/** The arrows: along a lane, or to whoever is above or below. */
function plStep(dir) {
  const M = PL, el = document.activeElement?.closest?.('.pl [id]') || plAtEl(), rows = [...(M.none.length ? [-1] : []), ...M.lanes.keys()]; if (!rows.length) return;
  const m = /^(pb|pw|pr)-(\w+)(?:-(\w+))?$/.exec(el?.id || ''); let i = m ? m[1] === 'pb' ? m[3] === 'n' ? -1 : +m[3] : +m[2] : null; if (i == null || !rows.includes(i)) i = rows[0] - (dir === 'ArrowDown' ? 1 : 0);
  const list = k => (k < 0 ? M.none.filter(x => x.lane < M.shown) : M.lanes[k].items || []).filter(x => x.t).sort((a, b) => a.x1 - b.x1 || a.lane - b.lane);
  const head = k => { const y = PLH + M.nh + M.tops[k]; reveal($('.view.pl'), null, null, y, y + M.lanes[k].h, M.side, PLH + M.nh); VW.paint(); document.getElementById('pw-' + k)?.focus({ preventScroll: true }); };
  const go = (k, x) => x ? plFocus(x.t.id, k < 0 ? null : M.lanes[k].row.r.name) : k >= 0 && head(k), now = list(i < -1 ? 0 : i), at = m?.[1] === 'pb' ? now.findIndex(x => x.t.id === +m[2]) : -1;
  if (dir === 'ArrowRight') { if (at + 1 < now.length) go(i, now[at + 1]); }
  else if (dir === 'ArrowLeft') { if (at > 0) go(i, now[at - 1]); else if (i >= 0) head(i); }
  else if (dir === 'Home') { if (i >= 0) head(i); else go(i, now[0]); } else if (dir === 'End') go(i, now.at(-1));
  else {
    const p = rows.indexOf(i), k = rows[Math.max(0, Math.min(rows.length - 1, (p < 0 ? -1 : p) + (dir === 'ArrowDown' ? 1 : -1)))]; if (k === undefined || k === i) return;
    const x0 = at >= 0 ? now[at].x1 : null, near = list(k); go(k, x0 == null && k >= 0 ? null : near.sort((a, b) => Math.abs(a.x1 - x0) - Math.abs(b.x1 - x0))[0]);
  }
}
registerMenu('ppl-who', () => {
  const t = primary != null ? task(primary) : null; if (!t || t.summary) return [['h', T('Select a task first')]];
  const from = fromOf(t), a = t.who.find(x => x.name === from), list = whoFree(t, a), item = x => ['ppl-give:' + x.r.name, x.r.name, x.over ? overWords(x.over) : T('has time available'), '', { icon: 'person' }], free = list.filter(x => !x.over), busy = list.filter(x => x.over);
  return [['h', from ? T('Reassign “{0}” from {1} to', t.name, from) : T('Assign “{0}” to', t.name)], ...(free.length ? free.map(item) : [['h', T('Nobody has enough hours available on those dates.')]]), ...(busy.length ? [['-'], ['h', T('Would be over-booked')], ...busy.map(item)] : []), ...(from ? [['-'], ['ppl-take', T('Take it from {0}', from), '', '', { icon: 'close' }]] : [])];
});
registerAction('ppl-give', async (el, arg) => { const t = task(primary); if (!t) return; const from = el?.dataset.from !== undefined ? el.dataset.from || null : fromOf(t); if (await giveTask(t.id, from, arg)) { plFrom = arg; if (pplPlanner()) plFocus(t.id, arg); } });
registerAction('ppl-take', () => { const t = task(primary); if (t) giveTask(t.id, fromOf(t), null); });
let overAt = null;
/** The next over-booked stretch, person by person, and then from the start again. */
registerAction('ppl-next', () => {
  const list = [...new Set(pplRows().flatMap(r => r.kind === 'person' ? [r.r] : r.shut ? r.all : []))].flatMap(r => plRuns(r.name, pdata().hi - 1).filter(x => x.kind === 'over').map(x => ({ ...x, name: r.name }))); if (!list.length) return;
  const k = list.findIndex(x => x.name + x.a === overAt), x = list[(k + 1) % list.length]; overAt = x.name + x.a;
  for (const g of pplRows()) if (g.shut && g.all.some(r => r.name === x.name)) { shutTeams().delete(g.key); render(); }
  if (pplPlanner()) {
    const i = PL.lanes.findIndex(l => l.row.r?.name === x.name), y = PLH + PL.nh + PL.tops[i], v = $('.view.pl'); if (i < 0) return;
    reveal(v, dx(x.a) - 40, dx(x.b + 1) + 40, y, y + PL.lanes[i].h, PL.side, PLH + PL.nh); VW.paint(); document.getElementById(`pr-${i}-${x.a}`)?.focus({ preventScroll: true });
  } else if (GD) { const i = GD.rows.findIndex(r => r.kind === 'person' && r.r.name === x.name), k2 = GD.ps.findIndex(([a, b]) => a <= x.a && x.a < b); if (i >= 0) gridGo(i, k2 + 2); }
});

/* ---------- what fills a day, a week or a month of someone, and how to fix it ---------- */
let cellAt = null; // { name, a, b }: the days the popover is about
let usageWait = null;
/** The hours per task and day. Null while they are on their way; the page is drawn again when they come. */
function needUsage() {
  if (usage) return usage;
  if (!usageWait) { const of = D; usageWait = api('GET', '/api/usage').then(j => { usageWait = null; if (of !== D) return void needUsage(); if (j.ok) { usage = j; if (view === 'usage') render(); else refreshMenu(); } }); }
  return null;
}
let UD = null;
/** person → task id → [[day, minutes], …] */
function hoursBy(name) { const u = needUsage(); if (!u) return null; if (UD?.of !== u) UD = { of: u, by: new Map(u.people.map(p => [p.name, new Map(p.tasks)])) }; return UD.by.get(name) || new Map(); }
const minsIn = (days, a, b) => (days || []).reduce((s, [d, m]) => d >= a && d <= b ? s + m : s, 0);
const daysSay = (a, b) => a === b ? nice(a) : a === unitStart('month', a) && b === unitNext('month', a) - 1 ? FMT.month.format(dateOf(a)) : unitStart('week', a) === a && b === a + 6 ? T('week of {0}', nice(a)) : `${nice(a)} – ${nice(b)}`;
/** The first day from which the task fits in someone's free hours. */
function firstRoom(r, t, a) { for (let d = Math.max(sDay(t) + 1, 0), n = 0; n < 120; d++, n++) if (capAt(r, d) > 0 && !tryOn(r, t, a, d * 1440).over) return d; return null; }
registerMenu('ppl-cell', () => {
  if (!cellAt || !resOf(cellAt.name)) return ''; const { name, a, b } = cellAt, r = resOf(name), days = pdays(name), by = hoursBy(name), ids = new Set(), away = new Map(); let m = 0, o = 0, cap = 0, over = 0, twice = false;
  for (let d = a; d <= b; d++) { cap += capAt(r, d); const x = days.get(d); if (!x) continue; m += x.m; o += x.o; over += overMins(r, d, x); twice ||= x.over; x.ids.forEach(i => ids.add(i)); if (x.o) away.set(x.in.join(', '), (away.get(x.in.join(', ')) || 0) + x.o); }
  const rows = [...ids].map(task).filter(Boolean).map(t => ({ t, m: by ? minsIn(by.get(t.id), a, b) : null })).sort((x, y) => (y.m || 0) - (x.m || 0)).map(({ t, m }) => {
    const asg = t.who.find(x => x.name === name), can = twice && !t.done && asg, to = can && whoFree(t, asg).find(x => !x.over), day = can && !t.started && !to ? firstRoom(r, t, asg) : null;
    return `<div class="pc-t"><button class="go" data-act="ppl-show" data-task="${t.id}" data-from="${esc(name)}"><i class="dot ${t.done ? 'd' : t.crit ? 'c' : ''}"></i><span>${esc(t.name)}<small>${esc(`${nice(sDay(t))} – ${nice(fDay(t))}`)}${t.crit && !t.done ? ' · ' + T('critical') : ''}</small></span><b>${m == null ? '' : hrs(m)}</b></button>${to ? `<button class="btn sm" data-act="ppl-give:${esc(to.r.name)}" data-task="${t.id}" data-from="${esc(name)}">${T('Assign to {0}', esc(to.r.name))}</button>` : day != null ? `<button class="btn sm" data-act="ppl-later:${day}" data-task="${t.id}">${T('Move to {0}', esc(nice(day)))}</button>` : ''}</div>`;
  }).join('');
  const say = twice ? `<p class="bad">${ic('warning')}${over >= 15 ? T('{0} booked of {1}: {2} too many', hrs(m + o), hrs(cap), hrs(over)) : T('Two tasks at the same time')}</p>` : `<p>${m + o ? T('{0} booked of {1}', hrs(m + o), hrs(cap)) : cap ? T('Available: {0} to assign', hrs(cap)) : T('Doesn\'t work on those dates')}</p>`;
  return `<div class="pc"><p class="pc-h"><b>${esc(name)}</b> · ${esc(daysSay(a, b))}</p>${say}${rows}${[...away].map(([p, m]) => `<div class="pc-t away">${ic('folder')}<span>${esc(p)}<small>${T('another project with the same team')}</small></span><b>${hrs(m)}</b></div>`).join('')}
    <div class="pc-f">${twice ? `<button class="btn sm" data-act="fixes:who:${esc(name)}">${T('See fixes')}</button><button class="btn sm" data-act="level">${ic('level')}${T('Level resources')}</button>` : ''}<button class="btn sm" data-act="res-hours" data-name="${esc(name)}">${T('Open the details of {0}', esc(name))}</button></div></div>`;
});
function openCell(name, a, b, el, byKey) { cellAt = { name, a, b }; hideTip(); hideHint(); openMenu('ppl-cell', el, byKey); el.removeAttribute('aria-expanded'); }
registerAction('ppl-over', (el, arg, e) => openCell(el.dataset.name, +el.dataset.a, +el.dataset.b, el, !e?.detail));
registerAction('ppl-show', el => { plFrom = el.dataset.from; inspOpen = true; if (!isPhone()) store('insp', '1'); render(); if (pplPlanner()) plFocus(primary, plFrom); });
registerAction('ppl-later', (el, arg) => moveTask(+el.dataset.task, +arg * 1440));

/* ---------- a table over time: workload and usage ----------
   Name and total stay on the left, the periods on top and the totals at the bottom; only what is in sight is drawn.
   { ps, rows, say, corner, label, cw, rh, nw, tw, head(row, id) → HTML, total(row) → HTML, cell(row, k) → { html, cls, say, a }, foot }. */
let GD = null, gridAt = { workload: [0, 2], usage: [0, 2] };
const GH = 34; // the header
const periodSay = (unit, [a], long) => unit === 'day' ? `${wdName(wdOf(a))} ${mmdd(a)}` : unit === 'week' ? long ? T('week of {0}', nice(a)) : mmdd(a) : unit === 'month' ? FMT.month.format(dateOf(a)) : unitLabel(unit, a, true);
function gridHtml(o, full) {
  const side = o.nw + o.tw, W = side + o.ps.length * o.cw, tops = topsOf(o.rows.map(r => r.h || o.rh)); Object.assign(o, { side, W, tops });
  if (!full) GD = o;
  const foot = o.foot ? `<div class="g-f" role="row" style="height:${o.fh || 30}px"><div class="g-s"><div class="g-n" role="rowheader">${o.foot.name}</div>${o.tw ? `<div class="g-tt" role="gridcell">${o.foot.total}</div>` : ''}</div><div class="g-x">${full ? gridCells(o, o.foot, -1, 0, W) : ''}</div></div>` : '';
  return `<div class="view g ${o.cls || o.id}" data-v="${o.id === 'usage' ? 'usage' : 'resources'}">${o.say ? `<p class="g-say">${o.say}</p>` : ''}<div class="g-in" role="grid" aria-label="${esc(o.label)}" aria-rowcount="${o.rows.length + 1}" aria-colcount="${o.ps.length + 2}" style="width:${W}px;--side:${side}px;--nw:${o.nw}px;--tw:${o.tw}px;--cw:${o.cw}px">
    <div class="g-h" role="row"><div class="g-s"><div class="g-n" role="columnheader">${o.corner}</div>${o.tw ? `<div class="g-tt" role="columnheader">${T('Total')}</div>` : ''}</div><div class="g-x">${full ? gridHead(o, 0, W) : ''}</div></div>
    <div class="g-b" role="rowgroup" style="height:${tops.at(-1)}px">${full ? o.rows.map((_, i) => gridRow(o, i, 0, W)).join('') : ''}</div>${foot}</div></div>`;
}
const colsIn = (o, a, b) => [Math.max(0, Math.floor(a / o.cw)), Math.min(o.ps.length, Math.ceil(b / o.cw))];
function gridHead(o, a, b) { let h = ''; const [x, y] = colsIn(o, a, b), td = todayOff(); for (let k = x; k < y; k++) h += `<div role="columnheader" class="${o.ps[k][0] <= td && td < o.ps[k][1] ? 'now' : ''}" style="left:${k * o.cw}px">${esc(periodSay(o.unit, o.ps[k]))}</div>`; return h; }
function gridCells(o, row, i, a, b) {
  let h = ''; const [x, y] = colsIn(o, a, b), at = gridAt[o.id];
  for (let k = x; k < y; k++) { const c = o.cell(row, k); h += `<div role="gridcell" class="gc ${c.cls || ''}"${i < 0 ? '' : ` id="g-${i}-${k + 2}" tabindex="${at[0] === i && at[1] === k + 2 ? 0 : -1}"`} style="left:${k * o.cw}px${c.a != null ? `;--a:${c.a.toFixed(2)}` : ''}"${c.say ? ` aria-label="${esc(c.say.replace(/\n/g, ', '))}" data-hint="${esc(c.say)}"` : ''}>${c.html}</div>`; }
  return h;
}
function gridRow(o, i, a, b) {
  const row = o.rows[i], at = gridAt[o.id], tab = c => `id="g-${i}-${c}" tabindex="${at[0] === i && at[1] === c ? 0 : -1}"`;
  return `<div class="g-r ${row.cls || row.kind}" role="row" aria-rowindex="${i + 2}" style="top:${o.tops[i]}px;height:${row.h || o.rh}px"><div class="g-s"><div class="g-n" role="rowheader" ${tab(0)}>${o.head(row, i)}</div>${o.tw ? `<div class="g-tt" role="gridcell" ${tab(1)}>${o.total(row)}</div>` : ''}</div><div class="g-x">${gridCells(o, row, i, a, b)}</div></div>`;
}
let gridSeen = {}; // the place each table was opened at the first time
function tableMounted(v) {
  const o = GD, body = $('.g-b', v); if (!body) return; const key = `${o.id}|${o.unit}|${D.path}`, say = $('.g-say', v)?.offsetHeight || 0, tr = gridAt[o.id];
  tr[0] = Math.max(0, Math.min(o.rows.length - 1, tr[0]));
  if (gridSeen[o.id] !== key) { gridSeen[o.id] = key; const t = Math.max(0, refDay()), k = o.ps.findIndex(([a, b]) => a <= t && t < b); v.scrollLeft = k > 2 ? (k - 1) * o.cw : 0; tr[1] = Math.max(0, k) + 2; }
  o.y = GH + say;
  virtual(v, { body, y: o.y, tops: o.tops, row: (i, a, b) => gridRow(o, i, a, b), across: (a, b) => { $('.g-h .g-x', v).innerHTML = gridHead(o, a, b); const f = $('.g-f .g-x', v); if (f) f.innerHTML = gridCells(o, o.foot, -1, a, b); } });
  v.addEventListener('focusin', e => { const c = /^g-(\d+)-(\d+)$/.exec(e.target.id || ''); if (!c) return; $$('.g-b [tabindex="0"]', v).forEach(x => { x.tabIndex = -1; }); e.target.tabIndex = 0; gridAt[o.id] = [+c[1], +c[2]]; });
  v.addEventListener('click', e => { if (suppressClick || e.target.closest('button,[data-act]')) return; const c = /^g-(\d+)-(\d+)$/.exec(e.target.closest('[id^="g-"]')?.id || ''); if (c) { e.stopPropagation(); closeMenu(); o.pick(o.rows[+c[1]], +c[2], e.target.closest('[id^="g-"]'), false); } });
  v.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && /^g-\d+-\d+$/.test(e.target.id)) { e.preventDefault(); e.stopPropagation(); const [, i, c] = e.target.id.split('-').map(Number); o.pick(o.rows[i], c, e.target, true); } });
}
function gridGo(i, c) {
  const v = $('.view.g'), o = GD; if (!v || !o?.rows.length) return;
  i = Math.max(0, Math.min(o.rows.length - 1, i)); c = Math.max(0, Math.min(o.ps.length + 1, c)); if (!o.tw && c === 1) c = gridAt[o.id][1] > 1 ? 0 : 2;
  gridAt[o.id] = [i, c]; const x = (c - 2) * o.cw, y = o.y + o.tops[i];
  reveal(v, c > 1 ? x : null, x + o.cw, y, y + (o.rows[i].h || o.rh), o.side, GH, o.foot ? o.fh || 30 : 0); VW.paint(); document.getElementById(`g-${i}-${c}`)?.focus({ preventScroll: true });
}
function gridStep(dir) {
  const o = GD, [i, c] = gridAt[o.id]; if (!document.activeElement?.closest?.('.g-b')) return gridGo(i, c);
  const page = Math.max(1, Math.floor(($('.view.g').clientHeight - 100) / o.rh)), to = { ArrowUp: [i - 1, c], ArrowDown: [i + 1, c], ArrowLeft: [i, c - 1], ArrowRight: [i, c + 1], Home: [i, 0], End: [i, o.ps.length + 1], PageUp: [i - page, c], PageDown: [i + page, c] }[dir]; gridGo(...to);
}

/* ---------- workload ---------- */
/** What each person has booked per period: { m, o, cap, over, days } as arrays. */
function loadOf(name, ps) {
  const r = resOf(name), n = ps.length, x = { m: new Float64Array(n), o: new Float64Array(n), cap: new Float64Array(n), over: new Float64Array(n), days: new Float64Array(n) }, days = pdays(name);
  for (let k = 0; k < n; k++) for (let d = ps[k][0]; d < ps[k][1]; d++) { x.cap[k] += capAt(r, d); const y = days.get(d); if (y) { x.m[k] += y.m; x.o[k] += y.o; if (y.over) { x.over[k] += overMins(r, d, y); x.days[k]++; } } }
  return x;
}
const addUp = list => { const n = list[0].m.length, out = {}; for (const f of ['m', 'o', 'cap', 'over', 'days']) { out[f] = new Float64Array(n); for (const x of list) for (let k = 0; k < n; k++) out[f][k] += x[f][k]; } return out; };
const total = a => a.reduce((x, y) => x + y, 0), namesSay = (l, n = 3) => l.slice(0, n).join(', ') + (l.length > n ? ' ' + T('and {0} more', l.length - n) : '');
function loadHtml(full) {
  const unit = useUnit(), ps = periods(unit, 5000), phone = isPhone(), by = new Map(workers().map(r => [r.name, loadOf(r.name, ps)])), rows = pplRows().map(row => ({ ...row, v: row.kind === 'team' ? addUp(row.all.map(r => by.get(r.name))) : by.get(row.r.name) }));
  const shown = [...new Set(rows.flatMap(x => x.kind === 'team' ? x.all : [x.r]))]; if (!shown.length) return `<div class="view" data-v="resources"><div class="pempty">${ic('search')}<p>${T('Nobody matches the filter or the search.')}</p><button class="btn" data-act="clear-filters">${T('Show all')}</button></div></div>`;
  const all = addUp(shown.map(r => by.get(r.name))), over = shown.filter(r => pstat(r.name).over), m = shown.reduce((s, r) => s + pstat(r.name).m + pstat(r.name).o, 0), cap = shown.reduce((s, r) => s + pstat(r.name).cap, 0), idle = shown.filter(r => !pstat(r.name).m && !pstat(r.name).o);
  const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '—';
  const say = `${T('{0} booked of {1} available until {2}: {3}.', `<b>${hrs(m)}</b>`, hrs(cap), esc(nice(Math.max(0, finishDay()))), `<b>${pct(m, cap)}</b>`)} ${over.length ? `<span class="bad">${over.length === 1 ? plural(pstat(over[0].name).over, '{1} is over-booked on 1 day.', '{1} is over-booked on {0} days.', esc(over[0].name)) : T('Over-booked: {0}.', esc(namesSay(over.map(r => r.name))))}</span>` : T('Nobody is over-booked.')}${idle.length && idle.length < shown.length ? ' ' + T('No work assigned: {0}.', esc(namesSay(idle.map(r => r.name)))) : ''}`;
  const cell = (row, k) => {
    const x = row.v, m = x.m[k] + x.o[k], cap = x.cap[k], over = x.days[k] > 0, who = row.kind === 'person' ? row.r.name : row.name, said = `${who || T('The team')} · ${periodSay(unit, ps[k], true)}\n${m || cap ? T('{0} booked of {1}', hrs(m), hrs(cap)) : T('Doesn\'t work on those dates')}${over ? '\n' + (row.kind === 'person' ? overWords(x.over[k]) : T('{0} over', hrs(x.over[k]))) : ''}${x.o[k] ? '\n' + T('{0} of it in other projects', hrs(x.o[k])) : ''}`;
    const few = unit === 'day' ? FMT.num.format(m / 60) : hrs(m);
    return { say: said, a: Math.min(1, cap ? m / cap : m ? 1 : 0), cls: (over ? 'over' : !m ? cap ? 'free' : 'away' : 'has') + (x.o[k] ? ' ext' : ''), html: m ? `<b>${few}</b><small>${over ? row.kind === 'person' ? unit === 'day' && x.over[k] >= 15 ? '+' + hrs(x.over[k]) : overWords(x.over[k]) : T('{0} over', hrs(x.over[k])) : unit === 'day' ? '' : T('of {0}', hrs(cap))}</small>` : cap ? `<small>${unit === 'day' ? '' : T('{0} available', hrs(cap))}</small>` : `<small>${unit === 'day' ? '' : T('not working')}</small>` };
  };
  return gridHtml({
    id: 'workload', unit, ps, rows, say, label: T('Workload: hours booked per person'), corner: T('Person'), cw: unit === 'day' ? 50 : 78, rh: 46, nw: phone ? 132 : 212, tw: phone ? 0 : 84, cell, fh: 40,
    head: (row, i) => row.kind === 'team' ? teamBtn(row, 'gt-' + i) : whoBtn(row, 'gw-' + i),
    total: row => { const s = row.kind === 'team' ? row.all.reduce((a, r) => { const p = pstat(r.name); return { m: a.m + p.m + p.o, cap: a.cap + p.cap }; }, { m: 0, cap: 0 }) : { m: pstat(row.r.name).m + pstat(row.r.name).o, cap: pstat(row.r.name).cap }; return `<b>${hrs(s.m)}</b><small>${pct(s.m, s.cap)}</small>`; },
    foot: { kind: 'total', v: all, name: T('Everyone'), total: `<b>${hrs(m)}</b><small>${pct(m, cap)}</small>` },
    pick: (row, c, el, byKey) => { if (row.kind === 'team') return act('ppl-team:' + row.key); if (c < 2) return act('res-hours', { dataset: { name: row.r.name } }); openCell(row.r.name, ps[c - 2][0], ps[c - 2][1] - 1, el, byKey); },
  }, full);
}

/* ---------- usage ---------- */
const useMode = () => ({ task: 'task', chart: 'chart' })[store('usageMode')] || 'person', useWhat = () => ({ cost: 'cost', pct: 'pct' })[store('usageWhat')] || 'hours';
let useOpen = null;
const openPeople = () => { if (useOpen?.of !== D.path) useOpen = { of: D.path, set: new Set(workers().length <= 8 ? workers().map(r => r.name) : []) }; return useOpen.set; };
registerAction('use-what', el => { store('usageWhat', el.dataset.v); render(); });
registerAction('use-open', (el, arg) => { const s = openPeople(); s.has(arg) ? s.delete(arg) : s.add(arg); render(); });
registerAction('use-all', () => { const s = openPeople(), all = workers(); if (useMode() === 'task') { const sums = D.tasks.filter(t => t.summary).map(t => t.id); collapsed = new Set(sums.every(i => !collapsed.has(i)) ? sums : []); store('collapsed:' + D.path, JSON.stringify([...collapsed])); } else if (all.every(r => s.has(r.name))) s.clear(); else all.forEach(r => s.add(r.name)); render(); });
function usageToolbar() {
  const mode = useMode(), chart = mode === 'chart';
  return tbSeg('usage-mode', [['person', T('By person')], ['task', T('By task')], ['chart', T('Workload chart')]], mode, T('Show'), 1) + tbSep() + tbUndo(5) + tbSep()
    + (chart ? '' : tbSeg('use-what', [['hours', T('Hours')], ['cost', T('Cost')], ['pct', '%', mode === 'person' ? T('Percentage of their available hours') : T('Percentage of the task')]], useWhat(), T('Values'), 2)) + tbSeg('usage-period', UNITS(), useUnit(), T('Period'), 3) + tbGrow()
    + (chart ? '' : tbBtn({ act: 'use-all', icon: 'tree', label: T('Open or close every row'), p: 7 }) + tbBtn({ act: 'use-copy', icon: 'copy', label: T('Copy the table to paste in a spreadsheet'), text: T('Copy'), keys: 'Ctrl+C', p: 4 }) + tbBtn({ act: 'use-csv', icon: 'export', label: T('Download as CSV'), text: 'CSV', p: 5 }));
}
const rateOn = (r, d) => { let v = r.rate; for (const [day, x] of r.rates || []) if (day <= d) v = x; return v; };
/** What a person costs on a task day by day: their hours, plus each use and the overtime when the resource says it counts. */
function costDays(r, t, days) {
  const base = days.map(([d, m]) => [d, m / 60 * rateOn(r, d)]), first = days[0]?.[0] ?? sDay(t), last = days.at(-1)?.[0] ?? fDay(t), sum = base.reduce((s, x) => s + x[1], 0), extra = r.overtime * t.ot / 60;
  if (r.accrue === 'start' || r.accrue === 'end') return [[r.accrue === 'start' ? first : last, sum + extra + r.perUse]];
  const n = Math.max(1, days.reduce((s, x) => s + x[1], 0)), out = base.map(([d, c], k) => [d, c + extra * days[k][1] / n]);
  if (!out.length) return [[first, extra + r.perUse]]; out[0][1] += r.perUse; return out;
}
let UT = null; // the usage table on the page, for copying it
function usageHtml(full) {
  if (!needUsage()) return `<div class="view" data-v="usage"><div class="empty">${T('Calculating the hours…')}</div></div>`;
  const mode = useMode(), what = useWhat(), unit = useUnit(), ps = periods(unit, 5000), phone = isPhone(), n = ps.length, zero = () => new Float64Array(n), P = pdata();
  const add = (a, b) => { for (let k = 0; k < n; k++) a[k] += b[k]; return a; }, put = days => Float64Array.from(bucket(days, ps)), rows = [], money_ = what === 'cost' && mode !== 'chart';
  if (mode === 'chart') return chartHtml(ps, unit, full);
  const all = zero(), capAll = zero(); let loose = 0; // the hours nobody has yet: counted by task, not by person
  if (mode === 'person') {
    const make = r => {
      const by = hoursBy(r.name), v = zero(), cap = loadOf(r.name, ps), kids = [];
      for (const { t } of tasksOf(r.name)) { const h = by.get(t.id) || []; if (!h.length && !(money_ && t.edur)) continue; const x = put(money_ ? costDays(r, t, h) : h); add(v, x); kids.push({ kind: 'task', t, v: x, cap: cap.cap, name: t.name }); }
      return { kind: 'person', r, v, cap: cap.cap, over: cap.days, o: cap.o, kids, name: r.name, open: openPeople().has(r.name) };
    }, made = new Map(workers().map(r => [r.name, make(r)]));
    const put2 = row => { const x = made.get(row.r.name); rows.push({ ...row, ...x }); if (!x.open) return; for (const k of x.kids) rows.push({ ...k, depth: row.depth + 1, who: row.r.name }); if (!money_ && total(x.o)) rows.push({ kind: 'away', depth: row.depth + 1, v: x.o, cap: x.cap, name: T('In other projects: {0}', [...new Set(P.others.get(row.r.name).days.flatMap(d => d[3]))].join(', ')) }); };
    const shown = new Set();
    for (const row of pplRows()) { if (row.kind === 'person') { put2(row); shown.add(row.r.name); } else { row.all.forEach(r => shown.add(r.name)); rows.push({ ...row, v: row.all.reduce((a, r) => add(a, made.get(r.name).v), zero()), cap: row.all.reduce((a, r) => add(a, made.get(r.name).cap), zero()) }); } }
    for (const r of shown) { add(all, made.get(r).v); add(capAll, made.get(r).cap); }
    if (money_ && shown.size === workers().length) { const rest = usage.costs.reduce((a, [, d]) => add(a, put(d)), zero()); for (let k = 0; k < n; k++) rest[k] -= all[k]; if (rest.some(x => Math.abs(x) > .5)) { for (let k = 0; k < n; k++) if (Math.abs(rest[k]) < .005) rest[k] = 0; rows.push({ kind: 'away', cls: 'person rest', depth: 0, v: rest, name: T('Materials and fixed costs') }); add(all, rest); } }
  } else {
    const ts = D.tasks, par = parentsOf(ts), of = new Map(money_ ? usage.costs : usage.tasks), sums = ts.map(zero), q = !!search;
    const none = new Set(P.nobody.map(x => x.t.id));
    ts.forEach((t, i) => { const d = of.get(t.id); if (!d) return; const v = put(d); if (none.has(t.id) && (!q || matchesSearch(t))) loose += total(v); for (let a = i; a >= 0; a = par[a]) add(sums[a], v); if (!q || matchesSearch(t)) add(all, v); });
    let hide = Infinity;
    ts.forEach((t, i) => { if (t.level > hide) return; hide = Infinity; if (t.summary && collapsed.has(t.id) && !q) hide = t.level; if (sums[i].some(Boolean) && matchesSearch(t)) rows.push({ kind: t.summary ? 'phase' : 'task', t, depth: q ? 0 : t.level, v: sums[i], own: total(sums[i]), name: t.name, open: !collapsed.has(t.id) }); });
  }
  if (!rows.length) return `<div class="view" data-v="usage"><div class="pempty">${ic('usage')}<p>${search ? T('Nothing matches the search.') : mode === 'person' ? T('Assign tasks to people to see their hours here.') : T('Tasks with people or costs show up here.')}</p>${search ? `<button class="btn" data-act="clear-filters">${T('Show all')}</button>` : `<button class="btn" data-act="view:resources">${T('Go to People')}</button>`}</div></div>`;
  const grand = total(all), base = (row, k) => mode === 'person' ? (row.cap || capAll)[k] : row.own ?? grand, val = (row, k) => what === 'pct' ? base(row, k) ? row.v[k] / base(row, k) * 100 : 0 : money_ ? row.v[k] : row.v[k] / 60;
  const sum = row => what === 'pct' ? mode === 'person' ? (c => c ? total(row.v) / c * 100 : 0)(total(row.cap || capAll)) : grand ? total(row.v) / grand * 100 : 0 : money_ ? total(row.v) : total(row.v) / 60;
  const say = x => !x || Math.abs(x) < .005 ? '' : what === 'pct' ? FMT.int.format(x) + '%' : FMT[money_ || Math.abs(x) >= 1000 ? 'int' : 'num'].format(x), unitSay = what === 'pct' ? '%' : money_ ? D.currency || '$' : 'h';
  const foot = { kind: 'total', v: all, cap: capAll, own: grand, name: mode === 'person' ? T('Everyone') : T('Total') };
  UT = { ps, unit, rows, foot, val, sum };
  const flat = !rows.some(r => r.kind !== 'task' && r.kind !== 'away');
  const words = what === 'hours' ? T('{0} of work, in hours per {1}.', `<b>${hrs(grand)}</b>`, UNIT_ONE()[unit]) + (loose ? ' ' + T('{0} of it still unassigned.', hrs(loose)) : '') : money_ ? T('{0} in all, in {1} per {2}.', `<b>${esc(money(grand))}</b>`, esc(D.currency || '$'), UNIT_ONE()[unit]) : mode === 'person' ? T('Percentage of each person\'s hours that is assigned, per {0}.', UNIT_ONE()[unit]) : T('Percentage of each task done in each {0}. The total is that share of the project.', UNIT_ONE()[unit]);
  return gridHtml({
    id: 'usage', unit, ps, rows, say: words, label: T('Usage'), corner: mode === 'person' ? T('Person and task') : T('Task'), cw: unit === 'day' ? 66 : 74, rh: 30, nw: phone ? 150 : 272, tw: phone ? 60 : 84,
    head: (row, i) => { const pad = 8 + (row.depth || 0) * 14, kids = row.kind === 'person' ? row.kids.length : row.kind === 'phase'; if (row.kind === 'team') return teamBtn(row, 'gt-' + i); return `<span class="g-nm" style="padding-left:${pad}px">${kids ? `<button class="chev${row.open ? '' : ' closed'}" tabindex="-1" id="gc-${i}" data-act="${row.kind === 'person' ? 'use-open:' + esc(row.name) : 'toggle'}"${row.t ? ` data-id="${row.t.id}"` : ''} aria-expanded="${!!row.open}" aria-label="${esc(row.open ? T('Close {0}', row.name) : T('Open {0}', row.name))}">${ic('chev-down')}</button>` : flat ? '' : '<i></i>'}<span data-hint="${esc(row.name)}">${esc(row.name)}</span></span>`; },
    total: row => say(sum(row)),
    cell: (row, k) => { const x = val(row, k), over = row.over?.[k] > 0, t = say(x); return { html: t || '<i>·</i>', cls: (t ? '' : 'z') + (over && !money_ ? ' over' : ''), say: `${row.name} · ${periodSay(unit, ps[k], true)}\n${t ? t + (what === 'pct' ? '' : ' ' + unitSay) : '0'}${over ? '\n' + plural(row.over[k], 'over-booked on 1 day', 'over-booked on {0} days') : ''}` }; },
    foot: { ...foot, total: say(sum(foot)) },
    pick: (row, c, el, byKey) => { const who = row.r?.name || row.who; if (row.kind === 'team') return act('ppl-team:' + row.key); if (row.kind === 'away') return; if (c > 1 && who) return openCell(who, ps[c - 2][0], ps[c - 2][1] - 1, el, byKey); if (row.kind === 'person') return act('use-open:' + row.name); if (row.kind === 'phase') return setCollapsed(row.t.id, row.open); plPick({ dataset: { pb: row.t.id, from: who || '' } }); inspOpen = true; render(); },
  }, full);
}
const UNIT_ONE = () => ({ day: T('day'), week: T('week'), month: T('month'), quarter: T('quarter') });
/** The hours of each person as bars, with the hours they have as a line. */
function chartHtml(ps, unit, full) {
  const rows = pplRows().map(row => { const v = row.kind === 'team' ? addUp(row.all.map(r => loadOf(r.name, ps))) : loadOf(row.r.name, ps); let top = 1; for (let k = 0; k < ps.length; k++) top = Math.max(top, v.m[k] + v.o[k], v.cap[k]); return { ...row, v, top }; });
  if (!rows.length) return `<div class="view" data-v="usage"><div class="pempty">${ic('usage')}<p>${T('Assign people to tasks to see their workload.')}</p></div></div>`;
  return gridHtml({
    id: 'usage', cls: 'usage chart', unit, ps, rows, label: T('Workload chart'), corner: T('Person'), cw: unit === 'day' ? 34 : 54, rh: 92, nw: isPhone() ? 132 : 212, tw: 0,
    say: `<span class="g-key"><i class="has"></i>${T('Booked')}</span><span class="g-key"><i class="over"></i>${T('Over-booked on some day')}</span>${D.otherLoads.length ? `<span class="g-key"><i class="ext"></i>${T('In other projects')}</span>` : ''}<span class="g-key"><i class="cap"></i>${T('Hours available')}</span>`,
    head: (row, i) => row.kind === 'team' ? teamBtn(row, 'gt-' + i) : whoBtn(row, 'gw-' + i), total: () => '',
    cell: (row, k) => { const x = row.v, p = v => (v / row.top * 100).toFixed(1), m = x.m[k] + x.o[k]; return { cls: 'bars' + (x.days[k] ? ' over' : ''), say: `${row.r?.name || row.name} · ${periodSay(unit, ps[k], true)}\n${T('{0} booked of {1}', hrs(m), hrs(x.cap[k]))}${x.days[k] ? '\n' + overWords(x.over[k]) : ''}`, html: `<span class="bx"><i class="m" style="height:${p(x.m[k])}%"></i>${x.o[k] ? `<i class="e" style="height:${p(x.o[k])}%;bottom:${p(x.m[k])}%"></i>` : ''}${x.cap[k] ? `<i class="cap" style="bottom:${p(x.cap[k])}%"></i>` : ''}</span><small>${m && unit !== 'day' ? hrs(m) : ''}</small>` }; },
    pick: (row, c, el, byKey) => { if (row.kind === 'team') return act('ppl-team:' + row.key); if (c < 2) return act('res-hours', { dataset: { name: row.r.name } }); openCell(row.r.name, ps[c - 2][0], ps[c - 2][1] - 1, el, byKey); },
  }, full);
}
/** The table as it is on the page, as lists of cells. `plain`: figures for a program (1234.5) instead of for a person. */
function usageTable(plain) {
  const { ps, unit, rows, foot, val, sum } = UT, f = x => { const v = Math.round(x * 100) / 100; return plain ? String(v) : String(v).replace('.', (1.5).toLocaleString(LOC())[1]); }, line = r => [' '.repeat((r.depth || 0) * 2) + r.name, f(sum(r)), ...ps.map((_, k) => f(val(r, k)))];
  return [[T('Name'), T('Total'), ...ps.map(p => unit === 'day' || unit === 'week' ? dateStr(p[0]) : periodSay(unit, p))], ...rows.map(line), line(foot)];
}
function copyText(text) {
  let ok = false; const put = e => { e.preventDefault(); e.stopImmediatePropagation(); e.clipboardData.setData('text/plain', text); ok = true; };
  document.addEventListener('copy', put, true); try { document.execCommand('copy'); } catch (e) {} document.removeEventListener('copy', put, true);
  return ok ? Promise.resolve(true) : navigator.clipboard ? navigator.clipboard.writeText(text).then(() => true, () => false) : Promise.resolve(false);
}
registerAction('use-copy', async () => { if (UT) toast(await copyText(usageTable().map(r => r.join('\t')).join('\n')) ? T('Copied the table. Paste it in a spreadsheet.') : T('The browser didn\'t allow copying. Download it as CSV instead.'), null); });
registerAction('use-csv', () => {
  if (!UT) return; const q = s => /[",\n]/.test(s) || /^[=+@]/.test(s) ? `"${(/^[=+@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s, blob = new Blob(['\ufeff' + usageTable(true).map(r => r.map(q).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv' }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `${cl(D.name).replace(/[\\/:*?"<>]/g, '-') || 'rplan'} - ${T('usage')}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast(T('Downloaded {0}', a.download));
});
document.addEventListener('copy', e => { if (view !== 'usage' || !UT || !document.activeElement?.closest?.('.view.g')) return; e.preventDefault(); e.stopImmediatePropagation(); e.clipboardData.setData('text/plain', usageTable().map(r => r.join('\t')).join('\n')); toast(T('Copied the table. Paste it in a spreadsheet.')); }, true);

/* ---------- list ---------- */
const costOf = p => tasksOf(p.name).reduce((s, { t, a }) => s + (p.kind === 'material' ? p.rate * a.amount + p.perUse : a.amount), 0);
const LCOLS = {
  work: () => [['name', T('Name'), 214], ['kind', T('Type'), 96], ['group', T('Team'), 130], ['rate', T('Per hour'), 76], ['capacity', T('Capacity'), 76], ['perUse', T('Per use'), 70], ['overtime', T('Overtime'), 76], ['week', T('Hours'), 138], ['off', T('Days off'), 176], ['load', T('Workload'), 210]],
  material: () => [['name', T('Name'), 214], ['kind', T('Type'), 96], ['capacity', T('Unit'), 96], ['rate', T('Per unit'), 90], ['perUse', T('Per use'), 80], ['used', T('Used'), 120], ['cost', T('Cost'), 110]],
  cost: () => [['name', T('Name'), 214], ['kind', T('Type'), 96], ['used', T('Tasks'), 120], ['cost', T('Cost'), 110]],
};
const KINDS = () => [['work', T('Person')], ['material', T('Material')], ['cost', T('Cost')]];
function listCell(p, c, label, r, k) {
  const nm = esc(p.name), lock = p.pooled ? ' disabled' : '', at = `data-res="${c}" data-name="${nm}" data-lr="${r}" data-lc="${k}" aria-label="${esc(`${label}, ${p.name}`)}"${lock}`, field = (v, ph = '', x = '') => `<input ${at} value="${esc(v)}" placeholder="${esc(ph)}" autocomplete="off"${x}>`;
  switch (c) {
    case 'name': return `<button class="lwho" data-act="res-hours" data-name="${nm}" tabindex="-1" aria-label="${esc(T('Open the details of {0}', p.name))}" data-hint="${esc(T('Open the details of {0}', p.name))}">${p.kind === 'work' ? avatar(p) : `<span class="av none">${ic(p.kind === 'material' ? 'material' : 'money')}</span>`}</button>${field(p.name)}${p.pooled ? `<span class="pooled" data-hint="${esc(T('Comes from the team file {0} — edit it there', D.pool || ''))}">${T('shared')}</span>` : ''}`;
    case 'kind': return `<select ${at}>${KINDS().map(([v, l]) => `<option value="${v}"${p.kind === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    case 'group': return field(p.group, '—', ' list="dl-teams"');
    case 'rate': return field(p.rate ? num(p.rate) : '', '0', ' inputmode="decimal"');
    case 'capacity': return p.kind === 'work' ? field(p.capacity + '%', '100%') : field(p.unit, T('bags, m²…'));
    case 'perUse': case 'overtime': return field(p[c] ? num(p[c]) : '', '—', ' inputmode="decimal"');
    case 'off': return field(p.off.map(([a, b]) => rangeStr(a, b)).join(', '), '2026-12-24..2026-12-31');
    case 'week': return `<button class="lbtn" data-act="res-hours" data-name="${nm}" tabindex="-1">${esc(weekSummary(p.week))}</button>`;
    case 'load': { const s = pstat(p.name); return `<span class="lro"><b>${s.m ? hrs(s.m) : ''}</b> ${s.m ? esc(money(pdata().loads.get(p.name)?.cost)) : ''}<small class="${s.over ? 'bad' : ''}">${esc(pwords(p.name))}</small></span>`; }
    case 'used': return `<span class="lro">${p.kind === 'material' ? `${FMT.num.format(tasksOf(p.name).reduce((a, x) => a + x.a.amount, 0))} ${esc(p.unit)}` : plural(tasksOf(p.name).length, '1 task', '{0} tasks')}</span>`;
    default: return `<span class="lro">${esc(money(costOf(p)))}</span>`;
  }
}
let LROWS = []; // the rows of the list: each one's HTML, written when it comes into sight
function listHtml(full) {
  if (!full) LROWS = [];
  const q = norm(search).trim(), groups = [...new Set(D.resources.map(r => r.group).filter(Boolean))], phone = isPhone(); let r = 0;
  const sect = (kind, title, hint) => {
    const cols = LCOLS[kind](), tmpl = cols.map(c => c[2] + 'px').join(' ') + ' 36px', W = cols.reduce((s, c) => s + c[2], 36), rows = kind === 'work' ? pplRows() : D.resources.filter(p => p.kind === kind && (!q || norm(p.name).includes(q))).map(p => ({ kind: 'person', r: p, depth: 0 }));
    const line = row => {
      if (row.kind === 'team') return `<div class="lr team" style="width:${W}px">${teamBtn(row, 'lt-' + esc(row.key))}</div>`;
      const p = row.r;
      if (phone) return `<button class="lcard" data-act="res-hours" data-name="${esc(p.name)}" id="lc-${D.resources.indexOf(p)}">${kind === 'work' ? avatar(p) : `<span class="av none">${ic(kind === 'material' ? 'material' : 'money')}</span>`}<span><b>${esc(p.name)}</b><small class="${kind === 'work' && pstat(p.name).over ? 'bad' : ''}">${esc(kind === 'work' ? [p.group && !pplGrouped() ? p.group : '', pwords(p.name)].filter(Boolean).join(' · ') : `${kind === 'material' ? FMT.num.format(tasksOf(p.name).reduce((a, x) => a + x.a.amount, 0)) + ' ' + p.unit + ' · ' : ''}${money(costOf(p))}`)}</small></span>${ic('chev-right')}</button>`;
      const n = r++, html = () => `<div class="lr" role="row" style="--cols:${tmpl};width:${W}px">${cols.map(([c, l], k) => `<div role="gridcell" class="lc-${c}">${listCell(p, c, l, n, k)}</div>`).join('')}<div>${p.pooled ? '' : `<button class="del" data-act="res-rm" data-name="${esc(p.name)}" tabindex="-1" aria-label="${esc(T('Remove {0}', p.name))}" data-hint="${esc(T('Remove {0}', p.name))}">${ic('trash')}</button>`}</div></div>`;
      if (full) return html();
      LROWS.push(html); return `<div class="lr" data-wait="${n}" style="width:${W}px"></div>`;
    };
    const none = !rows.length && !q ? `<p class="lnone">${hint}</p>` : '';
    return `<section class="ls k-${kind}" aria-label="${esc(title)}"><h3>${esc(title)}${rows.length ? ` <small>${rows.filter(x => x.kind === 'person').length || ''}</small>` : ''}</h3>${rows.length && !phone ? `<div class="lh" role="row" style="--cols:${tmpl};width:${W}px">${cols.map(([c, l]) => `<div role="columnheader" class="lc-${c}">${esc(l)}</div>`).join('')}<div></div></div>` : ''}${rows.map(line).join('')}${none}<div class="ladd">${ic('plus')}${addField(kind, 'ppl-add-' + kind)}</div></section>`;
  };
  return `<div class="view pp" data-v="resources"><datalist id="dl-teams">${groups.map(g => `<option value="${esc(g)}">`).join('')}</datalist>${sect('work', T('People'), T('Nobody yet. Type names below, or in the Who column of a task.'))}${sect('material', T('Materials'), T('Things that are consumed, like cement or paint: they have a price per unit, and each task says how much it uses.'))}${sect('cost', T('Costs'), T('Expenses that aren\'t measured in hours, like travel or permits: each task says the amount.'))}</div>`;
}
function listMounted(v) {
  let wait = $$('[data-wait]', v);
  const fill = el => { el.outerHTML = LROWS[+el.dataset.wait](); };
  // A row is as high empty as full, so filling some doesn't move the others.
  const show = () => {
    if (!wait.length) return;
    const z = Z(), box = v.getBoundingClientRect(), near = new Set(wait.filter(el => { const y = el.getBoundingClientRect().top; return y > box.top - 400 * z && y < box.bottom + 400 * z; }));
    near.forEach(fill); wait = wait.filter(el => !near.has(el));
  };
  let raf = 0; show(); v.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; show(); }); }, { passive: true });
  const row = r => { const el = v.querySelector(`[data-wait="${r}"]`); if (el) { fill(el); wait = wait.filter(x => x !== el); } return r >= 0 && r < LROWS.length; };
  const at = (r, c) => row(r) && v.querySelector(`[data-lr="${r}"][data-lc="${c}"]:not(:disabled)`), pick = el => { el.focus(); if (el.select) el.select(); };
  /** The next cell that can be edited in a direction. */
  const next = (el, dr, dc) => { let r = +el.dataset.lr, c = +el.dataset.lc; for (let n = 0; n < 400; n++) { r += dr; c += dc; if (r < 0 || c < 0 || c > 12) return null; const x = at(r, c); if (x) return x; if (r >= LROWS.length) return null; } return null; };
  v.addEventListener('focusin', e => { if (e.target.matches('[data-lr]') && e.target.select) setTimeout(() => { if (document.activeElement === e.target && !e.target._mouse) e.target.select(); }, 0); });
  v.addEventListener('keydown', e => {
    const el = e.target; if (!el.matches('[data-lr]')) return; const mod = e.ctrlKey || e.metaKey, text = el.tagName === 'INPUT', all = text && el.selectionStart === 0 && el.selectionEnd === el.value.length;
    const go = x => { e.preventDefault(); if (x) pick(x); };
    if (e.key === 'Enter') return go(next(el, e.shiftKey ? -1 : 1, 0) || (el.blur(), null));
    if (text && e.key === 'ArrowDown' && !e.altKey) return go(next(el, 1, 0)); if (text && e.key === 'ArrowUp' && !e.altKey) return go(next(el, -1, 0));
    if (e.key === 'ArrowRight' && !e.shiftKey && !mod && (!text || all || el.selectionStart === el.value.length)) return go(next(el, 0, 1));
    if (e.key === 'ArrowLeft' && !e.shiftKey && !mod && (!text || all || el.selectionEnd === 0)) return go(next(el, 0, -1));
    if (e.key === 'F2' && text) { e.preventDefault(); el.setSelectionRange(el.value.length, el.value.length); }
    else if (e.key === 'Escape') { e.preventDefault(); if (text && el.value !== el.defaultValue) { el.value = el.defaultValue; el.select(); } else el.blur(); }
    else if (mod && e.key.toLowerCase() === 'z' && (!text || el.value === el.defaultValue)) { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
    else if (mod && e.key.toLowerCase() === 'd') { const up = next(el, -1, 0); e.preventDefault(); if (up && el.dataset.res !== 'name' && up.value !== el.value) { el.value = up.value; el.dispatchEvent(new Event('change', { bubbles: true })); } }
  });
  // A block from a spreadsheet fills the cells from here on; below the last person it adds people.
  v.addEventListener('paste', e => {
    const el = e.target, txt = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n$/, ''); if (!el.matches('[data-lr]') || !/[\t\n]/.test(txt)) return; e.preventDefault();
    const r0 = +el.dataset.lr, c0 = +el.dataset.lc, extra = [], sets = [];
    txt.split('\n').forEach((l, i) => { const cells = l.split('\t'), any = r0 + i < LROWS.length; if (!any) { if (el.dataset.res === 'name') extra.push(l); return; } cells.forEach((x, k) => { const f = at(r0 + i, c0 + k); if (f) sets.push([f.dataset.name, f.dataset.res, x.trim()]); }); });
    sets.sort((a, b) => (a[1] === 'name') - (b[1] === 'name')); el.value = el.defaultValue;
    Promise.resolve(sets.length ? commit(m => { for (const [n, f, x] of sets) if (x || f !== 'name') resSet(m, n, f, x); }, plural(sets.length, 'Pasted 1 cell', 'Pasted {0} cells')) : true).then(ok => { if (ok && extra.length) addPeople(extra.join('\n') + '\n'); });
  });
}

/* ---------- the team as a tree ---------- */
/* The team as a tree: groups (Engineering/Backend) and the people in them. */
function rbsView() {
  const loads = new Map(D.loads.map(l => [l.name, l]));
  const root = { name: D.name, kids: new Map(), people: [] };
  for (const r of D.resources) {
    let n = root;
    for (const g of (r.group || '').split(/[\/.]/).map(x => x.trim()).filter(Boolean)) { if (!n.kids.has(g)) n.kids.set(g, { name: g, kids: new Map(), people: [] }); n = n.kids.get(g); }
    n.people.push(r);
  }
  const NW = 170, GAP = 18, LH = 104, nodes = [], edges = [];
  let cursor = 30, maxDepth = 0;
  const place = (n, depth, path) => {
    maxDepth = Math.max(maxDepth, depth);
    const items = [...[...n.kids.values()].map(k => ({ group: k })), ...n.people.map(p => ({ person: p }))];
    let x;
    const xs = items.map(it => {
      if (it.group) return place(it.group, depth + 1, path.concat(it.group.name));
      const px = cursor; cursor += NW + GAP; maxDepth = Math.max(maxDepth, depth + 1);
      nodes.push({ x: px, y: 20 + (depth + 1) * LH, person: it.person, depth: depth + 1 });
      return px;
    });
    if (!xs.length) { x = cursor; cursor += NW + GAP; } else x = (xs[0] + xs[xs.length - 1]) / 2;
    xs.forEach(cx => edges.push([x, 20 + depth * LH, cx, 20 + (depth + 1) * LH, depth]));
    const all = []; const walk = g => { all.push(...g.people); g.kids.forEach(walk); }; walk(n);
    nodes.push({ x, y: 20 + depth * LH, group: n, depth, all });
    return x;
  };
  place(root, 0, []);
  const W = cursor + 40, H = 20 + (maxDepth + 1) * LH + 20;
  const html = nodes.map(nd => {
    if (nd.person) {
      const p = nd.person, l = loads.get(p.name), work = p.kind === 'work';
      return `<div class="wnode lv${nd.depth % LEVEL_COLORS} ${l?.over ? 'c' : ''}" style="left:${nd.x}px;top:${nd.y}px" data-act="res-hours" data-name="${esc(p.name)}" title="${esc(p.email || p.name)}">
        <small class="wnum">${esc(p.initials || p.name.slice(0, 2).toUpperCase())} · ${work ? T('Person') : p.kind === 'material' ? T('Material') : T('Cost')}</small><b>${esc(p.name)}</b>
        <small>${work && l ? fmtHours(l.work) + ' · ' + plural(l.tasks, '1 task', '{0} tasks') : ''}</small><small>${l ? money(l.cost) : ''}${l?.over ? ` · <span class="bad">${plural(l.over, '1 day over', '{0} days over')}</span>` : ''}</small></div>`;
    }
    const g = nd.group, ls = nd.all.map(p => loads.get(p.name)).filter(Boolean);
    return `<div class="wnode s ${nd.depth ? 'lv' + (nd.depth % LEVEL_COLORS) : ''}" style="left:${nd.x}px;top:${nd.y}px"><small class="wnum">${nd.depth ? T('Team') : T('Everyone')}</small><b>${esc(g.name)}</b>
      <small>${plural(nd.all.filter(p => p.kind === 'work').length, '1 person', '{0} people')} · ${fmtHours(ls.reduce((a, l) => a + l.work, 0))}</small><small>${money(ls.reduce((a, l) => a + l.cost, 0))}</small></div>`;
  }).join('');
  const lines = edges.map(([x1, y1, x2, y2, d]) => { const my = (y1 + 78 + y2) / 2; return `<path class="wedge lv${(d + 1) % LEVEL_COLORS}" d="M${x1 + NW / 2},${y1 + 78} V${my} H${x2 + NW / 2} V${y2}"/>`; }).join('');
  const hint = D.resources.some(r => r.group) ? '' : `<p class="g-say">${T('Set each person\'s team in their details to build this tree, e.g. Engineering/Backend.')}</p>`;
  return `<div class="view" data-v="resources">${hint}<div class="net" style="width:${W}px;height:${H}px"><svg width="${W}" height="${H}" style="position:absolute;left:0;top:0">${lines}</svg>${html}</div></div>`;
}

/* ---------- a person's page ---------- */
const ppRow = (label, body, hint = '') => `<label class="fl"${hint ? ` data-hint="${esc(hint)}"` : ''}>${label}${body}</label>`;
let ppCal = null; // { name, m: the month shown, d: the day with the keyboard }
/** Adds or removes days off of a person, joining ranges that touch. */
function setOff(r, a, b, on) {
  let l = r.off.flatMap(([x, y]) => y < a || x > b ? [[x, y]] : [...(x < a ? [[x, a - 1]] : []), ...(y > b ? [[b + 1, y]] : [])]);
  if (on) l.push([a, b]);
  l.sort((x, y) => x[0] - y[0]); r.off = [];
  for (const x of l) { const p = r.off.at(-1); if (p && x[0] <= p[1] + 1) p[1] = Math.max(p[1], x[1]); else r.off.push(x); }
}
const dayRange = (a, b) => a === b ? nice(a) : `${nice(a)} – ${nice(b)}`;
const markOff = (name, a, b, on) => commit(m => setOff(ensureRes(m, name), a, b, on), on ? T('Days off for {0}: {1}', name, dayRange(a, b)) : T('{0} works again: {1}', name, dayRange(a, b)));
function ppMonths(r, lock) {
  if (ppCal?.name !== r.name) { const d = Math.max(0, refDay()); ppCal = { name: r.name, m: unitStart('month', d), d }; }
  const days = pdays(r.name), td = todayOff();
  const month = first => {
    const end = unitNext('month', first), lead = ORDER.indexOf(wdOf(first)); let h = '';
    for (let d = first; d < end; d++) {
      const own = offThat(r, d), works = capAt(r, d) > 0, x = days.get(d), said = [niceY(d), own ? T('not working') : !works ? EXC.get(d)?.name || T('Doesn\'t work on those dates') : '', x ? x.over ? T('over-booked') : T('{0} booked', hrs(x.m + x.o)) : ''].filter(Boolean).join(', ');
      h += `<button data-pday="${d}" class="${own ? 'own' : works ? x ? x.over ? 'over' : 'busy' : '' : 'we'}${d === td ? ' today' : ''}"${d === first && lead ? ` style="grid-column:${lead + 1}"` : ''} tabindex="${d === ppCal.d ? 0 : -1}" aria-pressed="${own}" aria-label="${esc(said)}" data-hint="${esc(said)}"${lock ? ' disabled' : ''}>${dateOf(d).getUTCDate()}</button>`;
    }
    return `<div class="pp-m"><h6>${esc(FMT.month.format(dateOf(first)))}</h6><div class="pp-g">${ORDER.map(i => `<span aria-hidden="true">${esc(wdName(i).slice(0, 2))}</span>`).join('')}${h}</div></div>`;
  };
  if (ppCal.d < ppCal.m || ppCal.d >= unitNext('month', unitNext('month', ppCal.m))) ppCal.d = ppCal.m;
  return `<div class="pp-cal">${month(ppCal.m)}${month(unitNext('month', ppCal.m))}</div>`;
}
registerAction('pp-month', (el, arg) => { ppCal.m = +arg > 0 ? unitNext('month', ppCal.m) : unitStart('month', ppCal.m - 1); ppCal.d = ppCal.m; renderDialog(); });
registerAction('pp-off', (el, arg) => { const [a, b] = arg.split('/').map(Number); markOff(dlgArg, a, b, false); });
registerAction('pp-task', el => { closeDialog(); inspOpen = true; if (!isPhone()) store('insp', '1'); plFrom = el.dataset.from || null; if (view === 'resources' || showsTasks()) { render(); if (pplPlanner()) plFocus(primary, plFrom); } else openDetails(primary); });
registerAction('pp-over', () => { const s = pstat(dlgArg), name = dlgArg; closeDialog(); store('peopleMode', 'planner'); setView('resources'); const i = PL.lanes.findIndex(l => l.row.r?.name === name), v = $('.view.pl'); if (i < 0 || !v) return; const y = PLH + PL.nh + PL.tops[i]; reveal(v, dx(s.firstOver) - 40, dx(s.firstOver) + 160, y, y + PL.lanes[i].h, PL.side, PLH + PL.nh); VW.paint(); document.getElementById(`pr-${i}-${s.firstOver}`)?.focus({ preventScroll: true }); });
registerDialog('reshours', {
  title: name => esc(name), width: 480,
  render: name => {
    const r = resOf(name); if (!r) return null;
    const nm = esc(name), work = r.kind === 'work', lock = r.pooled, at = (f, k) => `data-res="${f}" data-name="${nm}"${k !== undefined ? ` data-k="${k}"` : ''}`, field = (f, v, x = '') => `<input ${at(f)} value="${esc(v)}" autocomplete="off" ${x}>`, mine = tasksOf(name), s = work ? pstat(name) : null, cost = work ? pdata().loads.get(name)?.cost || 0 : costOf(r);
    const dated = (rows, f, unit) => rows.map(([day, v], k) => `<div class="exrow" data-cols="rate"><span class="mut">${T('From')}</span><input type="date" ${at(f + '-at', k)} value="${dateStr(day)}" aria-label="${T('From')}"><input ${at(f + '-v', k)} value="${f === 'cap' ? v + '%' : num(v)}" aria-label="${esc(unit)}"><button class="rm" data-act="${f}-rm" data-k="${k}" aria-label="${T('Remove')}">${ic('close')}</button></div>`).join('');
    const tasks = mine.map(({ t, a }) => { const days = work ? [...pdays(name)].filter(([d, x]) => x.over && x.ids.includes(t.id)).length : 0; return `<button class="pp-t" data-act="pp-task" data-task="${t.id}" data-from="${nm}"><i class="dot ${t.edur === 0 ? 'm' : t.done ? 'd' : t.crit ? 'c' : ''}"></i><span>${esc(t.name)}<small>${esc(t.edur ? `${nice(sDay(t))} – ${nice(fDay(t))}` : nice(sDay(t)))}${days ? ` · <em class="bad">${plural(days, 'over-booked on 1 day', 'over-booked on {0} days')}</em>` : ''}</small></span><b>${esc(work ? asgSay(t, a) : r.kind === 'material' ? `${FMT.num.format(a.amount)} ${r.unit}` : money(a.amount))}</b></button>`; }).join('');
    const away = work ? [...pdays(name).values()].reduce((m, x) => x.o ? m.set(x.in.join(', '), (m.get(x.in.join(', ')) || 0) + x.o) : m, new Map()) : new Map();
    const head = `<div class="pp-h">${work ? avatar(r) : `<span class="av none">${ic(r.kind === 'material' ? 'material' : 'money')}</span>`}<div class="g2">${ppRow(T('Name'), `<input data-pp="name" value="${nm}" autocomplete="off">`)}${ppRow(T('Type'), `<select ${at('kind')}>${KINDS().map(([v, l]) => `<option value="${v}"${r.kind === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}</div></div>`;
    const facts = `<div class="pp-f">${work ? `<div><b>${hrs(s.m)}</b><small>${T('of work')}</small></div>` : ''}<div><b>${mine.length}</b><small>${mine.length === 1 ? T('task') : T('tasks')}</small></div><div><b>${esc(money(cost))}</b><small>${T('cost')}</small></div>${work ? `<div class="w"><b class="${s.over ? 'bad' : ''}">${esc(pwords(name))}</b>${s.over ? `<button class="plink" data-act="pp-over">${T('Show the first one')}</button>` : ''}</div>` : ''}</div>`;
    const off = work ? `<h4>${T('Days off')}<span class="pp-nav"><button class="btn sm icon" data-act="pp-month:-1" aria-label="${T('Earlier month')}">${ic('chev-right', 'flip')}</button><button class="btn sm icon" data-act="pp-month:1" aria-label="${T('Later month')}">${ic('chev-right')}</button></span></h4>
      ${ppMonths(r, lock)}<p class="hint">${T('Click a day, or drag over several, to mark them as days off. Click again to make them working days.')}</p>
      ${r.off.length ? `<div class="pp-o">${r.off.map(([a, b]) => `<span class="chip">${esc(dayRange(a, b))}<button data-act="pp-off:${a}/${b}" aria-label="${esc(T('Make working days again: {0}', dayRange(a, b)))}">${ic('close')}</button></span>`).join('')}</div>` : ''}${ppRow(T('Type the dates'), field('off', r.off.map(([a, b]) => rangeStr(a, b)).join(', '), 'placeholder="2026-12-24..2026-12-31"'))}` : '';
    const time = work ? `<h4>${T('Hours and capacity')}</h4><div class="g2">${ppRow(T('Capacity'), field('capacity', r.capacity + '%'), T('50% is half time'))}</div>
      ${dated(r.caps, 'cap', T('Capacity'))}<button class="btn sm" data-act="cap-add">${ic('plus')}${T('New capacity from a date')}</button>
      <details${r.week ? ' open' : ''}><summary>${T('Working week')}: ${esc(weekSummary(r.week))}</summary>${weekEditor(r.week || D.week, 'rh')}${r.week ? `<div class="presets"><button class="btn sm" data-act="rh-reset">${T('Use the project hours')}</button></div>` : ''}<span class="hint">${T('Tasks with several people only run when all of them are working.')}</span></details>` : '';
    const price = r.kind === 'cost' ? '' : `<h4>${T('Cost')}</h4><div class="g2">${ppRow(work ? T('Per hour ({0})', esc(D.currency)) : T('Per unit ({0})', esc(D.currency)), field('rate', r.rate ? num(r.rate) : '', 'inputmode="decimal" placeholder="0"'))}${ppRow(T('Per use'), field('perUse', r.perUse ? num(r.perUse) : '', 'inputmode="decimal" placeholder="0"'), T('Added once for each task'))}${work ? ppRow(T('Overtime, per hour'), field('overtime', r.overtime ? num(r.overtime) : '', 'inputmode="decimal" placeholder="0"')) : ppRow(T('Unit'), field('capacity', r.unit, `placeholder="${T('bags, m²…')}"`))}
      ${ppRow(T('Cost counts'), `<select ${at('accrue')}>${[['prorated', T('as the work is done')], ['start', T('at the start')], ['end', T('at the end')]].map(([v, l]) => `<option value="${v}"${r.accrue === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}</div>${dated(r.rates, 'rate', T('Cost'))}<button class="btn sm" data-act="rate-add">${ic('plus')}${T('New rate from a date')}</button>`;
    const about = `<h4>${work ? T('Team and contact') : T('About')}</h4><div class="g2">${work ? ppRow(T('Team'), field('group', r.group, `list="dl-teams2" placeholder="${T('e.g. Engineering/Backend')}"`), T('Use / for a team inside another')) + ppRow(T('Initials'), field('initials', r.initials)) + ppRow(T('Email'), field('email', r.email, 'type="email"')) : ''}${ppRow(T('Notes'), field('note', r.note))}</div><datalist id="dl-teams2">${[...new Set(D.resources.map(x => x.group).filter(Boolean))].map(g => `<option value="${esc(g)}">`).join('')}</datalist>`;
    return `${lock ? `<div class="warnbox pp-lock">${ic('info')}<span>${T('Comes from the team file {0}, shared with other projects.', esc(D.pool || ''))}</span>${D.pool ? `<button class="btn sm" data-act="open-file" data-file="${esc(D.pool)}">${T('Edit it in that file')}</button>` : ''}</div>` : ''}
      <fieldset${lock ? ' disabled' : ''}>${head}</fieldset>${facts}
      <h4>${T('Tasks')}</h4>${tasks || `<p class="mut">${work ? T('No tasks yet. Drag one to them in the planner, or type their name in the Who column.') : T('No task uses it yet. Add it in the People section of a task.')}</p>`}${[...away].map(([p, m]) => `<div class="pp-t away">${ic('folder')}<span>${esc(p)}<small>${T('another project with the same team')}</small></span><b>${hrs(m)}</b></div>`).join('')}
      ${off}<fieldset${lock ? ' disabled' : ''}>${time}${price}${about}${lock ? '' : `<div class="pp-rm"><button class="btn danger" data-act="res-rm" data-name="${nm}">${ic('trash')}${T('Remove {0}', nm)}</button></div>`}</fieldset>`;
  },
});
/* Marking days off: press on a day and drag over more. */
let ppDrag = null;
const ppPaint = () => $$('[data-pday]').forEach(b => b.classList.toggle('mark', !!ppDrag && +b.dataset.pday >= Math.min(ppDrag.a, ppDrag.b) && +b.dataset.pday <= Math.max(ppDrag.a, ppDrag.b)));
document.addEventListener('pointerdown', e => { const b = e.button === 0 && e.target.closest?.('[data-pday]:not(:disabled)'); if (!b) return; ppDrag = { a: +b.dataset.pday, b: +b.dataset.pday, name: dlgArg, on: !offThat(resOf(dlgArg), +b.dataset.pday) }; try { b.releasePointerCapture(e.pointerId); } catch (x) {} ppPaint(); });
document.addEventListener('pointermove', e => { if (!ppDrag) return; const b = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-pday]'); if (b && +b.dataset.pday !== ppDrag.b) { ppDrag.b = +b.dataset.pday; ppPaint(); } });
document.addEventListener('pointerup', () => { const g = ppDrag; if (!g) return; ppDrag = null; ppCal.d = g.b; markOff(g.name, Math.min(g.a, g.b), Math.max(g.a, g.b), g.on); });
document.addEventListener('pointercancel', () => { ppDrag = null; ppPaint(); });
document.addEventListener('keydown', e => {
  const b = e.target.closest?.('[data-pday]'); if (!b) return; const d = +b.dataset.pday, to = { ArrowLeft: d - 1, ArrowRight: d + 1, ArrowUp: d - 7, ArrowDown: d + 7, Home: unitStart('week', d), End: unitStart('week', d) + 6 }[e.key];
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); markOff(dlgArg, d, d, !offThat(resOf(dlgArg), d)); return; }
  if (to === undefined) return; e.preventDefault(); ppCal.d = to;
  if (to < ppCal.m) ppCal.m = unitStart('month', to); else if (to >= unitNext('month', unitNext('month', ppCal.m))) ppCal.m = unitNext('month', ppCal.m);
  renderDialog(); $(`[data-pday="${to}"]`)?.focus();
}, true);

/* ---------- the people of a task, in its details ---------- */
const partSay = u => u === 100 ? T('full time') : u === 50 ? T('half time') : T('{0}% of their time', u);
const contourSay = c => ({ front: T('more at the start'), back: T('more at the end'), bell: T('more in the middle'), early: T('peak near the start'), late: T('peak near the end'), turtle: T('gradual start and end') })[c] || T('evenly');
const asgMins = (t, a) => a.work ?? (t.elapsed && resOf(a.name) ? placed(resOf(a.name), t, a).reduce((s, x) => s + x[1], 0) : t.edur * a.units / 100);
const asgSay = (t, a) => [a.units !== 100 ? a.units + '%' : '', t.edur ? hrs(asgMins(t, a)) : ''].filter(Boolean).join(' · ');
const asgOpen = new Set();
registerAction('asg-more', (el, arg) => { asgOpen.has(arg) ? asgOpen.delete(arg) : asgOpen.add(arg); inspector(); });
registerInspector({ id: 'people', order: 40, label: () => T('People, materials and costs'), when: t => !t.summary, tools: () => `<button class="btn sm" data-act="who-add">${ic('plus')}${T('Assign')}</button>`, render: t => {
  const rows = t.who.map((a, k) => {
    const r = resOf(a.name), kind = r?.kind || 'work', nm = esc(a.name), key = `${t.id}/${a.name}`, more = !!(a.delay || a.work != null || (a.contour && a.contour !== 'flat')), open = more || asgOpen.has(key); let say, warn = '';
    if (kind === 'work') {
      say = [partSay(a.units), t.edur ? hrs(asgMins(t, a)) : '', t.edur ? contourSay(a.contour) : ''].filter(Boolean).join(' · ');
      let n = 0; const from = new Set(); if (r) for (const [d, x] of pdays(a.name)) if (x.ids.includes(t.id) && x.over) { n++; if (x.o) x.in.forEach(p => from.add(p)); }
      if (n) warn = `<small class="bad">${ic('warning')}${plural(n, 'over-booked on 1 day', 'over-booked on {0} days')}${from.size ? ' · ' + esc(T('also in {0}', [...from].join(', '))) : ''}</small>`;
    } else if (kind === 'material') say = r.rate || r.perUse ? `${FMT.num.format(a.amount)} ${r.unit || T('units')} × ${D.currency}${num(r.rate)}${r.perUse ? ` + ${money(r.perUse)}` : ''} = ${money(a.amount * r.rate + r.perUse)}` : T('{0} used. Add the price in its details.', `${FMT.num.format(a.amount)} ${r.unit || T('units')}`);
    else say = T('Expense of this task that isn\'t measured in hours');
    const amt = kind === 'work' ? a.units + '%' : num(a.amount), label = kind === 'work' ? T('Share of their time') : kind === 'material' ? T('Quantity ({0})', r.unit || T('units')) : T('Amount ({0})', D.currency);
    return `<div class="asg"><button class="go" data-act="res-hours" data-name="${nm}" data-hint="${esc(T('Open the details of {0}', a.name))}">${kind === 'work' ? avatar(r || { name: a.name }) : `<span class="av none">${ic(kind === 'material' ? 'material' : 'money')}</span>`}<span><b>${nm}</b><small>${esc(say)}</small></span></button>
      <input data-insp="who-amt" data-k="${k}" value="${esc(amt)}" aria-label="${esc(`${label}, ${a.name}`)}" data-hint="${esc(label)}">${kind === 'work' ? `<button class="rm asg-m" data-act="asg-more:${esc(key)}" aria-expanded="${open}" aria-label="${esc(T('Hours and distribution of {0}', a.name))}" data-hint="${esc(T('Hours and distribution'))}"${more ? ' disabled' : ''}>${ic('chev-down')}</button>` : '<span></span>'}<button class="rm" data-act="who-rm" data-k="${k}" aria-label="${esc(T('Take {0} off this task', a.name))}">${ic('close')}</button>${warn}
      ${kind === 'work' && open ? `<div class="whomore"><label data-hint="${esc(T('Working time after the task starts before they start'))}">${T('Starts after')}<input data-insp="who-delay" data-k="${k}" value="${a.delay ? fmtDur(a.delay) : ''}" placeholder="0"></label><label data-hint="${esc(T('Their own hours on this task (their part lasts hours ÷ units)'))}">${T('Own work')}<input data-insp="who-work" data-k="${k}" value="${a.work != null ? fmtHours(a.work) : ''}" placeholder="${T('as the task')}"></label><label data-hint="${esc(T('How their hours are spread over their part'))}">${T('Distribution')}<select data-insp="who-contour" data-k="${k}">${CONTOURS.map(c => `<option value="${c}"${(a.contour || 'flat') === c ? ' selected' : ''}>${CONTOUR_LABEL()[c]}</option>`).join('')}</select></label></div>` : ''}</div>`;
  }).join('');
  const all = t.edur && !t.done ? whoFree(t, null) : [], free = all.filter(x => !x.over), sug = [...free.slice(0, 5), ...all.filter(x => x.over).slice(0, Math.max(0, 5 - free.length))], other = D.resources.filter(r => r.kind !== 'work' && !t.who.some(a => a.name === r.name)).slice(0, 4);
  return `${rows}<input id="who-new" data-pp="assign" list="dl-people" autocomplete="off" placeholder="${rows ? T('Add another person…') : T('Who does it? Type a name')}" aria-label="${T('Assign someone: type the name and press Enter')}">
    ${sug.length ? `<div class="sug" role="group" aria-label="${T('People available on those dates')}"><small>${T('On those dates')}</small>${sug.map(x => `<button class="${x.over ? 'busy' : ''}" data-act="ppl-give:${esc(x.r.name)}" data-from="" data-hint="${esc(trySay(x))}">${avatar(x.r)}<b>${esc(x.r.name)}</b><small class="${x.over ? 'bad' : 'goodc'}">${x.over ? esc(overWords(x.over)) : T('available')}</small></button>`).join('')}</div>` : ''}
    ${other.length ? `<div class="sug" role="group" aria-label="${T('Materials and costs')}"><small>${T('Materials and costs')}</small>${other.map(r => `<button data-act="ppl-use:${esc(r.name)}">${ic(r.kind === 'material' ? 'material' : 'money')}<b>${esc(r.name)}</b></button>`).join('')}</div>` : ''}
    <div class="g2"><label class="fl">${T('Overtime per person')}<input data-insp="ot" value="${t.ot ? fmtHours(t.ot) : ''}" placeholder="0h"></label><div class="ro2"><span>${T('Work')}</span><b>${fmtHours(t.workT)}</b></div></div>`;
} });
const assignTo = (id, list) => commit(m => { const x = mt(m, id); if (!x) return false; const before = unitsSum(x); let n = 0; for (const a of list) if (!x.who.some(y => y.name === a.name)) { x.who.push(a); n++; } if (!n) throw new Error(T('{0} is already assigned', list.map(a => a.name).join(', '))); keepDuration(x, before); }, T('“{0}” is assigned to {1}', task(id).name, list.map(a => a.name).join(', ')));
registerAction('ppl-use', (el, arg) => { const r = resOf(arg); if (r && primary != null) assignTo(primary, [r.kind === 'material' ? { name: arg, units: 100, amount: 1, form: 'qty' } : { name: arg, units: 100, amount: 0, form: 'money' }]).then(() => { const f = $$('.asg [data-insp="who-amt"]').at(-1); f?.focus(); f?.select(); }); });
registerAction('who-add', () => {
  const t = primary != null ? task(primary) : null; if (!t || t.summary) return;
  if (!inspShown()) { inspOpen = true; if (!isPhone()) store('insp', '1'); render(); } if ($('.isec[data-section="people"].closed')) toggleSec('people');
  $('#who-new')?.focus();
});

/* ---------- fields ---------- */
document.addEventListener('change', e => {
  const el = e.target, f = el.dataset?.pp, v = (el.value || '').trim(); if (!f || !v) return;
  if (f === 'add') addPeople(v, el.dataset.kind).then(ok => { if (ok) document.getElementById(el.id)?.focus(); });
  else if (f === 'name') { const was = dlgArg, n = rn(v); if (n && n !== was && !resOf(n)) dlgArg = n; commit(m => { if (!n || n === was) return false; resSet(m, was, 'name', n); }, T('{0} is now {1}', was, n)).then(ok => { if (!ok) { dlgArg = was; if (dlgKind === 'reshours') renderDialog(); } }); }
  else if (f === 'assign' && primary != null) { try { assignTo(primary, parseWho(v).map(a => { const r = resOf(a.name); return a.form === 'pct' && !v.includes('[') && r ? { ...a, units: defUnits(r, sDay(task(primary))), amount: defUnits(r, sDay(task(primary))) } : a; })); } catch (x) { toast(x.message, 1); } }
});
document.addEventListener('paste', e => { const el = e.target, txt = e.clipboardData?.getData('text/plain') || ''; if (el.dataset?.pp !== 'add' || !/[\n\t]/.test(txt.trim())) return; e.preventDefault(); e.stopImmediatePropagation(); el.value = ''; addPeople(txt.trim() + '\n', el.dataset.kind); }, true);

/* ---------- commands ---------- */
(() => {
  const on = () => view === 'resources', plan = () => pplPlanner() && !!PL, grid = () => (view === 'usage' || (on() && pplMode() === 'load')) && !!$('.view.g'), has = () => plan() && primary != null && !task(primary)?.summary;
  const cmd = (id, icon, label, o = {}) => registerCommand({ id, group: 'view', icon, label, run: () => act(o.act || id), ...o });
  const mode = m => () => { store('peopleMode', m); setView('resources'); };
  cmd('people-mode:planner', 'people', () => `${T('People')}: ${T('Planner')}`, { run: mode('planner'), words: 'team planner' }); cmd('people-mode:load', 'usage', () => `${T('People')}: ${T('Workload')}`, { run: mode('load'), words: 'heat map over-booked' }); cmd('people-mode:list', 'columns', () => `${T('People')}: ${T('List')}`, { run: mode('list'), words: 'rates holidays days off resources' });
  cmd('rbs', 'tree', () => T('Resource breakdown (RBS)'), { run: mode('rbs'), words: 'resource breakdown' });
  cmd('ppl-add', 'plus', () => T('Add people'), { group: 'edit', keys: 'N', when: on, run: () => { const b = $('#toolbar [data-menu="ppl-add"]'); if (b) openMenu('ppl-add', b, true); } });
  cmd('ppl-who', 'person', () => T('Assign the task to…'), { group: 'edit', keys: 'A', when: has, run: () => { const b = plAtEl() || $('#toolbar [data-menu="ppl-who"]') || $('#toolbar'); openMenu('ppl-who', b, true); } });
  cmd('ppl-next', 'warning', () => T('Go to the next over-booked day'), { keys: 'O', when: () => on() && pplMode() !== 'list' && pplMode() !== 'tree' });
  cmd('ppl-today', 'today', () => T('Go to today'), { keys: 'T', when: plan }); cmd('ppl-group', 'group', () => T('Group people by team'), { when: () => on() || view === 'usage' });
  for (const [u, l] of [['day', () => T('Days')], ['week', () => T('Weeks')], ['month', () => T('Months')], ['quarter', () => T('Quarters')]]) cmd('usage-period:' + u, 'calendar', () => `${T('Usage')}: ${l()}`, { hidden: true, run: () => { store('usagePeriod', u); render(); } });
  for (const [w, l] of [['hours', () => T('Hours')], ['cost', () => T('Cost')], ['pct', () => T('Percent')]]) cmd('use-what:' + w, 'usage', () => `${T('Usage')}: ${l()}`, { run: () => { store('usageWhat', w); setView('usage'); } });
  cmd('use-copy', 'copy', () => T('Copy the table to paste in a spreadsheet'), { when: () => view === 'usage' && !!UT }); cmd('use-csv', 'export', () => T('Download as CSV'), { when: () => view === 'usage' && !!UT }); cmd('use-all', 'tree', () => T('Open or close every row'), { when: () => view === 'usage' });
  const arrows = { ArrowUp: () => T('Up'), ArrowDown: () => T('Down'), ArrowLeft: () => T('Left'), ArrowRight: () => T('Right'), Home: () => T('First'), End: () => T('Last'), PageUp: () => T('A page up'), PageDown: () => T('A page down') };
  for (const [k, l] of Object.entries(arrows)) {
    if (!k.startsWith('Page')) cmd('pl-' + k, 'people', () => `${T('Planner')}: ${l()}`, { group: 'select', keys: k, when: plan, hidden: true, run: () => plStep(k) });
    cmd('gr-' + k, 'usage', () => `${T('Workload and usage')}: ${l()}`, { group: 'select', keys: k, when: grid, hidden: true, run: () => gridStep(k) });
  }
  const day = dir => { const t = task(primary); let d = sDay(t) + dir; for (let n = 0; n < 60 && isOff(d); n++) d += dir; const el = plAtEl()?.getBoundingClientRect(); moveTask(t.id, d * 1440, el ? { x: el.left, y: el.bottom } : {}); };
  const give = dir => { const t = task(primary), from = fromOf(t), rows = PL.lanes.filter(l => l.row.kind === 'person').map(l => l.row.r.name), k = from == null ? dir > 0 ? 0 : -1 : rows.indexOf(from) + dir; if (rows[k] !== undefined) giveTask(t.id, from, rows[k]).then(ok => { if (ok) { plFrom = rows[k]; plFocus(t.id, rows[k]); } }); };
  cmd('pl-later', 'chev-right', () => T('Move the task a day later'), { group: 'edit', keys: 'Alt+ArrowRight', when: has, run: () => day(1) }); cmd('pl-earlier', 'chev-right', () => T('Move the task a day earlier'), { group: 'edit', keys: 'Alt+ArrowLeft', when: has, run: () => day(-1) });
  cmd('pl-up', 'chev-up', () => T('Assign the task to the person above'), { group: 'edit', keys: 'Alt+ArrowUp', when: has, run: () => give(-1) }); cmd('pl-down', 'chev-down', () => T('Assign the task to the person below'), { group: 'edit', keys: 'Alt+ArrowDown', when: has, run: () => give(1) });
})();

addStrings('es', {
  '{0} over': '{0} de más', 'double-booked': 'dos tareas a la vez', 'no work assigned': 'sin trabajo asignado', '{0}% booked': '{0}% asignado', '{0} available': '{0} disponibles', 'task': 'tarea', 'cost': 'costo', 'available now': 'disponible', 'available from {0}': 'disponible desde el {0}', 'available': 'disponible', 'Available': 'Disponible',
  'that week': 'esa semana', '{0}: {1} over {2}': '{0}: {1} de más {2}', '{0} has time available {1}': '{0} tiene tiempo disponible {1}', 'Available on those dates: {0}': 'Disponibles en esas fechas: {0}', 'Nobody has enough hours available on those dates.': 'Nadie tiene suficientes horas disponibles en esas fechas.',
  '{0} already works on “{1}”': '{0} ya trabaja en “{1}”', '{0} no longer works on “{1}”': '{0} ya no trabaja en “{1}”', '“{0}” goes from {1} to {2}': '“{0}” pasa de {1} a {2}', '“{0}” is assigned to {1}': '“{0}” se asignó a {1}',
  'No team': 'Sin equipo', 'Open the details of {0}': 'Abrir los detalles de {0}', 'Planner': 'Planificador', 'Who does what, day by day': 'Quién hace qué, día a día', 'Hours assigned and hours available': 'Horas asignadas y horas disponibles', 'List': 'Lista', 'Rates, hours and days off': 'Tarifas, horario y días libres',
  'Add people': 'Agregar personas', 'Go to the next over-booked day': 'Ir al siguiente día con sobrecarga', 'Assign the task to…': 'Asignar la tarea a…', 'Assign to…': 'Asignar…', 'Group by team': 'Agrupar por equipo', 'Group people by team': 'Agrupar las personas por equipo', 'Find a person or a task': 'Buscar una persona o tarea',
  'Resource breakdown (RBS)': 'Desglose de recursos (RBS)', 'Shared team file and working hours…': 'Archivo de equipo compartido y horario…', 'There are no teams yet. Type them in the Team column of the list.': 'Todavía no hay equipos. Escríbelos en la columna Equipo de la lista.',
  'Ana, Bo, Cy…': 'Ana, Bruno, Carla…', 'Cement, Paint…': 'Cemento, Pintura…', 'Travel, Permits…': 'Viajes, Permisos…', 'Names, separated by commas': 'Nombres, separados por comas', 'Materials, separated by commas': 'Materiales, separados por comas', 'Costs, separated by commas': 'Costos, separados por comas',
  'not working': 'no trabaja', '{0} of it still unassigned.': '{0} todavía sin asignar.',
  'Add the people on the project': 'Agrega a las personas del proyecto', 'Type their names, or paste a column from a spreadsheet. Names you type in the Who column of a task also appear here.': 'Escribe sus nombres o pega una columna de una hoja de cálculo. Los nombres que escribas en la columna Quién de una tarea también aparecerán aquí.',
  'Do you share people between projects?': '¿Compartes personas entre varios proyectos?', 'Use a shared team file': 'Usa un archivo de equipo compartido', 'Add people to the team': 'Agregar personas al equipo', 'Separate the names with commas, or paste a column from a spreadsheet.': 'Separa los nombres con comas o pega una columna de una hoja de cálculo.', 'Already on the team: {0}': 'Ya estaban en el equipo: {0}',
  'Unassigned': 'Sin asignar', 'unassigned': 'sin asignar', 'Show all {0}': 'Ver las {0}', 'Show fewer': 'Ver menos', '1 task to assign': '1 tarea por asignar', '{0} tasks to assign': '{0} tareas por asignar', 'People and their tasks': 'Las personas y sus tareas', 'Nobody matches the filter or the search.': 'Nadie coincide con el filtro o la búsqueda.',
  'These tasks have nobody assigned. Add the people on the team, then drag each task to whoever will do it.': 'Estas tareas no tienen personas asignadas. Agrega a las personas del equipo y arrastra cada tarea a quien la hará.', 'Nobody has tasks yet. Tasks you assign in the Gantt or on the board appear here.': 'Nadie tiene tareas todavía. Las que asignes en el Gantt o en el tablero aparecerán aquí.', 'Add tasks': 'Agregar tareas',
  '{0} in {1}, another project with the same team': '{0} en {1}, otro proyecto con el mismo equipo', 'another project with the same team': 'otro proyecto con el mismo equipo', '{0} in {1}': '{0} en {1}', 'with {0}': 'con {0}', 'Available from {0}': 'Disponible desde el {0}', '1 day available': '1 día disponible', '{0} days available': '{0} días disponibles', '{0} left': 'quedan {0}',
  'Drop it on a person': 'Suéltala sobre una persona', 'Take it from {0}: it is left unassigned': 'Quitársela a {0}: queda sin asignar', 'The finish date stays the same: {0}': 'La fecha de fin se mantiene: {0}', 'The finish date changes to {0}, {1}': 'La fecha de fin cambia al {0}, {1}', '1 working day earlier': '1 día laborable antes', '{0} working days earlier': '{0} días laborables antes', 'From {0} to {1}': 'De {0} a {1}', 'For {0}': 'Para {0}',
  'Select a task first': 'Primero selecciona una tarea', 'has time available': 'con tiempo disponible', 'Reassign “{0}” from {1} to': 'Reasignar “{0}” de {1} a', 'Assign “{0}” to': 'Asignar “{0}” a', 'Would be over-booked': 'Quedarían con sobrecarga', 'Take it from {0}': 'Quitársela a {0}', 'Assign to {0}': 'Asignar a {0}', 'Move to {0}': 'Mover al {0}',
  '{0} booked of {1}: {2} too many': '{0} asignadas de {1}: {2} de más', 'Two tasks at the same time': 'Dos tareas al mismo tiempo', '{0} booked of {1}': '{0} asignadas de {1}', '{0} booked': '{0} asignadas', 'Available: {0} to assign': 'Disponible: {0} por asignar', 'Doesn\'t work on those dates': 'No trabaja en esas fechas',
  '{0} booked of {1} available until {2}: {3}.': '{0} asignadas de {1} disponibles hasta el {2}: {3}.', 'Over-booked: {0}.': 'Con sobrecarga: {0}.', '{1} is over-booked on 1 day.': '{1} tiene sobrecarga 1 día.', '{1} is over-booked on {0} days.': '{1} tiene sobrecarga {0} días.', 'Nobody is over-booked.': 'Nadie tiene sobrecarga.', 'No work assigned: {0}.': 'Sin trabajo asignado: {0}.',
  'The team': 'El equipo', '{0} of it in other projects': '{0} de ellas en otros proyectos', 'of {0}': 'de {0}', 'Workload: hours booked per person': 'Carga: horas asignadas por persona', 'over-booked': 'con sobrecarga', 'over-booked on 1 day': '1 día con sobrecarga', 'over-booked on {0} days': '{0} días con sobrecarga', '1 day over-booked': '1 día con sobrecarga', '{0} days over-booked': '{0} días con sobrecarga', '1 person over-booked': '1 persona con sobrecarga', '{0} people over-booked': '{0} personas con sobrecarga', '1 day over': '1 día de más', '{0} days over': '{0} días de más',
  'Percentage of their available hours': 'Porcentaje de sus horas disponibles', 'Percentage of the task': 'Porcentaje de la tarea', 'Percent': 'Porcentaje', 'Values': 'Valores', 'Open or close every row': 'Abrir o cerrar todas las filas', 'Copy the table to paste in a spreadsheet': 'Copiar la tabla para pegarla en una hoja de cálculo', 'Copy': 'Copiar', 'Download as CSV': 'Descargar como CSV', 'Calculating the hours…': 'Calculando las horas…',
  'In other projects: {0}': 'En otros proyectos: {0}', 'In other projects': 'En otros proyectos', 'Materials and fixed costs': 'Materiales y costos fijos', 'Nothing matches the search.': 'Nada coincide con la búsqueda.', 'Assign tasks to people to see their hours here.': 'Asigna tareas a las personas para ver aquí sus horas.', 'Tasks with people or costs show up here.': 'Aquí aparecen las tareas con personas o costos.', 'Go to People': 'Ir a Personas',
  '{0} of work, in hours per {1}.': '{0} de trabajo, en horas por {1}.', '{0} in all, in {1} per {2}.': '{0} en total, en {1} por {2}.', 'Percentage of each person\'s hours that is assigned, per {0}.': 'Porcentaje asignado de las horas de cada persona, por {0}.', 'Percentage of each task done in each {0}. The total is that share of the project.': 'Porcentaje de cada tarea que se hace en cada {0}. El total es la parte correspondiente del proyecto.', 'quarter': 'trimestre', 'Person and task': 'Persona y tarea', 'Close {0}': 'Cerrar {0}', 'Open {0}': 'Abrir {0}',
  'Booked': 'Asignadas', 'Over-booked on some day': 'Con sobrecarga algún día', 'Hours available': 'Horas disponibles', 'Copied the table. Paste it in a spreadsheet.': 'Se copió la tabla. Pégala en una hoja de cálculo.', 'The browser didn\'t allow copying. Download it as CSV instead.': 'El navegador no permitió copiar. Descárgala como CSV.', 'Downloaded {0}': 'Se descargó {0}', 'usage': 'uso',
  'Per hour': 'Por hora', 'Per unit': 'Por unidad', 'Unit': 'Unidad', 'Used': 'Usado', 'shared': 'compartido', 'bags, m²…': 'bultos, m²…', 'Materials': 'Materiales', 'Costs': 'Costos', 'Nobody yet. Type names below, or in the Who column of a task.': 'Todavía no hay nadie. Escribe nombres abajo o en la columna Quién de una tarea.',
  'Things that are consumed, like cement or paint: they have a price per unit, and each task says how much it uses.': 'Lo que se consume, como cemento o pintura: tiene un precio por unidad y cada tarea indica la cantidad que usa.', 'Expenses that aren\'t measured in hours, like travel or permits: each task says the amount.': 'Gastos que no se miden en horas, como viajes o permisos: cada tarea indica el importe.', 'Set each person\'s team in their details to build this tree, e.g. Engineering/Backend.': 'Asigna un equipo a cada persona en sus detalles para formar este árbol, por ejemplo Ingeniería/Backend.', 'Pasted 1 cell': 'Se pegó 1 celda', 'Pasted {0} cells': 'Se pegaron {0} celdas',
  'Days off for {0}: {1}': 'Días libres de {0}: {1}', '{0} works again: {1}': '{0} vuelve a trabajar: {1}', 'of work': 'de trabajo', 'tasks': 'tareas', 'Show the first one': 'Ver el primero', 'Earlier month': 'Mes anterior', 'Later month': 'Mes siguiente', 'Click a day, or drag over several, to mark them as days off. Click again to make them working days.': 'Haz clic en un día, o arrastra sobre varios, para marcarlos como libres. Haz clic otra vez para que sean laborables.', 'Make working days again: {0}': 'Volver a laborables: {0}', 'Type the dates': 'Escribir las fechas',
  'Hours and capacity': 'Horario y capacidad', '50% is half time': '50% es medio tiempo', 'Per hour ({0})': 'Por hora ({0})', 'Per unit ({0})': 'Por unidad ({0})', 'Added once for each task': 'Se suma una vez por tarea', 'Overtime, per hour': 'Horas extra, por hora', 'Team and contact': 'Equipo y contacto', 'Use / for a team inside another': 'Usa / para un equipo dentro de otro', 'Comes from the team file {0}, shared with other projects.': 'Viene del archivo de equipo {0}, compartido con otros proyectos.', 'Edit it in that file': 'Editar en ese archivo',
  'No tasks yet. Drag one to them in the planner, or type their name in the Who column.': 'Todavía no tiene tareas. Arrástrale una en el planificador o escribe su nombre en la columna Quién.', 'No task uses it yet. Add it in the People section of a task.': 'Ninguna tarea lo usa todavía. Agrégalo en la sección Personas de una tarea.',
  'full time': 'tiempo completo', 'half time': 'medio tiempo', '{0}% of their time': '{0}% de su tiempo', 'evenly': 'repartidas por igual', 'more at the start': 'más al inicio', 'more at the end': 'más al final', 'more in the middle': 'más en medio', 'peak near the start': 'pico cerca del inicio', 'peak near the end': 'pico cerca del final', 'gradual start and end': 'inicio y final graduales',
  'People, materials and costs': 'Personas, materiales y costos', 'also in {0}': 'también en {0}', '{0} used. Add the price in its details.': 'Se consumen {0}. Agrega el precio en sus detalles.', 'Expense of this task that isn\'t measured in hours': 'Gasto de esta tarea que no se mide en horas', 'Hours and distribution of {0}': 'Horas y distribución de {0}', 'Hours and distribution': 'Horas y distribución', 'Take {0} off this task': 'Quitar a {0} de esta tarea', 'Distribution': 'Distribución',
  'Add another person…': 'Agregar a otra persona…', 'Who does it? Type a name': '¿Quién la hace? Escribe un nombre', 'Assign someone: type the name and press Enter': 'Asignar a alguien: escribe el nombre y presiona Enter', 'People available on those dates': 'Personas disponibles en esas fechas', 'On those dates': 'En esas fechas', 'Materials and costs': 'Materiales y costos', '{0} is now {1}': '{0} ahora es {1}',
  'Up': 'Arriba', 'Down': 'Abajo', 'Left': 'Izquierda', 'Right': 'Derecha', 'First': 'Primero', 'Last': 'Último', 'A page up': 'Una página arriba', 'A page down': 'Una página abajo', 'Workload and usage': 'Carga y uso', 'Move the task a day later': 'Mover la tarea un día después', 'Move the task a day earlier': 'Mover la tarea un día antes', 'Assign the task to the person above': 'Asignar la tarea a la persona de arriba', 'Assign the task to the person below': 'Asignar la tarea a la persona de abajo',
});
