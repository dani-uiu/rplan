// People (planner, workload, list), Usage, a person's page and the people of a task, with real mouse, touch and keys.
import fs from 'node:fs';
import path from 'node:path';

const HEAD = 'start 2026-11-02\nstatus 2026-11-05\nweek Mon-Fri 08:00-12:00 13:00-17:00\nweek Sat,Sun off\n';
const PLAN = `project Hall
${HEAD}resource Ana | rate 50 | email ana@example.com
resource Bo | rate 40 | capacity 50
resource Cy | rate 30 | off 2026-11-19..2026-11-20
resource Paint | type material | unit cans | rate 20
resource Travel | type cost
task 1 | Survey | 3d |  | Ana | 100
task 2 | Plans | 6d | 1 | Ana | 20
task 3 | Interviews | 4d | 1 | Ana, Bo[50%] | 0
task 4 | Materials | 2d | 3 | Bo[50%], Paint[4], Travel[$300] | 0
task 5 | Call | 1h |  | Cy | 0 | snet=2026-11-06
task 6 | Permits | 3d |  |  | 0 | snet=2026-11-09
task 7 | Handover | 0 | 4 | Ana | 0
`;
const TEAMS = `project Teams
${HEAD}resource Ana | group Eng/Back
resource Bo | group Eng/Front
resource Cy
task 1 | A | 5d |  | Ana | 0
task 2 | B | 5d |  | Ana | 0
`;

export default async t => {
  const { test, ok, js, key, rect, mouse, cdp, waitFor, sleep, settle, shot, file, taskLine, fresh, replaceProject } = t;
  const press = async (k, code, vk, mod = 0) => { await key(k, code, vk, mod); await sleep(40); await settle(); };
  const NAMED = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, Escape: 27, Enter: 13 };
  const enter = async () => { await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await sleep(60); await settle(); }; // with its text: buttons and fields need it
  const hit = (k, mod) => k === 'Enter' ? enter() : press(k, k, NAMED[k], mod), letter = (c, mod) => press(c, 'Key' + c.toUpperCase(), c.toUpperCase().charCodeAt(0), mod);
  const q = sel => `document.querySelector(${JSON.stringify(sel)})`, has = sel => js(`!!${q(sel)}`), text = sel => js(`${q(sel)}?.innerText || ''`), count = sel => js(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const at = async (sel, fx = .5, fy = .5) => { const r = await js(`(() => { const r = ${q(sel)}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`); return [r.x + r.w * fx, r.y + r.h * fy]; };
  const click = async sel => { const r = await rect(sel), x = r.x + r.w / 2, y = r.y + r.h / 2; await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await sleep(60); await settle(); };
  const drag = async (a, b, drop = true) => { await mouse('mouseMoved', ...a); await mouse('mousePressed', ...a); for (let i = 1; i <= 8; i++) await mouse('mouseMoved', a[0] + (b[0] - a[0]) * i / 8, a[1] + (b[1] - a[1]) * i / 8); if (drop) { await mouse('mouseReleased', ...b); await sleep(80); await settle(); } };
  const type = async s => { await cdp('Input.insertText', { text: s }); await sleep(20); };
  const paste = (sel, s) => js(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(s)}); ${q(sel)}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  const open = async (mode, plan = PLAN, o = {}) => { await fresh({ width: 1440, height: 900, ...o }); await replaceProject(plan); await js(`dw = 30; store('dw', 30); store('peopleMode', '${mode}'); setView('resources')`); await sleep(60); };
  const usage = async (plan = PLAN, set = {}) => { await fresh({ width: 1440, height: 900 }); await replaceProject(plan); await js(`(${JSON.stringify(Object.entries(set))}).forEach(([k, v]) => store(k, v)); setView('usage')`); await waitFor(() => has('.usage .g-r'), 'the table'); };
  const lane = name => js(`PL.lanes.findIndex(l => l.row.r?.name === '${name}')`);
  const res = name => file().split('\n').find(l => l.startsWith('resource ' + name)) || '';
  const said = () => js('document.querySelector("#toasts").innerText');

  /* ---------- planner ---------- */
  await test('planner: a lane per person, over-booked days in words, and who is free', async () => {
    await open('planner');
    ok(await count('.pl-l') === 3 && (await text('.pl-n')).includes('1 task to assign'), 'three people, and what nobody has');
    const a = await lane('Ana'), over = await text(`[data-lane="${a}"] .pr.over`);
    ok(/32h over/.test(over), '8h too many on each of 4 days: ' + over);
    ok(/over-booked on 4 days/.test(await text(`#pw-${a}`)), await text(`#pw-${a}`));
    ok(await js('PL.lanes[0].items.filter(x => x.t).every((x, i, l) => l.every(y => x === y || x.lane !== y.lane || x.x2 <= y.x1 + .5 || y.x2 <= x.x1 + .5))'), 'bars never overlap');
    ok(await has(`[data-lane="${await lane('Cy')}"] .po-own`), 'days off are marked');
    ok((await text(`[data-lane="${await lane('Cy')}"]`)).includes('Available from'), 'free time is said');
    await shot('people-planner');
  });

  await test('planner: dragging to another person says what it does, then swaps only that person', async () => {
    await open('planner');
    const a = await lane('Ana'), c = await lane('Cy');
    const from = await at(`#pb-3-${a}`), to = [from[0], (await at(`[data-lane="${c}"]`))[1]];
    await drag(from, to, false); await sleep(500);
    const tip = await text('#tip'); ok(tip.includes('From Ana to Cy') && /Cy has time available|Cy: .* over/.test(tip), 'before dropping: ' + tip); ok(/The finish date stays the same|The finish date changes to/.test(tip), 'and the finish: ' + tip);
    await shot('people-drag');
    await mouse('mouseReleased', ...to); await sleep(100); await settle();
    ok(/\| Cy,Bo\[50%\] \|/.test(taskLine(3)), 'only Ana was swapped: ' + taskLine(3)); ok(!/snet/.test(taskLine(3)), 'the date is not touched');
    ok(await js('document.activeElement.id') === `pb-3-${c}`, 'the keyboard follows the bar');
    await letter('z', 2); ok(/\| Ana,Bo\[50%\] \|/.test(taskLine(3)), 'undone: ' + taskLine(3));
  });

  await test('planner: Esc stops a drag, and someone who already has the task is not added twice', async () => {
    await open('planner');
    const before = file(), a = await lane('Ana'), from = await at(`#pb-3-${a}`), to = [from[0], (await at(`[data-lane="${await lane('Cy')}"]`))[1]];
    await drag(from, to, false); await hit('Escape'); await mouse('mouseReleased', ...to); await sleep(60);
    ok(file() === before && await js('!plDrag'), 'nothing changed');
    await drag(from, [from[0], (await at(`[data-lane="${await lane('Bo')}"]`))[1]]);
    ok(file() === before && /already works/.test(await said()), 'said why: ' + await said());
  });

  await test('planner: from "Unassigned" to a person, with the capacity they have', async () => {
    await open('planner');
    const from = await at('#pb-6-n'); await drag(from, [from[0], (await at(`[data-lane="${await lane('Bo')}"]`))[1]]);
    ok(/\| Bo\[50%\] \|/.test(taskLine(6)), 'half time takes it half time: ' + taskLine(6)); ok(!(await has('.pl-n')), 'nothing left to give');
  });

  await test('planner: dragging along time moves the task, and asks about its links', async () => {
    await open('planner', PLAN);
    const c = await lane('Cy'), a = await at(`#pb-5-${c}`); await drag(a, [a[0] + 30 * 3, a[1]]);
    ok(/snet=2026-11-09/.test(taskLine(5)), 'three days later: ' + taskLine(5));
    const b = await at(`#pb-4-${await lane('Bo')}`), before = file(); await drag(b, [b[0] + 60, b[1]]);
    ok(await has('#choose') && (await text('#choose')).includes('Interviews'), 'a linked task asks'); ok(file() === before, 'nothing is pinned in silence');
    await hit('Escape'); ok(file() === before, 'and Esc leaves it');
  });

  await test('planner: click opens the details; the whole thing works with the keyboard', async () => {
    await open('planner');
    const a = await lane('Ana'), c = await lane('Cy');
    await click(`#pb-2-${a}`); ok(await js('primary') === 2 && !(await js('document.querySelector("#insp").hidden')) && await js('view') === 'resources', 'details open here');
    await js('inspOpen = false; render()'); await js(`document.querySelector('#pw-${a}').focus()`);
    await hit('ArrowRight'); ok(await js('document.activeElement.dataset.pb') === '1', 'first bar'); await hit('ArrowRight'); await hit('ArrowRight'); ok(await js('document.activeElement.dataset.pb') === '3', 'third bar');
    await hit('Enter'); ok(await js('primary') === 3 && await js('inspShown()'), 'Enter opens it');
    await js(`document.querySelector('#pb-3-${a}').focus()`); await letter('a');
    ok(await has('#menu') && (await text('#menu')).includes('Cy'), 'A: who to give it to'); ok(await js('document.activeElement.dataset.act') === 'ppl-give:Cy', 'the free person comes first: ' + await text('#menu'));
    await hit('Enter'); ok(/\| Cy,Bo\[50%\] \|/.test(taskLine(3)), 'given: ' + taskLine(3));
    ok(await js('document.activeElement.id') === `pb-3-${c}`, 'focus goes with it'); await hit('ArrowUp', 1); ok(await js('document.activeElement.id') === `pb-3-${c}`, 'Bo already has it');
    await js(`plPick({ dataset: { pb: '5', from: 'Cy' } }); render(); document.querySelector('#pb-5-${c}').focus()`);
    await hit('ArrowUp', 1); ok(/\| Bo \|/.test(taskLine(5)), 'Alt+Up gives it to the person above: ' + taskLine(5));
    await hit('ArrowRight', 1); ok(/snet=2026-11-09/.test(taskLine(5)), 'Alt+Right: the next working day: ' + taskLine(5));
  });

  await test('planner: O walks the over-booked stretches, and their list offers a way out', async () => {
    await open('planner', PLAN.replace(/^task 5.*\n/m, '')); await letter('o');
    ok(await js('document.activeElement.matches(".pr.over")'), 'on the crimson strip'); await hit('Enter');
    const m = await text('#menu'); ok(/too many/.test(m) && m.includes('Plans') && m.includes('Interviews'), m); ok(await has('#menu [data-act^="ppl-give:Cy"]'), 'suggests who is free');
    await waitFor(async () => /\d+h/.test(await text('#menu .pc-t b')), 'the hours of each task');
    await shot('people-cell'); await click('#menu [data-act="ppl-give:Cy"]'); ok(/Cy/.test(taskLine(2) + taskLine(3)), 'given to Cy');
  });

  await test('planner: zooming keeps the day in the middle; search and filter dim what does not match', async () => {
    await open('planner'); const mid = () => js('plKeep.day');
    await js('document.querySelector(".view.pl").scrollLeft = 900'); await sleep(80); const d = await mid(); await press('+', 'Equal', 187, 8); ok(Math.abs(await mid() - d) < 1.5, `${d} → ${await mid()}`);
    await js('search = "plans"; render()'); ok(await has('#pb-3-0.dim') && !(await has('#pb-2-0.dim')), 'dimmed'); ok(await count('.pl-l') === 1, 'only lanes with a match');
  });

  await test('planner: with a finger, resting on a bar drags it and moving scrolls', async () => {
    await open('planner', PLAN, { width: 390, height: 844 });
    await js(`document.querySelector('.view.pl').scrollLeft = 90`); await sleep(80);
    const c = await lane('Cy'), from = await at(`#pb-3-${await lane('Ana')}`), to = [from[0], (await at(`[data-lane="${c}"]`))[1]];
    const touch = (kind, p) => cdp('Input.dispatchTouchEvent', { type: kind, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] });
    await touch('touchStart', from); await waitFor(() => js('!!dragging?.on'), 'the bar that a resting finger picks up'); for (let i = 1; i <= 6; i++) { await touch('touchMove', [from[0], from[1] + (to[1] - from[1]) * i / 6]); await sleep(20); }
    ok(await js('!!plDrag'), 'dragging'); await touch('touchEnd'); await sleep(120); await settle(); ok(/\| Cy,Bo/.test(taskLine(3)), taskLine(3));
    ok(await js('document.documentElement.scrollWidth <= innerWidth'), 'no sideways overflow'); await shot('people-planner-phone');
  });

  await test('teams: people go under their team in every way of looking, and teams close', async () => {
    await open('planner', TEAMS);
    ok((await js('[...document.querySelectorAll(".pteam b")].map(b => b.textContent)')).join() === 'Eng,Back,Front,No team', 'nested teams');
    await click('.pteam'); ok(await count('.pl-l:not(.team)') === 1, 'closed'); await letter('o'); ok(await count('.pl-l:not(.team)') === 2 || await js('document.activeElement.matches(".pr.over")'), 'looking for the over-booked opens it');
    for (const m of ['load', 'list']) { await js(`store('peopleMode', '${m}'); render()`); ok(await count('.pteam') >= 2, m); }
    await js('act("ppl-group")'); ok(await count('.pteam') === 0, 'and without teams');
  });

  /* ---------- workload ---------- */
  await test('workload: hours against capacity, totals in words, and what fills a cell', async () => {
    await open('load');
    const v = await text('.g-say'); ok(/booked of .* available until .*: \d+%/.test(v) && /Over-booked: Ana|Ana is over-booked/.test(v), v);
    const cell = await text('#g-0-2'); ok(/48h\s*8h over|\d+h\s*\d+h over/.test(cell), cell);
    ok(await js('Math.abs(GD.rows.reduce((s, r) => s + total(r.v.m), 0) - D.work) < 1'), 'the cells add up to the work of the project');
    await click('#g-0-3'); ok((await text('#menu')).includes('Interviews'), await text('#menu')); await hit('Escape');
    await js('gridGo(0, 2)'); await hit('ArrowDown'); await hit('ArrowRight'); ok(await js('document.activeElement.id') === 'g-1-3', 'the arrows walk the table'); await hit('Enter'); ok(await has('#menu .pc'), 'Enter opens the cell'); await hit('Escape'); ok(await js('document.activeElement.id') === 'g-1-3', 'and Esc comes back');
    ok(/Bo · week of/.test(await js('document.activeElement.getAttribute("aria-label")')), 'read out loud'); await shot('people-workload');
  });

  /* ---------- list ---------- */
  await test('list: edited like a spreadsheet, with materials and costs on their own', async () => {
    await open('list');
    ok(await count('.k-work .lr [data-res=name]') === 3 && await count('.k-material .lr [data-res=name]') === 1 && await count('.k-cost .lr [data-res=name]') === 1, 'each in its group'); ok(!(await has('.k-cost [data-res=rate]')), 'costs have no rate');
    await click('[data-res="rate"][data-name="Ana"]'); await js('document.activeElement.select()'); await type('65'); await hit('Enter'); await settle();
    ok(/rate 65/.test(res('Ana')), res('Ana')); ok(await js('document.activeElement.dataset.name + document.activeElement.dataset.res') === 'Borate', 'Enter goes down');
    await press('d', 'KeyD', 68, 2); await settle(); ok(/rate 65/.test(res('Bo')), 'Ctrl+D fills down: ' + res('Bo'));
    await type('9'); await hit('Escape'); ok(await js('document.activeElement.value') === '65', 'Esc takes it back');
    await paste('[data-res="rate"][data-name="Ana"]', '10\t80%\n20\t100%'); await settle(); await sleep(80); ok(/rate 10 \| capacity 80/.test(res('Ana')) && /rate 20$/.test(res('Bo')), 'a pasted block: ' + res('Ana'));
    await shot('people-list');
  });

  await test('list: people are added by commas or by pasting a column, and never twice', async () => {
    await open('list');
    await click('#ppl-add-work'); await type('Dee, Eli , Ana'); await hit('Enter'); await settle(); await sleep(60);
    ok(res('Dee') && res('Eli') && file().split('\n').filter(l => l.startsWith('resource Ana')).length === 1, 'two new ones'); ok(/Already on the team: Ana/.test(await said()), await said()); ok(await js('document.activeElement.id') === 'ppl-add-work', 'ready for more');
    await paste('#ppl-add-work', 'Fay\t45\tfay@example.com\nGus\t30'); await settle(); await sleep(60); ok(/rate 45.*email fay@example\.com/.test(res('Fay')) && /rate 30/.test(res('Gus')), res('Fay'));
    await click('#ppl-add-material'); await type('Sand'); await hit('Enter'); await settle(); ok(/type material/.test(res('Sand')), res('Sand'));
  });

  await test('nobody yet: the empty page adds people, and names in tasks already count', async () => {
    await open('load', `project E\n${HEAD}task 1 | A | 2d |  |  | 0\n`);
    ok(await has('.pempty #ppl-first'), 'a place to type'); await click('#ppl-first'); await type('Ana, Bo'); await click('.pempty .btn.primary'); await settle(); await sleep(60);
    ok(res('Ana') && res('Bo'), file()); await open('planner', `project E\n${HEAD}task 1 | A | 2d |  | Zed | 0\n`); ok((await text('.pl-b')).includes('Zed'), 'typed in a task');
  });

  /* ---------- a person's page ---------- */
  await test("a person's page: tasks, days off by clicking and dragging, and renaming", async () => {
    await open('list'); await click('.lwho[data-name="Ana"]');
    ok((await text('#dlg')).includes('Interviews') && (await text('#dlg')).includes('over-booked on 4 days'), 'tasks and hours');
    const day = iso => js(`Math.round((Date.parse('${iso}T00:00:00Z') - START) / 864e5)`), a = await day('2026-11-24'), b = await day('2026-11-26');
    await js(`document.querySelector('[data-pday="${a}"]').scrollIntoView({ block: 'center' })`); await sleep(40);
    await drag(await at(`[data-pday="${a}"]`), await at(`[data-pday="${b}"]`)); ok(/off 2026-11-24\.\.2026-11-26/.test(res('Ana')), 'three days: ' + res('Ana'));
    await click(`[data-pday="${a + 1}"]`); ok(/off 2026-11-24, 2026-11-26/.test(res('Ana')), 'one of them works again: ' + res('Ana'));
    await js(`document.querySelector('[data-pday="${b}"]').focus()`); await hit('ArrowRight'); await press(' ', 'Space', 32); ok(/2026-11-26\.\.2026-11-27/.test(res('Ana')), 'with the keyboard: ' + res('Ana'));
    await shot('people-page');
    await js('document.querySelector("#dlg [data-pp=name]").focus(); document.activeElement.select()'); await type('Anabel'); await hit('Enter'); await settle(); await sleep(60);
    ok(res('Anabel') && /Anabel/.test(taskLine(2)) && (await text('#dlg-title')) === 'Anabel', 'renamed everywhere, and the page stays: ' + await text('#dlg-title'));
    await click('#dlg [data-act="pp-task"]'); ok(!(await js('document.querySelector("#dlg").open')) && await js('inspShown()'), 'a task opens its details');
  });

  /* ---------- a shared team ---------- */
  await test('shared team: the load of other projects says where it comes from', async () => {
    await open('planner'); const dir = path.dirname(await js('D.path')), team = path.join(dir, 'Team.plan'), other = path.join(dir, 'Warehouse.plan');
    fs.writeFileSync(team, `project Team\n${HEAD}resource Ana | rate 50\nresource Bo | rate 40\n`); fs.writeFileSync(other, `project Warehouse\n${HEAD}pool Team.plan\ntask 1 | Shelves | 2d |  | Bo | 0 | snet=2026-11-09\n`);
    try {
      await replaceProject(`project Hall\n${HEAD}pool Team.plan\ntask 1 | Plans | 3d |  | Bo | 0 | snet=2026-11-09\n`); await sleep(60);
      ok(/16h in Warehouse/.test(await text('.plb.other')), 'planner: ' + await text('.pl-b')); await shot('people-pool');
      await js('store("peopleMode", "load"); render()'); await click(`#g-${await js('GD.rows.findIndex(r => r.r?.name === "Bo")')}-3`); ok(/Warehouse/.test(await text('#menu .away')) && /16h/.test(await text('#menu .away')), 'workload: ' + await text('#menu')); await hit('Escape');
      await js('openDialog("reshours", "Bo")'); ok((await text('#dlg')).includes('Warehouse') && await has('.pp-lock [data-act="open-file"]') && await js('document.querySelector("#dlg [data-res=rate]").matches(":disabled")'), 'the page: read only here'); await js('closeDialog()');
      await js('sel = new Set([1]); primary = 1; inspOpen = true; setView("gantt")'); ok(/also in Warehouse/.test(await text('.asg')), 'details: ' + await text('.asg'));
    } finally { fs.unlinkSync(team); fs.unlinkSync(other); }
  });

  /* ---------- usage ---------- */
  await test('usage: totals add up in hours, cost and percent, and people open into tasks', async () => {
    await usage(); const rowOf = n => js(`GD.rows.find(r => r.name === '${n}' && r.kind === 'person')`);
    ok(await js('Math.abs(total(GD.foot.v) - D.work) < 1'), 'hours of the project'); ok(await count('.g-r.task') === 6, 'tasks under their people');
    await js('act("use-all")'); ok(await count('.g-r.task') === 0 && await rowOf('Ana'), 'all closed');
    await click('[data-act="use-what"][data-v="cost"]'); ok(await js('Math.abs(total(GD.foot.v) - D.cost) < 1'), 'the cost of the project: ' + await js('[total(GD.foot.v), D.cost].join()')); ok(await js('D.loads.every(l => Math.abs(total(GD.rows.find(r => r.name === l.name).v) - l.cost) < 1)'), 'and of each person'); ok((await text('.g-b')).includes('Materials and fixed costs'), 'materials apart');
    await click('[data-act="use-what"][data-v="pct"]'); ok(/\d+%/.test(await text('#g-0-2')), await text('#g-0-2'));
    for (const u of ['day', 'month', 'quarter']) { await click(`[data-act="usage-period"][data-v="${u}"]`); ok(await count('.g-h .g-x > div') >= 1, u); }
    await js('act("lang:es")'); ok((await text('.view.g')).includes('trimestre'), 'Spanish'); await js('act("lang:en")');
  });

  await test('usage: copied for a spreadsheet, saved as CSV, and walked with the keyboard', async () => {
    await usage(); await js('gridGo(0, 2)'); await hit('ArrowDown'); ok(await js('document.activeElement.id') === 'g-1-2', 'arrows');
    const tsv = await js(`(() => { const d = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true })); return d.getData('text/plain'); })()`), rows = tsv.split('\n').map(r => r.split('\t'));
    ok(rows[0][0] === 'Name' && rows.every(r => r.length === rows[0].length) && rows.at(-1)[0] === 'Everyone', tsv.slice(0, 200));
    const csv = await js(`(async () => { const was = URL.createObjectURL; let b; URL.createObjectURL = x => { b = x; return was.call(URL, x); }; HTMLAnchorElement.prototype.click = function () { window.__file = this.download; }; act('use-csv'); URL.createObjectURL = was; delete HTMLAnchorElement.prototype.click; return b.text(); })()`);
    ok(/Name,Total,2026-11-02/.test(csv) && /usage\.csv$/.test(await js('window.__file')), csv.slice(0, 120)); await hit('Enter'); ok(await has('#menu .pc'), 'Enter: what fills it'); await shot('people-usage');
  });

  await test('usage: by task and as a chart', async () => {
    await usage(PLAN, { usageMode: 'task' }); ok(await count('.g-r.task') === 6, 'tasks with hours, also the one nobody has'); ok(await js('Math.abs(total(GD.foot.v) - D.work - 1440) < 1') && (await text('.g-say')).includes('24h of it still unassigned'), 'the total says what nobody has');
    await click('[data-act="usage-mode"][data-v="chart"]'); ok(await count('.usage.chart .bx .m') > 2 && await has('.gc.over .m'), 'bars'); await shot('people-chart');
  });

  /* ---------- the people of a task ---------- */
  await test('details: units, hours and spread in words, and who is free on those dates', async () => {
    await fresh({ width: 1440, height: 900 }); await replaceProject(PLAN); await js('sel = new Set([4]); primary = 4; inspOpen = true; setView("gantt")'); await sleep(60);
    const v = await text('[data-section=people]'); ok(/half time · 8h · evenly/.test(v) && /4 cans × \$20 = \$80/.test(v) && /Expense of this task/.test(v), v);
    ok(/Cy\s*available/.test(await text('.sug')), 'free people first: ' + await text('.sug')); await click('.asg-m'); ok(await has('[data-insp=who-contour]'), 'the rest opens');
    await js('document.querySelector(".sug").scrollIntoView({ block: "center" })'); await sleep(40); await click('.sug [data-act="ppl-give:Cy"]'); ok(/Cy/.test(taskLine(4)), taskLine(4));
    await js('sel = new Set([6]); primary = 6; render(); act("who-add")'); ok(await js('document.activeElement.id') === 'who-new', 'Assign goes to the field'); await type('Bo'); await hit('Enter'); await settle(); ok(/\| Bo\[50%\] \|/.test(taskLine(6)), taskLine(6));
    await js('document.querySelector("[data-section=people]").scrollIntoView()'); await shot('people-details');
  });

  /* ---------- everywhere ---------- */
  await test('every way of looking fits 1440, 1024 and 390 in both languages, without holes in the texts', async () => {
    for (const [w, h] of [[1440, 900], [1024, 768], [390, 844]]) for (const lang of ['en', 'es']) {
      await fresh({ width: w, height: h, settings: { lang } }); await replaceProject(PLAN);
      for (const m of ['planner', 'load', 'list', 'rbs']) {
        await js(`store('peopleMode', '${m}'); setView('resources')`); await sleep(40); const v = await text('#main');
        ok(!/\{\d\}|undefined|NaN/.test(v), `${m} ${lang}: ${v.match(/.{0,30}(\{\d\}|undefined|NaN).{0,30}/)?.[0]}`); ok(await js('document.documentElement.scrollWidth <= innerWidth'), `${m} ${w}: overflows`);
        ok(await js('document.querySelector("#toolbar").scrollWidth <= document.querySelector("#toolbar").clientWidth'), `${m} ${lang} ${w}: the toolbar fits`);
        const lost = await js(`[...document.querySelectorAll('#toolbar [data-act]')].filter(b => ![...REG.commands.keys()].some(k => k === b.dataset.act || k.split(':')[0] === b.dataset.act)).map(b => b.dataset.act)`); ok(!lost.filter(a => !['scale', 'people-mode', 'usage-period', 'use-what'].includes(a)).length, 'without a command: ' + lost);
      }
    }
  });

  await test('names, buttons and cells can be read by a screen reader', async () => {
    for (const m of ['planner', 'load', 'list']) {
      await open(m); const bad = await js(`[...document.querySelectorAll('#main button, #main input, #main select, #main [role=button]')].filter(e => !(e.getAttribute('aria-label') || e.labels?.length || e.textContent.trim())).map(e => e.outerHTML.slice(0, 120))`); ok(!bad.length, m + ': ' + bad[0]);
      if (m !== 'list') ok(await js('document.querySelectorAll("#main [tabindex=\\"0\\"]").length') === 1, m + ': one stop for Tab');
    }
  });

  await test('2,000 tasks and 200 people draw fast and only what is in sight', async () => {
    let plan = `project Big\n${HEAD}`; for (let i = 0; i < 200; i++) plan += `resource P${i} | rate 10 | group T${i % 8}\n`; for (let i = 1; i <= 2000; i++) plan += `task ${i} | Task ${i} | ${1 + i % 5}d |  | P${i * 7 % 200} | 0 | snet=${new Date(Date.UTC(2026, 10, 2 + i % 90)).toISOString().slice(0, 10)}\n`;
    await open('planner', plan); const seen = [];
    for (const m of ['planner', 'load', 'list']) {
      await js(`store('peopleMode', '${m}'); render()`);
      const r = await js(`(() => { const a = []; for (let i = 0; i < 9; i++) { const t = performance.now(); render(); a.push(performance.now() - t); } return [Math.min(...a), document.querySelectorAll('#main *').length]; })()`); seen.push(`${m} ${r[0].toFixed(0)} ms`); ok(r[0] < 50 * (process.env.CI ? 3 : 1), `${m}: ${r[0]} ms`); ok(r[1] < 4000, `${m}: ${r[1]} elements`);
    }
    await js(`store('peopleMode', 'planner'); render(); document.querySelector('.view.pl').scrollTop = 1e6`); await waitFor(() => js('[...document.querySelectorAll(".pl-l")].some(l => +l.dataset.lane === PL.lanes.length - 1)'), 'the last person, drawn after scrolling (' + seen.join(', ') + ')');
    await js('store("peopleMode", "list"); render()'); await js('document.querySelector(".view.pp").scrollTop = 4000'); await waitFor(() => js('[...document.querySelectorAll(".k-work .lr")].some(l => !l.dataset.wait && l.getBoundingClientRect().top > 300 && l.getBoundingClientRect().top < 600)'), 'the list too'); ok(await count('.k-work [data-res=name]') < 80, 'and only what is in sight');
  });

  await test('people and usage print whole', async () => {
    await fresh({ width: 1440, height: 900 }); await replaceProject(PLAN); await waitFor(() => js('needUsage()'), 'usage');
    for (const m of ['planner', 'load', 'list']) { await js(`store('peopleMode', '${m}')`); ok(await js('people().includes("Ana") && people().includes("Cy") && !people().includes("data-wait")'), m); } ok(await js('usageView().includes("Interviews")'), 'usage');
  });
};
