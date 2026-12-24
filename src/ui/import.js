"use strict";
/* rplan — import: look first, then bring it in. A file (chosen, dropped or pasted) is read by the server without
   saving anything; the dialog says what it is, shows the first tasks and what changes on the way, lets people say
   what each column of a table is, and only then opens it as a new project or in place of this one. */

/* What is being imported: the files in line, the one on screen (k), the choices for it, and the server's answer. */
let imp = null, impSeq = 0;
const IMPORT_MAX = 6e7;
const importOpen = () => dlgKind === 'import' && $('#dlg').open;

/** Opens the import dialog, with files or without: importFiles(input.files). */
function importFiles(list) {
  imp = { files: [...list || []], k: 0, map: {}, project: '', j: null, err: '', busy: false };
  openDialog('import');
  if (imp.files.length) importLook();
}
function importFile(input) { const l = [...input.files]; input.value = ''; if (l.length) importFiles(l); }
const importUrl = extra => {
  const i = imp, map = { ...i.map }, q = new URLSearchParams({ name: i.files[i.k].name, ...extra });
  if (Object.keys(map).length) q.set('map', JSON.stringify(map));
  if (i.project) q.set('project', i.project);
  return '/api/import?' + q;
};
/* Reads the file on screen again, with the choices made so far. */
async function importLook() {
  const i = imp, f = i.files[i.k], seq = ++impSeq;
  i.err = ''; i.mpp = /\.mp[pt]$/i.test(f.name);
  if (i.mpp) { i.j = null; return renderDialog(); }
  if (f.size > IMPORT_MAX) { i.j = null; i.err = T('The file is too big ({0} MB). rplan reads files of up to {1} MB.', Math.round(f.size / 1e6), IMPORT_MAX / 1e6); return renderDialog(); }
  i.busy = true; if (!i.j) renderDialog(); else $('#dlg .imp')?.setAttribute('aria-busy', 'true');
  await loadFormats(); // names of formats and columns
  let j; try { j = await api('POST', importUrl({ preview: 1 }), f); } catch (e) { j = { ok: false, error: String(e.message || e) }; }
  if (seq !== impSeq || imp !== i || !importOpen()) return;
  i.busy = false;
  // A choice that can't be read keeps the last preview, with the reason on top.
  if (j.ok) i.j = j; else { i.err = tr(j.error || T('Unexpected response ({0})', '')); i.mpp = /\.mpp file/.test(j.error || ''); }
  renderDialog();
}
function importNext() {
  const i = imp;
  if (i.k + 1 >= i.files.length) return false;
  Object.assign(i, { k: i.k + 1, map: {}, project: '', j: null, err: '' });
  if (!importOpen()) openDialog('import');
  importLook(); return true;
}
async function importGo(how) {
  const i = imp, f = i.files[i.k], more = i.k + 1 < i.files.length, url = importUrl(how === 'new' ? { as: 'new' } : {});
  if (i.busy || i.going) return;
  i.going = true; const seq = ++impSeq;
  try {
    let ok;
    if (how === 'new') ok = await switchProject(url, f);
    else ok = await enqueue(async () => {
      const prev = D.text, j = await api('POST', url, f);
      if (!j.ok) { if (!j.handled) toast(T('Import failed: {0}', tr(j.error)), 1); return false; }
      closeDialog(); remember(prev); sel = new Set(); primary = null;
      accept(j); fit(); saved();
      toast(T('“{0}” replaced this project: {1}.', f.name, plural(j.tasks.length, '1 task', '{0} tasks')), null, { undo: true });
      return true;
    });
    if (ok && more && seq === impSeq) { i.going = false; importNext(); }
  } finally { i.going = false; }
}

/* ---------- the dialog ---------- */
const impWord = f => noteWord('format', f.id, f.label);
registerDialog('import', {
  title: () => imp?.files.length > 1 ? T('Import: file {0} of {1}', imp.k + 1, imp.files.length) : T('Import a plan'),
  sub: () => imp?.files.length ? esc(imp.files[imp.k].name) : T('You can review what is in the file before importing it.'),
  width: 920,
  open: () => { imp ||= { files: [], k: 0, map: {}, project: '', j: null, err: '' }; },
  render: () => `<div class="imp"${imp.busy ? ' aria-busy="true"' : ''}>${importBody()}</div>`,
  foot: () => {
    const i = imp, last = i.k + 1 >= i.files.length;
    if (!i.files.length) return '';
    const other = `<button class="btn" data-act="imp-other">${T('Choose another file…')}</button>`, skip = last ? '' : `<button class="btn" data-act="imp-skip">${T('Skip this file')}</button>`;
    if (!i.j) return `${other}${skip}`;
    return `${other}<span class="imp-grow"></span>${skip}${!D ? '' : `<button class="btn" data-act="imp-go:replace"${i.err ? ' disabled' : ''} data-hint="${esc(T('It replaces “{0}” in the same file. You can undo it.', D.name))}">${T('Replace this project')}</button>`}
      <button class="btn primary" data-act="imp-go:new"${i.err ? ' disabled' : ''}>${T('Open as a new project')}</button>`;
  },
});
$('#dlg').addEventListener('close', () => { if (dlgKind !== 'import' && !imp?.going) { imp = null; impSeq++; } });

const impHelp = () => `<div class="imp-mpp"><p><b>${T('.mpp is Microsoft Project\'s own format, and rplan can\'t open it.')}</b> ${T('Save it as XML to keep everything important:')}</p>
  <ol><li>${T('Open the file in Microsoft Project.')}</li><li>${T('Choose <b>File ▸ Save As</b> and pick <b>XML Format (*.xml)</b> as the type.')}</li><li>${T('Choose that .xml file here.')}</li></ol>
  <p class="hint">${T('No Microsoft Project? The free program ProjectLibre opens .mpp files: save the project there and import the .pod file.')}</p></div>`;

function importBody() {
  const i = imp;
  if (!i.files.length) return `<button class="imp-drop" data-act="imp-other" autofocus>${ic('import')}<b>${T('Choose files, or drop them here')}</b><span>${T('Microsoft Project (.xml), ProjectLibre (.pod), Excel, CSV, Primavera P6 (.xer), GanttProject (.gan) or rplan (.plan)')}</span></button>
    <label class="fl imp-paste">${T('Or paste a table copied from Excel or another program')}<textarea id="imp-text" rows="2" spellcheck="false" placeholder="${esc(T('Paste here'))}"></textarea></label>
    <details class="imp-more"><summary>${T('I have an .mpp file')}</summary>${impHelp()}</details>`;
  if (i.mpp) return impHelp();
  const err = i.err ? `<div class="imp-err" role="alert">${ic('error')}<p>${esc(i.err[0].toUpperCase() + i.err.slice(1))}${/[.!?)]$/.test(i.err) ? '' : '.'}</p></div>` : '';
  if (!i.j) return err || `<p class="imp-wait" role="status">${T('Reading the file…')}</p>`;
  const j = i.j, f = { id: j.format, label: j.format }, d = s => niceY(offOf(s)), known = impFormats?.find(x => x.id === j.format);
  const facts = [plural(j.tasks, '1 task', '{0} tasks'), j.people ? plural(j.people, '1 person or material', '{0} people and materials') : T('nobody assigned'), j.links ? plural(j.links, '1 link', '{0} links') : T('no links'), ...(j.tasks ? [`${d(j.start)} – ${d(j.finish)}`] : [])];
  const notes = notesText(j);
  return `${err}<div class="imp-what">${ic('check')}<div><h4>${esc(j.name)}</h4><p>${esc(impWord(known || f))} · ${facts.map(esc).join(' · ')}</p></div></div>
    ${j.projects.length > 1 ? `<label class="fl imp-pick">${T('This file has {0} projects. Which one do you want to import?', j.projects.length)}<select id="imp-project" data-imp="project">${j.projects.map(p => `<option value="${esc(p.id)}"${(i.project ? p.id === i.project : p.name === j.name) ? ' selected' : ''}>${esc(p.name)} · ${plural(p.tasks, '1 task', '{0} tasks')}</option>`).join('')}</select></label>` : ''}
    ${j.table ? importTable(j.table) : ''}
    ${j.first.length ? importFirst(j) : ''}
    <h4>${T('What changes when importing')}</h4>
    ${notes.length ? `<ul class="imp-notes">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : `<p class="imp-ok">${T('Nothing: the plan is imported as it is in the file.')}</p>`}`;
}
/* The columns, what each was taken for, and some of its values. */
function importTable(t) {
  const roles = (impRoles || []).map(r => [r.id, noteWord('role', r.id, r.label)]);
  const used = t.columns.filter(c => c.role !== 'ignore').length;
  return `<h4>${T('Contents of each column')} <span class="mut">${T('{0} of {1} columns are used', used, t.columns.length)}</span></h4>
    <div class="imp-opts">${t.sheets.length > 1 ? `<label class="fl">${T('Sheet')}<select id="imp-sheet" data-imp="sheet">${t.sheets.map(s => `<option${s === t.sheet ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>` : ''}
      <label class="fl">${T('Date format')}<select id="imp-dates" data-imp="dates"><option value="dmy"${t.dates === 'dmy' ? ' selected' : ''}>${T('day/month/year')}</option><option value="mdy"${t.dates === 'mdy' ? ' selected' : ''}>${T('month/day/year')}</option></select></label>
      <label class="fl">${T('Row with the column names')}<input id="imp-header" data-imp="header" type="number" min="1" max="9999" value="${t.header || ''}" placeholder="${T('none')}"></label></div>
    ${t.unclearDates ? `<p class="imp-ask">${ic('warning')}${T('The date format isn\'t clear. Check the order of the day and the month.')}</p>` : ''}
    <ul class="imp-cols">${t.columns.map(c => `<li class="${c.role === 'ignore' ? 'no' : ''}"><label for="imp-c${c.index}"><b>${esc(c.header || T('Column {0}', c.index + 1))}</b><small>${esc(c.sample.join(' · ') || T('(empty)'))}</small></label>
      <select id="imp-c${c.index}" data-imp="col" data-k="${c.index}">${roles.map(([v, l]) => `<option value="${v}"${v === c.role ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></li>`).join('')}</ul>`;
}
/* The first tasks, with a small chart of the days they cover. */
function importFirst(j) {
  const at = s => offOf(s), a = Math.min(...j.first.map(t => at(t.start))), b = Math.max(...j.first.map(t => at(t.finish))) + 1, pc = v => +(v / Math.max(1, b - a) * 100).toFixed(2) + '%';
  return `<h4>${j.tasks > j.first.length ? T('The first {0} tasks', j.first.length) : T('Its tasks')}</h4>
    <div class="imp-first"><table><thead><tr><th>${T('Task')}</th><th>${T('Start')}</th><th>${T('Finish')}</th><th>${T('Who')}</th><th class="g" aria-hidden="true"></th></tr></thead><tbody>${j.first.map(t => {
      const s = at(t.start), f = at(t.finish), stone = !t.summary && /^0/.test(t.dur);
      const bar = stone ? `<svg x="${pc(s - a)}"><path class="m" d="M0 7l5-5 5 5-5 5z"/></svg>` : `<rect class="${t.summary ? 's' : 'b'}" x="${pc(s - a)}" width="${pc(Math.max(f - s + 1, 0.3))}" y="${t.summary ? 5 : 2}" height="${t.summary ? 4 : 10}" rx="${t.summary ? 0 : 2}"/>${t.pct && !t.summary ? `<rect class="d" x="${pc(s - a)}" width="${pc((f - s + 1) * t.pct / 100)}" y="5" height="4"/>` : ''}`;
      return `<tr class="${t.summary ? 'sum' : ''}"><td><span class="ind" style="--l:${Math.min(t.level, 6)}">${esc(t.name)}</span></td><td>${esc(nice(s))}</td><td>${esc(nice(f))}</td><td>${esc(t.who)}</td><td class="g" aria-hidden="true"><svg>${bar}</svg></td></tr>`;
    }).join('')}</tbody></table></div>`;
}
/* Names of formats and columns come from the server; they are asked for once. */
let impFormats = null, impRoles = null;
async function loadFormats() {
  if (!impFormats) try { const j = await api('GET', '/api/formats'); if (j.ok) { impFormats = j.formats; impRoles = j.roles; } } catch (e) {}
  return impFormats || [];
}

registerAction('imp-other', () => $('#file').click());
registerAction('imp-skip', () => importNext());
registerAction('imp-go', (el, how) => importGo(how));
$('#dlg').addEventListener('change', e => {
  const el = e.target, k = el.dataset.imp; if (!k || !imp?.j) return;
  e.stopPropagation();
  const t = imp.j.table;
  if (k === 'project') imp.project = el.value;
  // Another sheet or header row has other columns: what was chosen for the old ones doesn't count.
  else if (k === 'sheet') imp.map = { sheet: el.value };
  else if (k === 'header') { const n = parseInt(el.value, 10); imp.map = { ...(t.sheets.length > 1 ? { sheet: t.sheet } : {}), ...(n > 0 ? { header: n } : {}) }; }
  else if (k === 'dates') imp.map.dates = el.value;
  else {
    const n = +el.dataset.k, one = !['field', 'ignore'].includes(el.value);
    // Each meaning has one column: the one that had it gives it up.
    imp.map.columns = Object.fromEntries(t.columns.map(c => [c.index, c.index === n ? el.value : one && c.role === el.value ? 'ignore' : c.role]));
    if (t.sheets.length > 1) imp.map.sheet = t.sheet;
    if (t.header) imp.map.header = t.header;
  }
  importLook();
});

/* ---------- pasted tables and dropped files ---------- */
const importText = text => importFiles([new File([text], T('Pasted table') + '.tsv')]);
// Before the Gantt's own paste handler, which adds the lines as tasks.
document.addEventListener('paste', e => {
  if (!importOpen() || e.target.matches?.('input,select')) return;
  const files = [...e.clipboardData.files], text = e.clipboardData.getData('text/plain');
  if (!text.trim() && !files.length) return;
  e.preventDefault(); e.stopImmediatePropagation();
  text.trim() ? importText(text) : importFiles(files);
});
$('#dlg').addEventListener('input', e => { if (e.target.id === 'imp-text' && e.target.value.trim()) importText(e.target.value); });
{
  const has = e => [...e.dataTransfer?.types || []].includes('Files');
  let t;
  document.addEventListener('dragover', e => {
    if (!has(e)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; document.body.classList.add('dropping');
    clearTimeout(t); t = setTimeout(() => document.body.classList.remove('dropping'), 250);
  });
  document.addEventListener('drop', e => {
    if (!has(e)) return;
    e.preventDefault(); e.stopImmediatePropagation(); document.body.classList.remove('dropping');
    if ($('#ask').open || printOpen()) return;
    const l = [...e.dataTransfer.files]; if (!$('#report').hidden) closeReport();
    if (D) closeStart();
    if (l.length) importFiles(l);
  });
}

addStrings('es', {
  'Import a plan': 'Importar un plan', 'Import: file {0} of {1}': 'Importar archivo {0} de {1}', 'You can review what is in the file before importing it.': 'Podrás revisar el contenido del archivo antes de importarlo.',
  'The file is too big ({0} MB). rplan reads files of up to {1} MB.': 'El archivo es demasiado grande ({0} MB). rplan lee archivos de hasta {1} MB.',
  '“{0}” replaced this project: {1}.': '“{0}” reemplazó este proyecto: {1}.',
  'Choose another file…': 'Elegir otro archivo…', 'Skip this file': 'Omitir este archivo', 'Replace this project': 'Reemplazar este proyecto', 'Open as a new project': 'Abrir como proyecto nuevo',
  'It replaces “{0}” in the same file. You can undo it.': 'Reemplaza a “{0}” en el mismo archivo. Se puede deshacer.',
  '.mpp is Microsoft Project\'s own format, and rplan can\'t open it.': '.mpp es el formato propio de Microsoft Project y rplan no puede abrirlo.', 'Save it as XML to keep everything important:': 'Guárdalo como XML para conservar todo lo importante:',
  'Open the file in Microsoft Project.': 'Abre el archivo en Microsoft Project.', 'Choose <b>File ▸ Save As</b> and pick <b>XML Format (*.xml)</b> as the type.': 'Elige <b>Archivo ▸ Guardar como</b> y, como tipo, <b>Formato XML (*.xml)</b>.', 'Choose that .xml file here.': 'Elige aquí ese archivo .xml.',
  'No Microsoft Project? The free program ProjectLibre opens .mpp files: save the project there and import the .pod file.': '¿No tienes Microsoft Project? El programa gratuito ProjectLibre abre archivos .mpp: guarda el proyecto ahí e importa el archivo .pod.',
  'Choose files, or drop them here': 'Elige archivos o suéltalos aquí', 'Microsoft Project (.xml), ProjectLibre (.pod), Excel, CSV, Primavera P6 (.xer), GanttProject (.gan) or rplan (.plan)': 'Microsoft Project (.xml), ProjectLibre (.pod), Excel, CSV, Primavera P6 (.xer), GanttProject (.gan) o rplan (.plan)',
  'Or paste a table copied from Excel or another program': 'O pega una tabla copiada de Excel o de otro programa', 'Paste here': 'Pega aquí', 'I have an .mpp file': 'Tengo un archivo .mpp', 'Reading the file…': 'Leyendo el archivo…',
  '1 person or material': '1 persona o material', '{0} people and materials': '{0} personas y materiales', 'nobody assigned': 'sin personas asignadas', '1 link': '1 vínculo', '{0} links': '{0} vínculos', 'no links': 'sin vínculos',
  'This file has {0} projects. Which one do you want to import?': 'Este archivo tiene {0} proyectos. ¿Cuál quieres importar?', 'What changes when importing': 'Qué cambia al importar', 'Nothing: the plan is imported as it is in the file.': 'Nada: el plan se importa tal como está en el archivo.',
  'Contents of each column': 'Contenido de cada columna', '{0} of {1} columns are used': 'se usan {0} de {1} columnas', 'Sheet': 'Hoja', 'Date format': 'Formato de las fechas', 'day/month/year': 'día/mes/año', 'month/day/year': 'mes/día/año',
  'Row with the column names': 'Fila con los nombres de columna', 'none': 'ninguna', 'The date format isn\'t clear. Check the order of the day and the month.': 'El formato de las fechas no es claro. Revisa el orden del día y el mes.', 'Column {0}': 'Columna {0}', '(empty)': '(vacío)',
  'The first {0} tasks': 'Las primeras {0} tareas', 'Its tasks': 'Sus tareas', 'Pasted table': 'Tabla pegada', 'Import a plan…': 'Importar un plan…', 'from other programs': 'de otros programas',
});
