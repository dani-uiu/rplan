// Overview, Board and Calendar, with real mouse, touch and keyboard events.
const PLAN = `project House
start 2026-03-02
status 2026-03-11
week Mon-Fri 08:00-12:00 13:00-17:00
week Sat,Sun off
holiday 2026-03-19 Saint Joseph
resource Ana | rate 50
resource Bo | rate 40
field Stage | code | Idea, Ready
# id | name | duration | predecessors | resources | % done | attributes
task 10 | Design |  |  |  | 0
  task 1 | Brief | 2d |  | Ana | 100
  task 2 | Drawings | 5d | 1 | Bo | 20
task 11 | Build |  |  |  | 0
  task 3 | Frame | 3d | 2 | Ana | 0
  task 4 | Paint | 2d | 3 |  | 0
task 5 | Handover | 0 | 4 |  | 0 | deadline=2026-03-18
task 6 | Garden | 2d |  | Bo | 0 | snet=2026-03-24
task 7 | Order tiles | 1d |  |  | 0 | snet=2026-03-16
`;
const head = 'week Mon-Fri 08:00-12:00 13:00-17:00\nweek Sat,Sun off\n';

export default async t => {
  const { test, ok, js, key, rect, mouse, cdp, waitFor, sleep, settle, shot, file, taskLine, fresh, size, replaceProject } = t;
  const press = async (k, code, vk, mod = 0) => { await key(k, code, vk, mod); await sleep(40); await settle(); };
  const NAMED = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PageUp: 33, PageDown: 34, Home: 36, End: 35, Escape: 27, Enter: 13 };
  const hit = (k, mod) => press(k, k, NAMED[k], mod), letter = (c, mod) => press(c, 'Key' + c.toUpperCase(), c.toUpperCase().charCodeAt(0), mod);
  const click = async sel => { const r = await rect(sel), x = r.x + r.w / 2, y = r.y + r.h / 2; await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await sleep(50); await settle(); };
  const type = async text => { await cdp('Input.insertText', { text }); await sleep(20); };
  const q = sel => `document.querySelector(${JSON.stringify(sel)})`, has = sel => js(`!!${q(sel)}`), text = sel => js(`${q(sel)}?.innerText || ''`);
  const said = () => js('document.querySelector("#toasts").innerText'), quiet = () => js('document.querySelectorAll(".toast").forEach(x => x.remove())');
  const at = async (sel, fx = .5, fy = .5) => { const r = await js(`(() => { const r = ${q(sel)}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`); return [r.x + r.w * fx, r.y + r.h * fy]; };
  const drag = async (a, b, drop = true) => { await mouse('mouseMoved', ...a); await mouse('mousePressed', ...a); for (let i = 1; i <= 8; i++) await mouse('mouseMoved', a[0] + (b[0] - a[0]) * i / 8, a[1] + (b[1] - a[1]) * i / 8); if (drop) { await mouse('mouseReleased', ...b); await sleep(60); await settle(); } };
  const choose = async id => { await waitFor(() => has('#choose'), 'the question'); await click(`#choose [data-choose="${id}"]`); await sleep(60); await settle(); };
  // The overview's answers (risk, health…) arrive after it is drawn and push the rest down: a click waits for them.
  const open = async (v, plan = PLAN, o = {}) => { await fresh(o); await replaceProject(plan); await js(`setView(${JSON.stringify(v)})`); await sleep(60); await waitFor(() => js('[...QA.values()].every(a => a.state !== "wait")'), 'the answers of the page', 15000); };
  const undo = async () => { const now = file(); await letter('z', 2); await waitFor(() => file() !== now, 'the undo'); await settle(); };
  const day = iso => js(`Math.round((Date.parse('${iso}T00:00:00Z') - START) / 864e5)`);
  const col = id => js(`+(document.querySelector('.bcard[data-node="${id}"]')?.dataset.col ?? -1)`);

  /* ---------- overview ---------- */
  await test('views come in order, the first one stays the Gantt and the last used is remembered', async () => {
    await fresh();
    ok(await js('view') === 'gantt', 'a new person sees the Gantt');
    const tabs = await js('[...document.querySelectorAll("#tabs button[data-v]")].map(b => b.dataset.v).join()');
    ok(tabs.startsWith('overview,gantt,board,calendar,resources'), tabs);
    await letter('g'); await letter('o'); ok(await has('.view.ov'), 'G O'); await letter('g'); await letter('b'); ok(await has('.view.bd'), 'G B'); await letter('g'); await letter('c'); ok(await has('.view.cv'), 'G C');
    ok(await js('localStorage.getItem("rplan.view")') === 'calendar', 'remembered');
  });

  await test('overview: the verdict says how late, and what holds it up', async () => {
    await open('overview'); await waitFor(async () => /The main cause is/.test(await text('.ov-verdict')), 'what holds it up');
    const v = await text('.ov-verdict');
    ok(/“Handover” finishes .*Mar 25, 4 working days after its deadline\./.test(v), v); // Mar 19 is a holiday
    ok(/The main cause is “Drawings”: it is critical and 4 days behind\./.test(v), v);
    ok(await has('[data-card=attention] [data-task="5"]') && (await text('[data-card=attention]')).includes('“Order tiles” starts Mon, Mar 16 and nobody is assigned'), 'what needs me: ' + await text('[data-card=attention]'));
    await shot('overview');
  });

  await test('overview: every situation has a sentence, in English and Spanish', async () => {
    const p = (extra, tasks) => `project P\nstart 2026-03-02\n${extra}${head}${tasks}`, seen = {};
    const cases = {
      onTime: [p('status 2026-02-27\n', 'task 1 | A | 5d |  |  | 0 | deadline=2026-03-10\n'), /meets its deadlines, with 2 working days to spare/, /cumple sus fechas límite, con 2 días laborables de anticipación/],
      oneDay: [p('status 2026-02-27\n', 'task 1 | A | 5d |  |  | 0 | deadline=2026-03-05\n'), /“A” finishes .*, 1 working day after its deadline/, /1 día laborable después de su fecha límite/],
      noReference: [p('status 2026-02-27\n', 'task 1 | A | 5d |  |  | 0\n'), /no deadline or baseline yet/, /Todavía no hay una fecha límite/],
      notStarted: [p('status 2026-02-27\n', 'task 1 | A | 5d |  |  | 0 | snet=2026-03-09\n'), /Work starts .*, in 6 working days/, /dentro de 6 días laborables/],
      finished: [p('', 'task 1 | A | 5d |  |  | 100\ntask 2 | B | 1d | 1 |  | 100\n'), /The project finished .*All 2 tasks are done/s, /El proyecto terminó el .*Las 2 tareas están terminadas/s],
      stale: [p('', 'task 1 | A | 5d |  |  | 50\n'), /but 1 task isn't finished/, /queda 1 tarea sin terminar/],
      baseline: [p('status 2026-02-27\n', 'task 1 | A | 5d |  |  | 0 | base=2026-03-02T08:00/2026-03-05T17:00/0/0\n'), /1 working day later than the baseline/, /1 día laborable después de la línea base/],
      empty: [p('', ''), /Add tasks to the plan/, /Agrega tareas al plan/],
    };
    for (const [name, [plan, en, es]] of Object.entries(cases)) for (const [lang, want] of [['en', en], ['es', es]]) {
      await js(`act("lang:${lang}")`); await replaceProject(plan); await js('setView("overview")'); await sleep(30);
      seen[name] = await js('document.querySelector(".ov-verdict,.ov-empty").innerText'); ok(want.test(seen[name]), `${name} ${lang}: ${seen[name]}`);
      ok(!/\{\d\}|undefined|NaN/.test(await text('.view.ov')), `${name} ${lang}: a hole in the text`);
    }
    await js('act("lang:en")');
  });

  await test('overview: a past plan offers to set the status date, and that moves the finish', async () => {
    await open('overview', `project P\nstart 2026-03-02\n${head}task 1 | A | 5d |  |  | 50\n`);
    await click('.ov-verdict [data-act="status-today"]');
    ok(/^status \d{4}-/m.test(file()), 'status date written'); ok(!/isn't finished/.test(await text('.ov-verdict')), 'the verdict is updated: ' + await text('.ov-verdict'));
  });

  await test('overview: problems open the right place and offer their fix', async () => {
    await open('overview');
    await click('[data-card=attention] [data-act="ov-assign"]');
    await waitFor(() => js('inspOpen && primary === 7 && document.activeElement.dataset.act === "who-add"'), 'the task with the cursor in its people');
    await click('.ov-weeks [data-task="2"]');
    ok(await js('primary === 2 && view') === 'overview', 'an event of the week opens its task without leaving the page');
    await click('.ov-track[data-task="11"]'); ok(await js('view === "gantt" && primary') === 11, 'a bar goes to the Gantt');;
  });

  await test('overview: the curve reads with the mouse, with the keyboard and as a table', async () => {
    await open('overview');
    const r = await rect('#ov-curve'); await mouse('mouseMoved', r.x + r.w / 2, r.y + r.h / 2); await sleep(60);
    ok(/Planned\s*\d+%/.test(await text('#tip')), 'tooltip: ' + await text('#tip'));
    await js('document.querySelector("#ov-curve").focus()'); await hit('Home'); await hit('ArrowRight');
    ok(/Mar 3.*Planned \d+%/.test(await js('document.querySelector("#ov-curve").getAttribute("aria-label")')), 'keyboard');
    ok(await js('[...document.querySelectorAll(".ov-table tr")].length') > 5, 'table');
    ok(await js('Math.abs(ovC.done.findLast(v => v != null) - D.progress) < .01 && ovC.planned.at(-1) > 99.9 && ovC.planned.every((v, i, a) => !i || v >= a[i - 1])'), 'ends at the reported progress; planned only grows');
    await js('document.querySelector("#ovh-0-0").focus()'); await hit('ArrowRight'); ok(await js('document.activeElement.id') === 'ovh-0-1', 'heat strip with arrows');
  });

  await test('overview: other files can add a card, and a broken one does not take the page down', async () => {
    await open('overview');
    await js(`registerOverviewCard({ id: 'risk', order: 22, size: 'side', title: () => 'Risk', render: () => '<p id="rk">70%</p>', mounted: el => { el.dataset.up = 1; } }); render()`);
    ok(await js('document.querySelector("[data-card=risk]").dataset.up === "1" && document.querySelector("[data-card=attention]").nextElementSibling.dataset.card === "risk"'), 'sits next to what needs attention');
    await js('OV_CARDS.delete("risk"); render()');
  });

  await test('overview: prints from the dark theme on white paper', async () => {
    await open('overview', PLAN, { settings: { theme: 'dark' } });
    await js('dispatchEvent(new Event("beforeprint"))'); ok(await js('document.documentElement.dataset.theme') === 'light' && await js('view') === 'overview', 'light while printing');
    await js('dispatchEvent(new Event("afterprint"))'); ok(await js('document.documentElement.dataset.theme') === 'dark', 'and dark again');
  });

  /* ---------- board ---------- */
  await test('board: dragging to In progress and Done writes the actual dates, and Undo brings them back', async () => {
    await open('board');
    ok(await col(3) === 0 && await col(2) === 1 && await col(1) === 2, 'columns by status');
    await shot('board');
    const before = file();
    await drag(await at('.bcard[data-node="6"] .t b'), await at('.bd-col[data-col="1"]', .5, .6));
    ok((await text('#choose')).includes('Mar 11'), 'asks which day, as the status date is not today');
    await choose('status');
    ok(await col(6) === 1 && /as=2026-03-11/.test(taskLine(6)), 'started: ' + taskLine(6));
    ok(await js('document.activeElement.dataset.node') === '6', 'the keyboard follows the card');
    await drag(await at('.bcard[data-node="6"] .t b'), await at('.bd-col[data-col="2"]', .5, .6));
    ok(!(await has('#choose')) && await col(6) === 2 && /\| 100 \|.*af=2026-03-11/.test(taskLine(6)), 'finished, without asking again: ' + taskLine(6));
    await drag(await at('.bcard[data-node="6"] .t b'), await at('.bd-col[data-col="0"]', .5, .6));
    ok(await col(6) === 0 && !/as=|af=/.test(taskLine(6)) && /\| 0 \|/.test(taskLine(6)), 'cleared: ' + taskLine(6));
    await undo(); await undo(); await undo(); ok(taskLine(6) === before.split('\n').find(l => l.startsWith('task 6 ')), 'three undos: ' + taskLine(6));
  });

  await test('board: Esc stops a drag; a click selects and a double click opens the details', async () => {
    await open('board'); const before = file();
    await drag(await at('.bcard[data-node="6"] .t b'), await at('.bd-col[data-col="1"]', .5, .6), false);
    ok(await has('.bcard.ghost') && await has('.bd-col.over'), 'shows where it goes');
    await hit('Escape'); await mouse('mouseReleased', 700, 600); await sleep(60);
    ok(!(await has('.bcard.ghost')) && !(await has('#choose')) && file() === before, 'nothing changed');
    await click('.bcard[data-node="3"] .t b'); ok(await js('primary') === 3 && await has('.bcard.sel[data-node="3"]'), 'selected');
  });

  await test('board: arrows walk the cards, Alt+arrows and the menu move them', async () => {
    await open('board'); await js('asOfSaid = `${D.path}|${D.status}`');
    await hit('ArrowDown'); const a = await js('document.activeElement.id'); await hit('ArrowDown'); ok(a && await js('document.activeElement.id') !== a, 'down');
    await hit('ArrowRight'); ok(await js('document.activeElement.dataset.col') === '1', 'right');
    await js('bdFocus(6)'); await hit('ArrowRight', 1); ok(await col(6) === 1, 'Alt+right starts it: ' + await said());
    await letter('m'); ok(await has('#menu [data-act="board-to:2"]'), 'M opens Move to'); await js('document.querySelector("#menu [data-act=\\"board-to:2\\"]").focus()'); await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await sleep(80); await settle();
    ok(await col(6) === 2, 'moved from the menu');
    await js('bdFocus(5)'); await hit('ArrowRight', 1); ok(/milestone/.test(await said()) && await col(5) === 0, 'a milestone is done or not');
  });

  await test('board: person, phase, critical and field columns do what they say', async () => {
    await open('board'); await click('#toolbar [data-menu="board-by"]'); await click('#menu [data-act="board-by:person"]');
    ok(await js('localStorage.getItem("rplan.boardBy")') === 'person' && await col(4) === 2, 'unassigned column');
    await drag(await at('.bcard[data-node="4"] .t b'), await at('.bd-col[data-col="0"]', .5, .8)); ok(/\| Ana \|/.test(taskLine(4)), 'assigned: ' + taskLine(4));
    await drag(await at('.bcard[data-node="4"] .t b'), await at('.bd-col[data-col="1"]', .5, .8)); ok(/\| Bo \|/.test(taskLine(4)) && /\| 2d \|/.test(taskLine(4)), 'reassigned: ' + taskLine(4));
    await js('act("board-by:phase")'); await drag(await at('.bcard[data-node="6"] .t b'), await at('.bd-col[data-col="1"]', .5, .8));
    ok(/^  task 6 /m.test(file()) && file().indexOf('task 6 ') < file().indexOf('task 5 '), 'inside Build');
    await quiet(); await js('act("board-by:critical")'); const before = file(); await drag(await at('.bcard[data-node="7"] .t b'), await at('.bd-col[data-col="0"]', .5, .8)); ok(file() === before && /is calculated from/.test(await said()), 'critical explains itself');
    await js('act("board-by:x:Stage")'); ok(await js('B.cols.length') === 3, 'a column per value and one for none');
    await drag(await at('.bcard[data-node="6"] .t b'), await at('.bd-col[data-col="1"]', .5, .8)); ok(/x:Stage=Ready/.test(taskLine(6)), 'field: ' + taskLine(6));
    await undo(); ok(!/x:Stage/.test(taskLine(6)), 'undo');
  });

  await test('board: add cards in a row, lanes, filter and search', async () => {
    await open('board'); await click('#bd-add-0'); await type('Fence'); await hit('Enter'); await sleep(80); await settle();
    ok(/task 12 \| Fence \| 1d .*snet=2026-03-11/.test(file()) && await js('document.activeElement.id') === 'bd-new', 'added, ready for another: ' + taskLine(12));
    await hit('Escape'); ok(!(await has('#bd-new')) && await js('document.activeElement.id') === 'bd-add-0', 'Esc closes the field');
    await click('#toolbar [data-act="board-lanes"]'); ok(await js('document.querySelectorAll(".bd-lane").length') === 3, 'a lane per phase and one without'); await shot('board-lanes');
    await js('act("board-lanes"); act("filter:person:Ana")'); ok(await js('B.shown') === 2, 'the filter of the Gantt'); await js('act("clear-filters")');
    await letter('f', 2); await waitFor(() => js('document.activeElement.id === "q"'), 'the search box'); await type('paint'); await waitFor(() => js('B.shown === 1'), 'the card searched for'); ok(await js('view') === 'board', 'searching stays on the board'); await js('act("clear-filters")');
  });

  /* ---------- calendar ---------- */
  await test('calendar: opens on the status date with tasks, milestones, deadlines and days off', async () => {
    await open('calendar');
    ok((await text('.cv-t')) === 'March 2026', await text('.cv-t'));
    ok(await has('.cv-b[data-node="3"].c') && await has('.cv-p[data-node="5"] .dia') && await has('.cv-p.due.late[data-node="5"]'), 'bars, milestone and deadline');
    const h = await day('2026-03-19'); ok((await text(`#cd-${h}`)).includes('Saint Joseph') && await has(`#cd-${h}.off.hol`), 'holiday');
    ok(await js(`[...document.querySelectorAll('.cv-w')].every(w => { const b = [...w.querySelectorAll('.cv-b,.cv-p')].map(x => x.getBoundingClientRect()); return b.every((r, i) => b.every((s, j) => i >= j || r.right <= s.left + 1 || s.right <= r.left + 1 || r.bottom <= s.top + 1 || s.bottom <= r.top + 1)); })`), 'nothing overlaps');
    await shot('calendar');
  });

  await test('calendar: dragging a free task sets its date; its right edge changes the duration', async () => {
    await open('calendar'); const d = await day('2026-03-26');
    await drag(await at('.cv-b[data-node="6"]', .2), await at(`#cd-${d}`, .3, .8)); ok(!(await has('#choose')) && /snet=2026-03-26/.test(taskLine(6)), 'moved: ' + taskLine(6));
    const [x, y] = await at(`#cd-${d + 5}`, .5, .8), r = await at('.cv-b[data-node="6"]', 1, .5);
    ok(await js(`fDay(task(6))`) === d + 1, 'Thursday and Friday'); await drag([r[0] - 3, r[1]], [x, y]);
    ok(/\| 4d \|/.test(taskLine(6)), 'stretched to Tuesday, without the weekend: ' + taskLine(6));
    await undo(); await undo(); ok(/snet=2026-03-24/.test(taskLine(6)) && /\| 2d \|/.test(taskLine(6)), 'undo');
  });

  await test('calendar: a linked task asks: keep the link with lag, pin the date, or leave it', async () => {
    await open('calendar'); const before = file(), s = await js('sDay(task(4))'), to = await day('2026-03-26');
    const go = async () => drag(await at('.cv-b[data-node="4"]', .1), await at(`#cd-${to}`, .3, .8));
    await go(); ok(/It waits for “Frame”/.test(await text('#choose')), 'says why: ' + await text('#choose')); await shot('move-question');
    ok(await js('document.activeElement.dataset.choose') === 'lag', 'keeping the link comes first'); await hit('Escape'); ok(file() === before && !(await has('#choose')), 'Esc leaves it');
    await go(); await choose('lag'); ok(await js('sDay(task(4))') === to && /\| 3\+\d+d \|/.test(taskLine(4)) && !/snet/.test(taskLine(4)), 'lag: ' + taskLine(4));
    await undo(); await go(); await choose('date'); ok(await js('sDay(task(4))') === to && /snet=2026-03-26/.test(taskLine(4)) && /\| 3 \|/.test(taskLine(4)), 'pinned: ' + taskLine(4));
    await undo(); ok(await js('sDay(task(4))') === s, 'undo');
    await js(`moveTask(4, sDay(task(3)) * 1440, { x: 400, y: 300 }), 0`); await waitFor(() => has('#choose [data-choose="cut"]'), 'the question for earlier dates');
    await choose('cut'); ok(await js('sDay(task(4)) === sDay(task(3))') && !/\| 3 \|/.test(taskLine(4)), 'without its link: ' + taskLine(4));
  });

  await test('calendar: click a day to add a task; walk the days with the keyboard', async () => {
    await open('calendar'); const d = await day('2026-03-31'); await click(`#cd-${d}`); ok(await js('document.activeElement.id') === 'cd-new', 'the field opens');
    await type('Clean up'); await hit('Enter'); await sleep(80); await settle(); ok(/Clean up \| 1d .*snet=2026-03-31/.test(file()), 'added: ' + taskLine(12)); ok(await js('document.activeElement.id') === `cd-${d}`, 'back on the day');
    await hit('ArrowLeft'); ok(await js('document.activeElement.id') === `cd-${d - 1}`, 'left'); await hit('ArrowUp'); ok(await js('document.activeElement.id') === `cd-${d - 8}`, 'up');
    await hit('Enter'); ok((await text('#menu')).includes('Mon, Mar 23') && await has('#menu [data-act="cal-open"][data-task="3"]'), 'Enter lists the day: ' + await text('#menu')); await hit('Escape'); ok(await js('document.activeElement.id') === `cd-${d - 8}`, 'and gives the focus back');
    await hit('PageDown'); ok(await text('.cv-t') === 'April 2026', 'next month'); await hit('PageUp'); await letter('t'); ok(await js('calAt === todayOff()'), 'T goes to today');
    await js('act("cal-go:plan")'); await click('.cv-b[data-node="6"]'); await hit('ArrowRight', 1); ok(/snet=2026-03-25/.test(taskLine(6)), 'Alt+right moves the selected task: ' + taskLine(6)); await hit('ArrowRight', 9); ok(/\| 3d \|/.test(taskLine(6)), 'Alt+Shift+right makes it longer: ' + taskLine(6));
  });

  await test('calendar: a full day says "+n more" and opens the list; week view shows everything', async () => {
    const many = `project M\nstart 2026-03-02\nstatus 2026-03-02\n${head}` + Array.from({ length: 15 }, (_, i) => `task ${i + 1} | Job ${i + 1} | 1d |  |  | 0\n`).join('');
    await open('calendar', many); const m = await text('.cv-more'); ok(/^\+\d+ more$/.test(m), m); const drawn = await js('document.querySelectorAll(".cv-b").length'); ok(drawn + +m.match(/\d+/)[0] === 15, `${drawn} and ${m}`);
    await click('.cv-more'); ok(await js('document.querySelectorAll("#menu [data-act=cal-open]").length') === 15, 'the whole day'); await hit('Escape');
    await click('#toolbar [data-act="cal-mode"][data-v="week"]'); ok(await js('document.querySelectorAll(".cv-w").length === 1 && document.querySelectorAll(".cv-b").length') === 15 && !(await has('.cv-more')), 'a week');
  });

  await test('calendar: the week starts where the language says', async () => {
    await open('calendar'); ok(await js('LANG === "en" && [0, 1].includes(weekFirst())'), 'en'); await js('act("lang:es")'); await sleep(60);
    ok(/^(lunes|domingo)/i.test(await text('.cv-wd')) && /marzo/i.test(await text('.cv-t')), await text('.cv-wd')); await js('act("lang:en")');
  });

  /* ---------- all three ---------- */
  await test('edits from outside and in the panel keep the scroll and the focus', async () => {
    const long = `project L\nstart 2026-03-02\nstatus 2026-03-02\n${head}` + Array.from({ length: 60 }, (_, i) => `task ${i + 1} | Job ${i + 1} | 1d | ${i || ''} |  | 0\n`).join('');
    await open('board', long); await js('bdFocus(30)'); const y = await js('document.querySelector(".view.bd").scrollTop'); ok(y > 500, 'scrolled ' + y);
    await js('commit(m => { mt(m, 30).name = "Renamed"; }, "x")'); await settle(); ok(await js('document.querySelector(".view.bd").scrollTop') === y && await js('document.activeElement.dataset.node') === '30', 'board');
    await js('setView("overview"); document.querySelector(".view.ov").scrollTop = 300; document.querySelector("#ov-curve").focus({ preventScroll: true })'); const oy = await js('document.querySelector(".view.ov").scrollTop'); await js('commit(m => { mt(m, 31).name = "Again"; }, "x")'); await settle();
    ok(await js('document.querySelector(".view.ov").scrollTop') === oy && await js('document.activeElement.id') === 'ov-curve', `overview: ${oy} → ${await js('document.querySelector(".view.ov").scrollTop')}, ${await js('document.activeElement.id')}`);
  });

  await test('dragging lands under the pointer with the interface zoomed', async () => {
    await open('board', PLAN, { settings: { uiz: '1.25' } }); ok(await js('Z()') === 1.25, 'zoomed'); await js('asOfSaid = `${D.path}|${D.status}`');
    await drag(await at('.bcard[data-node="7"] .t b'), await at('.bd-col[data-col="2"]', .5, .5)); ok(await col(7) === 2, 'board: ' + taskLine(7));
    await js('setView("calendar")'); await sleep(60); const d = await day('2026-03-27'); await drag(await at('.cv-b[data-node="6"]', .2), await at(`#cd-${d}`, .3, .8)); ok(/snet=2026-03-27/.test(taskLine(6)), 'calendar: ' + taskLine(6));
  });

  await test('phone: agenda by day, board with a finger, nothing wider than the screen', async () => {
    await open('calendar', PLAN, { width: 390, height: 844 });
    ok(await has('.view.ca') && await js('document.querySelector(".view.ca").scrollTop') > 0, 'the list opens on the status date'); await shot('phone-calendar');
    ok(await js('document.querySelectorAll("#vbar button").length') === 5, 'four views and More');
    await js('document.querySelector(".ca-d:last-of-type .x").click()'); await type('From the phone'); await hit('Enter'); await sleep(80); await settle(); ok(file().includes('From the phone'), 'adds a task');
    for (const v of ['overview', 'board', 'calendar']) { await js(`setView("${v}")`); await sleep(50); ok(await js('document.documentElement.scrollWidth <= innerWidth'), v + ' is too wide'); }
    ok(await js('[...document.querySelectorAll(".view.ca button")].every(b => b.getBoundingClientRect().height >= 39.5)'), 'targets for a finger');
    await js('setView("board"); asOfSaid = `${D.path}|${D.status}`'); await sleep(50);
    const [x, y] = await at('.bcard[data-node="6"] .t b', .3), touch = (type, px, py) => cdp('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }] });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    try {
      await touch('touchStart', x, y); await waitFor(() => has('.bcard.ghost'), 'the card that a resting finger picks up');
      for (let i = 1; i <= 6; i++) await touch('touchMove', x + (375 - x) * i / 6, y); await sleep(500); await touch('touchEnd'); await sleep(100); await settle();
      ok(await col(6) > 0, 'dropped in another column: ' + taskLine(6));
    } finally { await cdp('Emulation.setTouchEmulationEnabled', { enabled: false }); }
  });

  await test('2,000 tasks: each view draws in under 50 ms', async () => {
    await size(1440, 900); // the best of nine draws: the machine may be busy with something else
    let big = `project Big\nstart 2026-01-05\nstatus 2026-03-11\n${head}resource Ana\nresource Bo\nresource Cy\n`;
    for (let p = 0; p < 40; p++) { big += `task ${5000 + p} | Phase ${p + 1} |  |  |  | 0\n`; for (let i = 0; i < 50; i++) { const id = p * 50 + i + 1; big += `  task ${id} | Task number ${id} | ${1 + id % 9}d | ${i ? id - 1 : ''} | ${['Ana', 'Bo', 'Cy'][id % 3]} | ${id % 4 ? 0 : 60} | snet=2026-0${1 + p % 6}-12\n`; } }
    await fresh(); await replaceProject(big); ok(await js('D.tasks.length') === 2040, 'loaded'); const out = [];
    for (const v of ['overview', 'board', 'calendar']) {
      await js(`setView("${v}")`); await sleep(100);
      const ms = await js(`(() => { const a = []; for (let i = 0; i < 9; i++) { const t = performance.now(); viewDef().render(); a.push(performance.now() - t); } return Math.min(...a); })()`);
      const whole = await js(`(() => { const a = []; for (let i = 0; i < 9; i++) { const t = performance.now(); render(); document.body.offsetHeight; a.push(performance.now() - t); } return Math.min(...a); })()`);
      out.push(`${v} ${ms.toFixed(0)} (page ${whole.toFixed(0)})`); if (ms >= 50) throw new Error(out.join(', '));
    }
    console.log('      ms: ' + out.join(', '));
    await js('setView("board")'); ok(await js('document.querySelectorAll(".bcard").length') < 80, 'only the cards in sight are drawn');
    await shot('board-2000');
  });
  await fresh();
};
