"use strict";
/* rplan — the engine's answers in plain words: why a date is what it is, fixes with their effect, leveling with a
   preview, and how healthy the plan is. Nothing here changes the plan before showing what would change. */

/* ---------- questions to the engine ---------- */
/* Answers are remembered until the plan changes. asked(key, fn, then) returns { state: 'wait' | 'ok' | 'error', data, error };
   `then` runs when an answer that is still current arrives. `wait` ms lets somebody run past a task without asking. */
const QA = new Map();
let qaOf = null, qaStop = null;
function qaFresh() {
  if (qaOf && qaOf.text === D.text && qaOf.scenario === scenario?.name && qaOf.path === D.path) return;
  qaStop?.abort(); qaStop = new AbortController(); QA.clear(); qaOf = { text: D.text, scenario: scenario?.name, path: D.path };
}
function asked(key, fn, then, wait = 0) {
  qaFresh();
  let e = QA.get(key);
  if (e) { if (e.state === 'wait' && then) e.then.add(then); return e; }
  e = { state: 'wait', then: new Set(then ? [then] : []) }; QA.set(key, e);
  const of = qaOf;
  setTimeout(async () => {
    if (of !== qaOf || QA.get(key) !== e) return;
    let j; try { j = await fn(); } catch (x) { j = { ok: false, error: x.message }; }
    if (of !== qaOf || QA.get(key) !== e) return;
    if (j.late) return void QA.delete(key);
    if (j.ok === false) { e.state = 'error'; e.error = j.error; } else { e.state = 'ok'; e.data = j; }
    for (const f of e.then) f(e);
  }, wait);
  return e;
}
const qaKnown = key => { qaFresh(); const e = QA.get(key); return e?.state === 'ok' ? e.data : null; };
const askGet = (url, then, wait) => asked(url, () => api('GET', url), then, wait);
/** Redraws the open dialog if it is this one. */
const redraws = new Map(), once = (k, fn) => redraws.get(k) || (redraws.set(k, fn), fn);
const redrawDlg = kind => once('d:' + kind, () => { if (dlgKind === kind && $('#dlg').open) renderDialog(); });
const cardLater = id => once('c:' + id, () => redrawCard(id));
/** Redraws one card of the Overview, if it is on screen. */
function redrawCard(id) {
  const box = view === 'overview' && $(`[data-card="${id}"]`), c = OV_CARDS.get(id); if (!box || !c) return;
  const body = c.render(), h = box.querySelector('h3'); if (!body) return render();
  keepFocus(() => { [...box.childNodes].forEach(n => { if (n !== h) n.remove(); }); box.insertAdjacentHTML('beforeend', body); c.mounted?.(box); });
}

/* ---------- words ---------- */
const dayIn = m => Math.floor(m / 1440), dayBefore = m => Math.floor((m - 1) / 1440);
const qn = s => `“${esc(s)}”`;
const nDays = n => { n = Math.round(Math.abs(n) * 10) / 10; return n === 1 ? T('1 day') : T('{0} days', FMT.num.format(n)); };
/** A length as people say it: days when it fills them, else hours. */
const sayLen = (m, elapsed) => { m = Math.abs(m); if (elapsed) return m % 1440 ? T('{0} hours', FMT.num.format(m / 60)) : m === 1440 ? T('1 calendar day') : T('{0} calendar days', m / 1440); return m >= dmin() ? nDays(m / dmin()) : m === 60 ? T('1 hour') : T('{0} hours', FMT.num.format(m / 60)); };
const signedMoney = x => (x > 0 ? '+' : x < 0 ? '−' : '') + money(Math.abs(x));
const sayList = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' ' + T('and') + ' ' + a.at(-1);

/** Why a start is where it is, as the end of "… because …". `day`: the day it explains, `id`: the task it is about. */
function because(d, day, id) {
  const on = d.on != null && d.on !== id && task(d.on) ? ' ' + T('(because of its phase, {0})', qn(task(d.on).name)) : '';
  const date = m => { const x = dayIn(m); return x === day ? T('that day') : T('on {0}', sayDate(x)); };
  switch (d.code) {
    case 'project_start': return T('that is when the project starts');
    case 'link': {
      const p = task(d.id), n = qn(d.name), lag = d.lag, len = sayLen(lag, d.elapsed), pct = d.pct;
      if (pct) return pct > 0 ? T('there is a lag of {1}% of the duration of {0}', n, pct) + on : T('it overlaps {0} by {1}% of its duration', n, -pct) + on;
      const s = {
        FS: () => !lag ? T('it waits for {0}, which finishes {1}', n, p ? (dayBefore(p.ef) === day || p.ef === p.es && dayIn(p.es) === day ? T('that day') : T('on {0}', sayDate(fDay(p)))) : T('that day')) : lag > 0 ? T('it starts {1} after {0} finishes', n, len) : T('it starts {1} before {0} finishes', n, len),
        SS: () => !lag ? T('it starts together with {0}', n) : lag > 0 ? T('it starts {1} after {0} starts', n, len) : T('it starts {1} before {0} starts', n, len),
        FF: () => !lag ? T('it has to finish together with {0}', n) : lag > 0 ? T('it has to finish {1} after {0} finishes', n, len) : T('it has to finish {1} before {0} finishes', n, len),
        SF: () => T('it finishes when {0} starts', n),
      }[d.kind];
      return (s ? s() : T('it waits for {0}', n)) + on;
    }
    case 'external': return T('it waits for {0}, in another project', qn(d.label)) + on;
    case 'constraint': {
      const at = d.date == null ? '' : sayDate(d.type[0] === 'f' || d.type === 'mfo' ? dayBefore(d.date) : dayIn(d.date));
      return ({ snet: T('it has a constraint: start no earlier than {0}', at), fnet: T('it has a constraint: finish no earlier than {0}', at), mso: T('it has a constraint: must start on {0}', at), mfo: T('it has a constraint: must finish on {0}', at) }[d.type] || T('it has a date constraint')) + on;
    }
    case 'status': return T('work that hasn\'t started can\'t be scheduled before the status date');
    case 'actual': return T('that is its actual start date');
    case 'manual': return T('it is manually scheduled');
    case 'alap': return T('it is scheduled as late as possible');
    case 'leveling': { const w = d.waitsFor || []; return w.length ? T('leveling delayed it by {0}: {1}', sayLen(d.delay), sayList(w.slice(0, 3).map(x => T('{0} is working on {1} until then', esc(x.who), qn(x.name))))) : T('leveling delayed it by {0}', sayLen(d.delay)); }
    case 'person': return d.who?.length > 1 ? (d.off ? T('{0} are away until then', esc(sayList(d.who))) : T('{0} don\'t work until then', esc(sayList(d.who)))) : d.off ? T('{0} is away until then', esc(d.who?.[0] || '')) : T('{0} doesn\'t work until then', esc(d.who?.[0] || ''));
    case 'task_calendar': return T('its own calendar, {0}, has no working hours before that', qn(d.calendar));
    case 'pause': return T('it is paused until then');
    case 'calendar': return d.holidays?.length ? T('the days before are not working days ({0})', esc(sayList(d.holidays))) : T('the days before are not working days');
    case 'summary': return T('its first task, {0}, starts then', qn(d.name));
    case 'summary_end': return T('its last task, {0}, ends then', qn(d.name));
    default: return T('that is where the plan schedules it');
  }
}
const FIX_SAY = {
  level: () => T('Level resources: delay the conflicting tasks'), level_slack: () => T('Level resources without changing the finish date'),
  reassign: f => T('Reassign “{0}” from {1} to {2}', f.name, f.from, f.to), add_person: f => T('Add {1} to “{0}”', f.name, f.who), assign: f => T('Assign {1} to “{0}”', f.name, f.who),
  overlap: f => T('Start “{0}” {2} before “{1}” ends', f.name, f.withName, sayLen(f.minutes)), shorten: f => T('Shorten “{0}” by {1}', f.name, sayLen(f.minutes)),
  relax_constraint: f => T('Allow “{0}” to start after its fixed date', f.name), drop_constraint: f => T('Remove the date constraint of “{0}”', f.name), move_constraint: f => T('Change the constraint of “{0}” to a date it can meet', f.name),
  move_deadline: f => T('Change the deadline of “{0}” to {1}', f.name, sayDate(offOf(f.date))), progress: f => T('Set the progress of “{0}” to what was planned', f.name),
  link: f => T('Start “{1}” after “{0}” finishes', f.fromName, f.toName), split_task: f => T('Split “{0}” into {1} parts', f.name, f.parts), move_link: f => T('Move the links of “{0}” to its first tasks', f.name),
};
const fixSay = f => (FIX_SAY[f.code] || (() => T('Change the plan')))(f);
/** What a fix does to the plan, in a few words: "Finishes 14 Dec, 2 days earlier · +$320". */
function fixEffect(f) {
  const d = Math.round(f.finishDays * 10) / 10, at = sayDate(offOf(f.after.finishDate));
  return [d ? (d > 0 ? T('finishes {0}, {1} later', at, nDays(d)) : T('finishes {0}, {1} earlier', at, nDays(d))) : T('same finish date, {0}', at),
    Math.abs(f.costDelta) >= .5 ? signedMoney(f.costDelta) : '', f.overDelta > 0 ? plural(f.overDelta, 'adds 1 over-booked day', 'adds {0} over-booked days') : ''].filter(Boolean).join(' · ');
}
function problemSay(p) {
  const n = p.name;
  switch (p.code) {
    case 'late': return T('“{0}” finishes after its deadline', n);
    case 'conflict': return T('“{0}”: its date constraint can\'t be met', n);
    case 'negative_slack': return T('There isn\'t enough time for the tasks that follow “{0}”', n);
    case 'over_booked': return T('{0} is over-booked on {1}', p.who, plural(p.days, '1 day', '{0} days'));
    case 'behind': return T('“{0}” is {1}% done and should be {2}%', n, Math.round(p.done), Math.round(p.expected));
    case 'unassigned': return T('Nobody is assigned to “{0}”', n);
    case 'long': return T('“{0}” lasts {1}, which makes it hard to track', n, sayLen(p.dur));
    case 'no_predecessor': return T('“{0}” has no predecessors', n);
    case 'no_successor': return T('“{0}” has no successors', n);
    case 'summary_link': return T('“{0}” is a phase with links of its own', n);
    default: return n || p.who || T('Problem in the plan');
  }
}

/* ---------- lighting up tasks ---------- */
let litShown = null; // { path, ids, what } while some tasks are lit up
/** Shows these tasks in the Gantt with the rest dimmed, and says what they are above it. */
function showTasks(ids, what, at) {
  litShown = ids?.length ? { path: D.path, ids, what } : null;
  highlightTasks(litShown ? ids : null);
  if (!litShown) return render();
  closeDialog(); if (inspOpen && vw() < 1100) inspOpen = false; if (isPhone()) store('gpane', 'chart');
  const ts = ids.map(task).filter(Boolean), s = Math.min(...ts.map(t => t.es)), f = Math.max(...ts.map(t => t.ef));
  jumpTo(at ?? ts.find(t => t.es === s)?.id);
  // All of them in view: only ever zooms out, and leaves room for the last label.
  const v = $('#main .view'); if (!ts.length || !v || !G) return;
  const room = v.clientWidth - G.tw, need = room - 50 - Math.min(180, room / 3), days = (f - s) / 1440; if (days * dw > need) { dw = Math.max(0.2, need / days); store('dw', dw); render(); }
  $('#main .view').scrollLeft = Math.max(0, X(s) - 30); paintWindow();
}
registerAction('lit-off', () => showTasks(null));
registerCommand({ id: 'lit-off', group: 'view', icon: 'close', label: () => T('Stop highlighting tasks'), keys: 'Escape', when: () => !!litShown && !sel.size, run: () => showTasks(null) });
/* The strip above the view: the scenario one is in (scenarios.js) and the tasks lit up. Only there when needed. */
const STRIPS = [];
STRIPS.push(() => {
  if (litShown && litShown.path !== D.path) { litShown = null; highlightTasks(null); }
  return litShown && view === 'gantt' ? `<div class="strip lit" role="status">${ic('link')}<span class="t"><b>${esc(litShown.what)}</b> · ${plural(litShown.ids.length, '1 task', '{0} tasks')}</span><button class="btn sm" data-act="lit-off">${T('Show everything')}</button></div>` : '';
});
const stripBox = document.createElement('div'); stripBox.id = 'strips'; $('.top').after(stripBox);
registerDrawn(() => { const h = stripBox.offsetHeight; if (setHtml(stripBox, STRIPS.map(f => f()).join('')) && stripBox.offsetHeight !== h) window.dispatchEvent(new Event('resize')); });

/* ---------- why this date ---------- */
let whyAll = null; // the task whose whole chain is unfolded
function whyHtml(w, t) {
  const day = sDay(t), at = sayDate(day), out = [];
  const others = w.steps.filter(s => s.code !== w.driver.code);
  let lead;
  if (w.driver.code === 'actual') lead = w.driver.finished ? T('Started {0} and finished {1}. These are actual dates, so they no longer change.', at, sayDate(fDay(t))) : T('Started {0}. This is an actual date, so it no longer changes.', at);
  else if (w.driver.code === 'summary') lead = T('Starts {0} because {1}.', at, because(w.driver, day, t.id));
  else lead = (t.edur || t.summary ? T('Starts {0} because {1}.', at, because(w.driver, day, t.id)) : T('Falls on {0} because {1}.', at, because(w.driver, day, t.id)));
  const more = [];
  for (const s of others) more.push(s.code === 'calendar' ? (s.holidays?.length ? T('Non-working days in between: {0}.', esc(sayList(s.holidays))) : '') : T('In addition, {0}.', because(s, null, t.id)));
  for (const s of (w.also || []).slice(0, 2)) more.push(T('Also, {0}.', because(s, day, t.id)));
  if (w.end.code === 'status') more.push(T('The remaining work continues on {0}, because it can\'t be scheduled before the status date.', sayDate(dayIn(w.end.resumes))));
  out.push(`<p class="why-say">${lead}</p>`); const rest = more.filter(Boolean).join(' '); if (rest) out.push(`<p class="why-more">${rest}</p>`);

  const chain = w.chain.slice(1), cut = whyAll === t.id || chain.length <= 6 ? chain.length : 5;
  if (chain.length) out.push(`<h6>${T('Tasks that lead to this date')}</h6><ol class="why-chain">${chain.slice(0, cut).map((c, k) => {
    const x = task(c.id), root = k === chain.length - 1;
    return `<li class="${root ? 'root' : ''}"><button data-act="why-go" data-task="${c.id}"><b>${esc(c.name)}</b><small>${esc(x && x.edur === 0 && !x.summary ? sayDate(dayIn(c.start)) : sayRange(dayIn(c.start), Math.max(dayIn(c.start), dayBefore(c.finish))))} · ${because(c.driver, dayIn(c.start), c.id)}</small></button></li>`;
  }).join('')}</ol>${cut < chain.length ? `<button class="ov-more" data-act="why-all">${T('See all {0} steps from the start', chain.length)}</button>` : ''}`);

  // What would have to change, what gives when it slips.
  const facts = [];
  if (w.earlier && !t.done) {
    const g = w.earlier, d = g.without[0], n = nDays(g.gainDays), to = sayDate(dayIn(g.start)), names = g.without.filter(x => x.code === 'link').map(x => qn(x.name));
    const how = d.code === 'link' ? (names.length > 1 ? T('To start earlier, {0} have to finish earlier.', sayList(names)) : T('To start earlier, {0} has to finish earlier.', names[0]))
      : d.code === 'leveling' ? (d.waitsFor?.length ? T('To start earlier, {0} has to be available earlier, or someone else has to do the task.', esc(d.waitsFor[0].who)) : T('To start earlier, the people assigned have to be available earlier.'))
      : d.code === 'constraint' || d.code === 'manual' ? T('To start earlier, change its fixed date.') : d.code === 'alap' ? T('To start earlier, schedule it “as soon as possible”.') : d.code === 'person' ? T('To start earlier, assign the task to someone else.') : d.code === 'status' ? '' : T('To start earlier, that has to change.');
    if (how) facts.push(['behind', `${how} ${T('At most it would start {0} earlier, on {1}, because {2}.', n, to, because(g.next, dayIn(g.start), t.id))}`]);
  }
  if (!t.done && !t.inactive) {
    const next = w.pushes.filter(p => !task(p.id)?.done && p.gap != null).sort((a, b) => a.gap - b.gap)[0], free = next ? next.gap : null;
    const total = t.slack <= 0 ? (t.late || t.slack < 0 ? T('It has no slack: it is already late for the tasks that follow.') : T('It has no slack: if it is delayed, the project is delayed.')) : T('It can be delayed {0} without affecting the finish date or a deadline.', sayLen(t.slack));
    facts.push(['ahead', total + (next ? ' ' + (free <= 0 ? T('If it is delayed, {0} is delayed right away.', qn(next.name)) : T('The first task affected would be {0}, if the delay is over {1}.', qn(next.name), sayLen(free))) : '')]);
  }
  if (facts.length) out.push(`<ul class="why-facts">${facts.map(([i, s]) => `<li>${ic(i)}<span>${s}</span></li>`).join('')}</ul>`);
  if (chain.length) out.push(`<div class="btnrow"><button class="btn sm" data-act="why-chain">${ic('gantt')}${T('Show these tasks in the Gantt')}</button></div>`);
  return out.join('');
}
const sayRange = (a, b) => a === b ? sayDate(a) : `${sayDate(a)} – ${sayDate(b)}`;
const whyUrl = id => '/api/why?id=' + id;
function whyBody(t) {
  const e = askGet(whyUrl(t.id), () => { const b = $('#why'), x = task(inspTask); if (b && x?.id === t.id) keepFocus(() => { b.innerHTML = whyBody(x); b.removeAttribute('aria-busy'); }); }, qaKnown(whyUrl(t.id)) ? 0 : 90);
  return e.state === 'ok' ? whyHtml(e.data, t) : e.state === 'error' ? `<p class="why-more">${esc(tr(e.error))}</p>` : `<p class="why-more wait">${T('Calculating…')}</p>`;
}
registerInspector({ id: 'why', order: 15, label: () => T('Why this date?'), when: t => !t.inactive, render: t => `<div id="why" class="why" tabindex="-1" aria-live="polite">${whyBody(t)}</div>` });
registerAction('why', (el, arg) => { const id = +(arg || el?.dataset.task || primary); if (!task(id)) return; closeDialog(); sel = new Set([id]); primary = anchor = id; ovDetail('why', '#why'); });
registerAction('why-go', el => { const id = +el.dataset.task; if (view === 'gantt') jumpTo(id); else { sel = new Set([id]); primary = anchor = id; render(); } $('#why')?.focus(); });
registerAction('why-all', () => { whyAll = primary; inspector(); $('#why')?.focus(); });
registerAction('why-chain', () => { const w = qaKnown(whyUrl(primary)), t = task(primary); if (w && t) showTasks(w.chain.map(c => c.id), T('Tasks that determine the date of “{0}”', t.name), t.id); });
registerCommand({ id: 'why', group: 'plan', icon: 'help', label: () => T('Why is the task on this date?'), keys: 'W', when: () => primary != null && showsTasks() || primary != null && !!viewDef().details, words: 'because driver explain reason porqué motivo', run: () => act('why') });
registerCommand({ id: 'why-chain', group: 'view', icon: 'gantt', label: () => T('Show what determines the finish date in the Gantt'), when: () => !!lastTask(), words: 'driving path critical cadena', run: () => showFinishChain() });
async function showFinishChain() { const t = lastTask(); if (!t) return; const w = await api('GET', whyUrl(t.id)); if (w.ok) showTasks(w.chain.map(c => c.id), T('Tasks that determine the finish date')); }
for (const m of ['task', 'board-card']) registerMenu(m, () => { const id = m === 'board-card' ? bdMenu?.id : primary; return id != null && sel.size < 2 || m === 'board-card' ? [[`why:${id}`, T('Why this date?'), keyLabel('W'), '', { icon: 'help' }]] : []; });

/* ---------- comparing two plans: what moves and by how much ---------- */
let cmpAll = false;
/** `c` is an answer of /api/compare; names: [before, after]. Dates count from the start of plan a. */
function cmpView(c, names = [T('Now'), T('With the change')]) {
  const off = offOf(c.a.finishDate) - Math.floor((c.a.finish - 1) / 1440), S = m => dayIn(m) + off, F = m => dayBefore(m) + off;
  const rows = [], row = (l, a, b, say, cls = '') => rows.push(`<tr class="${cls}"><th scope="row">${l}</th><td>${a}</td><td>${b}</td><td>${say}</td></tr>`);
  const d = Math.round(c.delta.finishDays * 10) / 10, over = c.b.over - c.a.over, late = c.b.late.length - c.a.late.length, better = x => x < 0 ? 'good' : x > 0 ? 'bad' : '';
  const say = (x, s, z = T('no change')) => x ? `<span class="${better(x)}">${s}</span>` : z;
  row(T('Finish'), esc(sayDate(offOf(c.a.finishDate))), esc(sayDate(offOf(c.b.finishDate))), say(d, d > 0 ? T('{0} later', nDays(d)) : T('{0} earlier', nDays(d))));
  if (c.a.cost || c.b.cost) row(T('Cost'), money(c.a.cost), money(c.b.cost), Math.abs(c.delta.cost) >= .5 ? `<span class="${better(c.delta.cost)}">${signedMoney(c.delta.cost)}</span>` : T('no change'));
  if (c.a.over || c.b.over) row(T('Over-booked days'), c.a.over, c.b.over + (c.b.overWho.length ? ` <small>${esc(sayList(c.b.overWho.slice(0, 3)))}</small>` : ''), say(over, over > 0 ? T('{0} more', over) : T('{0} fewer', -over)));
  if (c.a.late.length || c.b.late.length) row(T('Missed deadlines'), c.a.late.length, c.b.late.length, say(late, late > 0 ? T('{0} more', late) : T('{0} fewer', -late)));
  if (c.a.conflicts.length || c.b.conflicts.length) { const n = c.b.conflicts.length - c.a.conflicts.length; row(T('Constraints that can\'t be met'), c.a.conflicts.length, c.b.conflicts.length, say(n, n > 0 ? T('{0} more', n) : T('{0} fewer', -n))); }
  if (Math.abs(c.delta.work) >= 1) row(T('Work'), fmtHours(c.a.work), fmtHours(c.b.work), (c.delta.work > 0 ? '+' : '−') + fmtHours(Math.abs(c.delta.work)));
  const table = `<table class="cmp-t"><tr><td></td><th scope="col">${esc(names[0])}</th><th scope="col">${esc(names[1])}</th><th scope="col">${T('Change')}</th></tr>${rows.join('')}</table>`;

  const ts = c.tasks.filter(t => (!t.summary || t.edited || t.change !== 'changed') && (t.change !== 'changed' || t.edited || t.start[0] !== t.start[1] || t.finish[0] !== t.finish[1]));
  if (!ts.length) return table + `<p class="mut">${c.settings ? T('No task dates change. Some project settings do.') : c.tasks.length ? T('No task dates change.') : T('No task changes.')}</p>`;
  const val = (p, k) => p[k] ?? p[1 - k]; ts.sort((a, b) => val(a.start, 1) - val(b.start, 1));
  const t0 = Math.min(...ts.flatMap(t => t.start.filter(x => x != null))), t1 = Math.max(...ts.flatMap(t => t.finish.filter(x => x != null))), W = Math.max(1, t1 - t0), pc = m => (m - t0) / W * 100;
  const bar = (t, k, cls) => { const s = t.start[k], f = t.finish[k]; return s == null ? '' : f === s ? `<i class="cdia ${cls}" style="left:${pc(s).toFixed(2)}%"></i>` : `<i class="${cls} ${k && t.crit?.[1] ? 'c' : ''}" style="left:${pc(s).toFixed(2)}%;width:${Math.max(.6, (f - s) / W * 100).toFixed(2)}%"></i>`; };
  const n = cmpAll ? Math.min(ts.length, 400) : Math.min(ts.length, ts.length > 14 ? 12 : 14);
  const body = ts.slice(0, n).map(t => {
    const f = Math.round((t.finishDays ?? 0) * 10) / 10, s = Math.round((t.startDays ?? 0) * 10) / 10, m = f || s;
    const what = t.change === 'added' ? T('new') : t.change === 'removed' ? T('removed') : f ? (f > 0 ? T('{0} later', nDays(f)) : T('{0} earlier', nDays(f))) : s ? (s > 0 ? T('starts {0} later', nDays(s)) : T('starts {0} earlier', nDays(s))) : T('changed');
    const dates = t.change === 'changed' ? (F(t.finish[0]) !== F(t.finish[1]) ? `${mmdd(F(t.finish[0]))} → ${mmdd(F(t.finish[1]))}` : mmdd(F(t.finish[1]))) : mmdd(F(val(t.finish, 1)));
    return `<li class="${t.change}"><span class="n" title="${esc(t.name)}">${esc(t.name)}</span><span class="tr" aria-hidden="true">${bar(t, 0, 'was')}${bar(t, 1, 'is')}</span><span class="v">${what}<small>${dates}</small></span></li>`;
  }).join('');
  const moved = c.moved, heads = [moved ? plural(moved, '1 task changes dates', '{0} tasks change dates') : '', c.added ? plural(c.added, '1 is new', '{0} are new') : '', c.removed ? plural(c.removed, '1 is removed', '{0} are removed') : ''].filter(Boolean);
  return `${table}<div class="cmp-h"><h4>${heads.join(', ') || T('Changes')}</h4><span class="ov-key"><span><i class="cwas"></i>${esc(names[0])}</span><span><i class="cis"></i>${esc(names[1])}</span></span></div>
    <ul class="cmp">${body}</ul>${n < ts.length ? `<button class="ov-more" data-act="cmp-all">${T('See all {0}', ts.length)}</button>` : ''}`;
}
registerAction('cmp-all', () => { cmpAll = true; renderDialog(); });
/** Tries a change without keeping it: { plan, cmp }. `body`: the plan to try it on, when it isn't the open one. */
async function tryFix(key, body = '') {
  const plan = await api('POST', '/api/fix?preview=1&key=' + encodeURIComponent(key), body); if (!plan.ok) return plan;
  const cmp = await api('POST', '/api/compare?a=current&b=body', plan.text); return cmp.ok ? { ok: true, plan, cmp } : cmp;
}
/** Keeps a plan that was litShown first. The plan it was worked out from has to be the one that is open. */
function applyText(text, from, msg) {
  return enqueue(async () => {
    if (D.text !== from) { toast(T('The plan changed in the meantime. Review the result again.'), 'warn'); return false; }
    const j = await api('POST', '/api/save?keep=1&note=' + encodeURIComponent(msg.slice(0, 120)), text);
    if (!j.ok) { if (!j.handled) toast(tr(j.error), 1); return false; }
    const prev = D; closeDialog(); if (j.text !== prev.text) remember(prev.text); accept(j); render(); saved(); announce(prev, j, msg); return true;
  });
}

/* ---------- problems with fixes ---------- */
let fx = null; // { url, codes, at: which problem, key: which fix }
const waitHtml = s => `<div class="why-more wait" role="status">${s}</div>`;
function fxOf(arg) {
  const [kind, ...rest] = String(arg || '').split(':'), v = rest.join(':');
  return { url: kind === 'task' ? '/api/fixes?task=' + v : kind === 'who' ? '/api/fixes?who=' + encodeURIComponent(v) : '/api/fixes', codes: kind === 'code' ? v.split(',') : null, at: 0, key: null };
}
function fxNow() {
  const e = askGet(fx.url, redrawDlg('fixes')); if (e.state !== 'ok') return { e };
  const ps = e.data.problems.filter(p => !fx.codes || fx.codes.includes(p.code)), p = ps[Math.min(fx.at, ps.length - 1)];
  const f = p?.fixes.find(f => f.key === fx.key) || p?.fixes[0], got = f && asked('try:' + f.key, () => tryFix(f.key), redrawDlg('fixes'));
  return { e, ps, p, f, got };
}
registerDialog('fixes', {
  width: 860, open: arg => { fx = fxOf(arg); cmpAll = false; },
  title: () => { const { p } = fxNow(); return p ? esc(problemSay(p)) : T('Solutions'); },
  sub: () => T('The plan doesn\'t change until you apply a solution.'),
  render: () => {
    const { e, ps, p, f, got } = fxNow();
    if (e.state === 'wait') return waitHtml(T('Looking for solutions…'));
    if (e.state === 'error') return `<p>${esc(tr(e.error))}</p>`;
    if (!p) return `<div class="empty">${ic('check')}<p>${T('This problem is already solved.')}</p></div>`;
    const pick = ps.length > 1 ? `<label class="fl fx-pick">${T('Problem')}<select id="fx-at" data-fx="at">${ps.map((x, k) => `<option value="${k}" ${x === p ? 'selected' : ''}>${esc(problemSay(x))}</option>`).join('')}</select></label>` : '';
    if (!p.fixes.length) return `${pick}<p>${T('There is no automatic solution for this problem. Open the task to correct it.')}</p><div class="btnrow">${p.task != null ? `<button class="btn" data-act="fx-open" data-task="${p.task}">${T('Open the task')}</button>` : `<button class="btn" data-act="fx-people">${T('Show workloads')}</button>`}</div>`;
    const opts = p.fixes.map((x, k) => `<label class="fx ${x === f ? 'on' : ''}"><input type="radio" name="fx" id="fx-${k}" data-fx="key" value="${esc(x.key)}" ${x === f ? 'checked' : ''}><span><b>${esc(fixSay(x))}</b><small>${esc(upFirst(fixEffect(x)))}</small>${x.yields ? `<small class="w">${T('Accepts the problem without solving it')}</small>` : !x.solves ? `<small class="w">${T('Solves part of it')}</small>` : ''}</span></label>`).join('');
    const cmp = got.state === 'ok' ? cmpView(got.data.cmp) : got.state === 'error' ? `<p>${esc(tr(got.error))}</p>` : waitHtml(T('Calculating…'));
    return `${pick}<div class="fx-cols"><fieldset class="fxs"><legend>${T('Possible solutions')}</legend>${opts}</fieldset><div class="fx-out" aria-live="polite">${cmp}</div></div>`;
  },
  foot: () => { const { f, got } = fxNow(); return f ? `<button class="btn" data-act="dlg-close">${T('Cancel')}</button><button class="btn primary" id="fx-apply" data-act="fx-apply" ${got?.state === 'ok' ? '' : 'disabled'}>${T('Apply')}</button>` : ''; },
});
const upFirst = s => s.charAt(0).toUpperCase() + s.slice(1);
registerAction('fixes', (el, arg) => openDialog('fixes', arg));
registerAction('fx-open', el => { closeDialog(); openDetails(+el.dataset.task); });
registerAction('fx-people', () => { closeDialog(); setView('resources'); });
registerAction('fx-apply', () => { const { f, got } = fxNow(); if (got?.state === 'ok') applyText(got.data.plan.text, qaOf.text, fixSay(f)); });
document.addEventListener('change', e => {
  const k = e.target.dataset?.fx; if (!k || !fx) return;
  cmpAll = false; if (k === 'at') { fx.at = +e.target.value; fx.key = null; } else fx.key = e.target.value;
  renderDialog();
});

/* Every problem of the app says what can be done about it. The best idea is written out once the engine has tried it. */
function fixesFor(x) {
  const arg = x.person ? 'who:' + x.person : x.task != null ? 'task:' + x.task : x.filter === 'unassigned' ? 'code:unassigned' : null; if (!arg) return;
  const own = x.person || ['flag', 'pin', 'behind', 'info'].includes(x.icon); if (!own) return;
  x.fixes = (x.fixes || []).filter(f => f[0] !== 'level');
  const all = qaKnown('/api/fixes'), p = all?.problems.find(p => x.person ? p.who === x.person : x.task != null ? p.task === x.task && p.code === { flag: 'late', pin: 'conflict', behind: 'behind' }[x.icon] : p.code === 'unassigned'), best = p?.fixes.find(f => !f.yields) || p?.fixes[0];
  // Without a status date the engine can't tell who is behind, so it has nothing to propose.
  if (x.icon === 'behind' && D.status == null) x.fixes.unshift(['ov-progress', T('Update progress')]);
  else if (!all || best) x.fixes.unshift([`fixes:${arg}`, T('See fixes')]);
  if (x.icon === 'flag') x.fixes.push([`why:${x.task}`, T('Why?')]);
  if (best) x.best = { say: fixSay(best), effect: fixEffect(best), arg };
}
/** The line under a problem with the best idea and its effect. */
const bestHtml = x => x.best ? `<span class="best">${ic('arrow')}<span>${esc(x.best.say)}<small>${esc(upFirst(x.best.effect))}</small></span></span>` : '';
/** Asks for the ideas of every problem; the menu and the card show them when they come. */
const askFixes = () => D.tasks.length && askGet('/api/fixes', once('fixes', () => { if ($('#menu')?.dataset.for === 'issues') refreshMenu(); redrawCard('attention'); }), 60);

/* ---------- leveling, with a look first ---------- */
let lv = null;
const lvText = () => toText({ ...model(), leveling: { ...D.leveling, ...lv } }).text, lvBusy = () => D.loads.some(l => l.over > 0), lvDone = () => D.tasks.some(t => t.delay > 0);
const lvTry = () => asked(`level:${JSON.stringify(lv)}`, () => tryFix('level', lvText()), redrawDlg('leveling'));
registerDialog('leveling', {
  title: () => T('Level resources'), width: 860, sub: () => T('Delays tasks so nobody works more than their available hours. Links and durations don\'t change.'),
  open: () => { lv = { slack: !!D.leveling.slack, split: !!D.leveling.split, order: D.leveling.order }; cmpAll = false; },
  render: () => {
    const over = D.loads.filter(l => l.over > 0), e = over.length || lvDone() ? lvTry() : null;
    if (!e) return `<div class="empty">${ic('check')}<p>${T('Nobody is over-booked. There is nothing to level.')}</p></div>`;
    const same = e.state === 'ok' && !e.data.cmp.tasks.length, left = e.data?.cmp.b;
    const lead = e.state !== 'ok' ? '' : same ? (over.length ? T('No task can move with these options. Try different ones.') : T('The plan is already leveled. No task changes dates.'))
      : [Math.abs(e.data.cmp.delta.finishDays) < .05 ? T('The finish date stays the same: {0}.', sayDate(offOf(left.finishDate))) : e.data.cmp.delta.finishDays > 0 ? T('The project would finish {0}, {1} later.', sayDate(offOf(left.finishDate)), nDays(e.data.cmp.delta.finishDays)) : T('The project would finish {0}, {1} earlier.', sayDate(offOf(left.finishDate)), nDays(e.data.cmp.delta.finishDays)),
        left.over ? plural(left.over, '1 day would still be over-booked ({1}).', '{0} days would still be over-booked ({1}).', sayList(left.overWho)) : T('Nobody would be over-booked.')].join(' ');
    const opt = (k, l, h) => `<label class="fl chk"><input type="checkbox" id="lv-${k}" data-lv="${k}" ${lv[k] ? 'checked' : ''}><span>${l}<small class="hint">${h}</small></span></label>`;
    return `<div class="fx-cols"><div class="lvo">${opt('slack', T('Only within slack'), T('Doesn\'t change the project\'s finish date'))}${opt('split', T('Can pause work under way'), T('Can split a task instead of delaying all of it'))}
      <label class="fl">${T('Which task moves first')}<select id="lv-order" data-lv="order">${[['standard', T('Lowest priority, most slack')], ['priority', T('Lowest priority, then the later task')], ['id', T('The later task (by ID)')]].map(([v, l]) => `<option value="${v}" ${lv.order === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${lvDone() ? `<div class="btnrow"><button class="btn sm" data-act="lv-clear">${T('Clear leveling')}</button></div><span class="hint">${T('Returns the tasks that leveling delayed to their original dates.')}</span>` : ''}</div>
      <div class="fx-out" aria-live="polite">${e.state === 'wait' ? waitHtml(T('Calculating the leveling…')) : e.state === 'error' ? `<p>${esc(tr(e.error))}</p>` : `<p class="lead">${esc(lead)}</p>${same ? '' : cmpView(e.data.cmp)}`}</div></div>`;
  },
  foot: () => { const e = lvBusy() || lvDone() ? lvTry() : null; return `<button class="btn" data-act="dlg-close">${e ? T('Cancel') : T('Close')}</button>${e ? `<button class="btn primary" id="lv-apply" data-act="lv-apply" ${e.state === 'ok' && e.data.cmp.tasks.length ? '' : 'disabled'}>${T('Apply leveling')}</button>` : ''}`; },
});
document.addEventListener('change', e => { const k = e.target.dataset?.lv; if (!k || !lv) return; lv[k] = k === 'order' ? e.target.value : e.target.checked; renderDialog(); });
registerAction('lv-apply', () => { const e = lvTry(); if (e.state === 'ok') applyText(e.data.plan.text, qaOf.text, plural(e.data.cmp.moved, 'Plan leveled: 1 task changed dates', 'Plan leveled: {0} tasks changed dates')); });
registerAction('lv-clear', () => { closeDialog(); act('unlevel'); });

/* ---------- schedule health ---------- */
/* What each check means: its name, why it matters, what is wrong ({0} how many, {1} of how many) and what fixes it. */
const HEALTH = {
  logic: { n: () => T('Every task is linked'), w: () => T('If links are missing, a delay in one task doesn\'t show in the others and the dates look better than they are.'), bad: c => plural(c.count, '1 of {1} tasks has no predecessor or no successor.', '{0} of {1} tasks have no predecessor or no successor.', c.total), fix: 'no_predecessor,no_successor' },
  leads: { n: () => T('Linked tasks don\'t overlap'), w: () => T('With an overlap, the second task starts before the first one is finished.'), bad: c => plural(c.count, '1 of {1} links has an overlap.', '{0} of {1} links have an overlap.', c.total) },
  lags: { n: () => T('Few links have a lag'), w: () => T('A lag in a link has no name and nobody in charge. If it stands for something, such as an approval, make it a task.'), bad: c => plural(c.count, '1 of {1} links has a lag.', '{0} of {1} links have a lag.', c.total) },
  link_types: { n: () => T('Most links are finish to start'), w: () => T('Other kinds of links are harder to understand and easier to get wrong.'), bad: c => plural(c.count, '1 of {1} links is of another kind.', '{0} of {1} links are of another kind.', c.total) },
  hard_constraints: { n: () => T('Few fixed dates'), w: () => T('A fixed date doesn\'t change when the work before it is late, so the plan doesn\'t show the delay.'), bad: c => plural(c.count, '1 of {1} tasks has a fixed date.', '{0} of {1} tasks have a fixed date.', c.total), fix: 'conflict' },
  high_slack: { n: () => T('No task has too much slack'), w: () => T('More than 44 days of slack usually means a link is missing.'), bad: c => plural(c.count, '1 of {1} tasks has more than 44 days of slack.', '{0} of {1} tasks have more than 44 days of slack.', c.total), fix: 'no_successor' },
  negative_slack: { n: () => T('There is enough time for every task'), w: () => T('Checks whether tasks can meet their deadlines and fixed dates.'), bad: c => plural(c.count, '1 of {1} tasks doesn\'t have enough time.', '{0} of {1} tasks don\'t have enough time.', c.total), fix: 'late,conflict,negative_slack' },
  long_tasks: { n: () => T('Tasks are short enough to track'), w: () => T('In a task of more than 44 days, delays are noticed too late.'), bad: c => plural(c.count, '1 of {1} tasks lasts more than 44 days.', '{0} of {1} tasks last more than 44 days.', c.total), fix: 'long' },
  invalid_dates: { n: () => T('Actual dates are in the past and planned dates in the future'), w: () => T('If there is an actual finish in the future, or unfinished work in the past, the forecast is wrong.'), bad: c => plural(c.count, '1 of {1} tasks has a date that doesn\'t match the status date.', '{0} of {1} tasks have a date that doesn\'t match the status date.', c.total), no: () => T('Requires a status date.') },
  resources: { n: () => T('Every task has people assigned'), w: () => T('Work without people or a cost isn\'t counted in the workload or the budget.'), bad: c => plural(c.count, '1 of {1} tasks has no people and no cost.', '{0} of {1} tasks have no people and no cost.', c.total), fix: 'unassigned' },
  missed_tasks: { n: () => T('Tasks finish on their baseline dates'), w: () => T('If tasks have been finishing later than the baseline, the next ones will probably be late too.'), bad: c => plural(c.count, '1 of {1} tasks that should be finished is late against the baseline.', '{0} of {1} tasks that should be finished are late against the baseline.', c.total), no: () => T('Requires a baseline and a status date later than the finish of some task.'), fix: 'behind' },
  critical_path: { n: () => T('A delay on the critical path changes the finish date'), w: () => T('Tested by delaying a critical task. If the finish date doesn\'t change, a link is missing or a fixed date prevents it.'), bad: () => T('When a critical task is delayed, the finish date isn\'t delayed by the same amount.'), no: () => T('Requires an unfinished critical task.'), fix: 'no_successor' },
  cpli: { n: () => T('The committed date can be met'), w: () => T('Compares the time and the work remaining until the baseline finish or the last deadline.'), bad: () => T('There is more work remaining than time until the committed date.'), no: () => T('Requires a baseline or a deadline.'), fix: 'late,negative_slack' },
  bei: { n: () => T('Tasks are finished at the planned pace'), w: () => T('Compares the tasks finished with those the baseline says should be.'), bad: c => T('{0} of the {1} tasks that should be finished are finished.', c.count, c.total), no: () => T('Requires a baseline and a status date later than the finish of some task.'), fix: 'behind' },
};
const healthOf = then => askGet('/api/health', then, 30);
/** One check: icon, name, what is wrong and what can be done about it. */
function checkHtml(c, full) {
  const h = HEALTH[c.code]; if (!h) return '';
  const fixes = c.pass === false && h.fix && qaKnown('/api/fixes')?.problems.some(p => h.fix.split(',').includes(p.code) && p.fixes.length);
  return `<li class="${c.pass === false ? 's1' : c.pass ? '' : 'na'}">${ic(c.pass === false ? 'warning' : c.pass ? 'check' : 'minus')}<div><b>${h.n()}</b><small>${c.pass === false ? h.bad(c) + ' ' : c.pass === null ? T('Not measured.') + ' ' + (h.no?.() || T('There is nothing to measure yet.')) + ' ' : ''}${full && c.pass !== null || c.pass === false ? h.w() : ''}</small>
    ${c.pass === false && (c.tasks.length || fixes) ? `<span class="btnrow">${c.tasks.length ? `<button class="btn sm" data-act="health-show:${c.code}">${plural(c.tasks.length, 'Show the task', 'Show the {0} tasks')}</button>` : ''}${fixes ? `<button class="btn sm" data-act="fixes:code:${h.fix}">${T('See fixes')}</button>` : ''}</span>` : ''}</div></li>`;
}
const healthSay = j => { const n = j.passed + j.failed; return !n ? T('There is nothing to measure yet.') : !j.failed ? T('The plan meets all {0} criteria that can be checked.', n) : T('The plan meets {0} of the {1} criteria that can be checked.', j.passed, n); };
registerOverviewCard({
  id: 'health', order: 24, size: 'side', title: () => T('Quality of the plan'), when: () => ovLeaves().length > 1, render: () => {
    const e = healthOf(cardLater('health')); if (e.state === 'error') return `<p class="ov-say">${esc(tr(e.error))}</p>`; if (e.state === 'wait') return waitHtml(T('Checking the plan…'));
    const bad = e.data.checks.filter(c => c.pass === false);
    return `<p class="ov-say">${healthSay(e.data)}</p>${bad.length ? `<ul class="health">${bad.slice(0, 2).map(c => checkHtml(c)).join('')}</ul>` : ''}<button class="ov-more" data-act="health">${bad.length > 2 ? T('See the other {0} and all the criteria', bad.length - 2) : T('See the criteria')}</button>`;
  },
});
registerDialog('health', {
  title: () => T('Quality of the plan'), width: 720, open: () => askGet('/api/fixes', redrawDlg('health')),
  sub: () => { const e = healthOf(redrawDlg('health')); return e.state === 'ok' ? healthSay(e.data) : ''; },
  render: () => {
    const e = healthOf(redrawDlg('health')); if (e.state !== 'ok') return e.state === 'error' ? `<p>${esc(tr(e.error))}</p>` : waitHtml(T('Checking the plan…'));
    const of = v => e.data.checks.filter(c => c.pass === v), sec = (t, l, full) => l.length ? `<h4>${t}</h4><ul class="health">${l.map(c => checkHtml(c, full)).join('')}</ul>` : '';
    return sec(T('To review'), of(false), true) + sec(T('Correct'), of(true), true) + sec(T('Not measured'), of(null)) + `<p class="hint">${T('These are guidelines from the DCMA 14-point assessment. They check how the plan is built; they don\'t judge whether the estimated durations are right.')}</p>`;
  },
});
registerAction('health', () => openDialog('health'));
registerAction('health-show', (el, code) => { const c = qaKnown('/api/health')?.checks.find(c => c.code === code); if (c) showTasks(c.tasks, HEALTH[code].n()); });
registerCommand({ id: 'health', group: 'plan', icon: 'check', label: () => T('Check the quality of the plan'), words: 'dcma quality salud calidad', run: () => openDialog('health') });
registerCommand({ id: 'fixes', group: 'plan', icon: 'warning', label: () => T('See solutions for the problems'), when: () => issues().length > 0, words: 'fix solve repair arreglar solución', run: () => openDialog('fixes', '') });

addStrings('es', {
  'and': 'y', '{0} hours': '{0} horas', '1 hour': '1 hora', '1 calendar day': '1 día natural', '{0} calendar days': '{0} días naturales', 'that day': 'ese día', 'on {0}': 'el {0}', '(because of its phase, {0})': '(por la fecha de su fase, {0})',
  'that is when the project starts': 'ese día empieza el proyecto', 'it waits for {0}': 'espera a {0}', 'it waits for {0}, which finishes {1}': 'espera a {0}, que termina {1}', 'it starts {1} after {0} finishes': 'empieza {1} después de que termine {0}', 'it starts {1} before {0} finishes': 'empieza {1} antes de que termine {0}',
  'it starts together with {0}': 'empieza junto con {0}', 'it starts {1} after {0} starts': 'empieza {1} después de que empiece {0}', 'it starts {1} before {0} starts': 'empieza {1} antes de que empiece {0}', 'it has to finish together with {0}': 'debe terminar junto con {0}', 'it has to finish {1} after {0} finishes': 'debe terminar {1} después de {0}', 'it has to finish {1} before {0} finishes': 'debe terminar {1} antes de {0}', 'it finishes when {0} starts': 'termina cuando empieza {0}',
  'there is a lag of {1}% of the duration of {0}': 'deja un retraso del {1}% de la duración de {0}', 'it overlaps {0} by {1}% of its duration': 'se traslapa con {0} un {1}% de su duración', 'it waits for {0}, in another project': 'espera a {0}, en otro proyecto',
  'it has a constraint: start no earlier than {0}': 'tiene la restricción de no empezar antes del {0}', 'it has a constraint: finish no earlier than {0}': 'tiene la restricción de no terminar antes del {0}', 'it has a constraint: must start on {0}': 'tiene la restricción de empezar el {0}', 'it has a constraint: must finish on {0}': 'tiene la restricción de terminar el {0}', 'it has a date constraint': 'tiene una restricción de fecha',
  'work that hasn\'t started can\'t be scheduled before the status date': 'el trabajo sin empezar no se puede programar antes de la fecha de estado', 'that is its actual start date': 'esa es su fecha real de comienzo', 'it is manually scheduled': 'tiene programación manual', 'it is scheduled as late as possible': 'está programada lo más tarde posible',
  'leveling delayed it by {0}: {1}': 'al redistribuir se pospuso {0}: {1}', 'leveling delayed it by {0}': 'al redistribuir se pospuso {0}', '{0} is working on {1} until then': '{0} trabaja en {1} hasta esa fecha', '{0} are away until then': '{0} no están disponibles hasta esa fecha', '{0} don\'t work until then': '{0} no trabajan hasta esa fecha', '{0} is away until then': '{0} no está disponible hasta esa fecha', '{0} doesn\'t work until then': '{0} no trabaja hasta esa fecha',
  'its own calendar, {0}, has no working hours before that': 'su calendario, {0}, no tiene horas laborables antes', 'it is paused until then': 'está en pausa hasta esa fecha', 'the days before are not working days ({0})': 'los días anteriores no son laborables ({0})', 'the days before are not working days': 'los días anteriores no son laborables', 'its first task, {0}, starts then': 'ese día empieza su primera tarea, {0}', 'its last task, {0}, ends then': 'ese día termina su última tarea, {0}', 'that is where the plan schedules it': 'así quedó programada en el plan',
  'Level resources: delay the conflicting tasks': 'Redistribuir: posponer las tareas en conflicto', 'Level resources without changing the finish date': 'Redistribuir sin cambiar la fecha de fin', 'Reassign “{0}” from {1} to {2}': 'Reasignar “{0}” de {1} a {2}', 'Add {1} to “{0}”': 'Agregar a {1} a “{0}”', 'Assign {1} to “{0}”': 'Asignar a {1} a “{0}”', 'Start “{0}” {2} before “{1}” ends': 'Empezar “{0}” {2} antes de que termine “{1}”', 'Shorten “{0}” by {1}': 'Reducir {1} la duración de “{0}”',
  'Allow “{0}” to start after its fixed date': 'Permitir que “{0}” empiece después de su fecha fija', 'Remove the date constraint of “{0}”': 'Quitar la restricción de fecha de “{0}”', 'Change the constraint of “{0}” to a date it can meet': 'Cambiar la restricción de “{0}” a una fecha que se pueda cumplir', 'Change the deadline of “{0}” to {1}': 'Cambiar la fecha límite de “{0}” al {1}', 'Set the progress of “{0}” to what was planned': 'Marcar “{0}” con el avance planeado', 'Start “{1}” after “{0}” finishes': 'Empezar “{1}” cuando termine “{0}”', 'Split “{0}” into {1} parts': 'Dividir “{0}” en {1} partes', 'Move the links of “{0}” to its first tasks': 'Pasar los vínculos de “{0}” a sus primeras tareas', 'Change the plan': 'Cambiar el plan',
  'finishes {0}, {1} later': 'termina el {0}, {1} después', 'finishes {0}, {1} earlier': 'termina el {0}, {1} antes', 'same finish date, {0}': 'misma fecha de fin, {0}', 'adds 1 over-booked day': 'agrega 1 día de sobrecarga', 'adds {0} over-booked days': 'agrega {0} días de sobrecarga',
  'There isn\'t enough time for the tasks that follow “{0}”': 'No alcanza el tiempo para las tareas que siguen a “{0}”', '“{0}” is {1}% done and should be {2}%': '“{0}” lleva {1}% de avance y debería llevar {2}%', 'Nobody is assigned to “{0}”': '“{0}” no tiene personas asignadas', '“{0}” lasts {1}, which makes it hard to track': '“{0}” dura {1}: es difícil darle seguimiento', '“{0}” has no predecessors': '“{0}” no tiene predecesoras', '“{0}” has no successors': '“{0}” no tiene sucesoras', '“{0}” is a phase with links of its own': '“{0}” es una fase con vínculos propios', 'Problem in the plan': 'Problema en el plan',
  'Stop highlighting tasks': 'Quitar el resaltado de las tareas', 'Show everything': 'Mostrar todo',
  'Why this date?': '¿Por qué esta fecha?', 'Why?': '¿Por qué?', 'Why is the task on this date?': '¿Por qué la tarea cae en esta fecha?', 'Calculating…': 'Calculando…',
  'Started {0} and finished {1}. These are actual dates, so they no longer change.': 'Empezó el {0} y terminó el {1}. Son fechas reales, así que ya no cambian.', 'Started {0}. This is an actual date, so it no longer changes.': 'Empezó el {0}. Es una fecha real, así que ya no cambia.', 'Starts {0} because {1}.': 'Empieza el {0} porque {1}.', 'Falls on {0} because {1}.': 'Cae el {0} porque {1}.', 'Non-working days in between: {0}.': 'Días no laborables intermedios: {0}.', 'In addition, {0}.': 'Además, {0}.', 'Also, {0}.': 'También, {0}.',
  'The remaining work continues on {0}, because it can\'t be scheduled before the status date.': 'El trabajo pendiente continúa el {0}, porque no se puede programar antes de la fecha de estado.', 'Tasks that lead to this date': 'Tareas que llevan a esta fecha', 'See all {0} steps from the start': 'Ver los {0} pasos desde el inicio',
  'To start earlier, {0} have to finish earlier.': 'Para que empiece antes, {0} tienen que terminar antes.', 'To start earlier, {0} has to finish earlier.': 'Para que empiece antes, {0} tiene que terminar antes.', 'To start earlier, {0} has to be available earlier, or someone else has to do the task.': 'Para que empiece antes, {0} tiene que estar disponible antes, o la tarea debe hacerla otra persona.', 'To start earlier, the people assigned have to be available earlier.': 'Para que empiece antes, las personas asignadas tienen que estar disponibles antes.', 'To start earlier, change its fixed date.': 'Para que empiece antes, cambia la fecha fijada.', 'To start earlier, schedule it “as soon as possible”.': 'Para que empiece antes, prográmala “lo antes posible”.', 'To start earlier, assign the task to someone else.': 'Para que empiece antes, asigna la tarea a otra persona.', 'To start earlier, that has to change.': 'Para que empiece antes, eso tiene que cambiar.',
  'At most it would start {0} earlier, on {1}, because {2}.': 'Como máximo empezaría {0} antes, el {1}, porque {2}.', 'It has no slack: it is already late for the tasks that follow.': 'No tiene holgura: ya va atrasada para las tareas que siguen.', 'It has no slack: if it is delayed, the project is delayed.': 'No tiene holgura: si se atrasa, se atrasa el proyecto.', 'It can be delayed {0} without affecting the finish date or a deadline.': 'Puede atrasarse {0} sin cambiar la fecha de fin ni una fecha límite.', 'If it is delayed, {0} is delayed right away.': 'Si se atrasa, {0} se atrasa de inmediato.', 'The first task affected would be {0}, if the delay is over {1}.': 'La primera tarea afectada sería {0}, si se atrasa más de {1}.',
  'Show these tasks in the Gantt': 'Ver estas tareas en el Gantt', 'Tasks that determine the date of “{0}”': 'Tareas que determinan la fecha de “{0}”', 'Tasks that determine the finish date': 'Tareas que determinan la fecha de fin', 'Show what determines the finish date in the Gantt': 'Ver en el Gantt qué determina la fecha de fin',
  'Now': 'Ahora', 'With the change': 'Con el cambio', 'no change': 'sin cambio', '{0} earlier': '{0} antes', '{0} more': '{0} más', '{0} fewer': '{0} menos', 'Over-booked days': 'Días con sobrecarga', 'Missed deadlines': 'Fechas límite incumplidas', 'Constraints that can\'t be met': 'Restricciones que no se pueden cumplir', 'Change': 'Cambio',
  'No task dates change. Some project settings do.': 'Las fechas de las tareas no cambian. Cambian algunos ajustes del proyecto.', 'No task dates change.': 'No cambia la fecha de ninguna tarea.', 'No task changes.': 'No cambia ninguna tarea.', 'new': 'nueva', 'removed': 'eliminada', 'changed': 'cambiada', 'starts {0} later': 'empieza {0} después', 'starts {0} earlier': 'empieza {0} antes', '1 task changes dates': '1 tarea cambia de fecha', '{0} tasks change dates': '{0} tareas cambian de fecha', '1 is new': '1 es nueva', '{0} are new': '{0} son nuevas', '1 is removed': 'se elimina 1', '{0} are removed': 'se eliminan {0}', 'Changes': 'Cambios',
  'The plan changed in the meantime. Review the result again.': 'El plan cambió mientras tanto. Revisa de nuevo el resultado.', 'Solutions': 'Soluciones', 'The plan doesn\'t change until you apply a solution.': 'El plan no cambia hasta que apliques una solución.', 'Looking for solutions…': 'Buscando soluciones…', 'This problem is already solved.': 'Este problema ya está resuelto.', 'Problem': 'Problema', 'There is no automatic solution for this problem. Open the task to correct it.': 'No hay una solución automática para este problema. Abre la tarea para corregirlo.', 'Open the task': 'Abrir la tarea', 'Accepts the problem without solving it': 'Acepta el problema, no lo resuelve', 'Solves part of it': 'Lo resuelve en parte', 'Possible solutions': 'Posibles soluciones', 'Apply': 'Aplicar', 'See fixes': 'Ver soluciones',
  'Level resources…': 'Redistribuir recursos…', 'with a preview': 'con vista previa', 'Delays tasks so nobody works more than their available hours. Links and durations don\'t change.': 'Pospone tareas para que nadie trabaje más de sus horas disponibles. Los vínculos y las duraciones no cambian.', 'Nobody is over-booked. There is nothing to level.': 'Nadie tiene sobrecarga. No hay nada que redistribuir.', 'No task can move with these options. Try different ones.': 'Con estas opciones no se puede mover ninguna tarea. Prueba con otras.', 'The plan is already leveled. No task changes dates.': 'El plan ya está redistribuido. Ninguna tarea cambia de fecha.',
  'The finish date stays the same: {0}.': 'La fecha de fin se mantiene: {0}.', 'The project would finish {0}, {1} later.': 'El proyecto terminaría el {0}, {1} después.', 'The project would finish {0}, {1} earlier.': 'El proyecto terminaría el {0}, {1} antes.', '1 day would still be over-booked ({1}).': 'Quedaría 1 día con sobrecarga ({1}).', '{0} days would still be over-booked ({1}).': 'Quedarían {0} días con sobrecarga ({1}).', 'Nobody would be over-booked.': 'Nadie quedaría con sobrecarga.', 'Doesn\'t change the project\'s finish date': 'No cambia la fecha de fin del proyecto', 'Can split a task instead of delaying all of it': 'Puede dividir una tarea en lugar de posponerla completa', 'Returns the tasks that leveling delayed to their original dates.': 'Regresa a su fecha original las tareas pospuestas al redistribuir.', 'Calculating the leveling…': 'Calculando la redistribución…', 'Apply leveling': 'Redistribuir', 'Plan leveled: 1 task changed dates': 'Plan redistribuido: 1 tarea cambió de fecha', 'Plan leveled: {0} tasks changed dates': 'Plan redistribuido: {0} tareas cambiaron de fecha',
  'Every task is linked': 'Todas las tareas están vinculadas', 'If links are missing, a delay in one task doesn\'t show in the others and the dates look better than they are.': 'Si faltan vínculos, el atraso de una tarea no se refleja en las demás y las fechas parecen mejores de lo que son.', '1 of {1} tasks has no predecessor or no successor.': 'A 1 de {1} tareas le falta una predecesora o una sucesora.', '{0} of {1} tasks have no predecessor or no successor.': 'A {0} de {1} tareas les falta una predecesora o una sucesora.',
  'Linked tasks don\'t overlap': 'Las tareas vinculadas no se traslapan', 'With an overlap, the second task starts before the first one is finished.': 'Si se traslapan, la segunda tarea empieza cuando la primera aún no termina.', '1 of {1} links has an overlap.': '1 de {1} vínculos tiene traslape.', '{0} of {1} links have an overlap.': '{0} de {1} vínculos tienen traslape.',
  'Few links have a lag': 'Pocos vínculos con retraso', 'A lag in a link has no name and nobody in charge. If it stands for something, such as an approval, make it a task.': 'El retraso de un vínculo no tiene nombre ni responsable. Si representa algo, como una aprobación, conviértelo en tarea.', '1 of {1} links has a lag.': '1 de {1} vínculos tiene retraso.', '{0} of {1} links have a lag.': '{0} de {1} vínculos tienen retraso.',
  'Most links are finish to start': 'La mayoría de los vínculos son de fin a comienzo', 'Other kinds of links are harder to understand and easier to get wrong.': 'Los otros tipos de vínculo son más difíciles de entender y es más fácil equivocarse.', '1 of {1} links is of another kind.': '1 de {1} vínculos es de otro tipo.', '{0} of {1} links are of another kind.': '{0} de {1} vínculos son de otro tipo.',
  'Few fixed dates': 'Pocas fechas fijas', 'A fixed date doesn\'t change when the work before it is late, so the plan doesn\'t show the delay.': 'Una fecha fija no cambia cuando se atrasa el trabajo anterior, así que el plan no muestra el atraso.', '1 of {1} tasks has a fixed date.': '1 de {1} tareas tiene una fecha fija.', '{0} of {1} tasks have a fixed date.': '{0} de {1} tareas tienen una fecha fija.',
  'No task has too much slack': 'Ninguna tarea tiene demasiada holgura', 'More than 44 days of slack usually means a link is missing.': 'Más de 44 días de holgura suele indicar que falta un vínculo.', '1 of {1} tasks has more than 44 days of slack.': '1 de {1} tareas tiene más de 44 días de holgura.', '{0} of {1} tasks have more than 44 days of slack.': '{0} de {1} tareas tienen más de 44 días de holgura.',
  'There is enough time for every task': 'El tiempo alcanza para todas las tareas', 'Checks whether tasks can meet their deadlines and fixed dates.': 'Revisa si las tareas pueden cumplir sus fechas límite y sus fechas fijas.', '1 of {1} tasks doesn\'t have enough time.': 'A 1 de {1} tareas no le alcanza el tiempo.', '{0} of {1} tasks don\'t have enough time.': 'A {0} de {1} tareas no les alcanza el tiempo.',
  'Tasks are short enough to track': 'Las tareas son cortas y es fácil darles seguimiento', 'In a task of more than 44 days, delays are noticed too late.': 'En una tarea de más de 44 días, los atrasos se notan demasiado tarde.', '1 of {1} tasks lasts more than 44 days.': '1 de {1} tareas dura más de 44 días.', '{0} of {1} tasks last more than 44 days.': '{0} de {1} tareas duran más de 44 días.',
  'Actual dates are in the past and planned dates in the future': 'Las fechas reales están en el pasado y las planeadas, en el futuro', 'If there is an actual finish in the future, or unfinished work in the past, the forecast is wrong.': 'Si hay un fin real en una fecha futura, o trabajo pendiente en una fecha pasada, el pronóstico es incorrecto.', '1 of {1} tasks has a date that doesn\'t match the status date.': '1 de {1} tareas tiene una fecha que no corresponde con la fecha de estado.', '{0} of {1} tasks have a date that doesn\'t match the status date.': '{0} de {1} tareas tienen una fecha que no corresponde con la fecha de estado.', 'Requires a status date.': 'Requiere una fecha de estado.',
  'Every task has people assigned': 'Todas las tareas tienen personas asignadas', 'Work without people or a cost isn\'t counted in the workload or the budget.': 'El trabajo sin personas ni costo no se cuenta en la carga de trabajo ni en el presupuesto.', '1 of {1} tasks has no people and no cost.': '1 de {1} tareas no tiene personas ni costo.', '{0} of {1} tasks have no people and no cost.': '{0} de {1} tareas no tienen personas ni costo.',
  'Tasks finish on their baseline dates': 'Las tareas terminan en la fecha de la línea base', 'If tasks have been finishing later than the baseline, the next ones will probably be late too.': 'Si las tareas han terminado después de su línea base, es probable que las siguientes también se atrasen.', '1 of {1} tasks that should be finished is late against the baseline.': '1 de las {1} tareas que debían haber terminado va atrasada respecto a la línea base.', '{0} of {1} tasks that should be finished are late against the baseline.': '{0} de las {1} tareas que debían haber terminado van atrasadas respecto a la línea base.', 'Requires a baseline and a status date later than the finish of some task.': 'Requiere una línea base y una fecha de estado posterior al fin de alguna tarea.',
  'A delay on the critical path changes the finish date': 'Un atraso en la ruta crítica cambia la fecha de fin', 'Tested by delaying a critical task. If the finish date doesn\'t change, a link is missing or a fixed date prevents it.': 'Se prueba atrasando una tarea crítica. Si la fecha de fin no cambia, falta un vínculo o hay una fecha fija que lo impide.', 'When a critical task is delayed, the finish date isn\'t delayed by the same amount.': 'Al atrasar una tarea crítica, la fecha de fin no se atrasa lo mismo.', 'Requires an unfinished critical task.': 'Requiere una tarea crítica sin terminar.',
  'The committed date can be met': 'La fecha comprometida se puede cumplir', 'Compares the time and the work remaining until the baseline finish or the last deadline.': 'Compara el tiempo y el trabajo que faltan para llegar al fin de la línea base o a la última fecha límite.', 'There is more work remaining than time until the committed date.': 'Falta más trabajo del que cabe antes de la fecha comprometida.', 'Requires a baseline or a deadline.': 'Requiere una línea base o una fecha límite.',
  'Tasks are finished at the planned pace': 'Las tareas se terminan al ritmo planeado', 'Compares the tasks finished with those the baseline says should be.': 'Compara las tareas terminadas con las que deberían estarlo según la línea base.', '{0} of the {1} tasks that should be finished are finished.': 'Se han terminado {0} de las {1} tareas que debían haber terminado.',
  'Not measured.': 'No se midió.', 'Not measured': 'No se midió', 'There is nothing to measure yet.': 'Todavía no hay nada que medir.', 'Show the task': 'Ver la tarea', 'Show the {0} tasks': 'Ver las {0} tareas', 'The plan meets all {0} criteria that can be checked.': 'El plan cumple los {0} criterios que se pueden revisar.', 'The plan meets {0} of the {1} criteria that can be checked.': 'El plan cumple {0} de los {1} criterios que se pueden revisar.',
  'Quality of the plan': 'Calidad del plan', 'Checking the plan…': 'Revisando el plan…', 'See the other {0} and all the criteria': 'Ver los otros {0} y todos los criterios', 'See the criteria': 'Ver los criterios', 'To review': 'Por revisar', 'Correct': 'Correcto', 'These are guidelines from the DCMA 14-point assessment. They check how the plan is built; they don\'t judge whether the estimated durations are right.': 'Son criterios orientativos de la evaluación DCMA de 14 puntos. Revisan cómo está construido el plan; no evalúan si las duraciones estimadas son correctas.', 'Check the quality of the plan': 'Revisar la calidad del plan', 'See solutions for the problems': 'Ver soluciones para los problemas',
});
