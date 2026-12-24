"use strict";
/* rplan — Calendar: a month or a week with the tasks as bars, milestones, deadlines and days off. On a phone, a list by day. */

let calAt = null; // the day the calendar is on: decides the month or week shown, and has the keyboard
let calAdd = null; // the day with the field for a new task
let calDayOpen = null; // the day whose list is open
let calScroll = false; // the list on a phone should go to calAt
const calMode = () => store('calMode') === 'week' ? 'week' : 'month';
registerView({ id: 'calendar', label: () => T('Calendar'), icon: 'calendar', order: 40, keys: 'G C', group: 'main', tasks: true, words: 'month week agenda mes semana', render: () => calendarView(), mounted: el => calMounted(el), toolbar: () => calToolbar() });

/* The first day of the week where the person is (0 = Sunday), when their system speaks the language of the app. */
function weekFirst() {
  try { const l = new Intl.Locale(LOC()).maximize(), w = l.getWeekInfo?.() || l.weekInfo; return w ? w.firstDay % 7 : 1; } catch (e) { return 1; }
}
const calWeekOf = (d, first) => d - ((wdOf(d) - first + 7) % 7);
/** The day it opens on: today if the plan is running, otherwise the end of the plan that is nearest. */
function calHome() { const r = refDay(); return D.tasks.length ? Math.max(0, Math.min(r, Math.max(finishDay(), 0))) : r; }
let calProject = null;
function calRange() {
  // Another project: start over at its own dates.
  if (calProject !== D.path + D.start) { calProject = D.path + D.start; calAt = null; calAdd = null; }
  if (calAt == null) { calAt = calHome(); calScroll = true; }
  const first = weekFirst();
  if (calMode() === 'week' && !isPhone()) { const a = calWeekOf(calAt, first); return { first, a, b: a + 6, m0: a, m1: a + 6 }; }
  const m0 = unitStart('month', calAt), m1 = unitNext('month', calAt) - 1, a = calWeekOf(m0, first);
  return { first, a, b: calWeekOf(m1, first) + 6, m0, m1 };
}
const calTitle = r => calMode() === 'week' && !isPhone() ? `${nice(r.a).replace(',', '')} – ${niceY(r.b)}` : new Intl.DateTimeFormat(LOC(), { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(dateOf(r.m0));

/** What there is between two days: tasks, milestones and deadlines, in the order they stack. */
function calItems(a, b) {
  const out = [];
  for (const t of D.tasks) {
    if (t.inactive || !matchesFilter(t) || !matchesSearch(t)) continue;
    if (t.deadline != null && t.deadline >= a && t.deadline <= b) out.push({ t, s: t.deadline, f: t.deadline, kind: 'deadline' });
    if (t.summary) continue;
    const s = sDay(t), f = fDay(t); if (s <= b && f >= a) out.push({ t, s, f, kind: t.edur ? 'task' : 'milestone' });
  }
  return out.sort((x, y) => x.s - y.s || (y.f - y.s) - (x.f - x.s) || x.t.id - y.t.id);
}
/** Gives each item of a week a lane, so that bars never overlap and use as few lanes as they can. */
function calPack(items, a) {
  const lanes = [];
  return items.map(x => { const from = Math.max(x.s, a) - a, to = Math.min(x.f, a + 6) - a; let k = lanes.findIndex(end => end < from); if (k < 0) k = lanes.length; lanes[k] = to; return { ...x, from, to, lane: k }; });
}
const calOff = d => { const x = EXC.get(d); return { off: isOff(d), name: x && x.name ? x.name : x && !x.hours.length ? T('Day off') : '', work: !!x && x.hours.length > 0 }; };

/* ---------- drawing ---------- */
function calBar(x, a, top, h) {
  const { t, from, to, lane } = x, left = from / 7 * 100, w = (to - from + 1) / 7 * 100, y = top + lane * h, cut = `${x.s < a ? ' cl' : ''}${x.f > a + 6 ? ' cr' : ''}`, pos = `left:calc(${left}% + ${x.s < a ? 0 : 3}px);width:calc(${w}% - ${(x.s < a ? 0 : 3) + (x.f > a + 6 ? 0 : 4)}px);top:${y}px`, id = `id="cb-${t.id}-${a}${x.kind === 'deadline' ? 'd' : ''}"`, on = sel.has(t.id) ? ' sel' : '';
  const said = esc(`${t.name}, ${x.kind === 'deadline' ? `${T('deadline')} ${nice(x.s)}` : x.kind === 'milestone' ? `${T('milestone')} ${nice(x.s)}` : `${nice(x.s)} – ${nice(x.f)}`}${t.crit ? ', ' + T('critical') : ''}${t.late ? ', ' + T('past deadline') : ''}`);
  if (x.kind === 'deadline') return `<div class="cv-p due${t.late ? ' late' : ''}${on}" ${id} style="${pos}" data-node="${t.id}" data-tip="${t.id}" role="button" tabindex="-1" aria-label="${said}">${ic('flag')}<span>${esc(t.name)}</span></div>`;
  if (x.kind === 'milestone') return `<div class="cv-p ms_${t.crit && !t.done ? ' c' : ''}${t.done ? ' done' : ''}${on}" ${id} style="${pos}" data-node="${t.id}" data-tip="${t.id}" data-cv="${x.s}" role="button" tabindex="-1" aria-label="${said}"><i class="dia${t.crit && !t.done ? ' c' : ''}${t.done ? ' done' : ''}"></i><span>${esc(t.name)}</span></div>`;
  // How much of this piece of the bar is done.
  const all = x.f - x.s + 1, upTo = x.s + all * t.pct / 100, part = Math.max(0, Math.min(1, (upTo - (a + from)) / (to - from + 1))) * 100;
  return `<div class="cv-b${t.crit ? ' c' : ''}${t.done ? ' done' : ''}${t.late ? ' late' : ''}${cut}${on}" ${id} style="${pos}" data-node="${t.id}" data-tip="${t.id}" data-cv="${x.s}" role="button" tabindex="-1" aria-label="${said}"><i class="prog" style="width:${part}%"></i><span>${t.done ? ic('check') : ''}<b>${esc(t.name)}</b>${t.who.length ? `<small>${esc(t.who.map(p => p.name).join(', '))}</small>` : ''}</span>${x.f <= a + 6 && !t.sub && t.af == null && (t.work == null || t.fixedUnits) ? '<i class="hr_" data-cvr="1"></i>' : ''}</div>`;
}
function calendarView() {
  const r = calRange(); if (isPhone()) return calAgenda(r);
  const weeks = (r.b - r.a + 1) / 7, week = weeks === 1, items = calItems(r.a, r.b), today = todayOff(), LH = 22, HEAD = 28;
  // The rows share the height of the page; a week shows everything it has.
  const room = $('main').clientHeight - 27, rowH = Math.max(108, Math.floor(room / weeks)), fits = week ? Infinity : Math.floor((rowH - HEAD - 2) / LH);
  let html = '';
  for (let w = 0; w < weeks; w++) {
    const a = r.a + w * 7, packed = calPack(items.filter(x => x.s <= a + 6 && x.f >= a), a), lanes = packed.reduce((m, x) => Math.max(m, x.lane + 1), 0), tight = lanes > fits, keep = tight ? fits - 1 : lanes, more = Array(7).fill(0), count = Array(7).fill(0);
    let bars = '';
    for (const x of packed) { for (let d = x.from; d <= x.to; d++) count[d]++; if (x.lane < keep) bars += calBar(x, a, HEAD, LH); else for (let d = x.from; d <= x.to; d++) more[d]++; }
    const cells = [...Array(7).keys()].map(k => {
      const d = a + k, o = calOff(d), out = d < r.m0 || d > r.m1, dt = dateOf(d).getUTCDate(), said = [niceY(d), d === today ? T('Today') : '', o.off ? o.name || T('Day off') : o.name, plural(count[k], '1 task', '{0} tasks')].filter(Boolean).join(', ');
      return `<div class="cv-d${o.off ? ' off' : ''}${o.off && EXC.has(d) ? ' hol' : ''}${out ? ' out' : ''}${d === today ? ' today' : ''}${D.status === d ? ' st' : ''}" id="cd-${d}" data-cd="${d}" role="gridcell" tabindex="${d === calAt ? 0 : -1}" aria-label="${esc(said)}"${d === today ? ' aria-current="date"' : ''}><div class="h"><span class="n">${dt === 1 || d === r.a ? esc(new Intl.DateTimeFormat(LOC(), { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(dateOf(d))) : dt}</span>${o.name ? `<small data-hint="${esc(o.name)}">${esc(o.name)}</small>` : ''}${D.status === d ? `<small class="s">${T('Status date')}</small>` : ''}</div>${more[k] ? `<button class="cv-more" tabindex="-1" data-act="cal-day:${d}" id="cm-${d}" aria-haspopup="menu" style="top:${HEAD + keep * LH}px" aria-label="${esc(T('{0} more on {1}', more[k], nice(d)))}">${T('+{0} more', more[k])}</button>` : ''}${calAdd === d ? calField(d, week ? HEAD + lanes * LH : Math.min(HEAD + keep * LH, rowH - 34)) : ''}</div>`;
    }).join('');
    html += `<div class="cv-w" role="row" style="min-height:${week ? Math.max(room, HEAD + lanes * LH + 44) : rowH}px">${cells}${bars}</div>`;
  }
  const none = !items.length ? `<div class="cv-none">${!D.tasks.length ? `${T('Click a day to add a task.')}` : filter !== 'all' || search ? `${T('No task matches the filter or the search.')} <button class="ov-more" data-act="clear-filters">${T('Show all')}</button>` : `${T('Nothing planned here.')} <button class="ov-more" data-act="cal-go:plan">${T('Go to the plan')}</button>`}</div>` : '';
  return `<div class="view cv${week ? ' week' : ''}" data-v="calendar"><div class="cv-grid" role="grid" aria-label="${esc(calTitle(r))}"><div class="cv-wd" role="row">${[...Array(7).keys()].map(k => `<span role="columnheader">${esc(vw() < 900 ? wdName((r.first + k) % 7) : wdLong((r.first + k) % 7))}</span>`).join('')}</div>${html}</div>${none}</div>`;
}
const calField = (d, top) => `<input id="cd-new" class="cv-new" style="top:${top}px" placeholder="${T('New task')}" aria-label="${esc(T('New task on {0}', nice(d)))}" autocomplete="off">`;
function calAgenda(r) {
  const items = calItems(r.m0, r.m1), today = todayOff(), ref = refDay(); let html = '';
  for (let d = r.m0; d <= r.m1; d++) {
    const o = calOff(d), list = items.filter(x => x.s <= d && x.f >= d && (x.s === d || x.f === d || !o.off)); if (!list.length && d !== today && d !== ref && calAdd !== d && !(o.off && EXC.has(d))) continue;
    const rank = x => x.kind !== 'task' ? 0 : x.s === d || x.f === d ? 1 : 2; list.sort((x, y) => rank(x) - rank(y));
    const row = x => {
      const t = x.t, n = workDays(x.s, x.f), what = x.kind === 'deadline' ? T('deadline') : x.kind === 'milestone' ? T('milestone') : x.s === x.f ? T('all day') : x.s === d ? T('starts') : x.f === d ? T('finishes') : T('day {0} of {1}', workDays(x.s, d), n);
      return `<li><button class="ca-i${sel.has(t.id) ? ' sel' : ''}" data-act="open-details" data-task="${t.id}" id="ca-${t.id}-${d}${x.kind === 'deadline' ? 'd' : ''}">${x.kind === 'deadline' ? ic('flag', t.late ? 'bad' : '') : `<i class="dot ${x.kind === 'milestone' ? 'm' : t.done ? 'd' : t.crit ? 'c' : ''}"></i>`}<span><b>${esc(t.name)}</b><small>${esc([what, t.who.map(a => a.name).join(', ')].filter(Boolean).join(' · '))}${t.late && x.kind === 'deadline' ? ` · <em class="bad">${T('missed')}</em>` : ''}</small></span>${t.done ? ic('check', 'goodc') : t.pct ? `<small>${t.pct}%</small>` : ''}</button></li>`;
    };
    html += `<section class="ca-d${o.off ? ' off' : ''}${d === today ? ' today' : ''}" id="cad-${d}" data-cad="${d}"><h3><span>${d === today ? T('Today') + ' · ' : ''}${esc(nice(d))}</span>${o.name ? `<small>${esc(o.name)}</small>` : ''}${D.status === d ? `<small>${T('Status date')}</small>` : ''}<button class="x" data-act="cal-add:${d}" aria-label="${esc(T('Add a task on {0}', nice(d)))}">${ic('plus')}</button></h3>${calAdd === d ? calField(d, 0) : ''}${list.length ? `<ul>${list.slice(0, 8).map(row).join('')}</ul>` : `<p>${T('Nothing planned.')}</p>`}${list.length > 8 ? `<button class="ov-more" data-act="cal-day:${d}" id="cm-${d}">${T('+{0} more', list.length - 8)}</button>` : ''}</section>`;
  }
  return `<div class="view cv ca" data-v="calendar">${html}${items.length ? '' : `<div class="empty">${ic('calendar')}<p>${filter !== 'all' || search ? T('No task matches the filter or the search.') : !D.tasks.length ? T('Add a task and it appears on the days it lasts.') : T('Nothing planned this month.')}</p><button class="btn" data-act="cal-add:${Math.max(r.m0, Math.min(r.m1, today))}">${ic('plus')}${T('New task')}</button></div>`}</div>`;
}
function calToolbar() {
  const r = calRange(), on = filter !== 'all', phone = isPhone();
  return (phone ? '' : tbBtn({ act: 'cal-add', icon: 'plus', label: T('New task'), text: T('Task'), keys: 'N', primary: true, p: 0 }) + tbSep())
    + tbBtn({ act: 'cal-step:-1', icon: 'chev-left', label: calMode() === 'week' && !phone ? T('Previous week') : T('Previous month'), keys: 'PageUp', p: 0 }) + tbBtn({ act: 'cal-step:1', icon: 'chev-right', label: calMode() === 'week' && !phone ? T('Next week') : T('Next month'), keys: 'PageDown', p: 0 })
    + `<h2 class="cv-t" data-p="0" aria-live="polite">${esc(calTitle(r))}</h2>` + tbBtn({ act: 'cal-go:today', icon: 'today', label: T('Go to today'), text: T('Today'), keys: 'T', p: 1 }) + tbSep()
    + (phone ? '' : tbSeg('cal-mode', [['month', T('Month')], ['week', T('Week')]], calMode(), T('Show'), 1) + tbSep()) + tbUndo(5)
    + (finding || search ? `<label class="search" data-p="0">${ic('search')}<input id="q" value="${esc(search)}" placeholder="${T('Find in the calendar')}" aria-label="${T('Find in the calendar')}" autocomplete="off"></label>` : tbBtn({ act: 'find', icon: 'search', label: T('Find in the calendar'), keys: 'Ctrl+F', p: 6 }))
    + (D.resources.some(x => x.kind === 'work') ? tbBtn({ menu: 'cal-who', icon: 'person', label: T('Tasks of'), text: filter.startsWith('person:') ? filter.slice(7) : T('Everyone'), on: filter.startsWith('person:'), p: 3 }) : '')
    + tbBtn({ menu: 'filter', icon: 'filter', label: T('Filter'), text: filter.startsWith('person:') ? T('Filter') : filterName(), on: on && !filter.startsWith('person:'), p: 4 }) + (on || search ? tbBtn({ act: 'clear-filters', icon: 'close', label: T('Clear filter, sort and group'), text: T('Clear'), p: 2 }) : '')
    + tbGrow() + tbBtn({ act: 'details', icon: 'sidebar', label: T('Details panel'), on: inspOpen, p: 7 });
}
registerMenu('cal-who', () => [['h', T('Tasks of')], ['filter:all', T('Everyone'), '', tick(filter, 'all')], ...D.resources.filter(r => r.kind === 'work').map(r => [`filter:person:${r.name}`, r.name, '', tick(filter, 'person:' + r.name)])]);
registerMenu('calendar-more', () => [['calendar', T('Working calendar and settings…'), '', '', { icon: 'calendar' }]]);
registerMenu('cal-day', () => {
  const d = calDayOpen, o = calOff(d), items = calItems(d, d), what = x => x.kind === 'deadline' ? T('deadline') : x.kind === 'milestone' ? T('milestone') : x.s === x.f ? '' : `${mmdd(x.s)} – ${mmdd(x.f)}`;
  return [['h', nice(d) + (o.name ? ' · ' + o.name : o.off ? ' · ' + T('Day off') : '')], ...items.slice(0, 200).map(x => ['cal-open', x.t.name, what(x), '', { icon: x.kind === 'deadline' ? 'flag' : x.kind === 'milestone' ? 'milestone' : x.t.done ? 'check' : x.t.crit ? 'critical' : 'gantt', data: { task: x.t.id } }]),
    ...(items.length ? [['-']] : []), [`cal-add:${d}`, T('Add a task on this day'), '', '', { icon: 'plus' }], [`cal-off:${d}`, o.off ? T('Mark as a working day') : T('Mark as a day off'), '', '', { icon: 'calendar' }]];
});

/* ---------- moving around ---------- */
function calGo(d, mode) { if (mode) store('calMode', mode); calAt = d; calScroll = true; calAdd = null; if (view !== 'calendar') setView('calendar'); else render(); }
// The same day of another month (or its last one).
function calMonth(n) {
  const x = dateOf(calAt), y = x.getUTCFullYear(), m = x.getUTCMonth() + n, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Math.round((Date.UTC(y, m, Math.min(x.getUTCDate(), last)) - START) / 864e5);
}
function calFocus(d) { calAt = d; if (!$(`#cd-${d}:not(.out)`)) render(); else { $$('.cv-d[tabindex="0"]').forEach(c => { c.tabIndex = -1; }); $(`#cd-${d}`).tabIndex = 0; } $(`#cd-${d}`)?.focus(); }
function calOpenDay(d) { calDayOpen = d; const from = $('#cm-' + d) || $('#cd-' + d) || $('#cad-' + d); if (from) { openMenu('cal-day', from, true); menuFrom = $('#cd-' + d) ? '#cd-' + d : '#cm-' + d; } }
registerAction('cal-step', (el, arg) => { const phone = isPhone(); calGo(calMode() === 'week' && !phone ? calAt + 7 * arg : phone ? unitStart('month', calMonth(+arg)) : calMonth(+arg)); });
registerAction('cal-go', (el, arg) => calGo(arg === 'plan' ? calHome() : todayOff()));
registerAction('cal-mode', el => { store('calMode', el.dataset.v); calAdd = null; render(); });
registerAction('cal-day', (el, arg) => calOpenDay(+arg));
registerAction('cal-open', () => { openDetails(primary); });
registerAction('cal-off', (el, arg) => toggleDay(+arg));
registerAction('cal-add', (el, arg) => {
  if (view !== 'calendar') setView('calendar');
  let d = arg != null ? +arg : calAt; const r = calRange(); if (!isPhone() && (d < r.a || d > r.b)) calAt = d;
  calAdd = d; render(); $('#cd-new')?.focus();
});
function addTaskOn(name, d) {
  let id;
  return commit(m => { id = Math.max(0, ...m.tasks.map(t => t.id)) + 1; m.tasks.push(newTask(id, name, { constraint: { type: 'snet', at: d * 1440 }, who: filter.startsWith('person:') ? [{ name: filter.slice(7), units: 100, amount: 100, form: 'pct' }] : [] })); },
    j => { const s = sDay(j.tasks.find(t => t.id === id)); return s === d ? T('Added “{0}” on {1}', name, nice(d)) : T('Added “{0}”. It starts {1}, the first possible date.', name, nice(s)); })
    .then(ok => { if (ok) { sel = new Set([id]); primary = anchor = id; render(); } return ok; });
}

function calMounted(v) {
  G = null;
  if (isPhone() && calScroll) { const at = $$('.ca-d', v).find(s => +s.dataset.cad >= calAt); if (at) v.scrollTop = at.offsetTop; }
  calScroll = false;
  const dayAt = e => { const c = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.matches?.('.cv-d')); return c ? +c.dataset.cd : null; };
  const closeAdd = () => { if (calAdd != null) { calAdd = null; render(); } };
  v.addEventListener('keydown', e => {
    const el = e.target;
    if (el.id === 'cd-new') {
      if (e.key === 'Enter') { e.preventDefault(); const name = el.value.trim(), d = calAdd; if (!name) return; el.value = ''; calAdd = null; addTaskOn(name, d).then(ok => { if (!ok) { calAdd = d; render(); const f = $('#cd-new'); if (f) { f.value = name; f.focus(); } } else $('#cd-' + d)?.focus(); }); }
      else if (e.key === 'Escape') { e.preventDefault(); const d = calAdd; el.value = ''; closeAdd(); $('#cd-' + d)?.focus(); }
    } else if ((e.key === 'Enter' || e.key === ' ') && el.matches('.cv-d')) { e.preventDefault(); calOpenDay(+el.dataset.cd); }
    else if (e.key === 'Enter' && el.matches('[data-node]')) { e.preventDefault(); openDetails(+el.dataset.node); }
  });
  v.addEventListener('focusin', e => { const c = e.target.closest?.('.cv-d'); if (c && e.target === c) { calAt = +c.dataset.cd; $$('.cv-d[tabindex="0"]', v).forEach(x => { x.tabIndex = -1; }); c.tabIndex = 0; } });
  v.addEventListener('focusout', e => { if (e.target.id === 'cd-new' && !e.target.value.trim()) setTimeout(() => { if (view === 'calendar' && document.hasFocus() && document.activeElement?.id !== 'cd-new' && !$('#cd-new')?.value) closeAdd(); }, 120); });
  // An empty part of a day: write a task there.
  v.addEventListener('click', e => { const c = e.target.closest('.cv-d'); if (!c || suppressClick || e.target.closest('button,input,[data-node]') || $('#menu')) return; if (calAdd != null) return closeAdd(); calAt = +c.dataset.cd; act('cal-add:' + c.dataset.cd); });
  if (isPhone()) return;
  const mark = (a, b) => $$('.cv-d', v).forEach(c => { const d = +c.dataset.cd; c.classList.toggle('drop', a != null && d >= a && d <= b); });
  dragPointer(v, {
    pick: e => { const b = e.target.closest('[data-cv]'); if (!b) return null; const t = task(+b.dataset.node); return t && { t, end: !!e.target.closest('[data-cvr]'), grab: dayAt(e) }; },
    start: o => { $$(`[data-node="${o.t.id}"]`, v).forEach(b => b.classList.add('lifted')); },
    move: (o, e) => {
      const d = dayAt(e), t = o.t; o.d = d; if (d == null) { mark(null); return hideTip(); }
      if (o.end) { const to = Math.max(d, sDay(t)); mark(sDay(t), to); showTip(e, `<h5>${esc(t.name)}</h5>${T('ends {0}', `<b>${esc(nice(to))}</b>`)}`); return; }
      const s = sDay(t) + d - o.grab; mark(s, s + fDay(t) - sDay(t)); showTip(e, `<h5>${esc(t.name)}</h5>${T('starts {0}', `<b>${esc(nice(s))}</b>`)}`);
    },
    drop: (o, e) => { const d = dayAt(e); if (d == null) return; const at = { x: e.clientX, y: e.clientY }; if (o.end) stretchTask(o.t.id, d); else if (d !== o.grab) moveTask(o.t.id, (sDay(o.t) + d - o.grab) * 1440, at); },
    end: () => { mark(null); $$('.lifted', v).forEach(b => b.classList.remove('lifted')); },
  });
}

/* ---------- commands ---------- */
(() => {
  const on = () => view === 'calendar', grid = () => on() && !isPhone();
  const cmd = (id, group, icon, label, o = {}) => registerCommand({ id, group, icon, label, run: () => act(id), ...o });
  cmd('cal-add', 'edit', 'plus', () => T('Add a task on the chosen day'), { keys: 'N', when: on });
  cmd('cal-go:today', 'view', 'today', () => T('Calendar: go to today'), { keys: 'T', when: on });
  cmd('cal-step:-1', 'view', 'chev-left', () => T('Calendar: back a month or week'), { keys: 'PageUp', when: on }); cmd('cal-step:1', 'view', 'chev-right', () => T('Calendar: forward a month or week'), { keys: 'PageDown', when: on });
  for (const [m, l] of [['month', () => T('Calendar: month')], ['week', () => T('Calendar: week')]]) registerCommand({ id: 'cal-mode:' + m, group: 'view', icon: 'calendar', label: l, run: () => { store('calMode', m); setView('calendar'); } });
  const key = (id, keys, icon, label, run, when = grid) => registerCommand({ id, group: 'select', icon, label, keys, when, hidden: true, run });
  key('cal-left', 'ArrowLeft', 'chev-left', () => T('Calendar: previous day'), () => calFocus(calAt - 1)); key('cal-right', 'ArrowRight', 'chev-right', () => T('Calendar: next day'), () => calFocus(calAt + 1));
  key('cal-up', 'ArrowUp', 'chev-up', () => T('Calendar: a week earlier'), () => calFocus(calAt - 7)); key('cal-down', 'ArrowDown', 'chev-down', () => T('Calendar: a week later'), () => calFocus(calAt + 7));
  key('cal-home', 'Home', 'chev-left', () => T('Calendar: first day of the week'), () => calFocus(calWeekOf(calAt, weekFirst()))); key('cal-end', 'End', 'chev-right', () => T('Calendar: last day of the week'), () => calFocus(calWeekOf(calAt, weekFirst()) + 6));
  // The selected task, a working day at a time.
  const one = () => grid() && primary != null && !task(primary)?.summary, near = () => { const r = $(`.cv [data-node="${primary}"]`)?.getBoundingClientRect(); return r ? { x: r.left + 20, y: r.bottom } : {}; };
  const next = (d, by) => { do d += by; while (isOff(d) && Math.abs(d) < 1e5); return d; };
  const cmd2 = (id, keys, icon, label, run) => registerCommand({ id, group: 'edit', icon, label, keys, when: one, run });
  cmd2('cal-later', 'Alt+ArrowRight', 'arrow', () => T('Move the task a day later'), () => moveTask(primary, next(sDay(task(primary)), 1) * 1440, near()));
  cmd2('cal-earlier', 'Alt+ArrowLeft', 'arrow', () => T('Move the task a day earlier'), () => moveTask(primary, next(sDay(task(primary)), -1) * 1440, near()));
  cmd2('cal-longer', 'Alt+Shift+ArrowRight', 'slack', () => T('Make the task a day longer'), () => stretchTask(primary, next(fDay(task(primary)), 1)));
  cmd2('cal-shorter', 'Alt+Shift+ArrowLeft', 'slack', () => T('Make the task a day shorter'), () => stretchTask(primary, next(fDay(task(primary)), -1)));
})();

addStrings('es', {
  'deadline': 'fecha límite', 'Status date': 'Fecha de estado', '{0} more on {1}': '{0} más el {1}', '+{0} more': '+{0} más', 'Click a day to add a task.': 'Haz clic en un día para agregar una tarea.', 'Nothing planned here.': 'No hay nada planeado.', 'Go to the plan': 'Ir al plan',
  'New task on {0}': 'Nueva tarea el {0}', 'all day': 'todo el día', 'day {0} of {1}': 'día {0} de {1}', 'missed': 'no se cumple', 'Add a task on {0}': 'Agregar una tarea el {0}', 'Add a task and it appears on the days it lasts.': 'Agrega una tarea y aparecerá en los días que dura.', 'Nothing planned this month.': 'No hay nada planeado este mes.',
  'Previous week': 'Semana anterior', 'Previous month': 'Mes anterior', 'Next month': 'Mes siguiente', 'Go to today': 'Ir a hoy', 'Week': 'Semana', 'Find in the calendar': 'Buscar en el calendario', 'Tasks of': 'Tareas de', 'Everyone': 'Todos',
  'Add a task on this day': 'Agregar una tarea este día', 'Mark as a working day': 'Marcar como laborable', 'Mark as a day off': 'Marcar como día libre', 'Added “{0}” on {1}': 'Se agregó “{0}” el {1}', 'Added “{0}”. It starts {1}, the first possible date.': 'Se agregó “{0}”. Empieza el {1}, la primera fecha posible.',
  'Add a task on the chosen day': 'Agregar una tarea en el día elegido', 'Calendar: go to today': 'Calendario: ir a hoy', 'Calendar: back a month or week': 'Calendario: mes o semana anterior', 'Calendar: forward a month or week': 'Calendario: mes o semana siguiente', 'Calendar: month': 'Calendario: mes', 'Calendar: week': 'Calendario: semana',
  'Calendar: previous day': 'Calendario: día anterior', 'Calendar: next day': 'Calendario: día siguiente', 'Calendar: a week earlier': 'Calendario: una semana antes', 'Calendar: a week later': 'Calendario: una semana después', 'Calendar: first day of the week': 'Calendario: primer día de la semana', 'Calendar: last day of the week': 'Calendario: último día de la semana',
  'Move the task a day later': 'Mover la tarea un día después', 'Move the task a day earlier': 'Mover la tarea un día antes', 'Make the task a day longer': 'Alargar la tarea un día', 'Make the task a day shorter': 'Acortar la tarea un día',
});
