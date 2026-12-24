// The start screen, templates, new projects and what the desktop app adds to the page.
export default async t => {
  const { test, ok, js, key, waitFor, sleep, shot, fresh, size, accept, fs, path, tmp } = t;
  const click = sel => js(`document.querySelector(${JSON.stringify(sel)}).click()`), text = sel => js(`document.querySelector(${JSON.stringify(sel)})?.innerText || ''`);
  const toasts = () => js('document.querySelector("#toasts").innerText'), read = f => fs.readFileSync(f, 'utf8');
  const set = (sel, v) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const go = async url => { await t.cdp('Page.navigate', { url: 'about:blank' }); await t.cdp('Page.navigate', { url }); await waitFor(() => js('typeof startOpen === "function" && document.readyState === "complete"'), 'the page'); };
  const filled = () => waitFor(() => js('!!document.querySelector("#start .st-tpl") && !/Loading|Cargando/.test(document.querySelector("#start").innerText)'), 'the start screen to fill');
  const home = path.join(tmp, 'start-home'), folder = path.join(home, 'projects');
  const plans = { 'Bridge.plan': 'project Bridge\nstart 2026-01-05\ntask 1 | Piles | 5d | | | 100\ntask 2 | Deck | 90d | 1 | | 30 | deadline=2026-02-02\n', 'Library.plan': 'project Library with quite a long name, as names of real projects tend to be\nstart 2031-03-03\ntask 1 | Shelves | 10d\n', 'Broken.plan': 'task nonsense\n', 'Done.plan': 'project Done\nstart 2026-01-05\ntask 1 | All | 5d | | | 100\n' };
  const old = path.join(tmp, 'old projects'); fs.mkdirSync(old, { recursive: true }); fs.mkdirSync(home, { recursive: true });
  for (const [f, body] of Object.entries(plans)) fs.writeFileSync(path.join(old, f), body);
  const LIGHT = 'localStorage.setItem("rplan.theme", "light")';
  const other = await t.start(['ui', '--no-open', '--port', '7980'], { RPLAN_HOME: home });

  await test('without a project the start screen comes up, says where files go and offers the language', async () => {
    await go(other.url); await js('localStorage.setItem("rplan.lang", "en"); ' + LIGHT); await go(other.url); await filled();
    ok(await js('startOpen() && D === null && document.title === "rplan"'), 'nothing is open');
    ok((await text('#start footer')).includes(folder), await text('#start footer'));
    ok(await js('document.querySelectorAll("#start .st-tpl").length') === 8, 'eight templates');
    ok(/The projects you open will appear here/.test(await text('#start')), 'nothing recent yet');
    ok(await js('document.activeElement.matches(".st-new")'), 'ready for Enter'); ok(await js('[...document.querySelectorAll("#start .st-tpl")].every(b => b.querySelectorAll(".stamp>span").length > 3 && b.querySelectorAll(".stamp b:not(.p)").length > 8)'), 'each with a picture of its plan');
    await shot('start-first');
    await key('n', 'KeyN', 78); await key('Escape', 'Escape', 27); await key('Delete', 'Delete', 46);
    ok(await js('startOpen() && !document.querySelector("dialog[open]")'), 'keys of the chart do nothing here');
    await click('#start [data-act="lang:es"]');
    await waitFor(async () => /Lanzamiento de un sitio web/.test(await text('#start')), 'the templates in Spanish');
    ok(/Tus proyectos/.test(await text('#start')) && await js('document.documentElement.lang') === 'es', 'and the rest');
    await waitFor(() => /lang=es/.test(read(path.join(home, 'settings'))), 'the computer to remember it');
    await click('#start [data-act="lang:en"]'); await waitFor(async () => /Website launch/.test(await text('#start')), 'English again');
  });
  await test('a new project from a template: preview, calendar, folder and file', async () => {
    await click('#start [data-act="template:renovation"]');
    await waitFor(() => js('document.querySelectorAll(".tplrows>div").length > 20'), 'the preview');
    ok(await js('document.querySelector("#np-name").value === "Home renovation" && document.activeElement.id === "np-name"'), 'a name to accept or type over');
    const start = await js('document.querySelector("#np-start").value'), today = await js('localDate()');
    ok(start > today && ![0, 6].includes(new Date(start + 'T12:00').getDay()), 'the next working day: ' + start);
    await waitFor(() => js('document.querySelectorAll("#np-country option").length === 6'), 'the countries');
    ok(await js('document.querySelectorAll(".np-opt").length === 9 && document.querySelector(".np-opt.on").innerText.startsWith("Home renovation") && !!document.querySelector(".tplrows .when u")'), 'all of them in sight, the chosen one marked, with its months');
    await shot('start-new');
    const finish = () => text('.tplhead b'), was = await finish();
    await set('#np-start', '2027-03-01'); await waitFor(async () => (await finish()) !== was, 'the finish to follow the start');
    const five = await finish(); await click('[data-act="np-day:Sat"]'); await waitFor(async () => (await finish()) !== five, 'Saturdays to count');
    ok(await js('document.querySelector(`[data-act="np-day:Sat"]`).getAttribute("aria-pressed")') === 'true', 'Saturday is on');
    await set('#np-hours', 'whenever'); await waitFor(() => js('!!document.querySelector(".np-side .empty")'), 'what is wrong with the hours');
    await set('#np-hours', '07:00-15:00'); await waitFor(() => js('!!document.querySelector(".tplrows")'), 'the preview again');
    await set('#np-country', 'CO'); await sleep(200); await set('#np-name', 'My kitchen'); await key('Enter', 'Enter', 13);
    await waitFor(() => js('D?.name === "My kitchen" && !startOpen()'), 'the project');
    const body = read(path.join(folder, 'My kitchen.plan'));
    for (const has of ['start 2027-03-01', 'week Mon-Sat 07:00-15:00', 'holiday every', 'Demolition and removal']) ok(body.includes(has), `${has} is missing:\n${body.slice(0, 600)}`);
    ok(await js('document.title') === 'My kitchen · rplan', 'the title'); await sleep(300); await shot('start-created');
  });
  await test('it remembers the calendar, never overwrites, and numbers a suggested name', async () => {
    await js('act("new")'); await waitFor(() => js('dlgKind === "new" && document.querySelector("#np-country").value === "CO"'), 'the dialog');
    ok(await js('document.querySelector("#np-hours").value === "07:00-15:00" && document.querySelector(`[data-act="np-day:Sat"]`).classList.contains("on")'), 'the same week');
    const before = read(path.join(folder, 'My kitchen.plan'));
    await click('[data-act="np-create"]'); await waitFor(async () => /Type a name/.test(await toasts()), 'the name is asked for');
    await set('#np-name', 'My kitchen'); await click('[data-act="np-create"]');
    await waitFor(async () => /already exists/.test(await toasts()), 'the refusal');
    ok(await js('document.querySelector("#dlg").open') && read(path.join(folder, 'My kitchen.plan')) === before, 'nothing was touched');
    await js('closeDialog()');
    for (const n of ['Event', 'Event 2']) { await js('showStart()'); await filled(); await click('#start [data-act="template:event"]'); await waitFor(() => js('document.querySelector("#np-name")?.value === "Event"'), 'the name'); await click('[data-act="np-create"]'); await waitFor(() => js(`D.name === ${JSON.stringify(n)} && !startOpen()`), n); }
    await js('showStart()'); await filled(); await click('#start [data-act="start-sample"]'); await waitFor(() => js('D.name === "Website Launch" && !startOpen()'), 'the sample');
    ok(await js('Math.abs(ymd(D.start) - ymd(localDate())) < 15 * 864e5 && D.tasks.some(t => t.pct === 100) && D.tasks.some(t => t.pct === 0)'), 'under way today, not months ago');
  });
  await test('recent projects say how they are doing; missing ones can be taken off the list', async () => {
    fs.appendFileSync(path.join(home, 'recent'), Object.keys(plans).map((f, k) => `${k}\t${path.join(old, f)}\t\n`).join('') + `1\t${path.join(old, 'Gone.plan')}\tGarden\n`);
    await key('g', 'KeyG', 71); await key('h', 'KeyH', 72); await filled();
    const row = async n => (await js('[...document.querySelectorAll("#start .st-list li")].map(l => l.innerText)')).find(l => l.includes(n)) || '';
    ok(/can’t be read\. Check line 1/.test(await row('Broken')), await row('Broken')); ok(/^line 1: /.test(await js('document.querySelector("#start small.bad[title]").title')), 'the detail in the tooltip');
    ok(/1 task past its deadline/.test(await row('Bridge')) && /Finishes/.test(await row('Bridge')), await row('Bridge'));
    ok(/Starts Mon/.test(await row('Library')), await row('Library')); ok(/Finished/.test(await row('Done')), await row('Done'));
    ok(/can’t be read/.test(await row('Broken')), await row('Broken')); ok(/isn’t there/.test(await row('Garden')), await row('Garden')); ok(/open now/.test(await row('Website Launch')), 'the open one');
    await shot('start-recent');
    ok(await js('[...document.querySelectorAll("#start .st-list li")].filter(l => /Bridge|Library/.test(l.innerText)).every(l => l.querySelectorAll(".stamp>span").length > 0)'), 'with a picture of their plan');
    const shown = () => js('[...document.querySelectorAll("#start .st-list li")].filter(l => l.offsetParent).length'), total = await js('document.querySelectorAll("#start .st-list li").length');
    ok(await shown() < total && await shown() >= 3, 'one row of them'); await click('[data-act="start-all"]'); ok(await shown() === total && /Show fewer/.test(await text('[data-act="start-all"]')), 'all of them'); await click('[data-act="start-all"]');
    await js(`[...document.querySelectorAll('#start .st-list li')].find(l => l.innerText.includes('Garden')).querySelector('.x').click()`);
    await waitFor(async () => !(await row('Garden')), 'it to go'); ok(!read(path.join(home, 'recent')).includes('Garden'), 'for good');
    await key('Escape', 'Escape', 27); ok(await js('!startOpen() && D.name === "Website Launch"'), 'Esc goes back to the project');
    ok(await js('(() => { const was = LANG; LANG = "es"; Object.defineProperty(navigator, "languages", { value: ["es"], configurable: true }); const l = countriesHere([{ code: "CO", name: "" }, { code: "US", name: "" }, { code: "MX", name: "" }]); LANG = was; delete navigator.languages; return l.map(c => c.name).join(); })()') === 'México,Colombia,Estados Unidos', 'Mexico first when Spanish does not say where, and the names in Spanish');
    await js('showStart()'); await filled(); await js(`[...document.querySelectorAll('#start .st-card')].find(l => l.innerText.includes('Library')).click()`);
    await waitFor(() => js('D.name.startsWith("Library") && !startOpen()'), 'the project from another folder');
    await js('commit(m => { m.name = "Library"; })'); ok(read(path.join(old, 'Library.plan')).startsWith('project Library\n'), 'edited where it is');
  });
  await test('the Home button goes to the start screen and back, also from inside the page', async () => {
    ok(await js('document.querySelector("#home").innerText.trim() === "Home" && document.querySelector("#home").getBoundingClientRect().right <= document.querySelector("#project").getBoundingClientRect().left'), 'beside the name of the project');
    await click('#home'); await filled(); ok(/Back to “Library”/.test(await text('.st-back')), 'the way back has a name'); ok(await js('document.activeElement.matches("#start .st-card")'), 'Enter goes on with the last project');
    await t.cdp('Page.reload'); await waitFor(() => js('typeof startOpen === "function" && startOpen() && !!D'), 'the start screen after loading the page again'); await filled();
    await click('.st-back'); ok(await js('!startOpen() && D.name === "Library"'), 'back'); await t.cdp('Page.reload'); await sleep(200); await waitFor(() => js('typeof startOpen === "function" && !!D'), 'the page'); ok(await js('!startOpen()'), 'and there it stays');
    await size(390, 844); await waitFor(() => js('document.querySelector("#home").offsetWidth >= 40 && getComputedStyle(document.querySelector("#home .lbl")).display === "none"'), 'an icon on the phone'); await size(1500, 950);
  });
  await test('without the system’s dialogs, addresses can be typed: open and save as', async () => {
    await js('act("open")'); await waitFor(() => js('!!document.querySelector("#open-path") && !!document.querySelector("#dlg .fileit")'), 'the field and the list');
    await set('#open-path', path.join(old, 'nope.plan')); await click('[data-act="open-path"]'); await waitFor(async () => /doesn't exist/.test(await toasts()), 'the explanation');
    await set('#open-path', path.join(old, 'Bridge.plan')); await click('[data-act="open-path"]'); await waitFor(() => js('D.name === "Bridge"'), 'the project');
    await js('act("save-as")'); await waitFor(() => js('dlgKind === "save-as"'), 'the dialog'); await shot('start-save-as');
    await click('[data-act="sa-ok"]'); await waitFor(() => js('!document.querySelector("#dlg").open'), 'saving onto itself is harmless');
    await js('act("save-as")'); await set('#sa-name', 'Done'); await click('[data-act="sa-ok"]'); await waitFor(async () => /Done\.plan already exists/.test(await toasts()), 'no overwriting');
    await set('#sa-name', 'Bridge v2'); await click('[data-act="sa-ok"]'); await waitFor(() => js('/Bridge v2\\.plan$/.test(D.path)'), 'the new file');
    ok(read(path.join(old, 'Bridge v2.plan')) === plans['Bridge.plan'], 'a faithful copy');
  });
  await test('importing with nothing open makes a new project', async () => {
    const third = await t.start(['ui', '--no-open', '--port', '7985'], { RPLAN_HOME: home });
    await go(third.url); await filled();
    ok(await js('LANG') === 'en', 'the language comes along');
    await key('o', 'KeyO', 79, 2); await waitFor(() => js('document.querySelectorAll("#dlg .fileit").length > 3'), 'the projects of the folder'); await js('closeDialog()'); await click('#start [data-act="start-import"]');
    await js(`(() => { const d = new DataTransfer(), i = document.querySelector('#file'); d.items.add(new File(['Task,Duration\\nDig,3\\nPour,2\\n'], 'Pool.csv')); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await waitFor(() => js('dlgKind === "import" && !!document.querySelector(`[data-act="imp-go:new"]`)'), 'the preview'); ok(await js('!document.querySelector(`[data-act="imp-go:replace"]`)'), 'there is nothing to replace'); await click('[data-act="imp-go:new"]');
    await waitFor(() => js('D?.tasks.length === 2 && !startOpen()'), 'the project'); ok(fs.existsSync(path.join(folder, 'Pool.plan')), 'in the usual folder');
    third.process.kill();
  });
  await test('an empty project takes a template and keeps its name; undo takes it back', async () => {
    await go(t.url); await fresh({ text: 'project Shed\nstart 2027-05-03\nweek Sat 08:00-12:00\ntask 1 | X | 1d\n' });
    await js('commit(m => { m.tasks = []; })'); await waitFor(() => js('!!document.querySelector("[data-act=start-template]")'), 'the welcome');
    await click('[data-act="start-template"]'); await waitFor(() => js('dlgKind === "new" && !!document.querySelector(".tplrows")'), 'the templates');
    ok(await js('!document.querySelector("#np-name") && document.querySelectorAll(".np-opt").length === 8'), 'only which one');
    await js('document.querySelector(".np-opt").focus()'); await key('ArrowDown', 'ArrowDown', 40); ok(await js('document.activeElement === document.querySelectorAll(".np-opt")[1] && document.activeElement.getAttribute("aria-checked") === "true"'), 'the arrows go through them');
    await key('ArrowUp', 'ArrowUp', 38); await key('ArrowUp', 'ArrowUp', 38); ok(await js('document.activeElement === [...document.querySelectorAll(".np-opt")].at(-1) && document.activeElement.getBoundingClientRect().bottom <= document.querySelector(".np-pick").getBoundingClientRect().bottom + 1'), 'round to the last one, in sight'); await shot('start-fill');
    await click('[data-act="np-create"]'); await waitFor(() => js('D.tasks.length > 20'), 'the tasks');
    ok(t.file().startsWith('project Shed\nstart 2027-05-03\n') && /week Sat 08:00-12:00/.test(t.file()) && /Before day one/.test(t.file()), t.file().slice(0, 300));
    await js('doUndo()'); await waitFor(() => js('D.tasks.length === 0'), 'undo');
  });
  await test('the window: colours, a slow save in the title, and closing after the last change', async () => {
    await js('act("theme:light")'); await js('window.__said = []; window.ipc = { postMessage: m => __said.push(m) }; act("theme:dark")');
    await waitFor(() => js('__said.some(m => m === "theme dark #14191C #E7ECEF")'), 'the colours of the title bar'); await js('act("theme:light")');
    await js('window.__free = null; window.__fetch = fetch; window.fetch = (u, o) => /save/.test(u) ? new Promise(r => { __free = () => r(__fetch(u, o)); }) : __fetch(u, o); commit(m => { m.name = "Slow"; }); 0');
    await waitFor(() => js('/Not saved yet/.test(document.title)'), 'the title to say so');
    await js('void rplanClosing()'); await sleep(100); ok(!(await js('__said.includes("close")')), 'waits for the change');
    await js('__free()'); await waitFor(() => js('__said.includes("close")'), 'and then closes');
    ok(await js('document.title') === 'Slow · rplan' && t.file().startsWith('project Slow\n'), 'saved');
    await js('__said = []; window.fetch = (u, o) => /save/.test(u) ? Promise.reject(new Error("gone")) : __fetch(u, o); commit(m => { m.name = "Lost"; }); void rplanClosing()');
    await waitFor(() => js('document.querySelector("#ask").open && __said.join() === "wait"'), 'the question'); await accept(false);
    await waitFor(() => js('__said.join() === "wait,stay"'), 'staying'); await js('window.fetch = __fetch; delete window.ipc; document.querySelectorAll("#toasts .toast").forEach(t => t.remove())');
  });
  await test('looks right in the dark, in Spanish and on a phone', async () => {
    await go(other.url); await filled().catch(() => {}); await js('showStart()'); await filled();
    await js('act("theme:dark"); act("lang:es")'); await waitFor(async () => /Lanzamiento/.test(await text('#start')), 'Spanish');
    await size(1440, 900); await shot('start-dark-es'); await js('act("template:thesis")'); await waitFor(() => js('!!document.querySelector(".tplrows")'), 'the preview'); await sleep(200); await shot('start-new-dark-es'); await js('closeDialog()');
    for (const theme of ['light', 'dark']) {
      await size(390, 844); await js(`act("theme:${theme}")`); await sleep(150); await js('document.querySelector("#start").scrollTop = 0'); await shot('start-phone-' + theme);
      ok(await js('document.querySelector("#start").scrollWidth <= 390'), 'no sideways scrolling');
    }
    await js('document.querySelector("#start").scrollTop = 1100'); await shot('start-phone-more');
    await js('act("template:move")'); await waitFor(() => js('!!document.querySelector(".tplrows")'), 'the preview'); await sleep(200); await shot('start-phone-new');
    ok(await js('[...document.querySelectorAll("#dlg button:not(.np-opt), #dlg input, #dlg select, .np-pick")].filter(e => e.offsetParent).every(e => e.getBoundingClientRect().right <= 390)'), 'everything fits');
    await js('closeDialog(); act("lang:en")'); await size(1500, 950); await go(t.url); other.process.kill();
  });
};
