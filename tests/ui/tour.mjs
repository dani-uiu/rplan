// The tour: what it asks for is done with the real keyboard and mouse, and the person's project doesn't notice.
export default async t => {
  const { test, ok, js, key, mouse, waitFor, sleep, settle, shot, fresh, size, fs, path, tmp } = t;
  const click = sel => js(`document.querySelector(${JSON.stringify(sel)}).click()`), title = () => js('document.querySelector("#tr-t")?.innerText || ""');
  const step = async n => { await waitFor(() => js(`document.querySelector(".tr-h small")?.innerText === "${n} of 9"`), 'step ' + n); await sleep(60); };
  const next = () => click('[data-tour="next"]'), type = s => t.cdp('Input.insertText', { text: s });
  const at = sel => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  const PLAN = 'project Mine\nstart 2027-05-03\ntask 1 | Dig | 3d\ntask 2 | Pour | 2d | 1\n';

  await test('the tour: each step is done with the keyboard and the mouse', async () => {
    await fresh({ text: PLAN }); await js('commit(m => { m.tasks[0].name = "Dig deep"; })'); await settle(); await js('setView("board"); filter = "critical"; render()');
    const before = t.file(); await js('act("tour")'); await step(1);
    ok(await js('practice && D.name === "Website Launch" && view === "gantt" && document.activeElement.dataset.tour === "next"'), 'a sample, ready to go on with Enter');
    ok(/nothing is saved/.test(await js('document.querySelector("#saved").innerText')), 'the status bar says so'); await shot('tour-1');
    await key('Enter', 'Enter', 13); // the focused button; a key without its text needs the click
    if (await js('document.querySelector(".tr-h small").innerText') !== '2 of 9') await next();
    await step(2); const finish = await js('finishDay()');
    // What is around the cell can't be touched meanwhile.
    ok(await js('[["#project"], ["#toolbar [data-act=add]"], ["#tabs button"]].every(([s]) => { const e = document.querySelector(s); if (!e) return true; const r = e.getBoundingClientRect(); return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest("#tour"); })'), 'the rest of the app waits');
    await key('1', 'Digit1', 49); await waitFor(() => js('!!ed'), 'typing in the cell'); await type('10'); await key('Enter', 'Enter', 13);
    await waitFor(async () => /calculated the dates again/.test(await title()), 'the answer'); ok(await js('task(8).dur === 10 * dmin()') && await js('finishDay()') > finish, 'ten days, and a later finish'); await shot('tour-2');
    await next(); await step(3); await sleep(150);
    const b = await at('[data-bar="7"]'), y = b.y + b.h / 2, x = b.x + b.w - 2, was = await js('task(7).dur');
    await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y); for (let k = 1; k <= 8; k++) await mouse('mouseMoved', x + k * 8, y); await mouse('mouseReleased', x + 64, y);
    await waitFor(async () => /moved too/.test(await title()), 'the bar to be longer'); ok(await js('task(7).dur') > was, 'by dragging its edge'); await shot('tour-3');
    await next(); await step(4); ok(await js('focusCrit'), 'the critical path stands out'); await shot('tour-4');
    await next(); await step(5); ok(!(await js('focusCrit')), 'and then not'); await key('w', 'KeyW', 87); await waitFor(async () => /back to the first cause/.test(await title()), 'the reason'); await shot('tour-5');
    await next(); await step(6); await key('ArrowRight', 'ArrowRight', 39); await step(7); ok(await js('view') === 'overview', 'another view'); await shot('tour-7');
    await key('ArrowLeft', 'ArrowLeft', 37); await step(6); ok(await js('view') === 'gantt', 'and back'); await next(); await next(); await step(8); await next(); await step(9); await shot('tour-9'); await next();
    await waitFor(async () => /all you need/.test(await title()), 'the end'); await click('.tr-f [data-tour="leave"]');
    await waitFor(() => js('!practice && D.name === "Mine"'), 'the project again'); await settle();
    ok(t.file() === before, 'the file is as it was'); ok(await js('document.querySelector("#tour").hidden && view === "board" && filter === "critical" && undo.length === 1'), 'and so are the view, the filter and what can be undone');
    await js('doUndo()'); await settle(); ok(/Dig \|/.test(t.file()) && !/Website/.test(t.file()), 'undo takes back a change of the project, not of the tour');
  });
  await test('it can be left at any moment, and doing it "for me" works for every step', async () => {
    await js('setView("gantt"); filter = "all"; render(); act("tour")'); await step(1); await next(); await step(2);
    await key('5', 'Digit5', 53); await waitFor(() => js('!!ed'), 'typing'); await key('Escape', 'Escape', 27); ok(await js('!ed && practice'), 'Esc first leaves the cell');
    await key('Escape', 'Escape', 27); await waitFor(() => js('!practice && D.name === "Mine"'), 'and then the tour');
    await js('act("tour")'); await step(1); await next();
    for (const n of [2, 3]) { await step(n); await click('[data-tour="help"]'); await waitFor(() => js('!document.querySelector("[data-tour=help]")'), 'step ' + n + ' to be done'); await next(); }
    await step(4); await next(); await step(5); await click('[data-tour="help"]'); await waitFor(() => js('!!document.querySelector("#why") && !document.querySelector("[data-tour=help]")'), 'the reason');
    await key('n', 'KeyN', 78); await key('Delete', 'Delete', 46); ok(await js('D.tasks.length === 11'), 'keys of the chart do nothing while reading');
    // Its plan disappears (rplan was closed and opened again): the person gets their project back.
    await js('fetch("/api/start/practice-end", { method: "POST", headers: { "X-Rplan-Token": window.RPLAN_TOKEN || "" } }).catch(() => 0)');
    await click('[data-tour="leave"]'); await waitFor(() => js('!practice && D.name === "Mine" && document.querySelector("#tour").hidden'), 'the project');
  });
  await test('leaving in the middle of something never touches the project', async () => {
    const left = () => waitFor(() => js('!practice && D?.name === "Mine" && document.querySelector("#tour").hidden'), 'the project'), esc = () => key('Escape', 'Escape', 27);
    await fresh({ text: PLAN }); await js('commit(m => { m.tasks[0].name = "Dig deep"; })'); await settle(); const before = t.file();
    // A bar in the hand: Esc lets go of it, and only then of the tour.
    await js('act("tour")'); await step(1); await next(); await step(2); await next(); await step(3); await sleep(150);
    const b = await at('[data-bar="7"]'), y = b.y + b.h / 2, x = b.x + b.w - 2, was = await js('task(7).dur');
    const grab = async () => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y); for (let k = 1; k <= 8; k++) await mouse('mouseMoved', x + k * 8, y); };
    await grab(); await esc(); ok(await js('practice && !drag'), 'Esc leaves the bar where it was'); await mouse('mouseReleased', x + 64, y); await settle(); ok(await js('task(7).dur') === was, 'and it stays there');
    await grab(); await js('leaveTour()'); await left(); await mouse('mouseReleased', x + 64, y); await settle(); ok(t.file() === before, 'nor does it follow to the project');
    // A change that is still being saved, with the engine taking its time.
    await js('window.quick = window.fetch; window.fetch = async (u, o) => { const r = await quick(u, o); if (String(u).startsWith("/api/save")) await new Promise(r => setTimeout(r, 300)); return r; }');
    await js('act("tour")'); await step(1); await next(); await step(2); await click('[data-tour="help"]'); await esc(); await left(); await sleep(400); await settle();
    ok(await js('undo.length === 1 && !/Website/.test(undo[0]) && !redo.length && D.name === "Mine"'), 'it isn’t among what can be undone'); await js('window.fetch = quick');
    ok(await js('![...document.querySelectorAll("#toasts .toast")].some(t => /deadline|finish date/.test(t.innerText))'), 'nor are its messages left'); ok(t.file() === before, 'the file is as it was');
    // The X, while something is half-typed: one press is enough.
    await js('act("tour")'); await step(1); await next(); await step(2); await key('6', 'Digit6', 54); await waitFor(() => js('!!ed'), 'typing'); await type('6');
    const c = await at('.tr-card .x'); await mouse('mouseMoved', c.x + c.w / 2, c.y + c.h / 2); await mouse('mousePressed', c.x + c.w / 2, c.y + c.h / 2); await sleep(200); await mouse('mouseReleased', c.x + c.w / 2, c.y + c.h / 2); await left();
    ok(t.file() === before && await js('undo.length') === 1, 'and the project is as it was');
  });
  await test('it gives back what was there: undo, view, scale, scenario and changes from elsewhere', async () => {
    const left = () => waitFor(() => js('!practice && D?.name === "Mine" && document.querySelector("#tour").hidden'), 'the project');
    await fresh({ text: PLAN }); await js('commit(m => { m.tasks[0].name = "Dig deep"; })'); await settle(); await js('dw = 28; store("dw", 28); setView("board")');
    await js('act("tour"); act("tour")'); await step(1); await next(); await step(2); await click('[data-tour="leave"]'); await left();
    ok(await js('undo.length === 1 && view === "board" && location.hash === "#board" && dw === 28 && localStorage.getItem("rplan.dw") === "28"'), 'begun twice, it is still given back once');
    await js('api("POST", "/api/scenarios?name=Fast", D.text, ASK_PLAN).then(() => goScenario("Fast"))'); await waitFor(() => js('scenario?.name === "Fast"'), 'the scenario');
    await js('act("tour")'); await step(1); await click('[data-tour="leave"]'); await waitFor(() => js('!practice && scenario?.name === "Fast"'), 'the scenario again'); await settle();
    await js('goScenario(null)'); await waitFor(() => js('!scenario'), 'the plan'); ok(await js('undo.length') === 1, 'the plan still has its undo');
    // What is exported is what is on screen.
    await js('act("tour")'); await step(1); ok(/^project Website Launch/m.test(await js('new Promise(res => { const was = HOST.download; HOST.download = u => { HOST.download = was; fetch(u, { headers: { "X-Rplan-Token": TOKEN } }).then(r => r.text()).then(res); }; act("exp-plan"); })')), 'the sample, not the project');
    // Another program changes the file meanwhile: the change stays, and it can be undone.
    const mine = t.file(); fs.writeFileSync(t.plan, mine.replace('Pour', 'Pour slowly')); await click('[data-tour="leave"]'); await left(); await waitFor(() => js('task(2).name === "Pour slowly"'), 'the change from elsewhere');
    ok(await js('undo.length') === 2, 'it can be undone by itself'); await js('doUndo()'); await settle(); ok(await js('task(2).name === "Pour" && task(1).name === "Dig deep"'), 'and only that');
    // Home, from the palette: the tour ends.
    await js('act("tour")'); await step(1); await js('showStart()'); await waitFor(() => js('startOpen()'), 'Home'); ok(await js('!practice && document.querySelector("#tour").hidden && D.name === "Mine"'), 'without the tour on top'); await js('closeStart()');
    // A file opened from outside goes before Home, and only once.
    await js('showStart()'); await waitFor(() => js('startOpen()'), 'Home'); await t.cdp('Page.navigate', { url: t.url + '?open' }); await waitFor(() => js('typeof startOpen === "function" && !!D && !location.search'), 'the page');
    await sleep(200); ok(await js('!startOpen()'), 'the project is what is seen');
  });
  await test('the first time it is offered on the start screen, and once is enough', async () => {
    const home = path.join(tmp, 'tour-home'); fs.mkdirSync(home, { recursive: true });
    const other = await t.start(['ui', '--no-open', '--port', '7990'], { RPLAN_HOME: home }), go = async () => { await t.cdp('Page.navigate', { url: 'about:blank' }); await t.cdp('Page.navigate', { url: other.url }); await waitFor(() => js('typeof startOpen === "function" && !!document.querySelector("#start .st-tpl")'), 'the start screen'); };
    await go(); await js('localStorage.setItem("rplan.lang", "en"); localStorage.setItem("rplan.theme", "light"); localStorage.removeItem("rplan.tour")'); await go();
    ok(await js('/first time/.test(document.querySelector(".st-first").innerText) && !!document.querySelector(".st-rail [data-act=tour]")'), 'offered');
    await click('.st-first [data-act="tour"]'); await step(1); ok(await js('!startOpen()'), 'it begins'); await key('Escape', 'Escape', 27);
    await waitFor(() => js('startOpen() && D === null && !practice'), 'the start screen again'); await waitFor(() => js('!!document.querySelector("#start .st-tpl")'), 'its templates');
    ok(await js('!document.querySelector(".st-first") && !document.querySelector("#start .st-card") && !!document.querySelector(".st-rail [data-act=tour]")'), 'not offered again, but always at hand');
    ok(/tour=seen/.test(fs.readFileSync(path.join(home, 'settings'), 'utf8')) && !fs.existsSync(path.join(home, 'recent')) && !fs.existsSync(path.join(home, 'projects')), 'nothing is left of it');
    // A file that can't be opened, dropped on the tour: there is no project to go back to, so it is Home again.
    await js('act("tour")'); await step(1); await js('openPath("Z:/not/there.plan")'); await waitFor(() => js('startOpen() && !practice && !!document.querySelector("#toasts .err")'), 'the start screen and what happened');
    for (const [w, h, z] of [[390, 844, 1], [820, 1100, 1], [1100, 620, 1], [1280, 720, 1.5], [1920, 1080, 1.5]]) {
      await size(w, h); await js(`setUiZoom(${z})`); await js('act("tour")'); await step(1);
      for (let n = 1; n <= 10; n++) {
        await sleep(120); ok(await js(`(() => { const r = document.querySelector('.tr-card').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; })()`), `the card fits at ${w}×${h}, zoom ${z}, step ${n}`);
        ok(await js(`(() => { const c = document.querySelector('.tr-card').getBoundingClientRect(), e = document.querySelector('#tour .ring'); if (e.hidden) return true; const r = e.getBoundingClientRect(); return r.width * r.height > innerWidth * innerHeight * .25 || c.left >= r.right || c.right <= r.left || c.top >= r.bottom || c.bottom <= r.top; })()`), `and doesn’t cover what it shows at ${w}×${h}, step ${n}`);
        if (n < 10) await next();
      }
      await js('document.querySelector("[data-tour=new]").click()'); await waitFor(() => js('dlgKind === "new"'), 'a project of one’s own'); await js('closeDialog()');
    }
    await js('setUiZoom(1)'); await size(1500, 950); await t.cdp("Page.navigate", { url: t.url }); await waitFor(() => js(`typeof startOpen === "function" && !!D && D.name !== undefined`), "the page of the tests"); await fresh(); other.process.kill();
  });
};
