// The projects of the folder: create, open, rename, duplicate and delete; and where exports go.
export default async t => {
  const { test, ok, js, key, waitFor, sleep, shot, fresh, accept, fs, path, tmp } = t;
  const dir = path.dirname(t.plan), has = f => fs.existsSync(path.join(dir, f)), text = f => fs.readFileSync(path.join(dir, f), 'utf8');
  const click = sel => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const list = () => js('[...document.querySelectorAll("#dlg [data-act=open-file]")].map(b => b.dataset.file)');
  const openList = async () => { await js('act("open")'); await waitFor(async () => (await list()).length > 0, 'the list'); };
  const toasts = () => js('document.querySelector("#toasts").innerText');
  const type = async text => { await js('document.activeElement.select()'); await t.cdp('Input.insertText', { text }); await key('Enter', 'Enter', 13); };
  const row = (act, f) => `#dlg [data-act="${act}"][data-file="${f}"]`;
  fs.writeFileSync(path.join(dir, 'Site.plan'), '# by hand\nproject Site\nstart 2026-11-09\ntask 1 | Dig | 3d\n');
  fs.writeFileSync(path.join(dir, 'All.plan'), 'project All\nstart 2026-11-09\ntask 1 | Site | 1d | | | 0 | sub=Site.plan\n');

  await test('renames a project by typing, with its file, and says which projects linked to it', async () => {
    await openList(); await shot('files');
    await click(row('file-rename', 'Site.plan'));
    ok(await js('document.activeElement.id === "file-name" && document.activeElement.value') === 'Site', 'the name is ready to type over');
    await key('Escape', 'Escape', 27);
    ok(await js('document.querySelector("#dlg").open && !document.querySelector("#file-name")'), 'Esc leaves it as it was, and the list open');
    await click(row('file-rename', 'Site.plan')); await shot('files-rename'); await type('North site');
    await waitFor(async () => (await list()).includes('North site.plan'), 'the new name');
    ok(!has('Site.plan') && text('North site.plan').startsWith('# by hand\nproject North site\n'), 'the file moved, comments and all');
    ok(/has links to the old file name/.test(await toasts()), 'the link that broke is mentioned: ' + await toasts());
    await click(row('file-rename', 'North site.plan')); await type('All');
    await waitFor(async () => /All\.plan already exists/.test(await toasts()), 'the refusal');
    ok(await js('!!document.querySelector("#file-name")'), 'and the name can be corrected');
    await key('Escape', 'Escape', 27);
  });
  await test('renaming the open project keeps it open and editable', async () => {
    const was = await js('D.path.split(/[\\\\/]/).pop()');
    await js('collapsed.add(D.tasks.find(t => t.summary)?.id ?? 1); store("collapsed:" + D.path, JSON.stringify([...collapsed]))');
    await click(row('file-rename', was)); await type('Launch');
    await waitFor(() => js('/Launch\\.plan$/.test(D.path) && D.name === "Launch"'), 'the app to follow');
    ok(has('Launch.plan') && !has(was), 'moved'); ok(await js('collapsed.size === 1'), 'folded phases stay folded');
    await js('closeDialog()'); await js('commit(m => { m.name = "Launch day"; })');
    ok(text('Launch.plan').startsWith('project Launch day\n') && !has(was), 'edits go to the new file');
  });
  await test('duplicates, and deletes into the trash after asking', async () => {
    await openList(); await click(row('file-copy', 'North site.plan'));
    await waitFor(async () => (await list()).includes('North site (2).plan'), 'the copy');
    await click(row('file-del', 'North site (2).plan'));
    ok(await js('document.querySelector("#ask").open && /\\.rplan-trash/.test(document.querySelector("#ask").innerText) && document.activeElement.dataset.ask === "0"'), 'it asks, says where the file goes, and starts on Cancel');
    await shot('files-delete');
    await accept(); await waitFor(async () => !(await list()).includes('North site (2).plan'), 'it to go');
    ok(!has('North site (2).plan') && has('.rplan-trash/North site (2).plan'), 'in the trash');
  });
  await test('deleting the open project opens another one first', async () => {
    await click(row('file-del', 'Launch.plan')); await accept();
    await waitFor(() => js('!/Launch\\.plan$/.test(D.path)'), 'another project');
    await waitFor(() => has('.rplan-trash/Launch.plan') && !has('Launch.plan'), 'the file to move');
    await waitFor(() => has('.rplan-trash/Launch.plan.history'), 'its history to go with it');
  });
  await test('every export goes through download()', async () => {
    await js('window.__got = []; HOST.download = u => __got.push(u); for (const k of ["xml", "html", "plan"]) act("exp-" + k)');
    ok(await js('__got.join()') === '/api/export.xml,/api/export.html,/api/export.plan', await js('__got.join()'));
  });
  await test('the list works on a phone, in Spanish and in the dark', async () => {
    await t.size(390, 844); await js('act("lang:es"); act("theme:dark")'); await openList(); await sleep(150);
    ok(await js('document.querySelector("#dlg").scrollWidth <= innerWidth && [...document.querySelectorAll("#dlg .filerow .x")].every(b => b.getBoundingClientRect().right <= innerWidth && b.offsetHeight >= 40)'), 'fits, with room to tap');
    await shot('files-phone');
    await js('closeDialog(); act("lang:en"); act("theme:light")'); await t.size(1500, 950);
  });
  // The next suite starts from the usual file.
  fs.writeFileSync(t.plan, t.demo); await js(`switchProject('/api/open', ${JSON.stringify(path.basename(t.plan))})`); await fresh();
};
