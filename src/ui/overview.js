"use strict";
/* rplan — Overview: "are we going to make it?", what needs attention, what happens next, progress, people, money.
   It is a page of cards; features add theirs with registerOverviewCard. */

/* A card: { id, order, size, title, render, when, mounted }. `size` says how it shares a row: 'full' takes all of it, 'wide'
   and 'half' stand next to another one if there's room, 'side' is the narrow neighbour of a wide one. title() may be
   missing; render() returns HTML; mounted(el) runs once it is on the page. Registering an id again replaces the card.
   Orders in use: 10 verdict, 20 attention, 30 weeks, 40 progress, 50 phases and milestones, 70 people, 80 money. Kept free:
   'risk' (order 22, side) and 'health' (order 24, side), next to what needs attention. */
const OV_CARDS = new Map();
function registerOverviewCard(c) { OV_CARDS.set(c.id, c); }
registerView({ id: 'overview', label: () => T('Overview'), icon: 'overview', order: 10, keys: 'G O', group: 'main', details: true, words: 'summary dashboard status resumen panel', render: () => overview(), mounted: el => ovMounted(el), toolbar: () => ovToolbar(), print: () => print() });

/* ---------- facts about the plan ---------- */
const ovLeaves = () => D.tasks.filter(t => !t.summary && !t.inactive);
const base0 = t => t.baselines.find(b => b.n === 0);
/** A date inside a sentence, with the year when it isn't this one. */
function sayDate(d) { const s = dateOf(d).getUTCFullYear() === new Date().getFullYear() ? nice(d) : niceY(d); return LANG === 'es' ? s.replace(',', '') : s; }
/** Working days of work that should be done by now and isn't. */
function daysBehind(t) {
  if (t.done || t.summary || t.inactive || !t.edur) return 0;
  const b = base0(t), s = b ? b.s : t.es, now = refTime(); if (now <= s) return 0;
  const due = t.elapsed ? (now - s) / 1440 * dmin() : workBetween(s, now), all = t.elapsed ? t.edur / 1440 * dmin() : t.edur;
  return Math.round((Math.min(all, due) - all * t.pct / 100) / dmin());
}
/* ---------- the verdict ---------- */
/** { tone: 'good' | 'warn' | 'bad' | 'plain', say: [sentence, …], acts: [[act, label, taskId], …] } */
function verdict() {
  const all = ovLeaves(), fin = finishDay(), last = lastTask(), today = todayOff(), ref = refDay(), when = sayDate(fin);
  if (!all.length) return null;
  const late = D.tasks.filter(t => t.late && !t.inactive).sort((a, b) => b.ef - a.ef || a.level - b.level), head = late[0];
  const dated = D.tasks.filter(t => t.deadline != null && !t.inactive), slip = baselineSlip();
  const lateBy = t => Math.max(1, workDays(t.deadline + 1, fDay(t)));
  if (all.every(t => t.done)) {
    if (slip) return { tone: slip.days > 0 ? 'warn' : 'good', say: [slip.days > 0 ? plural(slip.days, 'The project finished {1}, 1 working day later than the baseline.', 'The project finished {1}, {0} working days later than the baseline.', when) : slip.days < 0 ? plural(-slip.days, 'The project finished {1}, 1 working day earlier than the baseline.', 'The project finished {1}, {0} working days earlier than the baseline.', when) : T('The project finished {0}, as planned in the baseline.', when), ...(late.length ? [plural(late.length, '1 deadline was missed.', '{0} deadlines were missed.')] : dated.length ? [plural(dated.length, 'It met its deadline.', 'It met its {0} deadlines.')] : [])], acts: [] };
    if (head) return { tone: 'warn', say: [T('The project finished {0}.', when), plural(lateBy(head), '“{1}” ended 1 working day after its deadline.', '“{1}” ended {0} working days after its deadline.', head.name)], acts: [] };
    return { tone: 'good', say: [T('The project finished {0}.', when), dated.length ? plural(dated.length, 'It met its deadline.', 'It met its {0} deadlines.') : plural(all.length, 'Its only task is done.', 'All {0} tasks are done.')], acts: [] };
  }
  const open = all.filter(t => !t.done).length;
  if (D.status == null && fin < today) return {
    tone: 'bad', say: [plural(open, 'The plan ended {1}, but 1 task isn\'t finished.', 'The plan ended {1}, but {0} tasks aren\'t finished.', when), T('Set the status date to today: the remaining work is rescheduled from today on, and you see the new finish date.')],
    acts: [['status-today', T('Set the status date to today')]],
  };
  const say = [], acts = [], started = all.some(t => t.started), begins = Math.floor(Math.min(...all.map(t => t.es)) / 1440), waiting = !started && begins > ref;
  let tone;
  if (head) {
    tone = 'bad'; say.push(plural(lateBy(head), '“{1}” finishes {2}, 1 working day after its deadline.', '“{1}” finishes {2}, {0} working days after its deadline.', head.name, sayDate(fDay(head))));
  } else if (dated.length) {
    const room = Math.min(...dated.filter(t => !t.done).map(t => workDays(fDay(t) + 1, t.deadline)));
    tone = 'good';
    say.push(!isFinite(room) ? T('The project finishes {0}. The deadlines have been met so far.', when) : room === 0 ? T('The project finishes {0} and meets its deadlines, with no days to spare.', when) : plural(room, 'The project finishes {1} and meets its deadlines, with 1 working day to spare.', 'The project finishes {1} and meets its deadlines, with {0} working days to spare.', when));
    if (slip?.days > 0) { tone = 'warn'; say.push(plural(slip.days, 'That is 1 working day later than the baseline.', 'That is {0} working days later than the baseline.')); }
  } else if (slip) {
    tone = slip.days > 0 ? 'bad' : 'good';
    say.push(slip.days > 0 ? plural(slip.days, 'The project finishes {1}, 1 working day later than the baseline.', 'The project finishes {1}, {0} working days later than the baseline.', when) : slip.days < 0 ? plural(-slip.days, 'The project finishes {1}, 1 working day earlier than the baseline.', 'The project finishes {1}, {0} working days earlier than the baseline.', when) : T('The project finishes {0}, as planned in the baseline.', when));
  } else { tone = 'plain'; say.push(T('The project finishes {0}.', when)); }
  if (waiting) {
    const n = workDays(ref, begins - 1);
    say.push(n > 0 ? plural(n, 'Work starts {1}, in 1 working day.', 'Work starts {1}, in {0} working days.', sayDate(begins)) : T('Work starts {0}.', sayDate(begins)));
  } else {
    // What holds the date, as the scheduler works it out: the first task of the chain that is behind; if none is, what
    // has to happen next. Nothing is said until the answer is here.
    const why = askGet(whyUrl((head || last).id), cardLater('verdict')).data, chain = why?.chain.map(c => task(c.id)).filter(t => t && !t.summary && !t.done).reverse() || [], slow = chain.find(t => daysBehind(t) > 0), next = chain[0];
    if (!why) say.push('');
    else if (slow && tone !== 'good' && tone !== 'plain') say.push(slow.crit ? plural(daysBehind(slow), 'The main cause is “{1}”: it is critical and 1 day behind.', 'The main cause is “{1}”: it is critical and {0} days behind.', slow.name) : plural(daysBehind(slow), 'The main cause is “{1}”: it is 1 day behind.', 'The main cause is “{1}”: it is {0} days behind.', slow.name));
    else if (slow) { if (tone === 'good') tone = 'warn'; say.push(plural(daysBehind(slow), '“{1}” is on the critical path and 1 day behind. If it doesn\'t catch up, the project will be late.', '“{1}” is on the critical path and {0} days behind. If it doesn\'t catch up, the project will be late.', slow.name)); }
    else {
      const worst = all.filter(t => daysBehind(t) > 0).sort((a, b) => daysBehind(b) - daysBehind(a))[0];
      if (worst && worst.slack <= 0) say.push(plural(daysBehind(worst), '“{1}” is 1 day behind and has no slack left.', '“{1}” is {0} days behind and has no slack left.', worst.name));
      else if (worst) say.push(plural(daysBehind(worst), '“{1}” is 1 day behind, but it doesn\'t affect the finish date yet.', '“{1}” is {0} days behind, but it doesn\'t affect the finish date yet.', worst.name));
      else if (next) say.push(next.started ? T('The finish date now depends on “{0}”: each day it is late, the project is late.', next.name) : T('The next critical task is “{0}”: each day it is late, the project is late.', next.name));
    }
  }
  if (late.length > 1) say.push(plural(late.length - 1, 'One more deadline is missed.', '{0} more deadlines are missed.'));
  if (head && fDay(head) !== fin) say.push(T('The whole project finishes {0}.', when));
  if (tone === 'plain') {
    say.push(T('There is no deadline or baseline yet to tell whether that is on time.'));
    acts.push(['ov-deadline', T('Add a deadline'), last.id], ['baseline:0', T('Save a baseline')]);
  }
  return { tone, say: say.filter(Boolean), acts };
}
registerOverviewCard({
  id: 'verdict', order: 10, size: 'full', render: () => {
    const v = verdict(); if (!v) return '';
    const icon = { good: 'check', warn: 'warning', bad: 'warning', plain: 'flag' }[v.tone];
    return `<div class="ov-verdict ${v.tone}">${ic(icon)}<div><h2>${esc(v.say[0])}</h2>${v.say.length > 1 ? `<p>${esc(v.say.slice(1).join(' '))}</p>` : ''}
      ${v.acts.length ? `<div class="btnrow">${v.acts.map(([a, l, id], k) => `<button class="btn ${k ? '' : 'primary'}" data-act="${esc(a)}"${id != null ? ` data-task="${id}"` : ''}>${esc(l)}</button>`).join('')}</div>` : ''}</div></div>`;
  },
});

/* ---------- what needs me ---------- */
/** The problems of the whole app, one per task, plus what is about to become one. */
function ovAttention() {
  const ref = refDay(), now = refTime(), out = [], by = new Map(), byId = new Map(D.tasks.map(t => [t.id, t]));
  const add = x => {
    const old = x.task != null && by.get(x.task);
    if (old) { old.sub = [old.sub, x.short || x.text].filter(Boolean).join(' · '); for (const f of x.fixes || []) if (!old.fixes.some(g => g[0] === f[0])) old.fixes.push(f); old.sev = Math.max(old.sev, x.sev || 0); return; }
    const y = { ...x, sev: x.sev || 0, fixes: [...(x.fixes || [])] }; out.push(y); if (x.task != null) by.set(x.task, y);
  };
  const soon = ref + 10, open = D.tasks.filter(t => !t.summary && !t.inactive && !t.done && !t.started && t.es < (soon + 1) * 1440).sort((a, b) => a.es - b.es);
  const bare = open.filter(t => t.edur > 0 && !t.who.length && !t.sub);
  // Too much work on days that are gone can't be fixed any more.
  const ahead = n => { const l = D.loads.find(l => l.name === n), o = D.otherLoads.find(l => l.name === n); return !l || (o ? l.days.some(([d]) => d >= ref) : l.days.filter(overOn(l)).some(([d]) => d >= ref)); };
  for (const x of issues()) {
    if (x.person && !ahead(x.person)) continue;
    if (x.filter === 'unassigned' && bare.length) continue;
    const t = x.task != null ? byId.get(x.task) : null, n = t && x.icon === 'behind' ? daysBehind(t) : 0;
    add({ ...x, ...(n > 0 ? { text: plural(n, '“{1}” is 1 day behind', '“{1}” is {0} days behind', t.name), short: plural(n, '1 day behind', '{0} days behind') } : {}), fixes: [...(t && x.icon === 'behind' ? [['ov-progress', T('Update progress')]] : []), ...(x.fixes || []).filter(f => f[0] !== 'ov-progress')] });
  }
  for (const t of open.filter(t => t.es < now && t.edur > 0 && t.deps.every(d => !byId.get(d.id) || byId.get(d.id).done)).slice(0, 3))
    add({ icon: 'clock', sev: 1, task: t.id, text: T('“{0}” should have started {1}', t.name, sayDate(sDay(t))), short: T('should have started {0}', sayDate(sDay(t))), sub: whoStr(t), fixes: [['task-status:doing', T('Mark as started')]] });
  for (const t of open) {
    if (out.length > 60) break;
    const p = t.deps.map(d => byId.get(d.id)).find(p => p && !p.done && daysBehind(p) > 0);
    if (p) add({ icon: 'link', sev: 1, task: t.id, text: T('“{0}” is waiting for “{1}”, which is behind', t.name, p.name), short: T('waits for “{0}”, which is behind', p.name), sub: T('Starts {0}', sayDate(sDay(t))) });
  }
  if (bare.length === 1) add({ icon: 'person', sev: 1, task: bare[0].id, text: T('“{0}” starts {1} and nobody is assigned', bare[0].name, sayDate(sDay(bare[0]))), short: T('nobody is assigned'), fixes: [['ov-assign', T('Assign someone')]] });
  else if (bare.length) add({ icon: 'person', sev: 1, text: T('{0} tasks that start soon have nobody assigned', bare.length), sub: quoted(bare.map(t => t.name)), filter: 'unassigned' });
  return out.sort((a, b) => b.sev - a.sev);
}
registerOverviewCard({
  id: 'attention', order: 20, size: 'wide', title: () => T('Needs your attention'), render: () => {
    askFixes();
    const all = ovAttention(), list = all.slice(0, 5);
    if (!list.length) return `<p class="ov-calm">${ic('check')}${T('Nothing needs your attention right now.')}</p>`;
    return `<ul class="ov-need">${list.map(x => `<li class="s${x.sev}">${ic(x.icon)}<button class="ov-link" data-act="ov-go"${x.task != null ? ` data-task="${x.task}"` : x.person ? ` data-v="person:${esc(x.person)}"` : x.filter ? ` data-v="filter:${esc(x.filter)}"` : ''}><b>${esc(x.text)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</button>${x.fixes.length ? `<span class="btnrow">${x.fixes.slice(0, 2).map(([a, l]) => `<button class="btn sm" data-act="${esc(a)}"${x.task != null ? ` data-task="${x.task}"` : ''}>${esc(l)}</button>`).join('')}</span>` : ''}${bestHtml(x)}</li>`).join('')}</ul>
      ${all.length > list.length ? `<button class="ov-more" id="ov-all" data-menu="ov-all" aria-haspopup="dialog">${T('See all {0}', all.length)}</button>` : ''}`;
  },
});
registerMenu('ov-all', () => ovAttention().slice(0, 100).map(x => [x.task != null || x.person || x.filter ? 'ov-go' : 'dlg-close', x.text, '', '', { icon: x.icon, data: x.task != null ? { task: x.task } : { v: x.person ? 'person:' + x.person : 'filter:' + x.filter } }]));

/* ---------- this week and the next two ---------- */
function ovWeeks() {
  const all = ovLeaves(), ref = refDay(), first = Math.floor(Math.min(...all.map(t => t.es)) / 1440), future = first > ref + 20;
  const w0 = unitStart('week', future ? first : ref), names = future ? null : [T('This week'), T('Next week'), T('In two weeks')];
  return [0, 1, 2].map(k => {
    const a = w0 + k * 7, b = a + 6, ev = [], going = [];
    for (const t of all) {
      const s = sDay(t), f = fDay(t); if (s > b || f < a) continue;
      const starts = s >= a, ends = f <= b;
      if (!t.edur) ev.push({ t, d: s, day: wdName(wdOf(s)), what: T('milestone') });
      else if (starts && ends) ev.push({ t, d: s, day: s === f ? wdName(wdOf(s)) : `${wdName(wdOf(s))}–${wdName(wdOf(f))}`, what: '' });
      else if (starts) ev.push({ t, d: s, day: wdName(wdOf(s)), what: T('starts') });
      else if (ends) ev.push({ t, d: f, day: wdName(wdOf(f)), what: T('finishes') });
      else going.push(t);
    }
    ev.sort((x, y) => x.d - y.d);
    return { a, b, title: names ? names[k] : T('Week of {0}', sayDate(a)), range: `${mmdd(a)} – ${mmdd(b)}`, ev, going };
  });
}
registerOverviewCard({
  id: 'weeks', order: 30, size: 'full', title: () => T('Coming up'), when: () => ovLeaves().some(t => !t.done), render: () => {
    const ws = ovWeeks(), row = (t, day, what) => `<li><button class="ov-ev" data-act="ov-go" data-task="${t.id}"><span class="d">${esc(day)}</span><i class="dot ${t.edur === 0 ? 'm' : t.done ? 'd' : t.crit ? 'c' : ''}"></i><span class="n">${esc(t.name)}</span>${t.done ? ic('check') : ''}<small>${esc(what || t.who.map(a => a.name).join(', '))}</small></button></li>`;
    return `<div class="ov-weeks">${ws.map(w => `<section><h4>${esc(w.title)} <small>${w.range}</small></h4>${w.ev.length ? `<ul>${w.ev.slice(0, 7).map(e => row(e.t, e.day, e.what)).join('')}</ul>` : ''}
      ${w.ev.length > 7 ? `<button class="ov-more" data-act="ov-week" data-v="${w.a}">${T('{0} more in the calendar', w.ev.length - 7)}</button>` : ''}
      ${w.going.length ? `<p class="ov-going">${T('In progress')}: ${w.going.slice(0, 4).map(t => `<button data-act="ov-go" data-task="${t.id}">${esc(t.name)}</button>`).join(', ')}${w.going.length > 4 ? ' ' + T('and {0} more', w.going.length - 4) : ''}</p>` : !w.ev.length ? `<p class="ov-going">${T('Nothing planned.')}</p>` : ''}</section>`).join('')}</div>`;
  },
});

/* ---------- progress over time ---------- */
/** Planned and done, in % of all the work, at the end of each sampled day. */
function ovCurve() {
  const all = ovLeaves(), ref = refDay(), now = Math.max(1, refTime()), hasBase = all.some(base0);
  const plan = all.map(t => { const b = base0(t); return b ? [b.s, b.f] : [t.es, t.ef]; });
  const end = Math.max(all.every(t => t.done) ? 0 : ref, finishDay(), ...plan.map(p => Math.floor((p[1] - 1) / 1440)), 1);
  // Working minutes since the start, by day, so that nothing advances on a day off.
  const lo = Math.min(0, ...plan.map(p => Math.floor(p[0] / 1440)), ...all.map(t => sDay(t))), cum = [0];
  for (let d = lo; d <= Math.max(end, ref) + 1; d++) cum.push(cum[cum.length - 1] + Math.max(hoursLen(dayHours(d)), 0));
  const at = m => { const d = Math.floor(m / 1440), k = d - lo; if (k < 0) return 0; if (k >= cum.length - 1) return cum[cum.length - 1]; let n = cum[k]; for (const [x, y] of dayHours(d)) n += Math.max(0, Math.min(y, m - d * 1440) - x); return n; };
  const W = all.map(t => Math.max(1, t.edur)), total = W.reduce((a, b) => a + b, 0);
  const P = plan.map(([s, f]) => [at(s), Math.max(at(f), at(s) + 1)]);
  const A = all.map(t => { if (!t.pct && !t.done) return null; const s = Math.min(t.es, now - 1), f = Math.max(s + 1, Math.min(t.done ? t.ef : now, now)); return [at(s), Math.max(at(f), at(s) + 1), t.done ? 100 : t.pct]; });
  const clamp = x => x < 0 ? 0 : x > 1 ? 1 : x, step = Math.max(1, Math.ceil((end + 1) / 90)), days = [];
  for (let d = 0; d < end; d += step) days.push(d);
  days.push(end); if (ref > 0 && ref < end && !days.includes(ref)) { days.push(ref); days.sort((a, b) => a - b); }
  const planned = days.map(d => { const c = at((d + 1) * 1440); let n = 0; for (let i = 0; i < P.length; i++) n += W[i] * clamp((c - P[i][0]) / (P[i][1] - P[i][0])); return n / total * 100; });
  // The status day counts as over; today counts up to this minute, which is what is reported.
  const done = days.map(d => { if (d > ref) return null; if (d === ref) return +D.progress; const c = at((d + 1) * 1440); let n = 0; for (let i = 0; i < A.length; i++) if (A[i]) n += W[i] * A[i][2] / 100 * clamp((c - A[i][0]) / (A[i][1] - A[i][0])); return n / total * 100; });
  if (ref > end) done[done.length - 1] = +D.progress;
  return { days, planned, done, hasBase, ref };
}
let ovC = null, ovTables = new Set();
registerOverviewCard({
  id: 'progress', order: 40, size: 'half', title: () => T('Progress'), render: () => {
    const c = ovC = ovCurve(), pct = Math.round(D.progress), k = c.days.findLastIndex(d => d <= c.ref), want = k < 0 ? 0 : Math.round(c.planned[k]);
    const say = c.ref < 0 ? T('{0}% done. The project hasn\'t started yet.', pct) : Math.abs(pct - want) <= 1 ? T('{0}% done, as planned by {1}.', pct, sayDate(c.ref)) : T('{0}% done. {1}% was planned by {2}.', pct, want, sayDate(c.ref));
    const rows = c.days.filter((d, i) => i % Math.max(1, Math.ceil(c.days.length / 14)) === 0 || i === c.days.length - 1 || d === c.ref);
    return `<p class="ov-say">${esc(say)}</p><div class="ov-chart" id="ov-curve" tabindex="0" role="img" aria-label="${esc(T('Progress over time.') + ' ' + say + ' ' + T('Use the left and right arrows to read each day.'))}"></div>
      <div class="ov-key"><span><i class="ln p"></i>${c.hasBase ? T('Planned (baseline)') : T('Planned')}</span><span><i class="ln d"></i>${T('Actual')}</span></div>
      <details class="ov-table" data-tab="progress" ${ovTables.has('progress') ? 'open' : ''}><summary>${T('Show as a table')}</summary><table><tr><th>${T('Date')}</th><th>${T('Planned')}</th><th>${T('Actual')}</th></tr>${rows.map(d => { const i = c.days.indexOf(d); return `<tr><td>${esc(nice(d))}</td><td>${Math.round(c.planned[i])}%</td><td>${c.done[i] == null ? '—' : Math.round(c.done[i]) + '%'}</td></tr>`; }).join('')}</table>
      <p class="hint">${c.hasBase ? '' : T('If there is no baseline, “planned” refers to the current plan.') + ' '}${T('“Actual” spreads the progress reported for each task over the days it has been in progress.')}</p></details>`;
  },
  mounted: el => {
    const box = $('#ov-curve', el); if (!box || !ovC) return;
    const c = ovC, W = Math.max(260, box.clientWidth), H = 190, L = 34, R = 12, T0 = 10, B = 24, n = c.days.length, span = Math.max(1, c.days[n - 1] - c.days[0]);
    const x = d => L + (d - c.days[0]) / span * (W - L - R), y = v => T0 + (1 - v / 100) * (H - T0 - B), path = vals => vals.map((v, i) => v == null ? '' : `${i && vals[i - 1] != null ? 'L' : 'M'}${x(c.days[i]).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const ticks = []; let unit = span > 700 ? 'year' : span > 200 ? 'quarter' : span > 45 ? 'month' : 'week', d = unitNext(unit, 0), lastX = L + 30;
    for (; d < c.days[n - 1]; d = unitNext(unit, d)) { if (x(d) - lastX > 48 && x(d) < W - R - 20) { ticks.push(d); lastX = x(d); } }
    const label = d => unit === 'week' ? mmdd(d) : unitLabel(unit, d, unit !== 'month');
    const i1 = c.done.findLastIndex(v => v != null), dn = i1 >= 0 ? `<path class="fill" d="${path(c.done)}L${x(c.days[i1]).toFixed(1)},${y(0)}L${x(c.days[0]).toFixed(1)},${y(0)}Z"/><path class="ln d" d="${path(c.done)}"/><circle class="end" cx="${x(c.days[i1])}" cy="${y(c.done[i1])}" r="4.5"/>` : '';
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" aria-hidden="true">${[0, 50, 100].map(v => `<line class="g" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`).join('')}
      <text x="${L}" y="${H - 6}">${esc(mmdd(c.days[0]))}</text>${ticks.map(d => `<text x="${x(d)}" y="${H - 6}" text-anchor="middle">${esc(String(label(d)))}</text>`).join('')}
      <path class="ln p" d="${path(c.planned)}"/>${dn}<g class="cur" hidden></g></svg>`;
    const cur = $('.cur', box); let at = i1 >= 0 ? i1 : 0;
    const show = (i, e) => {
      at = Math.max(0, Math.min(n - 1, i)); const X = x(c.days[at]);
      cur.innerHTML = `<line x1="${X}" x2="${X}" y1="${T0}" y2="${H - B}"/><circle class="p" cx="${X}" cy="${y(c.planned[at])}" r="4"/>${c.done[at] != null ? `<circle class="d" cx="${X}" cy="${y(c.done[at])}" r="4"/>` : ''}`; cur.removeAttribute('hidden');
      const r = box.getBoundingClientRect(); showTip(e || { clientX: r.left + X * r.width / W, clientY: r.top + 20 }, `<h5>${esc(nice(c.days[at]))}</h5><div class="g"><span>${T('Planned')}</span><b>${Math.round(c.planned[at])}%</b>${c.done[at] != null ? `<span>${T('Actual')}</span><b>${Math.round(c.done[at])}%</b>` : ''}</div>`);
      box.setAttribute('aria-label', `${nice(c.days[at])}: ${T('Planned')} ${Math.round(c.planned[at])}%${c.done[at] != null ? `, ${T('Actual')} ${Math.round(c.done[at])}%` : ''}`);
    };
    const hide = () => { cur.setAttribute('hidden', ''); hideTip(); };
    box.addEventListener('mousemove', e => { e.stopPropagation(); const r = box.getBoundingClientRect(), want = (e.clientX - r.left) / r.width * W; let best = 0; for (let i = 1; i < n; i++) if (Math.abs(x(c.days[i]) - want) < Math.abs(x(c.days[best]) - want)) best = i; show(best, e); });
    box.addEventListener('mouseleave', hide); box.addEventListener('blur', hide);
    box.addEventListener('keydown', e => { const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: n - 1 }[e.key]; if (to !== undefined) { e.preventDefault(); show(to); } else if (e.key === 'Escape') hide(); });
  },
});

/* ---------- phases and milestones, on one time axis ---------- */
function ovPhases() {
  const top = D.tasks.filter(t => t.summary && !t.inactive && t.level === 0);
  // A single summary around everything is the project itself: show what is inside.
  if (top.length === 1 && !D.tasks.some(t => t.level === 0 && !t.summary)) { const inner = D.tasks.filter(t => t.summary && !t.inactive && t.level === 1); if (inner.length) return inner; }
  return top;
}
const ovStones = () => D.tasks.filter(t => !t.summary && !t.inactive && t.edur === 0).sort((a, b) => a.es - b.es);
function ovAxis() {
  let a = 0, b = Math.max(finishDay() + 1, 1);
  for (const t of [...ovPhases(), ...ovStones()]) { const x = base0(t); a = Math.min(a, sDay(t)); b = Math.max(b, fDay(t) + 1); if (x) { a = Math.min(a, Math.floor(x.s / 1440)); b = Math.max(b, Math.ceil(x.f / 1440)); } }
  for (const t of D.tasks) { const x = base0(t); if (x) b = Math.max(b, Math.ceil(x.f / 1440)); }
  const pos = m => Math.max(0, Math.min(100, (m / 1440 - a) / (b - a) * 100)), unit = b - a > 900 ? 'year' : b - a > 270 ? 'quarter' : b - a > 40 ? 'month' : 'week', ticks = [];
  let last = -40, pend = null; const room = isPhone() ? 24 : 11;
  for (let d = unitStart(unit, a); d < b; d = unitNext(unit, d)) {
    const p = pos(Math.max(d, a) * 1440), tick = [p, unit === 'week' ? mmdd(Math.max(d, a)) : String(unitLabel(unit, d, unit === 'quarter'))]; if (p >= 93) break;
    // The first unit is often cut short: it gives way to the next one.
    if (d < a) pend = tick; else if (p - last >= room) { if (pend && p - pend[0] >= room) ticks.push(pend); pend = null; ticks.push(tick); last = p; }
  }
  if (pend) ticks.unshift(pend);
  const now = refTime(), line = now / 1440 > a && now / 1440 < b ? `<i class="now" style="left:${pos(now)}%"></i>` : '';
  return { pos, head: `<div class="ov-axis" aria-hidden="true"><span></span><span class="tr">${ticks.map(([p, l]) => `<em style="left:${p}%">${esc(l)}</em>`).join('')}</span><span></span></div>`, line };
}
const slipSay = n => n > 0 ? plural(n, '1 day later than the baseline', '{0} days later than the baseline') : n < 0 ? plural(-n, '1 day earlier than the baseline', '{0} days earlier than the baseline') : T('same as the baseline');
const slipDays = (was, is) => was <= is ? workDays(was + 1, is) : -workDays(is + 1, was);
registerOverviewCard({
  id: 'phases', order: 50, size: 'half', title: () => ovPhases().length ? ovStones().length ? T('Phases and milestones') : T('Phases') : T('Milestones'), when: () => ovPhases().length + ovStones().length > 0, render: () => {
    const ax = ovAxis(), all = ovPhases(), stones = ovStones();
    const phase = t => {
      const b = base0(t), x = ax.pos(t.es), w = Math.max(1, ax.pos(t.ef) - x), pct = Math.round(t.pctR);
      const tip = [`${nice(sDay(t))} – ${nice(fDay(t))}`, b ? slipSay(slipDays(Math.floor((b.f - 1) / 1440), fDay(t))) : ''].filter(Boolean).join('\n');
      return `<li><button class="ov-track" data-act="ov-go" data-task="${t.id}" data-hint="${esc(tip)}" aria-label="${esc(`${t.name}: ${T('{0}% done', pct)}, ${tip.replace('\n', ', ')}`)}"><span class="n">${esc(t.name)}</span><span class="tr">${ax.line}${b ? `<i class="was" style="left:${ax.pos(b.s)}%;width:${Math.max(1, ax.pos(b.f) - ax.pos(b.s))}%"></i>` : ''}<i class="is ${t.crit && !t.done ? 'c' : ''}" style="left:${x}%;width:${w}%"><i style="width:${pct}%"></i></i></span><span class="v"><b>${pct}%</b><small>${mmdd(sDay(t))} – ${mmdd(fDay(t))}</small></span></button></li>`;
    };
    // The milestones around now: the last ones reached and what comes.
    const from = Math.max(0, Math.min(stones.length - 8, stones.findIndex(t => !t.done) - 2)), list = stones.length > 8 ? stones.slice(from, from + 8) : stones;
    const stone = t => {
      const b = base0(t), x = ax.pos(t.es), n = b ? slipDays(Math.floor(b.s / 1440), sDay(t)) : 0, state = t.done ? T('Done') : t.late ? T('Late') : n > 0 ? plural(n, '1 day later', '{0} days later') : n < 0 ? plural(-n, '1 day earlier', '{0} days earlier') : '';
      return `<li><button class="ov-track" data-act="ov-go" data-task="${t.id}"${b ? ` data-hint="${esc(`${T('Baseline: {0}', nice(Math.floor(b.s / 1440)))}\n${slipSay(n)}`)}"` : ''} aria-label="${esc([`${t.name}: ${nice(sDay(t))}`, b ? slipSay(n) : '', t.done ? T('Done') : t.late ? T('Late') : ''].filter(Boolean).join(', '))}"><span class="n">${esc(t.name)}</span><span class="tr">${ax.line}${b && n ? `<i class="gap" style="left:${Math.min(x, ax.pos(b.s))}%;width:${Math.abs(x - ax.pos(b.s))}%"></i><i class="dia was" style="left:${ax.pos(b.s)}%"></i>` : ''}<i class="dia ${t.done ? 'done' : t.crit ? 'c' : ''}" style="left:${x}%"></i></span><span class="v"><b>${mmdd(sDay(t))}</b><small class="${t.late || (n > 0 && !t.done) ? 'bad' : ''}">${state}</small></span></button></li>`;
    };
    return `${ax.head}<ul class="ov-tracks">${all.slice(0, 12).map(phase).join('')}${list.map(stone).join('')}</ul>${[...all, ...list].some(base0) ? `<div class="ov-key"><span><i class="ln b"></i>${T('Baseline')}</span>${list.some(base0) ? `<span><i class="dia was"></i>${T('Milestone in the baseline')}</span>` : ''}</div>` : ''}
      <div class="ov-foot">${all.length > 12 ? `<button class="ov-more" data-act="view:gantt">${T('{0} more in the Gantt', all.length - 12)}</button>` : ''}${stones.length > list.length ? `<button class="ov-more" data-act="ov-filter:milestones">${T('See the {0} milestones', stones.length)}</button>` : ''}</div>`;
  },
});

/* ---------- people by week ---------- */
function ovLoad() {
  const ref = refDay(), a = unitStart('week', Math.max(0, Math.min(ref, finishDay()))), left = Math.ceil((finishDay() + 1 - a) / 7), n = Math.max(1, Math.min(isPhone() ? 6 : 12, left)), weeks = [...Array(n).keys()].map(k => a + k * 7);
  const others = new Map(D.otherLoads.map(o => [o.name, o]));
  const rows = D.loads.map(l => {
    const r = resOf(l.name); if (!r || r.kind !== 'work') return null;
    const cells = weeks.map(() => ({ m: 0, cap: 0, over: 0 })), seen = new Map();
    for (const [d, u, m] of l.days) { const k = Math.floor((d - a) / 7); if (k < 0 || k >= n) continue; cells[k].m += m; seen.set(d, u); if (u > capOn(r, d)) cells[k].over++; }
    for (const [d, u, m] of others.get(l.name)?.days || []) { const k = Math.floor((d - a) / 7); if (k < 0 || k >= n) continue; cells[k].m += m; if (u + (seen.get(d) || 0) > capOn(r, d) && !(seen.get(d) > capOn(r, d))) cells[k].over++; }
    cells.forEach((c, k) => { for (let d = weeks[k]; d < weeks[k] + 7; d++) c.cap += personMinutes(r, d); });
    return { name: l.name, cells, over: cells.reduce((s, c) => s + c.over, 0), m: cells.reduce((s, c) => s + c.m, 0) };
  }).filter(r => r && r.m).sort((x, y) => y.over - x.over || y.m - x.m);
  return { weeks, rows };
}
registerOverviewCard({
  id: 'people', order: 70, size: 'wide', title: () => T('Team workload'), when: () => ovLeaves().some(t => !t.done) && D.loads.length > 0, render: () => {
    const { weeks, rows } = ovLoad(); if (!rows.length) return `<p class="ov-calm">${T('Nobody has work assigned from this week on.')}</p>`;
    const over = rows.filter(r => r.over), say = over.length ? over.length === 1 ? plural(over[0].over, '{1} is over-booked on 1 day.', '{1} is over-booked on {0} days.', over[0].name) : T('{0} people are over-booked: {1}.', over.length, over.map(r => r.name).slice(0, 4).join(', ') + (over.length > 4 ? '…' : '')) : T('Nobody is over-booked.');
    const cell = (r, c, k, i) => { const p = c.cap ? Math.round(c.m / c.cap * 100) : c.m ? 999 : 0, tip = `${r.name} · ${T('week of {0}', nice(weeks[k]))}\n${T('{0} booked of {1} available', fmtHours(c.m), fmtHours(c.cap))}${c.over ? '\n' + plural(c.over, 'Over-booked on 1 day', 'Over-booked on {0} days') : ''}`; return `<td tabindex="${i || k ? -1 : 0}" id="ovh-${i}-${k}" class="${c.over ? 'over' : c.m ? '' : 'z'}" style="--a:${Math.min(1, p / 100)}" data-hint="${esc(tip)}" aria-label="${esc(tip.replace(/\n/g, ', '))}">${c.m ? p > 900 ? '!' : p + '%' : c.cap ? '' : T('off')}</td>`; };
    return `<p class="ov-say">${esc(say)}</p><table class="ov-heat" style="--n:${weeks.length}"><thead><tr><th scope="col">${T('Week of')}</th>${weeks.map(w => `<th scope="col">${mmdd(w)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, 10).map((r, i) => `<tr><th scope="row">${esc(r.name)}</th>${r.cells.map((c, k) => cell(r, c, k, i)).join('')}</tr>`).join('')}</tbody></table>
      <div class="ov-key"><span><i class="sq"></i>${T('Percentage of their hours that is assigned')}</span><span><i class="sq over"></i>${T('Over-booked on some day')}</span></div>
      <div class="ov-foot"><button class="ov-more" data-act="go-people">${rows.length > 10 ? T('See all {0}', rows.length) : T('See the team')}</button>${over.length ? `<button class="ov-more" data-act="level">${T('Level resources')}</button>` : ''}</div>`;
  },
  mounted: el => el.addEventListener('keydown', e => {
    const m = /^ovh-(\d+)-(\d+)$/.exec(e.target.id || ''), by = m && { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key]; if (!by) return;
    e.preventDefault(); const to = $(`#ovh-${+m[1] + by[0]}-${+m[2] + by[1]}`); if (to) { e.target.tabIndex = -1; to.tabIndex = 0; to.focus(); }
  }),
});

/* ---------- money ---------- */
registerOverviewCard({
  id: 'money', order: 80, size: 'side', title: () => T('Costs'), when: () => D.cost > 0 || D.ev.bac > 0, render: () => {
    const { bac, ev, ac } = D.ev, hasBase = D.tasks.some(t => base0(t)?.cost > 0), measured = ac > 0 && ev > 0, eac = measured ? bac * ac / ev : D.cost, gap = Math.round(eac - bac), real = D.tasks.some(t => t.ac != null), closed = ovLeaves().every(t => t.done), extra = Math.round(ac - bac);
    const say = closed ? Math.abs(extra) < Math.max(1, bac * 0.005) ? T('It cost what was budgeted.') : extra > 0 ? T('It cost {0} more than the budget.', money(extra)) : T('It cost {0} less than the budget.', money(-extra)) : Math.abs(gap) < Math.max(1, bac * 0.005) ? T('The final cost would match the budget.') : gap > 0 ? T('The final cost would be {0} over the budget.', money(gap)) : T('The final cost would be {0} under the budget.', money(-gap));
    const max = Math.max(bac, eac, ac, 1), line = (l, v, cls, hint) => `<div class="ov-m ${cls}" ${hint ? `tabindex="0" data-hint="${esc(hint)}"` : ''}><span>${esc(l)}</span><b>${esc(money(v))}</b><i><i style="width:${v / max * 100}%"></i></i></div>`;
    return `<p class="ov-say">${esc(say)}</p>${line(T('Budget'), bac, 'b', hasBase ? T('Cost of the work according to the baseline') : T('Cost of the current plan. Save a baseline to keep it as the budget.'))}${line(closed ? T('Final cost') : T('Spent so far'), ac, 's', real ? T('Actual costs where they are recorded; otherwise, cost × % done') : T('Estimated as cost × % done, because no actual costs are recorded'))}${closed ? '' : line(T('Forecast at completion'), eac, gap > 0 && gap >= bac * 0.005 ? 'f bad' : 'f', measured ? `${T('Forecast = budget × spent ÷ value of the work done')}\n${money(bac)} × ${money(ac)} ÷ ${money(ev)} = ${money(eac)}` : T('There is no progress yet: the forecast is the cost of the plan'))}
      <button class="ov-more" data-act="report" data-r="${D.status != null ? 'ev' : 'cash'}">${D.status != null ? T('Earned value report') : T('Cash flow report')}</button>`;
  },
});

/* ---------- the page ---------- */
function ovToolbar() {
  return tbUndo() + tbSep() + tbBtn({ act: 'status-today', icon: 'today', label: T('Set the status date to today'), text: D.status == null ? T('Set the status date') : T('As of {0}', nice(D.status)), hint: T('Progress is measured as of the status date. Click to set it to today.'), p: 3 })
    + tbGrow() + tbBtn({ act: 'print', icon: 'print', label: T('Print this page'), text: T('Print'), keys: 'Ctrl+P', p: 2 }) + tbBtn({ menu: 'ov-reports', icon: 'report', label: T('Printable reports…'), text: T('Reports'), p: 4 });
}
registerMenu('ov-reports', () => REPORTS().map(([k, l]) => ['report', l, '', '', { icon: 'report', data: { r: k } }]));
function overview() {
  if (!ovLeaves().length) return `<div class="view ov" data-v="overview"><div class="ov-empty">${ic('overview')}<h2>${T('Will we finish on time?')}</h2><p>${T('Add tasks to the plan and this page shows when it finishes, what needs your attention, what happens this week and who is over-booked.')}</p><div class="btnrow"><button class="btn primary" data-act="add">${ic('plus')}${T('Add the first task')}</button><button class="btn" data-act="open">${ic('open')}${T('Open a project')}</button><button class="btn" data-act="sample">${ic('gantt')}${T('Try the sample project')}</button></div></div></div>`;
  const cards = [...OV_CARDS.values()].sort(byOrder).map(c => {
    if (c.when && !c.when()) return '';
    let body; try { body = c.render(); } catch (e) { rethrow(e); return ''; }
    if (!body) return '';
    const title = c.title?.();
    return `<section class="ov-card ${c.size || 'half'}" data-card="${esc(c.id)}"${title ? ` aria-labelledby="ovt-${esc(c.id)}"` : ''}>${title ? `<h3 id="ovt-${esc(c.id)}">${esc(title)}</h3>` : ''}${body}</section>`;
  }).join('');
  return `<div class="view ov" data-v="overview"><div class="ov-page"><header class="ov-head"><h1>${esc(D.name)}</h1><span>${esc(D.status != null ? T('As of {0}', niceY(D.status)) : niceY(todayOff()))}</span></header>${cards}</div></div>`;
}
function ovMounted(el) {
  G = null;
  for (const c of OV_CARDS.values()) if (c.mounted) { const box = $(`[data-card="${CSS.escape(c.id)}"]`, el); if (box) try { c.mounted(box); } catch (e) { rethrow(e); } }
  $$('details[data-tab]', el).forEach(d => d.addEventListener('toggle', () => { d.open ? ovTables.add(d.dataset.tab) : ovTables.delete(d.dataset.tab); }));
}

// Paper is white: the dark theme steps aside while it prints.
addEventListener('beforeprint', () => { if (view === 'overview' && $('#report').hidden && !printOpen()) document.documentElement.dataset.theme = 'light'; });
addEventListener('afterprint', () => { if (view === 'overview' && $('#report').hidden && !printOpen()) applyTheme(themePref()); });

registerAction('ov-go', el => {
  const v = el.dataset.v || '';
  // A bar goes to its place in the Gantt; anything else opens next to the page, which stays.
  if (el.dataset.task) el.matches('.ov-track') ? jumpTo(+el.dataset.task) : openDetails(+el.dataset.task);
  else if (v.startsWith('filter:')) act('ov-' + v, el);
  else if (v.startsWith('person:')) setView('resources');
  else openMenu('issues', $('.probs'));
});
registerAction('ov-filter', (el, arg) => { filter = arg; store('filter', arg); setView('gantt'); });
registerAction('ov-week', el => { calGo(+el.dataset.v, 'week'); });
registerAction('ov-deadline', () => ovDetail('scheduling', '[data-insp="deadline"]'));
registerAction('ov-assign', () => ovDetail('people', '[data-act="who-add"]'));
registerAction('ov-progress', () => ovDetail('basics', '[data-insp="pct"]'));
registerAction('task-status', (el, arg, e) => { const r = el?.getBoundingClientRect(); return setStatus(primary, arg, r?.width ? { x: r.left, y: r.bottom } : {}); });
// Opens the details of the task at the field that matters.
function ovDetail(sec, field) {
  const s = REG.inspector.get(sec); if (s && secClosed(s, task(primary))) store('inspClosed', JSON.stringify({ ...inspClosed(), [sec]: false }));
  openDetails(primary);
  setTimeout(() => { const f = $('#insp ' + field); f?.scrollIntoView({ block: 'center' }); f?.focus(); f?.select?.(); }, 20);
}
registerCommand({ id: 'print-overview', group: 'share', icon: 'print', label: () => T('Print the overview'), run: () => { setView('overview'); print(); } });
for (const [v, l, i] of [['todo', () => T('Mark the task as not started'), 'undo'], ['doing', () => T('Mark the task as in progress'), 'flag'], ['done', () => T('Mark the task as done'), 'check']])
  registerCommand({ id: 'task-status:' + v, group: 'plan', icon: i, label: l, when: () => primary != null && !task(primary)?.summary && statusOf(task(primary)) !== v, run: () => setStatus(primary, v) });

addStrings('es', {
  'Actual': 'Real',
  'Overview': 'Resumen', 'Will we finish on time?': '¿Vamos a terminar a tiempo?',
  'The project finished {1}, 1 working day later than the baseline.': 'El proyecto terminó el {1}, 1 día laborable después de la línea base.', 'The project finished {1}, {0} working days later than the baseline.': 'El proyecto terminó el {1}, {0} días laborables después de la línea base.',
  'The project finished {1}, 1 working day earlier than the baseline.': 'El proyecto terminó el {1}, 1 día laborable antes de la línea base.', 'The project finished {1}, {0} working days earlier than the baseline.': 'El proyecto terminó el {1}, {0} días laborables antes de la línea base.',
  'The project finished {0}, as planned in the baseline.': 'El proyecto terminó el {0}, igual que en la línea base.', '1 deadline was missed.': 'No se cumplió 1 fecha límite.', '{0} deadlines were missed.': 'No se cumplieron {0} fechas límite.',
  'It met its deadline.': 'Cumplió su fecha límite.', 'It met its {0} deadlines.': 'Cumplió sus {0} fechas límite.', 'The project finished {0}.': 'El proyecto terminó el {0}.',
  '“{1}” ended 1 working day after its deadline.': '“{1}” terminó 1 día laborable después de su fecha límite.', '“{1}” ended {0} working days after its deadline.': '“{1}” terminó {0} días laborables después de su fecha límite.',
  'Its only task is done.': 'Su única tarea está terminada.', 'All {0} tasks are done.': 'Las {0} tareas están terminadas.',
  'The plan ended {1}, but 1 task isn\'t finished.': 'El plan terminaba el {1}, pero queda 1 tarea sin terminar.', 'The plan ended {1}, but {0} tasks aren\'t finished.': 'El plan terminaba el {1}, pero quedan {0} tareas sin terminar.',
  'Set the status date to today: the remaining work is rescheduled from today on, and you see the new finish date.': 'Cambia la fecha de estado a hoy: el trabajo pendiente se reprograma a partir de hoy y verás la nueva fecha de fin.',
  '“{1}” finishes {2}, 1 working day after its deadline.': '“{1}” termina el {2}, 1 día laborable después de su fecha límite.', '“{1}” finishes {2}, {0} working days after its deadline.': '“{1}” termina el {2}, {0} días laborables después de su fecha límite.',
  'The project finishes {0}. The deadlines have been met so far.': 'El proyecto termina el {0}. Hasta ahora se han cumplido las fechas límite.',
  'The project finishes {0} and meets its deadlines, with no days to spare.': 'El proyecto termina el {0} y cumple sus fechas límite, pero sin días de anticipación.',
  'The project finishes {1} and meets its deadlines, with 1 working day to spare.': 'El proyecto termina el {1} y cumple sus fechas límite, con 1 día laborable de anticipación.', 'The project finishes {1} and meets its deadlines, with {0} working days to spare.': 'El proyecto termina el {1} y cumple sus fechas límite, con {0} días laborables de anticipación.',
  'That is 1 working day later than the baseline.': 'Es 1 día laborable después de la línea base.', 'That is {0} working days later than the baseline.': 'Son {0} días laborables después de la línea base.',
  'The project finishes {1}, 1 working day later than the baseline.': 'El proyecto termina el {1}, 1 día laborable después de la línea base.', 'The project finishes {1}, {0} working days later than the baseline.': 'El proyecto termina el {1}, {0} días laborables después de la línea base.',
  'The project finishes {1}, 1 working day earlier than the baseline.': 'El proyecto termina el {1}, 1 día laborable antes de la línea base.', 'The project finishes {1}, {0} working days earlier than the baseline.': 'El proyecto termina el {1}, {0} días laborables antes de la línea base.',
  'The project finishes {0}, as planned in the baseline.': 'El proyecto termina el {0}, igual que en la línea base.', 'The project finishes {0}.': 'El proyecto termina el {0}.',
  'Work starts {1}, in 1 working day.': 'El trabajo empieza el {1}, dentro de 1 día laborable.', 'Work starts {1}, in {0} working days.': 'El trabajo empieza el {1}, dentro de {0} días laborables.', 'Work starts {0}.': 'El trabajo empieza el {0}.',
  'The main cause is “{1}”: it is critical and 1 day behind.': 'La causa principal es “{1}”: es crítica y tiene 1 día de atraso.', 'The main cause is “{1}”: it is critical and {0} days behind.': 'La causa principal es “{1}”: es crítica y tiene {0} días de atraso.',
  'The main cause is “{1}”: it is 1 day behind.': 'La causa principal es “{1}”: tiene 1 día de atraso.', 'The main cause is “{1}”: it is {0} days behind.': 'La causa principal es “{1}”: tiene {0} días de atraso.',
  '“{1}” is on the critical path and 1 day behind. If it doesn\'t catch up, the project will be late.': '“{1}” está en la ruta crítica y tiene 1 día de atraso. Si no se recupera, se atrasa el proyecto.', '“{1}” is on the critical path and {0} days behind. If it doesn\'t catch up, the project will be late.': '“{1}” está en la ruta crítica y tiene {0} días de atraso. Si no se recupera, se atrasa el proyecto.',
  '“{1}” is 1 day behind and has no slack left.': '“{1}” tiene 1 día de atraso y ya no tiene holgura.', '“{1}” is {0} days behind and has no slack left.': '“{1}” tiene {0} días de atraso y ya no tiene holgura.',
  '“{1}” is 1 day behind, but it doesn\'t affect the finish date yet.': '“{1}” tiene 1 día de atraso, pero por ahora no afecta la fecha de fin.', '“{1}” is {0} days behind, but it doesn\'t affect the finish date yet.': '“{1}” tiene {0} días de atraso, pero por ahora no afecta la fecha de fin.',
  'The finish date now depends on “{0}”: each day it is late, the project is late.': 'La fecha de fin depende ahora de “{0}”: cada día que se atrase, se atrasa el proyecto.', 'The next critical task is “{0}”: each day it is late, the project is late.': 'La siguiente tarea crítica es “{0}”: cada día que se atrase, se atrasa el proyecto.',
  'One more deadline is missed.': 'Tampoco se cumple otra fecha límite.', '{0} more deadlines are missed.': 'Tampoco se cumplen otras {0} fechas límite.', 'The whole project finishes {0}.': 'Todo el proyecto termina el {0}.',
  'There is no deadline or baseline yet to tell whether that is on time.': 'Todavía no hay una fecha límite ni una línea base para saber si va a tiempo.', 'Add a deadline': 'Agregar una fecha límite', 'Save a baseline': 'Guardar una línea base',
  'Needs your attention': 'Requiere tu atención', 'Nothing needs your attention right now.': 'Por ahora no hay nada que requiera tu atención.', 'See all {0}': 'Ver las {0}',
  '“{1}” is 1 day behind': '“{1}” tiene 1 día de atraso', '“{1}” is {0} days behind': '“{1}” tiene {0} días de atraso', '1 day behind': '1 día de atraso', '{0} days behind': '{0} días de atraso', 'Update progress': 'Actualizar avance',
  '“{0}” should have started {1}': '“{0}” debía empezar el {1}', 'should have started {0}': 'debía empezar el {0}', 'Mark as started': 'Marcar como iniciada',
  '“{0}” is waiting for “{1}”, which is behind': '“{0}” espera a “{1}”, que va atrasada', 'waits for “{0}”, which is behind': 'espera a “{0}”, que va atrasada', 'Starts {0}': 'Empieza el {0}',
  '“{0}” starts {1} and nobody is assigned': '“{0}” empieza el {1} y no tiene personas asignadas', 'nobody is assigned': 'sin personas asignadas', '{0} tasks that start soon have nobody assigned': '{0} tareas que empiezan pronto no tienen personas asignadas',
  'Coming up': 'Agenda', 'This week': 'Esta semana', 'Next week': 'La próxima semana', 'In two weeks': 'En dos semanas', 'Week of {0}': 'Semana del {0}', 'starts': 'empieza', 'finishes': 'termina', '{0} more in the calendar': '{0} más en el calendario', 'In progress': 'En curso', 'Nothing planned.': 'No hay nada planeado.',
  'Progress': 'Avance', '{0}% done. The project hasn\'t started yet.': '{0}% de avance. El proyecto aún no empieza.', '{0}% done, as planned by {1}.': '{0}% de avance, lo planeado al {1}.', '{0}% done. {1}% was planned by {2}.': '{0}% de avance. Lo planeado al {2} era {1}%.',
  'Progress over time.': 'Avance en el tiempo.', 'Use the left and right arrows to read each day.': 'Usa las flechas izquierda y derecha para leer cada día.', 'Planned (baseline)': 'Planeado (línea base)', 'Show as a table': 'Ver como tabla',
  'If there is no baseline, “planned” refers to the current plan.': 'Si no hay línea base, “planeado” se refiere al plan actual.', '“Actual” spreads the progress reported for each task over the days it has been in progress.': '“Real” reparte el avance reportado de cada tarea entre los días que lleva en curso.',
  'Phases': 'Fases', '1 day later than the baseline': '1 día después de la línea base', '{0} days later than the baseline': '{0} días después de la línea base', '1 day earlier than the baseline': '1 día antes de la línea base', '{0} days earlier than the baseline': '{0} días antes de la línea base', 'same as the baseline': 'igual que en la línea base', '{0} more in the Gantt': '{0} más en el Gantt',
  '1 day later': '1 día después', '{0} days later': '{0} días después', '1 day earlier': '1 día antes', '{0} days earlier': '{0} días antes', 'Baseline: {0}': 'Línea base: {0}', 'Phases and milestones': 'Fases e hitos', 'Milestone in the baseline': 'Hito en la línea base', 'See the {0} milestones': 'Ver los {0} hitos',
  'Team workload': 'Carga de trabajo del equipo', 'Nobody has work assigned from this week on.': 'Nadie tiene trabajo asignado a partir de esta semana.', '{1} is over-booked on 1 day.': '{1} tiene sobrecarga 1 día.', '{1} is over-booked on {0} days.': '{1} tiene sobrecarga {0} días.', '{0} people are over-booked: {1}.': '{0} personas tienen sobrecarga: {1}.', 'Nobody is over-booked.': 'Nadie tiene sobrecarga.',
  '{0} booked of {1} available': '{0} asignadas de {1} disponibles', 'Over-booked on 1 day': 'Con sobrecarga 1 día', 'Over-booked on {0} days': 'Con sobrecarga {0} días', 'off': 'libre', 'Percentage of their hours that is assigned': 'Porcentaje asignado de sus horas', 'Over-booked on some day': 'Con sobrecarga algún día', 'See the team': 'Ver el equipo',
  'Costs': 'Costos', 'The final cost would match the budget.': 'El costo final sería igual al presupuesto.', 'The final cost would be {0} over the budget.': 'El costo final sería {0} mayor que el presupuesto.', 'The final cost would be {0} under the budget.': 'El costo final sería {0} menor que el presupuesto.', 'It cost what was budgeted.': 'Costó lo presupuestado.', 'It cost {0} more than the budget.': 'Costó {0} más que el presupuesto.', 'It cost {0} less than the budget.': 'Costó {0} menos que el presupuesto.', 'Final cost': 'Costo final', 'Budget': 'Presupuesto', 'Spent so far': 'Gastado hasta ahora', 'Forecast at completion': 'Pronóstico al terminar',
  'Cost of the work according to the baseline': 'Costo del trabajo según la línea base', 'Cost of the current plan. Save a baseline to keep it as the budget.': 'Costo del plan actual. Guarda una línea base para conservarlo como presupuesto.', 'Actual costs where they are recorded; otherwise, cost × % done': 'Costos reales registrados; donde no hay, costo × % de avance', 'Estimated as cost × % done, because no actual costs are recorded': 'Estimado como costo × % de avance, porque no hay costos reales registrados', 'Forecast = budget × spent ÷ value of the work done': 'Pronóstico = presupuesto × gastado ÷ valor del trabajo terminado', 'There is no progress yet: the forecast is the cost of the plan': 'Todavía no hay avance: el pronóstico es el costo del plan', 'Earned value report': 'Reporte de valor ganado', 'Cash flow report': 'Reporte de flujo de efectivo',
  'Set the status date': 'Cambiar la fecha de estado', 'As of {0}': 'Al {0}', 'Progress is measured as of the status date. Click to set it to today.': 'El avance se mide a la fecha de estado. Haz clic para cambiarla a hoy.', 'Print this page': 'Imprimir esta página', 'Print': 'Imprimir', 'Print the overview': 'Imprimir el resumen',
  'Add tasks to the plan and this page shows when it finishes, what needs your attention, what happens this week and who is over-booked.': 'Agrega tareas al plan y aquí verás cuándo termina, qué requiere tu atención, qué pasa esta semana y quién tiene sobrecarga.',
  'Mark the task as not started': 'Marcar la tarea como sin empezar', 'Mark the task as in progress': 'Marcar la tarea como en curso', 'Mark the task as done': 'Marcar la tarea como terminada',
});
