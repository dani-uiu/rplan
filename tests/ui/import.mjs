// The import dialog and Share: look at a file before it changes anything, say what its columns are, and take plans out.
export default async t => {
  const { test, ok, js, key, waitFor, sleep, settle, file, fs, path, shot, fresh } = t;
  const files = list => `(async () => { const dt = new DataTransfer(); for (const [n, c] of ${JSON.stringify(list)}) dt.items.add(new File([c], n)); return dt; })()`;
  const pick = (...list) => js(`${files(list)}.then(dt => { const i = document.querySelector('#file'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); })`);
  const drop = (...list) => js(`${files(list)}.then(dt => document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })))`);
  const body = () => js('document.querySelector("#dlg .dlg-body").innerText'), ready = () => waitFor(() => js('dlgKind === "import" && imp && !imp.busy && !!imp.j'), 'the preview'), gone = () => waitFor(() => js('!document.querySelector("#dlg").open'), 'the dialog to close');
  const set = (id, v) => js(`(() => { const el = document.querySelector('#${id}'); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const csv = 'Actividad;Responsable;Inicio;Fin;Avance\nPlanos;Ana;03/04/2026;07/04/2026;50\nObra;Luis;08/04/2026;10/04/2026;0\nEntrega;Ana;10/04/2026;10/04/2026;0\n';

  await fresh();
  await test('the import dialog explains itself, and .mpp gets three steps instead of an error', async () => {
    const before = file(); await js('act("import")');
    ok(/ProjectLibre/.test(await body()), 'says what can be opened'); await shot('import-empty');
    await drop(['Plan.mpp', '\u00d0\u00cf\u0011\u00e0']); await waitFor(async () => /Save As/.test(await body()), 'the steps');
    ok(await js('document.querySelectorAll("#dlg .imp-mpp li").length') === 3 && !await js('!!document.querySelector("[data-act^=imp-go]")'), 'three steps, nothing to open'); await shot('import-mpp');
    ok(file() === before, 'nothing changed'); await js('closeDialog()');
  });
  await test('a table shows its columns and first tasks, and follows the choices live', async () => {
    const before = file(); await drop(['obra.csv', csv]); await ready();
    ok(/obra/.test(await body()) && /3 tasks/.test(await body()), await body()); await shot('import-csv');
    const start = () => js('imp.j.start'), was = await start();
    await set('imp-dates', 'mdy'); await waitFor(async () => await start() !== was || await js('!!imp.err'), 'the other date order');
    await set('imp-dates', 'dmy'); await waitFor(async () => await start() === was, 'back to day first');
    ok(await js('imp.j.people') === 2, 'two people'); await set('imp-c1', 'ignore'); await waitFor(() => js('imp.j.people === 0'), 'the column to be left out');
    ok(file() === before, 'looking changes nothing');
    await set('imp-c1', 'resources'); await waitFor(() => js('imp.j.people === 2'), 'the column back');
    await js('act("imp-go:replace")'); await waitFor(() => js('D.name === "obra"'), 'the import'); await gone();
    ok(file().includes('Planos') && await js('D.tasks.length') === 3, 'it took the place of the project');
    await key('z', 'KeyZ', 90, 2); await settle(); ok(file() === before, 'and undo brings it back');
  });
  await test('several files go one by one, each as a new project', async () => {
    const was = await js('D.path'); await pick(['Uno.csv', csv], ['Dos.plan', 'project Dos\nstart 2026-11-09\ntask 1 | Solo | 2d\n']); await ready();
    ok(/1/.test(await js('document.querySelector("#dlg .dh").innerText')) && await js('!!document.querySelector("[data-act=imp-skip]")'), 'file 1 of 2');
    await js('act("imp-go:new")'); await waitFor(() => js('D.path.includes("Uno") && dlgKind === "import" && imp?.k === 1 && !!imp.j'), 'the second one');
    await js('act("imp-go:new")'); await waitFor(() => js('D.path.includes("Dos")'), 'the last one'); await gone();
    ok(fs.existsSync(path.join(path.dirname(t.plan), 'Uno.plan')), 'its own file');
    await js(`switchProject('/api/open', ${JSON.stringify(path.basename(t.plan))})`); ok(await js('D.path') === was, 'back');
  });
  await test('a table pasted from Excel, and a file that can’t be read', async () => {
    await js('act("import")');
    await js(`(() => { const c = new DataTransfer(); c.setData('text/plain', 'Task\\tDuration\\nDig\\t2d\\nPour\\t3d\\n'); document.querySelector('#imp-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: c, bubbles: true, cancelable: true })); })()`);
    await ready(); ok(await js('imp.j.tasks') === 2, 'two tasks'); await js('closeDialog()');
    await pick(['foto.pdf', '%PDF-1.7']); await waitFor(() => js('imp && !!imp.err && !imp.busy'), 'the reason'); await shot('import-error');
    ok(!await js('!!document.querySelector("[data-act^=imp-go]")'), 'nothing to open'); await js('closeDialog()');
  });
  await test('Share saves what it says, tells what didn’t fit and copies text', async () => {
    await js('window.__was = HOST.download; window.__got = []; HOST.download = u => { __got.push(u); }; act("share")'); await shot('share');
    await js('act("share-file:gan")'); await waitFor(() => js('!!document.querySelector("#dlg .said:not(:empty)")'), 'the notes');
    ok(await js('__got[0].startsWith("/api/export/gan")') && !await js('!!document.querySelector("#dlg .said.err")'), await js('document.querySelector("#dlg .said:not(:empty)").innerText'));
    await set('share-who', await js('document.querySelector("#share-who").options[1].value')); await js('act("share-ics")'); await waitFor(() => js('__got.length === 2'), 'the calendar');
    ok(/who=/.test(await js('__got[1]')), 'only that person');
    await js('window.__text = ""; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async s => { __text = s; } } }); act("share-copy:mermaid")');
    await waitFor(() => js('__text.startsWith("gantt")'), 'the text'); await js('HOST.download = __was');
  });
  await test('the picture of the Gantt has every task, a title and a legend, as SVG and PNG', async () => {
    const svg = await js('ganttPicture().svg'); ok(svg.includes('xmlns=') && !/href=|url\(http/.test(svg), 'stands alone');
    ok(await js(`(() => { const d = new DOMParser().parseFromString(ganttPicture().svg, 'image/svg+xml'), x = d.documentElement.textContent; return !d.querySelector('parsererror') && D.tasks.every(t => x.includes(t.name)) && x.includes(D.name) && x.includes('Milestone'); })()`), 'everything is in it');
    const png = await js(`(async () => { const p = ganttPicture(), b = await picturePng(p), i = await createImageBitmap(b); const r = new FileReader(); const u = await new Promise(k => { r.onload = () => k(r.result); r.readAsDataURL(b); }); return { w: i.width, want: Math.round(p.w * 2), u }; })()`);
    ok(png.w === png.want, 'twice the size: ' + png.w); if (t.shots) fs.writeFileSync(path.join(t.shots, 'picture.png'), Buffer.from(png.u.split(',')[1], 'base64'));
    await js('closeDialog()');
  });
  await test('both dialogs fit a phone, in Spanish and in the dark, with nothing left in English', async () => {
    await js('act("lang:es"); act("theme:dark"); window.__miss = new Set(); window.__T = T; T = (s, ...a) => { if (!Object.hasOwn(STRINGS.es, s) && /[a-z]{3}/i.test(s)) __miss.add(s); return __T(s, ...a); }');
    await js('act("import")'); await shot('import-es'); await drop(['obra.csv', csv]); await ready(); await shot('import-csv-dark');
    await t.size(390, 844); await sleep(150); await js('renderDialog()'); await shot('import-phone');
    const fits = () => js('(() => { const d = document.querySelector("#dlg .dlg-body"); return d.scrollWidth <= d.clientWidth + 1; })()'); ok(await fits(), 'the import dialog fits');
    await js('closeDialog(); act("share")'); await shot('share-phone'); ok(await fits(), 'the share dialog fits');
    await js('act("share-file:xer")'); await waitFor(() => js('!!document.querySelector("#dlg .said:not(:empty)")'), 'the notes');
    ok(!/\b(the|was|were|with)\b/.test(await js('document.querySelector("#dlg .said:not(:empty)").innerText')), 'notes in Spanish');
    const miss = await js('[...__miss]'); ok(!miss.length, 'without Spanish: ' + miss.join(' | '));
    await js('T = __T; closeDialog(); act("lang:en"); act("theme:light")'); await t.size(1500, 950);
  });
};
