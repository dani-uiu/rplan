"use strict";
/* rplan — details panel and dialogs (calendar & project settings, projects, history, recurring tasks, personal hours). */

const dtLocal = m => m == null ? '' : dtStr(m);
const fromLocal = v => { const [d, t = '00:00'] = v.split('T'); const [h, mi] = t.split(':').map(Number); return offOf(d) * 1440 + h * 60 + (mi || 0); };

/* ---------- details panel ----------
   Each section is registered (registerInspector), so features can add their own in between. */
const inspClosed = () => { try { return JSON.parse(store('inspClosed') || '{}'); } catch (e) { return {}; } };
const secClosed = (s, t = task(inspTask)) => inspClosed()[s.id] ?? !!(typeof s.closed === 'function' ? s.closed(t) : s.closed);
function toggleSec(id) {
  const s = REG.inspector.get(id), on = !secClosed(s), el = $(`#insp [data-section="${id}"]`);
  store('inspClosed', JSON.stringify({ ...inspClosed(), [id]: on }));
  el.classList.toggle('closed', on); el.querySelector('.sech').setAttribute('aria-expanded', !on);
}
function inspector() {
  const el = $('#insp'); el.hidden = !inspShown(); inspTask = null; if (el.hidden) return;
  el.setAttribute('aria-label', T('Details'));
  const head = title => `<div class="ih">${title}<button class="x" data-act="details" aria-label="${T('Close')}">${ic('close')}</button></div>`;
  if (sel.size > 1) {
    el.innerHTML = head(`<b>${T('{0} tasks selected', sel.size)}</b>`) + `
      <div class="isec"><div class="btnrow"><button class="btn sm" data-act="outdent">${ic('outdent')}${T('Outdent')}</button><button class="btn sm" data-act="indent">${ic('indent')}${T('Indent')}</button><button class="btn sm" data-act="link-chain">${ic('link')}${T('Link in order')}</button><button class="btn sm danger" data-act="del-sel">${ic('trash')}${T('Delete')}</button></div></div>
      <div class="isec"><label class="fl">${T('Assign to all selected')}<input data-insp="bulk-who" list="dl-people" placeholder="${T('e.g. Ana, Bo[50%], then Enter')}"></label></div>
      <div class="isec g2"><label class="fl">${T('Set % done for all')}<input data-insp="bulk-pct" placeholder="0–100"></label><label class="fl">${T('Priority for all')}<input data-insp="bulk-priority" placeholder="0–1000"></label></div>
      <div class="isec"><span class="hint">${T('Ctrl+C copies the selected rows, to paste in a spreadsheet or back here. Shift+click selects a range.')}</span></div>`;
    return;
  }
  const t = primary != null ? task(primary) : null;
  if (!t) { el.hidden = true; return; }
  inspTask = t.id;
  const chip = (cls, text, icon) => `<span class="chip ${cls}">${icon ? ic(icon) : ''}${text}</span>`;
  const chips = [
    chip('n', t.summary ? T('Summary') : t.edur === 0 ? T('Milestone') : typeLabel(t)),
    t.done ? chip('g', T('Completed'), 'check') : t.crit ? chip('c', T('Critical'), 'critical') : chip('n', T('{0} slack', fmtDays(t.slack))),
    t.late ? chip('r', T('Past deadline'), 'warning') : '', t.conflict ? chip('r', T('Constraint conflict'), 'warning') : '',
    t.delay ? chip('n', `${T('Leveled')} +${fmtDur(t.delay)}`, 'level') : '', behindOf(t, nowRel()) ? chip('y', T('Behind'), 'behind') : '',
    t.inactive ? chip('n', T('Inactive')) : '',
  ].join('');
  const sections = [...REG.inspector.values()].sort(byOrder).map(s => {
    if (s.when && !s.when(t)) return '';
    let body; try { body = s.render(t); } catch (e) { rethrow(e); return ''; }
    if (!body) return '';
    const label = s.label?.(t), closed = label && secClosed(s, t);
    return `<section class="isec ${closed ? 'closed' : ''}" data-section="${s.id}">${label ? `<div class="sect"><h5><button class="sech" data-act="sec:${s.id}" aria-expanded="${!closed}">${ic('chev-down')}${esc(label)}</button></h5>${s.tools?.(t) || ''}</div>` : ''}<div class="secb">${body}</div></section>`;
  }).join('');
  el.innerHTML = head(`<small>#${t.id} · ${T('WBS')} ${t.wbs}</small>`) + `
    <input class="iname" data-insp="name" value="${esc(t.name)}" aria-label="${T('Task name')}">
    <div class="chips">${chips}</div>${sections}`;
  if (!files) api('GET', '/api/files').then(j => { if (j.ok) { files = j; if (inspShown() && !document.activeElement?.closest('#insp')) inspector(); } });
}
const isLeaf = t => !t.summary, isOwn = t => !t.summary && !t.sub;
const addBtn = (act, label) => `<button class="btn sm" data-act="${act}">${ic('plus')}${label}</button>`;

registerInspector({ id: 'basics', order: 10, render: t => {
  const leaf = !t.summary;
  return `<div class="g2">
      <label class="fl">${T('Duration')}<input data-insp="dur" value="${t.summary ? fmtDays(t.span) : fmtDur(t.edur, t.elapsed)}" ${t.summary || t.sub || (t.work != null && !t.fixedUnits) ? 'disabled' : ''} title="3d, 4h, 30m, 2w, 3ed. 0 = ${T('milestone')}"></label>
      <label class="fl">${T('Work (effort)')}<input data-insp="work" value="${t.work != null ? fmtHours(t.work) : ''}" placeholder="${t.workT ? fmtHours(t.workT) : T('fixed duration')}" ${leaf && !t.sub ? '' : 'disabled'} title="${esc(T('Set total effort (e.g. 40h) to make the task effort-driven: more people → shorter. Empty = fixed duration.'))}"></label>
      <label class="fl">${T('% done')}<input data-insp="pct" value="${Math.round(t.summary ? t.pctR : t.pct)}%" ${t.summary || t.sub ? 'disabled' : ''}></label>
      ${leaf && !t.sub ? `<label class="fl">${T('Task type')}<select data-insp="ttype" title="${esc(T('What stays fixed when you change the duration, the work or the people'))}">${[['duration', T('Fixed duration')], ['units', T('Fixed units')], ['work', T('Fixed work (effort-driven)')]].map(([v, l]) => `<option value="${v}" ${(t.work == null ? 'duration' : t.fixedUnits ? 'units' : 'work') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : '<div></div>'}
      <label class="fl chk"><input type="checkbox" data-insp="elapsed" ${t.elapsed ? 'checked' : ''} ${leaf ? '' : 'disabled'}> ${T('Calendar time (nights & weekends count)')}</label>
      <div class="ro2"><span>${T('Start')}</span><b>${esc(when(t.es))}</b></div><div class="ro2"><span>${T('Finish')}</span><b class="${t.late ? 'r' : ''}">${esc(t.ef > t.es ? when(t.ef, true) : when(t.es))}</b></div>
      <div class="ro2"><span>${T('Latest start')}</span><b>${esc(when(t.ls))}</b></div><div class="ro2"><span>${T('Slack / free slack')}</span><b class="${t.slack <= 0 && !t.done ? 'r' : ''}">${t.done ? '—' : fmtDays(t.slack) + ' / ' + fmtDays(t.free)}</b></div>
    </div>`;
} });
registerInspector({ id: 'progress', order: 20, label: () => T('Actual progress'), when: isOwn, render: t => `<div class="g2">
      <label class="fl">${T('Actual start')}<input type="datetime-local" data-insp="as" value="${dtLocal(t.as)}"></label>
      <label class="fl">${T('Actual finish')}<input type="datetime-local" data-insp="af" value="${dtLocal(t.af)}"></label>
      <label class="fl">${T('Actual cost')} (${esc(D.currency)})<input data-insp="ac" value="${t.ac ?? ''}" placeholder="${t.started ? money(t.cost * t.pct / 100) : '—'}"></label>
      <div class="ro2"><span>${T('Remaining')}</span><b>${t.done ? '0' : fmtDur(Math.round(t.edur * (100 - t.pct) / 100), t.elapsed)}</b></div></div>
      <div class="btnrow"><button class="btn sm" data-act="act-start">${T('Started today')}</button><button class="btn sm" data-act="act-done">${ic('check')}${T('Mark complete')}</button>${t.as != null || t.af != null || t.ac != null ? `<button class="btn sm" data-act="act-clear">${T('Clear actuals')}</button>` : ''}</div>
      ${D.status == null ? `<span class="hint">${T('Set a status date (click the project name) to measure progress and earned value as of that day.')}</span>` : ''}` });
registerInspector({ id: 'links', order: 30, label: () => T('Predecessors'), tools: () => addBtn('dep-add', T('Add')), render: t => {
  const i = tIdx(t.id), rel = relatives(i), others = D.tasks.filter(x => !rel.has(x.id)), K = KIND();
  const deps = t.deps.map((d, k) => `<div class="deprow">
      <select data-insp="dep-id" data-k="${k}">${(others.some(o => o.id === d.id) ? others : [task(d.id) || { id: d.id, name: '?' }, ...others]).map(o => `<option value="${o.id}" ${o.id === d.id ? 'selected' : ''}>#${o.id} ${esc(o.name)}</option>`).join('')}</select>
      <select data-insp="dep-kind" data-k="${k}" title="${esc(K[d.kind])}">${Object.keys(K).map(kd => `<option value="${kd}" ${kd === d.kind ? 'selected' : ''} title="${esc(K[kd])}">${kd}</option>`).join('')}</select>
      <input data-insp="dep-lag" data-k="${k}" value="${lagStr(d)}" placeholder="${T('lag')}" title="${esc(T('Lag (+2d), lead (-4h), calendar time (+12eh) or a share of the predecessor (+50%)'))}">
      <button class="rm" data-act="dep-rm" data-k="${k}" aria-label="${T('Remove link')}" title="${T('Remove link')}">${ic('close')}</button></div>`).join('');
  const xdeps = t.xdeps.map((x, k) => `<div class="deprow two"><span class="mut" title="${esc(t.ext[k]?.label || '')}">${ic('link')} ${esc(x.file)} #${x.id}${x.kind !== 'FS' ? ' ' + x.kind : ''}${x.lag ? ' ' + (x.lag > 0 ? '+' : '-') + fmtDur(Math.abs(x.lag)) : ''}${t.ext[k] ? ' · ' + esc(when(t.ext[k].ef, true)) : ' · ' + T('not found')}</span><button class="rm" data-act="xdep-rm" data-k="${k}" aria-label="${T('Remove link')}">${ic('close')}</button></div>`).join('');
  return `${deps || `<span class="hint">${T('None. This task can start right away.')}</span>`}
      <span class="hint">${T('FS: start after it finishes · SS: start together · FF: finish together · SF: finish once it starts. Lag delays, lead (−) overlaps.')}</span>
      ${xdeps}<div class="deprow one"><input data-insp="xdep-add" aria-label="${T('Link to another project')}" placeholder="${esc(T('Link to another project: Other.plan#5FS+1d'))}"></div>`;
} });
registerInspector({ id: 'scheduling', order: 50, label: () => T('Scheduling'), render: t => {
  const leaf = !t.summary;
  const ctype = t.constraint ? t.constraint.type : 'asap';
  const cons = [['asap', T('As soon as possible')], ['alap', T('As late as possible')], ['snet', T('Start no earlier than')], ['snlt', T('Start no later than')], ['fnet', T('Finish no earlier than')], ['fnlt', T('Finish no later than')], ['mso', T('Must start on')], ['mfo', T('Must finish on')]];
  return `<div class="g2">
      <label class="fl">${T('Constraint')}<select data-insp="c-type">${cons.map(([v, l]) => `<option value="${v}" ${ctype === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="fl">${T('Date')}<input type="date" data-insp="c-date" value="${t.constraint && t.constraint.at != null ? dateStr(Math.floor(t.constraint.at / 1440)) : ''}" ${t.constraint && t.constraint.type !== 'alap' ? '' : 'disabled'}></label>
      <label class="fl">${T('Deadline')}<input type="date" data-insp="deadline" value="${t.deadline != null ? dateStr(t.deadline) : ''}"></label>
      <label class="fl">${T('Priority')}<input data-insp="priority" value="${t.priority}" title="${esc(T('Leveling priority 0–1000 (higher keeps its dates)'))}"></label>
      <label class="fl">${T('Calendar')}<select data-insp="cal" ${leaf ? '' : 'disabled'}><option value="">${T('Project calendar')}</option>${D.calendars.map(c => `<option ${t.cal === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      <div class="ro2"><span>${T('Leveling delay')}</span><b>${t.delay ? fmtDur(t.delay) + ` <button class="btn sm" data-act="clear-delay">${T('Clear')}</button>` : '—'}</b></div>
      <label class="fl chk"><input type="checkbox" data-insp="manual" ${t.manual != null ? 'checked' : ''} ${leaf ? '' : 'disabled'}> ${T('Manually scheduled')}</label>
      ${t.manual != null ? `<label class="fl">${T('Manual start')}<input type="datetime-local" data-insp="manual-at" value="${dtLocal(t.manual)}"></label>` : '<div></div>'}
      <label class="fl chk"><input type="checkbox" data-insp="inactive" ${t.inactive ? 'checked' : ''}> ${T('Inactive (keep it, but ignore it)')}</label>
    </div>${t.conflict ? `<div class="warnbox">${T('This date constraint can\'t be met with the current links.')}</div>` : ''}${t.late ? `<div class="warnbox">${T('Finishes {0}, after the deadline ({1}).', esc(when(t.ef, true)), nice(t.deadline))}</div>` : ''}`;
} });
registerInspector({ id: 'fields', order: 60, label: () => T('Custom fields'), when: () => D.fields.length > 0, render: t => `<div class="g2">${D.fields.map(f => {
      const v = t.x[f.name] || '', a = `data-insp="xf" data-name="${esc(f.name)}"`;
      const input = f.kind === 'flag' ? `<label class="fl chk"><input type="checkbox" ${a} ${v === 'yes' ? 'checked' : ''}> ${esc(f.name)}</label>`
        : f.kind === 'date' ? `<label class="fl">${esc(f.name)}<input type="date" ${a} value="${esc(v)}"></label>`
        : f.values.length ? `<label class="fl">${esc(f.name)}<select ${a}><option value=""></option>${f.values.map(x => `<option ${x === v ? 'selected' : ''} value="${esc(x)}">${esc('\u00a0\u00a0'.repeat((x.match(/\./g) || []).length) + x)}</option>`).join('')}</select></label>`
        : `<label class="fl">${esc(f.name)}<input ${a} value="${esc(v)}" ${f.kind === 'number' ? 'inputmode="decimal"' : ''}></label>`;
      return input;
    }).join('')}</div>` });
registerInspector({ id: 'pauses', order: 70, closed: t => !t.splits.length && !t.lsplits.length, label: () => T('Pauses'), when: isLeaf, tools: () => addBtn('split-add', T('Pause')), render: t => {
  const splits = t.splits.map(([a, b], k) => `<div class="splitrow"><input type="date" data-insp="split-from" data-k="${k}" value="${dateStr(a)}"><span class="mut">–</span><input type="date" data-insp="split-to" data-k="${k}" value="${dateStr(b)}"><button class="rm" data-act="split-rm" data-k="${k}" aria-label="${T('Remove pause')}">${ic('close')}</button></div>`).join('');
  return `${splits || `<span class="hint">${T('Split the task around days it should not be worked on.')}</span>`}${t.lsplits.length ? `<span class="hint">${T('Paused by leveling: {0}', t.lsplits.map(([a, b]) => a === b ? nice(a) : nice(a) + ' – ' + nice(b)).join(', '))}</span>` : ''}`;
} });
registerInspector({ id: 'sub', order: 80, closed: t => !t.sub, label: () => T('Sub-project'), when: isLeaf, render: t => {
  const subOpts = (files?.files || []).filter(f => f.file !== files.current).map(f => f.file);
  if (t.sub && !subOpts.includes(t.sub)) subOpts.unshift(t.sub);
  return `<label class="fl">${T('This task stands for another project file')}<select data-insp="sub"><option value="">${T('— none —')}</option>${subOpts.map(f => `<option ${t.sub === f ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>
      ${t.subInfo ? `<span class="hint">${esc(t.subInfo.name)} · ${plural(t.subInfo.tasks, '1 task', '{0} tasks')} · ${fmtDays(t.subInfo.span)} · ${money(t.subInfo.cost)} · ${Math.round(t.subInfo.pct)}%</span><div class="btnrow"><button class="btn sm" data-act="open-sub">${ic('folder')}${T('Open it')}</button></div>` : t.sub ? `<div class="warnbox">${ic('warning')}${T('Couldn\'t read that file.')}</div>` : ''}`;
} });
registerInspector({ id: 'cost', order: 90, label: () => T('Cost'), render: t => `<div class="g2"><label class="fl">${T('Fixed cost')} (${esc(D.currency)})<input data-insp="fixed" value="${t.fixed || ''}" placeholder="0"></label><div class="ro2"><span>${T('Total (with resources)')}</span><b>${money(t.cost)}</b></div></div>` });
registerInspector({ id: 'ev', order: 100, label: () => `${T('Earned value')}, ${T('as of {0}', nice(D.status))}`, when: t => D.status != null && !!t.bac, render: t => {
    const sv = t.ev - t.pv, cv = t.ev - t.acv, spi = t.pv ? t.ev / t.pv : null, cpi = t.acv ? t.ev / t.acv : null;
    return `<div class="g3">
      <div class="ro2"><span title="${esc(T('Budget at completion'))}">BAC</span><b>${money(t.bac)}</b></div><div class="ro2"><span title="${esc(T('Planned value: what should be done by now'))}">PV</span><b>${money(t.pv)}</b></div><div class="ro2"><span title="${esc(T('Earned value: budget of the work done'))}">EV</span><b>${money(t.ev)}</b></div>
      <div class="ro2"><span title="${esc(T('Actual cost so far'))}">AC</span><b>${money(t.acv)}</b></div><div class="ro2"><span>SPI</span><b class="${spi != null && spi < 0.95 ? 'r' : 'g'}">${spi == null ? '—' : spi.toFixed(2)}</b></div><div class="ro2"><span>CPI</span><b class="${cpi != null && cpi < 0.95 ? 'r' : 'g'}">${cpi == null ? '—' : cpi.toFixed(2)}</b></div>
      <div class="ro2"><span title="${esc(T('Schedule variance = EV − PV'))}">SV</span><b class="${sv < 0 ? 'r' : ''}">${money(sv)}</b></div><div class="ro2"><span title="${esc(T('Cost variance = EV − AC'))}">CV</span><b class="${cv < 0 ? 'r' : ''}">${money(cv)}</b></div></div>`;
} });
registerInspector({ id: 'baselines', order: 110, label: () => T('Baselines'), when: t => t.baselines.length > 0, render: t => {
  const bases = t.baselines.map(b => `<div class="ro2"><span>${b.n ? T('Baseline {0}', b.n) : T('Baseline')}</span><b>${esc(when(b.s))} – ${esc(when(b.f, true))} · ${money(b.cost)}${b.n === 0 && t.slip ? ` · <span class="${t.slip > 0 ? 'bad' : 'goodc'}">${t.slip > 0 ? '+' : ''}${fmtDays(t.slip)}</span>` : ''}</b></div>`).join('');
  return bases;
} });
registerInspector({ id: 'notes', order: 120, label: () => T('Notes'), render: t => `<textarea data-insp="note" aria-label="${T('Notes')}" placeholder="${T('Notes about the task…')}">${esc(t.note)}</textarea>` });

/* ---------- dialogs ----------
   The frame (title, scrolling body, footer, focus) is in shell.js; these fill it. */
let histList = null, histDiff = null;
function ago(ms) { const s = (Date.now() - ms) / 1000; return s < 60 ? T('just now') : s < 3600 ? T('{0} min ago', Math.round(s / 60)) : s < 86400 ? T('{0} h ago', Math.round(s / 3600)) : new Date(ms).toLocaleDateString(LOC()); }
const loadFiles = kind => api('GET', '/api/files').then(j => { if (j.ok) { files = j; if (dlgKind === kind) renderDialog(); } });
const doneBtn = () => `<button class="btn primary" data-act="dlg-close">${T('Close')}</button>`;
function weekEditor(week, prefix, k = '') {
  return `<div class="wk">${ORDER.map(i => `<div class="wkrow"><label class="sw"><input type="checkbox" data-cal="${prefix}-on" data-d="${i}" ${k !== '' ? `data-k="${k}"` : ''} ${week[i].length ? 'checked' : ''}>${wdName(i)}</label><input type="text" data-cal="${prefix}-h" data-d="${i}" ${k !== '' ? `data-k="${k}"` : ''} aria-label="${wdLong(i)}" value="${hoursStr(week[i])}" ${week[i].length ? '' : 'disabled'}><span class="mut">${+(hoursLen(week[i]) / 60).toFixed(2)}h</span></div>`).join('')}</div>`;
}

registerDialog('about', {
  title: () => T('About rplan'), width: 460, foot: doneBtn,
  render: () => `<p>${T('A project scheduler that keeps each project in a plain text file you can read, copy and compare.')}</p>
    <dl class="about"><dt>${T('This project')}</dt><dd>${esc(D.path)}</dd><dt>${T('License')}</dt><dd>© 2026 dani-uiu</dd></dl>
    <p class="mut">${T('Your projects stay on this computer. There are no accounts and nothing is uploaded.')}</p>`,
});
registerDialog('history', {
  title: () => T('Version history'), sub: () => HOST.history(), width: 860,
  open: () => { histList = null; histDiff = null; api('GET', '/api/history').then(j => { histList = j.ok ? j.entries.reverse() : []; if (dlgKind === 'history') renderDialog(); }); },
  foot: () => histDiff && !histDiff.loading ? `<button class="btn" data-act="dlg-close">${T('Cancel')}</button><button class="btn primary" data-act="hist-restore" data-k="${histDiff.n}">${ic('history')}${T('Restore this version')}</button>` : '',
  render: () => {
    const list = !histList ? `<div class="mut">${T('Loading…')}</div>` : histList.length ? histList.map(e => `<button class="fileit ${histDiff?.n === e.n ? 'cur' : ''}" data-act="hist-pick" data-k="${e.n}">${ic('history')}<span><b>${esc(new Date(e.ms).toLocaleString(LOC()))}</b><small>${esc(T('Before: {0}', tr(e.note) || T('Edit')))} · ${plural(e.tasks, '1 task', '{0} tasks')}</small></span><small>${ago(e.ms)}</small></button>`).join('') : `<div class="mut">${T('No earlier versions yet — they appear here as you work.')}</div>`;
    const diff = histDiff ? (histDiff.loading ? `<div class="mut">${T('Comparing…')}</div>` : `<div class="diffbox">
      <b>${T('Restoring this version will:')}</b>
      ${histDiff.removed.length ? `<div>${ic('undo')}<span>${T('bring back')}: ${histDiff.removed.map(esc).join(', ')}</span></div>` : ''}
      ${histDiff.added.length ? `<div>${ic('minus')}<span>${T('remove')}: ${histDiff.added.map(esc).join(', ')}</span></div>` : ''}
      ${histDiff.changed.length ? `<div>${ic('edit')}<span>${T('change')}: ${histDiff.changed.map(c => `${esc(c.task)} <span class="mut">(${c.fields.map(f => T(f)).join(', ')})</span>`).join('; ')}</span></div>` : ''}
      ${histDiff.settings ? `<div>${ic('settings')}<span>${T('change project settings (calendar, people…)')}</span></div>` : ''}
      ${!histDiff.removed.length && !histDiff.added.length && !histDiff.changed.length && !histDiff.settings ? `<div class="mut">${T('Same as now.')}</div>` : ''}</div>`) : `<div class="mut">${T('Pick a version to see what restoring it would change.')}</div>`;
    return `<div class="twocol"><div><h4>${T('Earlier versions')}</h4><div class="files">${list}</div></div><div><h4>${T('Preview')}</h4>${diff}</div></div>`;
  },
});
registerDialog('recurring', {
  title: () => T('Add a recurring task'), width: 560,
  foot: () => `<button class="btn" data-act="dlg-close">${T('Cancel')}</button><button class="btn primary" data-act="rec-create">${ic('repeat')}${T('Create')}</button>`,
  mounted: () => { const el = $('#rec-name'); el?.focus(); el?.select(); },
  render: () => `<div class="g2">
      <label class="fl">${T('Name')}<input id="rec-name" class="in" value="${T('Weekly meeting')}"></label>
      <label class="fl">${T('Each occurrence lasts')}<input id="rec-dur" class="in" value="1h"></label>
      <label class="fl">${T('Repeats')}<select id="rec-every" class="in"><option value="week">${T('Weekly')}</option><option value="day">${T('Every working day')}</option><option value="month">${T('Monthly (same day)')}</option></select></label>
      <div class="fl">${T('On')}<span class="wds">${ORDER.map(i => `<label class="sw"><input type="checkbox" class="rec-wd" value="${i}" ${i === 1 ? 'checked' : ''}>${wdName(i)}</label>`).join('')}</span></div>
      <label class="fl">${T('First date')}<input id="rec-from" class="in" type="date" value="${dateStr(Math.max(0, todayOff()))}"></label>
      <label class="fl">${T('Occurrences')}<input id="rec-count" class="in" value="10"></label>
      <label class="fl">${T('Who')}<input id="rec-who" class="in" list="dl-people" placeholder="Ana, Bo"></label>
      <label class="fl">${T('Time of day')}<input id="rec-time" class="in" type="time" value="${hm((D.week.find(h => h.length) || STD)[0][0])}"></label>
    </div><span class="hint">${T('Creates a summary task with one subtask per occurrence, each pinned with “start no earlier than”.')}</span>`,
});
registerDialog('calendar', {
  title: () => T('Working calendar and project settings'), sub: () => T('Changes apply as you make them. Ctrl+Z undoes them.'), width: 940, foot: doneBtn,
  open: () => {
    if (!holidaysList) api('GET', '/api/holidays').then(j => { holidaysList = j.countries || []; if (dlgKind === 'calendar') renderDialog(); });
    if (!files) loadFiles('calendar');
  },
  render: () => {
    const ex = D.exceptions.map((e, k) => [e, k]).sort((a, b) => a[0].from - b[0].from).map(([e, k]) => `<div class="exrow">
        <select data-cal="ex-type" data-k="${k}"><option value="off" ${e.hours.length ? '' : 'selected'}>${T('Day off')}</option><option value="work" ${e.hours.length ? 'selected' : ''}>${T('Working day')}</option></select>
        <input type="date" data-cal="ex-from" data-k="${k}" value="${dateStr(e.from)}"><span class="mut">–</span><input type="date" data-cal="ex-to" data-k="${k}" value="${dateStr(e.to)}">
        <input data-cal="ex-name" data-k="${k}" value="${esc(e.name)}" placeholder="${T('Name (e.g. Christmas)')}">
        <input data-cal="ex-hours" data-k="${k}" value="${hoursStr(e.hours)}" ${e.hours.length ? '' : 'disabled'} title="${T('Working hours that day')}">
        <button class="rm" data-act="ex-rm" data-k="${k}" aria-label="${T('Remove')}" title="${T('Remove')}">${ic('close')}</button></div>`).join('');
    const rec = D.recurring.map((r, k) => { const m = r.match(/^(\S+(?:\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+\w{3})?)(?:\s+(observed|monday|substitute))?\s*(.*)$/); return `<div class="recrow"><input data-cal="rec-rule" data-k="${k}" value="${esc(m ? m[1] + (m[2] ? ' ' + m[2] : '') : r)}" title="${esc(T('12-25, 3rd Mon Jan, last Mon May, easter-2 — add observed / monday / substitute to move it off weekends'))}"><input data-cal="rec-name" data-k="${k}" value="${esc(m ? m[3] : '')}" placeholder="${T('Name')}"><span class="mut">${nextOccurrence(k)}</span><button class="rm" data-act="rec-rm" data-k="${k}" aria-label="${T('Remove')}" title="${T('Remove')}">${ic('close')}</button></div>`; }).join('');
    const cals = D.calendars.map((c, k) => `<div class="calrow"><div class="head"><input class="in" data-cal="ncal-name" data-k="${k}" value="${esc(c.name)}" aria-label="${T('Name')}"><span class="mut">${plural(D.tasks.filter(t => t.cal === c.name).length, '1 task uses it', '{0} tasks use it')}</span><span class="grow"></span><button class="rm" data-act="ncal-rm" data-k="${k}" aria-label="${T('Remove')}" title="${T('Remove')}">${ic('close')}</button></div>${weekEditor(c.week, 'ncal', k)}</div>`).join('');
    const base = Math.max(0, Math.min(todayOff(), Math.floor(D.finish / 1440)));
    let months = '';
    const first = dateOf(base);
    for (let k = 0; k < 4; k++) {
      const y = first.getUTCFullYear(), mo = first.getUTCMonth() + k;
      const m0 = Math.round((Date.UTC(y, mo, 1) - START) / 864e5), m1 = Math.round((Date.UTC(y, mo + 1, 1) - START) / 864e5);
      const lead = (wdOf(m0) + 6) % 7;
      let g = ORDER.map(i => `<span>${wdName(i).slice(0, 2)}</span>`).join('') + '<span></span>'.repeat(lead);
      for (let dd = m0; dd < m1; dd++) { const e = EXC.get(dd); const cls = e ? (e.hours.length ? 'xw' : 'hol') : isOff(dd) ? 'off' : ''; g += `<button class="${cls} ${dd === 0 ? 'st' : ''}" data-day="${dd}" title="${esc(niceY(dd) + (e && e.name ? ' — ' + e.name : '') + '\n' + (isOff(dd) ? T('Day off') : hoursStr(dayHours(dd))) + (dd === 0 ? '\n' + T('Project start') : ''))}">${dateOf(dd).getUTCDate()}</button>`; }
      months += `<div class="mon"><h6>${FMT.month.format(dateOf(m0))}</h6><div class="g7">${g}</div></div>`;
    }
    const poolOpts = (files?.files || []).filter(f => f.file !== files.current).map(f => f.file);
    if (D.pool && !poolOpts.includes(D.pool)) poolOpts.unshift(D.pool);
    return `<h4>${T('Project')}</h4><div class="inl">
      <label>${T('Status date')} <input type="date" data-cal="status" value="${D.status != null ? dateStr(D.status) : ''}"></label>
      <label>${T('Currency')} <input data-cal="cur" value="${esc(D.currency)}" class="w60"></label>
      <label>${T('Shared team file')} <select data-cal="pool"><option value="">${T('— none —')}</option>${poolOpts.map(f => `<option ${D.pool === f ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label></div>
    <span class="hint">${T('A team file is a .plan file with people (resource lines) that several projects share, so workloads add up across projects.')}</span>
    <h4>${T('Working week')}</h4>${weekEditor(D.week, 'wk')}
    <div class="presets"><span class="mut">${T('Presets:')}</span>
      <button class="btn sm" data-act="preset" data-p="std">${T('Mon–Fri 8–5')}</button><button class="btn sm" data-act="preset" data-p="96">${T('Mon–Fri 9–6')}</button>
      <button class="btn sm" data-act="preset" data-p="sat">${T('Mon–Sat')}</button><button class="btn sm" data-act="preset" data-p="4x10">4×10 h</button><button class="btn sm" data-act="preset" data-p="24">24/7</button></div>
    <div class="inl"><label>${T('Hours in one "day" of duration')} <input data-cal="dh" value="${+(D.dayMinutes / 60).toFixed(2)}"></label>
      <span class="mut">${T('A 3d task = 3 × {0} working hours.', +(D.dayMinutes / 60).toFixed(2))}</span></div>
    <h4>${T('Repeating holidays')}
      <select id="country" aria-label="${T('Country')}">${countriesHere(holidaysList || []).map(c => `<option value="${c.code}" ${c.code === (COUNTRY() === 'GB' ? 'UK' : COUNTRY()) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <button class="btn sm" data-act="add-country">${ic('plus')}${T('Add public holidays')}</button><button class="btn sm" data-act="rec-add">${ic('plus')}${T('Repeating date')}</button></h4>
    ${rec || `<div class="mut">${T('None yet. Add your country\'s public holidays, or a date like 12-25 that repeats every year.')}</div>`}
    <h4>${T('Holidays & exceptions')}<button class="btn sm" data-act="ex-add" data-p="off">${ic('plus')}${T('Day off / holiday')}</button><button class="btn sm" data-act="ex-add" data-p="work">${ic('plus')}${T('Extra working day')}</button></h4>
    ${ex || `<div class="mut">${T('No dated exceptions.')}</div>`}
    <h4>${T('Custom fields & outline codes')}<button class="btn sm" data-act="fld-add">${ic('plus')}${T('Field')}</button></h4>
    ${D.fields.map((f, k) => `<div class="exrow" data-cols="field"><input data-cal="fld-name" data-k="${k}" value="${esc(f.name)}" placeholder="${T('Name')}"><select data-cal="fld-kind" data-k="${k}">${[['text', T('Text')], ['number', T('Number')], ['date', T('Date')], ['flag', T('Yes / no')], ['code', T('Outline code')]].map(([v, l]) => `<option value="${v}" ${f.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select><input data-cal="fld-values" data-k="${k}" value="${esc(f.values.join(', '))}" placeholder="${f.kind === 'code' ? T('Codes: Eng, Eng.Backend, Sales') : T('Allowed values (optional)')}" ${f.kind === 'flag' || f.kind === 'date' ? 'disabled' : ''}><button class="rm" data-act="fld-rm" data-k="${k}" aria-label="${T('Remove')}" title="${T('Remove')}">${ic('close')}</button></div>`).join('') || `<div class="mut">${T('Add your own columns, like a region, a budget code or an approval flag. Outline codes are levels separated by dots (Eng.Backend).')}</div>`}
    <h4>${T('Other calendars')}<button class="btn sm" data-act="ncal-add">${ic('plus')}${T('Calendar')}</button></h4>
    ${cals || `<div class="mut">${T('Make a calendar (e.g. a night shift) and pick it in a task\'s details.')}</div>`}
    <h4>${T('Preview')} <span class="mut">${T('Click a day to make it a holiday or a working day.')}</span></h4><div class="months4">${months}</div>`;
  },
});
function nextOccurrence(k) {
  const name = D.recurring[k].split(/\s+/).slice(-1)[0];
  const t = todayOff();
  const hit = D.holidays.filter(([d]) => d >= t).find(([, n]) => D.recurring[k].endsWith(n));
  return hit ? T('next: {0}', niceY(hit[0])) : '';
}
