"use strict";
/* rplan — what-if scenarios: a copy of the plan to try things in. While one is open every request goes to its file
   (planHeaders in core.js), so the plan itself can't change until the scenario is applied. Also: comparing any two
   versions of the plan. */

/* ---------- where we are ---------- */
const SC_KEY = 'rplan.scenario', scStacks = new Map(), scDeleted = [];
let scPath = null, scStart = null; // scStart: the scenario to go back to after a reload
const scTab = v => { try { if (v === undefined) return JSON.parse(sessionStorage.getItem(SC_KEY) || 'null'); v ? sessionStorage.setItem(SC_KEY, JSON.stringify(v)) : sessionStorage.removeItem(SC_KEY); } catch (e) {} return null; };
/** The plan on screen belongs to this scenario (null: it is the plan itself). Each one has its own undo. */
function scenarioIs(s) {
  if (scPath !== D.path) { scStacks.clear(); scPath = D.path; }
  else if (scenario?.name !== s?.name) { scStacks.set(scenario?.name || '', [undo, redo]); [undo, redo] = scStacks.get(s?.name || '') || [[], []]; retireUndo(); }
  scenario = s; scTab(s);
}
/** What can be undone in each one, to put it back after the tour. */
const undoOfAll = () => [...scStacks], undoOfAllIs = l => { scStacks.clear(); for (const [k, v] of l) scStacks.set(k, v); };
scStart = scTab(); if (scStart?.name) scenario = scStart;
// Another project is open now (a different window changed it): its scenarios are others.
registerDrawn(() => { const s = scStart; scStart = null; if (s?.name && s.path !== D.path) goScenario(null, true); document.title = HOST.title(); });

/** Opens a scenario, or the plan with null. What was changed is already saved where it belongs. */
function goScenario(name, quiet) {
  return enqueue(async () => {
    if (name == null && !scenario) return true;
    const was = scenario?.name, j = await api('GET', '/api/project', undefined, name == null ? ASK_PLAN : { 'X-Rplan-Scenario': encodeURIComponent(name) });
    if (!j.ok) { toast(tr(j.error), 1); return false; }
    litShown = null; highlightTasks(null); accept(j); render();
    if (!quiet) toast(name != null ? T('You are in the scenario “{0}”. What you change here doesn\'t affect the plan.', name) : T('You are back in the plan. The scenario “{0}” is still saved.', was));
    return true;
  });
}
/** The scenario on screen was deleted or renamed somewhere else. `text` is what this window has of it; `edited`: with a
    change that couldn't be saved. Several requests can find out at once, and that change is the one to keep. */
let scAsking = false, scNewest = null;
async function scenarioGone(text, edited) {
  if (edited || !scAsking) scNewest = text;
  if (scAsking || !scenario) return; scAsking = true;
  try {
    const { name, path } = scenario, plan = await api('GET', '/api/project', undefined, ASK_PLAN); if (!plan.ok) return;
    if (plan.path === path && scNewest && await ask({ title: T('The scenario “{0}” no longer exists', name), text: T('It was deleted or renamed in another window. You can save what you have here as a new scenario, or go back to the plan.'), ok: T('Save it'), cancel: T('Go to the plan') })) {
      const j = await api('POST', '/api/scenarios?name=' + encodeURIComponent(name), scNewest, ASK_PLAN);
      if (j.ok) { await load(); return; }
      toast(tr(j.error), 1);
    }
    accept(plan); render();
  } finally { scAsking = false; }
}

/* ---------- the strip ---------- */
const scDelta = c => {
  const d = Math.round(c.delta.finishDays * 10) / 10, m = c.delta.cost, o = c.b.over - c.a.over;
  return [d ? (d > 0 ? T('finishes {0} later', nDays(d)) : T('finishes {0} earlier', nDays(d))) : T('same finish date'), Math.abs(m) >= .5 ? signedMoney(m) : '', o > 0 ? plural(o, '1 more over-booked day', '{0} more over-booked days') : o < 0 ? plural(-o, '1 fewer over-booked day', '{0} fewer over-booked days') : ''].filter(Boolean).join(', ');
};
const scCompare = name => () => api('POST', '/api/compare?a=current&b=' + encodeURIComponent('scenario:' + name), '', ASK_PLAN);
const drawStrips = () => setHtml(stripBox, STRIPS.map(f => f()).join(''));
STRIPS.unshift(() => {
  if (!scenario) return '';
  const e = asked('strip', scCompare(scenario.name), once('strip', drawStrips), 200);
  const b = (act, l, cls = '') => `<button class="btn sm ${cls}" data-act="${act}">${l}</button>`;
  return `<div class="strip sc" role="region" aria-label="${T('Scenario')}">${ic('scenario')}<span class="t" aria-live="polite"><b>${isPhone() ? esc(scenario.name) : T('Scenario {0}', qn(scenario.name))}</b>${e.state === 'ok' ? ' · ' + esc(scDelta(e.data)) : ''}</span>
    ${isPhone() ? '' : b('sc-compare', T('Compare')) + b('sc-apply', T('Apply to the plan…'))}${b('sc-leave', T('Leave'), 'solid')}<button class="btn sm icon" id="sc-more" data-menu="scenario" aria-haspopup="menu" aria-label="${T('More options for this scenario')}" data-hint="${T('More options for this scenario')}">${ic('more')}</button></div>`;
});
registerMenu('scenario', () => [
  ...(isPhone() ? [['sc-compare', T('Compare with the plan'), '', '', { icon: 'columns' }], ['sc-apply', T('Apply to the plan…'), '', '', { icon: 'check' }], ['-']] : []),
  ['sc-rename', T('Rename…'), '', '', { icon: 'edit' }], ['sc-delete', T('Delete this scenario'), '', '', { icon: 'trash', danger: true }], ['-'], ['scenarios', T('All the scenarios…'), '', '', { icon: 'scenario' }],
]);
const scOf = el => el?.dataset.name ?? scenario?.name;
registerAction('sc-leave', () => goScenario(null));
registerAction('sc-open', el => { closeDialog(); goScenario(el.dataset.name); });
registerAction('sc-compare', el => openDialog('compare', { a: 'current', b: 'scenario:' + scOf(el) }));
registerAction('sc-apply', el => openDialog('compare', { a: 'current', b: 'scenario:' + scOf(el), apply: true }));

/* ---------- all of them ---------- */
let scList = null, scRen = null, scBusy = false;
const scLoad = async () => { const j = await api('GET', '/api/scenarios'); if (j.ok) scList = j; else toast(tr(j.error), 1); redrawDlg('scenarios')(); return scList; };
const scFree = base => { const has = new Set((scList?.scenarios || []).map(s => s.name.toLowerCase())); for (let n = 1; ; n++) { const x = `${base} ${n}`; if (!has.has(x.toLowerCase())) return x; } };
registerDialog('scenarios', {
  title: () => T('Scenarios'), width: 680, sub: () => T('A scenario is a copy of the plan for trying out changes. The plan doesn\'t change until you apply the scenario.'),
  open: arg => { scRen = typeof arg === 'string' ? arg : null; scList = null; scLoad(); }, mounted: d => { if (scRen == null && !isPhone()) $('#sc-name', d)?.focus(); },
  render: () => {
    if (!scList) return waitHtml(T('Calculating…'));
    const say = s => { const d = Math.round(s.finishDays * 10) / 10; return s.error ? T('It can\'t be read: {0}', tr(s.error)) : [T('Finishes {0}', sayDate(offOf(s.finishDate))), d ? (d > 0 ? T('{0} later', nDays(d)) : T('{0} earlier', nDays(d))) : T('same as the plan'), Math.abs(s.costDelta) >= .5 ? signedMoney(s.costDelta) : '', s.over ? plural(s.over, '1 over-booked day', '{0} over-booked days') : ''].filter(Boolean).join(' · '); };
    const rows = scList.scenarios.map(s => {
      const n = esc(s.name), here = scenario?.name === s.name;
      if (scRen === s.name) return `<div class="filerow ren"><input id="sc-ren" data-name="${n}" value="${n}" aria-label="${T('New name for “{0}”', n)}" maxlength="80" spellcheck="false" autofocus><button class="btn primary" data-act="sc-rename-ok">${T('Rename')}</button><button class="btn" data-act="sc-rename-no">${T('Cancel')}</button></div>`;
      return `<div class="scrow ${here ? 'cur' : ''}"><button class="fileit" data-act="${here ? 'dlg-close' : 'sc-open'}" data-name="${n}" ${s.error ? 'disabled' : ''}>${ic('scenario')}<span>${n}<small>${esc(here ? T('open now') + ' · ' + say(s) : say(s))}</small></span></button>
        ${s.error ? '' : `<button class="btn sm" data-act="sc-compare" data-name="${n}">${T('Compare')}</button>`}<button class="x" data-act="sc-rename" data-name="${n}" aria-label="${T('Rename “{0}”', n)}" data-hint="${T('Rename')}">${ic('edit')}</button><button class="x" data-act="sc-delete" data-name="${n}" aria-label="${T('Delete “{0}”', n)}" data-hint="${T('Delete')}">${ic('trash')}</button></div>`;
    }).join('');
    return `<label class="fl" for="sc-name">${scenario ? T('New scenario from “{0}”', esc(scenario.name)) : T('New scenario from the plan as it is now')}</label><div class="newrow"><input id="sc-name" maxlength="80" placeholder="${esc(T('For example: two crews'))}" spellcheck="false"><button class="btn primary" data-act="sc-create">${T('Create and open')}</button></div>
      ${rows ? `<h4>${T('Scenarios')}</h4><div class="files">${rows}</div>` : `<p class="mut">${T('There are no scenarios yet. Create one to see how the finish date and the cost change if, for example, you add a person.')}</p>`}
      ${scDeleted.filter(x => x.path === D.path).map(x => `<div class="scgone">${ic('trash')}<span>${T('Deleted: “{0}”', esc(x.name))}</span><button class="btn sm" data-act="sc-undelete" data-name="${esc(x.name)}">${T('Restore')}</button></div>`).join('')}`;
  },
  foot: () => `${scenario ? `<button class="btn" data-act="sc-leave-dlg">${T('Back to the plan')}</button>` : ''}<button class="btn" data-act="compare">${T('Compare versions…')}</button>`,
});
registerAction('scenarios', () => openDialog('scenarios'));
registerAction('sc-leave-dlg', () => { closeDialog(); goScenario(null); });
registerAction('sc-create', async () => {
  const name = $('#sc-name')?.value.trim() || scFree(T('Scenario')); if (scBusy) return; scBusy = true;
  try {
    await chain; // what was being saved belongs in the copy
    const had = new Set(scList.scenarios.map(s => s.name)), j = await api('POST', '/api/scenarios?name=' + encodeURIComponent(name), D.text, ASK_PLAN);
    if (!j.ok) { toast(tr(j.error), 1); $('#sc-name')?.focus(); return; }
    // The name can come back changed: it has to be a file name.
    const made = j.scenarios.find(s => !had.has(s.name))?.name ?? name; closeDialog(); await goScenario(made);
  } finally { scBusy = false; }
});
registerAction('sc-rename', el => { const n = scOf(el); if (dlgKind === 'scenarios') { scRen = n; renderDialog(); } else openDialog('scenarios', n); setTimeout(() => { $('#sc-ren')?.focus(); $('#sc-ren')?.select(); }, 60); });
registerAction('sc-rename-no', () => { scRen = null; renderDialog(); });
registerAction('sc-rename-ok', () => enqueue(async () => {
  const el = $('#sc-ren'), from = el?.dataset.name, to = el?.value.trim(); if (!to || to === from) { scRen = null; return renderDialog(); }
  const had = new Set(scList.scenarios.map(s => s.name)), j = await api('POST', `/api/scenarios/rename?name=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, undefined, ASK_PLAN);
  if (!j.ok) { toast(tr(j.error), 1); el.focus(); return; }
  const now = j.scenarios.find(s => !had.has(s.name))?.name ?? to; scRen = null; scList = j;
  if (scStacks.has(from)) { scStacks.set(now, scStacks.get(from)); scStacks.delete(from); }
  if (scenario?.name === from) { scenario = { ...scenario, name: now }; scTab(scenario); qaOf = null; render(); }
  renderDialog(); toast(T('Renamed to “{0}”', now));
}));
registerAction('sc-delete', async el => {
  const name = scOf(el); if (scenario?.name === name && !await goScenario(null, true)) return;
  await enqueue(async () => {
    const j = await api('POST', '/api/scenarios/delete?name=' + encodeURIComponent(name), undefined, ASK_PLAN); if (!j.ok) return toast(tr(j.error), 1);
    scList = j; scStacks.delete(name); scDeleted.unshift({ ...j.deleted, path: D.path }); redrawDlg('scenarios')();
    const t = toast(T('Deleted the scenario “{0}”', name), null, { undo: true }), b = $('.t-undo', t); b.classList.remove('t-undo'); b.dataset.act = 'sc-undelete'; b.dataset.name = j.deleted.name; delete b.dataset.keys;
  });
});
registerAction('sc-undelete', async el => {
  const k = scDeleted.findIndex(x => x.name === el.dataset.name && x.path === D.path), x = scDeleted[k]; el.closest('.toast')?.remove(); if (!x) return;
  const j = await api('POST', '/api/scenarios?name=' + encodeURIComponent(x.name), x.text, ASK_PLAN); if (!j.ok) return toast(tr(j.error), 1);
  scDeleted.splice(k, 1); scList = j; redrawDlg('scenarios')(); toast(T('Restored “{0}”', x.name));
});
document.addEventListener('keydown', e => {
  const ren = e.target.id === 'sc-ren'; if (!ren && e.target.id !== 'sc-name') return;
  if (e.key === 'Enter') { e.preventDefault(); act(ren ? 'sc-rename-ok' : 'sc-create'); } else if (e.key === 'Escape' && ren) { e.preventDefault(); e.stopPropagation(); act('sc-rename-no'); }
}, true);

/** The scenario becomes the plan. The plan it replaces goes to the history, and Undo brings it back. */
function applyScenario(name) {
  return enqueue(async () => {
    const plan = await api('GET', '/api/project', undefined, ASK_PLAN); if (!plan.ok) return toast(tr(plan.error), 1);
    const j = await api('POST', '/api/scenarios/apply?name=' + encodeURIComponent(name), undefined, { ...ASK_PLAN, 'X-Rplan-Rev': plan.rev });
    if (!j.ok) { if (!j.handled) toast(tr(j.error), 1); return false; }
    closeDialog(); accept(j); if (j.text !== plan.text) remember(plan.text); render(); saved();
    toast([T('Applied “{0}” to the plan.', name), T('The scenario is still saved, and the earlier plan is in the version history.')], null, { undo: j.text !== plan.text }); return true;
  });
}

/* ---------- comparing two versions ---------- */
let cv = null, cvList = null; // what is compared: { a, b, apply }, and what there is to choose from
const cvName = v => v === 'current' ? T('The plan') : v.startsWith('scenario:') ? v.slice(9) : v.startsWith('base:') ? (v === 'base:0' ? T('Baseline') : T('Baseline {0}', v.slice(5))) : v.startsWith('history:') ? (() => { const h = cvList?.history.find(h => 'history:' + h.n === v); return h ? new Date(h.ms).toLocaleString(LOC(), { dateStyle: 'medium', timeStyle: 'short' }) : T('An earlier version'); })() : v;
/** A plan as two columns of dates, to compare what the engine doesn't keep as a plan: baselines. */
async function cvPlan(v) {
  if (v.startsWith('base:')) {
    const j = await api('GET', '/api/project', undefined, ASK_PLAN); if (!j.ok) return j; const n = +v.slice(5);
    const tasks = j.tasks.filter(t => t.baselines.some(b => b.n === n)).map(t => { const b = t.baselines.find(b => b.n === n); return { id: t.id, name: t.name, summary: t.summary, es: b.s, ef: b.f, cost: b.cost, workT: b.work, crit: false }; }), leaves = tasks.filter(t => !t.summary);
    return { ok: true, start: j.start, tasks, finish: Math.max(0, ...leaves.map(t => t.ef)), cost: leaves.reduce((a, t) => a + t.cost, 0), work: leaves.reduce((a, t) => a + t.workT, 0) };
  }
  if (v === 'current') return api('GET', '/api/project', undefined, ASK_PLAN);
  if (v.startsWith('scenario:')) return api('GET', '/api/scenarios/open?name=' + encodeURIComponent(v.slice(9)));
  const h = await api('GET', '/api/history/diff?n=' + v.slice(8), undefined, ASK_PLAN); return h.ok ? api('POST', '/api/whatif', h.text, ASK_PLAN) : h;
}
async function cvAsk({ a, b }) {
  if (!a.startsWith('base:') && !b.startsWith('base:')) return api('POST', `/api/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`, '', ASK_PLAN);
  const [x, y] = [await cvPlan(a), await cvPlan(b)]; if (!x.ok) return x; if (!y.ok) return y;
  const sh = Math.round((ymd(y.start) - ymd(x.start)) / 6e4), t0 = ymd(x.start), iso = m => new Date(t0 + dayBefore(m) * 864e5).toISOString().slice(0, 10), off = Math.round((t0 - START) / 864e5);
  const days = (m, n) => { const p = dayBefore(m) + off, q = dayBefore(n) + off; return p <= q ? workDays(p + 1, q) : -workDays(q + 1, p); }, old = new Map(x.tasks.map(t => [t.id, t])), out = [], at = [old, new Map(y.tasks.map(t => [t.id, t]))];
  for (const id of new Set([...at[1].keys(), ...at[0].keys()])) {
    const p = at[0].get(id), q = at[1].get(id), s = [p?.es ?? null, q ? q.es + sh : null], f = [p?.ef ?? null, q ? q.ef + sh : null];
    if (p && q && s[0] === s[1] && f[0] === f[1]) continue;
    out.push({ id, name: (q || p).name, summary: (q || p).summary, change: !p ? 'added' : !q ? 'removed' : 'changed', edited: false, start: s, finish: f, startDays: p && q ? days(s[0], s[1]) : null, finishDays: p && q ? days(f[0], f[1]) : null, crit: [p?.crit, q?.crit] });
  }
  const side = (p, d) => ({ finish: p.finish + d, finishDate: iso(p.finish + d), cost: p.cost, work: p.work, over: 0, overWho: [], late: [], conflicts: [], tasks: p.tasks.length }), A = side(x, 0), B = side(y, sh), n = k => out.filter(t => t.change === k && !t.summary).length;
  return { ok: true, a: A, b: B, delta: { finish: B.finish - A.finish, finishDays: days(A.finish, B.finish), cost: B.cost - A.cost, work: B.work - A.work }, added: n('added'), removed: n('removed'), moved: n('changed'), edited: 0, settings: false, tasks: out };
}
const cvNow = () => cv.a === cv.b ? null : asked(`cmp:${cv.a}|${cv.b}`, () => cvAsk({ ...cv }), redrawDlg('compare'));
registerDialog('compare', {
  width: 760, title: () => cv?.apply ? T('Apply “{0}” to the plan', esc(cv.b.slice(9))) : T('Compare two versions'),
  sub: () => cv?.apply ? T('These are the changes. The earlier plan stays in the version history.') : '',
  open: async arg => {
    cv = { a: 'current', b: null, ...arg }; cvList = null; cmpAll = false;
    const [s, h, p] = await Promise.all([api('GET', '/api/scenarios'), api('GET', '/api/history', undefined, ASK_PLAN), scenario ? api('GET', '/api/project', undefined, ASK_PLAN) : D]);
    cvList = { scenarios: (s.scenarios || []).filter(x => !x.error).map(x => x.name), history: (h.entries || []).slice(-40).reverse(), bases: [...new Set((p.tasks || []).flatMap(t => t.baselines.map(b => b.n)))].sort((a, b) => a - b) };
    if (cv.b == null) { const first = scenario ? 'scenario:' + scenario.name : cvList.scenarios.length ? 'scenario:' + cvList.scenarios[0] : null; if (first) cv.b = first; else { cv.b = 'current'; cv.a = cvList.bases.length ? 'base:' + cvList.bases[0] : cvList.history.length ? 'history:' + cvList.history[0].n : 'current'; } }
    redrawDlg('compare')();
  },
  render: () => {
    if (!cvList) return waitHtml(T('Calculating…'));
    const none = !cvList.scenarios.length && !cvList.history.length && !cvList.bases.length;
    if (none) return `<div class="empty">${ic('columns')}<p>${T('There is only one version so far. Create a scenario or save a baseline to be able to compare.')}</p></div>`;
    const o = (v, l, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l ?? cvName(v))}</option>`, grp = (l, x) => x ? `<optgroup label="${esc(l)}">${x}</optgroup>` : '';
    const pick = (k, l) => `<label class="fl">${l}<select id="cv-${k}" data-cv="${k}">${o('current', null, cv[k])}${grp(T('Scenarios'), cvList.scenarios.map(n => o('scenario:' + n, null, cv[k])).join(''))}${grp(T('Baselines'), cvList.bases.map(n => o('base:' + n, null, cv[k])).join(''))}${grp(T('Version history'), cvList.history.map(h => o('history:' + h.n, `${cvName('history:' + h.n)}${h.note ? ' · ' + tr(h.note) : ''}`, cv[k])).join(''))}</select></label>`;
    const e = cvNow();
    return `${cv.apply ? '' : `<div class="g2 cv-pick">${pick('a', T('Compare this version'))}${pick('b', T('with this one'))}</div>`}<div class="fx-out" aria-live="polite">${!e ? `<p class="mut">${T('Choose two different versions.')}</p>` : e.state === 'wait' ? waitHtml(T('Calculating…')) : e.state === 'error' ? `<p>${esc(tr(e.error))}</p>` : cmpView(e.data, [cvName(cv.a), cvName(cv.b)])}</div>`;
  },
  foot: () => {
    const e = cvList && cvNow(), sc = cv?.b?.startsWith('scenario:') && cv.a === 'current';
    return `<button class="btn" data-act="dlg-close">${cv?.apply ? T('Cancel') : T('Close')}</button>${sc ? `<button class="btn primary" id="cv-apply" data-act="cv-apply" ${e?.state === 'ok' ? '' : 'disabled'}>${T('Apply to the plan')}</button>` : ''}`;
  },
});
document.addEventListener('change', e => { const k = e.target.dataset?.cv; if (!k || !cv) return; cv[k] = e.target.value; cmpAll = false; renderDialog(); });
registerAction('cv-apply', () => applyScenario(cv.b.slice(9)));
registerAction('compare', () => openDialog('compare', {}));

registerCommand({ id: 'scenarios', group: 'plan', icon: 'scenario', label: () => T('Scenarios…'), words: 'what if try copy escenario probar', run: () => act('scenarios') });
registerCommand({ id: 'compare', group: 'plan', icon: 'columns', label: () => T('Compare versions…'), words: 'diff baseline history scenario', run: () => act('compare') });
registerCommand({ id: 'sc-leave', group: 'plan', icon: 'scenario', label: () => T('Leave the scenario'), when: () => !!scenario, run: () => goScenario(null) });
registerCommand({ id: 'sc-apply', group: 'plan', icon: 'check', label: () => T('Apply the scenario to the plan…'), when: () => !!scenario, run: () => act('sc-apply') });
registerMenu('project', () => [['scenarios', T('Scenarios…'), '', '', { icon: 'scenario' }], ['compare', T('Compare versions…'), '', '', { icon: 'columns' }]]);

addStrings('es', {
  'You are in the scenario “{0}”. What you change here doesn\'t affect the plan.': 'Estás en el escenario “{0}”. Lo que cambies aquí no afecta el plan.', 'You are back in the plan. The scenario “{0}” is still saved.': 'Regresaste al plan. El escenario “{0}” sigue guardado.',
  'The scenario “{0}” no longer exists': 'El escenario “{0}” ya no existe', 'It was deleted or renamed in another window. You can save what you have here as a new scenario, or go back to the plan.': 'Se eliminó o cambió de nombre en otra ventana. Puedes guardar lo que tienes aquí como un escenario nuevo o regresar al plan.', 'Save it': 'Guardarlo', 'Go to the plan': 'Ir al plan',
  'finishes {0} later': 'termina {0} después', 'finishes {0} earlier': 'termina {0} antes', 'same finish date': 'misma fecha de fin', '1 more over-booked day': '1 día más con sobrecarga', '{0} more over-booked days': '{0} días más con sobrecarga', '1 fewer over-booked day': '1 día menos con sobrecarga', '{0} fewer over-booked days': '{0} días menos con sobrecarga',
  'Scenario': 'Escenario', 'Scenario {0}': 'Escenario {0}', 'Scenarios': 'Escenarios', 'Compare': 'Comparar', 'Apply to the plan…': 'Aplicar al plan…', 'Apply to the plan': 'Aplicar al plan', 'Leave': 'Salir', 'More options for this scenario': 'Más opciones de este escenario', 'Compare with the plan': 'Comparar con el plan', 'Rename…': 'Cambiar nombre…', 'Delete this scenario': 'Eliminar este escenario', 'All the scenarios…': 'Todos los escenarios…',
  'Scenarios': 'Escenarios', 'Scenarios…': 'Escenarios…', 'A scenario is a copy of the plan for trying out changes. The plan doesn\'t change until you apply the scenario.': 'Un escenario es una copia del plan para probar cambios. El plan no cambia hasta que apliques el escenario.', 'It can\'t be read: {0}': 'No se puede leer: {0}', 'same as the plan': 'igual que el plan', '1 over-booked day': '1 día con sobrecarga', '{0} over-booked days': '{0} días con sobrecarga', 'open now': 'abierto ahora',
  'New scenario from “{0}”': 'Nuevo escenario a partir de “{0}”', 'New scenario from the plan as it is now': 'Nuevo escenario a partir del plan actual', 'For example: two crews': 'Por ejemplo: dos cuadrillas', 'Create and open': 'Crear y abrir', 'There are no scenarios yet. Create one to see how the finish date and the cost change if, for example, you add a person.': 'Todavía no hay escenarios. Crea uno para ver cómo cambian la fecha de fin y el costo si, por ejemplo, agregas a una persona.',
  'Deleted: “{0}”': 'Eliminado: “{0}”', 'Restore': 'Recuperar', 'Back to the plan': 'Regresar al plan', 'Compare versions…': 'Comparar versiones…', 'Renamed to “{0}”': 'Se cambió el nombre a “{0}”', 'Deleted the scenario “{0}”': 'Se eliminó el escenario “{0}”', 'Restored “{0}”': 'Se recuperó “{0}”', 'Rename “{0}”': 'Cambiar el nombre de “{0}”', 'Delete “{0}”': 'Eliminar “{0}”', 'Rename': 'Cambiar nombre',
  'Applied “{0}” to the plan.': 'Se aplicó “{0}” al plan.', 'The scenario is still saved, and the earlier plan is in the version history.': 'El escenario sigue guardado y el plan anterior está en el historial de versiones.',
  'The plan': 'El plan', 'Baseline {0}': 'Línea base {0}', 'Baselines': 'Líneas base', 'An earlier version': 'Una versión anterior', 'Version history': 'Historial de versiones', 'Apply “{0}” to the plan': 'Aplicar “{0}” al plan', 'Compare two versions': 'Comparar dos versiones', 'These are the changes. The earlier plan stays in the version history.': 'Estos son los cambios. El plan anterior queda en el historial de versiones.', 'There is only one version so far. Create a scenario or save a baseline to be able to compare.': 'Por ahora solo hay una versión. Crea un escenario o guarda una línea base para poder comparar.', 'Compare this version': 'Comparar esta versión', 'with this one': 'con esta otra', 'Choose two different versions.': 'Elige dos versiones distintas.', 'Leave the scenario': 'Salir del escenario', 'Apply the scenario to the plan…': 'Aplicar el escenario al plan…',
});
ES_SERVER.push(
  [/^there's no scenario called “(.*)”$/, 'no hay ningún escenario llamado “$1”'], [/^there's already a scenario called “(.*)”$/, 'ya hay un escenario llamado “$1”'], [/^give the scenario a name$/, 'ponle un nombre al escenario'],
  [/^Applied the scenario “(.*)”$/, 'Se aplicó el escenario “$1”'], [/^there's no task (\d+)$/, 'no hay ninguna tarea $1'],
);
