"use strict";
/* rplan — the shell around the views: header, toolbar, facts, menus, dialogs, messages, theme and app zoom. */

/* ---------- size ----------
   App zoom changes how much fits without changing the window (the browser's own numbers don't count it), so the
   layout follows the page width (vw) and not media queries: :root[data-size] is phone (< 700), tablet (< 1100) or desktop. */
const pageSize = (own, win) => { const r = document.documentElement, z = +r.style.zoom || 1; return z === 1 ? r[own] : window[win] / z; };
const vw = () => pageSize('clientWidth', 'innerWidth'), vh = () => pageSize('clientHeight', 'innerHeight');
const isPhone = () => vw() < 700;
function applySize() { document.documentElement.dataset.size = isPhone() ? 'phone' : vw() < 1100 ? 'tablet' : 'desktop'; }

// Writes HTML only when it changed: keeps focus, saves layout work.
function setHtml(el, html) { if (el._html === html) return false; el.innerHTML = html; el._html = html; return true; }

/* ---------- keys, as people read them ---------- */
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');
const KEY_NAMES = () => ({
  Ctrl: IS_MAC ? '⌘' : 'Ctrl', Alt: IS_MAC ? '⌥' : 'Alt', Shift: IS_MAC ? '⇧' : T('Shift'), Delete: T('Del'), Escape: 'Esc', Space: T('Space'),
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', '-': '−',
});
const keyList = keys => !keys ? [] : Array.isArray(keys) ? keys : [keys];
const splitKeys = k => k.endsWith('++') ? [...k.slice(0, -2).split('+'), '+'] : k === '+' ? ['+'] : k.split('+');
/** 'Ctrl+K' → 'Ctrl K', in the person's language and platform. */
const keyLabel = keys => { const k = keyList(keys)[0], names = KEY_NAMES(); return k ? k.split(' ').map(c => splitKeys(c).map(p => names[p] || p).join(' ')).join(', ') : ''; };
const kbd = keys => { const k = keyList(keys)[0], names = KEY_NAMES(); return k ? k.split(' ').map(c => splitKeys(c).map(p => `<kbd>${esc(names[p] || p)}</kbd>`).join('')).join(`<i>${T('then')}</i>`) : ''; };

/* ---------- toolbar pieces (for a view's toolbar()) ----------
   Things that don't fit move into the toolbar's More menu, highest `p` first. */
function tbBtn({ act, menu, icon, label, text, keys, on, disabled, primary, p = 5, data = {}, hint }) {
  const what = menu ? `data-menu="${esc(menu)}" aria-haspopup="menu"` : `data-act="${esc(act)}"${on === undefined ? '' : ` aria-pressed="${!!on}"`}`;
  return `<button class="btn tb ${primary ? 'primary' : ''} ${on ? 'on' : ''} ${text ? '' : 'icon'}" ${what} data-p="${p}" data-icon="${icon || ''}" aria-label="${esc(label)}" data-hint="${esc(hint || label)}"${keys ? ` data-keys="${esc(keyLabel(keys))}"` : ''}${Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')}${disabled ? ' disabled' : ''}>${icon ? ic(icon) : ''}${text ? `<span class="lbl">${esc(text)}</span>` : ''}${menu && text ? ic('chev-down', 'caret') : ''}</button>`;
}
const tbSep = () => '<span class="sep"></span>';
const tbGrow = () => '<span class="grow"></span>';
/** One of several: tbSeg('scale', [['30', 'D', 'Days'], …], current, 'Time scale'). Buttons carry data-act and data-v. */
const tbSeg = (act, opts, cur, label, p = 5) => `<div class="seg" role="group" aria-label="${esc(label)}" data-p="${p}">${opts.map(([v, text, long]) => `<button data-act="${act}" data-v="${esc(v)}" class="${v === cur ? 'on' : ''}" aria-pressed="${v === cur}"${long ? ` aria-label="${esc(long)}" data-hint="${esc(long)}"` : ''}>${esc(text)}</button>`).join('')}</div>`;
const tbUndo = (p = 2) => tbBtn({ act: 'undo', icon: 'undo', label: T('Undo'), keys: 'Ctrl+Z', disabled: !undo.length, p }) + tbBtn({ act: 'redo', icon: 'redo', label: T('Redo'), keys: 'Ctrl+Y', disabled: !redo.length, p });

/* Keeps a row of buttons on one line. First the texts go (class "tight"), then whole buttons, highest
   data-p first and from the right. Returns the elements that were left out. */
function fitRow(row, more, always = false) {
  const items = [...row.children].filter(c => c !== more && !c.classList.contains('grow'));
  row.classList.remove('tight'); items.forEach(c => c.classList.remove('gone')); more.hidden = !always;
  const cs = getComputedStyle(row), gap = parseFloat(cs.columnGap) || 0, grow = row.querySelector(':scope > .grow') ? gap : 0, room = row.clientWidth - grow - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const width = () => items.map(c => Math.ceil(c.getBoundingClientRect().width / Z()) + (c.classList.contains('sep') ? 8 : 0));
  const total = (w, out, m) => items.reduce((a, c, k) => out.has(k) ? a : a + w[k] + gap, m);
  let w = width(), m = always ? more.offsetWidth : -gap;
  const none = new Set();
  if (total(w, none, m) <= room) return [];
  if (row.querySelector('.lbl')) { row.classList.add('tight'); w = width(); if (total(w, none, m) <= room) return []; }
  more.hidden = false; m = more.offsetWidth;
  const out = new Set(), order = items.map((c, k) => k).filter(k => !items[k].classList.contains('sep') && +items[k].dataset.p !== 0).sort((a, b) => +items[b].dataset.p - +items[a].dataset.p || b - a);
  for (const k of order) { if (total(w, out, m) <= room) break; out.add(k); }
  out.forEach(k => items[k].classList.add('gone'));
  // What is measured has the last word: letters are wider on some systems.
  for (const k of order) { if (row.scrollWidth <= row.clientWidth) break; if (!out.has(k)) { out.add(k); items[k].classList.add('gone'); } }
  const gone = [...out].sort((a, b) => a - b).map(k => items[k]);
  // No separators at the ends or next to each other.
  let last = null, seen = false;
  for (const c of items) {
    if (c.classList.contains('gone')) continue;
    if (c.classList.contains('sep')) { if (!seen) c.classList.add('gone'); else last = c; seen = false; } else { seen = true; last = null; }
  }
  last?.classList.add('gone');
  return gone;
}

/* ---------- header ---------- */
let hiddenViews = [], hiddenTools = [], fitted = '';
function renderShell(def) {
  applySize();
  const phone = isPhone(), views = viewList(), iss = issues(), bad = iss.filter(i => i.sev >= 2).length, watch = iss.filter(i => i.sev >= 1).length;
  setHtml($('#home'), `${ic('home')}<span class="lbl">${T('Home')}</span>`); $('#home').hidden = !!window.RPLAN_WEB?.preview;
  $('#home').setAttribute('aria-label', T('Home')); $('#home').dataset.hint = T('Home: your projects and templates'); $('#home').dataset.keys = keyLabel('G H');
  setHtml($('#project'), `<b>${esc(D.name)}</b>${ic('chev-down', 'caret')}`);
  $('#project').setAttribute('aria-label', T('Project: {0}', D.name));
  $('#tabs').setAttribute('aria-label', T('Views')); $('#vbar').setAttribute('aria-label', T('Views'));
  const tab = v => `<button data-act="view:${esc(v.id)}" data-v="${esc(v.id)}" class="${def.id === v.id ? 'on' : ''}" ${def.id === v.id ? 'aria-current="page"' : ''} data-p="${def.id === v.id ? 0 : 5}"${v.keys ? ` data-hint="${esc(v.label())}" data-keys="${esc(keyLabel(v.keys))}"` : ''}>${ic(v.icon)}<span>${esc(v.label())}</span></button>`;
  const shownInTabs = v => v.group !== 'more' || v.id === def.id;
  const moreBtn = on => `<button class="more ${on ? 'on' : ''}" data-menu="views" aria-haspopup="menu" aria-label="${T('More views')}">${phone ? ic('more') : ''}<span>${T('More')}</span>${phone ? '' : ic('chev-down', 'caret')}</button>`;
  const key = `${vw()}|${LANG}|${D.name}|${uiZ}`, resized = key !== fitted; fitted = key;
  if (phone) {
    // Four views and the rest: always the same places, the current one swaps in if it's among the rest.
    const main = views.filter(v => v.group !== 'more'), first = views.length <= 5 ? views : main.slice(0, 4);
    hiddenViews = views.filter(v => !first.includes(v));
    setHtml($('#tabs'), '');
    setHtml($('#vbar'), first.map(tab).join('') + (hiddenViews.length ? moreBtn(hiddenViews.includes(def)) : ''));
  } else if (setHtml($('#tabs'), views.filter(shownInTabs).map(tab).join('') + moreBtn(false)) | resized) {
    const gone = fitRow($('#tabs'), $('#tabs .more'), views.some(v => !shownInTabs(v)));
    hiddenViews = views.filter(v => !shownInTabs(v) || gone.some(g => g.dataset.v === v.id));
  }
  setHtml($('#find'), `${ic('search')}<span class="lbl">${T('Search tasks or run a command')}</span><span class="keys">${kbd('Ctrl+K')}</span>`);
  $('#find').setAttribute('aria-label', T('Search tasks or run a command'));
  const probs = iss.length ? plural(iss.length, '1 problem', '{0} problems') : T('No problems found');
  setHtml($('#tools'), `<button class="btn tb probs ${bad ? 'bad' : watch ? 'watch' : ''} ${iss.length ? '' : 'icon'}" data-menu="issues" aria-haspopup="dialog" aria-label="${esc(probs)}" data-hint="${esc(probs)}">${ic(iss.length ? 'warning' : 'check')}${iss.length ? `<span class="n">${iss.length}</span>` : ''}</button>
    <button class="btn share" data-act="share" aria-haspopup="dialog" aria-label="${T('Share')}">${ic('share')}<span class="lbl">${T('Share')}</span></button>
    <button class="btn tb icon" id="more" data-menu="more" aria-haspopup="menu" aria-label="${T('Settings and help')}" data-hint="${T('Settings and help')}">${ic('settings')}</button>`);
  const bar = $('#toolbar'), more = REG.menus.has(def.id + '-more');
  bar.setAttribute('aria-label', T('{0} tools', def.label()));
  if (setHtml(bar, (def.toolbar ? def.toolbar() : tbUndo()) + `<button class="btn tb icon tb-more" data-menu="tools" aria-haspopup="menu" aria-label="${T('More tools')}" data-hint="${T('More tools')}">${ic('more')}</button>`) | resized) hiddenTools = fitRow(bar, bar.lastElementChild, more);
  renderFacts();
  setHtml($('#fpath'), practice ? '' : `${ic('report')}<span>${esc((D.path || '').split(/[\\/]/).pop())}</span>`); $('#fpath').dataset.hint = practice ? '' : D.path;
  setHtml($('#saved'), practice ? `${ic('hand')}${T('Sample project of the tour: nothing is saved')}` : HOST.saved());
  const z = $('.zoomctl'); z.dataset.hint = T('App zoom'); z.dataset.keys = `${keyLabel('Ctrl++')} / ${keyLabel('Ctrl+-')} / ${keyLabel('Ctrl+0')}`;
  $('[data-act="uiz-out"]').setAttribute('aria-label', T('Make the app smaller')); $('[data-act="uiz-in"]').setAttribute('aria-label', T('Make the app larger')); $('#uiz').setAttribute('aria-label', T('App zoom'));
  refreshMenu();
}

/* ---------- facts ---------- */
const finishDay = () => Math.floor((D.finish - 1) / 1440);
// The task that decides the finish: the last one to end (critical ones first).
const lastTask = () => D.tasks.filter(t => !t.summary && !t.inactive).reduce((b, t) => !b || t.ef > b.ef || (t.ef === b.ef && t.crit && !b.crit) ? t : b, null);
// Working days the finish moved from the saved baseline (+ later), or null without one.
function baselineSlip() {
  let bf = null;
  for (const t of D.tasks) for (const b of t.baselines) if (b.n === 0) bf = Math.max(bf ?? b.f, b.f);
  if (bf == null) return null;
  const a = Math.floor((bf - 1) / 1440), b = finishDay();
  return { days: a <= b ? workDays(a + 1, b) : -workDays(b + 1, a), day: a };
}
function renderFacts() {
  const leaves = D.tasks.filter(t => !t.summary && !t.inactive), now = nowRel();
  const fact = ({ act, v, r, html, cls = '', icon, hint, id }) => `<button class="fact ${cls}" data-act="${act}"${v ? ` data-v="${v}"` : ''}${r ? ` data-r="${r}"` : ''}${id ? ` data-fact="${id}"` : ''}${hint ? ` data-hint="${esc(hint)}"` : ''}>${icon ? ic(icon) : ''}<span>${html}</span></button>`;
  if (!D.tasks.length) { setHtml($('#kpis'), `<span class="fact">${T('No tasks yet.')}</span>`); return; }
  const out = [], last = lastTask(), slip = baselineSlip(), late = D.tasks.filter(t => t.late && !t.inactive), dated = D.tasks.filter(t => t.deadline != null && !t.inactive);
  out.push(fact({ act: 'finish', id: 'finish', cls: 'lead', html: T('Finishes {0}', `<b>${esc(niceY(finishDay()))}</b>`), hint: last ? T('“{0}” (#{1}) is the last task to finish. Click to see it.', last.name, last.id) : '' }));
  if (slip) out.push(fact({ act: 'tracking-on', id: 'baseline', cls: slip.days > 0 ? 'bad' : 'good', icon: slip.days > 0 ? 'warning' : 'check', html: slip.days > 0 ? plural(slip.days, '1 day after the baseline', '{0} days after the baseline') : slip.days < 0 ? plural(-slip.days, '1 day before the baseline', '{0} days before the baseline') : T('on the baseline date'), hint: T('The baseline finishes {0}. Click to compare each task with it.', niceY(slip.day)) }));
  if (late.length) out.push(fact({ act: 'filter-to', v: 'late', id: 'late', cls: 'bad', icon: slip?.days > 0 ? '' : 'warning', html: plural(late.length, '1 past deadline', '{0} past deadline'), hint: late.slice(0, 4).map(t => `${t.name}: ${when(t.ef, true)} › ${nice(t.deadline)}`).join('\n') }));
  else if (!slip && dated.length) out.push(fact({ act: 'columns-deadline', id: 'late', cls: 'good', icon: 'check', html: plural(dated.length, 'meets its deadline', 'meets its {0} deadlines'), hint: dated.slice(0, 4).map(t => `${t.name}: ${when(t.ef, true)} › ${nice(t.deadline)}`).join('\n') }));
  out.push(fact({ act: 'fit', id: 'span', html: T(D.span === dmin() ? '1 working day' : '{0} working days', FMT.num.format(Math.round(D.span / dmin() * 10) / 10)), hint: `${niceY(0)} › ${niceY(finishDay())}` }));
  const done = leaves.filter(t => t.done).length;
  out.push(fact({ act: 'filter-to', v: 'inprogress', id: 'progress', html: T('{0}% done', (+D.progress).toFixed(0)), hint: T('{0} of {1} tasks finished. Click to see the ones in progress.', done, leaves.length) }));
  if (D.cost) out.push(fact({ act: 'report', r: 'cash', id: 'cost', html: esc(money(D.cost)), hint: T('{0} of work in {1}. Click for the cash flow.', fmtHours(D.work), plural(leaves.length, '1 task', '{0} tasks')) }));
  const crit = leaves.filter(t => t.crit).length;
  if (crit) out.push(fact({ act: 'filter-to', v: 'critical', id: 'critical', cls: 'crit', html: plural(crit, '1 critical', '{0} critical'), hint: T('Critical tasks have no slack: if one is late, the project is late.') }));
  const over = D.loads.filter(l => l.over > 0);
  if (over.length) out.push(fact({ act: 'go-people', id: 'over', cls: 'bad', icon: 'people', html: over.length === 1 ? T('{0} over-booked', esc(over[0].name)) : T('{0} people over-booked', over.length), hint: over.slice(0, 5).map(l => `${l.name}: ${plural(l.over, '1 day', '{0} days')}`).join('\n') }));
  const behind = leaves.filter(t => behindOf(t, now)).length;
  if (behind) out.push(fact({ act: 'filter-to', v: 'behind', id: 'behind', cls: 'watch', icon: 'behind', html: plural(behind, '1 behind schedule', '{0} behind schedule'), hint: T('They have less progress than they should according to their dates.') }));
  if (D.status != null && D.ev.bac > 0) {
    const spi = D.ev.pv > 0 ? D.ev.ev / D.ev.pv : null, cpi = D.ev.ac > 0 ? D.ev.ev / D.ev.ac : null, cls = x => x == null ? '' : x >= 0.98 ? 'good' : x >= 0.9 ? 'watch' : 'bad';
    if (spi != null) out.push(fact({ act: 'report', r: 'ev', id: 'spi', cls: cls(spi), html: `SPI ${spi.toFixed(2)}`, hint: T('Schedule performance index: earned ÷ planned value') }));
    if (cpi != null) out.push(fact({ act: 'report', r: 'ev', id: 'cpi', cls: cls(cpi), html: `CPI ${cpi.toFixed(2)}`, hint: T('Cost performance index: earned value ÷ actual cost') }));
  }
  setHtml($('#kpis'), out.join(''));
}

/* ---------- menus ---------- */
const tick = (cur, v) => cur === v ? 'on' : '';
const STYLES = [
  ['modern', () => T('Modern'), () => T('default')], ['corporate', () => T('Corporate'), () => T('navy, flat')], ['classic', () => T('Classic'), () => T('like MS Project')],
  ['executive', () => T('Executive'), () => T('graphite, minimal')], ['mono', () => T('Black & white'), () => T('for printing')],
];
registerMenu('more', () => [
  ['seg', T('Theme'), [['theme:system', T('System'), themePref() === 'system'], ['theme:light', T('Light'), themePref() === 'light'], ['theme:dark', T('Dark'), themePref() === 'dark']]],
  ['seg', T('Language'), [['lang:en', 'English', LANG === 'en'], ['lang:es', 'Español', LANG === 'es']]],
  ['seg', T('App zoom'), [['uiz-out', '−', false, T('Make the app smaller')], ['uiz:1', Math.round(uiZ * 100) + '%', false, T('Back to 100%')], ['uiz-in', '+', false, T('Make the app larger')]]],
  ['-'], ['h', T('Chart style')], ...STYLES.map(([v, l, d]) => [`style:${v}`, l(), d(), tick(store('style') || 'modern', v), { stay: true }]),
  ['-'], ['help', T('Keyboard shortcuts'), keyLabel('?'), '', { icon: 'keyboard' }], ['about', T('About rplan'), '', '', { icon: 'info' }],
]);
registerMenu('uizoom', () => [['h', T('App zoom')], ...UI_ZOOMS.map(z => [`uiz:${z}`, Math.round(z * 100) + '%', z === 1 ? keyLabel('Ctrl+0') : '', Math.abs(uiZ - z) < 0.001 ? 'on' : ''])]);
registerMenu('views', () => hiddenViews.map(v => [`view:${v.id}`, v.label(), keyLabel(v.keys), tick(viewDef().id, v.id), { icon: v.icon }]));
registerMenu('level', () => [
  ['level', T('Level resources…'), T('with a preview'), '', { icon: 'level' }], ['unlevel', T('Clear leveling'), '', '', { icon: 'close', disabled: !D.tasks.some(t => t.delay > 0) }],
  ['-'], ['go-people', T('Show workloads'), '', '', { icon: 'people' }],
]);
registerMenu('baseline', () => [...Array(11).keys()].flatMap(n => {
  const has = D.tasks.some(t => t.baselines.some(b => b.n === n));
  if (n > 3 && !has) return [];
  return [[`baseline:${n}`, n ? T('Save baseline {0}', n) : T('Save baseline'), has ? T('saved') : '', '', { icon: 'baseline' }], ...(has ? [[`baseline-clear:${n}`, n ? T('Clear baseline {0}', n) : T('Clear baseline'), '', '', { icon: 'close' }]] : [])];
}).concat([['-'], ['h', T('Tracking')], ['update-progress', T('Update progress to the status date'), D.status != null ? nice(D.status) : T('set a status date first')]]));
/* The project popover: its settings on top, then what can be done with the file. */
registerMenu('project', () => `<div class="popform">
  <label class="fl">${T('Project name')}<input id="pname" value="${esc(D.name)}" spellcheck="false"></label>
  <div class="g2"><label class="fl">${T('Start date')}<input type="date" id="pstart" value="${D.start}"></label>
  <label class="fl">${T('Currency')}<input id="pcur" data-cal="cur" value="${esc(D.currency)}"></label></div>
  <div class="fl"><label for="pstatus">${T('Status date')}</label><div class="inrow"><input type="date" id="pstatus" value="${D.status != null ? dateStr(D.status) : ''}"><button class="btn" data-act="status-today" data-stay="1">${T('Today')}</button></div><span class="hint">${T('Progress is measured as of this day.')}</span></div></div>`);
registerMenu('project', () => [
  ['open', T('Open or create a project…'), keyLabel('Ctrl+O'), '', { icon: 'open' }], ['import', T('Import a plan…'), T('from other programs'), '', { icon: 'import' }], ['history', T('Version history…'), '', '', { icon: 'history' }],
  ['calendar', T('Working calendar and settings…'), '', '', { icon: 'calendar' }], ['-'],
  ['sample', T('Load the sample project'), '', '', { icon: 'gantt' }], ['new-project', T('Clear this project'), T('keeps your calendar'), '', { icon: 'trash', danger: true }],
]);
registerMenu('gantt-more', () => [
  ['calendar', T('Working calendar and settings…'), '', '', { icon: 'calendar' }], ['recurring', T('Add a recurring task…'), '', '', { icon: 'repeat' }],
  ['tracking', T('Tracking Gantt (plan vs baseline)'), '', store('tracking') === '1' ? 'on' : ''], ['find', T('Find in the list'), keyLabel('Ctrl+F'), '', { icon: 'search' }],
]);
registerMenu('filter', () => {
  const people = D.resources.filter(r => r.kind === 'work').map(r => r.name);
  return [['h', T('Show')], ...[['all', T('All tasks')], ['critical', T('Critical')], ['late', T('Past deadline')], ['behind', T('Behind schedule')], ['notstarted', T('Not started')], ['inprogress', T('In progress')], ['done', T('Completed')], ['milestones', T('Milestones')], ['summaries', T('Summary tasks')], ['unassigned', T('Unassigned')], ['inactive', T('Inactive')]].map(([v, l]) => [`filter:${v}`, l, '', tick(filter, v)]),
    ...(people.length ? [['h', T('Assigned to')], ...people.map(p => [`filter:person:${p}`, p, '', tick(filter, 'person:' + p)])] : [])];
});
const SORTS = () => [['file', T('Outline order')], ['start', T('Start date')], ['finish', T('Finish date')], ['dur', T('Duration')], ['slack', T('Slack (least first)')], ['name', T('Name')], ['cost', T('Cost (highest first)')], ['priority', T('Priority (highest first)')]];
const GROUPS = () => [['none', T('No grouping')], ['person', T('Person')], ['phase', T('Phase (top summary)')], ['status', T('Status')], ['critical', T('Critical / not critical')], ...(D?.fields || []).map(f => ['x:' + f.name, f.name])];
registerMenu('sort', () => SORTS().map(([v, l]) => [`sort:${v}`, l, '', tick(sortBy, v)]));
registerMenu('group', () => GROUPS().map(([v, l]) => [`group:${v}`, l, '', tick(groupBy, v)]));
registerMenu('columns', () => {
  const vis = visibleCols(), box = (k, l) => `<label class="mi"><input type="checkbox" data-c="${esc(k)}" ${vis.includes(k) ? 'checked' : ''}><span>${esc(l)}</span></label>`;
  return `<div class="mh">${T('Columns')}</div><div class="mcols">${Object.entries(COLUMNS).filter(([k]) => k !== 'name').map(([k, c]) => box(k, c.long ? c.long() : c.label())).join('')}</div>`
    + (D.fields.length ? `<div class="mh">${T('Custom fields')}</div><div class="mcols">${D.fields.map(f => box('x:' + f.name, f.name)).join('')}</div>` : '') + `<hr><button class="mi" data-act="cols-reset">${T('Reset to default')}</button>`;
});
registerMenu('issues', () => {
  const iss = issues(); askFixes();
  if (!iss.length) return `<div class="empty">${ic('check')}<p>${T('No problems found')}</p></div>`;
  return `<div class="mh">${plural(iss.length, '1 problem', '{0} problems')}</div>` + iss.map((x, k) => `<div class="issue s${x.sev || 0}"><button class="go" data-act="issue" data-k="${k}">${ic(x.icon)}<span>${esc(x.text)}<small>${esc(x.sub || '')}</small></span></button>${bestHtml(x)}${x.fixes?.length ? `<div class="fixes">${x.fixes.map(([a, l]) => `<button class="btn sm" data-act="${esc(a)}"${x.task != null ? ` data-task="${x.task}"` : ''}>${esc(l)}</button>`).join('')}</div>` : ''}</div>`).join('');
});
/* The toolbar's More: what didn't fit, then the view's own extras. */
registerMenu('tools', () => {
  const items = [], label = el => el.getAttribute('aria-label') || el.textContent.trim(), pick = el => { const { act, menu, p, icon, hint, keys, ...data } = el.dataset; return data; };
  for (const el of hiddenTools) {
    if (el.classList.contains('seg')) items.push(['h', label(el)], ...[...el.children].map(b => [b.dataset.act, label(b), '', b.classList.contains('on') ? 'on' : '', { data: pick(b) }]));
    else if (el.dataset.menu) items.push([`menu:${el.dataset.menu}`, label(el) + '…', '', '', { icon: el.dataset.icon }]);
    else if (el.dataset.act) items.push([el.dataset.act, label(el), el.dataset.keys || '', el.classList.contains('on') ? 'on' : '', { icon: el.dataset.icon, disabled: el.disabled, data: pick(el) }]);
  }
  const extra = (REG.menus.get(viewDef().id + '-more') || []).flatMap((fn, k) => { const r = fn(); return Array.isArray(r) ? [...(k ? [['-']] : []), ...r] : []; });
  return items.length && extra.length ? [...items, ['-'], ...extra] : items.concat(extra);
});

function itemHtml([a, l, hint, on, o = {}]) {
  if (a === '-') return '<hr>';
  if (a === 'h') return `<div class="mh">${esc(l)}</div>`;
  if (a === 'seg') return `<div class="mseg"><span>${esc(l)}</span><div class="seg" role="group" aria-label="${esc(l)}">${hint.map(([act, text, cur, long]) => `<button role="menuitemradio" aria-checked="${!!cur}" class="${cur ? 'on' : ''}" data-act="${esc(act)}" data-stay="1"${long ? ` aria-label="${esc(long)}"` : ''}>${esc(text)}</button>`).join('')}</div></div>`;
  const role = on === undefined || (on === '' && o.icon) ? 'menuitem' : 'menuitemcheckbox';
  return `<button class="mi ${on || ''} ${o.danger ? 'danger' : ''}" role="${role}"${role === 'menuitem' ? '' : ` aria-checked="${!!on}"`} data-act="${esc(a)}"${o.stay ? ' data-stay="1"' : ''}${Object.entries(o.data || {}).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')}${o.disabled ? ' disabled' : ''}>${on ? ic('check') : o.icon ? ic(o.icon) : '<span class="i"></span>'}<span>${esc(l)}</span>${hint ? `<small>${esc(hint)}</small>` : ''}</button>`;
}
function menuHtml(name) {
  return (REG.menus.get(name) || []).map(fn => { const r = fn(); return Array.isArray(r) ? r.map(itemHtml).join('') : String(r || ''); }).filter(Boolean).join('<hr>');
}
const MENU_ITEMS = '#menu button:not(:disabled),#menu input:not(:disabled)';
let menuFrom = null; // how to find the button again that opened the menu
function openMenu(name, btn, byKey) {
  closeMenu();
  const html = menuHtml(name); if (!html) return;
  const el = document.createElement('div'), plain = !/<(input|p|div class="(issue|empty))\b/.test(html);
  el.className = 'menu m-' + name; el.id = 'menu'; el.dataset.for = name;
  el.setAttribute('role', plain ? 'menu' : 'dialog'); el.setAttribute('aria-label', btn.getAttribute('aria-label') || btn.textContent.trim()); el.tabIndex = -1;
  el.innerHTML = html;
  (btn.closest('dialog') || document.body).appendChild(el);
  menuFrom = focusSel(btn); btn.setAttribute('aria-expanded', 'true');
  placeMenu(el, btn.getBoundingClientRect());
  (byKey ? $(MENU_ITEMS) : el)?.focus({ preventScroll: true });
}
function placeMenu(el, r) {
  if (isPhone()) return; // a sheet at the bottom, see shell.css
  const z = Z();
  el.style.top = r.bottom / z + 4 + 'px';
  el.style.left = Math.max(8, Math.min(r.left / z, vw() - el.offsetWidth - 8)) + 'px';
  // Open upwards when there's no room below (e.g. the zoom menu in the status bar).
  if (r.bottom / z + 4 + el.offsetHeight > vh()) el.style.top = Math.max(8, r.top / z - el.offsetHeight - 4) + 'px';
}
function closeMenu(back) {
  const m = $('#menu'); if (!m) return;
  const had = m.contains(document.activeElement);
  m.remove();
  $$('[aria-expanded="true"][data-menu]').forEach(b => b.setAttribute('aria-expanded', 'false'));
  if (back && had && menuFrom) document.querySelector(menuFrom)?.focus();
}
// Menus that stay open (settings, columns, the project) show the new state.
function refreshMenu() {
  const m = $('#menu'); if (!m) return;
  const items = $$(MENU_ITEMS), k = items.indexOf(document.activeElement), top = m.scrollTop, name = m.dataset.for;
  keepFocus(() => { m.innerHTML = menuHtml(name); m.scrollTop = top; });
  if (k >= 0 && !m.contains(document.activeElement)) $$(MENU_ITEMS)[k]?.focus();
}
/** Keyboard inside an open menu. Returns true when the key was used. */
function menuKey(e) {
  const m = $('#menu'); if (!m) return false;
  if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); return true; }
  const items = $$(MENU_ITEMS), k = items.indexOf(document.activeElement), field = k >= 0 && items[k].matches('input:not([type=checkbox])');
  if (e.key === 'Tab') { if (m.getAttribute('role') === 'menu' || k < 0 && !m.contains(document.activeElement)) { e.preventDefault(); closeMenu(true); return true; } if (e.shiftKey ? k === 0 : k === items.length - 1) { e.preventDefault(); items[e.shiftKey ? items.length - 1 : 0].focus(); } return true; }
  if (field) return !(e.ctrlKey || e.metaKey) && e.key !== 'Enter';
  const seg = document.activeElement?.closest?.('#menu .seg');
  const to = { ArrowDown: k + 1, ArrowUp: k < 0 ? items.length - 1 : k - 1, Home: 0, End: items.length - 1, ...(seg ? { ArrowRight: k + 1, ArrowLeft: k - 1 } : {}) }[e.key];
  if (to !== undefined) { e.preventDefault(); items[(to + items.length) % items.length]?.focus(); return true; }
  if (e.key === 'Enter' || e.key === ' ') { if (k < 0) e.preventDefault(); return true; }
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const hit = [...items.slice(k + 1), ...items.slice(0, k + 1)].find(b => norm(b.textContent).trim().startsWith(norm(e.key)));
    hit?.focus(); return true;
  }
  return false;
}

/* ---------- dialogs ---------- */
let dlgArg = null, dlgBack = null;
/** Opens a registered dialog. `open(arg)` of the definition runs first (to load what it needs). */
function openDialog(kind, arg) {
  const d = $('#dlg'), def = REG.dialogs.get(kind); if (!def) return;
  closeMenu();
  if (!d.open) dlgBack = focusSel(document.activeElement);
  dlgKind = kind; dlgArg = arg;
  def.open?.(arg);
  d._html = null; renderDialog();
  if (!d.open) d.showModal();
  hostToasts();
  if (!d.contains(document.activeElement) || document.activeElement.matches('.x')) (d.querySelector('[autofocus]') || d.querySelector('.dlg-body')).focus();
  def.mounted?.(d);
}
function closeDialog() { if ($('#dlg').open) $('#dlg').close(); dlgKind = null; }
function renderDialog() {
  const d = $('#dlg'), def = REG.dialogs.get(dlgKind); if (!def) return;
  const body = def.render(dlgArg);
  if (body == null) return closeDialog();
  const top = d.querySelector('.dlg-body')?.scrollTop || 0, sub = def.sub?.(dlgArg), foot = def.foot?.(dlgArg);
  d.style.setProperty('--dw', (def.width || 720) + 'px'); d.dataset.kind = dlgKind;
  keepFocus(() => {
    $('.dlg', d).innerHTML = `<div class="dh"><div><h3 id="dlg-title">${def.title(dlgArg)}</h3>${sub ? `<p>${sub}</p>` : ''}</div><button class="x" data-act="dlg-close" aria-label="${T('Close')}">${ic('close')}</button></div>
      <div class="dlg-body db" tabindex="-1">${body}</div>${foot ? `<div class="dlg-foot">${foot}</div>` : ''}`;
    d.querySelector('.dlg-body').scrollTop = top;
  });
}
// Tab stays inside the topmost dialog.
function trapTab(e) {
  if (e.key !== 'Tab') return;
  const d = [...$$('dialog[open]')].pop(); if (!d) return;
  const f = $$('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]', d).filter(x => x.offsetParent !== null);
  if (!f.length) return;
  const at = document.activeElement, first = f[0], last = f[f.length - 1];
  if (e.shiftKey ? at === first || !f.includes(at) : at === last) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
}
/** Asks before something that can hurt: if (!await ask({ title, text, ok, danger })) return; Name the consequence. */
let askDone = null;
function ask({ title, text = '', ok = T('Continue'), cancel = T('Cancel'), danger = false }) {
  askDone?.(false);
  const d = $('#ask'), back = focusSel(document.activeElement);
  closeMenu();
  d.innerHTML = `<div class="dlg"><div class="ask"><h3 id="ask-title">${esc(title)}</h3>${text ? `<p id="ask-text">${esc(text)}</p>` : ''}</div><div class="dlg-foot"><button class="btn" data-ask="0">${esc(cancel)}</button><button class="btn ${danger ? 'danger solid' : 'primary'}" data-ask="1">${esc(ok)}</button></div></div>`;
  return new Promise(res => {
    askDone = v => { askDone = null; if (d.open) d.close(); if (back) document.querySelector(back)?.focus(); hostToasts(); res(v); };
    if (!d.open) d.showModal();
    d.querySelector(danger ? '[data-ask="0"]' : '[data-ask="1"]').focus();
  });
}

/* ---------- messages ---------- */
// Inside a dialog the rest of the page is inert: messages have to live in it to be read and clicked.
function hostToasts() { const host = [...$$('dialog[open]')].pop() || document.body, box = $('#toasts'); if (box.parentElement !== host) host.appendChild(box); }
/** toast('Moved “A”', null, { undo: true }). kind: 1 = error (stays until dismissed), 'warn', or nothing.
    msg can be a list: what happened, then its consequences. */
function toast(msg, kind, o = {}) {
  const box = $('#toasts'), lines = [].concat(msg).filter(Boolean); if (!lines.length) return;
  hostToasts();
  const text = lines.join('\n'), err = kind === 1;
  [...box.children].filter(t => t._text === text).forEach(t => t.remove());
  // Three at most; errors are the last to go.
  while (box.children.length >= 3) ([...box.children].find(t => !t.classList.contains('err')) || box.firstChild).remove();
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : kind === 'warn' ? ' warn' : ''); t._text = text; t.setAttribute('role', err ? 'alert' : 'status');
  t.innerHTML = `${err ? ic('error') : kind === 'warn' ? ic('warning') : ''}<div>${lines.map((l, k) => `<div class="${k ? 'more' : ''}">${esc(l)}</div>`).join('')}</div>${o.undo ? `<button class="btn sm t-undo" data-act="toast-undo" data-hint="${T('Undo')}" data-keys="${keyLabel('Ctrl+Z')}">${T('Undo')}</button>` : ''}<button class="x" data-act="toast-close" aria-label="${T('Dismiss')}">${ic('close')}</button>`;
  box.appendChild(t);
  if (!err) { const gone = () => t.matches(':hover,:focus-within') ? setTimeout(gone, 1500) : t.remove(); setTimeout(gone, kind ? 8000 : o.undo ? 5000 : 3000); }
  return t;
}
// "Undo" on a message means that change: once there's a newer one, the button goes.
function retireUndo() { $$('#toasts .t-undo').forEach(b => b.remove()); }
let savedT; function saved() { const s = $('#saved'); s.classList.add('on'); clearTimeout(savedT); savedT = setTimeout(() => s.classList.remove('on'), 1600); }

/* ---------- tooltips ---------- */
const tip = () => $('#tip');
function showTip(e, html) { const t = tip(), z = Z(); t.innerHTML = html; t.style.display = 'block'; t.style.left = Math.max(8, Math.min(e.clientX / z + 16, vw() - t.offsetWidth - 10)) + 'px'; t.style.top = Math.max(8, Math.min(e.clientY / z + 16, vh() - t.offsetHeight - 10)) + 'px'; }
function hideTip() { tip().style.display = 'none'; }
/* Controls explain themselves with data-hint (and data-keys): after a short rest with the mouse, at once with the keyboard. */
let hintFor = null, hintT;
function showHint(el) {
  const h = $('#hint'), r = el.getBoundingClientRect(), z = Z();
  if (!el.isConnected || !el.dataset.hint || $('#menu')) return;
  h.innerHTML = `<span>${esc(el.dataset.hint)}</span>${el.dataset.keys ? `<kbd>${esc(el.dataset.keys)}</kbd>` : ''}`; h.hidden = false;
  h.style.left = Math.max(6, Math.min((r.left + r.width / 2) / z - h.offsetWidth / 2, vw() - h.offsetWidth - 6)) + 'px';
  const y = r.bottom / z + 6; h.style.top = (y + h.offsetHeight > vh() - 4 ? r.top / z - h.offsetHeight - 6 : y) + 'px';
}
function hideHint() { clearTimeout(hintT); hintFor = null; $('#hint').hidden = true; }
document.addEventListener('mouseover', e => {
  const el = e.target.closest?.('[data-hint]'); if (el === hintFor) return;
  const quick = !$('#hint').hidden; hideHint();
  if (el && !drag) { hintFor = el; hintT = setTimeout(() => showHint(el), quick ? 60 : 450); }
});
let byKeys = false; // the page moves the focus itself too, and then nobody asked for an explanation
document.addEventListener('focusin', e => { const el = e.target.closest?.('[data-hint]'); hideHint(); if (byKeys && el?.matches(':focus-visible')) showHint(el); });
document.addEventListener('mousedown', () => { byKeys = false; hideHint(); }, true);
document.addEventListener('keydown', () => { byKeys = true; hideHint(); }, true);

/* The web view has a menu of its own (Back, Reload, Save as…). In rplan's own window it only comes up where it is
   of use: over text one is writing, or that is selected. In a browser's tab it is the browser's, and it stays. */
const ownWindow = () => !!window.ipc || matchMedia('(display-mode: standalone)').matches;
const TEXT_FIELD = 'textarea,[contenteditable],input:not([type]),input:is([type=text],[type=search],[type=number],[type=email],[type=url])';
const onSelection = (x, y) => { const s = getSelection(); return s.rangeCount > 0 && !!s.toString().trim() && [...s.getRangeAt(0).getClientRects()].some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom); };
window.addEventListener('contextmenu', e => { if (ownWindow() && !e.target.closest?.(TEXT_FIELD) && !onSelection(e.clientX, e.clientY)) e.preventDefault(); });

/* ---------- theme, style, app zoom ---------- */
const sysDark = matchMedia('(prefers-color-scheme: dark)');
const themePref = () => { const t = store('theme'); return t === 'light' || t === 'dark' ? t : 'system'; };
/** 'light', 'dark' or 'system' (follow the computer). */
function applyTheme(t) {
  document.documentElement.dataset.theme = t === 'light' || t === 'dark' ? t : sysDark.matches ? 'dark' : 'light';
  $('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
}
sysDark.addEventListener('change', () => { if (themePref() === 'system' && !printOpen()) { applyTheme('system'); render(); } });
function applyStyle(s) { if (s && s !== 'modern') document.documentElement.dataset.style = s; else delete document.documentElement.dataset.style; }
/* App zoom: scales the whole interface (the time scale has its own zoom).
   Mouse positions and getBoundingClientRect() are in screen pixels, layout values in
   page pixels: divide by Z() to go from one to the other. */
const UI_ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5];
let uiZ = Math.max(0.5, Math.min(2.5, +store('uiz') || 1));
const Z = () => uiZ;
function applyUiZoom() {
  const r = document.documentElement;
  r.style.zoom = uiZ === 1 ? '' : uiZ; r.style.setProperty('--zf', uiZ);
  $('#uiz').textContent = Math.round(uiZ * 100) + '%';
  applySize();
}
function setUiZoom(z) {
  uiZ = Math.round(Math.max(0.5, Math.min(2.5, z)) * 100) / 100; store('uiz', uiZ);
  applyUiZoom(); hideTip(); hideHint(); render();
}
function uiZoomStep(dir) {
  const next = dir > 0 ? UI_ZOOMS.find(z => z > uiZ + 0.001) : [...UI_ZOOMS].reverse().find(z => z < uiZ - 0.001);
  setUiZoom(dir === 0 ? 1 : next ?? uiZ);
}
