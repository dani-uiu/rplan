"use strict";
/* rplan — where one starts: recent projects, templates and new projects. Also what the desktop app adds:
   the system's file dialogs, files dropped on the window, its title bar and closing it. */

/* ---------- the computer (nothing of this exists on the web) ---------- */
const onWeb = !!window.RPLAN_WEB, toWindow = msg => window.ipc?.postMessage(msg);
let PC = null; // what the desktop app says about itself: { dialogs, window, folder, settings, offer, note }
const askPC = async () => { if (onWeb) return null; const j = await api('GET', '/api/desktop'); if (j.ok) PC = j; return PC; };
/** Remembers settings between runs, whatever window or browser comes next. */
function keepSetting(map) {
  for (const [k, v] of Object.entries(map)) store(k, v);
  if (!onWeb) api('POST', '/api/desktop/settings', Object.entries(map).map(([k, v]) => `${k}=${v}\n`).join('')).then(j => { if (!j.ok && !j.handled) toast(tr(j.error), 1); });
}
const recalled = k => PC?.settings[k] ?? store(k) ?? '';
/** The system's own dialog: a path, null if it was cancelled, or undefined if there is none. */
async function pickPath(kind, title, o = {}) {
  if (!PC?.dialogs) return undefined;
  const j = await api('POST', '/api/desktop/pick?' + new URLSearchParams({ kind, title, files: T('rplan projects'), folder: o.folder || '', name: o.name || '' }));
  if (!j.ok) { toast(tr(j.error), 1); return null; }
  return j.path;
}
const openPath = path => switchProject('/api/desktop/open', path);

(() => {
  /* ---------- small charts ---------- */
  const spanOf = rows => Math.max(1, ...rows.map(r => r[3] + 1));
  /** A template as a chart the size of a stamp. A row: [name, level, first day, last day, 0 task | 1 phase | 2 milestone, critical]. */
  function mini(rows) {
    const W = 200, H = 60, k = W / spanOf(rows), h = H / rows.length;
    return `<svg class="mini" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${rows.map(([, , a, b, kind, crit], i) => {
      const y = i * h, w = Math.max(2, (b - a + 1) * k), n = x => +x.toFixed(1);
      return `<rect class="${kind === 1 ? 'p' : kind === 2 ? 'm' : crit ? 'c' : ''}" x="${n(Math.min(W - 2, kind === 2 ? (b + 1) * k - 2 : a * k))}" y="${n(y + h * (kind === 1 ? .35 : .15))}" width="${n(kind === 2 ? 2 : w)}" height="${n(h * (kind === 1 ? .3 : .7))}"/>`;
    }).join('')}</svg>`;
  }
  const longDate = s => FMT.full.format(new Date(ymd(s)));
  /** Which rows fit in a card: whole levels while they fit, so that the plan is seen from beginning to end. */
  function firstRows(rows, n) {
    const upTo = l => rows.filter(r => r[1] <= l).length, deep = Math.max(0, ...rows.map(r => r[1]));
    let l = 0; while (l < deep && upTo(l + 1) <= n) l++;
    const pick = rows.map((r, i) => i).filter(i => rows[i][1] <= l);
    // One phase that holds everything says little: what is in it goes too, as far as it fits.
    if (pick.length < 3 && l < deep) pick.push(...rows.map((r, i) => i).filter(i => rows[i][1] === l + 1));
    return pick.slice(0, n).sort((a, b) => a - b);
  }
  const barOf = ([, , a, b, kind, crit], k) => `<b class="${kind === 1 ? 'p' : kind === 2 ? 'm' : crit ? 'c' : ''}" style="left:${((kind === 2 ? b + 1 : a) * k).toFixed(2)}%;width:${((b - a + 1) * k).toFixed(2)}%"></b>`;
  /** A plan in a card: names and bars of its first levels; a phase shows the bars of its tasks.
      `span`: how many days it has. `today`: which one is today. */
  function stamp(rows, { span = spanOf(rows), today = -1 } = {}) {
    const k = 100 / Math.max(1, span), line = today >= 0 && today <= span ? `<s style="left:${(today * k).toFixed(2)}%"></s>` : '', pick = firstRows(rows, 7);
    const inside = i => { let e = i + 1; while (e < rows.length && rows[e][1] > rows[i][1]) e++; return pick.includes(i + 1) ? [] : rows.slice(i + 1, e).filter(r => !r[4]).sort((a, b) => a[5] - b[5]); };
    return `<span class="stamp" aria-hidden="true">${pick.map(i => { const r = rows[i]; return `<span class="${r[4] === 1 ? 'p' : ''}"><span style="padding-left:${r[1] * 8}px">${esc(r[0])}</span><i>${line}${barOf(r, k)}${r[4] === 1 ? inside(i).map(x => barOf(x, k)).join('') : ''}</i></span>`; }).join('')}</span>`;
  }
  /** Where the lines of a chart go, [day, label]: months, or weeks if it is short. */
  function marksOf(start, span) {
    const t0 = ymd(start), out = [], day = d => new Date(t0 + d * 864e5), short = span <= 56;
    const label = new Intl.DateTimeFormat(LANG === 'es' ? 'es-MX' : 'en', { timeZone: 'UTC', month: 'short', ...(short ? { day: 'numeric' } : {}) });
    for (let d = 0; d < span; d++) if (short ? day(d).getUTCDay() === 1 : day(d).getUTCDate() === 1) out.push([d, label.format(day(d)).replace('.', '')]);
    const each = Math.ceil(out.length / 6); return out.filter((x, i) => i % each === 0);
  }
  /** The whole plan with names and dates, to read before creating it. */
  function chart(rows, start) {
    const span = spanOf(rows), k = 100 / span, marks = start ? marksOf(start, span) : [], lines = marks.map(([d]) => `<s style="left:${(d * k).toFixed(2)}%"></s>`).join('');
    return `<div class="tplrows">${marks.length ? `<div class="when" aria-hidden="true"><span></span><i>${marks.map(([d, l]) => `<u style="left:${(d * k).toFixed(2)}%">${esc(l)}</u>`).join('')}</i></div>` : ''}${rows.map(r => `<div class="${r[4] === 1 ? 'p' : ''}"><span style="padding-left:${r[1] * 12}px">${esc(r[0])}</span><i>${lines}${barOf(r, k)}</i></div>`).join('')}</div>`;
  }

  /* ---------- the screen ---------- */
  let recent = null, openAt = '', plans = null, asked = 0, all = false;
  const box = () => $('#start');
  window.startOpen = () => !box().hidden;
  // Loading the page again while here comes back here.
  const stay = v => { try { if (v === undefined) return sessionStorage.getItem('rplan.home'); if (v) sessionStorage.setItem('rplan.home', '1'); else sessionStorage.removeItem('rplan.home'); } catch (e) {} return null; };
  // A file opened from outside (the Finder) is what the person wants to see now.
  if (new URL(location.href).searchParams.has('open')) { stay(false); history.replaceState(null, '', location.pathname + location.hash); }
  /** Whether the page begins here although there is a project: on the web, every visit that doesn't ask for something else. */
  window.beginsHome = () => { const w = window.RPLAN_WEB; return !w?.preview && (!!stay() || !!w?.fresh && !['new', 'sample', 'template', 'shared'].some(k => new URL(w.href, location).searchParams.has(k))); };
  /** Goes to the project. `back`: only for a while, so loading the page again still comes here. */
  window.closeStart = back => { stay(back === true); if (!startOpen()) return; box().hidden = true; box().innerHTML = ''; document.body.classList.remove('starting'); if (D) { document.title = titleOf(); render(); } };
  window.showStart = async () => {
    if (practice) await leaveTour();
    closeMenu(); closeDialog(); stay(true);
    box().hidden = false; document.body.classList.add('starting'); document.title = 'rplan'; recent = null; all = false;
    $$('#toasts .toast:not(.err)').forEach(t => t.remove()); // they spoke of the project
    draw(); $('#start .st-new')?.focus({ preventScroll: true });
    const n = ++asked;
    await askPC();
    const [r, p] = await Promise.all([api('GET', '/api/start/recent'), loadPlans()]);
    if (n !== asked || !startOpen()) return;
    recent = r.ok ? r.recent : []; openAt = r.open ?? D?.path; if (!r.ok) toast(tr(r.error), 1);
    // The browser version always has a project: until something is done with it, there is none.
    if (onWeb && recent.length === 1 && recent[0].tasks === 0 && /^(My project|Mi proyecto)$/.test(nameOf(recent[0]))) recent = [];
    if (p && !p.ok) toast(tr(p.error), 1);
    const waiting = document.activeElement?.matches('#start .st-new');
    draw(); if (waiting && recent.length) $('#start .st-card:not(:disabled)')?.focus({ preventScroll: true }); // Enter goes on with the last one
  };
  const loadPlans = async () => { const j = await api('GET', '/api/start/plans?' + calendarQuery(remembered())); if (j.ok) plans = j; return j; };

  const TODAY = () => localDate();
  /** How a project is doing, in words: [text, tone]. */
  function stateOf(r) {
    if (r.missing) return [T('The file isn’t there any more'), 'bad'];
    if (r.slow) return [T('Its drive isn’t responding'), 'bad'];
    if (r.error) { const line = r.error.match(/^line (\d+): /)?.[1]; return [line ? T('This file can’t be read. Check line {0}.', line) : T('It can’t be read: {0}', tr(r.error)), 'bad', line ? tr(r.error) : '']; }
    if (!r.tasks) return [T('No tasks yet'), ''];
    if (r.done === r.tasks) return [T('Finished'), 'good'];
    if (r.late) return [plural(r.late, '1 task past its deadline', '{0} tasks past their deadline'), 'bad'];
    if (r.finish < TODAY()) return [T('Should have finished'), 'bad'];
    if (r.slip > 0) return [plural(r.slip, '1 day behind the baseline', '{0} days behind the baseline'), 'watch'];
    if (r.progress > 0) return [T('{0}% done', r.progress), ''];
    return [r.start > TODAY() ? T('Starts {0}', longDate(r.start)) : T('Not started'), ''];
  }
  // The end of an address says more than its beginning.
  const shortDir = d => { const cut = d.length > 34 ? d.slice(-33).replace(/^[^\\/]*(?=[\\/])/, '') : ''; return cut ? '…' + cut : d; };
  const nameOf = r => r.title || r.name || r.file.replace(/\.plan$/i, '');
  function card(r, k) {
    const name = nameOf(r), [words, tone, more] = stateOf(r), gone = r.missing || r.slow || r.error, cur = !!D && openAt === r.path;
    // Two with the same name are told apart by their folder.
    const twin = !onWeb && recent.some((x, i) => i !== k && nameOf(x) === name);
    const picture = r.rows?.length ? stamp(r.rows, { span: r.span, today: Math.round((ymd(TODAY()) - ymd(r.start)) / 864e5) }) : `<span class="stamp none">${ic(gone ? 'warning' : 'gantt')}</span>`;
    return `<li><button class="st-card" data-act="start-open" data-k="${k}"${onWeb ? '' : ` title="${esc(r.path)}"`}${r.missing ? ' disabled' : ''}>${picture}<b>${esc(name)}</b>
      ${twin ? `<small>${esc(shortDir(r.folder))}</small>` : ''}${gone || !r.tasks ? '' : `<small>${r.done === r.tasks ? longDate(r.finish) : T('Finishes {0}', longDate(r.finish))}</small>`}<small class="${tone}"${more ? ` title="${esc(more)}"` : ''}>${esc(words)}${cur ? ` · ${T('open now')}` : ''}</small></button>${onWeb ? '' : `<button class="x" data-act="start-forget" data-k="${k}" aria-label="${T('Remove “{0}” from the list', esc(name))}" data-hint="${T('Remove from the list')}">${ic('close')}</button>`}</li>`;
  }
  /** How long a template takes, as one would say it. */
  const howLong = rows => { const d = spanOf(rows); return d < 14 ? plural(d, '1 day', '{0} days') : T('about {0} weeks', Math.round(d / 7)); };
  const sizeOf = t => `${T('{0} tasks', t.rows.filter(r => r[4] !== 1).length)} · ${howLong(t.rows)}`;
  const where = () => onWeb ? T('Your projects stay in this browser, on this device. Nothing is uploaded.') : T('Each project is a .plan file on this computer. New ones are saved in {0}', `<b>${esc(PC?.folder || '')}</b>`);
  const go = (act, icon, label, sub) => `<button class="st-go" data-act="${act}">${ic(icon)}<span><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span></button>`;
  function draw() {
    if (!startOpen()) return;
    box().dataset.lang = LANG;
    const waiting = `<p class="mut">${T('Loading…')}</p>`, back = D && !(onWeb && recent && !recent.length);
    keepFocus(() => {
      const at = $('.st-main')?.scrollTop || 0, page = box().scrollTop;
      box().innerHTML = `<div class="st-top"><span class="mark" aria-hidden="true">${$('.top .mark').innerHTML}</span><h1>rplan</h1><span class="grow"></span>
        ${back ? `<button class="btn st-back" data-act="start-close" data-hint="${T('Back to the project')}" data-keys="${keyLabel('Escape')}">${ic('chev-left')}<span>${T('Back to “{0}”', esc(D.name))}</span></button>` : ''}
        <div class="seg" role="group" aria-label="${T('Language')}">${[['en', 'English'], ['es', 'Español']].map(([l, n]) => `<button class="${LANG === l ? 'on' : ''}" aria-pressed="${LANG === l}" lang="${l}" data-act="lang:${l}">${n}</button>`).join('')}</div></div>
      <div class="st-in"><nav class="st-rail" aria-label="${T('Home')}"><button class="btn primary st-new" data-act="new">${ic('plus')}${T('New project')}</button>
        ${go('start-browse', 'open', T('Open…'), T('A .plan file'))}${go('start-import', 'import', T('Import…'), T('Excel, MS Project, ProjectLibre…'))}
        <hr>${go('tour', 'hand', T('Tour of rplan'), T('Two minutes, step by step'))}${go('start-sample', 'gantt', T('See the sample'), T('A sample project to explore'))}
        <footer><p>${where()}</p>${PC?.offer && recalled('offer') !== 'no' ? `<div class="st-offer"><p>${T('rplan can appear in your programs menu and open .plan files with a double-click. It installs only for you, and you don’t need to be an administrator.')}</p><button class="btn sm" data-act="install">${T('Install')}</button> <button class="btn sm" data-act="install-no">${T('No, thanks')}</button></div>` : ''}</footer></nav>
      <div class="st-main">${PC?.note ? `<div class="warnbox">${ic('warning')}<span>${T(PC.note === 'webview2' ? 'This computer doesn’t have Microsoft’s WebView2, so rplan opened in the browser. Everything works here; to use rplan in its own window, install WebView2 from Microsoft.' : 'The app window couldn’t open, so rplan opened in the browser. Everything works here.')}</span></div>` : ''}
        ${recent && !recalled('tour') ? `<section class="st-first" aria-labelledby="st-f"><div><h2 id="st-f">${T('Is this your first time in rplan?')}</h2><p>${T('Take a two-minute tour with a sample project. You make real changes, and nothing is saved.')}</p></div><button class="btn primary" data-act="tour">${T('Start the tour')}</button><button class="btn" data-act="tour-no">${T('Not now')}</button></section>` : ''}
        <section aria-labelledby="st-r"><div class="st-h"><h2 id="st-r">${T('Your projects')}</h2><button class="linkish" data-act="start-all" hidden></button></div>${!recent ? waiting : recent.length ? `<ul class="st-list">${recent.map(card).join('')}</ul>` : `<p class="mut">${T('The projects you open will appear here.')}</p>`}</section>
        <section aria-labelledby="st-t"><div class="st-h"><h2 id="st-t">${T('Templates')}</h2><span class="mut">${T('Choose one to see the whole plan before you create it')}</span></div>${!plans ? waiting : `<div class="st-tpls">${plans.templates.map(t => `<button class="st-tpl" data-act="template:${t.id}">${stamp(t.rows)}<b>${esc(t.name)}</b><small>${esc(t.about)}</small><small>${sizeOf(t)}</small></button>`).join('')}</div>`}</section></div></div>`;
      fitCards(); $('.st-main').scrollTop = at; box().scrollTop = page;
    });
  }
  /** The latest projects take one row, so that the templates are in sight; the rest come with a button. */
  function fitCards() {
    const l = $('#start .st-list'), b = $('#start [data-act="start-all"]'); if (!l) return;
    const across = getComputedStyle(l).gridTemplateColumns.split(' ').length, n = across > 2 ? across : across > 1 ? 4 : 3;
    [...l.children].forEach((li, i) => { li.hidden = !all && i >= n; });
    b.hidden = recent.length <= n; b.textContent = all ? T('Show fewer') : T('Show all {0} projects', recent.length); b.setAttribute('aria-expanded', all);
  }
  addEventListener('resize', () => { if (startOpen()) fitCards(); });

  /* ---------- a new project ---------- */
  let form = null, seen = 0;
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], HOURS = '08:00-12:00 13:00-17:00';
  const remembered = () => {
    const near = (navigator.language || '').split('-')[1]?.replace('GB', 'UK');
    return { start: '', days: recalled('days') || 'Mon,Tue,Wed,Thu,Fri', hours: recalled('hours') || HOURS, country: PC?.settings.country ?? store('country') ?? (['CO', 'ES', 'MX', 'UK', 'US'].includes(near) ? near : '') };
  };
  // "none" is remembered too: an empty country would be a guess again.
  const calendarQuery = f => new URLSearchParams({ lang: LANG, start: f.start, days: f.days, hours: f.hours, country: f.country === 'none' ? '' : f.country, ...(f.fill ? { mine: 1 } : {}) });
  const picked = () => plans?.templates.find(t => t.id === form.template);
  const nameFor = () => picked()?.name || '';

  /** New project from a template; without one, any of them can be picked. In a project that is still empty, the tasks go there. */
  window.startTemplate = id => {
    openDialog('new', { template: id || 'website', fill: !id && !!D && !D.tasks.length && !startOpen() });
  };
  /** Draws the dialog again without losing one's place in the gallery. */
  function redraw() {
    const was = $('.np-pick'), at = was?.childElementCount > 1 && [was.scrollTop, was.scrollLeft];
    renderDialog(); const g = $('.np-pick'); if (!g) return;
    if (at) [g.scrollTop, g.scrollLeft] = at; else showPicked();
  }
  const showPicked = () => { const g = $('.np-pick'), o = $('.np-opt.on', g); if (o) { g.scrollTop = o.offsetTop - (g.clientHeight - o.offsetHeight) / 2; g.scrollLeft = o.offsetLeft - (g.clientWidth - o.offsetWidth) / 2; } };
  async function preview() {
    const n = ++seen, j = await api('GET', '/api/start/plans?' + calendarQuery(form));
    if (n !== seen || !form) return;
    form.error = j.ok ? '' : tr(j.error);
    if (j.ok) { plans = j; if (!picked() && form.template) { toast(T('There’s no template called “{0}”', form.template), 'warn'); form.template = ''; } }
    if (dlgKind === 'new') { redraw(); if (j.ok && !form.typed && !form.fill) { const el = $('#np-name'); if (el) el.value = nameFor(); } }
  }
  registerDialog('new', {
    title: () => form.fill ? T('Use a template') : T('New project'), width: 1140,
    open: arg => { form = { ...remembered(), template: '', name: '', folder: PC?.folder || '', ...arg }; if (!form.fill) form.name = nameFor(); preview(); if (!holidaysList) api('GET', '/api/holidays').then(j => { holidaysList = j.countries || []; if (dlgKind === 'new') redraw(); }); if (!PC && !onWeb) askPC().then(() => { if (form && dlgKind === 'new') { Object.assign(form, remembered(), { folder: PC?.folder || '' }); preview(); } }); },
    mounted: () => { showPicked(); const el = $('#np-name'); if (el && !isPhone()) { el.focus(); el.select(); } },
    render: () => {
      const t = picked(), days = form.days.split(',');
      const opt = (id, name, small, picture) => `<button class="np-opt ${form.template === id ? 'on' : ''}" id="np-o-${id || 'empty'}" role="radio" aria-checked="${form.template === id}" tabindex="${form.template === id ? 0 : -1}" data-act="np-pick:${id}">${picture}<span><b>${esc(name)}</b><small>${small}</small></span></button>`;
      const from = `<div class="np-pick" role="radiogroup" aria-label="${T('Start from')}">${form.fill ? '' : opt('', T('An empty project'), T('Only your calendar'), '<span class="mini none"></span>')}${(plans?.templates || []).map(x => opt(x.id, x.name, sizeOf(x), mini(x.rows))).join('')}</div>`;
      const fields = form.fill ? '' : `<label class="fl">${T('Project name')}<input id="np-name" data-new="name" value="${esc(form.name)}" maxlength="100" spellcheck="false" placeholder="${T('Name, e.g. Office move')}"></label>
        <label class="fl">${T('Start date')}<input type="date" id="np-start" data-new="start" value="${form.start || plans?.start || ''}"></label>
        <div class="fl"><span id="np-days">${T('Working days')}</span><div class="np-days" role="group" aria-labelledby="np-days">${DAYS.map((d, i) => `<button class="btn ${days.includes(d) ? 'on' : ''}" aria-pressed="${days.includes(d)}" aria-label="${esc(wdLong((i + 1) % 7))}" data-act="np-day:${d}">${esc(wdName((i + 1) % 7).replace('.', ''))}</button>`).join('')}</div></div>
        <label class="fl">${T('Working hours')}<input id="np-hours" data-new="hours" value="${esc(form.hours)}" spellcheck="false" placeholder="${HOURS}"></label>
        <label class="fl">${T('Public holidays')}<select id="np-country" data-new="country"><option value="none">${T('No holidays')}</option>${countriesHere(holidaysList || []).map(c => `<option value="${c.code}" ${c.code === form.country ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        ${onWeb ? '' : `<div class="fl"><label for="np-folder">${T('Folder')}</label><div class="inrow"><input id="np-folder" data-new="folder" value="${esc(form.folder)}" spellcheck="false">${PC?.dialogs ? `<button class="btn" data-act="np-browse">${T('Choose…')}</button>` : ''}</div></div>`}`;
      const side = form.error ? `<div class="empty">${ic('warning')}<p>${esc(form.error)}</p></div>` : t ? `<div class="tplhead"><p>${esc(t.about)}.</p><p><b>${T('Finishes {0}', longDate(t.finish))}</b> · ${T('{0} tasks', t.rows.filter(r => r[4] !== 1).length)} · ${T('People: {0}', esc(t.people.join(', ')))}</p></div>${chart(t.rows, plans.start)}`
        : `<div class="empty">${ic('gantt')}<p>${T('An empty chart with your calendar. Type the first task, or choose a template to see it here.')}</p></div>`;
      return `<div class="np ${form.fill ? 'fill' : ''}">${from}<div class="np-side" tabindex="0" role="region" aria-label="${T('Preview')}">${side}</div>${fields ? `<div class="np-form">${fields}</div>` : ''}</div>`;
    },
    foot: () => `<button class="btn" data-act="dlg-close">${T('Cancel')}</button><button class="btn primary" data-act="np-create">${form.fill ? T('Use this template') : T('Create project')}</button>`,
  });
  let later;
  $('#dlg').addEventListener('input', e => {
    const f = e.target.dataset?.new; if (!f || !form) return;
    form[f] = e.target.value;
    if (f === 'name') { form.typed = !!form.name.trim(); return; }
    if (f === 'folder') return;
    clearTimeout(later); later = setTimeout(preview, f === 'hours' ? 500 : 0);
  });
  $('#dlg').addEventListener('keydown', e => { if (dlgKind === 'new' && e.key === 'Enter' && !e.isComposing && e.target.matches('input')) { e.preventDefault(); create(); } });
  function choose(id) {
    form.template = id; if (!form.typed && !form.fill) form.name = nameFor();
    redraw(); const el = $('#np-name'); if (el && !form.typed) el.value = form.name;
    $('.np-side').scrollTop = 0;
  }
  registerAction('np-pick', (el, id) => choose(id || ''));
  // The gallery is one stop for Tab; the arrows go through it.
  $('#dlg').addEventListener('keydown', e => {
    const o = e.target.closest?.('.np-opt'), step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!o || !step) return;
    e.preventDefault(); const l = $$('.np-opt'), to = l[(l.indexOf(o) + step + l.length) % l.length];
    choose(to.dataset.act.slice(8)); const now = $('.np-opt.on'); now.focus({ preventScroll: true }); now.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  registerAction('np-day', (el, d) => {
    const on = new Set(form.days.split(',').filter(Boolean)); on.has(d) ? on.delete(d) : on.add(d);
    if (!on.size) return toast(T('Choose at least one working day'), 1);
    form.days = DAYS.filter(x => on.has(x)).join(','); redraw(); preview();
  });
  registerAction('np-browse', async () => { const p = await pickPath('folder', T('Where to save the project'), { folder: form.folder }); if (p) { form.folder = p; redraw(); $('#np-folder').value = p; } });
  let busy = false;
  async function create() {
    if (busy) return;
    if (form.fill) {
      return enqueue(async () => {
        const prev = D.text, j = await api('POST', `/api/start/fill?lang=${LANG}&template=${form.template}`);
        if (!j.ok) { if (!j.handled) toast(tr(j.error), 1); return; }
        const name = nameFor(); closeDialog(); remember(prev); accept(j); fit(); saved(); toast(T('Added the tasks from “{0}”', name), null, { undo: true });
      });
    }
    const name = form.name.trim() || nameFor();
    if (!name) { toast(T('Type a name for the new project'), 1); return $('#np-name').focus(); }
    busy = true;
    const f = form, q = calendarQuery(f); if (f.template) q.set('template', f.template); if (!f.typed) q.set('free', 1); if (!onWeb) q.set('folder', f.folder);
    // The date on screen is the one that counts, also if midnight passes meanwhile.
    q.set('start', f.start || plans?.start || '');
    try { if (await switchProject('/api/start/create?' + q, name)) { keepSetting({ days: f.days, hours: f.hours, country: f.country, ...(!onWeb && f.folder !== PC?.folder ? { folder: f.folder } : {}) }); if (PC && !onWeb) PC.folder = f.folder; } else $('#np-name')?.focus(); }
    finally { busy = false; }
  }
  registerAction('np-create', create);
  registerAction('new', () => openDialog('new', {}));
  registerAction('template', (el, id) => startTemplate(id));

  /* ---------- opening ---------- */
  registerAction('home', () => showStart());
  registerAction('start-close', () => closeStart());
  registerAction('start-all', () => { all = !all; fitCards(); });
  registerAction('start-open', el => { const r = recent[+el.dataset.k]; if (r.path === D?.path) return closeStart(); if (onWeb) switchProject('/api/open', r.file); else openPath(r.path); });
  registerAction('start-forget', async el => {
    const k = +el.dataset.k, j = await api('POST', '/api/desktop/forget', recent[k].path); if (!j.ok) return toast(tr(j.error), 1);
    recent.splice(k, 1); draw(); ($$('#start [data-act="start-forget"]').filter(b => !b.closest('[hidden]'))[Math.min(k, recent.length - 1)] || $('#start .st-new')).focus();
  });
  registerAction('start-browse', async () => {
    if (onWeb && REG.actions.has('web-open')) return act('web-open');
    const p = await pickPath('open', T('Open a project')); if (p) openPath(p); else if (p === undefined) openDialog('open');
  });
  registerAction('start-sample', () => switchProject(`/api/start/create?template=sample&lang=${LANG}&free=1${onWeb ? '' : '&folder=' + encodeURIComponent(PC?.folder || '')}`, T('Website Launch')));
  registerAction('start-import', () => { if (D) closeStart(); act('import'); });
  registerAction('save-as', async () => {
    const name = D.path.split(/[\\/]/).pop().replace(/\.plan$/i, ''), folder = D.path.slice(0, -name.length - 6);
    const p = await pickPath('save', T('Save as'), { name, folder });
    if (p) { await enqueue(() => {}); return switchProject('/api/desktop/save-as?over=1', p); }
    if (p === undefined) openDialog('save-as', { name, folder });
  });
  // Without the system's dialogs, an address can still be typed or pasted.
  registerDialog('save-as', {
    title: () => T('Save as'), sub: () => T('You will keep working on the new file. The original stays as it is.'), width: 560,
    mounted: () => { $('#sa-name').focus(); $('#sa-name').select(); },
    render: a => `<div class="np-form"><label class="fl">${T('File name')}<input id="sa-name" value="${esc(a.name)}" maxlength="100" spellcheck="false"></label><label class="fl">${T('Folder')}<input id="sa-folder" value="${esc(a.folder)}" spellcheck="false"></label></div>`,
    foot: () => `<button class="btn" data-act="dlg-close">${T('Cancel')}</button><button class="btn primary" data-act="sa-ok">${T('Save')}</button>`,
  });
  registerAction('sa-ok', () => {
    const dir = $('#sa-folder').value.trim(), name = $('#sa-name').value.trim().replace(/\.plan$/i, '').replace(/[\\/:*?"<>|]/g, '-');
    if (!name) return $('#sa-name').focus();
    switchProject('/api/desktop/save-as', dir + (/[\\/]$/.test(dir) ? '' : dir.includes('\\') ? '\\' : '/') + name + '.plan');
  });
  if (!onWeb) HOST.files.foot = () => PC?.dialogs ? `<button class="btn" data-act="start-browse">${ic('folder')}${T('In another folder…')}</button>` : `<div class="inrow grow"><input id="open-path" class="grow" aria-label="${T('Full path of a .plan file')}" placeholder="${T('Full path of a .plan file')}" spellcheck="false"><button class="btn" data-act="open-path">${T('Open')}</button></div>`;
  registerAction('open-path', () => { const v = $('#open-path').value.trim(); if (v) openPath(v); else $('#open-path').focus(); });
  $('#dlg').addEventListener('keydown', e => { if (e.key !== 'Enter' || e.isComposing) return; if (e.target.id === 'open-path') { e.preventDefault(); act('open-path'); } if (e.target.id === 'sa-name' || e.target.id === 'sa-folder') { e.preventDefault(); act('sa-ok'); } });

  /* ---------- install ---------- */
  registerAction('install', async () => {
    const j = await api('POST', '/api/desktop/install'); if (!j.ok) return toast(tr(j.error), 1);
    PC.offer = false; draw(); toast([T('rplan is in your programs menu, and .plan files open with it'), T('To remove it, run “rplan uninstall” or use the system’s list of apps')]);
  });
  registerAction('install-no', () => { PC.settings.offer = 'no'; keepSetting({ offer: 'no' }); draw(); $('#start .st-new').focus(); });

  /* ---------- the window ---------- */
  // Its title says when the last change isn't on disk yet, if that takes long enough to notice.
  let unsaved = 0, late = false;
  const titleOf = () => `${late ? `• ${T('Not saved yet')} · ` : ''}${scenario ? `“${scenario.name}” · ` : ''}${D.name} · rplan`;
  HOST.title = () => startOpen() ? 'rplan' : titleOf();
  HOST.working = p => {
    unsaved++;
    const t = setTimeout(() => { late = true; if (D) document.title = HOST.title(); }, 400);
    const done = () => { clearTimeout(t); if (!--unsaved && late) { late = false; if (D) document.title = HOST.title(); } };
    p.then(done, done);
  };
  // Closing it: what is half-typed is written first, and changes on their way arrive.
  window.rplanClosing = async () => {
    const errors = () => $$('#toasts .toast.err').length, before = errors();
    document.activeElement?.blur?.();
    for (let c; c !== chain;) { c = chain; await c; await new Promise(r => setTimeout(r)); }
    if (practice) { await leaveTour(); return toWindow('close'); } // nothing there was to be kept
    if (errors() <= before) return toWindow('close');
    toWindow('wait');
    toWindow(await ask({ title: T('Close without saving the last change?'), text: T('It couldn’t be saved. The message explains why.'), ok: T('Close anyway'), cancel: T('Go back'), danger: true }) ? 'close' : 'stay');
  };
  // Files dropped on it come with their address, so a project opens where it is instead of being copied.
  window.rplanDropped = async paths => {
    if ($('#ask').open) return;
    const plan = paths.find(p => /\.plan$/i.test(p)); if (plan) return openPath(plan);
    if (!paths.length) return;
    const r = await fetch('/api/desktop/dropped?n=0', { headers: { 'X-Rplan-Token': TOKEN } });
    if (!r.ok) return toast(tr((await r.json()).error), 1);
    const f = new File([await r.blob()], paths[0].split(/[\\/]/).pop());
    if (D) closeStart();
    importFiles([f]);
  };
  // Language and colours, for the next time and for the title bar.
  const root = document.documentElement;
  let told = '', keptAs = `${LANG} ${themePref()} ${store('style') || ''}`;
  function follow() {
    const css = getComputedStyle(root), now = ['theme', root.dataset.theme, css.getPropertyValue('--panel').trim(), css.getPropertyValue('--fg').trim()].join(' ');
    if (now !== told) { told = now; toWindow(now); }
    const keep = `${LANG} ${themePref()} ${store('style') || ''}`;
    if (keep !== keptAs) { keptAs = keep; if (!onWeb) keepSetting({ lang: LANG, theme: themePref(), ...(store('style') ? { style: store('style') } : {}) }); }
    if (startOpen() && box().dataset.lang !== LANG) { draw(); loadPlans().then(draw); }
  }
  new MutationObserver(follow).observe(root, { attributes: true, attributeFilter: ['lang', 'data-theme', 'data-style'] });
  addEventListener('DOMContentLoaded', async () => {
    follow();
    if (onWeb) return;
    // Another browser, or another port: what was chosen before still counts.
    const had = { lang: store('lang'), theme: store('theme') }; if (!await askPC()) return;
    if (!had.lang && PC.settings.lang && PC.settings.lang !== LANG) act('lang:' + PC.settings.lang);
    if (!had.theme && PC.settings.theme) act('theme:' + PC.settings.theme);
    if (PC.note && D) toast(T('rplan’s own window couldn’t open, so it opened in the browser. Everything works here.'), 'warn');
  });

  /* ---------- commands ---------- */
  // A plan someone shared by link is looked at without this device's projects around it.
  const here = () => !!D, own = () => !window.RPLAN_WEB?.preview;
  registerCommand({ id: 'home', group: 'project', icon: 'home', label: () => T('Home: your projects and templates'), keys: 'G H', words: 'start screen recent inicio recientes', when: own, run: () => showStart() });
  registerCommand({ id: 'new', group: 'project', icon: 'plus', label: () => T('New project…'), keys: 'Ctrl+Alt+N', typing: true, words: 'template create plantilla crear', start: true, when: own, run: () => openDialog('new', {}) });
  if (!onWeb) registerCommand({ id: 'save-as', group: 'project', icon: 'copy', label: () => T('Save as…'), keys: 'Ctrl+Shift+S', typing: true, when: here, run: () => act('save-as') });
  registerMenu('project', () => !own() ? [] : [
    ['home', T('Home: your projects and templates'), keyLabel('G H'), '', { icon: 'home' }], ['new', T('New project…'), keyLabel('Ctrl+Alt+N'), '', { icon: 'plus' }],
    ...(onWeb ? [] : [['save-as', T('Save as…'), keyLabel('Ctrl+Shift+S'), '', { icon: 'copy' }]]),
  ]);
  /** Keys while the start screen is up: only what makes sense without a project. True if it was used. */
  window.startKey = e => {
    if (!startOpen()) return false;
    if (e.key === 'Escape' && D && !$('#dlg').open) { closeStart(); return true; }
    if ($('#dlg').open) return false;
    if (comboOf(e) === 'Ctrl+O') { e.preventDefault(); act('start-browse'); return true; }
    runKeys(e, x => x.start);
    return true;
  };

  addStrings('es', {
    'rplan projects': 'Proyectos de rplan', 'The file isn’t there any more': 'El archivo ya no está ahí', 'Its drive isn’t responding': 'La unidad donde está no responde', 'It can’t be read: {0}': 'No se puede leer: {0}', 'This file can’t be read. Check line {0}.': 'No se puede leer este archivo. Revisa la línea {0}.', 'No tasks yet': 'Todavía no hay tareas',
    'Finished': 'Terminado', '1 task past its deadline': '1 tarea fuera de plazo', '{0} tasks past their deadline': '{0} tareas fuera de plazo', 'Should have finished': 'Ya debería haber terminado',
    '1 day behind the baseline': '1 día de atraso respecto a la línea base', '{0} days behind the baseline': '{0} días de atraso respecto a la línea base', 'Starts {0}': 'Empieza el {0}', 'Not started': 'Sin empezar', 'Finishes {0}': 'Termina el {0}',
    'Remove “{0}” from the list': 'Quitar “{0}” de la lista', 'Remove from the list': 'Quitar de la lista', 'A sample project to explore': 'Un proyecto de ejemplo para explorar',
    'Your projects stay in this browser, on this device. Nothing is uploaded.': 'Tus proyectos se quedan en este navegador, en este equipo. No se sube nada.', 'Each project is a .plan file on this computer. New ones are saved in {0}': 'Cada proyecto es un archivo .plan en esta computadora. Los nuevos se guardan en {0}',
    'Back to the project': 'Regresar al proyecto', 'This computer doesn’t have Microsoft’s WebView2, so rplan opened in the browser. Everything works here; to use rplan in its own window, install WebView2 from Microsoft.': 'Esta computadora no tiene WebView2 de Microsoft, así que rplan se abrió en el navegador. Aquí funciona todo; para usar rplan en su propia ventana, instala WebView2 desde el sitio de Microsoft.',
    'The app window couldn’t open, so rplan opened in the browser. Everything works here.': 'No se pudo abrir la ventana de la aplicación, así que rplan se abrió en el navegador. Aquí funciona todo.', 'rplan’s own window couldn’t open, so it opened in the browser. Everything works here.': 'No se pudo abrir la ventana de rplan, así que se abrió en el navegador. Aquí funciona todo.',
    'New project…': 'Proyecto nuevo…', 'Open…': 'Abrir…', 'A .plan file': 'Un archivo .plan', 'Import…': 'Importar…', 'Excel, MS Project, ProjectLibre…': 'Excel, MS Project, ProjectLibre…',
    'See the sample': 'Ver el ejemplo', 'Website Launch': 'Lanzamiento del sitio web', 'The projects you open will appear here.': 'Aquí aparecerán los proyectos que abras.', 'Language': 'Idioma', 'Loading…': 'Cargando…',
    'rplan can appear in your programs menu and open .plan files with a double-click. It installs only for you, and you don’t need to be an administrator.': 'rplan puede aparecer en tu menú de programas y abrir los archivos .plan con doble clic. Se instala solo para ti y no necesita permisos de administrador.', 'Install': 'Instalar', 'No, thanks': 'No, gracias',
    'There’s no template called “{0}”': 'No hay una plantilla llamada “{0}”', 'Use a template': 'Usar una plantilla', 'Start from': 'Empezar con', 'An empty project': 'Un proyecto vacío', 'Project name': 'Nombre del proyecto', 'Working days': 'Días laborables', 'Working hours': 'Horario laboral',
    'Public holidays': 'Días festivos', 'No holidays': 'Sin días festivos', 'Folder': 'Carpeta', 'Choose…': 'Elegir…', '{0} tasks': '{0} tareas', 'People: {0}': 'Personas: {0}', 'Preview': 'Vista previa', 'An empty chart with your calendar. Type the first task, or choose a template to see it here.': 'Un diagrama vacío con tu calendario. Escribe la primera tarea, o elige una plantilla para verla aquí.',
    'Cancel': 'Cancelar', 'Use this template': 'Usar esta plantilla', 'Create project': 'Crear proyecto', 'Choose at least one working day': 'Elige al menos un día laborable', 'Where to save the project': 'Dónde guardar el proyecto', 'Added the tasks from “{0}”': 'Se agregaron las tareas de “{0}”',
    'Open a project': 'Abrir un proyecto', 'Save as': 'Guardar como', 'Save as…': 'Guardar como…', 'You will keep working on the new file. The original stays as it is.': 'Seguirás trabajando en el archivo nuevo. El original queda como está.', 'File name': 'Nombre del archivo', 'Save': 'Guardar',
    'In another folder…': 'En otra carpeta…', 'Full path of a .plan file': 'Ruta completa de un archivo .plan', 'Open': 'Abrir', 'rplan is in your programs menu, and .plan files open with it': 'rplan ya está en tu menú de programas, y los archivos .plan se abren con él', 'To remove it, run “rplan uninstall” or use the system’s list of apps': 'Para quitarlo, ejecuta “rplan uninstall” o usa la lista de aplicaciones del sistema',
    'Not saved yet': 'Sin guardar todavía', 'Close without saving the last change?': '¿Cerrar sin guardar el último cambio?', 'It couldn’t be saved. The message explains why.': 'No se pudo guardar. El mensaje explica por qué.', 'Close anyway': 'Cerrar de todos modos', 'Go back': 'Regresar',
    'Home: your projects and templates': 'Inicio: tus proyectos y plantillas', 'Home': 'Inicio', 'Your projects': 'Tus proyectos', 'Templates': 'Plantillas', 'Back to “{0}”': 'Volver a “{0}”', 'Show all {0} projects': 'Ver los {0} proyectos', 'Show fewer': 'Ver menos',
    'Choose one to see the whole plan before you create it': 'Elige una para ver el plan completo antes de crearlo', 'about {0} weeks': 'unas {0} semanas', 'Only your calendar': 'Solo tu calendario',
    'Tour of rplan': 'Recorrido por rplan', 'Two minutes, step by step': 'Dos minutos, paso a paso', 'Is this your first time in rplan?': '¿Es tu primera vez en rplan?', 'Take a two-minute tour with a sample project. You make real changes, and nothing is saved.': 'Haz un recorrido de dos minutos con un proyecto de ejemplo. Haces cambios de verdad y no se guarda nada.', 'Start the tour': 'Empezar el recorrido', 'Not now': 'Ahora no',
  });
  ES_SERVER.push([/^“(.*)” is open in another window, now in front$/, '“$1” está abierto en otra ventana, que ahora está al frente'], [/^“(.*)” isn't the full path of a \.plan file$/, '“$1” no es la ruta completa de un archivo .plan'], [/^“(.*)” isn't the full path of a folder$/, '“$1” no es la ruta completa de una carpeta'],
    [/^“(.*)” doesn't exist any more$/, '“$1” ya no existe'], [/^there's no template called “(.*)”$/, 'no hay una plantilla llamada “$1”'], [/^a working day needs hours, like (.*)$/, 'un día laborable necesita horario, como $1'], [/^this project already has tasks — make a new one from the template$/, 'este proyecto ya tiene tareas: crea uno nuevo con la plantilla'],
    [/^(.*) already exists — choose another name$/, '$1 ya existe: elige otro nombre'], [/^the file dialog could not be opened$/, 'no se pudo abrir la ventana para elegir archivos'], [/^this file is too large$/, 'este archivo es demasiado grande'], [/^can't create (.*?): (.*)$/, 'no se puede crear $1: $2'], [/^can't replace (.*?): (.*?) — close rplan and try again$/, 'no se puede reemplazar $1: $2. Cierra rplan e inténtalo de nuevo'],
    [/^rplan's setup program already installed it here — run the new setup to update it$/, 'rplan ya se instaló aquí con su instalador: ejecuta el instalador nuevo para actualizarlo'], [/^“(.*)” is not a time.*$/, '“$1” no es una hora']);
})();
