// Why a date is what it is, fixes and leveling with a look first, risk, scenarios, health and the verdict.
export default async t => {
  const { test, ok, js, key, rect, mouse, waitFor, sleep, settle, shot, file, taskLine, fresh, accept, size, replaceProject, demo, plan, fs, path } = t;
  const text = s => js(`document.querySelector(${JSON.stringify(s)})?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  const has = s => js(`!!document.querySelector(${JSON.stringify(s)})`);
  const click = s => js(`document.querySelector(${JSON.stringify(s)}).click()`);
  const until = (s, what = s) => waitFor(() => has(s), what, 8000);
  const says = (s, re) => waitFor(async () => re.test(await text(s)), `${s} to say ${re}`, 8000).catch(async e => { throw new Error(`${e.message}: ${await text(s)}`); });
  const set = (s, v) => js(`(() => { const e = document.querySelector(${JSON.stringify(s)}); if (e.type === 'checkbox') e.checked = ${JSON.stringify(v)}; else e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const scFile = n => path.join(path.dirname(plan), '.rplan-scenarios', path.basename(plan), n + '.plan');
  const calm = async () => { await settle(); await js('chain'); await sleep(60); };
  const makeSc = async name => { await js('act("scenarios")'); await until('#sc-name'); await js(`document.querySelector('#sc-name').value = ${JSON.stringify(name)}`); await click('[data-act="sc-create"]'); await waitFor(() => js(`scenario?.name === ${JSON.stringify(name)}`), 'the scenario to open'); };
  const sureText = demo.replace(/^start .*$/m, m => m + '\nrisk default 75%-200%');

  /* ---------- the verdict ---------- */
  await test('verdict: names the work that really holds the finish', async () => {
    const at = (req, ana) => demo.replace(/^start .*$/m, m => m + '\nstatus 2026-11-17').replace(/^(.*\| Requirements \|.*\| )100/m, `$1${req}`).replace(/^(.*\| UX design \|.*\| )Bo/m, ana ? '$1Ana' : '$1Bo');
    for (const [name, text0] of [['two under way', at(40)], ['one under way', at(100)], ['somebody over-booked', at(40, true)]]) {
      await fresh({ text: text0 }); await js('setView("overview")'); await waitFor(async () => /The main cause is|on the critical path/.test(await text('.ov-verdict')), name);
      const v = await text('.ov-verdict'), who = /main cause is “([^”]+)”|“([^”]+)” is on the critical path/.exec(v).slice(1).find(Boolean), chain = await js('qaKnown(whyUrl(lastTask().id)).chain.map(c => c.name)'); ok(chain.includes(who), `${name}: ${who} is not on the chain ${chain}`);
      // The proof: with that work done the project finishes earlier.
      const [a, b] = await js(`(async () => { const m = model(); m.tasks.find(t => t.name === ${JSON.stringify(who)}).pct = 100; const j = await api('POST', '/api/whatif', toText(m).text); return [D.finish, j.finish]; })()`); ok(b < a, `${name}: finishing ${who} doesn't bring the finish forward (${a} → ${b})`);
    }
  });

  /* ---------- why this date ---------- */
  await test('why: the reasons go back to the start of the project and each one opens its task', async () => {
    await fresh(); await js('document.querySelector("[data-row=\\"8\\"] .num").click()'); await key('w', 'KeyW', 87);
    await says('[data-section=why]', /because it waits for “Integration”/); const s = await text('[data-section=why]');
    ok(/Kickoff/.test(s) && /when the project starts/.test(s), 'up to the root: ' + s); ok(/To start earlier/.test(s) && /if it is delayed|can be delayed/.test(s), 'what would have to change and how much room: ' + s);
    await js('[...document.querySelectorAll("[data-section=why] [data-act]")].find(b => /^\\s*Frontend/.test(b.textContent)).click()'); await says('[data-section=why]', /because it waits for “UX design”/);
    ok(await js('primary') === 5, 'the step opens its task');
  });
  await test('why: the chain lights up on the chart and Esc puts it back', async () => {
    await js('sel = new Set([9]); primary = 9; render()'); await waitFor(() => js('!!qaKnown(whyUrl(9))'), 'the answer'); await js('act("why-chain")'); await says('#strips', /Tasks that determine the date of “Launch”/);
    ok(await js('primary') === 9, 'the task stays selected'); await js('act("lit-off")'); ok(!(await text('#strips')).includes('Launch'), 'and it goes away');
  });
  await test('why: follows the plan when it changes', async () => {
    await js('sel = new Set([8]); primary = 8; inspOpen = true; render()'); await says('[data-section=why]', /Integration/);
    await js('commit(m => { m.tasks.find(t => t.id === 8).constraint = { kind: "snet", at: (D.tasks.find(t => t.id === 8).es + 14 * 1440) }; })').catch(() => 0); await calm();
    await js('commit(m => { m.tasks.find(t => t.id === 8).deps = []; })'); await calm(); await waitFor(async () => !/waits for “Integration”/.test(await text('[data-section=why] > .secb > p')), 'the new reason'); await js('act("undo")');
  });

  /* ---------- fixes and leveling ---------- */
  await test('fixes: nothing changes before Apply, what is applied is what was shown, and Undo brings it back', async () => {
    await fresh(); const before = file(); await js('openMenu("issues", document.querySelector(".probs"))'); await says('#menu', /Reassign “Content writing” from Ana to Cy/);
    await js('document.querySelector(\'#menu [data-act^="fixes:who"]\').click()'); await until('#fx-1'); await until('#dlg .cmp-t'); ok(file() === before, 'only a look');
    const cost = await js('document.querySelector("#dlg .cmp-t").innerText'); ok(/Finish/.test(cost) && /Cost/.test(cost) && /Over-booked/.test(cost), cost);
    await js('document.querySelector("#fx-1").click()'); await waitFor(() => js('!!document.querySelector("#dlg [data-act=fx-apply]:not([disabled])")'), 'the second preview'); ok(file() === before, 'another look');
    await js('document.querySelector("#fx-0").click()'); await waitFor(() => js('!!document.querySelector("#dlg [data-act=fx-apply]:not([disabled])")'), 'the preview'); await click('#dlg [data-act=fx-apply]'); await calm();
    ok(/\| Cy \|/.test(taskLine(6)), 'applied: ' + taskLine(6)); ok(await js('D.loads.every(l => !l.over)'), 'and nobody is over-booked');
    await click('.t-undo'); await calm(); ok(file() === before, 'undone');
  });
  await test('fixes: a problem never offers a dead end', async () => {
    await js('setView("overview")'); await sleep(400);
    ok(!(await js('issues().some(x => x.icon === "behind" && x.fixes.some(f => f[0].startsWith("fixes:")))')), 'without a status date there is nothing to propose for a task that is behind');
    await waitFor(() => js('!!qaKnown("/api/fixes")'), 'the fixes'); ok(await js('issues().filter(x => x.fixes.some(f => f[0].startsWith("fixes:"))).every(x => x.best)'), 'every “See fixes” has something behind it');
  });
  await test('leveling: options change the preview, not the plan', async () => {
    await fresh(); const before = file(); await js('act("level")'); await until('#lv-apply:not([disabled])'); await says('#dlg .lead', /1 day later/);
    await click('#lv-slack'); await says('#dlg .lead', /finish date stays|No task can move/); ok(file() === before, 'only a look'); await click('#lv-slack'); await until('#lv-apply:not([disabled])'); await says('#dlg .lead', /1 day later/);
    await click('#lv-apply'); await calm(); ok(/delay=/.test(file()), 'applied'); await click('.t-undo'); await calm(); ok(file() === before, 'undone');
  });
  await test('health: says what is wrong, why it matters and shows the tasks', async () => {
    await js('act("health")'); await until('#dlg .health li'); ok(await js('document.querySelectorAll("#dlg .health li").length') === 14, 'the 14 checks'); const s = await text('#dlg'); ok(/meets \d+ of the \d+/.test(s) && /Not measured/.test(s) && !/%/.test(s), s);
    await js('document.querySelector(\'#dlg [data-act^="health-show"]\').click()'); await says('#strips', /Few links have a lag/); await js('act("lit-off")');
  });

  /* ---------- risk ---------- */
  await test('risk: explains itself first, and then says how sure the date is', async () => {
    await fresh(); await js('act("risk")'); await says('#dlg', /Each task has an optimistic/); await click('[data-act="rk-start:75-200"]'); await calm(); ok(/^risk default 75%-200%/m.test(file()), 'saved in the plan');
    await says('#dlg', /Based on 2,000 simulations/); const s = await text('.rk-lead'); ok(/There is an? \d+% chance of finishing by the deadline, Fri, Dec 11/.test(s) && /For a 90% chance of making it, promise/.test(s), s);
    const again = await js('api("GET", "/api/risk?seed=1&runs=2000").then(r => r.finish.chance)'), first = await js('qaKnown("risk:2000").finish.chance'); ok(again === first, 'the same plan gives the same answer');
  });
  await test('risk: the target moves with the keyboard, the mouse and the date box', async () => {
    const now = () => js('+document.querySelector("#rk-chart").getAttribute("aria-valuenow")'), out = () => text('#rk-out'), a = await now(), p = parseInt(await out());
    await js('document.querySelector("#rk-chart").focus()'); await key('ArrowRight', 'ArrowRight', 39); await key('ArrowRight', 'ArrowRight', 39); await key('ArrowRight', 'ArrowRight', 39); ok(await now() === a + 3 && parseInt(await out()) > p, `later is surer: ${await out()}`);
    const r = await rect('#rk-chart'); await mouse('mousePressed', r.x + 60, r.y + 80); await mouse('mouseReleased', r.x + 60, r.y + 80); ok(await now() < a, 'a click moves it'); ok(parseInt(await out()) < p || /less/.test(await out()), await out());
    await set('#rk-date', '2026-12-11'); ok(await now() === a, 'and so does typing a date'); ok(/%/.test(await js('document.querySelector("#rk-chart").getAttribute("aria-valuetext")')), 'said to screen readers');
    await click('#dlg .ov-table summary'); ok(await js('document.querySelectorAll("#dlg .ov-table tr").length') === 11, 'as a table'); await js('closeDialog()');
  });
  await test('risk: a task has its own estimate, in order, and can lose it', async () => {
    await js('sel = new Set([5]); primary = 5; ovDetail("estimate", "[data-est=\\"0\\"]")'); await until('#est-2'); await click('[data-act="est:80-120"]'); await calm(); ok(/est=\S+\/6d\/\S+/.test(taskLine(5)), taskLine(5));
    await set('#est-2', '12d'); await calm(); ok(/\/12d/.test(taskLine(5)), taskLine(5)); await set('#est-1', '15d'); await calm(); ok(/\/15d\/15d/.test(taskLine(5)), 'they always go up: ' + taskLine(5));
    const keep = taskLine(5); await set('#est-0', 'soon'); await calm(); ok(taskLine(5) === keep, 'nonsense is refused'); await click('[data-act="est-clear"]'); await calm(); ok(!/est=/.test(taskLine(5)), taskLine(5));
  });
  await test('risk: only runs again when the plan changes', async () => {
    await fresh({ text: sureText }); await js(`window.__asks = 0; window.__api = api; api = function (m, u) { if (/api.risk/.test(u)) __asks++; return __api.apply(this, arguments); }; setView('overview')`);
    await waitFor(() => js('!!qaKnown("risk:2000")'), 'the answer', 10000); const n = await js('__asks'); await js('render(); setView("gantt"); setView("overview"); render()'); await sleep(600); ok(await js('__asks') === n, 'the same plan is not run again');
    await js('commit(m => { m.tasks.find(t => t.id === 5).dur += 480; })'); await waitFor(() => js(`__asks > ${n}`), 'a new run'); await js('api = __api'); await says('[data-card=risk]', /chance of finishing/);
  });

  /* ---------- scenarios ---------- */
  await test('scenarios: what is changed inside one never touches the plan', async () => {
    await fresh(); const before = file(); await makeSc('Two crews'); await js('commit(m => { m.tasks.find(t => t.id === 5).dur = 960; })'); await calm();
    ok(file() === before, 'the plan is as it was'); ok(/Frontend \| 2d/.test(fs.readFileSync(scFile('Two crews'), 'utf8')), 'the change is in the scenario'); await says('#strips', /Scenario “Two crews” · finishes 2 days earlier, −\$2,240/);
    ok(await js('undo.length') === 1, 'with its own undo'); await js('act("undo")'); await calm(); await says('#strips', /same finish/); await js('act("redo")'); await calm();
  });
  await test('scenarios: a reload comes back to it, another tab stays in the plan', async () => {
    await js('window.__stale = true; location.reload()'); await waitFor(() => js('window.__stale !== true && typeof D !== "undefined" && !!D && !!document.querySelector("[data-row]")'), 'the reload'); await says('#strips', /Two crews/); ok(await js('D.tasks.find(t => t.id === 5).edur') === 960, 'with its work');
    ok(/Frontend \| 6d/.test(await js('fetch("/api/project", { headers: { "X-Rplan-Token": TOKEN } }).then(r => r.json()).then(j => j.text)')), 'who doesn\'t ask for the scenario gets the plan');
  });
  await test('scenarios: leaving keeps it, and both keep their undo', async () => {
    await js('commit(m => { m.tasks.find(t => t.id === 5).dur = 1440; })'); await calm(); await click('[data-act="sc-leave"]'); await waitFor(() => js('!scenario'), 'the plan'); ok(await js('D.tasks.find(t => t.id === 5).edur') === 2880 && await js('undo.length') === 0, 'the plan, with nothing to undo');
    await js('goScenario("Two crews")'); await waitFor(() => js('!!scenario'), 'the scenario'); ok(await js('undo.length') === 1, 'its undo is still there'); await js('act("undo")'); await calm(); ok(await js('D.tasks.find(t => t.id === 5).edur') === 960, 'and works');
  });
  await test('scenarios: compare says what changes, and applying can be undone', async () => {
    const before = file(); await js('act("sc-apply")'); await until('#cv-apply:not([disabled])'); await says('#dlg', /4 tasks change dates/); ok(file() === before, 'only a look'); await click('#cv-apply'); await waitFor(() => js('!scenario'), 'the plan'); await calm();
    ok(/Frontend \| 2d/.test(file()), 'the plan has it'); ok(fs.existsSync(scFile('Two crews')), 'the scenario is kept'); await click('.t-undo'); await calm(); ok(file() === before, 'and Undo brings the plan back');
  });
  await test('scenarios: rename, delete and bring back', async () => {
    await js('act("scenarios")'); await until('[data-act="sc-rename"]'); await click('[data-act="sc-rename"]'); await until('#sc-ren'); await sleep(80); await js('document.querySelector("#sc-ren").value = "One crew"'); await key('Enter', 'Enter', 13); await waitFor(() => fs.existsSync(scFile('One crew')), 'the new name'); ok(!fs.existsSync(scFile('Two crews')), 'and not the old one');
    await until('[data-act="sc-delete"]'); await click('[data-act="sc-delete"]'); await waitFor(() => !fs.existsSync(scFile('One crew')), 'it to go'); await until('.scgone'); await click('.scgone [data-act="sc-undelete"]'); await waitFor(() => fs.existsSync(scFile('One crew')), 'it to come back'); ok(/Frontend \| 2d/.test(fs.readFileSync(scFile('One crew'), 'utf8')), 'as it was'); await js('closeDialog()');
  });
  await test('scenarios: one deleted from another window can be kept', async () => {
    await js('goScenario("One crew")'); await waitFor(() => js('!!scenario'), 'the scenario'); const plan0 = file(); fs.rmSync(scFile('One crew'));
    await js('void commit(m => { m.tasks.find(t => t.id === 5).dur = 480; })'); await accept(); await waitFor(() => fs.existsSync(scFile('One crew')), 'it to be written again'); await calm(); ok(/Frontend \| 1d/.test(fs.readFileSync(scFile('One crew'), 'utf8')), 'with the last change'); ok(file() === plan0, 'the plan was not touched');
    fs.rmSync(scFile('One crew')); await js('void commit(m => { m.tasks.find(t => t.id === 5).dur = 960; })'); await accept(false); await waitFor(() => js('!scenario'), 'the plan'); ok(file() === plan0, 'still untouched');
    // Another request finds out first (here, one that reads the project): the change on its way is still the one that is saved.
    await js(`api('POST', '/api/scenarios?name=One%20crew', D.text, ASK_PLAN)`); await js('goScenario("One crew")'); await waitFor(() => js('!!scenario'), 'the scenario again'); await calm(); fs.rmSync(scFile('One crew'));
    await js(`{ const late = fetch; window.fetch = (u, o) => String(u).startsWith('/api/save') ? new Promise(r => setTimeout(r, 150)).then(() => late(u, o)) : late(u, o); void api('GET', '/api/project'); void commit(m => { m.tasks.find(t => t.id === 5).dur = 1440; }).finally(() => window.fetch = late); }`);
    await waitFor(() => js('window.fetch.toString().includes("native")'), 'the change to be refused'); await accept(); await waitFor(() => fs.existsSync(scFile('One crew')), 'it to be written again'); await calm(); ok(/Frontend \| 3d/.test(fs.readFileSync(scFile('One crew'), 'utf8')), 'the change that arrived second: ' + /.*Frontend.*/.exec(fs.readFileSync(scFile('One crew'), 'utf8'))); ok(file() === plan0, 'and not the plan');
    await js('goScenario(null)'); await waitFor(() => js('!scenario'), 'the plan'); await calm();
  });
  await test('compare: against a baseline and an earlier version', async () => {
    await fresh(); await js('act("baseline:0")'); await calm(); await js('commit(m => { m.tasks.find(t => t.id === 5).dur += 960; })'); await calm(); await js('act("compare")'); await until('#cv-a'); await set('#cv-a', 'base:0'); await until('#cv-b'); await set('#cv-b', 'current'); await says('#dlg', /tasks change dates/); await says('#dlg', /2 days later/);
    await js('[...document.querySelectorAll("#cv-a option")].find(o => o.value.startsWith("history:")) && (() => { const s = document.querySelector("#cv-a"); s.value = [...s.options].filter(o => o.value.startsWith("history:")).at(-1).value; s.dispatchEvent(new Event("change", { bubbles: true })); })()'); await until('#dlg .cmp-t'); await js('closeDialog()');
  });

  /* ---------- everywhere ---------- */
  await test('Spanish has no English left in it, on every size and theme', async () => {
    const english = /\b(the|because|finish|tasks|days|waits|starts|chance|plan is|earlier|later|over-booked|undo|apply|leave|compare)\b/i;
    for (const [w, h, theme] of [[390, 844, 'dark'], [820, 1100, 'light'], [1440, 900, 'dark']]) {
      await fresh({ text: sureText, width: w, height: h, settings: { lang: 'es', theme } }); const look = async what => { await sleep(80); const s = (await js(`document.querySelector(${JSON.stringify(what)}).innerText`)).replace(/^.*\d{1,2}:\d{2}.* · .*$/gm, '').replace(/Backend API|Content writing|QA & fixes|Website Launch|UX design/g, ''); ok(!english.test(s), `${w}: ${what}: “${english.exec(s)?.[0]}” in ${s.slice(0, 900)}`); ok(await js('document.documentElement.scrollWidth <= innerWidth'), `${w}: too wide`); };
      await js('act("why:8")'); await until('[data-section=why] .why-chain'); await look('[data-section=why]'); await look('[data-section=estimate]');
      await js('act("fixes:who:Ana")'); await until('#dlg .cmp-t'); await look('#dlg'); await js('act("level")'); await until('#lv-apply:not([disabled])'); await look('#dlg'); await js('act("health")'); await until('#dlg .health'); await look('#dlg');
      await js('act("risk")'); await until('#rk-chart svg'); await look('#dlg'); await js('closeDialog()'); await makeSc('Prueba'); await js('commit(m => { m.tasks.find(t => t.id === 5).dur = 960; })'); await calm(); await until('.strip.sc'); await look('#strips'); await js('act("scenarios")'); await until('.scrow'); await look('#dlg'); await js('act("compare")'); await until('#dlg .cmp-t'); await look('#dlg'); await js('closeDialog()'); await js('act("sc-delete")'); await waitFor(() => js('!scenario'), 'the plan');
    }
  });
  await test('on a phone the chain fits the chart from the first time, and problems leave room for their text', async () => {
    await fresh({ text: sureText, width: 390, height: 844, settings: { dw: '' } }); await js('act("why:8")'); await until('[data-section=why] .why-chain'); await js('act("why-chain")'); await sleep(120);
    const c = await js(`(() => { const v = document.querySelector('#main .view').getBoundingClientRect(), ids = litShown.ids.filter(id => !task(id).summary), all = [...document.querySelectorAll('#bars [data-bar]')].filter(b => ids.includes(+b.dataset.bar)).map(b => b.getBoundingClientRect()); return { n: all.length, l: Math.min(...all.map(r => r.left)) - v.left, r: v.right - Math.max(...all.map(r => r.right)), w: Math.max(...all.map(r => r.right)) - Math.min(...all.map(r => r.left)) }; })()`);
    ok(c.n > 2 && c.l >= 0 && c.r >= 0 && c.w > 120, 'the chain in view, at a readable scale: ' + JSON.stringify(c));
    await fresh({ text: 'project P\nstart 2027-01-11\nstatus 2027-01-11\nresource Ana | rate 50\nresource Bo | rate 50\ntask 1 | One long name for a task | 5d | | Ana | 0\ntask 2 | Another | 5d | | Ana | 0\ntask 3 | Third | 2d | 1 | Bo | 0\n', width: 390, height: 844 });
    await js('setView("overview")'); await until('.ov-need .best'); const w = await js(`Math.min(...[...document.querySelectorAll('.ov-need li')].map(li => [...li.children].find(x => !x.matches('svg,.btnrow,.best')).getBoundingClientRect().width))`); ok(w > 180, 'room for the text: ' + w);
  });
  await test('2,000 tasks: the screen never waits for an answer', async () => {
    let big = 'project Big\nstart 2026-11-09\nrisk default 85%-140%\nresource Ana | rate 50\nresource Bo | rate 50\n'; for (let i = 1; i <= 2000; i++) big += `task ${i} | Task ${i} | ${1 + i % 5}d | ${i > 40 ? i - 40 : ''} | ${i % 2 ? 'Ana' : 'Bo'} | 0 |\n`;
    await fresh(); await replaceProject(big);
    const gap = async (what, done) => { await js(`window.__gap = 0; window.__last = performance.now(); clearInterval(window.__iv); window.__iv = setInterval(() => { const n = performance.now(); __gap = Math.max(__gap, n - __last); __last = n; }, 10)`); await js(what); await waitFor(() => js(done), what, 20000); const g = await js('clearInterval(__iv), Math.round(__gap)'); return g; };
    const a = await gap('act("why:2000")', '!!document.querySelector("[data-section=why] .why-chain")'), b = await gap('act("risk")', '!!qaKnown("risk:2000") && !!document.querySelector("#rk-chart svg")'); await js('closeDialog()'); const c = await gap('setView("overview")', '!!document.querySelector("[data-card=health] .health, [data-card=health] .ov-say")');
    console.log(`      longest pause: why ${a} ms, risk ${b} ms, overview ${c} ms`); ok(a < 1200 && b < 1200 && c < 1500, `${a} ${b} ${c}`);
  });
};
