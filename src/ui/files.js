"use strict";
/* rplan — the projects of this folder: create, open, rename, duplicate and delete. */
(() => {
  let renaming = null, filesAsked = 0; // the file whose name is being typed
  const titleOf = f => f.name || f.file.replace(/\.plan$/i, '');
  const known = file => files?.files.find(f => f.file === file);
  const refresh = () => { if (dlgKind === 'open') renderDialog(); };

  registerDialog('open', {
    title: () => T('Projects'), sub: () => HOST.files.sub(), width: 620, foot: () => HOST.files.foot(),
    open: () => { files = null; renaming = null; const n = ++filesAsked; Promise.all([api('GET', '/api/files'), HOST.files.ready?.()]).then(([j]) => { if (j.ok && n === filesAsked) { files = j; refresh(); } }); },
    mounted: () => { if (!isPhone()) $('#new-file-name')?.focus(); }, // on a phone the keyboard would cover the list
    render: () => HOST.files.instead?.() || `<h4>${T('New project')}</h4><div class="newrow"><input id="new-file-name" aria-label="${T('New project')}" placeholder="${T('Name, e.g. Office move')}" maxlength="100"><button class="btn primary" data-act="create-file">${ic('plus')}${T('Create')}</button></div>
      <h4>${T('Your projects')}</h4><div class="files">${!files ? `<div class="mut">${T('Loading…')}</div>` : files.files.map(row).join('') || `<div class="mut">${T('No project files yet.')}</div>`}</div>`,
  });
  function row(f) {
    const cur = f.file === files.current, name = titleOf(f), file = esc(f.file);
    if (renaming === f.file) return `<div class="filerow ren"><input id="file-name" data-file="${file}" value="${esc(name)}" aria-label="${T('New name for “{0}”', esc(name))}" maxlength="100" spellcheck="false"><button class="btn primary" data-act="file-rename-ok">${T('Rename')}</button><button class="btn" data-act="file-rename-no">${T('Cancel')}</button></div>`;
    const tool = (act, icon, label) => `<button class="x" data-act="${act}" data-file="${file}" aria-label="${T(label + ' “{0}”', esc(name))}" data-hint="${T(label)}">${ic(icon)}</button>`;
    const note = HOST.files.note?.(f);
    return `<div class="filerow ${cur ? 'cur' : ''}"><button class="fileit ${cur ? 'cur' : ''}" data-act="open-file" data-file="${file}" ${cur ? 'disabled' : ''}>${ic('report')}<span><b>${esc(name)}</b><small>${file}${note ? ' · ' + esc(note) : ''}</small></span><small>${cur ? T('open now') : ago(f.modified)}</small></button>${tool('file-rename', 'edit', 'Rename')}${tool('file-copy', 'copy', 'Duplicate')}${tool('file-del', 'trash', 'Delete')}</div>`;
  }

  /** Runs one of the file requests; the answer brings the new list. Null if it was refused. */
  const change = (op, file, body = '') => enqueue(async () => {
    const j = await api('POST', `/api/files/${op}?file=${encodeURIComponent(file)}`, body);
    if (!j.ok) { if (!j.handled) toast(tr(j.error), 1); return null; }
    files = j; return j;
  });
  // Other projects find this one by its file name.
  const tell = (msg, j) => j.links.length ? toast([msg, T('{0} has links to the old file name. Check them.', j.links.join(', '))], 'warn') : toast(msg);
  const focusOn = (act, file) => $(`#dlg [data-act="${act}"][data-file="${CSS.escape(file)}"]`)?.focus();

  function startRename(file) { renaming = file; refresh(); const i = $('#file-name'); i?.focus(); i?.select(); }
  function stopRename() { const f = renaming; renaming = null; refresh(); focusOn('file-rename', f); }
  async function rename() {
    const file = renaming, name = $('#file-name').value.trim(), was = known(file);
    if (!was || !name || name === titleOf(was)) return stopRename();
    const open = file === files.current, folded = [...collapsed], j = await change('rename', file, name);
    if (!j) return $('#file-name')?.focus();
    renaming = null;
    if (open) { await load(); collapsed = new Set(folded); store('collapsed:' + D.path, JSON.stringify(folded)); render(); }
    refresh(); focusOn('file-rename', j.file);
    tell(T('Renamed to “{0}”', titleOf(known(j.file))), j);
  }
  async function duplicate(file) {
    const j = await change('duplicate', file); if (!j) return;
    refresh(); focusOn('file-rename', j.file);
    toast(T('Created “{0}”', titleOf(known(j.file))));
  }
  async function remove(file) {
    const name = titleOf(known(file));
    if (!await ask({ title: T('Delete “{0}”?', name), text: HOST.files.deleting(), ok: T('Delete'), danger: true })) return;
    if (file === files.current) {
      // Something has to stay open: the project used last, or an empty one.
      const list = files.files, names = new Set(list.map(f => f.file.toLowerCase())), stem = T('New project');
      for (const f of list) if (f.file !== file && await switchProject('/api/open', f.file)) break;
      let n = 1; while (names.has(`${stem}${n > 1 ? ` (${n})` : ''}.plan`.toLowerCase())) n++;
      if (D.path.split(/[\\/]/).pop() === file && !await switchProject('/api/create', n > 1 ? `${stem} (${n})` : stem)) return;
    }
    const j = await change('delete', file); if (!j) return;
    refresh(); $('#dlg .dlg-body')?.focus();
    tell(T('Deleted “{0}”', name), j);
  }
  registerAction('file-rename', el => startRename(el.dataset.file));
  registerAction('file-rename-ok', rename);
  registerAction('file-rename-no', stopRename);
  registerAction('file-copy', el => duplicate(el.dataset.file));
  registerAction('file-del', el => remove(el.dataset.file));
  $('#dlg').addEventListener('keydown', e => {
    if (e.target.id !== 'file-name' || e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); rename(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stopRename(); } // the dialog stays
  });

  addStrings('es', {
    'Your projects': 'Tus proyectos', 'New name for “{0}”': 'Nombre nuevo para “{0}”', 'Rename': 'Cambiar nombre', 'Duplicate': 'Duplicar', 'Delete': 'Eliminar', 'Rename “{0}”': 'Cambiar el nombre de “{0}”', 'Duplicate “{0}”': 'Duplicar “{0}”', 'Delete “{0}”': 'Eliminar “{0}”',
    'Renamed to “{0}”': 'Se cambió el nombre a “{0}”', '{0} has links to the old file name. Check them.': '{0} tiene vínculos con el nombre anterior del archivo. Revísalos.',
    'Delete “{0}”?': '¿Eliminar “{0}”?', 'The file and its version history will move to the .rplan-trash folder, in the same location. You can recover them from there.': 'El archivo y su historial de versiones se moverán a la carpeta .rplan-trash, en la misma ubicación. Puedes recuperarlos desde ahí.',
    'Renamed project': 'Se cambió el nombre del proyecto',
  });
  ES_SERVER.push([/^this project is open — open another one before deleting it$/, 'este proyecto está abierto: abre otro antes de eliminarlo'], [/^give the project a name$/, 'ponle un nombre al proyecto'],
    [/^(.*) already exists — choose another name$/, '$1 ya existe: elige otro nombre'], [/^there are too many copies with that name$/, 'ya hay demasiadas copias con ese nombre'], [/^can't move (.*?): (.*)$/, 'no se puede mover $1: $2']);
})();
