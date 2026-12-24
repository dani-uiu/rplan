"use strict";
/* rplan — reports: documents to read, print or send. Each starts with what follows from the data in one or two
   sentences and then shows the evidence. A report is { say, sections: [[id, title, html, off?]] }; its HTML is a flat
   list of blocks that flowPages() cuts into real pages, here and in the print studio. */

const REPORTS = () => [['summary', T('Project status')], ['week', T('This week and next')], ['problems', T('Late and at risk')], ['critical', T('Critical tasks')], ['milestones', T('Milestones')], ['who', T('People and workload')], ['ev', T('Costs and earned value')], ['changes', T('What changed')], ['tasks', T('Task list')]];
const REPORT_USES = { week: ['weeks', 'person', 'each'], problems: ['person'], critical: ['person'], milestones: ['period'], who: ['period', 'person'], changes: ['since'], tasks: ['period', 'person'] };
let report = { kind: 'summary', paper: store('paper') || paperHere(), orient: store('repOrient') || 'portrait', person: '', from: '', to: '', weeks: 2, each: false, since: '', off: {} };
try { report.off = JSON.parse(store('repOff') || '{}') || {}; } catch (e) {}

function openReport(kind) {
  if (kind === 'cash') kind = 'ev'; // the cash flow is part of the costs
  if (kind && REPORTS().some(r => r[0] === kind)) report.kind = kind;
  if (!usage) loadUsage().then(() => { if (!$('#report').hidden) renderReport(); });
  hideTip(); closeMenu();
  $('#report').hidden = false; $('#report').setAttribute('role', 'dialog'); $('#report').setAttribute('aria-label', T('Reports'));
  renderReport(); $('.rside [aria-current]')?.focus({ preventScroll: true });
}
function closeReport() { if ($('#report').hidden) return; $('#report').hidden = true; $('#report').innerHTML = ''; $('#page-setup').textContent = ''; repDiff = null; }
const cssStr = s => String(s).replace(/["\\\n]/g, ' ');

/* ---------- the page of reports: settings and pages ---------- */
const noteKey = k => `repnote:${k}:${D.path}`;
function repBox() {
  let [w, h] = PAPERS[report.paper] || PAPERS.A4; if (report.orient === 'landscape') [w, h] = [h, w];
  return { w, h, m: 15, hh: 0, fh: 7, cw: (w - 30) * MM, ch: (h - 37) * MM };
}
const repName = k => (REPORTS().find(r => r[0] === k) || [, ''])[1];
function renderReport() {
  const el = $('#report'); if (el.hidden) return;
  const k = report.kind, uses = REPORT_USES[k] || [], opt = (v, l, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(l)}</option>`, r = repBuild(k), off = report.off[k] || [];
  const people = D.resources.filter(p => p.kind === 'work' && D.tasks.some(t => t.who.some(a => a.name === p.name)));
  const top = $('.rside', el)?.scrollTop || 0, at = $('.rmain', el)?.scrollTop || 0, open = $('.rset', el)?.open;
  keepFocus(() => {
    el.innerHTML = `<aside class="rside"><h3>${T('Reports')}<button class="btn tb icon" data-act="rep-close" aria-label="${T('Close')}">${ic('close')}</button></h3>
      <nav aria-label="${T('Reports')}">${REPORTS().map(([v, l]) => `<button data-act="report" data-r="${v}" id="rep-${v}"${v === k ? ' aria-current="page"' : ''}>${esc(l)}</button>`).join('')}</nav>
      <label class="fl rpick">${T('Report')}<select data-rep="kind" id="rep-kind">${REPORTS().map(([v, l]) => opt(v, l, k)).join('')}</select></label>
      <details class="rset"${open ?? !isPhone() ? ' open' : ''}><summary>${T('What it includes')}</summary>
      ${uses.includes('since') && repSinces().length ? `<label class="fl">${T('Compare with')}<select data-rep="since" id="rep-since">${repSinces().map(([v, l]) => opt(v, l, repSince())).join('')}</select></label>` : ''}
      ${uses.includes('weeks') ? `<label class="fl">${T('Weeks')}<select data-rep="weeks" id="rep-weeks">${[1, 2, 3, 4].map(n => opt(n, n === 1 ? T('Only this week') : n === 2 ? T('This week and next') : T('{0} weeks', n), report.weeks)).join('')}</select></label>` : ''}
      ${uses.includes('person') && people.length ? `<label class="fl">${T('Person')}<select data-rep="person" id="rep-person">${opt('', T('Everyone'), report.person)}${people.map(p => opt(p.name, p.name, report.person)).join('')}</select></label>` : ''}
      ${uses.includes('each') ? `<label class="rchk"><input type="checkbox" data-rep="each" id="rep-each"${report.each ? ' checked' : ''}>${T('One page per person')}</label>` : ''}
      ${uses.includes('period') ? `<div class="inrow2"><label class="fl">${T('From')}<input type="date" data-rep="from" id="rep-from" value="${report.from}"></label><label class="fl">${T('To')}<input type="date" data-rep="to" id="rep-to" value="${report.to}"></label></div>` : ''}
      ${r.sections.length > 1 ? `<fieldset><legend>${T('Sections')}</legend>${r.sections.map(([id, t, , no]) => `<label class="rchk"><input type="checkbox" data-rep="sec" data-sec="${id}" id="rep-sec-${id}"${(off.includes(id) || (no && !off.includes('+' + id))) ? '' : ' checked'}>${esc(t)}</label>`).join('')}</fieldset>` : ''}
      <label class="fl">${T('Comment')}<textarea data-rep="note" id="rep-note" rows="3" placeholder="${esc(T('It goes at the top of the report'))}">${esc(store(noteKey(k)) || '')}</textarea><small class="hint">${T('Kept on this device, not in the project.')}</small></label>
      <div class="inrow2"><label class="fl">${T('Paper')}<select data-rep="paper" id="rep-paper">${Object.keys(PAPERS).map(p => opt(p, p, report.paper)).join('')}</select></label><label class="fl">${T('Orientation')}<select data-rep="orient" id="rep-orient">${opt('portrait', T('Portrait'), report.orient)}${opt('landscape', T('Landscape'), report.orient)}</select></label></div>
      </details>
      <div class="racts"><button class="btn primary" data-act="rep-print">${ic('print')}${T('Print / save as PDF')}</button><button class="btn" data-act="rep-layout">${T('Page layout…')}</button><small class="hint">${T('Tip: pick “Save as PDF” as the printer to share it.')}</small></div></aside>
      <section class="rmain" tabindex="0" aria-label="${esc(repName(k))}"><div class="rflow paper">${isPhone() ? repHtml(k, r) : ''}</div><div class="rsheets"></div></section>`;
  });
  if (!isPhone()) repSheets(r);
  $('.rside', el).scrollTop = top; $('.rmain', el).scrollTop = at;
}
/* The report as sheets of paper: what is seen on a wide screen and what is printed anywhere. */
function repSheets(r = repBuild(report.kind)) {
  const host = $('.rsheets'), box = repBox(), pages = flowPages(repHtml(report.kind, r), box), day = new Date().toLocaleDateString(LOC());
  host.innerHTML = pages.map((p, i) => `<div class="sheet" style="width:${box.w}mm;height:${box.h}mm;--sh:${box.h}mm;padding:${box.m}mm"><div class="sh-b" style="width:${box.cw}px;height:${box.ch}px"><div class="paper">${p}</div></div><div class="sh-f"><span>${esc(D.name)}</span><span>${esc(repName(report.kind))} · ${esc(day)}</span><span>${T('Page {0} of {1}', i + 1, pages.length)}</span></div></div>`).join('');
  host.style.setProperty('--pz', Math.max(0.2, Math.min(1.25, ($('.rmain').clientWidth - 48) / (box.w * MM))));
  $('#page-setup').textContent = `@page{size:${box.w}mm ${box.h}mm;margin:0}`;
}
function printReport() {
  repSheets(); document.body.classList.add('printing-report');
  setTimeout(() => print(), 30);
}
addEventListener('afterprint', () => { if (document.body.classList.contains('printing-report')) { document.body.classList.remove('printing-report'); if (isPhone() && $('.rsheets')) $('.rsheets').innerHTML = ''; } });
$('#report').addEventListener('change', e => {
  const el = e.target, k = el.dataset.rep; if (!k) return;
  e.stopPropagation();
  if (k === 'sec') {
    const no = repBuild(report.kind).sections.find(s => s[0] === el.dataset.sec)?.[3], set = new Set(report.off[report.kind]), id = el.dataset.sec;
    set.delete(id); set.delete('+' + id); if (el.checked && no) set.add('+' + id); if (!el.checked && !no) set.add(id);
    report.off[report.kind] = [...set]; store('repOff', JSON.stringify(report.off));
  } else if (k === 'note') store(noteKey(report.kind), el.value.trim());
  else report[k] = el.type === 'checkbox' ? el.checked : k === 'weeks' ? +el.value : el.value;
  if (k === 'paper') store('paper', el.value); if (k === 'orient') store('repOrient', el.value);
  renderReport();
});

/* ---------- building ---------- */
function repHtml(k, r = repBuild(k)) {
  const off = report.off[k] || [], note = (store(noteKey(k)) || '').trim(), who = (REPORT_USES[k] || []).includes('person') && report.person;
  const shown = r.sections.filter(([id, , h, no]) => h && !off.includes(id) && !(no && !off.includes('+' + id)));
  return `<header><p class="kick">${esc(repName(k))}${who ? ' · ' + esc(who) : ''}</p><h1>${esc(D.name)}</h1><p class="sub">${esc([r.period || (D.tasks.length ? `${niceY(0)} – ${niceY(finishDay())}` : ''), D.status != null ? T('as of {0}', niceY(D.status)) : T('as of {0}', new Date().toLocaleDateString(LOC(), { day: 'numeric', month: 'short', year: 'numeric' }))].filter(Boolean).join(' · '))}</p></header>
    ${note.split('\n').filter(x => x.trim()).map(x => `<p class="note">${esc(x)}</p>`).join('')}
    ${r.say?.length ? `<div class="lead ${r.tone || ''}"><p><b>${esc(r.say[0])}</b>${r.say.length > 1 ? ' ' + esc(r.say.slice(1).join(' ')) : ''}</p></div>` : ''}
    ${shown.map(([, t, h]) => (t && shown.length + (r.say ? 1 : 0) > 1 ? `<h2>${esc(t)}</h2>` : '') + h).join('')}`;
}
function repBuild(k) {
  if (!D.tasks.some(t => !t.summary && !t.inactive)) return { say: [T('This project has no tasks yet.')], sections: [] };
  return { summary: repSummary, week: repWeek, problems: repProblems, critical: repCritical, milestones: repMilestones, who: repWho, ev: repEv, changes: repChanges, tasks: repTasks }[k]();
}
/* cols: [label, class]; rows: arrays of HTML cells, or { cls, cells }. */
function rtbl(cols, rows) {
  return `<table class="rtab"><thead><tr>${cols.map(([l, c]) => `<th scope="col"${c ? ` class="${c}"` : ''}>${l}</th>`).join('')}</tr></thead><tbody>${rows.map(r => { const c = r.cells || r; return `<tr${r.cls ? ` class="${r.cls}"` : ''}>${c.map((v, i) => `<td${cols[i][1] || (r.cls === 'grp' && c.length === 1) ? ` class="${cols[i][1] || ''}"` : ''}${c.length === 1 && cols.length > 1 ? ` colspan="${cols.length}"` : ''}>${v}</td>`).join('')}</tr>`; }).join('')}</tbody></table>`;
}
const repP = s => `<p>${esc(s)}</p>`, bad = s => `<span class="bad">${s}</span>`;
const rday = d => d == null ? '—' : esc(dateOf(d).getUTCFullYear() === dateOf(D.status ?? todayOff()).getUTCFullYear() ? nice(d) : niceY(d));
const repMine = t => !report.person || t.who.some(a => a.name === report.person);
const repIn = (a, b) => (!report.from || b >= offOf(report.from)) && (!report.to || a <= offOf(report.to));
const repPeriod = () => report.from || report.to ? `${report.from ? niceY(offOf(report.from)) : niceY(0)} – ${report.to ? niceY(offOf(report.to)) : niceY(finishDay())}` : '';
const repName1 = t => `${esc(t.name)}${t.crit && !t.done && !t.summary ? ` <i class="cr" title="${esc(T('critical path'))}">●</i>` : ''}`;
const critKey = () => `<p class="key"><i class="cr">●</i> ${T('On the critical path: if it is late, the project is late.')}</p>`;
const lateDays = t => Math.max(1, workDays(t.deadline + 1, fDay(t)));
const plus = n => n > 0 ? bad(T('+{0} d', n)) : n < 0 ? T('−{0} d', -n) : '0';
const repSlip = t => { const b = base0(t); return b ? t.edur || t.summary ? slipDays(Math.floor((b.f - 1) / 1440), fDay(t)) : slipDays(Math.floor(b.s / 1440), sDay(t)) : null; };
const stateOf = t => t.done ? T('Done') : t.late ? bad(T('Late')) : daysBehind(t) > 0 ? bad(plural(daysBehind(t), '1 day behind', '{0} days behind')) : t.started ? T('In progress') : T('Planned');
const listNames = (l, most = 3) => l.slice(0, most).join(', ') + (l.length > most ? ' ' + T('and {0} more', l.length - most) : '');
const meter = p => `<svg class="meter" width="60" height="6"><rect width="60" height="6" rx="2" fill="#E1E6E9"/><rect width="${60 * Math.min(100, p) / 100}" height="6" rx="2" fill="${chartColor(0)}"/></svg>`;
/* What is said about money, and the numbers behind it. */
function repMoney() {
  const { bac, ev, ac } = D.ev, closed = ovLeaves().every(t => t.done), hasBase = D.tasks.some(t => base0(t)?.cost > 0), eac = closed ? ac : ac > 0 && ev > 0 ? bac * ac / ev : D.cost, gap = Math.round(eac - bac), same = Math.abs(gap) < Math.max(1, bac * 0.005), pc = bac ? Math.round(Math.abs(gap) / bac * 100) : 0;
  const say = closed ? same ? T('It cost what was budgeted.') : gap > 0 ? T('It cost {0} more than the budget.', money(gap)) : T('It cost {0} less than the budget.', money(-gap))
    : !hasBase && !ac ? T('The plan costs {0}. Save a baseline to keep it as the budget.', money(D.cost)) : same ? T('The final cost would match the budget.') : gap > 0 ? T('The final cost would be {0} over the budget ({1}%).', money(gap), pc) : T('The final cost would be {0} under the budget ({1}%).', money(-gap), pc);
  return { bac, ev, ac, eac, gap: same ? 0 : gap, closed, hasBase, say, rows: [[T('Budget'), money(bac)], [closed ? T('Final cost') : T('Spent so far'), money(ac)], ...(closed ? [] : [[T('Forecast at completion'), gap > 0 && !same ? bad(money(eac)) : money(eac)]])] };
}
const facts = list => `<dl class="facts">${list.map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
/* Bars for a few rows on the project's time line: the cell and the scale for the header. */
function repTrack(list) {
  let a = 0, b = finishDay() + 1;
  for (const t of list) { const x = base0(t); a = Math.min(a, sDay(t)); b = Math.max(b, fDay(t) + 1); if (x) { a = Math.min(a, Math.floor(x.s / 1440)); b = Math.max(b, Math.ceil(x.f / 1440)); } }
  const W = 200, X = m => +((m / 1440 - a) / Math.max(1, b - a) * W).toFixed(1), now = refTime(), line = now / 1440 > a && now / 1440 < b ? `<line x1="${X(now)}" x2="${X(now)}" y1="0" y2="16" stroke="#855500" stroke-width="1" stroke-dasharray="2 2"/>` : '';
  return { head: `<span class="tk"><span>${esc(mmdd(a))}</span><span>${esc(mmdd(b - 1))}</span></span>`, cell: t => {
    const c = t.crit && !t.done ? chartColor(2) : chartColor(0), x = X(t.es), w = Math.max(1.5, X(t.ef) - x), p = t.summary ? t.pctR : t.pct, bs = base0(t);
    return `<svg class="rtrack" viewBox="0 0 ${W} 16" preserveAspectRatio="none">${line}${bs && t.edur + t.span ? `<rect x="${X(bs.s)}" y="12" width="${Math.max(1.5, X(bs.f) - X(bs.s))}" height="2.4" fill="#9AA5AD"/>` : ''}${!t.summary && !t.edur ? `<rect x="${x - 3}" y="4" width="6" height="7" fill="${c}"/>` : `<rect x="${x}" y="3" width="${w}" height="7" rx="1.5" fill="${c}" opacity=".35"/><rect x="${x}" y="3" width="${w * p / 100}" height="7" rx="1.5" fill="${c}"/>`}</svg>`;
  } };
}

/* ---------- project status ---------- */
function repSummary() {
  const v = verdict(); for (const [k, e] of QA) if (e.state === 'wait' && k.startsWith('/api/why')) e.then.add(repLater()); // what holds the date comes a moment later
  const leaves = ovLeaves(), done = leaves.filter(t => t.done).length, slip = baselineSlip(), m = repMoney(), stones = ovStones(), phases = ovPhases();
  // Advice on what to click is for the overview, not for who gets the report.
  const say = D.status == null && finishDay() < todayOff() && done < leaves.length ? v.say.slice(0, 1) : v.say.filter(s => s !== T('There is no deadline or baseline yet to tell whether that is on time.'));
  const tr = repTrack(phases), need = ovAttention().slice(0, 7), next = leaves.filter(t => !t.done && t.crit).sort((a, b) => a.es - b.es).slice(0, 6), over = D.loads.filter(l => l.over);
  return { say, tone: v.tone, sections: [
    ['facts', T('Key facts'), facts([[T('Finish'), rday(finishDay())], ...(slip ? [[T('Against the baseline'), slip.days ? plus(slip.days) : T('on time')]] : []), [T('Progress'), Math.round(D.progress) + '%'], [T('Tasks done'), T('{0} of {1}', done, leaves.length)]])],
    ['phases', T('Phases'), phases.length ? rtbl([[T('Phase')], [T('% done'), 'n'], [tr.head, 'tl'], [T('Start')], [T('Finish')], ...(slip ? [[T('Against the baseline'), 'n']] : [])], phases.slice(0, 14).map(t => [esc(t.name), Math.round(t.pctR) + '%', tr.cell(t), rday(sDay(t)), rday(fDay(t)), ...(slip ? [repSlip(t) == null ? '—' : plus(repSlip(t))] : [])])) : ''],
    ['stones', T('Milestones'), stones.length ? stoneTable(stones.length > 9 ? stones.slice(Math.max(0, stones.findIndex(t => !t.done) - 2)).slice(0, 9) : stones) : ''],
    ['need', T('Needs attention'), need.length ? rtbl([[T('What')], [T('Details')]], need.map(x => [esc(x.text), esc(x.sub || '')])) : repP(T('Nothing needs attention right now.'))],
    ['next', T('Next tasks on the critical path'), next.length ? rtbl([[T('Task')], [T('Who')], [T('Start')], [T('Finish')], [T('% done'), 'n']], next.map(t => [esc(t.name), esc(whoStr(t)) || '—', rday(sDay(t)), rday(fDay(t)), t.pct + '%'])) : ''],
    ['money', T('Costs'), D.cost > 0 || m.bac > 0 ? repP(m.say) + facts(m.rows) : ''],
    ['people', T('People'), D.loads.length ? repP(over.length ? sayOver(over) : T('Nobody is over-booked.')) + loadTable(D.loads) : '', true],
  ].filter(s => s[2]) };
}
const stoneTable = list => rtbl([[T('Milestone')], [T('Date')], ...(list.some(base0) ? [[T('Baseline')], [T('Difference'), 'n']] : []), [T('Status')]], list.map(t => { const b = base0(t), n = repSlip(t); return [repName1(t), rday(sDay(t)), ...(list.some(base0) ? [b ? rday(Math.floor(b.s / 1440)) : '—', n == null ? '—' : plus(n)] : []), stateOf(t)]; }));
const sayOver = over => over.length === 1 ? plural(over[0].over, '{1} is over-booked on 1 day.', '{1} is over-booked on {0} days.', over[0].name) : T('{0} people are over-booked: {1}.', over.length, listNames(over.map(l => l.name)));
const loadTable = ls => rtbl([[T('Name')], [T('Tasks'), 'n'], [T('Hours'), 'n'], [T('Cost'), 'n'], [T('Over-booked days'), 'n']], ls.map(l => [esc(l.name), l.tasks, resOf(l.name)?.kind === 'work' ? fmtHours(l.work) : '—', money(l.cost), l.over ? bad(l.over) : '—']));

/* ---------- this week and next ---------- */
function repWeek() {
  const a = unitStart('week', Math.max(refDay(), 0)), b = a + report.weeks * 7 - 1, all = ovLeaves().filter(t => sDay(t) <= b && (fDay(t) >= a || (!t.done && fDay(t) < a && t.es < refTime()))), left = all.filter(t => !t.done);
  const hours = new Map(); for (const p of usage?.people || []) for (const [id, days] of p.tasks) { let m = 0; for (const [d, v] of days) if (d >= a && d <= b) m += v; if (m) hours.set(p.name + '\n' + id, m); }
  const names = D.resources.filter(r => r.kind === 'work').map(r => r.name).filter(n => !report.person || n === report.person), byId = new Map(D.tasks.map(t => [t.id, t]));
  const day = rday;
  const table = (list, who) => rtbl([['', 'ck'], [T('Task')], [T('Start')], [T('Finish')], ...(who ? [[T('Hours'), 'n']] : []), [T('% done'), 'n'], [T('Waits for')]], list.sort((x, y) => x.es - y.es).map(t => {
    const wait = t.started ? [] : t.deps.map(d => byId.get(d.id)).filter(p => p && !p.done && !p.inactive);
    return [`<i class="rbox${t.done ? ' on' : ''}"></i>`, repName1(t) + (fDay(t) < a && !t.done ? ' ' + bad(T('overdue')) : '') + (t.note ? `<small>${esc(t.note)}</small>` : ''), day(sDay(t)), day(fDay(t)), ...(who ? [hours.get(who + '\n' + t.id) ? fmtHours(hours.get(who + '\n' + t.id)) : '—'] : []), t.pct + '%', esc(wait.map(p => p.name).slice(0, 2).join(', '))];
  }));
  const people = names.map(n => ({ n, list: all.filter(t => t.who.some(w => w.name === n)) })).filter(p => p.list.length), bare = report.person ? [] : all.filter(t => !t.who.some(w => names.includes(w.name)));
  for (const p of people) p.m = p.list.reduce((s, t) => s + (hours.get(p.n + '\n' + t.id) || 0), 0);
  const mine = report.person ? left.filter(repMine) : left, ends = mine.filter(t => fDay(t) <= b && fDay(t) >= a), top = [...people].sort((x, y) => y.m - x.m)[0], late = mine.filter(t => fDay(t) < a);
  const say = [!mine.length ? T('There is no pending work in these days.') : plural(mine.length, '1 task is pending in these days', '{0} tasks are pending in these days') + (ends.length ? ', ' + plural(ends.length, 'and 1 has to finish.', 'and {0} have to finish.') : '.'),
    ...(late.length ? [plural(late.length, '1 should have finished before: “{1}”.', '{0} should have finished before; the first is “{1}”.', late[0].name)] : []), ...(!report.person && people.length > 1 && top.m ? [T('{0} has the most work: {1}.', top.n, fmtHours(top.m))] : [])];
  return { say, tone: late.length ? 'warn' : '', period: `${niceY(a)} – ${niceY(b)}`, sections: [
    ['people', '', people.map((p, i) => `<h2${report.each && i ? ' class="newpage"' : ''}>${esc(p.n)}${p.m ? ` <small>${fmtHours(p.m)}</small>` : ''}</h2>${table(p.list, p.n)}`).join('') + (people.some(p => p.list.some(t => t.crit && !t.done)) ? critKey() : '')],
    ['bare', T('Milestones and unassigned tasks'), bare.length ? table(bare) : ''],
  ].filter(s => s[2]) };
}

/* ---------- late and at risk ---------- */
const repLater = () => once('report', () => { if (!$('#report').hidden) renderReport(); else if (printOpen() && PS.what === 'report') renderPreview(); });
const repWhy = t => { const e = askGet(whyUrl(t.id), repLater()); return e.state === 'error' ? { chain: [], lost: true } : e.data; };
function repProblems() {
  const late = D.tasks.filter(t => t.late && !t.inactive && repMine(t)).sort((a, b) => lateDays(b) - lateDays(a)), slow = ovLeaves().filter(t => daysBehind(t) > 0 && repMine(t)).sort((a, b) => (b.crit - a.crit) || daysBehind(b) - daysBehind(a));
  const slipped = ovLeaves().filter(t => repSlip(t) > 0 && repMine(t)).sort((a, b) => repSlip(b) - repSlip(a)), over = D.loads.filter(l => l.over && (!report.person || l.name === report.person)), now = refTime();
  const rest = ovAttention().filter(x => !x.person && !(x.task != null && [...late, ...slow].some(t => t.id === x.task)) && (!report.person || (x.task != null && repMine(task(x.task)))));
  // The scheduler says what holds each one, asked for the worst ones; the rest say only what is known here.
  const why = t => { const asks = late.indexOf(t) < 12, w = asks ? repWhy(t) : null; if (asks && !w) return '…'; const c = w && w.chain.map(x => task(x.id)).reverse().find(x => x && x !== t && !x.summary && !x.done && daysBehind(x) > 0); return c ? plural(daysBehind(c), '“{1}”, an earlier task, is 1 day behind', '“{1}”, an earlier task, is {0} days behind', c.name) : daysBehind(t) > 0 ? plural(daysBehind(t), 'it is 1 day behind', 'it is {0} days behind') : repSlip(t) > 0 ? T('it was planned for {0}', nice(Math.floor((base0(t).f - 1) / 1440))) : w && !w.lost ? T('with the planned duration it can\'t finish before that date') : ''; };
  const onPath = slow.filter(t => t.crit), say = [];
  if (late.length) say.push(plural(late.length, '“{1}” finishes {2} after its deadline.', '{0} deadlines are missed; the longest delay is “{1}”: {2}.', late[0].name, plural(lateDays(late[0]), '1 working day', '{0} working days')));
  if (slow.length) say.push(plural(slow.length, '1 task is behind schedule', '{0} tasks are behind schedule') + (onPath.length ? ', ' + plural(onPath.length, 'and “{1}” changes the finish date.', '{0} of them are on the critical path and change the finish date.', onPath[0].name) : T(', but the finish date doesn\'t change yet.')));
  if (over.length) say.push(sayOver(over));
  if (!say.length) say.push(rest.length ? T('Nothing is late. There are some details to review.') : T('Nothing is late or at risk.'));
  return { say, tone: late.length ? 'bad' : slow.length || over.length ? 'warn' : 'good', sections: [
    ['late', T('Missed deadlines'), late.length ? rtbl([[T('Task')], [T('Who')], [T('Finish')], [T('Deadline')], [T('Days late'), 'n'], [T('Why')]], late.map(t => [repName1(t), esc(whoStr(t)) || '—', rday(fDay(t)), rday(t.deadline), plus(lateDays(t)), esc(why(t))])) : ''],
    ['slow', T('Behind schedule'), slow.length ? rtbl([[T('Task')], [T('Who')], [T('Finish')], [T('% done'), 'n'], [T('Should be'), 'n'], [T('Days behind'), 'n']], slow.map(t => { const all = t.elapsed ? t.edur / 1440 * dmin() : t.edur; return [repName1(t), esc(whoStr(t)) || '—', rday(fDay(t)), t.pct + '%', Math.min(100, Math.round(t.pct + daysBehind(t) * dmin() / all * 100)) + '%', plus(daysBehind(t))]; })) + critKey() : ''],
    ['slip', T('Later than the baseline'), slipped.length ? rtbl([[T('Task')], [T('Who')], [T('Baseline finish')], [T('Finish')], [T('Difference'), 'n']], slipped.slice(0, 200).map(t => [repName1(t), esc(whoStr(t)) || '—', rday(Math.floor((base0(t).f - (t.edur ? 1 : 0)) / 1440)), rday(fDay(t)), plus(repSlip(t))])) : ''],
    ['over', T('Over-booked people'), over.length ? rtbl([[T('Name')], [T('Over-booked days'), 'n'], [T('Weeks of')]], over.map(l => [esc(l.name), l.over, esc(listNames([...new Set(l.days.filter(overOn(l)).map(([d]) => unitStart('week', d)))].map(w => mmdd(w)), 8))])) : ''],
    ['rest', T('Other points to review'), rest.length ? rtbl([[T('What')], [T('Details')]], rest.slice(0, 40).map(x => [esc(x.text), esc(x.sub || '')])) : ''],
  ].filter(s => s[2]) };
}

/* ---------- critical tasks ---------- */
function repCritical() {
  const all = ovLeaves().filter(t => !t.done), crit = all.filter(t => t.crit).sort((a, b) => a.es - b.es), near = all.filter(t => !t.crit && t.slack <= 2 * dmin()).sort((a, b) => a.slack - b.slack), slow = crit.filter(t => daysBehind(t) > 0), mine = crit.filter(repMine), next = crit[0], tr = repTrack(crit);
  const say = !crit.length ? [all.length ? T('There are no critical tasks: every task has slack.') : T('Every task is done.')] : [plural(crit.length, 'The finish date, {1}, depends on 1 task.', 'The finish date, {1}, depends on {0} tasks: if one is late, the project is late.', sayDate(finishDay())), slow.length ? plural(slow.length, '“{1}” is already behind.', '{0} are already behind; the first is “{1}”.', slow[0].name) : T('The first is “{0}”, until {1}.', next.name, sayDate(fDay(next))), ...(near.length ? [plural(near.length, '1 more has 2 days of slack or less.', '{0} more have 2 days of slack or less.')] : [])];
  return { say, tone: slow.length ? 'warn' : '', sections: [
    ['list', T('Tasks that determine the finish date'), mine.length ? rtbl([[T('Task')], [T('Who')], [tr.head, 'tl'], [T('Start')], [T('Finish')], [T('% done'), 'n'], [T('Status')]], mine.map(t => [esc(t.name), esc(whoStr(t)) || '—', tr.cell(t), rday(sDay(t)), rday(fDay(t)), t.pct + '%', stateOf(t)])) : ''],
    ['near', T('Almost critical'), near.filter(repMine).length ? rtbl([[T('Task')], [T('Who')], [T('Start')], [T('Finish')], [T('Slack'), 'n']], near.filter(repMine).map(t => [esc(t.name), esc(whoStr(t)) || '—', rday(sDay(t)), rday(fDay(t)), fmtDays(t.slack)])) : ''],
  ].filter(s => s[2]) };
}

/* ---------- milestones ---------- */
function repMilestones() {
  const all = ovStones().filter(t => repIn(sDay(t), sDay(t))), done = all.filter(t => t.done).length, next = all.find(t => !t.done), moved = all.filter(t => !t.done && repSlip(t) > 0), dead = D.tasks.filter(t => t.deadline != null && !t.inactive && repIn(t.deadline, t.deadline)).sort((a, b) => a.deadline - b.deadline), late = dead.filter(t => t.late);
  const say = !all.length ? [T('There are no milestones in this period.')] : [done === all.length ? plural(all.length, 'The milestone was reached.', 'All {0} milestones were reached.') : T('{0} of {1} milestones reached.', done, all.length) + ' ' + T('Next milestone: “{0}”, {1}.', next.name, sayDate(sDay(next))), ...(moved.length ? [plural(moved.length, '“{1}” has moved {2} from the baseline.', '{0} have moved from the baseline; “{1}” has moved the most: {2}.', ...(m => [m.name, plural(repSlip(m), '1 working day', '{0} working days')])([...moved].sort((a, b) => repSlip(b) - repSlip(a))[0]))] : []), ...(late.length ? [plural(late.length, '1 deadline is missed.', '{0} deadlines are missed.')] : [])];
  return { say, period: repPeriod(), tone: late.length ? 'bad' : moved.length ? 'warn' : '', sections: [
    ['list', T('Milestones'), all.length ? stoneTable(all) : ''],
    ['dead', T('Deadlines'), dead.length ? rtbl([[T('Task')], [T('Deadline')], [T('Finish')], [T('Days to spare'), 'n'], [T('Status')]], dead.map(t => [repName1(t), rday(t.deadline), rday(fDay(t)), t.late ? bad('−' + lateDays(t)) : workDays(fDay(t) + 1, t.deadline), stateOf(t)])) : ''],
  ].filter(s => s[2]) };
}

/* ---------- people and workload ---------- */
function repWho() {
  const people = D.resources.filter(r => (!report.person || r.name === report.person) && D.tasks.some(t => !t.summary && t.who.some(a => a.name === r.name)));
  if (!people.length) return { say: [T('Nobody is assigned yet.')], sections: [] };
  const lo = report.from ? offOf(report.from) : -1e9, hi = report.to ? offOf(report.to) : 1e9, work = people.filter(r => r.kind === 'work');
  const loads = work.map(r => { const l = D.loads.find(l => l.name === r.name); if (!l) return null; const days = l.days.filter(([d]) => d >= lo && d <= hi), over = days.filter(overOn(l)); return { r, l, days, over, m: days.reduce((s, x) => s + x[2], 0) }; }).filter(x => x && x.days.length).sort((a, b) => b.over.length - a.over.length || b.m - a.m);
  const over = loads.filter(x => x.over.length).map(x => ({ name: x.r.name, over: x.over.length })), busy = [...loads].sort((a, b) => b.m - a.m)[0];
  const first = Math.min(...loads.flatMap(x => x.days[0][0])), last = Math.max(...loads.map(x => x.days[x.days.length - 1][0])), unit = last - first > 98 ? 'month' : 'week', ps = []; for (let d = loads.length ? unitStart(unit, first) : 1; d <= last && ps.length < 14; d = unitNext(unit, d)) ps.push([d, unitNext(unit, d)]);
  const heat = x => ps.map(([a, b]) => { let m = 0, c = 0, o = 0; for (const [d, u, v] of x.days) if (d >= a && d < b) { m += v; if (u > capOn(x.r, d)) o++; } for (let d = a; d < b; d++) c += personMinutes(x.r, d); const p = c ? Math.round(m / c * 100) : 0; return m ? `<span class="heat${o ? ' over' : ''}" style="--a:${Math.min(1, p / 100)}">${c ? p + '%' : '!'}</span>` : ''; });
  const say = [over.length ? sayOver(over) : T('Nobody is over-booked.'), ...(loads.length > 1 ? [T('{0} has the most work: {1}.', busy.r.name, fmtHours(busy.m))] : loads.length ? [T('{0} has {1} of work.', busy.r.name, fmtHours(busy.m))] : [])];
  const rows = people.flatMap(r => {
    const ts = ovLeaves().filter(t => t.who.some(a => a.name === r.name) && sDay(t) <= hi && fDay(t) >= lo).sort((a, b) => a.es - b.es); if (!ts.length) return [];
    return [{ cls: 'grp', cells: [`<b>${esc(r.name)}</b>`] }, ...ts.map(t => { const a = t.who.find(x => x.name === r.name); return [repName1(t), rday(sDay(t)), rday(fDay(t)), r.kind === 'work' ? num(a.units) + '%' : r.kind === 'material' ? `${num(a.amount)} ${esc(r.unit)}` : money(a.amount), t.pct + '%', stateOf(t)]; })];
  });
  return { say, period: repPeriod(), tone: over.length ? 'warn' : '', sections: [
    ['load', T('Work per person'), loads.length ? rtbl([[T('Name')], [T('Hours'), 'n'], [T('Tasks'), 'n'], [T('Over-booked days'), 'n'], [T('Weeks of')]], loads.map(x => [esc(x.r.name), fmtHours(x.m), new Set(x.days.flatMap(d => d[3])).size, x.over.length ? bad(x.over.length) : '—', esc(listNames([...new Set(x.over.map(([d]) => unitStart('week', d)))].map(w => mmdd(w)), 5))])) : ''],
    ['heat', unit === 'week' ? T('Percentage of their hours assigned, by week') : T('Percentage of their hours assigned, by month'), ps.length ? rtbl([[T('Name')], ...ps.map(([a]) => [esc(unit === 'week' ? mmdd(a) : String(unitLabel('month', a))), 'h'])], loads.map(x => [esc(x.r.name), ...heat(x)])) + `<p class="key"><span class="heat over">%</span> ${T('Over-booked on some day')}</p>` : ''],
    ['tasks', T('Who does what'), rows.length ? rtbl([[T('Task')], [T('Start')], [T('Finish')], [T('Units'), 'n'], [T('% done'), 'n'], [T('Status')]], rows) + critKey() : ''],
  ].filter(s => s[2]) };
}

/* ---------- costs and earned value ---------- */
/* Cost spread over each task's working days (weighted by its usage when we have it). */
function costByDay(useBaseline) {
  const out = new Map(), add = (d, v) => out.set(d, (out.get(d) || 0) + v);
  // The server knows when each cost is spent (rates by date, start/end accrual).
  if (!useBaseline && usage?.costs) { for (const [, days] of usage.costs) for (const [d, c] of days) add(d, c); return out; }
  const byTask = usage ? new Map(usage.tasks.map(([id, days]) => [id, days])) : new Map();
  for (const t of D.tasks) {
    if (t.summary || t.inactive) continue;
    if (useBaseline) {
      const b = base0(t);
      // 'pv' mode: tasks without a baseline cost count at their current plan (like the totals).
      if (!b || !b.cost) { if (useBaseline !== 'pv') continue; } else {
        const a = Math.floor(b.s / 1440), z = Math.max(a, Math.floor((b.f - 1) / 1440)), days = [];
        for (let d = a; d <= z; d++) if (!isOff(d)) days.push(d);
        if (!days.length) days.push(a);
        days.forEach(d => add(d, b.cost / days.length));
        continue;
      }
    }
    if (!t.cost) continue;
    const days = byTask.get(t.id);
    if (days && days.length) { const tot = days.reduce((a, [, m]) => a + m, 0) || 1; days.forEach(([d, m]) => add(d, t.cost * m / tot)); }
    else add(sDay(t), t.cost);
  }
  return out;
}
// Report chart colors for each style (reports are on white paper, whatever the mode).
const CHART_COLORS = { modern: ['#1A7F8F', '#1B7340', '#C8460C', '#7C8891'], corporate: ['#2f6db5', '#2e7d4f', '#c0392b', '#8a9bb0'], classic: ['#4472c4', '#70ad47', '#c00000', '#a5a5a5'], executive: ['#566573', '#4d7c6a', '#a93226', '#aab4be'], mono: ['#111', '#111', '#111', '#888'] };
const chartColor = k => (CHART_COLORS[document.documentElement.dataset.style] || CHART_COLORS.modern)[k];
/* Lines on one axis. Each is told apart by its dash too, for black and white paper; the names are at the ends. */
function lineChart(series, labels, fmt) {
  const W = 700, H = 210, L = 62, R = 128, B = 22, max = Math.max(1, ...series.flatMap(s => s.values.filter(v => v != null))), step = (x => { const p = 10 ** Math.floor(Math.log10(x)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= x); })(max / 4), top = Math.ceil(max / step - 1e-9) * step;
  const x = k => L + k * (W - L - R) / Math.max(1, labels.length - 1), y = v => 10 + (1 - v / top) * (H - 10 - B), n = Math.ceil(labels.length / 9), ends = [];
  const lines = series.map((s, i) => {
    const k = s.values.findLastIndex(v => v != null); if (k < 0) return '';
    let ly = y(s.values[k]) + 4; ends.push([ly, s, k]);
    return `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''} points="${s.values.map((v, j) => v == null ? '' : `${x(j).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/><circle cx="${x(k)}" cy="${y(s.values[k])}" r="3.5" fill="${s.color}" stroke="#fff"/>`;
  }).join('');
  ends.sort((a, b) => a[0] - b[0]); for (let i = 1; i < ends.length; i++) ends[i][0] = Math.max(ends[i][0], ends[i - 1][0] + 24);
  const over = ends.length ? Math.max(0, ends[ends.length - 1][0] + 12 - (H - B)) : 0;
  return `<svg class="rchart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(series.map(s => s.name).join(', '))}">${[...Array(Math.round(top / step) + 1).keys()].map(k => `<line x1="${L}" x2="${W - R}" y1="${y(k * step)}" y2="${y(k * step)}" stroke="#E1E6E9"/><text x="${L - 6}" y="${y(k * step) + 3.5}" font-size="10" text-anchor="end" fill="#4E5A64">${esc(fmt(k * step))}</text>`).join('')}
    ${labels.map((l, k) => k % n ? '' : `<text x="${x(k)}" y="${H - 6}" font-size="10" text-anchor="middle" fill="#4E5A64">${esc(l)}</text>`).join('')}${lines}
    ${ends.map(([ly, s, k]) => `<line x1="${W - R + 8}" x2="${W - R + 22}" y1="${ly - over - 4}" y2="${ly - over - 4}" stroke="${s.color}" stroke-width="2"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/><text x="${W - R + 26}" y="${ly - over}" font-size="10.5" fill="#12181D">${esc(s.name)}<tspan x="${W - R + 26}" dy="11" fill="#4E5A64">${esc(fmt(s.values[k]))}</tspan></text>`).join('')}</svg>`;
}
function repEv() {
  if (!(D.cost > 0) && !(D.ev.bac > 0)) return { say: [T('This plan has no costs yet. Add a rate to people or a fixed cost to tasks.')], sections: [] };
  const m = repMoney(), st = D.status, measured = st != null && D.ev.pv > 0, spi = measured ? D.ev.ev / D.ev.pv : null, cpi = m.ac > 0 && st != null ? D.ev.ev / m.ac : null;
  const ps = periods(finishDay() > 120 ? 'month' : 'week'), month = finishDay() > 120, lab = ([a]) => month ? FMT.month.format(dateOf(a)) : mmdd(a), sum = map => ps.map(([a, b]) => { let v = 0; for (const [d, c] of map) if (d >= a && d < b) v += c; return v; }), cum = arr => { let s = 0; return arr.map(v => s += v); };
  const cur = sum(costByDay(false)), base = m.hasBase ? sum(costByDay(true)) : null, k = st == null ? -1 : ps.findIndex(([a, b]) => st >= a && st < b), pc = v => Math.round(Math.abs(v - 1) * 100);
  const say = [m.say]; if (measured && !m.closed) say.push(pc(spi) < 2 ? T('The work done so far matches the plan.') : spi < 1 ? T('Less work is done than planned: {0} of the {1} that should be done by {2}.', money(D.ev.ev), money(D.ev.pv), sayDate(st)) : T('More work is done than planned: {0} instead of {1} by {2}.', money(D.ev.ev), money(D.ev.pv), sayDate(st)));
  const words = st == null ? '' : rtbl([[T('Metric')], [T('Value'), 'n'], [T('What it means')]], [
    [T('Budget (BAC)'), money(m.bac), m.hasBase ? T('Cost of the work according to the baseline') : T('Cost of the current plan, because there is no baseline with costs')],
    [T('Planned value (PV)'), money(D.ev.pv), T('The work that should be done by {0}, at budget prices', esc(sayDate(st)))], [T('Earned value (EV)'), money(D.ev.ev), T('The work that is done, at budget prices')], [T('Actual cost (AC)'), money(m.ac), D.tasks.some(t => t.ac != null) ? T('Actual costs where they are recorded; otherwise, cost × % done') : T('Estimated as cost × % done, because no actual costs are recorded')],
    ...(spi != null ? [[T('Schedule (SPI = EV ÷ PV)'), spi < 0.98 ? bad(num(+spi.toFixed(2))) : num(+spi.toFixed(2)), pc(spi) < 2 ? T('On schedule') : spi < 1 ? T('Work advances {0}% slower than planned', pc(spi)) : T('Work advances {0}% faster than planned', pc(spi))]] : []),
    ...(cpi ? [[T('Cost (CPI = EV ÷ AC)'), cpi < 0.98 ? bad(num(+cpi.toFixed(2))) : num(+cpi.toFixed(2)), pc(cpi) < 2 ? T('Each task costs what was budgeted') : cpi < 1 ? T('The work done cost {0}% more than budgeted', Math.round((1 / cpi - 1) * 100)) : T('The work done cost {0}% less than budgeted', Math.round((1 - 1 / cpi) * 100))]] : []),
    ...(m.closed ? [] : [[T('Forecast at completion (EAC)'), m.gap > 0 ? bad(money(m.eac)) : money(m.eac), cpi ? T('If the remaining work keeps the same cost rate') : T('The current plan')]])]);
  const cumPV = cum(sum(costByDay('pv'))), upTo = v => ps.map((p, j) => j > k ? null : k === 0 ? v : v * (cumPV[j] / (cumPV[k] || 1)));
  const chart = measured && k >= 0 ? lineChart([{ name: T('Planned'), color: chartColor(3), dash: '5 4', values: cumPV }, { name: T('Work done'), color: chartColor(0), values: upTo(D.ev.ev) }, { name: T('Spent'), color: chartColor(2), dash: '2 3', values: upTo(m.ac) }], ps.map(lab), money) + `<p class="key">${T('“Work done” and “Spent” are known on the status date; before it they are drawn in proportion to the plan.')}</p>`
    : lineChart([{ name: T('Planned'), color: chartColor(0), values: cum(cur) }, ...(base ? [{ name: T('Baseline'), color: chartColor(3), dash: '5 4', values: cum(base) }] : [])], ps.map(lab), money);
  const cc = cum(cur), byRes = D.loads.filter(l => l.cost > 0).sort((a, b) => b.cost - a.cost), resSum = byRes.reduce((s, l) => s + l.cost, 0), rest = D.cost - resSum;
  return { say, tone: m.gap > 0 ? 'bad' : measured && spi < 0.95 ? 'warn' : '', sections: [
    ['facts', T('Key facts'), facts(m.rows)], ['words', T('Earned value explained'), words], ['chart', T('Cost over time'), chart],
    ['flow', T('Cash flow'), rtbl([[month ? T('Month') : T('Week of')], [T('Cost'), 'n'], [T('Cumulative'), 'n'], ...(base ? [[T('Baseline'), 'n'], [T('Difference'), 'n']] : [])], [...ps.map((p, j) => [esc(lab(p)), money(cur[j]), money(cc[j]), ...(base ? [money(base[j]), money(cur[j] - base[j])] : [])]), { cls: 'tot', cells: [T('Total'), money(D.cost), '', ...(base ? [money(base.reduce((a, b) => a + b, 0)), money(D.cost - base.reduce((a, b) => a + b, 0))] : [])] }])],
    ['res', T('Cost breakdown'), byRes.length ? rtbl([[T('Name')], [T('Cost'), 'n'], [T('Share'), 'n'], ['']], [...byRes.map(l => [esc(l.name), money(l.cost), Math.round(l.cost / D.cost * 100) + '%', meter(l.cost / D.cost * 100)]), ...(rest > 1 ? [[T('Fixed costs of tasks'), money(rest), Math.round(rest / D.cost * 100) + '%', meter(rest / D.cost * 100)]] : [])]) : ''],
    ['tasks', T('By task'), rtbl([[T('Task')], [T('Budget'), 'n'], ...(st != null ? [[T('Planned'), 'n'], [T('Work done'), 'n']] : []), [T('Spent'), 'n'], ...(st != null ? [[T('Cost difference'), 'n']] : []), [T('Current plan'), 'n']], D.tasks.filter(t => !t.inactive && (t.bac || t.cost)).map(t => ({ cls: t.summary ? 'sum' : '', cells: [`<span class="ind" style="--l:${t.level}">${esc(t.name)}</span>`, money(t.bac), ...(st != null ? [money(t.pv), money(t.ev)] : []), money(t.acv), ...(st != null ? [t.ev - t.acv < -0.5 ? bad(money(t.ev - t.acv)) : money(t.ev - t.acv)] : []), money(t.cost)] }))), true],
  ].filter(s => s[2]) };
}

/* ---------- what changed ---------- */
let repHist = null, repDiff = null; // versions of the file, and the comparison with the chosen one
function repSinces() {
  if (!repHist || repHist.path !== D.path || repHist.rev !== D.rev) {
    const h = repHist = { path: D.path, rev: D.rev, list: repHist?.path === D.path ? repHist.list : [] };
    api('GET', '/api/history').then(j => { if (repHist === h && j.ok) { h.list = j.entries; h.got = true; if (!$('#report').hidden && report.kind === 'changes') renderReport(); else if (printOpen() && PS.what === 'report' && PS.report === 'changes') renderPreview(); } });
  }
  const ns = [...new Set(D.tasks.flatMap(t => t.baselines.map(b => b.n)))].sort((a, b) => a - b), when = ms => new Date(ms).toLocaleString(LOC(), { dateStyle: 'medium', timeStyle: 'short' });
  return [...ns.map(n => ['b' + n, n ? T('Baseline {0}', n) : T('Baseline')]), ...[...repHist.list].reverse().slice(0, 200).map(e => ['h' + e.n, T('Version of {0}', when(e.ms))])];
}
const repSince = () => { const l = repSinces(); return l.some(x => x[0] === report.since) ? report.since : l[0]?.[0]?.[0] === 'b' ? l[0][0] : l[l.length - 1]?.[0] || ''; };
function repChanges() {
  const since = repSince(), name = repSinces().find(x => x[0] === since)?.[1];
  if (!since) return { say: [repHist?.got ? T('There is nothing to compare with yet. Save a baseline or make a change, and the earlier version is kept.') : T('Loading…')], sections: [] };
  let rows = [], fin = null, cost = null, added = 0, gone = 0;
  if (since[0] === 'b') {
    const n = +since.slice(1), of = t => t.baselines.find(b => b.n === n), ls = ovLeaves();
    const end = Math.max(...D.tasks.map(t => of(t)?.f ?? -Infinity)), was = ls.reduce((s, t) => s + (of(t)?.cost || 0), 0);
    fin = [Math.floor((end - 1) / 1440), finishDay()]; if (was) cost = [was, D.cost];
    for (const t of ls) { const b = of(t), z = t.edur ? 1 : 0; if (!b) { added++; rows.push({ n: t.name, k: 'added', s: [null, sDay(t)], f: [null, fDay(t)], c: [0, t.cost] }); } else if (b.s !== t.es || b.f !== t.ef) rows.push({ n: t.name, k: 'moved', s: [Math.floor(b.s / 1440), sDay(t)], f: [Math.floor((b.f - z) / 1440), fDay(t)], c: [b.cost, t.cost] }); }
  } else {
    const key = since + '\n' + D.rev;
    if (repDiff?.key !== key) {
      const d = repDiff = { key }; api('POST', `/api/compare?a=history:${since.slice(1)}&b=current`, '').then(j => { if (repDiff !== d) return; d.j = j; if (!$('#report').hidden) renderReport(); else if (printOpen()) renderPreview(); });
    }
    const j = repDiff.j; if (!j) return { say: [T('Comparing…')], sections: [] };
    if (!j.ok) return { say: [T('That version can\'t be compared: {0}', tr(j.error))], tone: 'warn', sections: [] };
    const o = offOf(j.start), at = (m, end) => m == null ? null : o + Math.floor((m - end) / 1440);
    fin = [at(j.a.finish, 1), at(j.b.finish, 1)]; cost = [j.a.cost, j.b.cost]; added = j.added; gone = j.removed;
    rows = j.tasks.filter(t => !t.summary || t.edited).map(t => ({ n: t.name, k: t.change === 'added' || t.change === 'removed' ? t.change : t.edited ? 'edited' : 'moved', s: t.start.map(m => at(m, 0)), f: t.finish.map((m, i) => at(m, t.start[i] === m ? 0 : 1)), c: t.cost.map(c => c || 0) }));
  }
  const days = slipDays(fin[0], fin[1]), dc = cost ? Math.round(cost[1] - cost[0]) : 0, kept = rows.filter(r => r.k !== 'added' && r.k !== 'removed'), word = { added: T('added'), removed: T('removed'), moved: T('moved'), edited: T('changed') };
  const by = r => r.f[0] == null || r.f[1] == null ? null : slipDays(r.f[0], r.f[1]), big = kept.filter(r => by(r)).sort((a, b) => Math.abs(by(b)) - Math.abs(by(a)))[0];
  const say = [!rows.length && !days && !dc ? T('There are no changes.') : !days ? T('The finish date stays the same: {0}.', sayDate(fin[1])) : days > 0 ? plural(days, 'The finish date changed from {1} to {2}: 1 working day later.', 'The finish date changed from {1} to {2}: {0} working days later.', sayDate(fin[0]), sayDate(fin[1])) : plural(-days, 'The finish date changed from {1} to {2}: 1 working day earlier.', 'The finish date changed from {1} to {2}: {0} working days earlier.', sayDate(fin[0]), sayDate(fin[1])),
    ...(dc ? [dc > 0 ? T('The cost went up by {0}.', money(dc)) : T('The cost went down by {0}.', money(-dc))] : []), ...(rows.length ? [[kept.length ? plural(kept.length, '1 task changed', '{0} tasks changed') : '', added ? plural(added, '1 is new', '{0} are new') : '', gone ? plural(gone, '1 was removed', '{0} were removed') : ''].filter(Boolean).join(', ') + '.'] : []), ...(big && Math.abs(by(big)) > 1 ? [by(big) > 0 ? T('“{0}” changed the most: {1} working days later.', big.n, by(big)) : T('“{0}” changed the most: {1} working days earlier.', big.n, -by(big))] : [])];
  const pair = ([a, b]) => a == null ? rday(b) : b == null ? `<s>${rday(a)}</s>` : a === b ? rday(b) : `<s>${rday(a)}</s> ${rday(b)}`, order = { removed: 0, added: 1, edited: 2, moved: 2 };
  rows.sort((a, b) => order[a.k] - order[b.k] || Math.abs(by(b) || 0) - Math.abs(by(a) || 0));
  return { say, period: `${name} → ${T('now')}`, tone: days > 0 || dc > 0 ? 'warn' : '', sections: [
    ['facts', T('Key facts'), rtbl([['']  , [T('Before')], [T('Now')], [T('Difference'), 'n']], [[T('Finish'), rday(fin[0]), rday(fin[1]), plus(days)], ...(cost ? [[T('Cost'), money(cost[0]), money(cost[1]), dc > 0 ? bad('+' + money(dc)) : money(dc)]] : [])])],
    ['list', T('Tasks that changed'), rows.length ? rtbl([[T('Task')], [T('What')], [T('Start')], [T('Finish')], [T('Days'), 'n'], [T('Cost'), 'n']], rows.slice(0, 1000).map(r => [esc(r.n), word[r.k], pair(r.s), pair(r.f), by(r) == null ? '—' : plus(by(r)), Math.round(r.c[1] - r.c[0]) ? (r.c[1] > r.c[0] ? '+' : '') + money(r.c[1] - r.c[0]) : ''])) : ''],
  ].filter(s => s[2]) };
}

/* ---------- task list ---------- */
function repTasks() {
  const on = ovLeaves().filter(t => repMine(t) && repIn(sDay(t), fDay(t))), ids = new Set(on.map(t => t.id)), par = parentsOf(D.tasks);
  D.tasks.forEach((t, i) => { if (ids.has(t.id) && !t.summary) for (let p = par[i]; p >= 0; p = par[p]) ids.add(D.tasks[p].id); });
  const done = on.filter(t => t.done).length, going = on.filter(t => t.started && !t.done).length;
  return { say: on.length ? [plural(on.length, '1 task', '{0} tasks') + ': ' + [plural(done, '1 done', '{0} done'), plural(going, '1 in progress', '{0} in progress'), plural(on.length - done - going, '1 not started', '{0} not started')].join(', ') + '.'] : [T('No task matches these options.')], period: repPeriod(), sections: on.length ? [['list', T('Tasks'), rtbl([['WBS'], [T('Task')], [T('Start')], [T('Finish')], [T('Duration'), 'n'], [T('Who')], [T('% done'), 'n']], D.tasks.filter(t => ids.has(t.id)).map(t => ({ cls: t.summary ? 'sum' : '', cells: [t.wbs, `<span class="ind" style="--l:${t.level}">${repName1(t)}</span>`, rday(sDay(t)), rday(fDay(t)), t.summary ? fmtDays(t.span) : t.edur ? fmtDur(t.edur, t.elapsed) : '—', t.summary ? '' : esc(whoStr(t)), Math.round(t.summary ? t.pctR : t.pct) + '%'] }))) + critKey()]] : [] };
}

/* ---------- pages ---------- */
/** Cuts a flat list of blocks into pages: { cw, ch } in pixels. Tables break between rows and repeat their header;
    a title never stays alone at the bottom. Gives the HTML of each page. */
function flowPages(html, box) {
  const m = document.createElement('div'); m.className = 'ps-measure'; m.innerHTML = `<div class="paper" style="width:${box.cw}px">${html}</div>`; document.body.append(m);
  const z = Z(), H = box.ch - 1, blocks = [...m.firstChild.children].map(el => {
    const r = el.getBoundingClientRect(), b = { el, tag: el.tagName, a: r.top / z, z: r.bottom / z, brk: el.classList.contains('newpage') };
    if (b.tag === 'TABLE') {
      b.head = el.tHead.getBoundingClientRect().height / z; b.rows = [...el.tBodies[0].rows].map(x => ({ h: x.getBoundingClientRect().height / z, grp: x.className === 'grp', html: x.outerHTML }));
      b.open = `<table class="${el.className}" style="table-layout:fixed"><colgroup>${[...el.tHead.rows[0].cells].map(c => `<col style="width:${(c.getBoundingClientRect().width / z).toFixed(2)}px">`).join('')}</colgroup>${el.tHead.outerHTML}<tbody>`;
    }
    return b;
  });
  m.remove();
  const pages = []; let cur = [], used = 0;
  const cut = () => { if (cur.length) { pages.push(cur.join('')); cur = []; used = 0; } };
  blocks.forEach((b, i) => {
    const gap = cur.length && i ? Math.max(0, b.a - blocks[i - 1].z) : 0, h = b.z - b.a, next = blocks[i + 1];
    let need = gap + h;
    if (b.rows) need = gap + b.head + b.rows.slice(0, 2).reduce((s, r) => s + r.h, 0);
    else if (b.tag === 'H2' && next) need += next.a - b.z + (next.rows ? next.head + next.rows.slice(0, 2).reduce((s, r) => s + r.h, 0) : next.z - next.a);
    if (b.brk || used + need > H) cut();
    if (cur.length) used += gap;
    if (!b.rows) { cur.push(b.el.outerHTML); used += h; return; }
    let rows = [];
    used += b.head;
    const flush = () => { if (rows.length) cur.push(b.open + rows.map(r => r.html).join('') + '</tbody></table>'); rows = []; };
    for (const r of b.rows) {
      if (used + r.h > H && rows.length) {
        // The name of a group goes with its first row.
        const last = rows.length > 1 && rows[rows.length - 1].grp ? rows.pop() : null;
        flush(); cut(); used = b.head; if (last) { rows.push(last); used += last.h; }
      }
      rows.push(r); used += r.h;
    }
    flush();
  });
  cut();
  return pages.length ? pages : [''];
}

addStrings('es', {
  'Days late': 'Días de atraso', 'Days behind': 'Días de atraso',
  'Project status': 'Estado del proyecto', 'This week and next': 'Esta semana y la próxima', 'Late and at risk': 'Atrasos y riesgos', 'Critical tasks': 'Tareas críticas', 'People and workload': 'Personas y carga de trabajo', 'Costs and earned value': 'Costos y valor ganado', 'What changed': 'Qué cambió',
  'What it includes': 'Qué incluye', 'Compare with': 'Comparar con', 'Only this week': 'Solo esta semana', '{0} weeks': '{0} semanas', 'One page per person': 'Una página por persona', 'Sections': 'Secciones', 'Comment': 'Comentario', 'It goes at the top of the report': 'Va al principio del reporte', 'Kept on this device, not in the project.': 'Se guarda en este dispositivo, no en el proyecto.',
  'This project has no tasks yet.': 'Este proyecto todavía no tiene tareas.', 'On the critical path: if it is late, the project is late.': 'En la ruta crítica: si se atrasa, se atrasa el proyecto.', '+{0} d': '+{0} d', '−{0} d': '−{0} d', 'Key facts': 'Datos clave', 'Against the baseline': 'Respecto a la línea base',
  'The plan costs {0}. Save a baseline to keep it as the budget.': 'El plan cuesta {0}. Guarda una línea base para conservarlo como presupuesto.', 'The final cost would be {0} over the budget ({1}%).': 'El costo final sería {0} mayor que el presupuesto ({1}%).', 'The final cost would be {0} under the budget ({1}%).': 'El costo final sería {0} menor que el presupuesto ({1}%).',
  'Needs attention': 'Requiere atención', 'Nothing needs attention right now.': 'Por ahora no hay nada que requiera atención.', 'Next tasks on the critical path': 'Próximas tareas en la ruta crítica', 'Difference': 'Diferencia', 'Over-booked days': 'Días con sobrecarga',
  'Waits for': 'Espera a', 'overdue': 'atrasada', 'There is no pending work in these days.': 'No hay trabajo pendiente en estos días.', '1 task is pending in these days': 'Hay 1 tarea pendiente en estos días', '{0} tasks are pending in these days': 'Hay {0} tareas pendientes en estos días', 'and 1 has to finish.': 'y 1 debe terminar.', 'and {0} have to finish.': 'y {0} deben terminar.',
  '1 should have finished before: “{1}”.': '1 debió terminar antes: “{1}”.', '{0} should have finished before; the first is “{1}”.': '{0} debieron terminar antes; la primera es “{1}”.', '{0} has the most work: {1}.': '{0} tiene la mayor carga de trabajo: {1}.', '{0} has {1} of work.': '{0} tiene {1} de trabajo.', 'Milestones and unassigned tasks': 'Hitos y tareas sin asignar',
  '“{1}”, an earlier task, is 1 day behind': '“{1}”, una tarea anterior, tiene 1 día de atraso', '“{1}”, an earlier task, is {0} days behind': '“{1}”, una tarea anterior, tiene {0} días de atraso', 'it is 1 day behind': 'tiene 1 día de atraso', 'it is {0} days behind': 'tiene {0} días de atraso', 'it was planned for {0}': 'estaba planeada para el {0}', 'with the planned duration it can\'t finish before that date': 'con la duración planeada no alcanza a terminar antes de esa fecha',
  '“{1}” finishes {2} after its deadline.': '“{1}” termina {2} después de su fecha límite.', '{0} deadlines are missed; the longest delay is “{1}”: {2}.': 'No se cumplen {0} fechas límite; el mayor atraso es el de “{1}”: {2}.', '1 task is behind schedule': '1 tarea va atrasada', '{0} tasks are behind schedule': '{0} tareas van atrasadas', 'and “{1}” changes the finish date.': 'y “{1}” cambia la fecha de fin.', '{0} of them are on the critical path and change the finish date.': '{0} están en la ruta crítica y cambian la fecha de fin.', ', but the finish date doesn\'t change yet.': ', pero por ahora no cambian la fecha de fin.',
  'Nothing is late. There are some details to review.': 'No hay atrasos. Hay algunos detalles por revisar.', 'Nothing is late or at risk.': 'No hay atrasos ni riesgos.', 'Missed deadlines': 'Fechas límite incumplidas', 'Why': 'Por qué', 'Should be': 'Debería llevar', 'Later than the baseline': 'Después de la línea base', 'Over-booked people': 'Personas con sobrecarga', 'Weeks of': 'Semanas del', 'Other points to review': 'Otros puntos por revisar',
  'There are no critical tasks: every task has slack.': 'No hay tareas críticas: todas tienen holgura.', 'Every task is done.': 'Todas las tareas están terminadas.', 'The finish date, {1}, depends on 1 task.': 'La fecha de fin, {1}, depende de 1 tarea.', 'The finish date, {1}, depends on {0} tasks: if one is late, the project is late.': 'La fecha de fin, {1}, depende de {0} tareas: si una se atrasa, se atrasa el proyecto.', '“{1}” is already behind.': '“{1}” ya va atrasada.', '{0} are already behind; the first is “{1}”.': '{0} ya van atrasadas; la primera es “{1}”.', 'The first is “{0}”, until {1}.': 'La primera es “{0}”, hasta el {1}.',
  '1 more has 2 days of slack or less.': 'Otra tiene 2 días de holgura o menos.', '{0} more have 2 days of slack or less.': 'Otras {0} tienen 2 días de holgura o menos.', 'Tasks that determine the finish date': 'Tareas que determinan la fecha de fin', 'Almost critical': 'Casi críticas',
  'There are no milestones in this period.': 'No hay hitos en este periodo.', 'The milestone was reached.': 'Se cumplió el hito.', 'All {0} milestones were reached.': 'Se cumplieron los {0} hitos.', '{0} of {1} milestones reached.': 'Se han cumplido {0} de {1} hitos.', 'Next milestone: “{0}”, {1}.': 'Próximo hito: “{0}”, {1}.', '“{1}” has moved {2} from the baseline.': '“{1}” cambió {2} respecto a la línea base.', '{0} have moved from the baseline; “{1}” has moved the most: {2}.': '{0} cambiaron respecto a la línea base; el mayor cambio es el de “{1}”: {2}.', '1 deadline is missed.': 'No se cumple 1 fecha límite.', '{0} deadlines are missed.': 'No se cumplen {0} fechas límite.', 'Deadlines': 'Fechas límite', 'Days to spare': 'Días de anticipación',
  'Work per person': 'Trabajo por persona', 'Percentage of their hours assigned, by week': 'Porcentaje asignado de sus horas, por semana', 'Percentage of their hours assigned, by month': 'Porcentaje asignado de sus horas, por mes', 'Over-booked on some day': 'Con sobrecarga algún día',
  'This plan has no costs yet. Add a rate to people or a fixed cost to tasks.': 'Este plan todavía no tiene costos. Agrega una tarifa a las personas o un costo fijo a las tareas.', 'The work done so far matches the plan.': 'El trabajo terminado corresponde a lo planeado.', 'Less work is done than planned: {0} of the {1} that should be done by {2}.': 'Hay menos trabajo terminado que el planeado: {0} de los {1} que debían estar listos al {2}.', 'More work is done than planned: {0} instead of {1} by {2}.': 'Hay más trabajo terminado que el planeado: {0} en lugar de {1} al {2}.',
  'Metric': 'Indicador', 'Value': 'Valor', 'What it means': 'Qué significa', 'Budget (BAC)': 'Presupuesto (BAC)', 'Cost of the current plan, because there is no baseline with costs': 'Costo del plan actual, porque no hay una línea base con costos', 'The work that should be done by {0}, at budget prices': 'El trabajo que debía estar terminado al {0}, a precios del presupuesto', 'The work that is done, at budget prices': 'El trabajo terminado, a precios del presupuesto',
  'Schedule (SPI = EV ÷ PV)': 'Tiempo (SPI = EV ÷ PV)', 'On schedule': 'A tiempo', 'Work advances {0}% slower than planned': 'El trabajo avanza {0}% más lento de lo planeado', 'Work advances {0}% faster than planned': 'El trabajo avanza {0}% más rápido de lo planeado', 'Cost (CPI = EV ÷ AC)': 'Costo (CPI = EV ÷ AC)', 'Each task costs what was budgeted': 'Cada tarea cuesta lo presupuestado', 'The work done cost {0}% more than budgeted': 'El trabajo terminado costó {0}% más de lo presupuestado', 'The work done cost {0}% less than budgeted': 'El trabajo terminado costó {0}% menos de lo presupuestado',
  'Forecast at completion (EAC)': 'Pronóstico al terminar (EAC)', 'If the remaining work keeps the same cost rate': 'Si el trabajo que falta se mantiene al mismo ritmo de costo', 'The current plan': 'El plan actual', 'Work done': 'Trabajo terminado', 'Spent': 'Gastado', '“Work done” and “Spent” are known on the status date; before it they are drawn in proportion to the plan.': '“Trabajo terminado” y “Gastado” se conocen en la fecha de estado; antes de ella se dibujan en proporción al plan.',
  'Earned value explained': 'Explicación del valor ganado', 'Cost over time': 'Costo en el tiempo', 'Cost breakdown': 'Distribución del costo', 'Fixed costs of tasks': 'Costos fijos de las tareas', 'Cost difference': 'Diferencia de costo', 'Current plan': 'Plan actual',
  'Version of {0}': 'Versión del {0}', 'There is nothing to compare with yet. Save a baseline or make a change, and the earlier version is kept.': 'Todavía no hay con qué comparar. Guarda una línea base o haz un cambio, y se conservará la versión anterior.', 'That version can\'t be compared: {0}': 'Esa versión no se puede comparar: {0}', 'added': 'agregada', 'removed': 'eliminada', 'moved': 'cambió de fecha', 'changed': 'cambiada', 'There are no changes.': 'No hay cambios.',
  'The finish date stays the same: {0}.': 'La fecha de fin se mantiene: {0}.', 'The finish date changed from {1} to {2}: 1 working day later.': 'La fecha de fin cambió del {1} al {2}: 1 día laborable después.', 'The finish date changed from {1} to {2}: {0} working days later.': 'La fecha de fin cambió del {1} al {2}: {0} días laborables después.', 'The finish date changed from {1} to {2}: 1 working day earlier.': 'La fecha de fin cambió del {1} al {2}: 1 día laborable antes.', 'The finish date changed from {1} to {2}: {0} working days earlier.': 'La fecha de fin cambió del {1} al {2}: {0} días laborables antes.',
  'The cost went up by {0}.': 'El costo subió {0}.', 'The cost went down by {0}.': 'El costo bajó {0}.', '1 task changed': 'Cambió 1 tarea', '{0} tasks changed': 'Cambiaron {0} tareas', '1 is new': '1 es nueva', '{0} are new': '{0} son nuevas', '1 was removed': 'se eliminó 1', '{0} were removed': 'se eliminaron {0}', '“{0}” changed the most: {1} working days later.': 'El mayor cambio es el de “{0}”: {1} días laborables después.', '“{0}” changed the most: {1} working days earlier.': 'El mayor cambio es el de “{0}”: {1} días laborables antes.',
  'now': 'ahora', 'Before': 'Antes', 'Now': 'Ahora', 'Tasks that changed': 'Tareas que cambiaron', 'No task matches these options.': 'Ninguna tarea coincide con estas opciones.', '1 done': '1 terminada', '{0} done': '{0} terminadas', '1 in progress': '1 en curso', '{0} in progress': '{0} en curso', '1 not started': '1 sin empezar', '{0} not started': '{0} sin empezar',
});
