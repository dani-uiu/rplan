// Reports: a conclusion that agrees with the data, real pages without cut rows, and the print studio.
export default async t => {
  const { test, ok, js, waitFor, sleep, fs, path, shot, fresh, cdp } = t;
  const KINDS = ['summary', 'week', 'problems', 'critical', 'milestones', 'who', 'ev', 'changes', 'tasks'];
  const open = async k => { await js(`openReport(${JSON.stringify(k)})`); await waitFor(() => js('!!usage && !!document.querySelector(".rsheets .paper") && !/Loading|Comparing/.test(document.querySelector(".rsheets").innerText)'), k); };
  const set = (id, v) => js(`(() => { const el = document.querySelector('#${id}'); if (el.type === 'checkbox') el.checked = ${JSON.stringify(v)}; else el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const pdf = async name => { const r = await cdp('Page.printToPDF', { preferCSSPageSize: true, printBackground: true }), b = Buffer.from(r.data, 'base64'); if (t.shots) fs.writeFileSync(path.join(t.shots, name + '.pdf'), b); return (b.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length; };
  // Every row whole and inside its page, with a header above it.
  const whole = () => js(`[...document.querySelectorAll('.sheet .sh-b')].every(p => { const b = p.getBoundingClientRect(); return [...p.querySelectorAll('.paper > *, tbody tr')].every(r => r.getBoundingClientRect().bottom <= b.bottom + 1.5) && [...p.querySelectorAll('.rtab')].every(x => x.tHead && x.tBodies[0].rows.length); })`);
  const late = 'project Bridge\nstart 2026-11-02\nstatus 2026-11-13\nresource Ana | rate 50\nresource Luis | rate 40\ntask 1 | Survey | 5d | | Ana | 100%\ntask 2 | Design | 10d | 1 | Ana | 10%\ntask 3 | Permits | 4d | 1 | Ana, Luis | 0%\ntask 4 | Build | 10d | 2, 3 | Luis | 0% | deadline=2026-11-25\ntask 5 | Open | 0d | 4\n';
  await fresh();
  await test('every report opens with a conclusion and keeps rows whole', async () => {
    for (const k of KINDS) {
      await open(k); ok(await js('document.querySelector(".rsheets .lead b, .rsheets .lead p")?.innerText.trim().length > 10'), k + ' says something'); ok(await whole(), k + ' has no cut rows'); await shot('report-' + k);
    }
    await js('window.print = () => {}; act("rep-print")'); await sleep(80); const n = await js('document.querySelectorAll(".rsheets .sheet").length'), p = await pdf('report'); ok(p === n, `the PDF has the ${n} pages seen, not ${p}`);
    await js('document.body.classList.remove("printing-report"); closeReport()');
  });
  await test('the conclusion says what is late, why and by how much', async () => {
    await fresh({ text: late }); const lead = () => js('document.querySelector(".rsheets .lead").innerText');
    await open('problems'); ok(/“Build” finishes \d+ working days after its deadline/.test(await lead()), await lead()); await waitFor(() => js('/Design”, an earlier task/.test(document.querySelector(".rsheets").innerText)'), 'the reason'); ok(/“Design”, an earlier task, is \d+ days? behind/.test(await js('document.querySelector(".rsheets").innerText')), 'and why'); await shot('report-late');
    await js('QA.clear()'); await open('summary'); await waitFor(() => js('/The main cause is “Design”/.test(document.querySelector(".rsheets .lead").innerText)'), 'the reason arrives in the open report');
    await open('who'); ok(/Ana is over-booked on \d+ days?/.test(await lead()), await lead());
    await set('rep-person', 'Luis'); ok(!/Survey/.test(await js('document.querySelector(".rsheets").innerText')), 'only Luis'); await set('rep-person', '');
    await open('ev'); ok(/Less work is done than planned/.test(await lead()), await lead()); await shot('report-ev-late');
    await open('week'); await set('rep-each', true); ok(await js('document.querySelectorAll(".rsheets .sheet").length') >= 2, 'a page each'); await set('rep-each', false); await js('closeReport()');
  });
  await test('what changed: since the baseline and since a version', async () => {
    await js('action("/api/baseline?n=0")'); await waitFor(() => js('D.tasks[3].baselines.length === 1'), 'the baseline');
    await js(`commit(P => { P.tasks.find(x => x.name === 'Build').dur = 13 * 480; })`); await waitFor(() => js('D.tasks[3].edur === 13 * 480'), 'the edit');
    await open('changes'); await waitFor(() => js('/3 working days later/.test(document.querySelector(".rsheets .lead").innerText)'), 'the difference');
    const v = await js('[...document.querySelectorAll("#rep-since option")].map(o => o.value).filter(v => v[0] === "h")[0]'); ok(v, 'versions are offered');
    await set('rep-since', v); await waitFor(() => js('/Tasks that changed|Nothing changed|stays/.test(document.querySelector(".rsheets").innerText)'), 'the comparison'); await shot('report-version'); await js('closeReport()');
  });
  await test('sections and the comment are kept, and paper stays light in the dark theme', async () => {
    await open('summary'); await set('rep-sec-stones', false); ok(!await js('[...document.querySelectorAll(".rsheets h2")].some(h => h.textContent === "Milestones")'), 'left out');
    await set('rep-note', 'Call the client <b>today</b>'); ok(await js('document.querySelector(".rsheets .note").textContent') === 'Call the client <b>today</b>', 'as written');
    await js('act("theme:dark"); closeReport()'); await open('summary'); ok(await js('!!document.querySelector(".rsheets .note") && getComputedStyle(document.querySelector(".rsheets .sheet")).backgroundColor === "rgb(255, 255, 255)"'), 'kept, on white'); await shot('report-dark');
    await set('rep-sec-stones', true); await set('rep-note', ''); await js('act("theme:light"); closeReport()');
  });
  await test('in Spanish nothing is left in English, and a phone reads it without paper', async () => {
    await js('act("lang:es"); window.__miss = new Set(); window.__T = T; T = (s, ...a) => { if (!Object.hasOwn(STRINGS.es, s) && /[a-z]{3}/i.test(s)) __miss.add(s); return __T(s, ...a); }');
    for (const k of KINDS) { await js(`openReport('${k}')`); await sleep(120); } await shot('report-es');
    const miss = await js('[...__miss]'); ok(!miss.length, 'without Spanish: ' + miss.join(' | '));
    await t.size(390, 844); await js('renderReport()'); await sleep(100); ok(await js('document.querySelector("#report").scrollWidth <= innerWidth && document.querySelector(".rflow").innerText.length > 100'), 'fits'); await shot('report-phone');
    await js('T = __T; act("lang:en"); closeReport()'); await t.size(1500, 950);
  });
  await test('2,000 tasks: pages in good time, the header on each and no row cut', async () => {
    let s = 'project Big\nstart 2026-01-05\nresource Ana | rate 50\n'; for (let i = 1; i <= 2000; i++) s += `task ${i} | Task number ${i} with a name that is rather long for a table | ${1 + i % 5}d | ${i % 40 > 1 ? i - 1 : ''} | Ana\n`;
    await fresh({ text: s }); const ms = await js('(() => { const a = performance.now(); openReport("tasks"); return performance.now() - a; })()'); await waitFor(() => js('!!usage'), 'usage');
    ok(ms < 3000, `${Math.round(ms)} ms`); ok(await js('document.querySelectorAll(".rsheets tbody tr").length') === 2000 && await whole(), 'all rows, whole'); await js('closeReport()');
  });
  await test('print studio: the usage table repeats its header and never cuts a row', async () => {
    const t0 = Date.now();
    await js('openPrint("usage"); PS.fit = "scale"; PS.scale = 130; renderPreview()'); await sleep(200);
    const n = await js('document.querySelectorAll("#print .sheet").length'); if (n < 2) ok(false, await js('document.querySelector("#ps-sheets").innerText.slice(0, 200) + " " + PS.fit + PS.scale')); ok(n > 1 && Date.now() - t0 < 15000, `${n} pages in ${Date.now() - t0} ms`); ok(await js('document.querySelectorAll("#print .sheet:nth-child(2) .ps-clip").length') >= 2, 'the header again'); await shot('print-usage');
    await js('closePrint()'); await fresh();
    await js('openPrint("gantt")'); await sleep(200); await shot('print-studio'); await js('window.print = () => {}; psPrint()'); await sleep(80); const p = await pdf('gantt'), m = await js('psCount'); ok(p === m, `${p} pages in the PDF, ${m} seen`);
    await js('document.body.classList.remove("printing-studio"); closePrint()');
  });
  await test('the picture and the print follow the columns, widths, colours and baseline of the Gantt', async () => {
    await js('closePrint()'); await fresh(); await js('action("/api/baseline?n=0")'); await sleep(300);
    await js('gpref().cols = ["finish", "cost"]; gpref().w = { ...gpref().w, name: 400 }; store("colorby", "person"); render()'); await sleep(100);
    const r = await js('(() => { psLoad(); const p = ganttPicture(), d = new DOMParser().parseFromString(p.svg, "image/svg+xml"), say = [...d.querySelectorAll("text")].map(x => x.textContent.trim()); return { bad: !!d.querySelector("parsererror"), say, cols: psCols().join(), w: pcolW("name"), fills: new Set([...p.svg.matchAll(/fill="(#\\w+)"/g)].map(m => m[1])).size, colors: psPaint()?.list.length, out: /var\\(|https?:\\/\\/(?!www\\.w3\\.org)/.test(p.svg) }; })()');
    ok(!r.bad && !r.out, 'a file that stands alone'); ok(r.cols === 'name,finish,cost' && r.w === 320, r.cols + ' ' + r.w); ok(r.say.includes('Cost') && !r.say.includes('Start'), r.say.slice(0, 12).join('|'));
    ok(r.colors >= 3 && r.fills > r.colors && ['Ana', 'Bo', 'Cy'].every(n => r.say.includes(n)), `${r.colors} colours, ${r.fills} fills`);
    await js('openPrint("gantt")'); await sleep(200); await shot('print-colours'); await js('closePrint(); store("colorby", "none"); gpref().cols = null; gpref().w = {}; render()');
  });
  await test('inside a scenario, what leaves is the scenario', async () => {
    await js('act("scenarios")'); await waitFor(() => js('!!document.querySelector("#sc-name")'), 'the dialog'); await js('document.querySelector("#sc-name").value = "Fast"; act("sc-create")'); await waitFor(() => js('scenario?.name === "Fast"'), 'the scenario');
    await js(`commit(P => { P.tasks.find(x => x.name === 'Frontend').name = 'Only in Fast'; })`); await waitFor(() => js('D.tasks.some(t => t.name === "Only in Fast")'), 'the edit');
    ok(/Only in Fast/.test(await js('exportFetch("md").then(x => x.r.text())')), 'copied from the scenario');
    ok(/Only in Fast/.test(await js(`(async () => { let u; const was = HOST.download; HOST.download = x => { u = x; }; await download(exportUrl('md', { lang: 'es' })); HOST.download = was; return fetch(u, { headers: { 'X-Rplan-Token': TOKEN } }).then(r => r.text()); })()`)), 'and downloaded from it'); await js('goScenario(null)'); await waitFor(() => js('!scenario'), 'the plan');
  });
};
