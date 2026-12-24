"use strict";
/* rplan — every command with its name, icon and keys; the command palette, the shortcuts sheet and
   the one place that turns key presses into commands. */

/* ---------- commands ---------- */
const COMMAND_GROUPS = () => ({ go: T('Go to'), edit: T('Edit'), select: T('Select and move'), view: T('View'), plan: T('Plan'), project: T('Project'), share: T('Share'), app: T('App') });
(() => {
  // Most commands run an action, the same one as their button.
  const cmd = (group, id, icon, label, o = {}) => registerCommand({ id, group, icon, label, run: () => act(o.act || id), ...o });
  const has = () => sel.size > 0, one = () => primary != null, leaf = () => one() && !task(primary)?.summary, inGantt = () => view === 'gantt';

  cmd('edit', 'add', 'plus', () => T('New task'), { keys: 'N', words: 'add create insert' });
  cmd('edit', 'indent', 'indent', () => T('Indent — make a subtask'), { keys: ['Alt+Shift+ArrowRight', 'Ctrl+]', 'Alt+ArrowRight'], when: has });
  cmd('edit', 'outdent', 'outdent', () => T('Outdent'), { keys: ['Alt+Shift+ArrowLeft', 'Ctrl+[', 'Alt+ArrowLeft'], when: has });
  // In a cell Tab goes to the next one; with the whole row selected it indents.
  const row = () => has() && !(inGantt() && inCell());
  cmd('edit', 'indent-row', 'indent', () => T('With whole rows selected: indent'), { act: 'indent', keys: 'Tab', when: row, hidden: true });
  cmd('edit', 'outdent-row', 'outdent', () => T('With whole rows selected: outdent'), { act: 'outdent', keys: 'Shift+Tab', when: row, hidden: true });
  cmd('edit', 'insert:above', 'plus', () => T('Insert a task above'), { keys: 'Insert', when: inGantt });
  cmd('edit', 'insert:below', 'plus', () => T('Insert a task below'), { keys: 'Ctrl+Enter', when: inGantt });
  cmd('edit', 'edit-cell', 'edit', () => T('Edit the cell'), { keys: ['F2', 'Enter'], native: true, hidden: true });
  cmd('edit', 'clear-cell', 'close', () => T('Empty the cell'), { keys: 'Delete', native: true, hidden: true });
  cmd('edit', 'fill-down', 'chev-down', () => T('Fill down'), { keys: 'Ctrl+D', when: () => inGantt() && inCell(), run: fillDown });
  cmd('edit', 'move-up', 'chev-up', () => T('Move the task up'), { keys: 'Alt+ArrowUp', when: () => one() && inGantt() });
  cmd('edit', 'move-down', 'chev-down', () => T('Move the task down'), { keys: 'Alt+ArrowDown', when: () => one() && inGantt() });
  cmd('edit', 'link-chain', 'link', () => T('Link the selected tasks in order'), { when: () => sel.size > 1, words: 'chain predecessor' });
  cmd('edit', 'del-sel', 'trash', () => T('Delete selected tasks'), { keys: 'Ctrl+Delete', when: has, words: 'remove' });
  cmd('edit', 'del-row', 'trash', () => T('With whole rows selected: delete them'), { act: 'del-sel', keys: ['Delete', 'Backspace'], when: row, hidden: true });
  cmd('edit', 'copy', 'copy', () => T('Copy cells or rows'), { keys: 'Ctrl+C', native: true, hidden: true });
  cmd('edit', 'cut', 'copy', () => T('Cut cells or rows'), { keys: 'Ctrl+X', native: true, hidden: true });
  cmd('edit', 'paste', 'copy', () => T('Paste (also from a spreadsheet)'), { keys: 'Ctrl+V', native: true, hidden: true });
  cmd('edit', 'undo', 'undo', () => T('Undo'), { keys: 'Ctrl+Z' });
  cmd('edit', 'redo', 'redo', () => T('Redo'), { keys: ['Ctrl+Y', 'Ctrl+Shift+Z'] });

  cmd('select', 'open-details', 'sidebar', () => T('Open the details panel'), { keys: ['Alt+Enter', 'Enter', 'Shift+F2'], when: one });
  cmd('select', 'row', 'check', () => T('Go from a cell to its whole row'), { keys: ['Shift+Space', 'Escape'], native: true, hidden: true });
  cmd('select', 'next-cell', 'arrow', () => T('Next or previous cell that can be edited'), { keys: ['Tab', 'Shift+Tab'], native: true, hidden: true });
  cmd('select', 'menu-row', 'more', () => T('Menu of the task'), { keys: 'Shift+F10', native: true, hidden: true });
  cmd('select', 'up', 'chev-up', () => T('Previous task'), { keys: 'ArrowUp', when: inGantt, hidden: true, run: () => stepSel(-1) });
  cmd('select', 'down', 'chev-down', () => T('Next task'), { keys: 'ArrowDown', when: inGantt, hidden: true, run: () => stepSel(1) });
  cmd('select', 'up-more', 'chev-up', () => T('Extend the selection up'), { keys: 'Shift+ArrowUp', when: inGantt, hidden: true, run: () => stepSel(-1, true) });
  cmd('select', 'down-more', 'chev-down', () => T('Extend the selection down'), { keys: 'Shift+ArrowDown', when: inGantt, hidden: true, run: () => stepSel(1, true) });
  cmd('select', 'select-all', 'check', () => T('Select all tasks'), { keys: 'Ctrl+A', when: inGantt });
  cmd('select', 'select-none', 'close', () => T('Clear the selection'), { keys: 'Escape', when: has });

  cmd('view', 'details', 'sidebar', () => T('Show or hide the details panel'));
  cmd('view', 'zin', 'zoom-in', () => T('Zoom in'), { keys: ['+', '='] });
  cmd('view', 'zout', 'zoom-out', () => T('Zoom out'), { keys: '-' });
  cmd('view', 'fit', 'fit', () => T('Fit to window'), { keys: 'F' });
  cmd('view', 'crit', 'critical', () => T('Focus the critical path'), { keys: 'C' });
  for (const [v, l] of [[30, () => T('Days')], [10, () => T('Weeks')], [3, () => T('Months')], [1, () => T('Quarters')], [0.35, () => T('Years')]]) cmd('view', 'scale:' + v, 'calendar', () => `${T('Time scale')}: ${l()}`);
  for (const n of [0, 1, 2, 3]) cmd('view', 'expand:' + n, 'tree', () => n ? T('Expand to level {0}', n) : T('Collapse all'), { when: () => inGantt() && lvlMax() >= n });
  cmd('view', 'expand:all', 'tree', () => T('Expand all'), { when: inGantt });
  cmd('view', 'density:comfortable', 'gantt', () => `${T('Rows')}: ${T('Comfortable')}`); cmd('view', 'density:compact', 'gantt', () => `${T('Rows')}: ${T('Compact')}`);
  for (const [k, l] of [['none', () => T('On the critical path')], ['phase', () => T('Phase (top summary)')], ['person', () => T('Person')], ['status', () => T('Status')]]) cmd('view', 'color:' + k, 'gantt', () => `${T('Color of the bars')}: ${l()}`);
  cmd('view', 'progline', 'behind', () => T('Progress line'), { when: inGantt });
  cmd('view', 'cmp:0', 'baseline', () => T('Compare with the baseline')); cmd('view', 'cmp:off', 'baseline', () => T('Stop comparing'), { when: cmpOn });
  for (const [k, l] of [['ask', () => T('Ask each time')], ['lag', () => T('Keep the link, add lag')], ['pin', () => T('Pin the date')]]) cmd('plan', 'linkmove:' + k, 'link', () => `${T('Moving a task that waits for others')}: ${l()}`);
  cmd('view', 'find', 'search', () => T('Find in the list'), { keys: 'Ctrl+F', typing: true, words: 'search filter' });
  cmd('view', 'clear-filters', 'close', () => T('Clear filter, sort and group'), { when: () => filter !== 'all' || !!search || isFlat() });
  for (const [v, l] of [['critical', () => T('Critical')], ['late', () => T('Past deadline')], ['behind', () => T('Behind schedule')], ['notstarted', () => T('Not started')], ['inprogress', () => T('In progress')], ['done', () => T('Completed')], ['milestones', () => T('Milestones')], ['summaries', () => T('Summary tasks')], ['unassigned', () => T('Unassigned')], ['inactive', () => T('Inactive')]])
    cmd('view', 'filter:' + v, 'filter', () => `${T('Filter')}: ${l()}`, { words: 'show only' });
  for (const k of ['file', 'start', 'finish', 'dur', 'slack', 'name', 'cost', 'priority']) cmd('view', 'sort:' + k, 'sort', () => `${T('Sort')}: ${SORTS().find(s => s[0] === k)[1]}`);
  for (const k of ['none', 'person', 'phase', 'status', 'critical']) cmd('view', 'group:' + k, 'group', () => `${T('Group')}: ${GROUPS().find(s => s[0] === k)[1]}`);
  cmd('view', 'columns-menu', 'columns', () => T('Choose the columns'), { when: inGantt });
  cmd('view', 'cols-reset', 'columns', () => T('Reset the columns'));
  cmd('view', 'usage-person', 'usage', () => `${T('Usage')}: ${T('By person')}`, { run: () => { store('usageMode', 'person'); setView('usage'); } });
  cmd('view', 'usage-task', 'usage', () => `${T('Usage')}: ${T('By task')}`, { run: () => { store('usageMode', 'task'); setView('usage'); } });
  cmd('view', 'usage-chart', 'usage', () => T('Workload chart'), { run: () => { store('usageMode', 'chart'); setView('usage'); } });
  cmd('view', 'rbs', 'tree', () => T('Resource breakdown (RBS)'), { run: () => { store('peopleMode', 'rbs'); setView('resources'); } });

  cmd('plan', 'level', 'level', () => T('Level resources'), { words: 'resource leveling over-booked' });
  cmd('plan', 'unlevel', 'level', () => T('Clear leveling'), { when: () => D.tasks.some(t => t.delay > 0) });
  cmd('plan', 'lvl-opt:slack', 'level', () => `${T('Leveling')}: ${T('Only within slack')}`);
  cmd('plan', 'lvl-opt:split', 'level', () => `${T('Leveling')}: ${T('Can pause work under way')}`);
  cmd('plan', 'baseline:0', 'baseline', () => T('Save baseline'));
  cmd('plan', 'baseline-clear:0', 'baseline', () => T('Clear baseline'), { when: () => D.tasks.some(t => t.baselines.some(b => b.n === 0)) });
  cmd('plan', 'tracking', 'baseline', () => T('Tracking Gantt (plan vs baseline)'));
  cmd('plan', 'status-today', 'today', () => T('Set the status date to today'));
  cmd('plan', 'update-progress', 'check', () => T('Update progress to the status date'));
  cmd('plan', 'act-start', 'flag', () => T('Mark the task as started today'), { when: leaf });
  cmd('plan', 'act-done', 'check', () => T('Mark the task complete'), { when: leaf });
  cmd('plan', 'dep-add', 'link', () => T('Add a predecessor'), { when: one });
  cmd('plan', 'who-add', 'person', () => T('Assign someone'), { when: leaf });
  cmd('plan', 'split-add', 'pause', () => T('Add a pause'), { when: leaf });
  cmd('plan', 'recurring', 'repeat', () => T('Add a recurring task…'));
  cmd('plan', 'calendar', 'calendar', () => T('Working calendar and settings…'), { words: 'holidays hours currency custom fields festivos horario' });

  cmd('project', 'open', 'open', () => T('Open or create a project…'), { keys: 'Ctrl+O', typing: true, words: 'new file' });
  cmd('project', 'import', 'import', () => T('Import a plan…'), { words: 'xml mpp excel csv projectlibre primavera ms project' });
  cmd('project', 'history', 'history', () => T('Version history…'), { words: 'restore' });
  cmd('project', 'sample', 'gantt', () => T('Load the sample project'));
  cmd('project', 'new-project', 'trash', () => T('Clear this project'), { words: 'new blank empty' });

  cmd('share', 'print', 'print', () => T('Print or save as PDF'), { keys: 'Ctrl+P', typing: true });
  cmd('share', 'reports', 'report', () => T('Printable reports…'));
  for (const [k] of REPORTS()) cmd('share', 'report-' + k, 'report', () => `${T('Report')}: ${REPORTS().find(r => r[0] === k)[1]}`, { run: () => openReport(k) });
  cmd('share', 'exp-html', 'export', () => T('Shareable Gantt (.html)'), { words: 'export' });
  cmd('share', 'exp-xml', 'export', () => T('ProjectLibre / MS Project (.xml)'), { words: 'export' });
  cmd('share', 'exp-plan', 'export', () => T('Plan file (.plan)'), { words: 'export' });

  cmd('app', 'palette', 'command', () => T('Search and commands'), { keys: ['Ctrl+K', '/'], typing: ['Ctrl+K'], hidden: true });
  cmd('app', 'help', 'keyboard', () => T('Keyboard shortcuts'), { keys: '?', words: 'help keys' });
  cmd('app', 'theme:system', 'system', () => `${T('Theme')}: ${T('System')}`);
  cmd('app', 'theme:light', 'sun', () => `${T('Theme')}: ${T('Light')}`);
  cmd('app', 'theme:dark', 'moon', () => `${T('Theme')}: ${T('Dark')}`);
  for (const [v, l] of STYLES) cmd('app', 'style:' + v, 'gantt', () => `${T('Chart style')}: ${l()}`);
  cmd('app', 'lang:en', 'language', () => `${T('Language')}: English`);
  cmd('app', 'lang:es', 'language', () => `${T('Language')}: Español`);
  cmd('app', 'uiz-in', 'zoom-in', () => T('Make the app larger'), { keys: ['Ctrl++', 'Ctrl+='], typing: true, over: true });
  cmd('app', 'uiz-out', 'zoom-out', () => T('Make the app smaller'), { keys: 'Ctrl+-', typing: true, over: true });
  cmd('app', 'uiz:1', 'target', () => T('App zoom back to 100%'), { keys: 'Ctrl+0', typing: true, over: true });
  cmd('app', 'about', 'info', () => T('About rplan'));
})();

/* ---------- keys ---------- */
function comboOf(e) {
  const k = e.key; if (!k || ['Control', 'Shift', 'Alt', 'Meta', 'Dead', 'Unidentified'].includes(k)) return null;
  const letter = k.length === 1 && k.toLowerCase() !== k.toUpperCase();
  // Shift is part of typing "?" or "+", so it only counts with letters and named keys.
  return [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey && (letter ? e.ctrlKey || e.metaKey : k.length > 1 || k === ' ') ? 'Shift' : '', k === ' ' ? 'Space' : letter ? k.toUpperCase() : k].filter(Boolean).join('+');
}
let seq = '', seqT;
/** Runs the command for this key press. The last one registered that applies wins.
    With `allowed` only some commands count, and pairs of keys don't. */
function runKeys(e, allowed) {
  const c = comboOf(e); if (!c) return false;
  const all = [...REG.commands.values()].filter(x => x.keys && !x.native && (!allowed || allowed(x, c)) && (!x.when || x.when())).reverse();
  const find = k => all.find(x => keyList(x.keys).includes(k));
  if (allowed) { const hit = find(c); if (hit) { e.preventDefault(); hit.run(); } return !!hit; }
  const hit = (seq && find(`${seq} ${c}`)) || find(c);
  clearTimeout(seqT); seq = '';
  if (hit) { e.preventDefault(); hit.run(); return true; }
  // The first key of a pair such as "G B".
  if (all.some(x => keyList(x.keys).some(k => k.startsWith(c + ' ')))) { e.preventDefault(); seq = c; seqT = setTimeout(() => { seq = ''; }, 1200); return true; }
  return false;
}
const worksTyping = (x, c) => x.typing === true || (Array.isArray(x.typing) && x.typing.includes(c));

registerDialog('help', {
  title: () => T('Keyboard shortcuts'), width: 860, sub: () => T('Press {0} to find any command by name.', kbd('Ctrl+K')),
  render: () => {
    const mouse = [[T('Drag a bar'), T('Move it; with Alt, by the hour')], [T('Drag a bar up or down'), T('Move it to another row or phase')], [T('Drag either edge of a bar'), T('Change the duration')], [T('Drag the mark inside a bar'), T('Set the % done')], [T('Drag the circle at either end of a bar'), T('Link it to another task')], [T('Click a link'), T('Change or remove it')], [T('Drag below the last task'), T('Add a task')], [T('Drag an empty part of the timeline, or Space and drag'), T('Move around')], [T('Drag the row number'), T('Reorder rows')], [T('Drag a heading or its edge'), T('Move or resize a column')], [T('Double-click a bar'), T('Open the details panel')], [T('Right click, or press and hold'), T('All the options of a task')], [T('Shift+click, Ctrl+click'), T('Select several tasks')], [T('Click a date in the timeline'), T('Mark it as holiday or working day')], [T('Drag the status date'), T('Change it')], [T('Ctrl + mouse wheel'), T('Zoom the timeline around the pointer')]];
    const cmds = [...REG.commands.values()].filter(c => c.keys);
    const list = Object.entries(COMMAND_GROUPS()).map(([g, name]) => [name, cmds.filter(c => (c.group || 'app') === g)]).filter(([, l]) => l.length);
    return `<div class="sheet-keys">${list.map(([name, l]) => `<section><h4>${esc(name)}</h4><dl>${l.map(c => `<div><dt>${esc(c.label())}</dt><dd>${kbd(c.keys)}</dd></div>`).join('')}</dl></section>`).join('')}<section><h4>${T('Mouse')}</h4><dl class="wide">${mouse.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></section></div>`;
  },
});

/* ---------- palette ---------- */
// Runs fn as if the app were in another language (labels only: dates keep their format).
function inLang(l, fn) { const was = LANG; LANG = l; try { return fn(); } finally { LANG = was; } }
/* How well text (already without accents, in lower case) answers the words typed; 0 = not at all. */
function fuzzy(words, text) {
  let sum = 0;
  for (const w of words) {
    let i = text.indexOf(w), best = 0;
    if (i === 0) best = 100;
    else if (i > 0) { best = 55; for (; i >= 0; i = text.indexOf(w, i + 1)) if (!/[\p{L}\p{N}]/u.test(text[i - 1])) { best = 80; break; } }
    else if (w.length > 2) {
      // The letters in order, close together: "crtpth" finds "critical path".
      for (let from = text.indexOf(w[0]); from >= 0; from = text.indexOf(w[0], from + 1)) {
        let at = from;
        for (let k = 1; k < w.length && at >= 0; k++) at = text.indexOf(w[k], at + 1);
        if (at < 0) break;
        const gaps = at - from + 1 - w.length;
        if (gaps <= w.length * 1.5) best = Math.max(best, 25 - gaps);
      }
    }
    if (!best) return 0;
    sum += best;
  }
  return sum / words.length - Math.min(8, text.length / 20);
}
let pal = null; // { items, at, back, pool }
const recent = () => { try { return JSON.parse(store('recent') || '[]'); } catch (e) { return []; } };
function openPalette(text = '') {
  const d = $('#pal'); if (d.open) return;
  closeMenu();
  const back = focusSel(document.activeElement);
  const both = c => norm([...new Set(['en', 'es'].map(l => inLang(l, () => c.label())))].join(' · ') + ' ' + (c.words || ''));
  const pool = [];
  for (const c of REG.commands.values()) if (!c.hidden && (!c.when || c.when())) pool.push({ kind: c.isView ? 'view' : 'command', id: c.id, label: c.label(), text: norm(c.label()), alt: both(c), icon: c.icon, keys: c.keys, run: c.run });
  for (const t of D.tasks) pool.push({ kind: 'task', id: 't' + t.id, label: t.name, sub: `#${t.id} · ${nice(sDay(t))}${t.who.length ? ' · ' + t.who.map(a => a.name).join(', ') : ''}`, text: norm(t.name), alt: `#${t.id}`, icon: t.summary ? 'folder' : t.edur === 0 ? 'milestone' : 'gantt', run: () => jumpTo(t.id) });
  for (const r of D.resources) pool.push({ kind: 'person', id: 'p' + r.name, label: r.name, sub: T('Show their tasks'), text: norm(r.name), alt: norm(`${r.initials} ${r.email} ${r.group}`), icon: r.kind === 'work' ? 'person' : r.kind === 'material' ? 'material' : 'money', run: () => act('filter:person:' + r.name) });
  const addFiles = () => (files?.files || []).filter(f => f.file !== files.current).forEach(f => pool.push({ kind: 'file', id: 'f' + f.file, label: f.name || f.file, sub: f.file, text: norm(f.name), alt: norm(f.file), icon: 'report', run: () => switchProject('/api/open', f.file) }));
  pal = { items: [], at: 0, back, pool };
  if (files) addFiles(); else api('GET', '/api/files').then(j => { if (j.ok) { files = j; if (pal?.pool === pool) { addFiles(); palRender(); } } });
  d.innerHTML = `<div class="pal"><label class="palq">${ic('search')}<input id="palq" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" aria-label="${T('Search tasks or run a command')}" placeholder="${T('Search tasks, commands, views, people and files')}" autocomplete="off" spellcheck="false" value="${esc(text)}"><kbd>Esc</kbd></label><div class="pal-list" id="pal-list" role="listbox" aria-label="${T('Results')}"></div></div>`;
  d.showModal(); hostToasts(); $('#palq').focus(); palRender();
}
function closePalette(back) { const d = $('#pal'); if (!d.open) return; const b = pal?.back; pal = null; d.close(); hostToasts(); if (back && b) document.querySelector(b)?.focus(); }
function palRender() {
  const q = norm($('#palq').value).trim(), words = q.split(/\s+/).filter(Boolean), names = { recent: T('Recent'), command: T('Commands'), view: T('Views'), task: T('Tasks'), person: T('People'), file: T('Files'), more: T('Search') };
  let groups;
  if (!q) {
    const rec = recent().map(id => pal.pool.find(x => x.id === id && (x.kind === 'command' || x.kind === 'view'))).filter(Boolean);
    groups = [['recent', rec], ['view', pal.pool.filter(x => x.kind === 'view')], ['command', pal.pool.filter(x => x.kind === 'command' && !rec.includes(x))]];
  } else {
    const cap = { command: 8, view: 6, task: 8, person: 5, file: 5 }, by = new Map();
    for (const x of pal.pool) {
      const s = Math.max(fuzzy(words, x.text), x.alt === q || x.alt === '#' + q ? 120 : fuzzy(words, x.alt) * 0.95);
      if (s > 0) { if (!by.has(x.kind)) by.set(x.kind, []); by.get(x.kind).push([s, x]); }
    }
    groups = [...by].map(([k, l]) => { l.sort((a, b) => b[0] - a[0]); return [k, l.slice(0, cap[k]).map(x => x[1]), l[0][0]]; }).sort((a, b) => b[2] - a[2]);
    if (D.tasks.length) { const typed = $('#palq').value.trim(); groups.push(['more', [{ id: 'find', label: T('Show only the tasks with “{0}”', typed), icon: 'filter', run: () => findTasks(typed) }]]); }
  }
  groups = groups.filter(g => g[1].length);
  pal.items = groups.flatMap(g => g[1]); pal.at = 0;
  let k = 0;
  $('#pal-list').innerHTML = groups.map(([g, l]) => `<div role="group" aria-label="${esc(names[g])}"><div class="mh" aria-hidden="true">${names[g]}</div>${l.map(x => `<div class="opt" role="option" id="opt-${k}" data-k="${k++}" aria-selected="false">${ic(x.icon)}<span>${esc(x.label)}</span>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}${x.keys ? `<span class="keys">${kbd(x.keys)}</span>` : ''}</div>`).join('')}</div>`).join('');
  $('#pal-list').scrollTop = 0;
  palMark(0);
}
function palMark(k) {
  const n = pal.items.length; pal.at = n ? (k + n) % n : 0;
  $$('#pal-list .opt').forEach((o, i) => o.setAttribute('aria-selected', i === pal.at));
  $('#palq').setAttribute('aria-activedescendant', n ? 'opt-' + pal.at : '');
  if (pal.at === 0) $('#pal-list').scrollTop = 0; else $('#opt-' + pal.at)?.scrollIntoView({ block: 'nearest' });
}
function palRun(k) {
  const x = pal.items[k]; if (!x) return;
  if (x.kind === 'command' || x.kind === 'view') store('recent', JSON.stringify([x.id, ...recent().filter(i => i !== x.id)].slice(0, 6)));
  closePalette(); x.run();
}
$('#pal').addEventListener('input', () => palRender());
$('#pal').addEventListener('mousemove', e => { const o = e.target.closest('.opt'); if (o && +o.dataset.k !== pal.at) { pal.at = +o.dataset.k; $$('#pal-list .opt').forEach((x, i) => x.setAttribute('aria-selected', i === pal.at)); $('#palq').setAttribute('aria-activedescendant', 'opt-' + pal.at); } });
$('#pal').addEventListener('click', e => { e.stopPropagation(); const o = e.target.closest('.opt'); if (o) palRun(+o.dataset.k); else if (e.target === $('#pal')) closePalette(true); });
$('#pal').addEventListener('cancel', e => { e.preventDefault(); closePalette(true); });
$('#pal').addEventListener('keydown', e => {
  e.stopPropagation();
  const c = comboOf(e), step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
  if (step) { e.preventDefault(); palMark(Math.abs(step) > 1 ? Math.max(0, Math.min(pal.items.length - 1, pal.at + step)) : pal.at + step); }
  else if (e.key === 'Enter') { e.preventDefault(); palRun(pal.at); }
  else if (e.key === 'Escape' || c === 'Ctrl+K') { e.preventDefault(); closePalette(true); }
  else if (e.key === 'Tab') e.preventDefault();
});
