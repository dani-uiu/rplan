// Importing through the file picker: the raw file goes to the server, which works out what it is.
export default async t => {
  const { test, ok, js, key, waitFor, settle, file } = t;
  // `make` is an expression in the page that gives the file's contents.
  const pick = (make, name) => js(`(async () => { const dt = new DataTransfer(); dt.items.add(new File([await (${make})], ${JSON.stringify(name)})); const i = document.querySelector('#file'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const replace = async () => { await waitFor(() => js('!!document.querySelector("[data-act=\\"imp-go:replace\\"]:not([disabled])") && !imp.busy'), 'the preview'); await js('act("imp-go:replace")'); };
  const back = async () => { await key('z', 'KeyZ', 90, 2); await settle(); };

  await test('the file picker takes every format that can be imported', async () => {
    const missing = await js(`fetch('/api/formats', { headers: { 'X-Rplan-Token': TOKEN } }).then(r => r.json()).then(j => j.formats.filter(f => f.import).flatMap(f => f.extensions).filter(e => !document.querySelector('#file').accept.split(',').includes('.' + e)))`);
    ok(missing.length === 0, 'not accepted: ' + missing);
  });

  await test('imports Excel, GanttProject and accented CSV files', async () => {
    const before = file(), dates = 'JSON.stringify(D.tasks.map(t => [t.name, t.start, t.finish]))', was = await js(dates);
    for (const [id, name] of [['xlsx', 'plan ñ & co.xlsx'], ['gan', 'plan.gan']]) {
      await js('window.oldRev = D.rev');
      await pick(`fetch('/api/export/${id}', { headers: { 'X-Rplan-Token': TOKEN } }).then(r => r.arrayBuffer())`, name);
      await replace();
      await waitFor(() => js('D.rev !== window.oldRev'), id + ' import');
      ok(await js(dates) === was, id + ' keeps every date');
      await back();
      ok(file() === before, 'undo ' + id);
    }
    await pick('new Uint8Array([84,97,114,101,97,59,73,110,105,99,105,111,10,68,105,115,101,241,111,59,48,57,47,49,49,47,50,48,50,54,10])', 'obra.csv');
    await replace();
    await waitFor(() => js('D.name === "obra"'), 'csv import');
    ok(await js('D.tasks[0].name') === 'Diseño', 'read as Windows-1252');
    await back();
    ok(file() === before, 'undo csv');
  });

  await test('a file that is no plan says why and changes nothing', async () => {
    const before = file();
    await pick('"%PDF-1.7"', 'plan.pdf');
    await waitFor(() => js('document.body.innerText.includes("PDF")'), 'message');
    ok(file() === before, 'nothing changed');
    await js('closeDialog()');
  });
};
