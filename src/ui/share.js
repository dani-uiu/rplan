"use strict";
/* rplan — Share: what people want to do with a plan (send it, open it elsewhere, put it in a calendar or a page, keep
   a copy), not a list of formats. Each way says what the other side sees; what a format couldn't hold is said after. */

/* A way out: { id, icon, title, text, acts: [[action, label, primary?], …], when, extra() }. In sections, in this order. */
const SHARE = () => [
  [T('Send it to someone'), [
    { id: 'link', icon: 'link', title: T('A link'), text: T('The link contains the whole plan. Whoever has it can see everything, including costs and notes, and keep a copy. It isn\'t updated if you change the plan later.'), acts: [['web-link', T('Copy link')]], when: REG.actions.has('web-link') },
    { id: 'html', icon: 'gantt', title: T('A web page'), text: T('One file that opens in any browser or phone. It shows tasks, dates, people and progress, with search. It doesn\'t include costs, rates or notes.'), acts: [['share-file:html', T('Save page')]] },
    { id: 'pdf', icon: 'print', title: T('PDF or print'), text: T('The Gantt in pages, with the columns and size you choose.'), acts: [['share-print', T('Set up and print…')]] },
    { id: 'reports', icon: 'report', title: T('A report'), text: T('Status, costs, people or this week\'s work, with the conclusion first.'), acts: [['share-reports', T('Choose a report…')]] },
    { id: 'picture', icon: 'baseline', title: T('A picture of the Gantt'), text: T('For a slide, a document or a chat. SVG is sharp at any size; PNG works everywhere.'), acts: [...(window.ClipboardItem ? [['share-copy:picture', T('Copy')]] : []), ['share-picture:png', 'PNG'], ['share-picture:svg', 'SVG']] },
  ]],
  [T('Open it in another program'), [
    { id: 'xml', icon: 'export', title: 'Microsoft Project, ProjectLibre', text: T('Includes calendars, people, costs and baselines. If you edit it in that program, you can import it back into rplan.'), acts: [['share-file:xml', '.xml']] },
    { id: 'xlsx', icon: 'export', title: 'Excel, Google Sheets', text: T('A workbook with the tasks, the people and a Gantt drawn in cells. The dates are fixed values: Excel doesn\'t recalculate them.'), acts: [['share-file:xlsx', '.xlsx'], ['share-file:csv', '.csv']] },
    { id: 'xer', icon: 'export', title: 'Primavera P6', text: T('WBS, activities, relationships, calendars and resources.'), acts: [['share-file:xer', '.xer']] },
    { id: 'gan', icon: 'export', title: 'GanttProject', text: T('GanttProject works in whole days, so shorter tasks are rounded.'), acts: [['share-file:gan', '.gan']] },
  ]],
  [T('Add it to a calendar'), [
    { id: 'ics', icon: 'calendar', title: 'Google Calendar, Outlook, Apple', text: T('All-day events that don\'t mark anyone as busy. If the plan changes, import the file again: the events are updated, not duplicated.'), extra: shareCalendar, acts: [['share-ics', T('Save calendar')]] },
  ]],
  [T('Add it to a document'), [
    { id: 'md', icon: 'note', title: T('A status table'), text: T('Markdown, for a wiki, a ticket or a message.'), acts: [['share-copy:md', T('Copy')], ['share-file:md', '.md']] },
    { id: 'mermaid', icon: 'gantt', title: T('A Gantt as text'), text: T('Mermaid, which GitHub, GitLab, Notion and Obsidian show as a chart.'), acts: [['share-copy:mermaid', T('Copy')], ['share-file:mermaid', '.mmd']] },
  ]],
  [T('Keep a copy'), [
    { id: 'plan', icon: 'folder', title: T('The rplan project'), text: T('A text file with the whole project. It opens in rplan on any computer.'), acts: [['share-file:plan', '.plan']] },
    { id: 'json', icon: 'export', title: 'JSON', text: T('The project and its calculated dates, for scripts and other programs.'), acts: [['share-file:json', '.json']] },
  ]],
];
let shareSaid = null, shareCal = { who: '', only: '' }; // what the last way out had to say: { id, lines, err }
registerDialog('share', {
  title: () => T('Share “{0}”', esc(D.name)), width: 760,
  open: () => { shareSaid = null; if (shareCal.who && !D.resources.some(r => r.name === shareCal.who)) shareCal.who = ''; },
  render: () => `<div class="share">${SHARE().map(([h, ways]) => `<h4>${h}</h4><ul>${ways.filter(w => w.when !== false).map(shareWay).join('')}</ul>`).join('')}</div>`,
});
function shareWay(w) {
  const said = shareSaid?.id === w.id ? shareSaid : null;
  return `<li>${ic(w.icon)}<div class="way"><b>${esc(w.title)}</b><p>${esc(w.text)}</p>${w.extra?.() || ''}
    <div class="said${said?.err ? ' err' : ''}" role="status">${said ? `${ic(said.err ? 'error' : 'check')}<div>${said.lines.map(l => `<p>${esc(l)}</p>`).join('')}</div>` : ''}</div></div>
    <div class="btnrow">${w.acts.map(([a, l]) => `<button class="btn" data-act="${a}" aria-label="${esc(`${w.title}: ${l}`)}">${esc(l)}</button>`).join('')}</div></li>`;
}
function shareCalendar() {
  const ppl = D.resources.filter(r => r.kind === 'work' && D.tasks.some(t => t.who.some(a => a.name === r.name))), opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
  return `<div class="sw-opts"><label class="fl">${T('Whose')}<select id="share-who" data-share="who">${opt('', T('Everyone\'s'), shareCal.who)}${ppl.map(p => opt(p.name, p.name, shareCal.who)).join('')}</select></label>
    <label class="fl">${T('What')}<select id="share-only" data-share="only">${opt('', T('Tasks, milestones and deadlines'), shareCal.only)}${opt('milestones', T('Only milestones and deadlines'), shareCal.only)}</select></label></div>`;
}
$('#dlg').addEventListener('change', e => { const k = e.target.dataset.share; if (k) { shareCal[k] = e.target.value; e.stopPropagation(); } });

/* Says what happened next to the way out that was used, or as a message when the dialog isn't there. */
function shareSay(id, lines, err) {
  if (dlgKind === 'share' && $('#dlg').open) { shareSaid = { id, lines, err }; renderDialog(); $('#dlg .said:not(:empty)')?.scrollIntoView({ block: 'nearest' }); }
  else toast(lines, err ? 1 : lines.length > 1 ? 'warn' : undefined);
}
const exportUrl = (id, q = {}) => { const s = new URLSearchParams({ ...q, ...(LANG === 'es' && ['html', 'ics', 'md'].includes(id) ? { lang: 'es' } : {}) }).toString(); return `/api/export/${id}${s ? '?' + s : ''}`; };
/** The file as the server makes it: { r, notes } or null, with the reason said. */
async function exportFetch(id, q) {
  await chain;
  let r; try { r = await fetch(exportUrl(id, q), { headers: { 'X-Rplan-Token': TOKEN, ...planHeaders() } }); } catch (e) { shareSay(id, [T("Can't connect to rplan. Check that it is still running.")], 1); return null; }
  if (!r.ok) { const j = await r.json().catch(() => ({})); shareSay(id, [T('It couldn\'t be exported: {0}', tr(j.error || String(r.status)))], 1); return null; }
  const list = h => { try { return JSON.parse(decodeURIComponent(r.headers.get(h) || '[]')); } catch (e) { return []; } };
  return { r, notes: notesText({ notes: list('X-Rplan-Notes'), noteCodes: list('X-Rplan-Note-Codes') }) };
}
/** Saves the plan in a format and says what didn't fit in it: shareFile('gan'). */
async function shareFile(id, q) {
  const x = await exportFetch(id, q); if (!x) return;
  const f = (await loadFormats()).find(f => f.id === id);
  if (await download(exportUrl(id, q)) === false) return;
  shareSay(id, [T('Saved as {0}.', f ? noteWord('format', id, f.label) : id), ...x.notes]);
}
async function shareCopy(id) {
  if (id === 'picture') {
    try {
      const p = ganttPicture(); await navigator.clipboard.write([new ClipboardItem({ 'image/png': picturePng(p) })]);
      shareSay('picture', [T('Picture copied. Paste it where you need it.')]);
    } catch (e) { shareSay('picture', [T('The picture couldn\'t be copied. Save it as PNG instead.')], 1); }
    return;
  }
  const x = await exportFetch(id); if (!x) return;
  const text = await x.r.text();
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch (e) { ok = copyOldWay(text); }
  shareSay(id, ok ? [T('Text copied. Paste it in your document.'), ...x.notes] : [T('The browser didn\'t allow copying. Save the file instead.')], !ok);
}
function copyOldWay(text) {
  const a = document.createElement('textarea'); a.value = text; ($('#dlg').open ? $('#dlg') : document.body).append(a); a.select();
  const ok = document.execCommand('copy'); a.remove(); return ok;
}

/* ---------- the Gantt as a picture ---------- */
const pictureName = ext => `${D.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').trim() || 'gantt'}.${ext}`;
function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
/* Twice the drawing's size, less when a canvas couldn't be that big. */
const pictureScale = p => Math.min(2, 16000 / p.w, 16000 / p.h, Math.sqrt(1.2e8 / (p.w * p.h)));
async function picturePng(p) {
  const s = pictureScale(p), img = new Image(), c = document.createElement('canvas');
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(p.svg); await img.decode();
  c.width = Math.round(p.w * s); c.height = Math.round(p.h * s);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('no picture')), 'image/png'));
}
async function sharePicture(kind) {
  if (!D.tasks.length) return shareSay('picture', [T('There are no tasks to draw yet.')], 1);
  try {
    const p = ganttPicture(), small = kind === 'png' && pictureScale(p) < 0.8;
    saveBlob(kind === 'svg' ? new Blob([p.svg], { type: 'image/svg+xml' }) : await picturePng(p), pictureName(kind));
    shareSay('picture', [T('Saved as {0}.', `“${pictureName(kind)}”`), ...(small ? [T('The plan is very long, so the text is small in a PNG. Use SVG or PDF to keep it readable.')] : [])]);
  } catch (e) { shareSay('picture', [T('The picture couldn\'t be made: {0}', e.message)], 1); }
}

registerAction('share', () => openDialog('share'));
registerAction('share-file', (el, id) => shareFile(id));
registerAction('share-ics', () => shareFile('ics', { ...(shareCal.who ? { who: shareCal.who } : {}), ...(shareCal.only ? { only: shareCal.only } : {}) }));
registerAction('share-copy', (el, id) => shareCopy(id));
registerAction('share-picture', (el, kind) => sharePicture(kind));
registerAction('share-print', () => { closeDialog(); openPrint('gantt'); });
registerAction('share-reports', () => { closeDialog(); openReport(); });
registerCommand({ id: 'share', icon: 'share', group: 'share', order: 1, when: () => true, label: () => T('Share or export…'), words: 'send export excel csv primavera calendar ics markdown mermaid json enviar exportar compartir', run: () => openDialog('share') });
registerCommand({ id: 'share-png', icon: 'export', group: 'share', when: () => !!D.tasks.length, label: () => T('Save a picture of the Gantt (PNG)'), words: 'image imagen screenshot', run: () => sharePicture('png') });

addStrings('es', {
  'Share “{0}”': 'Compartir “{0}”', 'Share or export…': 'Compartir o exportar…', 'Save a picture of the Gantt (PNG)': 'Guardar una imagen del Gantt (PNG)',
  'Send it to someone': 'Enviarlo a alguien', 'A link': 'Un enlace', 'The link contains the whole plan. Whoever has it can see everything, including costs and notes, and keep a copy. It isn\'t updated if you change the plan later.': 'El enlace contiene todo el plan. Quien lo tenga puede ver todo, incluidos costos y notas, y guardar una copia. No se actualiza si después cambias el plan.', 'Copy link': 'Copiar enlace',
  'A web page': 'Una página web', 'One file that opens in any browser or phone. It shows tasks, dates, people and progress, with search. It doesn\'t include costs, rates or notes.': 'Un archivo que se abre en cualquier navegador o celular. Muestra tareas, fechas, personas y avance, y permite buscar. No incluye costos, tarifas ni notas.', 'Save page': 'Guardar página',
  'PDF or print': 'PDF o impresión', 'The Gantt in pages, with the columns and size you choose.': 'El Gantt en páginas, con las columnas y el tamaño que elijas.', 'Set up and print…': 'Configurar e imprimir…',
  'A report': 'Un reporte', 'Status, costs, people or this week\'s work, with the conclusion first.': 'Estado, costos, personas o el trabajo de esta semana, con la conclusión al principio.', 'Choose a report…': 'Elegir un reporte…',
  'A picture of the Gantt': 'Una imagen del Gantt', 'For a slide, a document or a chat. SVG is sharp at any size; PNG works everywhere.': 'Para una presentación, un documento o un chat. SVG es nítido a cualquier tamaño; PNG funciona en todas partes.', 'Copy': 'Copiar',
  'Open it in another program': 'Abrirlo en otro programa', 'Includes calendars, people, costs and baselines. If you edit it in that program, you can import it back into rplan.': 'Incluye calendarios, personas, costos y líneas base. Si lo modificas en ese programa, puedes importarlo de nuevo en rplan.',
  'A workbook with the tasks, the people and a Gantt drawn in cells. The dates are fixed values: Excel doesn\'t recalculate them.': 'Un libro con las tareas, las personas y un Gantt dibujado en celdas. Las fechas son valores fijos: Excel no las recalcula.',
  'WBS, activities, relationships, calendars and resources.': 'EDT, actividades, relaciones, calendarios y recursos.', 'GanttProject works in whole days, so shorter tasks are rounded.': 'GanttProject trabaja con días completos, así que las tareas más cortas se redondean.',
  'Add it to a calendar': 'Agregarlo a un calendario', 'All-day events that don\'t mark anyone as busy. If the plan changes, import the file again: the events are updated, not duplicated.': 'Eventos de día completo que no marcan a nadie como ocupado. Si el plan cambia, importa de nuevo el archivo: los eventos se actualizan sin duplicarse.', 'Save calendar': 'Guardar calendario',
  'Whose': 'De quién', 'Everyone\'s': 'De todo el equipo', 'What': 'Qué', 'Tasks, milestones and deadlines': 'Tareas, hitos y fechas límite', 'Only milestones and deadlines': 'Solo hitos y fechas límite',
  'Add it to a document': 'Agregarlo a un documento', 'A status table': 'Una tabla de estado', 'Markdown, for a wiki, a ticket or a message.': 'Markdown, para un wiki, un ticket o un mensaje.',
  'A Gantt as text': 'Un Gantt en texto', 'Mermaid, which GitHub, GitLab, Notion and Obsidian show as a chart.': 'Mermaid, que GitHub, GitLab, Notion y Obsidian muestran como diagrama.',
  'Keep a copy': 'Guardar una copia', 'The rplan project': 'El proyecto de rplan', 'A text file with the whole project. It opens in rplan on any computer.': 'Un archivo de texto con todo el proyecto. Se abre con rplan en cualquier equipo.', 'The project and its calculated dates, for scripts and other programs.': 'El proyecto y sus fechas calculadas, para scripts y otros programas.',
  'It couldn\'t be exported: {0}': 'No se pudo exportar: {0}', 'Saved as {0}.': 'Se guardó como {0}.', 'Picture copied. Paste it where you need it.': 'Se copió la imagen. Pégala donde la necesites.', 'The picture couldn\'t be copied. Save it as PNG instead.': 'No se pudo copiar la imagen. Guárdala como PNG.',
  'Text copied. Paste it in your document.': 'Se copió el texto. Pégalo en tu documento.', 'The browser didn\'t allow copying. Save the file instead.': 'El navegador no permitió copiar. Guarda el archivo.', 'There are no tasks to draw yet.': 'Todavía no hay tareas que dibujar.',
  'The plan is very long, so the text is small in a PNG. Use SVG or PDF to keep it readable.': 'El plan es muy largo y el texto queda pequeño en PNG. Usa SVG o PDF para que se pueda leer.', 'The picture couldn\'t be made: {0}': 'No se pudo crear la imagen: {0}',
});
