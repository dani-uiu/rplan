"use strict";
/* rplan on the web: files on the person's disk, links that carry a plan, backups, updates and
   everything else the desktop app doesn't need. Plugs into the shared interface through its
   registries and through HOST (src/ui/core.js), which says what depends on where the app runs. */
(() => {
  const web = window.RPLAN_WEB;
  if (!web || web.failed === 'old') return;

  /* ---------- words ---------- */
  const ES = {
    'Open from disk…': 'Abrir desde el disco…', 'Save a copy to disk…': 'Guardar una copia en el disco…', 'Copy a link to this plan': 'Copiar un enlace a este plan',
    'the whole plan, inside the link': 'el plan completo, dentro del enlace', 'Keep in sync with a file on disk…': 'Mantener sincronizado con un archivo del disco…', 'Stop syncing with “{0}”': 'Dejar de sincronizar con “{0}”',
    'Later': 'Más tarde', 'Reload': 'Recargar', 'Not now': 'Ahora no', 'New version ready.': 'Hay una versión nueva lista.',
    'rplan was updated in another tab. Reload when it suits you.': 'rplan se actualizó en otra pestaña. Recarga cuando te venga bien.',
    'Someone shared this plan. It isn’t stored on this device yet.': 'Alguien compartió este plan. Todavía no está guardado en este equipo.', 'Keep a copy': 'Guardar una copia', 'My projects': 'Mis proyectos',
    'Keep the shared plan first?': '¿Guardar antes el plan compartido?', 'It isn’t stored on this device yet, and opening a file would close it.': 'Todavía no está guardado en este equipo, y al abrir un archivo se cerraría.',
    'Keep a copy and open': 'Guardar una copia y abrir', 'Kept as “{0}” in this browser': 'Guardado como “{0}” en este navegador',
    'Link copied. The plan travels inside it: anyone with the link can read everything, rates and notes included.': 'Enlace copiado. El plan viaja dentro: quien tenga el enlace puede leerlo todo, incluidas tarifas y notas.',
    'This link is very long': 'Este enlace es muy largo',
    'It has {0} characters. Many chat and mail apps cut links that long, and a cut link doesn’t open. The file always works.': 'Tiene {0} caracteres. Muchas aplicaciones de chat y correo cortan enlaces así, y un enlace cortado no se abre. El archivo siempre funciona.',
    'Copy the link anyway': 'Copiar el enlace de todos modos', 'Save the file instead': 'Guardar el archivo', 'Copy this link': 'Copia este enlace',
    'The browser didn’t allow copying. Select the link and copy it.': 'El navegador no permitió copiar. Selecciona el enlace y cópialo.',
    'This browser can’t make links. Save the file instead.': 'Este navegador no puede crear enlaces. Guarda el archivo.',
    'This plan is too big for a link. Save the file instead.': 'Este plan es demasiado grande para un enlace. Guarda el archivo.',
    'Your browser isn’t keeping your changes: {0}. Save a copy to disk before you close this tab.': 'Tu navegador no está guardando tus cambios: {0}. Guarda una copia en el disco antes de cerrar esta pestaña.',
    'its storage is full': 'su almacenamiento está lleno', 'its storage is turned off, as in some private windows': 'su almacenamiento está desactivado, como en algunas ventanas privadas', 'Save a copy': 'Guardar una copia',
    'Free up space': 'Liberar espacio', 'Your changes are being kept again': 'Tus cambios vuelven a guardarse', 'Not saved': 'Sin guardar',
    '“{0}” has lived only in this browser for a week. Clearing browser data would delete it.': '“{0}” lleva una semana solo en este navegador. Borrar los datos del navegador lo eliminaría.', 'Saved “{0}”': 'Se guardó “{0}”',
    'Export failed: {0}': 'La exportación falló: {0}', '“{0}” can’t be opened: {1}': 'No se puede abrir “{0}”: {1}', 'this version doesn’t read that kind of file': 'esta versión no lee ese tipo de archivo',
    'the file is too big': 'el archivo es demasiado grande', 'Drop to open': 'Suelta para abrir', 'A copy stays in this browser. Nothing is uploaded.': 'Queda una copia en este navegador. No se sube nada.',
    'You’re working on a copy of “{0}” in this browser.': 'Trabajas sobre una copia de “{0}” en este navegador.', 'Save changes to the file too': 'Guardar también en el archivo', 'Only in this browser': 'Solo en este navegador',
    'Every change is now saved to “{0}” too': 'Cada cambio se guarda también en “{0}”', 'The browser didn’t allow writing to “{0}”': 'El navegador no permitió escribir en “{0}”',
    'No longer syncing with “{0}”. The file stays as it is.': 'Ya no se sincroniza con “{0}”. El archivo queda como está.',
    'The browser needs your permission again to keep “{0}” on disk up to date.': 'El navegador vuelve a pedir tu permiso para mantener al día “{0}” en el disco.', 'Allow': 'Permitir', 'Stop syncing': 'Dejar de sincronizar',
    '“{0}” on disk was moved or deleted. This project is still safe in this browser.': '“{0}” ya no está en el disco. Este proyecto sigue a salvo en este navegador.', 'Choose where to save': 'Elegir dónde guardar',
    '“{0}” changed on disk, and here too. Which one do you want to go on with?': '“{0}” cambió en el disco, y aquí también. ¿Con cuál quieres seguir?', 'The one on disk': 'La del disco', 'The one here': 'La de aquí',
    'Keep both, stop syncing': 'Conservar ambas, sin sincronizar', 'Now using the version on disk. The other one is in Version history.': 'Ahora usas la versión del disco. La otra está en el historial de versiones.',
    'The file on disk can’t be read: {0}': 'No se puede leer el archivo del disco: {0}', 'Couldn’t write “{0}”: {1}': 'No se pudo escribir “{0}”: {1}',
    'They live in this browser, on this device. Nobody else can see them, and clearing browser data deletes them: keep a copy on disk.': 'Viven en este navegador, en este equipo. Nadie más puede verlos, y borrar los datos del navegador los elimina: guarda una copia en el disco.',
    'Download all my projects': 'Descargar todos mis proyectos', 'Restore from a backup…': 'Restaurar desde una copia…',
    'The project and its version history leave this browser. This can’t be undone. A file on your disk isn’t touched.': 'El proyecto y su historial salen de este navegador. No se puede deshacer. Los archivos de tu disco no se tocan.',
    'Restored {0} project(s)': 'Se restauraron {0} proyecto(s)', '{0} already here': '{0} ya estaban aquí', 'couldn’t read {0}': 'no se pudo leer {0}',
    'Nothing in “{0}” looks like an rplan backup': 'No hay ninguna copia de rplan en “{0}”', 'Backup saved with {0} project(s)': 'Copia guardada con {0} proyecto(s)', 'Using {0} of storage': 'Usa {0} de almacenamiento',
    'The browser will keep them until you delete them.': 'El navegador los conservará hasta que tú los elimines.', 'Kept what you typed just before closing': 'Se conservó lo que escribiste justo antes de cerrar',
    'What you typed just before closing is in “{0}”': 'Lo que escribiste justo antes de cerrar está en “{0}”',
    'That template isn’t available here, so this is an empty project': 'Esa plantilla no está disponible aquí: este es un proyecto vacío',
    'Open the file “{0}” that was shared with rplan?': '¿Abrir el archivo “{0}” que se compartió con rplan?', 'Saved in this browser': 'Guardado en este navegador', 'Install rplan': 'Instalar rplan',
    'its own window, opens .plan files': 'en su propia ventana, abre archivos .plan', 'rplan couldn’t start': 'rplan no pudo arrancar',
    'Something went wrong inside rplan, so that change wasn’t made. Everything before it is safe.': 'Algo falló dentro de rplan y ese cambio no se hizo. Todo lo anterior está a salvo.',
    'Open another project': 'Abrir otro proyecto', 'Save to disk': 'Guardar en el disco', 'Stop syncing with the file on disk': 'Dejar de sincronizar con el archivo del disco',
    '“{0}” was renamed or deleted in another tab': '“{0}” cambió de nombre o se eliminó en otra pestaña', 'Saved automatically in this browser': 'Se guarda solo, en este navegador',
    'also in “{0}” on disk': 'también en “{0}” en el disco', 'Download all': 'Descargar todos', 'Shared plan, not saved': 'Plan compartido, sin guardar',
    'Saved in this browser and in “{0}”': 'Guardado en este navegador y en “{0}”', 'Link': 'Enlace',
  };
  // The strip and the full-page messages also have to work when part of the interface didn't arrive.
  if (typeof addStrings === 'function') addStrings('es', ES);
  const W = web.say = typeof T === 'function' ? T : s => s;
  const say = (msg, kind) => typeof toast === 'function' ? toast(msg, kind) : console.info(msg);

  /* ---------- small things ---------- */
  const keep = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem('rplan.web.' + k)); localStorage.setItem('rplan.web.' + k, JSON.stringify(v)); } catch (e) {} return null; };
  const here = { get: k => { try { return sessionStorage.getItem('rplan.' + k); } catch (e) { return null; } }, set: (k, v) => { try { sessionStorage.setItem('rplan.' + k, v); } catch (e) {} } };
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) if (k in e && k !== 'role') e[k] = v; else e.setAttribute(k, v);
    e.append(...kids.filter(x => x != null)); return e;
  }
  const icon = name => { const t = document.createElement('template'); t.innerHTML = ic(name); return t.content; };
  const button = (label, run, cls = '') => h('button', { type: 'button', className: 'btn ' + cls, onclick: run }, label);
  const call = async (op, q = {}, body = '') => (await fetch(`/api/web/${op}?${new URLSearchParams(q)}`, { method: 'POST', body })).json();
  const allFiles = async () => { try { const j = await call('files'); if (j.ok) return j.files; } catch (e) {} return readStorage(); };
  const textOf = async name => (await call('files', { name })).files?.[0]?.text;
  const isPlan = f => /\.plan$/i.test(f.name) && !f.name.includes('/');
  const titleOf = f => /^\s*project\s+(.+)$/m.exec(f.text.slice(0, 4000))?.[1].trim() || f.name.replace(/\.plan$/i, '');
  const settled = async () => { web.commitTyping(true); await null; await chain; };
  const openProject = async name => { if (D) return switchProject('/api/open', name); here.set('open', name); location.replace('/app/'); };

  /** The files straight from the browser's storage, for when the engine doesn't start. */
  function readStorage() {
    return new Promise((res, rej) => {
      const q = indexedDB.open('rplan');
      q.onerror = () => rej(q.error);
      q.onupgradeneeded = () => q.transaction.abort(); // there was nothing
      q.onsuccess = () => { const g = q.result.transaction('files').objectStore('files').getAll(); g.onsuccess = () => { q.result.close(); res(g.result); }; g.onerror = () => rej(g.error); };
    });
  }

  /* ---------- notices: a strip under the header, two at most ---------- */
  const notices = new Map();
  /** `buttons`: [[label, function, primary?], …]. A function that returns true leaves the notice there. */
  function notice(id, rank, text, buttons) { notices.set(id, { rank, text, buttons }); drawNotices(); }
  function unnotice(id) { if (notices.delete(id)) drawNotices(); }
  function drawNotices() {
    let box = document.getElementById('web-notices');
    if (!box) {
      box = h('div', { id: 'web-notices', role: 'status' });
      document.querySelector('.work').before(box);
      box.addEventListener('click', e => e.stopPropagation());
    }
    const top = [...notices].sort((a, b) => b[1].rank - a[1].rank).slice(0, 2);
    box.replaceChildren(...top.map(([id, n]) => h('div', { className: 'web-notice' + (n.rank >= 8 ? ' bad' : '') }, n.rank >= 8 ? icon('warning') : icon('info'), h('span', {}, n.text),
      ...n.buttons.map(([label, run, first]) => button(label, async () => { if ((await run?.()) !== true) unnotice(id); }, 'sm' + (first ? ' primary' : ''))))));
    dispatchEvent(new Event('resize')); // the chart paints only the rows that fit
  }

  /* ---------- saving files ---------- */
  function saveAs(blob, name) {
    const a = h('a', { href: URL.createObjectURL(blob), download: name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-') });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  /** An export: asks the engine for the file and saves it. */
  const exportFile = async url => {
    await settled();
    const r = await fetch(url);
    if (!r.ok) { const j = await r.json().catch(() => ({})); say(W('Export failed: {0}', tr(j.error || String(r.status))), 1); return false; }
    const name = r.fileName || 'project' + (/\.\w+$/.exec(url.split('?')[0])?.[0] || '');
    saveAs(await r.blob(), name);
    say(W('Saved “{0}”', name));
    if (/\.plan$/i.test(name) && !practice) copied();
    return true;
  };
  const PLAN_TYPE = [{ description: 'rplan', accept: { 'text/plain': ['.plan'] } }];
  const cancelled = e => e?.name === 'AbortError';
  async function pickTarget() {
    try { return await showSaveFilePicker({ suggestedName: web.current || 'project.plan', types: PLAN_TYPE }); } catch (e) { if (!cancelled(e)) say(e.message, 1); return null; }
  }
  async function writeFile(handle, text) { const w = await handle.createWritable(); try { await w.write(text); await w.close(); } catch (e) { await w.abort?.().catch(() => {}); throw e; } }
  async function saveCopy() {
    if (!window.showSaveFilePicker) return exportFile('/api/export.plan');
    const to = await pickTarget(); if (!to) return;
    await settled();
    try { await writeFile(to, await textOf(web.current)); copied(); say(W('Saved “{0}”', to.name)); } catch (e) { say(W('Couldn’t write “{0}”: {1}', to.name, e.message), 1); }
  }

  /* ---------- zip, written and read here ---------- */
  const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = b => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  async function zip(files) {
    const out = [], dir = []; let at = 0;
    for (const f of files) {
      const name = new TextEncoder().encode(f.name), raw = new TextEncoder().encode(f.text), packed = window.CompressionStream ? await web.through(new CompressionStream('deflate-raw'), raw) : raw;
      const d = new Date(f.at / 1000), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = Math.max(0, d.getFullYear() - 1980) << 9 | d.getMonth() + 1 << 5 | d.getDate();
      const common = [20, 0x800, packed === raw ? 0 : 8, time, date], sizes = [crc(raw), packed.length, raw.length];
      const head = (sig, extra, size) => { const v = new DataView(new ArrayBuffer(size)); let i = 0; v.setUint32(0, sig, true); i = 4; for (const x of extra) { v.setUint16(i, x, true); i += 2; } for (const x of common) { v.setUint16(i, x, true); i += 2; } for (const x of sizes) { v.setUint32(i, x, true); i += 4; } v.setUint16(i, name.length, true); return v; };
      out.push(head(0x04034b50, [], 30), name, packed);
      const c = head(0x02014b50, [20], 46); c.setUint32(42, at, true); dir.push(c, name);
      at += 30 + name.length + packed.length;
    }
    const size = dir.reduce((n, x) => n + x.byteLength, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
    return new Blob([...out, ...dir, end], { type: 'application/zip' });
  }
  async function unzip(bytes, max = 2e8) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), out = [];
    let e = bytes.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('not a zip');
    let i = v.getUint32(e + 16, true);
    for (let n = v.getUint16(e + 10, true); n > 0; n--) {
      if (v.getUint32(i, true) !== 0x02014b50) throw new Error('damaged zip');
      const method = v.getUint16(i + 10, true), size = v.getUint32(i + 20, true), nl = v.getUint16(i + 28, true), at = v.getUint32(i + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(i + 46, i + 46 + nl)), from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), data = bytes.subarray(from, from + size);
      i += 46 + nl + v.getUint16(i + 30, true) + v.getUint16(i + 32, true);
      if (!/\.(plan|history)$/i.test(name) || method && method !== 8) continue;
      const raw = method ? await web.through(new DecompressionStream('deflate-raw'), data, max) : data;
      if ((max -= raw.length) < 0) throw new Error('too big');
      out.push({ name: /\.history$/i.test(name) ? '.rplan-history/' + name.split('/').pop() : name.split('/').pop(), text: new TextDecoder().decode(raw) });
    }
    return out;
  }
  async function backup() {
    const files = await allFiles().catch(() => []), n = files.filter(isPlan).length;
    const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    saveAs(await zip(files), `rplan-projects-${day}.zip`);
    files.filter(isPlan).forEach(f => copied(f.name));
    say(W('Backup saved with {0} project(s)', n));
  }
  web.backup = backup;
  async function restoreBackup(file) {
    let list = [];
    try { list = await unzip(new Uint8Array(await file.arrayBuffer())); } catch (e) {}
    if (!list.some(isPlan)) return say(W('Nothing in “{0}” looks like an rplan backup', file.name), 1);
    const r = await call('restore', {}, JSON.stringify(list));
    if (!r.ok) return say(tr(r.error), 1);
    say([W('Restored {0} project(s)', r.added.length), r.same ? W('{0} already here', r.same) : '', r.bad.length ? W('couldn’t read {0}', r.bad.join(', ')) : ''].filter(Boolean).join(' · '), r.bad.length ? 'warn' : undefined);
    if (r.added.length === 1) await openProject(r.added[0]);
  }

  /* ---------- opening files ---------- */
  const KINDS = ['.plan', '.xml', '.xlsx', '.csv', '.tsv', '.pod', '.xer', '.gan', '.json'];
  const canLink = x => !!x && typeof x.createWritable === 'function';
  /** Opens files from the disk, each as a project of its own. `items`: [{ file, handle? }]. The last one stays open. */
  async function openFiles(items) {
    if (web.preview) {
      if (!items.length || !await ask({ title: W('Keep the shared plan first?'), text: W('It isn’t stored on this device yet, and opening a file would close it.'), ok: W('Keep a copy and open') })) return;
      await keepShared();
    }
    await settled();
    let last = null;
    for (const { file, handle } of items) {
      if (/\.zip$/i.test(file.name)) { await restoreBackup(file); continue; }
      if (file.size > 6e7) { say(W('“{0}” can’t be opened: {1}', file.name, W('the file is too big')), 1); continue; }
      const linked = handle && await linkOf(handle);
      if (linked) { last = { name: linked.name, was: true }; continue; }
      const j = await call('add', { name: file.name }, file);
      if (!j.ok) { say(W('“{0}” can’t be opened: {1}', file.name, /\.(xlsx|csv|pod|xer)$/i.test(file.name) && /UTF-8|XML/.test(j.error) ? W('this version doesn’t read that kind of file') : tr(j.error)), 1); continue; }
      last = { name: j.file, file, handle };
    }
    if (!last) return;
    await openProject(last.name);
    if (last.was) return sync(last.name);
    if (canLink(last.handle) && /\.plan$/i.test(last.file.name)) {
      const { name, handle, file } = last, text = await file.text();
      notice('link', 5, W('You’re working on a copy of “{0}” in this browser.', file.name), [[W('Save changes to the file too'), () => link(name, handle, text, file.lastModified), true], [W('Only in this browser')]]);
    }
  }
  /** Plans and backups open at once; files of other programs go through the import dialog, which shows them first. */
  async function bring(items) {
    const ours = items.filter(i => web.preview || /\.(plan|zip)$/i.test(i.file.name)), rest = items.filter(i => !ours.includes(i));
    if (ours.length) await openFiles(ours);
    if (rest.length) importFiles(rest.map(i => i.file));
  }
  async function openFromDisk() {
    if (window.showOpenFilePicker) {
      let hs; try { hs = await showOpenFilePicker({ multiple: true, types: [{ description: 'rplan, MS Project, ProjectLibre, Excel, Primavera', accept: { 'application/octet-stream': [...KINDS, '.zip'] } }] }); } catch (e) { if (!cancelled(e)) say(e.message, 1); return; }
      return bring(await Promise.all(hs.map(async handle => ({ handle, file: await handle.getFile() }))));
    }
    const i = h('input', { type: 'file', multiple: true, accept: [...KINDS, '.zip'].join(','), hidden: true });
    i.addEventListener('change', e => { e.stopPropagation(); bring([...i.files].map(file => ({ file }))); i.remove(); });
    document.body.append(i); i.click();
  }
  web.openFiles = openFiles;
  let veil = null, veilT;
  const hasFiles = e => [...e.dataTransfer?.types || []].includes('Files');
  addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    if (!veil) { veil = h('div', { id: 'web-veil' }, h('div', {}, h('b', {}, W('Drop to open')), W('A copy stays in this browser. Nothing is uploaded.'))); document.body.append(veil); }
    clearTimeout(veilT); veilT = setTimeout(() => { veil?.remove(); veil = null; }, 250);
  });
  addEventListener('drop', async e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.stopImmediatePropagation(); veil?.remove(); veil = null;
    // The list is emptied as soon as this handler gives way: ask for everything at once.
    const items = [...e.dataTransfer.items].filter(i => i.kind === 'file').map(i => ({ file: i.getAsFile(), handle: i.getAsFileSystemHandle?.() }));
    const all = await Promise.all(items.map(async i => ({ file: i.file, handle: await Promise.resolve(i.handle).catch(() => null) })));
    bring(all.filter(i => i.file && i.handle?.kind !== 'directory'));
  }, true);

  /* ---------- a project that is also a file on disk ---------- */
  let linksDb;
  const links = async (mode, f) => {
    linksDb ||= new Promise((res, rej) => { const q = indexedDB.open('rplan-links', 1); q.onupgradeneeded = () => q.result.createObjectStore('links', { keyPath: 'name' }); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    const q = f((await linksDb).transaction('links', mode).objectStore('links'));
    return new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  };
  const getLink = name => links('readonly', s => s.get(name)).catch(() => null), getLinks = () => links('readonly', s => s.getAll()).catch(() => []);
  const putLink = l => links('readwrite', s => s.put(l));
  async function linkOf(handle) { for (const l of await getLinks()) if (await l.handle.isSameEntry?.(handle).catch(() => false)) return l; return null; }
  /** `disk` is the text both sides had when they last agreed; `stamp`, the file's time then. */
  async function link(name, handle, disk, stamp) {
    let ok = false; try { ok = await handle.requestPermission({ mode: 'readwrite' }) === 'granted'; } catch (e) {}
    if (!ok) { say(W('The browser didn’t allow writing to “{0}”', handle.name), 1); return; }
    await putLink({ name, handle, disk, stamp });
    copied(name); say(W('Every change is now saved to “{0}” too', handle.name)); await where();
    return sync(name).then(() => {});
  }
  async function linkNew() { const to = await pickTarget(); if (!to) return; await settled(); const f = await to.getFile(); return link(web.current, to, await f.text(), f.lastModified); }
  async function unlink(name) { const l = await getLink(name); await links('readwrite', s => s.delete(name)); unnotice('disk'); await where(); if (l) say(W('No longer syncing with “{0}”. The file stays as it is.', l.handle.name)); }
  let syncing = Promise.resolve();
  const sync = name => syncing = syncing.then(() => syncNow(name)).catch(e => console.warn('sync', e));
  async function syncNow(name) {
    const l = await getLink(name); if (!l || web.preview) return;
    const file = l.handle.name, shown = name === web.current;
    if (await l.handle.queryPermission({ mode: 'readwrite' }) !== 'granted') {
      if (shown) notice('disk', 6, W('The browser needs your permission again to keep “{0}” on disk up to date.', file), [[W('Allow'), async () => { if (await l.handle.requestPermission({ mode: 'readwrite' }).catch(() => '') !== 'granted') return true; sync(name); }, true], [W('Stop syncing'), () => unlink(name)]]);
      return;
    }
    const look = async () => { const f = await l.handle.getFile(); return { disk: await f.text(), stamp: f.lastModified }; };
    let now; try { now = await look(); } catch (e) {
      if (shown) notice('disk', 8, W('“{0}” on disk was moved or deleted. This project is still safe in this browser.', file), [[W('Choose where to save'), linkNew, true], [W('Stop syncing'), () => unlink(name)]]);
      return;
    }
    const mine = await textOf(name); if (mine == null) return;
    const agree = async (disk, stamp, same = null) => { await putLink({ ...l, disk, stamp, same }); unnotice('disk'); };
    const write = async () => {
      const text = await textOf(name);
      try { await writeFile(l.handle, text); await agree(text, (await l.handle.getFile()).lastModified); copied(name); return true; }
      catch (e) { say(W('Couldn’t write “{0}”: {1}', file, e.message), 1); return false; }
    };
    const read = async () => {
      let x, r; try { x = await look(); r = await call('replace', { name, note: 'Edit' }, x.disk); } catch (e) { r = { error: e.message }; }
      if (!r.ok) { say(W('The file on disk can’t be read: {0}', tr(r.error)), 1); return false; }
      await agree(x.disk, x.stamp, await textOf(name)); // the engine writes a plan its own way: that isn't a change of ours
      return true;
    };
    const untouched = mine === l.disk || mine === l.same;
    if (now.disk === mine) return agree(mine, now.stamp);
    if (now.disk === l.disk) { if (untouched) return agree(l.disk, now.stamp, l.same); await write(); return; }
    if (untouched && await read()) return;
    if (shown) notice('disk', 9, W('“{0}” changed on disk, and here too. Which one do you want to go on with?', file), [
      [W('The one on disk'), async () => { if (!await read()) return true; say(W('Now using the version on disk. The other one is in Version history.')); }],
      [W('The one here'), async () => !await write()], [W('Keep both, stop syncing'), () => unlink(name)]]);
  }
  /** Did the file on disk change? Cheap enough to ask every few seconds. */
  async function watchDisk() {
    if (document.visibilityState !== 'visible' || notices.has('disk') || web.failed) return;
    const l = await getLink(web.current); if (!l) return;
    if (await l.handle.queryPermission({ mode: 'readwrite' }) !== 'granted') return sync(l.name);
    const f = await l.handle.getFile().catch(() => null);
    if (!f || f.lastModified !== l.stamp) sync(l.name);
  }

  /* ---------- keeping the work safe ---------- */
  const DAY = 864e5, storageWhy = () => /Quota/i.test(web.storageError) ? W('its storage is full') : W('its storage is turned off, as in some private windows');
  let retry;
  function drawStorage(ok) {
    render();
    clearInterval(retry);
    if (!ok) retry = setInterval(() => web.engine.postMessage({ type: 'retry' }), 3000);
    if (ok) { if (notices.has('storage')) { unnotice('storage'); say(W('Your changes are being kept again')); } return; }
    notice('storage', 10, W('Your browser isn’t keeping your changes: {0}. Save a copy to disk before you close this tab.', storageWhy()), [[W('Save a copy'), async () => { await saveCopy(); return true; }, true], ...(/Quota/i.test(web.storageError) ? [[W('Free up space'), () => { openDialog('open'); return true; }]] : [])]);
  }
  web.onStorage = ok => { if (!web.preview) drawStorage(ok); };
  /** Remembers that the project has a copy outside this browser. */
  function copied(name = web.current) { const k = keep('copies') || {}; k[name] = { since: null }; keep('copies', k); unnotice('copy'); }
  web.onSaved = async name => {
    // The first real edit is the moment to ask: now there's something worth keeping.
    if (!keep('asked')) { keep('asked', true); navigator.storage?.persist?.().catch(() => {}); }
    clearTimeout(web.syncT); web.syncT = setTimeout(() => sync(name), 400);
    if (await getLink(name)) return;
    const all = keep('copies') || {}, k = all[name] ||= { since: null };
    if (!k.since) { k.since = Date.now(); keep('copies', all); }
    else if (Date.now() - k.since > 7 * DAY && name === web.current) notice('copy', 1, W('“{0}” has lived only in this browser for a week. Clearing browser data would delete it.', name.replace(/\.plan$/i, '')), [[W('Save a copy'), () => { saveCopy(); }, true], [W('Later'), () => { const c = keep('copies') || {}; c[name] = { since: Date.now() }; keep('copies', c); }]]);
  };
  web.onChanged = async m => {
    if (m.gone) { await load(); say(W('“{0}” was renamed or deleted in another tab', m.gone.replace(/\.plan$/i, '')), 'warn'); }
  };
  /** The file list changed: what is known about a file on disk and its copies goes with the new name. */
  web.onFiles = async (op, { from, file }) => {
    if (op === 'duplicate' || web.preview) return;
    const k = keep('copies') || {}, l = await getLink(from), to = op === 'rename' && file !== from ? file : null;
    if (to) { if (k[from]) k[to] = k[from]; if (l) await putLink({ ...l, name: to }); }
    else if (op === 'rename') return;
    delete k[from]; keep('copies', k);
    if (l) await links('readwrite', s => s.delete(from));
    await where();
    if (to && l) sync(to);
  };

  /* ---------- links that carry the plan ---------- */
  async function toClipboard(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {}
    openDialog('web-link', text);
    return false;
  }
  async function copyLink() {
    if (!window.CompressionStream) return say(W('This browser can’t make links. Save the file instead.'), 1);
    await settled();
    const url = await web.linkFor(D.text), n = url.length;
    if (n > 1.4e6) return say(W('This plan is too big for a link. Save the file instead.'), 1);
    if (n > 8000) return openDialog('web-long', url);
    await sendLink(url);
  }
  async function sendLink(url) {
    if (await toClipboard(url)) say(W('Link copied. The plan travels inside it: anyone with the link can read everything, rates and notes included.'));
  }
  async function keepShared() {
    await settled();
    const j = await call('keep', {}, D.text);
    if (!j.ok) { say(tr(j.error), 1); return true; }
    web.preview = false;
    history.replaceState(null, '', '/app/#' + view);
    unnotice('shared');
    await openProject(j.file);
    say(W('Kept as “{0}” in this browser', j.file)); if (!web.storageOk) drawStorage(false);
    await where();
  }

  /* ---------- the projects of this browser ---------- */
  const bytes = n => n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`;
  let onDisk = new Map(), usage = ''; // project → its file on disk
  const btn = (act, label, cls = '') => `<button class="btn ${cls}" data-act="${act}">${W(label)}</button>`;
  Object.assign(HOST, {
    download: exportFile,
    history: () => W('Saved automatically in this browser'),
    // The status bar says where the project lives; the button opens the list of projects.
    saved: () => `<button class="web-where${web.preview || !web.storageOk ? ' bad' : ''}" data-act="open">${ic(web.preview || !web.storageOk ? 'warning' : 'check')}${esc(whereText())}</button>`,
    files: {
      sub: () => W('They live in this browser, on this device. Nobody else can see them, and clearing browser data deletes them: keep a copy on disk.'),
      ready: async () => {
        onDisk = new Map((await getLinks()).map(l => [l.name, l.handle.name]));
        const use = await navigator.storage?.estimate?.().catch(() => null), safe = await navigator.storage?.persisted?.().catch(() => false);
        usage = [use?.usage ? W('Using {0} of storage', bytes(use.usage)) + '.' : '', safe ? W('The browser will keep them until you delete them.') : ''].filter(Boolean).join(' ');
      },
      note: f => onDisk.has(f.file) ? W('also in “{0}” on disk', onDisk.get(f.file)) : '',
      foot: () => web.preview ? '' : `<small class="mut web-use">${esc(usage)}</small>${btn('web-open', 'Open from disk…')}${btn('web-backup', 'Download all')}`,
      deleting: () => W('The project and its version history leave this browser. This can’t be undone. A file on your disk isn’t touched.'),
      instead: () => web.preview ? `<p>${W('Someone shared this plan. It isn’t stored on this device yet.')}</p><div class="btnrow">${btn('web-keep', 'Keep a copy', 'primary')}${btn('web-mine', 'My projects')}</div>` : '',
    },
  });
  const whereText = () => web.preview ? W('Shared plan, not saved') : !web.storageOk ? W('Not saved') : linkedTo ? W('Saved in this browser and in “{0}”', linkedTo) : W('Saved in this browser');
  let linkedTo = null;
  /** Finds out whether the open project is also a file on disk, and says so. */
  async function where() { linkedTo = web.preview ? null : (await getLink(web.current))?.handle.name || null; if (D) render(); }

  registerDialog('web-link', {
    title: () => W('Copy this link'), width: 460,
    render: url => `<p>${W('The browser didn’t allow copying. Select the link and copy it.')}</p><input class="web-wide" value="${esc(url)}" readonly aria-label="${W('Copy this link')}" autofocus>`,
    mounted: d => d.querySelector('.web-wide').select(),
  });
  registerDialog('web-long', {
    title: () => W('This link is very long'), width: 460,
    render: url => `<p>${W('It has {0} characters. Many chat and mail apps cut links that long, and a cut link doesn’t open. The file always works.', url.length.toLocaleString(LANG))}</p>`,
    foot: () => `${btn('dlg-close', 'Cancel')}${btn('web-long-link', 'Copy the link anyway')}<button class="btn primary" data-act="web-copy" autofocus>${W('Save the file instead')}</button>`,
  });

  /* ---------- in the menus, the command palette and on the keyboard ---------- */
  let installer = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; });
  const open = () => { closeDialog(); return openFromDisk(); };
  const ACTIONS = {
    'web-open': open, 'web-restore': open, 'web-copy': () => { closeDialog(); return saveCopy(); }, 'web-link': copyLink, 'web-long-link': () => { const url = dlgArg; closeDialog(); return sendLink(url); },
    'web-sync': linkNew, 'web-unsync': () => unlink(web.current), 'web-backup': backup, 'web-keep': async () => { closeDialog(); if (await keepShared() !== true) unnotice('shared'); }, 'web-mine': () => location.replace('/app/'),
    'web-save': async () => { if (!linkedTo) return saveCopy(); await settled(); await sync(web.current); say(W('Saved “{0}”', linkedTo)); },
    'web-install': async () => { const i = installer; installer = null; await i?.prompt(); },
  };
  for (const [a, f] of Object.entries(ACTIONS)) registerAction(a, () => f());
  const always = () => true, stored = () => !web.preview, picker = !!window.showSaveFilePicker;
  for (const [id, icon, label, when, o] of [
    ['web-open', 'open', 'Open from disk…', always, { words: 'file import' }], ['web-copy', 'export', 'Save a copy to disk…', always, { words: 'file download' }],
    ['web-save', 'export', 'Save to disk', always, { keys: 'Ctrl+S', typing: true, hidden: true }],
    ['web-link', 'link', 'Copy a link to this plan', always, { group: 'share', words: 'share url' }],
    ['web-sync', 'repeat', 'Keep in sync with a file on disk…', () => stored() && picker && !linkedTo], ['web-unsync', 'close', 'Stop syncing with the file on disk', () => !!linkedTo],
    ['web-backup', 'export', 'Download all my projects', stored, { words: 'backup zip' }], ['web-restore', 'import', 'Restore from a backup…', stored, { words: 'zip' }],
    ['web-install', 'plus', 'Install rplan', () => !!installer, { group: 'app' }],
  ]) registerCommand({ id, label: () => W(label), icon, group: 'project', when, run: () => act(id), ...o });
  registerMenu('project', () => [
    ['h', whereText()], ...(stored() ? [['web-open', W('Open from disk…'), '', '', { icon: 'open' }]] : [['web-keep', W('Keep a copy'), '', '', { icon: 'plus' }]]), ['web-copy', W('Save a copy to disk…'), linkedTo ? '' : keyLabel('Ctrl+S'), '', { icon: 'export' }],
    ...(linkedTo ? [['web-unsync', W('Stop syncing with “{0}”', linkedTo), '', '', { icon: 'close' }]] : stored() && picker ? [['web-sync', W('Keep in sync with a file on disk…'), '', '', { icon: 'repeat' }]] : []),
    ...(installer ? [['web-install', W('Install rplan'), W('its own window, opens .plan files'), '', { icon: 'plus' }]] : []),
  ]);

  /* ---------- new versions ---------- */
  async function updates() {
    if (!navigator.serviceWorker) return;
    let mine = false, had = !!navigator.serviceWorker.controller;
    const apply = async w => { await settled(); await sync(web.current); mine = true; w.postMessage('use'); setTimeout(() => location.reload(), 4000); return true; };
    const offer = w => { if (navigator.serviceWorker.controller) notice('update', 3, W('New version ready.'), [[W('Reload'), () => apply(w), true], [W('Later')]]); };
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (mine) location.reload(); else if (had) notice('update', 3, W('rplan was updated in another tab. Reload when it suits you.'), [[W('Reload'), async () => { await settled(); location.reload(); }, true], [W('Later')]]); had = true; });
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/app/', updateViaCache: 'none' });
      const watch = w => w?.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); });
      if (reg.waiting) offer(reg.waiting);
      watch(reg.installing); reg.addEventListener('updatefound', () => watch(reg.installing));
      let last = Date.now();
      const look = () => { if (document.visibilityState === 'visible' && Date.now() - last > 36e5) { last = Date.now(); reg.update().catch(() => {}); } };
      setInterval(look, 6e5); document.addEventListener('visibilitychange', look);
    } catch (e) { console.info('offline use is off:', e.message); }
  }

  /* ---------- start ---------- */
  /** /app/?new, ?sample, ?template=<id>, and a file shared from another app (?shared). */
  async function startWith(url) {
    const q = new URL(url).searchParams;
    if (!['new', 'sample', 'template', 'shared'].some(k => q.has(k))) return;
    if (!web.preview) history.replaceState(null, '', '/app/' + location.hash);
    if (q.has('shared')) {
      const box = await caches.open('rplan-shared'), found = await box.match('/app/shared'); await box.delete('/app/shared');
      if (!found) return;
      const file = new File([await found.blob()], decodeURIComponent(found.headers.get('X-Name') || 'Project.plan'));
      if (await ask({ title: W('Open the file “{0}” that was shared with rplan?', file.name), text: W('A copy stays in this browser. Nothing is uploaded.'), ok: W('Open'), cancel: W('Not now') })) await bring([{ file }]);
      return;
    }
    const id = q.get('template'), files = (await allFiles()).filter(isPlan);
    const sample = q.has('sample') && T('Website Launch'), numbered = f => f.name.startsWith(sample) && /^( \(\d+\))?\.plan$/.test(f.name.slice(sample.length));
    if (sample) { const had = files.find(numbered); if (had) return openProject(had.name); }
    if (id && typeof startTemplate === 'function') return startTemplate(id);
    const names = new Set(files.map(f => f.name.toLowerCase())), stem = sample || W('New project');
    let n = 1; const name = () => n > 1 ? `${stem} (${n})` : stem; while (names.has(name().toLowerCase() + '.plan')) n++;
    const r = await fetch('/api/create' + (id ? '?template=' + encodeURIComponent(id) : ''), { method: 'POST', body: name() }), j = await r.json();
    if (!j.ok) return say(tr(j.error), 1);
    if (sample) await fetch('/api/sample?lang=' + LANG, { method: 'POST' });
    await openProject(name() + '.plan');
    if (id && !j.tasks.length) say(W('That template isn’t available here, so this is an empty project'), 'warn');
  }
  let started;
  const firstUrl = web.href, begun = new Promise(r => started = r);
  window.launchQueue?.setConsumer(async l => {
    await begun;
    if (l.files?.length) return bring(await Promise.all(l.files.map(async handle => ({ handle, file: await handle.getFile() }))));
    if (l.targetURL && l.targetURL !== firstUrl) { const u = new URL(l.targetURL); if (u.hash.startsWith('#p=')) location.assign(u); else startWith(u); }
  });
  if (web.preview) {
    notice('shared', 7, W('Someone shared this plan. It isn’t stored on this device yet.'), [[W('Keep a copy'), keepShared, true], [W('My projects'), () => { location.replace('/app/'); return true; }]]);
  }
  const main = document.getElementById('main');
  const first = () => {
    if (!main.childElementCount) return false;
    rplanReady(); where(); updates();
    if (!web.storageOk && !web.preview) drawStorage(false);
    for (const f of web.rescued || []) say(f === web.current ? W('Kept what you typed just before closing') : W('What you typed just before closing is in “{0}”', f.split('/').pop()));
    let seen = web.current;
    setInterval(() => { if (web.current !== seen && !web.preview) { seen = web.current; unnotice('disk'); unnotice('copy'); where(); } watchDisk(); }, 2500);
    startWith(firstUrl).then(started, e => { started(); say(e.message, 1); });
    if (!web.preview) sync(web.current);
    return true;
  };
  if (!first()) { const o = new MutationObserver(() => { if (first()) o.disconnect(); }); o.observe(main, { childList: true }); }
  // The project may be the problem, not the engine: say so instead of leaving an empty window.
  fetch('/api/project').then(async r => {
    if (r.ok || web.failed) return;
    if (web.preview) return rplanFail('link');
    const j = await r.json(), others = (await allFiles()).filter(f => isPlan(f) && f.name !== web.current).sort((a, b) => b.at - a.at);
    rplanFail('project', tr(j.error), [['Open another project', ES['Open another project'], async () => { here.set('open', others[0]?.name || ''); if (!others.length) await fetch('/api/create', { method: 'POST', body: W('New project') }).then(() => here.set('open', W('New project') + '.plan')); location.replace('/app/'); }]]);
  });
})();
