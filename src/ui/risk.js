"use strict";
/* rplan — how sure the finish is: three-point estimates for each task, the project played out many times by the engine
   (always with the same seed, so the same plan gives the same answer), and what to do about what it finds. */

/* ---------- the simulation ---------- */
const RISK_RUNS = 2000, RISK_FIRST = 200;
const riskReady = () => !!D.risk?.range || D.tasks.some(t => t.est && !t.summary && !t.done && !t.inactive);
/** { state: 'none' | 'wait' | 'error' | 'ok', data, final }: a quick pass answers first and the full one replaces it. */
function riskNow(then) {
  if (!riskReady() || !ovLeaves().some(t => !t.done)) return { state: 'none' };
  const ask = n => asked('risk:' + n, () => api('GET', `/api/risk?seed=1&runs=${n}`), then, n === RISK_FIRST ? 150 : 350);
  const full = qaKnown('risk:' + RISK_RUNS); if (full) return { state: 'ok', data: full, final: true };
  const quick = ask(RISK_FIRST); if (quick.state !== 'ok') return quick;
  const all = quick.data.runs < RISK_FIRST ? null : ask(RISK_RUNS); // a plan so large that the engine already did what it can
  return all?.state === 'error' ? all : { state: 'ok', data: quick.data, final: !all };
}
/** Share of the runs that finish on day d or before. */
function chanceBy(r, d) {
  let n = 0; for (const b of r.finish.histogram) { const a = offOf(b.from), z = offOf(b.to); if (d >= z) n += b.n; else if (d >= a) n += b.n * (d - a + 1) / (z - a + 1); }
  return n / r.runs;
}
const pctSay = x => x <= 0 ? '0%' : x < .01 ? T('less than 1%') : x >= 1 ? T('practically 100%') : x > .99 ? T('more than 99%') : Math.round(x * 100) + '%';
const riskAt = (r, p) => offOf(r.finish.percentiles.find(x => x.p === p).date);
/** The date that matters: the last deadline still open, or else the finish of the plan. */
function riskGoal(r) { const d = D.tasks.filter(t => t.deadline != null && !t.inactive && !t.done).map(t => t.deadline); return d.length ? { day: Math.max(...d), dead: true } : { day: offOf(r.finish.planDate), dead: false }; }

/* ---------- the chart: how often it finishes each day, and how sure each date is ---------- */
let rkTarget = null, rkOf = null; // the day being asked about
function riskChart(r) {
  const H = r.finish.histogram, g = riskGoal(r), plan = offOf(r.finish.planDate);
  return { bars: H.map(b => ({ a: offOf(b.from), z: offOf(b.to), n: b.n })), goal: g, plan, lo: Math.min(plan, g.dead ? g.day : plan, offOf(H[0].from)), hi: Math.max(plan, g.dead ? g.day : plan, offOf(H.at(-1).to)) };
}
function drawRisk(box, r) {
  const c = riskChart(r), W = Math.max(280, box.clientWidth), L = 42, R = 14, T0 = 48, H1 = 104, GAP = 36, H2 = 92, B = 24, H = T0 + H1 + GAP + H2 + B, per = (W - L - R) / (c.hi - c.lo + 1);
  // Too few days would make huge bars; too many, none at all.
  const x = d => L + (d - c.lo) * per, max = Math.max(...c.bars.map(b => b.n)), y1 = n => T0 + H1 * (1 - n / max), top2 = T0 + H1 + GAP, y2 = p => top2 + H2 * (1 - p);
  const bars = c.bars.map((b, i) => { if (!b.n) return ''; const w0 = (b.z - b.a + 1) * per, w = Math.max(1, Math.min(24, w0 - 2)), X = x(b.a) + (w0 - w) / 2, Y = Math.min(y1(b.n), T0 + H1 - 1.5), h = T0 + H1 - Y, k = Math.min(4, w / 2, h); return `<path data-i="${i}" d="M${X},${T0 + H1}V${Y + k}q0,${-k} ${k},${-k}h${w - 2 * k}q${k},0 ${k},${k}V${T0 + H1}Z"/>`; }).join('');
  const pts = [[c.lo, 0]]; let sum = 0; for (const b of c.bars) { if (b.a > pts.at(-1)[0]) pts.push([b.a, sum / r.runs]); sum += b.n; pts.push([b.z + 1, sum / r.runs]); } pts.push([c.hi + 1, 1]);
  const line = pts.map(([d, p], i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)},${y2(p).toFixed(1)}`).join('');
  // Names of the two dates, side by side when they are close.
  const marks = [[c.plan, T('plan'), 'pl'], ...(c.goal.dead ? [[c.goal.day, T('deadline'), 'dl']] : [])].map(([d, l, k]) => ({ X: x(d) + per, d, l, k })), near = marks.length > 1 && Math.abs(marks[0].X - marks[1].X) < 80;
  const mk = marks.map((m, i) => { const first = near && m.X <= marks[1 - i].X && (m.X < marks[1 - i].X || i === 0), side = near ? (first ? 'end' : 'start') : m.X > W - 70 ? 'end' : m.X < L + 60 ? 'start' : 'middle'; const tx = near ? m.X + (first ? -4 : 4) : m.X; return `<g class="mk ${m.k}"><line x1="${m.X}" x2="${m.X}" y1="${T0 - 8}" y2="${top2 + H2}"/><text x="${Math.max(tx, side === 'end' ? L + 40 : 0)}" y="${T0 - 14}" text-anchor="${side}">${esc(m.l)} ${esc(mmdd(m.d))}</text></g>`; }).join('');
  const step = Math.max(1, Math.ceil(64 / per)), ticks = []; for (let d = c.lo; d <= c.hi; d += step) if (x(d) < W - R - 14) ticks.push(d);
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" aria-hidden="true"><text class="cap" x="0" y="11">${T('How many simulations finish each day')}</text>
    <line class="g" x1="${L}" x2="${W - R}" y1="${T0 + H1}" y2="${T0 + H1}"/><text x="${L - 6}" y="${T0 + 8}" text-anchor="end">${pctSay(max / r.runs)}</text><g class="hist">${bars}</g>
    <text class="cap" x="${L}" y="${top2 - 6}">${T('Chance of finishing by each date')}</text>${[0, .5, .9].map(p => `<line class="g" x1="${L}" x2="${W - R}" y1="${y2(p)}" y2="${y2(p)}"/><text x="${L - 6}" y="${y2(p) + 4}" text-anchor="end">${p * 100}%</text>`).join('')}
    <path class="cum" d="${line}"/>${mk}${ticks.map(d => `<text x="${x(d) + per / 2}" y="${H - 6}" text-anchor="middle">${esc(mmdd(d))}</text>`).join('')}
    <g class="tg"><line y1="${T0 - 4}" y2="${top2 + H2}"/><circle class="dot" r="5"/><circle class="grip" r="8" cy="${T0 + H1}"/></g></svg>`;
  const tg = $('.tg', box), put = d => {
    rkTarget = Math.max(c.lo, Math.min(c.hi, d)); const X = x(rkTarget) + per, p = chanceBy(r, rkTarget), say = T('{0} by {1}', pctSay(p), sayDate(rkTarget));
    $('line', tg).setAttribute('x1', X); $('line', tg).setAttribute('x2', X); $('.dot', tg).setAttribute('cx', X); $('.dot', tg).setAttribute('cy', y2(p)); $('.grip', tg).setAttribute('cx', X);
    $$('.hist path', box).forEach(e => e.classList.toggle('late', c.bars[+e.dataset.i].a > rkTarget));
    box.setAttribute('aria-valuenow', rkTarget); box.setAttribute('aria-valuetext', say);
    const out = $('#rk-out'); if (out) out.innerHTML = `<b>${pctSay(p)}</b> <span>${T('chance of finishing by {0}', esc(sayDate(rkTarget)))}</span>`; const f = $('#rk-date'); if (f && f !== document.activeElement) f.value = dateStr(rkTarget);
  };
  box.setAttribute('aria-valuemin', c.lo); box.setAttribute('aria-valuemax', c.hi); box._put = put; put(rkTarget ?? c.goal.day);
  const at = e => { const q = box.getBoundingClientRect(); return Math.round(c.lo + ((e.clientX - q.left) / q.width * W - L) / per - .5 - .5); };
  box.onpointerdown = e => { if (e.button) return; box.setPointerCapture(e.pointerId); box._on = true; put(at(e)); box.focus({ preventScroll: true }); };
  box.onpointermove = e => { if (box._on) return put(at(e)); if (e.pointerType !== 'mouse') return; const d = Math.max(c.lo, Math.min(c.hi, at(e) + 1)), b = c.bars.find(b => d >= b.a && d <= b.z); showTip(e, `<h5>${esc(b && b.a !== b.z ? sayRange(b.a, b.z) : sayDate(d))}</h5><div class="g"><span>${T('Finish that day')}</span><b>${pctSay((b?.n || 0) / r.runs)}</b><span>${T('By that day')}</span><b>${pctSay(chanceBy(r, b ? b.z : d))}</b></div>`); };
  box.onpointerup = box.onpointercancel = () => { box._on = false; }; box.onpointerleave = hideTip;
  box.onkeydown = e => { const to = { ArrowLeft: rkTarget - 1, ArrowRight: rkTarget + 1, ArrowDown: rkTarget - 1, ArrowUp: rkTarget + 1, PageDown: rkTarget - 5, PageUp: rkTarget + 5, Home: c.lo, End: c.hi }[e.key]; if (to !== undefined) { e.preventDefault(); e.stopPropagation(); put(to); } };
}

/* ---------- the dialog ---------- */
const RISK_RANGES = [[[90, 120], () => T('Reliable estimates: from −10% to +20%')], [[85, 140], () => T('Typical estimates: from −15% to +40%')], [[75, 200], () => T('Very uncertain estimates: from −25% to double')]];
const rangeOn = r => D.risk?.range && r[0] === D.risk.range[0] && r[1] === D.risk.range[1];
const riskIntro = () => `<p>${T('Each task has an optimistic, a most likely and a pessimistic duration. rplan simulates the project 2,000 times and calculates the chance of finishing by each date.')}</p>`;
const riskSettings = () => `<div class="g2 rk-set"><label class="fl">${T('Tasks without an estimate of their own')}<select id="rk-range" data-rk="range"><option value="" ${D.risk?.range ? '' : 'selected'}>${T('Last exactly as planned')}</option>${RISK_RANGES.map(([r, l]) => `<option value="${r.join('-')}" ${rangeOn(r) ? 'selected' : ''}>${l()}</option>`).join('')}${D.risk?.range && !RISK_RANGES.some(x => rangeOn(x[0])) ? `<option value="${D.risk.range.join('-')}" selected>${T('From {0}% to {1}% of their duration', ...D.risk.range)}</option>` : ''}</select></label>
  <label class="fl chk"><input type="checkbox" id="rk-corr" data-rk="corr" ${D.risk?.correlation ? 'checked' : ''}><span>${T('Delays happen together')}<small class="hint">${T('When one task is late, the others are likely to be late too')}</small></span></label></div>`;
/** What to do about a task that decides the finish. */
function riskAdvice(x) {
  const t = task(x.id); if (!t) return '';
  if (!x.estimated) return T('It uses the general estimate. Give it its own.');
  const w = (t.est[2] - t.est[0]) / Math.max(1, t.est[1]);
  return w > .6 ? T('Its duration is very uncertain. Resolve the open questions early, or split the task.') : t.started ? T('It is in progress. Follow it closely.') : T('It has little slack. Start it earlier or assign more people.');
}
function riskBody(r, final) {
  const g = riskGoal(r), p = chanceBy(r, g.day), p90 = riskAt(r, 90), top = r.tasks.filter(x => x.impact > .02 && x.criticality > .02).slice(0, 5), max = top[0]?.impact || 1, cost = r.cost, dear = D.cost > 0 && cost.histogram.length > 1;
  const by = [pctSay(p), sayDate(g.day)], lead = p > .99 ? T('It is almost certain to finish by {1}, {0}.', g.dead ? T('the deadline') : T('the planned date'), by[1]) : p < .01 ? T('It is very unlikely to finish by {1}, {0}.', g.dead ? T('the deadline') : T('the planned date'), by[1]) : g.dead ? T('There is a {0} chance of finishing by the deadline, {1}.', ...by) : T('There is a {0} chance of finishing by the planned date, {1}.', ...by);
  const safe = p >= .9 ? T('That is a date you can promise.') : T('For a 90% chance of making it, promise {0}.', sayDate(p90));
  const dl = r.marks.filter(m => m.deadline), cp = k => cost.percentiles.find(x => x.p === k).cost;
  return `<p class="rk-lead"><b>${esc(lead.replace(/ a (?=(8\d?|11|18)%)/, ' an '))}</b> ${esc(safe)}</p>
    <div class="rk-ask"><div id="rk-out" aria-live="off"></div><label class="fl">${T('Check another date')}<input type="date" id="rk-date"></label></div>
    <div class="ov-chart rk-chart" id="rk-chart" tabindex="0" role="slider" aria-label="${T('Date being checked')}"></div>
    <p class="hint">${final ? T('Based on {0} simulations. Drag the line, or use the arrow keys, to check another date.', FMT.int.format(r.runs)) : T('Preliminary result with {0} simulations. Calculating the full result…', FMT.int.format(r.runs))}</p>
    ${top.length ? `<h4>${T('Tasks with the most influence')}</h4><p class="mut rk-p">${T('These can change the finish date the most. Take care of them first.')}</p><ul class="rk-top">${top.map(x => `<li><button data-act="rk-task" data-task="${x.id}"><span class="n">${esc(x.name)}</span><i style="--w:${Math.max(2, x.impact / max * 100).toFixed(1)}%"></i><small>${x.criticality > .99 ? T('Determines the finish date in every simulation.') : T('Determines the finish date in {0} of the simulations.', pctSay(x.criticality))} ${esc(riskAdvice(x))}</small></button></li>`).join('')}</ul>` : ''}
    ${dl.length > 1 ? `<h4>${T('Deadlines')}</h4><table class="cmp-t"><tr><th scope="col">${T('Task')}</th><th scope="col">${T('Deadline')}</th><th scope="col">${T('Chance')}</th></tr>${dl.slice(0, 20).map(m => `<tr><td>${esc(m.name)}</td><td>${esc(sayDate(offOf(m.deadline)))}</td><td class="${m.chance < .5 ? 'bad' : ''}">${pctSay(m.chance)}</td></tr>`).join('')}</table>` : ''}
    ${dear ? `<h4>${T('Likely cost')}</h4><p class="rk-p">${T('It will most likely cost between {0} and {1}. The plan says {2}, with a {3} chance that it is enough. For a 90% chance of staying within budget, set aside {1}.', money(cp(10)), money(cp(90)), money(cost.plan), pctSay(cost.chance))}</p>` : ''}
    <details class="ov-table" data-tab="risk" ${ovTables.has('risk') ? 'open' : ''}><summary>${T('Show as a table')}</summary><table><tr><th>${T('Probability')}</th><th>${T('Finishes by')}</th>${dear ? `<th>${T('Costs up to')}</th>` : ''}</tr>${r.finish.percentiles.map(x => `<tr><td>${x.p}%</td><td>${esc(sayDate(offOf(x.date)))}</td>${dear ? `<td>${money(cp(x.p))}</td>` : ''}</tr>`).join('')}</table></details>`;
}
registerDialog('risk', {
  title: () => T('How likely is it to finish on time?'), width: 760, open: () => { rkTarget = null; },
  render: () => {
    if (!ovLeaves().some(t => !t.done)) return `<p>${T('Every task is done: there is nothing left to simulate.')}</p>`;
    const e = riskNow(redrawDlg('risk'));
    if (e.state === 'none') return `${riskIntro()}<p>${T('To start, choose how much your estimates usually vary. You can adjust each task later, in its details.')}</p><div class="rk-start">${RISK_RANGES.map(([r, l], k) => `<button class="btn ${k === 1 ? 'primary' : ''}" data-act="rk-start:${r.join('-')}">${l()}</button>`).join('')}</div>`;
    const body = e.state === 'wait' ? `<div class="rk-wait">${waitHtml(T('Simulating the project…'))}</div>` : e.state === 'error' ? `<p>${esc(tr(e.error))}</p>` : riskBody(e.data, e.final);
    setTimeout(() => { const box = $('#rk-chart'); if (box && e.state === 'ok' && dlgKind === 'risk') drawRisk(box, e.data); $('#dlg details[data-tab]')?.addEventListener('toggle', x => x.target.open ? ovTables.add('risk') : ovTables.delete('risk')); }, 0);
    return `${body}<h4>${T('How it is calculated')}</h4>${riskSettings()}<p class="hint">${T('It only considers how much durations can vary. It doesn\'t include tasks that are missing from the plan.')}</p>`;
  },
});
const setRisk = (range, corr) => commit(m => { m.risk = { range, correlation: corr }; }, T('Estimates saved'));
registerAction('risk', () => openDialog('risk'));
registerAction('rk-start', (el, arg) => setRisk(arg.split('-').map(Number), D.risk?.correlation || 0));
registerAction('rk-task', el => { closeDialog(); sel = new Set([+el.dataset.task]); primary = anchor = +el.dataset.task; ovDetail('estimate', '[data-est="0"]'); });
document.addEventListener('change', e => {
  const k = e.target.dataset?.rk;
  if (k === 'range') setRisk(e.target.value ? e.target.value.split('-').map(Number) : null, D.risk?.correlation || 0);
  else if (k === 'corr') setRisk(D.risk?.range || null, e.target.checked ? 30 : 0);
  else if (e.target.id === 'rk-date' && e.target.value) $('#rk-chart')?._put?.(offOf(e.target.value));
});
registerCommand({ id: 'risk', group: 'plan', icon: 'dice', label: () => T('How likely is it to finish on time?'), words: 'risk monte carlo simulation probability riesgo simulación probabilidad', run: () => openDialog('risk') });
registerOverviewCard({
  id: 'risk', order: 22, size: 'side', title: () => T('How likely is it to finish on time?'), when: () => ovLeaves().some(t => !t.done), render: () => {
    const e = riskNow(cardLater('risk')), more = l => `<button class="ov-more" data-act="risk">${l}</button>`;
    if (e.state === 'none') return `<p class="ov-say">${T('The durations in a plan are estimates. Choose how much yours usually vary and see how likely each date is.')}</p>${more(T('Calculate the probability'))}`;
    if (e.state === 'wait') return `<div class="rk-card">${waitHtml(T('Simulating the project…'))}</div>`;
    if (e.state === 'error') return `<p class="ov-say">${esc(tr(e.error))}</p>`;
    const r = e.data, g = riskGoal(r), p = chanceBy(r, g.day), bars = riskChart(r).bars, max = Math.max(...bars.map(b => b.n));
    return `<div class="rk-card"><p class="rk-big"><b>${pctSay(p)}</b> ${T('chance of finishing by {0}', esc(sayDate(g.day)))}</p>
      <div class="rk-mini" aria-hidden="true">${bars.map(b => `<i class="${b.a > g.day ? 'late' : ''}" style="height:${b.n ? Math.max(4, b.n / max * 100).toFixed(1) : 0}%"></i>`).join('')}</div>
      <p class="ov-say">${p >= .9 ? T('That is a date you can promise.') : T('For a 90% chance of making it, promise {0}.', sayDate(riskAt(r, 90)))}</p>${more(T('See which tasks have the most influence'))}</div>`;
  },
});

/* ---------- the estimate of one task ---------- */
const canEst = t => !t.summary && !t.sub && !t.done && !t.inactive && (t.edur > 0 || t.est);
registerInspector({ id: 'estimate', order: 25, label: () => T('Duration estimate'), when: canEst, closed: t => !t.est, render: t => {
  const r = D.risk?.range, L = [T('Optimistic'), T('Most likely'), T('Pessimistic')], v = t.est || (r ? [t.edur * r[0] / 100, t.edur, t.edur * r[1] / 100] : [null, null, null]);
  return `<div class="g3">${L.map((l, k) => `<label class="fl">${l}<input data-est="${k}" id="est-${k}" value="${t.est ? fmtDur(Math.round(t.est[k]), t.elapsed) : ''}" placeholder="${v[k] == null ? fmtDur(t.edur, t.elapsed) : fmtDur(Math.round(v[k]), t.elapsed)}" autocomplete="off"></label>`).join('')}</div>
    <div class="btnrow"><button class="btn sm" data-act="est:80-120" data-hint="${T('From 20% less to 20% more than planned')}">±20%</button><button class="btn sm" data-act="est:85-140" data-hint="${T('From 15% less to 40% more than planned')}">−15% +40%</button>${t.est ? `<button class="btn sm" data-act="est-clear">${T('Remove the estimate')}</button>` : ''}</div>
    <span class="hint">${t.est ? T('These are used to calculate the chance of finishing on time. The plan keeps using its duration, {0}.', fmtDur(t.edur, t.elapsed)) : r ? T('It uses the general estimate for now: from {0}% to {1}% of its duration.', r[0], r[1]) : T('Without an estimate, the simulation uses the duration in the plan.')} <button class="lnk" data-act="risk">${T('How likely is it to finish on time?')}</button></span>`;
} });
const setEst = (id, est, msg) => commit(m => { const t = m.tasks.find(t => t.id === id); t.est = est; }, msg);
registerAction('est', (el, arg) => { const t = task(primary), [a, b] = arg.split('-').map(Number); if (t) setEst(t.id, [t.edur * a / 100, t.edur, t.edur * b / 100].map(Math.round), T('Estimate saved')); });
registerAction('est-clear', () => setEst(primary, null, T('Estimate removed')));
document.addEventListener('change', e => {
  const k = e.target.dataset?.est; if (k === undefined) return; const t = task(inspTask), v = e.target.value.trim(); if (!t) return;
  if (!v) return t.est ? render() : undefined; // the Clear button removes it
  let m; try { const [n, el] = parseDurE(v); if (el !== !!t.elapsed && /[a-z]/i.test(v) && n) throw new Error(t.elapsed ? T('This task uses calendar time: write the duration like 3ed') : T('This task uses working time: write the duration like 3d')); m = el !== !!t.elapsed ? n / dmin() * 1440 : n; } catch (x) { toast(x.message, 1); e.target.value = t.est ? fmtDur(Math.round(t.est[k]), t.elapsed) : ''; return; }
  const r = D.risk?.range || [100, 100], est = t.est ? [...t.est] : [t.edur * r[0] / 100, t.edur, t.edur * r[1] / 100].map(Math.round); est[k] = m;
  // They have to go up: the one typed wins.
  if (k === '0') { est[1] = Math.max(est[1], m); est[2] = Math.max(est[2], est[1]); } else if (k === '1') { est[0] = Math.min(est[0], m); est[2] = Math.max(est[2], m); } else { est[1] = Math.min(est[1], m); est[0] = Math.min(est[0], est[1]); }
  setEst(t.id, est, T('Estimate saved'));
});

addStrings('es', {
  'less than 1%': 'menos del 1%', 'more than 99%': 'más del 99%', 'practically 100%': 'prácticamente 100%', 'plan': 'plan', 'deadline': 'fecha límite', 'How many simulations finish each day': 'Cuántas simulaciones terminan cada día', 'Chance of finishing by each date': 'Probabilidad de terminar en cada fecha', '{0} by {1}': '{0} a más tardar el {1}', 'chance of finishing by {0}': 'de probabilidad de terminar a más tardar el {0}', 'Finish that day': 'Terminan ese día', 'By that day': 'A más tardar ese día',
  'Reliable estimates: from −10% to +20%': 'Estimaciones confiables: de −10% a +20%', 'Typical estimates: from −15% to +40%': 'Estimaciones normales: de −15% a +40%', 'Very uncertain estimates: from −25% to double': 'Estimaciones muy inciertas: de −25% al doble', 'From {0}% to {1}% of their duration': 'Del {0}% al {1}% de su duración',
  'Each task has an optimistic, a most likely and a pessimistic duration. rplan simulates the project 2,000 times and calculates the chance of finishing by each date.': 'Cada tarea tiene una duración optimista, una probable y una pesimista. rplan simula el proyecto 2,000 veces y calcula la probabilidad de terminar en cada fecha.',
  'Tasks without an estimate of their own': 'Tareas sin estimación propia', 'Last exactly as planned': 'Duran exactamente lo planeado', 'Delays happen together': 'Los atrasos ocurren juntos', 'When one task is late, the others are likely to be late too': 'Cuando una tarea se atrasa, es probable que las demás también',
  'It uses the general estimate. Give it its own.': 'Usa la estimación general. Dale una estimación propia.', 'Its duration is very uncertain. Resolve the open questions early, or split the task.': 'Su duración es muy incierta. Resuelve pronto las dudas o divide la tarea.', 'It is in progress. Follow it closely.': 'Está en curso. Dale seguimiento cercano.', 'It has little slack. Start it earlier or assign more people.': 'Tiene poca holgura. Empiézala antes o asigna a más personas.',
  'There is a {0} chance of finishing by the deadline, {1}.': 'La probabilidad de terminar a tiempo para la fecha límite, {1}, es de {0}.', 'There is a {0} chance of finishing by the planned date, {1}.': 'La probabilidad de terminar en la fecha planeada, {1}, es de {0}.', 'It is almost certain to finish by {1}, {0}.': 'Es casi seguro terminar a más tardar en {0}, {1}.', 'It is very unlikely to finish by {1}, {0}.': 'Es muy poco probable terminar a más tardar en {0}, {1}.', 'the deadline': 'la fecha límite', 'the planned date': 'la fecha planeada', 'That is a date you can promise.': 'Es una fecha que puedes prometer.', 'For a 90% chance of making it, promise {0}.': 'Para tener un 90% de probabilidad de cumplir, promete el {0}.', 'Check another date': 'Consultar otra fecha', 'Date being checked': 'Fecha consultada',
  'Based on {0} simulations. Drag the line, or use the arrow keys, to check another date.': 'Con base en {0} simulaciones. Arrastra la línea, o usa las flechas, para consultar otra fecha.', 'Preliminary result with {0} simulations. Calculating the full result…': 'Resultado preliminar con {0} simulaciones. Calculando el resultado completo…', 'Tasks with the most influence': 'Tareas que más influyen', 'These can change the finish date the most. Take care of them first.': 'Son las que más pueden cambiar la fecha de fin. Cuídalas primero.', 'Determines the finish date in every simulation.': 'Determina la fecha de fin en todas las simulaciones.', 'Determines the finish date in {0} of the simulations.': 'Determina la fecha de fin en el {0} de las simulaciones.',
  'Deadlines': 'Fechas límite', 'Chance': 'Probabilidad', 'Likely cost': 'Costo probable', 'It will most likely cost between {0} and {1}. The plan says {2}, with a {3} chance that it is enough. For a 90% chance of staying within budget, set aside {1}.': 'Lo más probable es que cueste entre {0} y {1}. El plan indica {2}, con una probabilidad de {3} de que alcance. Para tener un 90% de probabilidad de no excederte, reserva {1}.', 'Probability': 'Probabilidad', 'Finishes by': 'Termina a más tardar', 'Costs up to': 'Cuesta hasta',
  'How likely is it to finish on time?': '¿Qué tan probable es terminar a tiempo?', 'Every task is done: there is nothing left to simulate.': 'Todas las tareas están terminadas: ya no hay nada que simular.', 'To start, choose how much your estimates usually vary. You can adjust each task later, in its details.': 'Para empezar, indica qué tanto suelen variar tus estimaciones. Después puedes ajustar cada tarea en sus detalles.', 'Simulating the project…': 'Simulando el proyecto…', 'How it is calculated': 'Cómo se calcula', 'It only considers how much durations can vary. It doesn\'t include tasks that are missing from the plan.': 'Solo considera cuánto pueden variar las duraciones. No incluye tareas que falten en el plan.', 'Estimates saved': 'Se guardaron las estimaciones',
  'The durations in a plan are estimates. Choose how much yours usually vary and see how likely each date is.': 'Las duraciones de un plan son estimaciones. Indica qué tanto suelen variar las tuyas y verás qué tan probable es cumplir cada fecha.', 'Calculate the probability': 'Calcular la probabilidad', 'See which tasks have the most influence': 'Ver qué tareas influyen más',
  'Duration estimate': 'Estimación de la duración', 'Optimistic': 'Optimista', 'Most likely': 'Más probable', 'Pessimistic': 'Pesimista', 'From 20% less to 20% more than planned': 'De 20% menos a 20% más de lo planeado', 'From 15% less to 40% more than planned': 'De 15% menos a 40% más de lo planeado', 'Remove the estimate': 'Quitar la estimación', 'These are used to calculate the chance of finishing on time. The plan keeps using its duration, {0}.': 'Se usan para calcular la probabilidad de terminar a tiempo. El plan sigue usando su duración, {0}.', 'It uses the general estimate for now: from {0}% to {1}% of its duration.': 'Por ahora usa la estimación general: del {0}% al {1}% de su duración.', 'Without an estimate, the simulation uses the duration in the plan.': 'Sin una estimación, la simulación usa la duración del plan.', 'Estimate saved': 'Estimación guardada', 'Estimate removed': 'Se quitó la estimación', 'This task uses calendar time: write the duration like 3ed': 'Esta tarea usa días naturales: escribe la duración como 3ed', 'This task uses working time: write the duration like 3d': 'Esta tarea usa días laborables: escribe la duración como 3d',
});
