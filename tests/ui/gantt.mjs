// The Gantt: the grid as a spreadsheet, columns, dragging on the chart, links, scales, rows, touch and speed.
// Keys, clicks, drags and touches are real ones, sent through the browser.
export default async t => {
  const { test, ok, js, key, mouse, rect, cdp, waitFor, sleep, settle, shot, file, taskLine, fresh, replaceProject, richText, size } = t;
  const ALT = 1, CTRL = 2, SHIFT = 8;
  const VK = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Tab: 9, Escape: 27, F2: 113, Delete: 46, Home: 36, End: 35, PageDown: 34, PageUp: 33, Insert: 45, ' ': 32, F10: 121, ']': 221, '[': 219 };
  const chr = { Enter: '\r', ' ': ' ' }; // these also type: buttons need it to be pressed
  const press = async (k, mod = 0, n = 1) => { for (let i = 0; i < n; i++) if (chr[k] && !(mod & 3)) { const o = { key: k, code: k === ' ' ? 'Space' : k, windowsVirtualKeyCode: VK[k], modifiers: mod }; await cdp('Input.dispatchKeyEvent', { type: 'keyDown', text: chr[k], ...o }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...o }); } else await key(k, k === ' ' ? 'Space' : k.length === 1 ? 'Key' + k.toUpperCase() : k, VK[k] || k.toUpperCase().charCodeAt(0), mod); };
  // Typing with real keys: the character goes wherever the focus is when it arrives.
  const type = async s => { for (const c of s) { await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: c, text: c, windowsVirtualKeyCode: c.toUpperCase().charCodeAt(0) }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: c }); } };
  const at = (id, k) => `.row[data-row="${id}"] [data-col="${k}"]`;
  const mid = async s => { const r = await rect(s); return [r.x + r.w / 2, r.y + r.h / 2]; };
  const click = async (x, y, mod = 0, button = 'left', count = 1) => { for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button, buttons: type === 'mousePressed' ? (button === 'left' ? 1 : 2) : 0, clickCount: count, modifiers: mod }); };
  const clickOn = async (s, mod, button, count) => { const [x, y] = await mid(s); await click(x, y, mod, button, count); };
  const go = async (id, k) => { if (await cursor() === `${id}.${k}` && await js('!ed && !mark && document.activeElement.id === "rows"')) return; await clickOn(at(id, k)); await sleep(20); };
  const cursor = () => js('inCell() ? cur.id + "." + cur.k : ""');
  const text = s => js(`document.querySelector(${JSON.stringify(s)})?.innerText || ""`);
  const move = (x, y, mod = 0, buttons = 1) => cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons, modifiers: mod });
  const down = (x, y, mod = 0) => cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers: mod });
  const up = (x, y, mod = 0) => cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers: mod });
  /** Presses at a, moves to b and stops there: check what is on screen, then up(). */
  const pull = async ([x, y], [x2, y2], mod = 0) => { await move(x, y, 0, 0); await down(x, y); for (let i = 1; i <= 6; i++) await move(x + (x2 - x) * i / 6, y + (y2 - y) * i / 6, mod); await sleep(20); };
  const drag = async (a, b, mod = 0) => { await pull(a, b, mod); await up(b[0], b[1], mod); await settle(); };
  const bar = async id => { await js(`(() => { const r = document.querySelector('#bars [data-bar="${id}"]')?.getBoundingClientRect(), l = document.querySelector('#main .view').getBoundingClientRect().left + G.tw; if (!r || r.left < l || r.right > innerWidth - 40) scrollToTask(${id}); })()`); await sleep(20); const r = await js(`(() => { const r = document.querySelector('#bars [data-bar="${id}"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`); return { ...r, m: r.y + r.h / 2 }; };
  const clip = (kind, data) => js(`(() => { const dt = new DataTransfer(); ${data == null ? '' : `dt.setData('text/plain', ${JSON.stringify(data)});`} (document.activeElement || document.body).dispatchEvent(new ClipboardEvent('${kind}', { clipboardData: dt, bubbles: true, cancelable: true })); return dt.getData('text/plain'); })()`);
  const toasts = () => text('#toasts');
  const T0 = (id, f) => js(`task(${id}).${f}`);

  /* ---------- the grid ---------- */
  await test('one cell has the cursor: arrows, Home, End, Ctrl and pages move it', async () => {
    await go(3, 'dur');
    ok(await cursor() === '3.dur' && await js('document.querySelectorAll("#rows .cur").length') === 1, 'a click puts the cursor');
    ok(await js('document.activeElement.id') === 'rows' && await js('document.querySelector("#" + CSS.escape(document.querySelector("#rows").getAttribute("aria-activedescendant"))).dataset.col') === 'dur', 'announced through aria-activedescendant');
    ok(await js('document.querySelectorAll("#rows input").length') === 1, 'no inputs but the one that adds tasks');
    await press('ArrowRight'); ok(await cursor() === '3.start', 'right: ' + await cursor());
    await press('ArrowDown'); ok(await cursor() === '11.start', 'down: ' + await cursor());
    await press('ArrowUp', 0, 2); await press('ArrowLeft', 0, 2); ok(await cursor() === '2.name', 'up and left: ' + await cursor());
    await press('End'); ok(await js('cur.k === G.cols.at(-1)[0]'), 'End'); await press('Home'); ok(await cursor() === '2.name', 'Home');
    await press('End', CTRL); ok(await js('cur.id === D.tasks.at(-1).id'), 'Ctrl+End'); await press('Home', CTRL); ok(await cursor() === '1.name', 'Ctrl+Home');
    await press('PageDown'); ok(await js('G.keyRow.get(cur.key)') > 5, 'Page down'); await press('PageUp'); ok(await cursor() === '1.name', 'Page up');
    ok(await js('document.querySelector("#rows").getAttribute("role") === "treegrid" && +document.querySelector("#rows").getAttribute("aria-rowcount") === 13 && document.querySelector(\'.row[data-row="10"]\').getAttribute("aria-expanded") === "true" && document.querySelector(\'.row[data-row="2"]\').getAttribute("aria-level") === "2"'), 'treegrid with its rows, levels and state');
  });
  await test('typing replaces, F2 edits, Enter saves and goes down, Esc gives up', async () => {
    await go(4, 'dur'); await type('6d');
    ok(await js('document.querySelector("#ced").value') === '6d', 'what was typed is all there: ' + await js('document.querySelector("#ced")?.value'));
    await press('Enter'); await settle();
    ok(taskLine(4).includes('| 6d |') && await cursor() === '5.dur', 'saved, and one down: ' + await cursor());
    await press('F2'); ok(await js('document.querySelector("#ced").value') === '6d', 'F2 keeps the text'); await type('9'); await press('Escape'); await settle();
    ok(taskLine(5).includes('| 6d |') && await cursor() === '5.dur', 'Esc leaves it as it was');
    await clickOn(at(5, 'dur')); ok(await js('!!document.querySelector("#ced")'), 'a click on the active cell edits'); await press('Escape');
    await press('Escape'); ok(await cursor() === '' && await js('sel.has(5)'), 'Esc again: the whole row');
    await press('F2'); await press('Escape');
  });
  await test('Tab goes through the cells that can be edited and never indents there', async () => {
    const before = taskLine(5); await go(5, 'name'); await press('Tab'); ok(await cursor() === '5.dur', await cursor());
    await press('Tab', 0, 5); ok(await cursor() === '5.pct', 'last: ' + await cursor()); await press('Tab'); ok(await cursor() === '6.name', 'next row: ' + await cursor());
    await press('Tab', SHIFT); ok(await cursor() === '5.pct', 'back'); await settle(); ok(taskLine(5) === before, 'nothing indented');
    await go(11, 'name'); await press('Tab'); ok(await cursor() === '11.start', 'skips what a phase works out: ' + await cursor());
  });
  await test('Tab indents only with the whole row selected; Alt+Shift+arrows and Ctrl+brackets always do', async () => {
    await go(9, 'name'); await press('ArrowRight', ALT | SHIFT); await settle(); ok(/^  task 9/.test(taskLine(9)), 'Alt+Shift+right: ' + taskLine(9));
    await press('[', CTRL); await settle(); ok(/^task 9/.test(taskLine(9)), 'Ctrl+['); ok(await cursor() === '9.name', 'the cursor stays');
    await press(' ', SHIFT); await press('Tab'); await settle(); ok(/^  task 9/.test(taskLine(9)), 'Tab on the row'); await press('Tab', SHIFT); await settle(); ok(/^task 9/.test(taskLine(9)), 'and back');
  });
  await test('a wrong value stays in the cell with the reason in words', async () => {
    await go(5, 'dur'); await type('3 moons'); await press('Enter');
    ok((await text('#cpop')).includes('unknown unit') && await js('document.querySelector("#ced").value') === '3 moons' && await js('document.querySelector("#ced").getAttribute("aria-invalid")') === 'true', await text('#cpop'));
    await clickOn(at(8, 'name')); ok(await js('document.querySelector("#ced")?.value') === '3 moons', 'a click elsewhere does not lose it');
    await shot('gantt-error'); await press('Escape');
    // Refused by the engine: links in a circle.
    await go(2, 'deps'); await type('5'); await press('Enter'); await sleep(50); ok(/would create a loop/.test(await text('#cpop')), 'circle: ' + await text('#cpop')); await press('Escape');
    await go(11, 'dur'); await type('4'); ok(/from the tasks in the phase/.test(await text('#cpop')), 'why a phase has no duration of its own'); ok(!await js('!!document.querySelector("#ced")'), 'no editor');
    await press('ArrowDown');
  });
  await test('ranges: Shift+arrows, dragging, Ctrl+D and Delete', async () => {
    await go(4, 'pct'); await type('30'); await press('Enter'); await settle(); await go(4, 'pct');
    await press('ArrowDown', SHIFT, 2); ok(await js('document.querySelectorAll("#rows .rng").length') === 3 && await js('sel.size') === 3, 'three cells');
    await press('d', CTRL); await settle(); ok(await T0(5, 'pct') === 30 && await T0(6, 'pct') === 30, 'filled down'); ok((await toasts()).includes('Filled 2 cells'), await toasts());
    await press('Delete'); await settle(); ok(await T0(4, 'pct') === 0 && await T0(6, 'pct') === 0, 'emptied'); ok(await js('D.tasks.length') === 11, 'no task deleted');
    const a = await mid(at(4, 'dur')), b = await mid(at(6, 'dur')); await drag(a, b); ok(await js('rangeOf().r1 - rangeOf().r0') === 2, 'dragging over cells'); await press('Escape');
    await go(6, 'name'); await press('Delete'); await settle(); ok(await T0(6, 'name') === 'Content writing' && /needs a name/.test(await text('#cpop')), 'a name can\'t be emptied');
    await press('Delete', CTRL); await settle(); ok(await js('!task(6)'), 'Ctrl+Delete deletes the task'); await press('z', CTRL); await settle(); ok(await js('!!task(6)'), 'and it comes back');
  });
  await test('Insert adds above, Ctrl+Enter below, Alt+arrows move; Esc takes a new task back', async () => {
    await fresh(); const n = await js('D.tasks.length'); await go(8, 'name'); await press('Insert'); await waitFor(() => js('!!document.querySelector("#ced")'), 'the name of the one above');
    await type('Dress rehearsal'); await press('Enter'); await settle();
    ok(await js('D.tasks[tIdx(8) - 1].name') === 'Dress rehearsal', 'above'); const id = await js('D.tasks[tIdx(8) - 1].id');
    await press('Escape'); await js('setCur(G.rowOf.get(8), "name")'); await press('Enter', CTRL); await waitFor(() => js('!!document.querySelector("#ced")'), 'the name to open'); ok(await js('D.tasks.length') === n + 2, 'below'); await press('Escape'); await sleep(150); await settle();
    ok(await js('D.tasks.length') === n + 1, 'Esc removes the new one'); await go(id, 'name'); await press('ArrowDown', ALT); await settle(); ok(await js(`tIdx(${id}) > tIdx(8)`), 'moved down');
    await go(id, 'name'); await press('Delete', CTRL); await settle();
  });
  await test('copy, cut and paste cells and rows, also from a spreadsheet', async () => {
    await go(2, 'name'); await press('ArrowRight', SHIFT, 2); ok(await clip('copy') === 'Requirements\t3d\t2026-11-09', 'cells: ' + await clip('copy'));
    await go(3, 'dur'); await clip('paste', '4d'); await settle(); ok(await T0(3, 'edur') === 4 * 480, 'one cell');
    await go(4, 'name'); await clip('paste', 'API\t7d\n"Front ""end"""\t5d'); await settle(); ok(await T0(4, 'name') === 'API' && await T0(4, 'edur') === 7 * 480 && await T0(5, 'name') === 'Front "end"', 'over cells, with quotes: ' + await T0(5, 'name'));
    const n = await js('D.tasks.length'); await go(9, 'name'); await clip('paste', 'Launch day\nParty\nRest'); await settle(); ok(await js('D.tasks.length') === n + 2 && await js('D.tasks.at(-1).name') === 'Rest', 'new tasks past the end'); ok((await toasts()).includes('2 new tasks'), await toasts());
    await js('rowMode(); document.querySelector(\'.row[data-row="9"] .num\').click()');
    await clip('paste', 'Nombre de tarea\tDuración\tComienzo\tPredecesoras\tId\nMontaje\t2d\t\t\t1\nPrueba\t1d\t\t1\t2'); await settle();
    const m = await js('D.tasks.find(t => t.name === "Montaje").id'); ok(await js(`D.tasks.find(t => t.name === "Prueba").deps[0]?.id === ${m}`), 'headings in Spanish, and links among the pasted rows');
    // Whole rows: copies keep everything; a cut moves them.
    await js('document.querySelector(\'.row[data-row="10"] .num\').click()'); const copied = await clip('cut'); ok(copied.split('\n').length === 3, 'a phase goes with its tasks'); ok(await js('document.querySelectorAll(".row.cut").length') === 3, 'marked');
    await js('document.querySelector(\'.row[data-row="8"] .num\').click()'); await clip('paste', copied); await settle(); ok(await js('tIdx(10) > tIdx(8) && tIdx(2) === tIdx(10) + 1 && !cut'), 'moved, with its ids');
    await fresh();
  });

  /* ---------- editors ---------- */
  await test('a start typed for a linked task asks: lag, pin or cancel; and can remember', async () => {
    await go(6, 'start'); await type('11/16'); ok((await text('#cpop')).includes('Mon, Nov 16, 2026') && await js('!!document.querySelector("#cpop .ccal")'), 'reads the date back, with a calendar: ' + await text('#cpop .read')); await shot('gantt-date');
    await press('Enter'); await waitFor(() => js('!!document.querySelector("#choose")'), 'the question'); await shot('gantt-ask'); ok(!/snet|\+/.test(taskLine(6)), 'nothing yet');
    await press('Escape'); await settle(); ok(!/snet|\+/.test(taskLine(6)), 'cancelled');
    await go(6, 'start'); await type('nov 16'); await press('Enter'); await waitFor(() => js('!!document.querySelector("#choose")'), 'the question'); await press('Enter'); await settle();
    ok(/\| 2\+2d \|/.test(taskLine(6)) && !/snet/.test(taskLine(6)), 'the link keeps, with lag: ' + taskLine(6)); ok(await js('sDay(task(6))') === 7, 'and it starts that day');
    await press('z', CTRL); await settle();
    await go(6, 'start'); await type('2026-11-17'); await press('Enter'); await waitFor(() => js('!!document.querySelector("#choose .again input")'), 'the question'); await js('document.querySelector("#choose .again input").click(); document.querySelector("#choose [data-choose=date]").click()'); await settle();
    ok(/snet=2026-11-17/.test(taskLine(6)), 'pinned: ' + taskLine(6)); await go(6, 'start'); await type('+1'); await press('Enter'); await settle(); await sleep(60); ok(!await js('!!document.querySelector("#choose")') && /snet=2026-11-18/.test(taskLine(6)), 'does the same next time: ' + taskLine(6));
    await js('act("linkmove:ask")'); await go(6, 'start'); await press('Delete'); await settle(); ok(!/snet/.test(taskLine(6)), 'emptying it takes the date away');
  });
  await test('a start without links just moves; a finish changes the duration', async () => {
    await fresh({ text: 'project P\nstart 2026-11-09\ntask 1 | A | 3d | | | 0\ntask 2 | B | 2d | 1 | | 0\n' });
    await go(1, 'start'); await type('wed'); await press('Enter'); await settle(); await sleep(50); ok(/snet=2026-11-11/.test(taskLine(1)) && !await js('!!document.querySelector("#choose")'), taskLine(1)); ok(/Moved “A”/.test(await toasts()) && await js('!!document.querySelector("#toasts .t-undo")'), 'says so, with Undo: ' + await toasts());
    await go(1, 'finish'); await type('11/17'); await press('Enter'); await settle(); ok(await T0(1, 'edur') === 5 * 480, 'five days: ' + taskLine(1));
    await go(1, 'finish'); await type('11/02'); await press('Enter'); ok(/before it starts/.test(await text('#cpop')), await text('#cpop')); await press('Escape');
    await js('LANG = "es"; setupFormats()'); ok(await js('dateStr(parseDate("9/3/2027").day)') === '2027-03-09' && await js('dateStr(parseDate("9 de marzo", 100).day)') === '2027-03-09', 'day first in Spanish'); await js('LANG = "en"; setupFormats()'); ok(await js('dateStr(parseDate("9/3/2027").day)') === '2027-09-03', 'month first in English');
    await fresh();
  });
  await test('predecessors by name, people as chips, % with quick values', async () => {
    await go(6, 'deps'); await press('F2'); await press('End'); await type(', ux'); ok((await text('#cpop .copts')).includes('UX design'), 'finds by name'); await press('Enter'); await settle(); ok(/\| 2,3 \|/.test(taskLine(6)), taskLine(6));
    await go(6, 'who'); await type('b'); await type('o'); await press('Enter'); await settle(); ok(/\| Bo \|/.test(taskLine(6)), 'completes: ' + taskLine(6));
    await go(6, 'who'); await press('F2'); ok(await js('document.querySelectorAll("#cpop .chipx").length') === 1, 'a chip'); await clickOn('#cpop [data-units]'); ok(await js('document.querySelector("#ced").value') === 'Bo[50%]', 'units'); await clickOn('#cpop .copt'); await shot('gantt-people'); await press('Enter'); await settle(); ok(/\| (PM|Ana),?.*Bo\[50%\]|Bo\[50%\],(PM|Ana)/.test(taskLine(6)), taskLine(6));
    await go(6, 'pct'); await press('F2'); await clickOn('#cpop [data-opt="3"]'); await settle(); ok(await T0(6, 'pct') === 75, 'quick value');
  });
  await test('custom fields: list, flag, date and number', async () => {
    await fresh({ text: 'project P\nstart 2026-11-09\nfield Area | text | North, South\nfield Ready | flag\nfield Due | date\nfield Boxes | number\ntask 1 | A | 3d | | | 0\n' });
    await js('setCols(["x:Area", "x:Ready", "x:Due", "x:Boxes"]); redrawGantt()');
    await go(1, 'x:Area'); await type('so'); await press('Enter'); await settle(); ok(/x:Area=South/.test(taskLine(1)), taskLine(1)); await go(1, 'x:Area'); await type('west'); await press('Enter'); ok(/North, South/.test(await text('#cpop')), 'only its values'); await press('Escape');
    await go(1, 'x:Ready'); await press(' '); await settle(); ok(/x:Ready=yes/.test(taskLine(1)), 'space ticks');
    await go(1, 'x:Due'); await type('12/1'); await press('Enter'); await settle(); ok(/x:Due=2026-12-01/.test(taskLine(1)), taskLine(1)); await go(1, 'x:Boxes'); await type('x'); await press('Enter'); ok(/isn't a number/.test(await text('#cpop')), 'numbers only'); await press('Escape');
    await fresh();
  });

  /* ---------- columns and splitter ---------- */
  await test('columns: resize, fit, reorder, hide and sort from the heading; remembered', async () => {
    await fresh(); const w = () => js('colW("dur")'); const z = await rect('[data-size="dur"]'), w0 = await w(); await drag([z.x + 4, z.y + 10], [z.x + 44, z.y + 10]); ok(await w() === w0 + 40, 'dragged: ' + await w());
    await click(z.x + 44, z.y + 10, 0, 'left', 1); await click(z.x + 44, z.y + 10, 0, 'left', 2); await sleep(30); ok(await w() !== w0 + 40, 'double click fits: ' + await w());
    const a = await mid('[data-hcol="who"]'), b = await rect('[data-hcol="dur"]'); await drag(a, [b.x + 3, b.y + 10]); ok(await js('visibleCols()[0]') === 'who' || await js('visibleCols().indexOf("who") < visibleCols().indexOf("dur")'), 'reordered: ' + await js('visibleCols().join()'));
    await clickOn('[data-hcol="deps"] .hb'); await clickOn('#menu [data-act="col-hide:deps"]'); await sleep(30); ok(!await js('visibleCols().includes("deps")'), 'hidden');
    await clickOn('[data-hcol="dur"] .hb'); await clickOn('#menu [data-act="sort-col:-dur"]'); await sleep(30); ok(await js('taskAt(0).edur >= taskAt(1).edur') && await js('document.querySelector(\'[data-hcol="dur"]\').getAttribute("aria-sort")') === 'descending', 'sorted'); await js('act("clear-filters")');
    const cols = await js('visibleCols().join()'); await js('window.__stale = true'); await cdp('Page.reload'); await waitFor(() => js('window.__stale !== true && typeof D !== "undefined" && !!D && !!document.querySelector("[data-row]")'), 'reload'); ok(await js('visibleCols().join()') === cols, 'remembered');
  });
  await test('the splitter: drag, keys, double click; the name stays in sight', async () => {
    await fresh(); const s = await rect('#split'), w = await js('G.tw'); await drag([s.x + 4, 500], [s.x - 196, 500]); ok(Math.abs(await js('G.tw') - (w - 200)) < 3, 'dragged: ' + await js('G.tw'));
    await go(4, 'pct'); ok(await js('document.querySelector("#gridl").scrollLeft') > 0, 'the table scrolls on its own'); ok(await js(`(() => { const a = document.querySelector('${at(4, 'name')}').getBoundingClientRect(), g = document.querySelector('#gridl').getBoundingClientRect(); return a.left - g.left; })()`) < 50, 'the name is frozen'); ok(await js('document.querySelector(".corner").scrollLeft === document.querySelector("#gridl").scrollLeft'), 'headings follow');
    await js('document.querySelector("#split").focus()'); const w1 = await js('G.tw'); await press('ArrowRight'); ok(await js('G.tw') === w1 + 16, 'keys'); await js('document.querySelector("#split").dispatchEvent(new MouseEvent("dblclick"))'); ok(await js('G.tw === G.gw'), 'double click fits the table');
    await fresh({ width: 1440, height: 900 }); ok(await js('(innerWidth - G.tw) / innerWidth') >= 0.45, 'the chart has 45 % at 1440'); ok(!await js('visibleCols().includes("slip")'), 'no slip column without slip'); await fresh();
  });

  /* ---------- the chart ---------- */
  await test('dragging a bar: label, ghost, what follows, and Esc', async () => {
    await fresh(); const before = taskLine(3), b = await bar(3), dw = await js('dw'); await pull([b.x + 30, b.m], [b.x + 30 + dw * 4, b.m]);
    ok(await js('!!document.querySelector("#over .ghost")'), 'the ghost of where it was'); const tip = await text('#tip'); ok(/Nov 1[68]/.test(tip) && /later/.test(tip) && /move too|moves too/.test(tip), tip); ok(await js('document.querySelectorAll(".brow.push").length') > 1, 'those that follow are marked'); await shot('gantt-drag');
    await press('Escape'); await up(b.x + 30 + dw * 4, b.m); await settle(); ok(taskLine(3) === before && !await js('!!document.querySelector("#over .ghost, .brow.push")'), 'Esc leaves everything as it was');
    await drag([b.x + 30, b.m], [b.x + 30 + dw * 4, b.m]); await waitFor(() => js('!!document.querySelector("#choose")'), 'the question'); await js('document.querySelector("#choose [data-choose=lag]").click()'); await settle(); ok(/\| 2\+2d \|/.test(taskLine(3)), 'lag: ' + taskLine(3)); await press('z', CTRL); await settle();
  });
  await test('a bar lands where the button is let go, even if the last move never arrived', async () => {
    await fresh({ text: 'project P\nstart 2026-11-09\ntask 1 | A | 3d | | | 0\ntask 2 | M | 0 | | | 0\ntask 3 | Q | 1d | | | 0\n', settings: { dw: '60' } });
    const b = await bar(1); await js(`(() => {
      const el = document.elementFromPoint(${b.x + 40}, ${b.m}), send = (type, x, on) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: ${b.m}, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      send('pointerdown', ${b.x + 40}, el); send('pointermove', ${b.x + 60}, window); send('pointerup', ${b.x + 160}, window);
    })()`); await settle(); ok(/snet=2026-11-11/.test(taskLine(1)), taskLine(1));
  });
  await test('dragging: free tasks and milestones move without asking; Alt goes by the hour', async () => {
    await fresh({ text: 'project P\nstart 2026-11-09\ntask 1 | A | 3d | | | 0\ntask 2 | M | 0 | | | 0\ntask 3 | Q | 1d | | | 0\n', settings: { dw: '60' } });
    let b = await bar(1); await drag([b.x + 40, b.m], [b.x + 40 + 120, b.m]); ok(/snet=2026-11-11/.test(taskLine(1)), taskLine(1)); b = await bar(2); await drag([b.x + 7, b.m], [b.x + 7 + 60, b.m]); ok(/snet=2026-11-10/.test(taskLine(2)), 'milestone: ' + taskLine(2));
    // Off days are skipped: five days on is Saturday, so Monday.
    b = await bar(3); await drag([b.x + 10, b.m], [b.x + 10 + 300, b.m]); ok(/snet=2026-11-16/.test(taskLine(3)), 'skips the weekend: ' + taskLine(3)); b = await bar(3); await drag([b.x + 10, b.m], [b.x + 10 + 5, b.m], ALT); ok(/snet=2026-11-16T10:00/.test(taskLine(3)), 'by the hour: ' + taskLine(3));
  });
  await test('stretching either edge and dragging the progress', async () => {
    let b = await bar(1); await drag([b.x + b.w - 2, b.m], [b.x + b.w + 178, b.m]); ok(await T0(1, 'edur') === 4 * 480, 'right edge: ' + taskLine(1)); const n = await js('undo.length'), f = await T0(1, 'ef'); b = await bar(1); await drag([b.x + 2, b.m], [b.x - 58, b.m]); await settle(); ok(await T0(1, 'edur') === 5 * 480 && await T0(1, 'ef') === f, 'left edge keeps the finish: ' + taskLine(1)); ok(await js('undo.length') === n + 1, 'one step to undo');
    b = await bar(1); await move(b.x + 20, b.m, 0, 0); const h = await rect('#bars [data-prog="1"]'); await drag([h.x, h.y + 4], [b.x + b.w / 2, h.y + 4]); ok(await T0(1, 'pct') === 50, 'progress: ' + await T0(1, 'pct'));
    // Drawing one in the empty row, away from the edges: there the chart scrolls along.
    await js(`document.querySelector('#main .view').scrollLeft += 300`); await sleep(40);
    const bx = await js(`document.querySelector('#bars [data-bar="1"]').getBoundingClientRect().x`), r = await rect('.brow.add'), x = bx + 60 * 7 + 5; await js('0'); await pull([x, r.y + 16], [x + 100, r.y + 16]); await up(x + 100, r.y + 16); await settle(); await waitFor(() => js('!!document.querySelector("#ced")'), 'its name'); await type('Drawn'); await press('Enter'); await settle(); ok(/\| Drawn \| 3d .*snet=2026-11-17$/.test(file().split('\n').find(l => l.includes('Drawn'))), file().split('\n').find(l => l.includes('Drawn')));
  });
  await test('a bar dragged onto another row changes the order and the phase', async () => {
    await fresh({ settings: { dw: '18' } }); const b = await bar(8), to = await bar(5); await pull([b.x + 20, b.m], [b.x + 20, to.m + 14]); ok(/Inside “Build”/.test(await text('#tip')), await text('#tip')); await shot('gantt-sort'); await up(b.x + 20, to.m + 14); await settle();
    ok(await js('task(8).level') === 1 && await js('tIdx(8) === tIdx(5) + 1'), 'inside Build, after Frontend'); await press('z', CTRL); await settle();
    const a = await mid(at(9, 'num')), c = await rect(at(1, 'num')); await drag(a, [a[0], c.y + 2]); ok(await js('tIdx(9)') === 0, 'a row by its number'); await press('z', CTRL); await settle();
  });
  await test('empty space pans; Space and the middle button too', async () => {
    await fresh({ settings: { dw: '80' } }); const v = await rect('#tbody'), y = 600, left = () => js('document.querySelector("#main .view").scrollLeft'); await drag([1300, y], [1100, y]); const a = await left(); ok(a > 0 && a < 260, 'drawing starts below the tasks only in the empty row: ' + a);
    await js('document.querySelector("#main .view").scrollLeft = 0'); await bar(1); const b = await bar(4); await js('document.activeElement.blur()'); await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }); const s0 = await left(); await drag([b.x + 60, b.m], [b.x - 40, b.m]); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    ok(Math.abs(await left() - s0 - 100) < 4, 'Space and drag over a bar: ' + (await left() - s0)); ok(!/snet/.test(taskLine(4)), 'the bar stays');
  });

  /* ---------- links ---------- */
  await test('links from either end, with impossible ones explained before dropping', async () => {
    await fresh({ settings: { dw: '18' } }); const a = await bar(5), b = await bar(6), c = await bar(3), d = await bar(4);
    await move(a.x + 20, a.m, 0, 0); await pull([a.x + a.w + 12, a.m], [b.x + 30, b.m]); ok(/Content writing starts when it finishes: Frontend/.test(await text('#tip')), await text('#tip')); ok(await js('document.querySelectorAll(".brow.target").length') > 1 && await js('document.querySelectorAll(".brow.nolink").length') > 0, 'targets lit, impossible ones dim'); await shot('gantt-link');
    await up(b.x + 30, b.m); await settle(); ok(/\| 2,5 \|/.test(taskLine(6)), taskLine(6)); ok(await js('!!document.querySelector("#lpop")'), 'its popover opens'); await shot('gantt-link-popover');
    await clickOn('#lpop [data-act="link-kind:SS"]'); await settle(); await js('(() => { const i = document.querySelector("#llag"); i.focus(); i.select(); })()'); await type('+1d'); await press('Enter'); await settle(); ok(/\| 2,5SS\+1d \|/.test(taskLine(6)), 'kind and lag: ' + taskLine(6));
    await js('document.activeElement.blur()'); await press('Delete'); await settle(); ok(/\| 2 \|/.test(taskLine(6)) && !await js('!!document.querySelector("#lpop")'), 'Delete removes it: ' + taskLine(6));
    // A circle is refused with the reason.
    const before = file(); await move(a.x + 20, a.m, 0, 0); await pull([a.x + a.w + 12, a.m], [c.x + 20, c.m]); ok(/would create a loop/.test(await text('#tip')), await text('#tip')); await up(c.x + 20, c.m); await settle(); ok(file() === before && /would create a loop/.test(await toasts()), 'and says so after dropping');
    // From the start: this one waits for the other.
    const e = await bar(6); await move(e.x + 20, e.m, 0, 0); await drag([e.x - 12, e.m], [d.x + d.w - 20, d.m]); ok(/\| 2,4 \|/.test(taskLine(6)), 'from its start it waits for the other: ' + taskLine(6)); await js('closeLink()'); await fresh();
  });
  await test('a click on a link selects it; resting on a bar lights its chain', async () => {
    await js('scrollToTask(5)'); const p = await js(`(() => { const g = document.querySelector('[data-lnk="3>5"] .hit'), q = g.getPointAtLength(g.getTotalLength() / 2), m = g.getScreenCTM(); return [q.x * m.a + m.e, q.y * m.d + m.f]; })()`); await click(p[0], p[1]); await sleep(30); ok(await js('linkOn') === '3>5' && (await text('#lpop')).includes('Frontend starts when it finishes: UX design'), await text('#lpop')); await press('Escape'); ok(!await js('!!document.querySelector("#lpop")'), 'Esc closes');
    const b = await bar(7); await move(b.x + 10, b.m, 0, 0); await waitFor(() => js('chainSet && chainSet.has(3) && chainSet.has(8) && !chainSet.has(6) && document.querySelector("#main .view").classList.contains("chain")'), 'its chain'); await move(1200, 130, 0, 0); await waitFor(() => js('!chainSet'), 'the chain to go off');
  });
  await test('highlightTasks lights some tasks and dims the rest until it is called with null', async () => {
    const seen = () => js('[2, 3, 4].map(id => +getComputedStyle(document.querySelector(`#bars [data-bar="${id}"]`)).opacity).join()'); const look = v => waitFor(async () => await seen() === v, v); await js('highlightTasks([2, 3])'); await look('1,1,0.38');
    ok(await js('document.querySelector(\'[data-lnk="2>3"]\').classList.contains("inch") && !document.querySelector(\'[data-lnk="2>4"]\').classList.contains("inch")'), 'and the links between them'); await js('setView("resources"); setView("gantt")'); await sleep(300); await look('1,1,0.38'); await js('highlightTasks(null)'); await look('1,1,1');
  });
  await test('links keep clear of bars, and labels of links', async () => {
    const hits = await js(`G.links.reduce((n, L) => { const p = routeLink(L); let c = 0; for (let k = 1; k < p.length; k++) if (p[k][0] === p[k - 1][0]) c += Math.floor(crossing(p[k][0], L.ra, L.rb)); return n + c; }, 0)`), all = await js('G.links.length'); ok(hits <= all * 0.4, `${hits} crossings in ${all} links`);
  });

  /* ---------- time ---------- */
  await test('zoom keeps the date under the pointer; the header reads at every scale', async () => {
    const v = await rect('.thead'), x = 1200, day = () => js(`dayAt((${x} - document.querySelector("#main .view").getBoundingClientRect().left) - G.tw + document.querySelector("#main .view").scrollLeft)`); await js('document.querySelector("#main .view").scrollLeft = 120'); const d0 = await day(), w0 = await js('dw');
    for (let i = 0; i < 4; i++) await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y: 400, deltaX: 0, deltaY: -100, modifiers: CTRL }); await sleep(80); ok(await js('dw') > w0 * 1.5, 'zoomed'); ok(Math.abs(await day() - d0) < 0.1, `same date: ${d0} → ${await day()}`);
    for (const w of [200, 130, 60, 30, 18, 17, 10, 4.6, 3, 1.2, 0.8, 0.35]) { await js(`setScale(${w}); document.querySelector("#main .view").scrollLeft = 0; paintWindow()`); const bad = await js(`[...document.querySelectorAll('.tier')].map(t => { const c = [...t.children]; return c.filter(x => x.textContent && x.scrollWidth > x.clientWidth + 1 && x.offsetWidth > 60).length || (c.filter(x => x.textContent).length ? 0 : 'empty'); })`); ok(bad.length === 2 && bad.every(b => !b), `at ${w}: ${bad}`); }
  });
  await test('Today, the status date on the header, and the progress line', async () => {
    await fresh({ text: richText }); await js('act("progline")'); ok((await js('document.querySelector("#pline").getAttribute("d")')).length > 20, 'drawn'); const s = await rect('.flagl.st'), dw = await js('dw'), d0 = await js('D.status'); await drag([s.x + 20, s.y + 8], [s.x + 20 + dw * 2, s.y + 8]); ok(await js('D.status') === d0 + 2, 'dragged two days: ' + await js('D.status')); await press('z', CTRL); await settle();
    await js('document.querySelector("#toolbar [data-act=today], #menu [data-act=today]")?.click() ?? act("today")'); await sleep(700); ok(await js('(() => { const v = document.querySelector("#main .view"), x = X(nowRel()); return x < 0 || x > G.W || (x >= v.scrollLeft && x <= v.scrollLeft + v.clientWidth - G.tw); })()'), 'today is in sight');
  });
  await test('comparing with a baseline says the slip in days', async () => {
    await fresh(); await js('act("baseline:0")'); await waitFor(() => js('D.tasks.some(t => t.baselines.length)'), 'baseline'); await js('setCell(5, "dur", "8d")'); await settle(); await clickOn('#toolbar [data-menu=baseline]'); await clickOn('#menu [data-act="cmp:0"]'); await sleep(40); ok(/2 days late/.test(await text('#bars .brow[data-rk="5"]')), await text('#bars .brow[data-rk="5"]')); ok(await js('!!document.querySelector(".gt.tracking .base")'), 'both bars'); await shot('gantt-baseline'); await js('act("cmp:off")'); ok(!await js('!!document.querySelector(".gt.tracking")'), 'off');
  });
  await test('a selected task shows its own days off, and an arrow leads to bars out of sight', async () => {
    await fresh({ text: richText }); await js('setScale(28)'); const own = await js('D.tasks.filter(t => !t.summary && !t.elapsed && t.ef > t.es && taskHours(t) !== dayHours).map(t => t.id)'); for (const id of own) { await js(`sel = new Set([${id}]); primary = ${id}; showSelection()`); }
    ok(own.length && await js(`D.tasks.filter(t => ${JSON.stringify(own)}.includes(t.id)).some(t => { sel = new Set([t.id]); return ownDaysOff(t).includes('own'); })`), 'days off of its calendar or people'); await fresh({ settings: { dw: '80' } }); await js('document.querySelector("#main .view").scrollLeft = 0; paintWindow()'); await clickOn('.brow[data-rk="9"] .edge.r'); await sleep(700); ok(await js('(() => { const r = document.querySelector(\'[data-bar="9"]\').getBoundingClientRect(); return r.left > G.tw && r.right < innerWidth; })()'), 'the bar is in sight');
  });

  /* ---------- rows ---------- */
  await test('dates are read in the order they are shown, whatever the country of the browser', async () => {
    try {
      for (const [l, lang, shown, cost, paper] of [['en-US', 'en', '03/04/2026', '33,792', 'Letter'], ['en-GB', 'en', '04/03/2026', '33,792', 'A4'], ['es-MX', 'es', '04/03/2026', '33,792', 'Letter'], ['es-ES', 'es', '4/3/2026', '33.792', 'A4'], ['fr-FR', 'es', '04/03/2026', '33,792', 'Letter']]) {
        await t.region(l); await fresh({ text: 'project P\nstart 2026-03-02\ntask 1 | A | 1d | | | 0 | snet=2026-03-04\n', settings: { lang } });
        const r = await js(`(() => { const day = task(1).es / 1440 | 0, text = dayText(day), back = parseDate(text); return { text, same: back.day === day, cost: FMT.int.format(33792), paper: paperHere(), print: psDateFmt().formatToParts(0)[0].type === (FMT.dayFirst ? 'day' : 'month') }; })()`);
        ok(r.text === shown && r.same && r.cost === cost && r.paper === paper && r.print, `${l}: ${JSON.stringify(r)}`);
      }
    } finally { await t.region('en-US,es-ES'); await fresh(); }
  });
  await test('density, levels, labels, colours with a legend', async () => {
    await fresh(); await clickOn('#toolbar [data-menu=gview]'); await clickOn('#menu [data-act="density:compact"]'); ok(await js('RH') === 26 && await js('document.querySelector(".row").offsetHeight') === 26, 'compact'); await clickOn('#menu [data-act="expand:0"]'); await sleep(20); ok(await js('document.querySelectorAll(".row[data-row]").length') === 5, 'collapsed: ' + await js('document.querySelectorAll(".row[data-row]").length')); await js('act("expand:all")'); ok(await js('document.querySelectorAll(".row[data-row]").length') === 11, 'expanded'); await js('closeMenu(); act("color:person")'); await sleep(20);
    ok(!await js('document.querySelector("#legend").hidden') && (await text('#legend')).includes('Ana'), 'legend'); ok(await js('document.querySelector(\'[data-bar="5"]\').style.getPropertyValue("--bc") !== document.querySelector(\'[data-bar="4"]\').style.getPropertyValue("--bc")'), 'one colour each'); await shot('gantt-colour'); await js('act("color:none"); act("barlab:dates")'); ok(/Nov 23/.test(await text('.brow[data-rk="4"]')), 'dates on the bars'); await js('act("barlab:dates"); act("density:comfortable")');
  });
  await test('groups carry totals; the menu of a task can be extended', async () => {
    await js('act("group:person")'); await sleep(20); ok(await js('[...document.querySelectorAll(".row.grp")].some(g => /tasks · \\d+h · \\$.* – /.test(g.innerText))'), 'work, cost and dates'); await js('act("clear-filters")');
    await js('registerMenu("task", () => [["test-item", "From elsewhere"]])'); await clickOn('.brow[data-rk="4"] .bar', 0, 'right'); await waitFor(() => js('!!document.querySelector("#menu")'), 'the menu'); ok(/Backend API/.test(await text('#menu')) && /From elsewhere/.test(await text('#menu')) && await js('sel.has(4)'), 'right click'); await shot('gantt-menu'); await js('document.querySelector("#menu [data-act=milestone]").click()'); await settle(); ok(await T0(4, 'edur') === 0, 'milestone'); await press('z', CTRL); await settle();
    await go(5, 'name'); await press('F10', SHIFT); ok(await js('!!document.querySelector("#menu")'), 'Shift+F10'); await press('Escape'); ok(await cursor() === '5.name' && await js('document.activeElement.id') === 'rows', 'back to the cell');
  });
  await test('writing one task after another: Enter leaves the row empty, ready for the next', async () => {
    await replaceProject('project Fresh\nstart 2026-11-09\n'); await js('act("add")'); await waitFor(() => js('document.activeElement?.dataset.f === "new"'), 'the new row');
    for (const n of ['One', 'Two', 'Three']) { await type(n); await press('Enter'); } // without waiting for the plan to be saved
    await waitFor(() => js('D.tasks.length === 3'), 'three tasks'); await settle(); ok(await js('D.tasks.map(t => t.name).join()') === 'One,Two,Three', await js('D.tasks.map(t => t.name).join()'));
    ok(await js('document.activeElement?.dataset.f === "new" && document.activeElement.value === ""'), 'still writing, on an empty row'); await type('No'); await press('Escape'); await settle(); ok(await js('document.querySelector("[data-f=new]").value === "" && D.tasks.length === 3'), 'Escape drops it');
    await js('document.activeElement.blur()'); await clip('paste', '#\tTarea\tDur.\tDespués de\tQuién\n1\tMontaje\t2d\t\tAna\n2\tPrueba\t3d\t1\t'); await settle(); ok(await js('(() => { const a = D.tasks.find(t => t.name === "Montaje"), b = D.tasks.find(t => t.name === "Prueba"); return a.edur === 960 && b.edur === 1440 && b.deps.length === 1; })()'), 'the headings of the app itself, in Spanish: ' + await js('JSON.stringify(D.tasks.slice(-2).map(t => [t.name, t.edur, t.deps]))'));
  });
  await test('an empty plan invites: first task, paste, import, sample', async () => {
    await replaceProject('project Fresh\nstart 2026-11-09\n'); ok(await js('["add", "paste-rows", "import", "sample"].every(a => document.querySelector(`.welcome [data-act=${a}]`))'), 'ways to start'); await shot('gantt-empty'); await clickOn('.welcome [data-act=add]'); await waitFor(() => js('document.activeElement?.dataset.f === "new"'), 'the row to type in'); await type('First'); await press('Enter'); await waitFor(() => js('D.tasks[0]?.name === "First"'), 'the first task'); await settle(); ok(!await js('!!document.querySelector(".welcome")'), 'and it goes away'); await fresh();
  });

  /* ---------- touch ---------- */
  await test('with a finger: scrolling moves nothing, a tap selects, then the bar drags; a long press opens the menu', async () => {
    await fresh({ width: 390, height: 844, settings: { gpane: 'chart' } }); await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    const touch = (type, ...p) => cdp('Input.dispatchTouchEvent', { type, touchPoints: p.map(([x, y], id) => ({ x, y, id })) }), swipe = async ([x, y], [x2, y2]) => { await touch('touchStart', [x, y]); for (let i = 1; i <= 8; i++) { await touch('touchMove', [x + (x2 - x) * i / 8, y + (y2 - y) * i / 8]); await sleep(16); } await touch('touchEnd'); await sleep(60); await settle(); };
    try {
      const before = file(); let b = await bar(4); await swipe([b.x + 90, b.m], [b.x + 10, b.m]); ok(file() === before && !await js('!!document.querySelector("#choose")'), 'a swipe over a bar only scrolls'); b = await bar(4); await touch('touchStart', [b.x + 40, b.m]); await touch('touchEnd'); await waitFor(() => js('sel.has(4)'), 'a tap to select');
      b = await bar(4); await swipe([b.x + 40, b.m], [b.x + 40 + 28 * 4, b.m]); await waitFor(() => js('!!document.querySelector("#choose")'), 'the question after dragging'); await shot('gantt-phone-ask'); await js('document.querySelector("#choose [data-choose=\\"\\"]").click()'); await settle();
      b = await bar(5); await touch('touchStart', [b.x + 20, b.m]); await sleep(620); ok(await js('!!document.querySelector("#menu")'), 'long press'); await touch('touchEnd'); await sleep(80); ok(await js('!!document.querySelector("#menu")'), 'and the menu stays'); await shot('gantt-phone-menu'); await js('closeMenu()');
      const w = await js('dw'); await touch('touchStart', [120, 500], [200, 500]); for (let i = 1; i <= 5; i++) await touch('touchMove', [120 - i * 8, 500], [200 + i * 8, 500]); await touch('touchEnd'); await sleep(60); ok(await js('dw') > w * 1.5, 'pinch zooms: ' + await js('dw')); ok(await js('visualViewport.scale') === 1, 'the chart zooms and not the page: ' + await js('visualViewport.scale'));
      await js('store("gpane", "names"); render()'); const c = await mid(at(4, 'name')); for (let i = 0; i < 2; i++) { await touch('touchStart', c); await touch('touchEnd'); await sleep(80); } ok(await js('!!document.querySelector("#ced")'), 'two taps edit'); ok(await js('document.querySelector(".row").offsetHeight') >= 40, 'rows of a finger\'s height'); await shot('gantt-phone-edit'); await press('Escape');
    } finally { await cdp('Emulation.setTouchEmulationEnabled', { enabled: false }); await size(1500, 950); }
    await fresh();
  });

  /* ---------- speed ---------- */
  await test('2,000 tasks: scrolling and redrawing stay fast, and only what changed is written', async () => {
    let s = 'project Big\nstart 2026-10-05\nresource Ana | rate 50\n'; for (let i = 1; i <= 2000; i++) s += i % 25 === 1 ? `task ${i} | Phase ${i} | | | | 0\n` : `  task ${i} | Step ${i} | ${i % 7 + 1}d | ${i % 25 > 2 ? i - 1 : ''} | Ana | ${i % 4 * 25}\n`;
    await replaceProject(s); const r = await js(`(() => { const med = a => a.sort((x, y) => x - y)[a.length >> 1], time = f => { const q = performance.now(); f(); return performance.now() - q; }, v = document.querySelector('#main .view'); const a = [], b = []; for (let i = 0; i < 9; i++) a.push(time(render)); for (let i = 1; i <= 40; i++) { v.scrollTop = i * 300; b.push(time(paintWindow)); } return [med(a), med(b), document.querySelectorAll('.row').length]; })()`);
    console.log(`      (redraw ${r[0].toFixed(1)} ms, scroll ${r[1].toFixed(1)} ms per step)`); ok(r[2] < 80, 'only the rows in sight: ' + r[2]); ok(r[0] < 90 && r[1] < 24, 'far over the target of 30 and 8 ms: ' + r); // three times the target, for slow machines
    const kept = await js(`(() => { const v = document.querySelector('#main .view'); v.scrollTop = 0; paintWindow(); const a = [...document.querySelectorAll('.row[data-row]')]; a.forEach(x => { x.firstChild._was = 1; }); render(); return [...document.querySelectorAll('.row[data-row]')].every(x => x.firstChild._was); })()`); ok(kept, 'rows that did not change are left alone');
  });
};
