"use strict";
/* rplan — core: state, calendar math, parsing, saving, problems, and the render loop. */

const TOKEN = document.querySelector('meta[name="rplan-token"]').content;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function store(k, v) { try { if (v === undefined) return localStorage.getItem('rplan.' + k); localStorage.setItem('rplan.' + k, v); } catch (e) { return null; } }

/* ---------- where the app runs ---------- */
/* What the desktop and the web do or say differently. These are the desktop's answers; the web version
   (web/static/app/web-ui.js) puts its own in their place. */
const HOST = {
  download: url => { location.href = `${url}${url.includes('?') ? '&' : '?'}token=${TOKEN}`; },
  title: () => D.name, working: () => {}, // start.js: hears of each change that is being saved
  saved: () => ic('check') + T('Saved'), // the status bar, as HTML
  history: () => T('Saved automatically in .rplan-history next to the file'),
  // The dialog with the projects. Also: ready() → a promise to wait for, note(file) → text, instead() → HTML in place of the list.
  files: { sub: () => esc(files?.dir || ''), foot: () => '', deleting: () => T('The file and its version history will move to the .rplan-trash folder, in the same location. You can recover them from there.') },
};
/** Saves an export on the person's computer: download('/api/export.xml'). Every export goes through here. */
const download = url => { const of = practice ? 'practice=1' : scenario ? 'scenario=' + encodeURIComponent(scenario.name) : ''; return HOST.download(of ? url + (url.includes('?') ? '&' : '?') + of : url); };

/* ---------- language & formats ---------- */
let LANG = store('lang') || ((navigator.language || 'en').toLowerCase().startsWith('es') ? 'es' : 'en');
/** Dates and numbers as the person's own country writes them ("33,792" in Mexico, "33.792" in Spain). */
const LOC = () => (navigator.languages || [navigator.language]).find(l => l?.toLowerCase().startsWith(LANG + '-')) || (LANG === 'es' ? 'es-MX' : 'en-US');
/** The country where the person is, like "MX", and the paper that is used there. */
const COUNTRY = () => { try { return new Intl.Locale(LOC()).maximize().region || ''; } catch (e) { return ''; } };
/** The countries with public holidays, in the language of the interface, the person's own first (Mexico when Spanish doesn't say which country). */
function countriesHere(list) {
  const c = COUNTRY() === 'GB' ? 'UK' : COUNTRY(), own = LANG === 'es' && !/^[A-Z]{2}$/.test(c) ? 'MX' : c;
  const named = c => { try { return new Intl.DisplayNames([LANG], { type: 'region' }).of(c.code === 'UK' ? 'GB' : c.code) || c.name; } catch (e) { return c.name; } };
  return list.map(c => ({ ...c, name: named(c) })).sort((a, b) => (b.code === own) - (a.code === own) || a.name.localeCompare(b.name, LANG));
}
const paperHere = () => ['US', 'CA', 'MX', 'CO', 'VE', 'CL', 'PH', 'CR', 'PA', 'GT', 'HN', 'NI', 'SV', 'DO', 'PR'].includes(COUNTRY()) ? 'Letter' : 'A4';
let FMT = {};
function setupFormats() {
  const o = (x) => new Intl.DateTimeFormat(LOC(), { timeZone: 'UTC', ...x });
  FMT = {
    nice: o({ weekday: 'short', day: 'numeric', month: 'short' }), full: o({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    mmdd: o({ day: '2-digit', month: '2-digit' }), month: o({ month: 'short', year: 'numeric' }), monthOnly: o({ month: 'short' }),
    wd: o({ weekday: 'short' }), wdLong: o({ weekday: 'long' }), num: new Intl.NumberFormat(LOC(), { maximumFractionDigits: 1 }),
    int: new Intl.NumberFormat(LOC(), { maximumFractionDigits: 0 }),
  };
  // What is typed is read in the order it is shown: 3/4 is April 3rd or March 4th.
  const order = FMT.mmdd.formatToParts(new Date(0)).map(p => p.type); FMT.dayFirst = order.indexOf('day') < order.indexOf('month');
  document.documentElement.lang = LANG;
}
setupFormats();
// Weekday names starting Sunday (index = JS getUTCDay).
const DOW_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const wdName = i => FMT.wd.format(new Date(Date.UTC(2026, 10, 1 + i)));
const wdLong = i => FMT.wdLong.format(new Date(Date.UTC(2026, 10, 1 + i)));
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const STD = [[480, 720], [780, 1020]];
const KIND = () => ({ FS: T('Finish → Start'), SS: T('Start → Start'), FF: T('Finish → Finish'), SF: T('Start → Finish') });

/* ---------- state ---------- */
let D = null, undo = [], redo = [], drag = null, suppressClick = false, dlgKind = null, chain = Promise.resolve();
let sel = new Set(), primary = null, anchor = null, focusCrit = false, files = null, usage = null, holidaysList = null;
let inspTask = null; // the task the details panel currently shows
// Any registered view, also one that registers later: viewDef() falls back to the Gantt for unknown names.
let view = location.hash.slice(1) || store('view') || 'gantt';
let dw = +store('dw') || 0;
let inspOpen = store('insp') === '1';
let finding = false; // the find field of the Gantt's toolbar is showing
let collapsed = new Set();
let search = '', filter = store('filter') || 'all', sortBy = store('sort') || 'file', groupBy = store('group') || 'none';
const PAD = 3, RRH = 48;
let RH = 32; // height of a row of the Gantt, see setDensity()
const inspShown = () => inspOpen && sel.size > 0;
const inspW = () => inspShown() && !isPhone() ? 360 : 0; // room the details panel takes from the view (on a phone it covers it)

/* ---------- calendar & formatting ---------- */
let START = 0, EXC = new Map();
const ymd = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const dateOf = d => new Date(START + d * 864e5);
const dateStr = d => dateOf(d).toISOString().slice(0, 10);
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const dtStr = m => `${dateStr(Math.floor(m / 1440))}T${hm(((m % 1440) + 1440) % 1440)}`;
const wdOf = d => dateOf(d).getUTCDay();
const dayHours = d => EXC.has(d) ? EXC.get(d).hours : D.week[wdOf(d)];
const isOff = d => dayHours(d).length === 0;
const nice = d => FMT.nice.format(dateOf(d));
const niceY = d => FMT.full.format(dateOf(d));
const mmdd = d => FMT.mmdd.format(dateOf(d));
const offOf = s => Math.round((ymd(s) - START) / 864e5);
const sDay = t => Math.floor(t.es / 1440);
const fDay = t => t.ef > t.es ? Math.floor((t.ef - 1) / 1440) : Math.floor(t.es / 1440);
const dmin = () => D.dayMinutes;
const hoursStr = h => h.length ? h.map(([a, b]) => `${hm(a)}-${hm(b)}`).join(' ') : 'off';
const hoursLen = h => h.reduce((a, [x, y]) => a + y - x, 0);
const cl = s => String(s ?? '').replace(/[|;\r\n]/g, ' ').trim();
const fieldName = s => String(s ?? '').replace(/[|;=,\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
const rn = s => cl(s).replace(/[,\[\]#]/g, ' ').replace(/\s+/g, ' ').trim();
const num = x => String(Math.round((+x || 0) * 10000) / 10000);
function workDays(a, b) { let n = 0; for (let d = a; d <= b; d++) if (!isOff(d)) n++; return n; }
function fmtDur(m, elapsed) {
  if (!m) return '0';
  if (elapsed) return m % 1440 === 0 ? `${m / 1440}ed` : m % 60 === 0 ? `${m / 60}eh` : `${m}em`;
  const d = dmin(); if (m % d === 0) return `${m / d}d`; if (m % 60 === 0) return `${m / 60}h`;
  // Effort-driven tasks can land on odd minutes: show them as days or hours, not "1280m".
  if (m >= d) return `${+(m / d).toFixed(2)}d`;
  return m >= 60 ? `${+(m / 60).toFixed(2)}h` : `${m}m`;
}
const fmtHours = m => `${FMT.num.format(m / 60)}h`;
function fmtDays(m) { const v = m / dmin(); return (Math.abs(v - Math.round(v)) < 0.05 ? FMT.int.format(Math.round(v)) : FMT.num.format(v)) + 'd'; }
function money(x) { const v = Math.round(+x || 0); return (v < 0 ? '-' : '') + (D.currency || '$') + FMT.int.format(Math.abs(v)); }
function when(m, isEnd) {
  const d = Math.floor((isEnd ? m - 1 : m) / 1440), h = dayHours(d), t = m - d * 1440;
  const edge = h.length && (t === h[0][0] || t === h[h.length - 1][1]);
  return `${nice(d)}${edge ? '' : ' ' + hm(t % 1440)}`;
}
const lagStr = d => d.pct ? (d.pct > 0 ? '+' : '') + d.pct + '%' : d.lag ? (d.lag > 0 ? '+' : '-') + fmtDur(Math.abs(d.lag), d.elapsed) : '';
const kindStr = d => `${d.id}${d.kind === 'FS' && !d.pct ? '' : d.kind}${lagStr(d)}`;
const CONTOURS = ['flat', 'front', 'back', 'bell', 'early', 'late', 'turtle'];
const CONTOUR_LABEL = () => ({ flat: T('Flat'), front: T('Front-loaded'), back: T('Back-loaded'), bell: T('Bell'), early: T('Early peak'), late: T('Late peak'), turtle: T('Turtle') });
// Extra details of one person's assignment, as written inside the brackets.
const asgMore = a => `${a.delay ? ` delay=${fmtDur(a.delay)}` : ''}${a.work != null ? ` work=${fmtHours(a.work)}` : ''}${a.contour && a.contour !== 'flat' ? ` contour=${a.contour}` : ''}`;
// A person's capacity on a given day (it can change by date).
const capOn = (r, d) => { let c = r.capacity || 100; for (const [day, v] of r.caps || []) if (day <= d) c = v; return c; };
// Is this [day, units, …] entry of a person's workload above their capacity that day?
const overOn = l => { const r = resOf(l.name) || l; return ([d, u]) => u > capOn(r, d); };
const depsStr = t => t.deps.map(kindStr).join(', ');
const resOf = name => D.resources.find(r => r.name === name);
function whoStr(t) {
  return t.who.map(a => a.form === 'qty' ? `${a.name}[${num(a.amount)}]` : a.form === 'money' ? `${a.name}[$${num(a.amount)}]` : a.units === 100 && !asgMore(a) ? a.name : `${a.name}[${a.units}%${asgMore(a)}]`).join(', ');
}
function nowRel() { const n = new Date(); return Math.round((Date.UTC(n.getFullYear(), n.getMonth(), n.getDate(), n.getHours(), n.getMinutes()) - START) / 60000); }
const todayOff = () => Math.floor(nowRel() / 1440);
function noClick() { suppressClick = true; setTimeout(() => { suppressClick = false; }, 0); }
const localDate = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };

/* ---------- parsing user input (mirrors the .plan format) ---------- */
function parseDurE(s) {
  s = String(s).trim().toLowerCase().replace(/\?$/, '').replace(',', '.');
  const m = s.match(/^(\d+(?:\.\d+)?|\.\d+)\s*([a-z]*)$/);
  if (!m) throw new Error(T('"{0}" isn\'t a duration — try 3d, 4h, 30m, 2w, 3ed or 0 for a milestone', s));
  const u = m[2] || 'd', n = +m[1];
  const table = [[/^(d|days?|dias?|días?)$/, dmin(), false], [/^(h|hrs?|hours?|horas?)$/, 60, false], [/^(m|mins?|minutes?|minutos?)$/, 1, false], [/^(w|wks?|weeks?|sem|semanas?)$/, dmin() * 5, false], [/^(mo|mon|months?|mes|meses)$/, dmin() * 20, false], [/^(emo|emonths?)$/, 43200, true], [/^(ed|edays?)$/, 1440, true], [/^(eh|ehours?)$/, 60, true], [/^(em|emin)$/, 1, true], [/^(ew|eweeks?)$/, 10080, true]];
  const hit = table.find(([re]) => re.test(u));
  if (!hit) throw new Error(T('"{0}": unknown unit — use d, h, m, w or ed', s));
  return [Math.round(n * hit[1]), hit[2]];
}
const parseDur = s => parseDurE(s)[0];
function parseEffort(s) { s = String(s).trim(); if (!s) return null; const [v] = parseDurE(/^\d+(\.\d+)?$/.test(s) ? s + 'h' : s); return v; }
function parseLagE(s) {
  s = String(s).trim(); if (!s || s === '0') return [0, false, null];
  const m = s.match(/^([+-])?\s*(.+)$/), p = m[2].match(/^(\d+(?:\.\d+)?)\s*%$/);
  if (p) return [0, false, (m[1] === '-' ? -1 : 1) * Math.round(+p[1])];
  const [v, e] = parseDurE(m[2]); return [m[1] === '-' ? -v : v, e, null];
}
function parseDeps(s) {
  const out = [];
  for (const part of String(s).split(',').map(x => x.trim()).filter(Boolean)) {
    const m = part.match(/^#?(\d+)\s*(FS|SS|FF|SF|FC|CC|FF|CF)?\s*(?:([+-])\s*(.+))?$/i);
    if (!m) throw new Error(T('"{0}" isn\'t a link — examples: 3, 3SS, 3FS+2d, 3FF-4h', part));
    const kind = { FC: 'FS', CC: 'SS', CF: 'SF' }[(m[2] || '').toUpperCase()] || (m[2] || 'FS').toUpperCase();
    let lag = 0, elapsed = false, pct = null;
    if (m[3]) [lag, elapsed, pct] = parseLagE(m[3] + m[4]);
    out.push({ id: +m[1], kind, lag, elapsed, pct });
  }
  return out;
}
function parseWho(s) {
  const out = [];
  for (const part of String(s).split(',').map(x => x.trim()).filter(Boolean)) {
    const m = part.match(/^(.+?)\s*(?:\[([^\]]*)\]?)?$/);
    const name = rn(m[1]);
    if (!name) throw new Error(T('"{0}": missing a name', part));
    let money = false, pctSign = false, amount = null, delay = 0, work = null, contour = 'flat';
    for (const tok of (m[2] || '').replace(/\$\s+/g, '$').replace(/\s+%/g, '%').trim().split(/\s+/).filter(Boolean)) {
      const kv = tok.match(/^(delay|work|contour)=(.+)$/i);
      if (kv) {
        const k = kv[1].toLowerCase();
        if (k === 'delay') delay = parseDur(kv[2]);
        else if (k === 'work') work = parseEffort(kv[2]);
        else { contour = kv[2].toLowerCase(); if (!CONTOURS.includes(contour)) throw new Error(T('"{0}": the contour can be flat, front, back, bell, early, late or turtle', part)); }
        continue;
      }
      const am = tok.match(/^(\$)?([\d.,]+)(%)?$/);
      if (!am) throw new Error(T('"{0}": units must be 1–1000%', part));
      money = !!am[1]; pctSign = !!am[3]; amount = +am[2].replace(',', '.');
    }
    const r = resOf(name);
    let a;
    if (money || r?.kind === 'cost') a = { name, units: 100, amount: amount ?? 0, form: 'money' };
    else if (r?.kind === 'material' && !pctSign) a = { name, units: 100, amount: amount ?? 1, form: 'qty' };
    else { const u = amount == null ? 100 : Math.round(amount); if (u < 1 || u > 1000) throw new Error(T('"{0}": units must be 1–1000%', part)); a = { name, units: u, amount: u, form: 'pct', delay, work, contour }; }
    if (!out.some(x => x.name === name)) out.push(a);
  }
  return out;
}
function parseHours(s) {
  s = String(s).trim();
  if (!s || /^(off|libre|no)$/i.test(s)) return [];
  const out = [];
  for (const p of s.split(/[\s,]+/).filter(Boolean)) {
    const m = p.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
    if (!m) throw new Error(T('"{0}" isn\'t a time range — use 08:00-12:00', p));
    const a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
    if (b <= a || b > 1440 || +m[2] > 59 || +m[4] > 59) throw new Error(T('"{0}" isn\'t a valid range', p));
    out.push([a, b]);
  }
  out.sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < out.length; i++) if (out[i][0] < out[i - 1][1]) throw new Error(T('Those working hours overlap'));
  return out;
}
function parseRanges(s) {
  return String(s).split(',').map(x => x.trim()).filter(Boolean).map(p => {
    const m = p.match(/^(\d{4}-\d{2}-\d{2})(?:\s*\.\.\s*(\d{4}-\d{2}-\d{2}))?$/);
    if (!m) throw new Error(T('"{0}" — use dates like 2026-12-24 or 2026-12-24..2026-12-31', p));
    const a = offOf(m[1]), b = offOf(m[2] || m[1]);
    if (b < a) throw new Error(T('"{0}" ends before it starts', p));
    return [a, b];
  });
}
const rangeStr = (a, b) => a === b ? dateStr(a) : `${dateStr(a)}..${dateStr(b)}`;

/* ---------- tree helpers ---------- */
function parentsOf(ts) { const st = [], out = []; ts.forEach((t, i) => { while (st.length && ts[st[st.length - 1]].level >= t.level) st.pop(); out[i] = st.length ? st[st.length - 1] : -1; st.push(i); }); return out; }
function subtreeEnd(ts, i) { let j = i + 1; while (j < ts.length && ts[j].level > ts[i].level) j++; return j; }
function relatives(i) {
  const par = parentsOf(D.tasks), out = new Set([D.tasks[i].id]);
  for (let p = par[i]; p >= 0; p = par[p]) out.add(D.tasks[p].id);
  for (let j = i + 1; j < subtreeEnd(D.tasks, i); j++) out.add(D.tasks[j].id);
  return out;
}
const tIdx = id => D.tasks.findIndex(t => t.id === id);
const task = id => D.tasks.find(t => t.id === id);

/* ---------- server ---------- */
/* The scenario this tab is working in ({ name, path }, see scenarios.js), or null for the plan itself. Every request says
   which, so a change made in a scenario can't land in the plan. `headers: ASK_PLAN` asks about the plan from inside one. */
let scenario = null;
/** The tour works on a plan that isn't one of the person's projects (tour.js), and its requests say so. */
let practice = false;
const planHeaders = () => practice ? { 'X-Rplan-Practice': '1' } : scenario ? { 'X-Rplan-Scenario': encodeURIComponent(scenario.name) } : {}, ASK_PLAN = { 'X-Rplan-Scenario': '' };
async function api(method, url, body, headers = {}) {
  const was = practice; let r;
  try { r = await fetch(url, { method, body, headers: { 'X-Rplan-Token': TOKEN, ...(D && method !== 'GET' ? { 'X-Rplan-Rev': D.rev } : {}), ...planHeaders(), ...headers } }); }
  catch (e) { return { ok: false, error: T("Can't connect to rplan. Check that it is still running.") }; }
  let j; try { j = await r.json(); } catch (e) { j = { ok: false, error: T('Unexpected response ({0})', r.status) }; }
  if (was !== practice) return { ok: false, handled: true, late: true }; // the tour began or ended meanwhile: this is about the other plan
  if (r.status === 409) { toast(tr(j.error), 1); await load(); j.handled = true; }
  if (r.status === 410 && practice) { j.handled = true; quitTour(); await load(); }
  if (r.status === 410 && scenario && !('X-Rplan-Scenario' in headers)) { const save = url.startsWith('/api/save'); j.handled = true; await scenarioGone(save ? body : D?.text, save); }
  return j;
}
function accept(j) {
  if (D && j.text !== D.text) retireUndo();
  D = j; scenarioIs(j.scenario ? { name: j.scenario, path: j.path } : null); START = ymd(D.start); EXC = new Map();
  for (const [d, name] of D.holidays) EXC.set(d, { from: d, to: d, name, hours: [] });
  for (const e of D.exceptions) for (let d = e.from; d <= e.to && d <= e.from + 4000; d++) EXC.set(d, e);
  const ids = new Set(D.tasks.map(t => t.id));
  sel = new Set([...sel].filter(id => ids.has(id)));
  if (!ids.has(primary)) primary = sel.size ? [...sel][sel.size - 1] : null;
  try { collapsed = new Set(JSON.parse(store('collapsed:' + D.path) || '[]')); } catch (e) { collapsed = new Set(); }
  $('#dl-people').innerHTML = D.resources.map(r => `<option value="${esc(r.name)}">`).join('');
  usage = null;
}
let firstLoad = true;
async function load() {
  const j = await api('GET', '/api/project');
  if (!j.ok) return j.handled || toast(tr(j.error), 1);
  if (j.none) return showStart(); // no project yet
  const first = firstLoad; accept(j); firstLoad = false;
  if (first && !dw) fit(); else render();
  if (first && beginsHome()) showStart();
}
/** Reads it again because it may have changed elsewhere. That change can be undone like any other. */
async function reload() {
  const old = D.text, path = D.path; await load();
  if (D.text !== old && D.path === path) { undo.push(old); render(); toast(T('Reloaded: the file changed on disk')); }
}
/** Waits until everything that is being saved has arrived. */
async function allSaved() { for (let c; c !== chain;) { c = chain; await c; } }
function model() {
  return {
    name: D.name, start: D.start, status: D.status, currency: D.currency, dayMinutes: D.dayMinutes, pool: D.pool,
    week: D.week.map(h => h.map(x => [...x])),
    exceptions: D.exceptions.map(e => ({ ...e, hours: e.hours.map(x => [...x]) })),
    recurring: [...D.recurring],
    calendars: D.calendars.map(c => ({ name: c.name, week: c.week.map(h => h.map(x => [...x])) })),
    resources: D.resources.filter(r => r.declared && !r.pooled).map(r => ({ ...r, off: r.off.map(x => [...x]), week: r.week ? r.week.map(h => h.map(x => [...x])) : null, rates: r.rates.map(x => [...x]), caps: r.caps.map(x => [...x]) })),
    fields: D.fields.map(f => ({ ...f, values: [...f.values] })), leveling: { ...D.leveling }, risk: { ...D.risk },
    tasks: D.tasks.map(t => ({
      id: t.id, name: t.name, level: t.level, dur: t.dur, elapsed: t.elapsed, work: t.work, deps: t.deps.map(d => ({ ...d })), who: t.who.map(a => ({ ...a })), pct: t.pct,
      constraint: t.constraint ? { ...t.constraint } : null, deadline: t.deadline, fixed: t.fixed, delay: t.delay, baselines: t.baselines.map(b => ({ ...b })), note: t.note,
      as: t.as, af: t.af, ac: t.ac, ot: t.ot, splits: t.splits.map(x => [...x]), manual: t.manual, inactive: t.inactive, priority: t.priority, cal: t.cal, sub: t.sub, xdeps: t.xdeps.map(x => ({ ...x })),
      fixedUnits: t.fixedUnits, est: t.est ? [...t.est] : null, lsplits: t.lsplits.map(x => [...x]), x: { ...t.x },
    })),
  };
}
const mt = (m, id) => m.tasks.find(t => t.id === id);
function ensureRes(m, name) {
  let r = m.resources.find(r => r.name === name);
  if (!r) {
    const src = D.resources.find(r => r.name === name);
    r = src ? { ...src, off: src.off.map(x => [...x]), week: src.week ? src.week.map(h => h.map(x => [...x])) : null, rates: src.rates.map(x => [...x]), caps: src.caps.map(x => [...x]) } : { name, kind: 'work', rate: 0, capacity: 100, off: [], perUse: 0, overtime: 0, unit: '', week: null, rates: [], caps: [], accrue: 'prorated', group: '', initials: '', email: '', note: '' };
    r.declared = true; r.pooled = false; m.resources.push(r);
  }
  return r;
}
const weekLines = w => w.map((h, i) => `${DOW_EN[i]} ${hoursStr(h)}`);
function toText(m) {
  const L = [], lines = [];
  const add = (s, id = null) => { L.push(s); lines.push(id); };
  add(`project ${cl(m.name) || 'Untitled'}`);
  add(`start ${m.start}`);
  if (m.status != null) add(`status ${dateStr(m.status)}`);
  if (m.currency && m.currency !== '$') add(`currency ${cl(m.currency)}`);
  if (m.pool) add(`pool ${cl(m.pool)}`);
  weekLines(m.week).forEach(w => add(`week ${w}`));
  add(`dayhours ${+(m.dayMinutes / 60).toFixed(4)}`);
  for (const e of m.exceptions) add(e.hours.length ? `workday ${rangeStr(e.from, e.to)} ${hoursStr(e.hours)} ${cl(e.name)}`.trim() : `holiday ${rangeStr(e.from, e.to)} ${cl(e.name)}`.trim());
  for (const r of m.recurring) add(`holiday every ${cl(r)}`);
  for (const c of m.calendars) add(`calendar ${cl(c.name)}${weekLines(c.week).map(w => ` | week ${w}`).join('')}`);
  for (const r of m.resources) {
    let s = `resource ${rn(r.name)}`;
    if (r.kind && r.kind !== 'work') s += ` | type ${r.kind}`;
    if (r.unit) s += ` | unit ${rn(r.unit)}`;
    s += ` | rate ${num(r.rate)} | capacity ${r.capacity || 100}`;
    if (+r.perUse) s += ` | peruse ${num(r.perUse)}`;
    if (+r.overtime) s += ` | overtime ${num(r.overtime)}`;
    for (const [d, v] of r.rates || []) s += ` | rate ${num(v)} from ${dateStr(d)}`;
    for (const [d, v] of r.caps || []) s += ` | capacity ${v} from ${dateStr(d)}`;
    if (r.accrue && r.accrue !== 'prorated') s += ` | accrue ${r.accrue}`;
    for (const k of ['group', 'initials', 'email', 'note']) if (cl(r[k])) s += ` | ${k} ${cl(r[k])}`;
    if (r.week) s += weekLines(r.week).map(w => ` | week ${w}`).join('');
    if (r.off.length) s += ` | off ${r.off.map(([a, b]) => rangeStr(a, b)).join(', ')}`;
    add(s);
  }
  for (const f of m.fields || []) add(`field ${fieldName(f.name)} | ${f.kind}${f.values.length ? ' | ' + f.values.map(v => cl(v).replace(/,/g, ' ')).join(', ') : ''}`);
  const lv = m.leveling || {};
  if (lv.slack || lv.split || (lv.order && lv.order !== 'standard')) add(`leveling ${[lv.slack ? 'slack' : '', lv.split ? 'split' : '', lv.order && lv.order !== 'standard' ? 'order=' + lv.order : ''].filter(Boolean).join(' ')}`);
  const rk = m.risk || {};
  if (rk.range || rk.correlation) add(`risk${rk.range ? ` default ${rk.range[0]}%-${rk.range[1]}%` : ''}${rk.correlation ? ` correlation ${rk.correlation}%` : ''}`);
  for (const t of m.tasks) {
    const at = [];
    if (t.constraint) at.push(t.constraint.type === 'alap' ? 'alap' : `${t.constraint.type}=${dtStr(t.constraint.at)}`);
    if (t.deadline != null) at.push(`deadline=${dateStr(t.deadline)}`);
    if (t.work != null) at.push(`work=${Math.round(t.work)}m`);
    if (+t.fixed) at.push(`cost=${num(t.fixed)}`);
    if (t.delay > 0) at.push(`delay=${t.delay}m`);
    if (t.as != null) at.push(`as=${dtStr(t.as)}`);
    if (t.af != null) at.push(`af=${dtStr(t.af)}`);
    if (t.ac != null) at.push(`ac=${num(t.ac)}`);
    if (t.ot > 0) at.push(`ot=${t.ot}m`);
    if (t.splits.length) at.push(`split=${t.splits.map(([a, b]) => rangeStr(a, b)).join(',')}`);
    if (t.manual != null) at.push(`manual=${dtStr(t.manual)}`);
    if (t.inactive) at.push('inactive');
    if (t.priority !== 500) at.push(`priority=${t.priority}`);
    if (t.cal) at.push(`cal=${cl(t.cal)}`);
    if (t.sub) at.push(`sub=${cl(t.sub)}`);
    if (t.fixedUnits && t.work != null) at.push('type=units');
    if (t.est) at.push(`est=${t.est.map(x => Math.round(x) + (t.elapsed ? 'em' : 'm')).join('/')}`);
    if (t.lsplits?.length) at.push(`lsplit=${t.lsplits.map(([a, b]) => rangeStr(a, b)).join(',')}`);
    for (const [k, v] of Object.entries(t.x || {})) if (fieldName(k) && cl(v)) at.push(`x:${fieldName(k)}=${cl(v)}`);
    if (t.xdeps.length) at.push(`ext=${t.xdeps.map(x => `${cl(x.file).replace(/,/g, ' ')}#${x.id}${x.kind === 'FS' ? '' : x.kind}${x.lag ? (x.lag > 0 ? '+' : '-') + Math.abs(x.lag) + 'm' : ''}`).join(',')}`);
    for (const b of t.baselines) at.push(`base${b.n || ''}=${dtStr(b.s)}/${dtStr(b.f)}/${num(b.cost)}/${Math.round(b.work)}`);
    if (t.note) at.push(`note=${cl(t.note)}`);
    const deps = t.deps.map(d => `${d.id}${d.kind}${d.pct ? (d.pct > 0 ? '+' : '') + d.pct + '%' : d.lag ? (d.lag > 0 ? '+' : '-') + Math.abs(d.lag) + (d.elapsed ? 'em' : 'm') : ''}`).join(',');
    const more = a => `${a.delay ? ` delay=${Math.round(a.delay)}m` : ''}${a.work != null ? ` work=${Math.round(a.work)}m` : ''}${a.contour && a.contour !== 'flat' ? ` contour=${a.contour}` : ''}`;
    const who = t.who.map(a => a.form === 'qty' ? `${rn(a.name)}[${num(a.amount)}]` : a.form === 'money' ? `${rn(a.name)}[$${num(a.amount)}]` : a.units === 100 && !more(a) ? rn(a.name) : `${rn(a.name)}[${a.units}%${more(a)}]`).join(',');
    const dur = `${Math.max(0, Math.round(t.dur))}${t.elapsed ? 'em' : 'm'}`;
    add(`${'  '.repeat(Math.max(0, t.level))}task ${t.id} | ${cl(t.name) || 'New task'} | ${dur} | ${deps} | ${who} | ${t.pct}${at.length ? ' | ' + at.join('; ') : ''}`, t.id);
  }
  return { text: L.join('\n') + '\n', lines };
}
function friendly(err, lines) { const m = /^line (\d+): ([\s\S]*)$/.exec(err || ''); if (m) { const id = lines[+m[1] - 1]; return id ? T('Task #{0}: {1}', id, tr(m[2])) : tr(m[2]); } return tr(err); }
function remember(text) { undo.push(text); if (undo.length > 300) undo.shift(); redo = []; }
function enqueue(fn) { const p = chain.then(fn); chain = p.catch(() => {}); HOST.working(p); return p; }
/** Changes the project: fn edits a copy of the model. `failed(message)` replaces the error message on screen. */
function commit(fn, msg, failed) { const was = practice; return enqueue(() => was === practice && doCommit(fn, msg, failed)); }
async function doCommit(fn, msg, failed = m => toast(m, 1)) {
  const m = model();
  let r;
  try { r = fn(m); } catch (e) { render(); failed(e.message); return false; }
  if (r === false) { render(); return false; }
  const { text, lines } = toText(m);
  const prev = D, note = typeof msg === 'string' ? msg : 'Edit';
  const j = await api('POST', '/api/save?note=' + encodeURIComponent(note.slice(0, 120)), text);
  if (!j.ok) { render(); if (!j.handled) failed(friendly(j.error, lines)); return false; }
  if (j.text !== prev.text) remember(prev.text);
  accept(j); render(); saved();
  announce(prev, j, typeof msg === 'function' ? msg(j) : msg);
  return true;
}
// One message per change: what happened, then what it caused, with a way back.
function announce(prev, next, msg) {
  const effects = changeEffects(prev, next), undoable = next.text !== prev.text;
  if (effects.length) toast([msg, ...effects].filter(Boolean), 'warn', { undo: undoable });
  else if (msg) toast(msg, null, { undo: undoable });
}
/** Runs a server action; `confirm` (the options of ask()) asks first. */
async function action(url, confirm) {
  if (confirm && !await ask(confirm)) return false;
  return enqueue(async () => {
    const prev = D, j = await api('POST', url);
    if (!j.ok) { if (!j.handled) toast(tr(j.error), 1); return false; }
    if (j.text !== prev.text) remember(prev.text);
    accept(j); render(); saved();
    announce(prev, j, j.note ? tr(j.note) : '');
    return true;
  });
}
function restore(from, to, msg) {
  return enqueue(async () => {
    if (!from.length) return toast(msg === 'Undone' ? T('Nothing to undo') : T('Nothing to redo'));
    const text = from.pop(), cur = D.text, j = await api('POST', '/api/save?note=' + encodeURIComponent(msg), text);
    if (!j.ok) { from.push(text); if (!j.handled) toast(tr(j.error), 1); return; }
    to.push(cur); accept(j); render(); saved(); toast(T(msg));
  });
}
const doUndo = () => restore(undo, redo, 'Undone');
const doRedo = () => restore(redo, undo, 'Redone');

/* ---------- what a change caused ---------- */
const plural = (n, one, many, ...more) => n === 1 ? T(one, n, ...more) : T(many, n, ...more);
function changeEffects(prev, next) {
  if (!prev || !next || prev.path !== next.path) return [];
  const out = [];
  const pf = Math.floor((prev.finish - 1) / 1440), nf = Math.floor((next.finish - 1) / 1440);
  if (nf > pf && prev.tasks.length) { const n = workDays(pf + 1, nf); out.push(T('The finish date changes from {0} to {1} ({2})', nice(pf), nice(nf), plural(n, '1 working day later', '{0} working days later'))); }
  const wasLate = new Set(prev.tasks.filter(t => t.late).map(t => t.id));
  const nowLate = next.tasks.filter(t => t.late && !wasLate.has(t.id));
  if (nowLate.length) out.push(T('{0} will now miss its deadline', nowLate.map(t => `“${t.name}”`).join(', ')));
  const overBefore = new Map(prev.loads.map(l => [l.name, l.over]));
  for (const l of next.loads) if (l.over > (overBefore.get(l.name) || 0)) {
    const first = l.days.find(overOn(l));
    out.push(T('{0} is now over-booked ({1}, starting {2})', l.name, plural(l.over, '1 day', '{0} days'), first ? nice(first[0]) : ''));
  }
  return out.slice(0, 3);
}

/* ---------- problems ---------- */
function behindOf(t, now) {
  if (t.summary || t.edur === 0 || t.done || t.inactive) return false;
  const st = D.status != null ? (D.status + 1) * 1440 : now;
  if (st <= t.es) return false;
  const b = t.baselines.find(x => x.n === 0), s = b ? b.s : t.es, f = b ? b.f : t.ef;
  const exp = Math.min(1, Math.max(0, (st - s) / Math.max(1, f - s))) * 100;
  return t.pct + 10 < exp;
}
// Shows up in the console (and fails the tests) without taking the page down with it.
const rethrow = e => setTimeout(() => { throw e; });
function issues() {
  const out = [], now = nowRel();
  for (const w of D.warnings) out.push({ icon: 'link', text: tr(w), sub: T('Linked file problem') });
  for (const t of D.tasks) {
    if (t.inactive) continue;
    if (t.late) out.push({ icon: 'flag', text: T('“{0}” finishes after its deadline', t.name), sub: T('Finish {0} · deadline {1}', when(t.ef, true), nice(t.deadline)), task: t.id, sev: 2 });
    if (t.conflict) out.push({ icon: 'pin', text: T('“{0}”: its date constraint can\'t be met', t.name), sub: consLabel(t.constraint), task: t.id, sev: 2 });
    if (behindOf(t, now)) out.push({ icon: 'behind', text: T('“{0}” is behind schedule', t.name), sub: T('{0}% done', t.pct), task: t.id, sev: 1 });
  }
  for (const l of D.loads) {
    if (!l.over) continue;
    const weeks = [...new Set(l.days.filter(overOn(l)).map(([d]) => d - ((wdOf(d) + 6) % 7)))];
    out.push({ icon: 'people', text: T('{0} is over-booked on {1}', l.name, plural(l.over, '1 day', '{0} days')), sub: weeks.slice(0, 4).map(w => T('week of {0}', nice(w))).join(' · '), person: l.name, sev: 2, fixes: [['level', T('Level resources')], ['go-people', T('Show workloads')]] });
  }
  const unassigned = D.tasks.filter(t => !t.summary && t.edur > 0 && !t.who.length && !t.sub && !t.inactive).length;
  if (unassigned && D.resources.length) out.push({ icon: 'info', text: plural(unassigned, '1 task has nobody assigned', '{0} tasks have nobody assigned'), sub: T('Filter: Unassigned'), filter: 'unassigned', sev: 0 });
  for (const fn of REG.problems) try { out.push(...(fn() || [])); } catch (e) { rethrow(e); }
  out.forEach(fixesFor);
  return out.sort((a, b) => (b.sev || 0) - (a.sev || 0));
}

/* ---------- render ---------- */
const FOCUS_KEYS = ['id', 'f', 'insp', 'k', 'cal', 'd', 'res', 'name', 'c', 'act', 'menu', 'v', 'file', 'sec'];
// A selector that finds the same control again after its HTML has been written anew.
function focusSel(el) {
  if (!el || !el.dataset || el === document.body) return null;
  if (el.id) return '#' + CSS.escape(el.id);
  const keys = FOCUS_KEYS.filter(k => el.dataset[k] !== undefined);
  return keys.length ? keys.map(k => `[data-${k}="${CSS.escape(el.dataset[k])}"]`).join('') : null;
}
// Runs fn (which rewrites part of the page) and puts focus, half-typed text and the caret back.
function keepFocus(fn, keep = () => true) {
  const a = document.activeElement, fsel = focusSel(a), field = a && 'value' in a && a.tagName !== 'BUTTON';
  const val = field ? a.value : null, fs = field ? a.selectionStart : null, fe = field ? a.selectionEnd : null;
  fn();
  if (!fsel || !keep() || document.activeElement === a && a.isConnected) return;
  const el = document.querySelector(fsel);
  if (!el || el === document.activeElement) return;
  el.focus({ preventScroll: !field });
  if (val != null && el.value !== val && el.type !== 'checkbox' && el.tagName !== 'SELECT') el.value = val;
  try { if (fs != null) el.setSelectionRange(fs, fe); } catch (e) {}
}
function render() {
  if (!D) return;
  // Details-panel fields aren't tied to a task id: if the panel now shows a different
  // task, don't carry focus or half-typed text over (it would edit the wrong task).
  const inInsp = !!document.activeElement?.closest?.('#insp'), same = !inInsp || inspTask === primary;
  keepFocus(() => {
    const main = $('#main'), v = $('#main .view'), scroll = v ? [v.dataset.v, v.scrollLeft, v.scrollTop] : null, iscroll = $('#insp').scrollTop;
    const def = viewDef();
    document.title = HOST.title();
    renderShell(def);
    // A view with update() patches what is on screen; it answers false when it has to start over.
    const kept = v?.dataset.v === def.id && !!def.update?.(v);
    if (!kept) {
      let html;
      try { html = def.render(); } catch (e) { rethrow(e); html = `<div class="view" data-v="${esc(def.id)}"><div class="empty">${T('This view could not be drawn: {0}', esc(e.message))}</div></div>`; }
      main.innerHTML = html;
    }
    const nv = $('#main .view');
    if (!kept && scroll && nv && nv.dataset.v === scroll[0]) { nv.scrollLeft = scroll[1]; nv.scrollTop = scroll[2]; }
    def.mounted?.(nv || main, kept);
    inspector(); $('#insp').scrollTop = iscroll;
    if (dlgKind && $('#dlg').open) renderDialog();
    if (printOpen()) renderPreview();
  }, () => same);
  for (const fn of REG.drawn) try { fn(); } catch (e) { rethrow(e); }
}
function consLabel(c) {
  if (!c) return T('As soon as possible');
  if (c.type === 'alap') return T('As late as possible');
  const d = when(c.at);
  return { snet: T('Start no earlier than {0}', d), snlt: T('Start no later than {0}', d), fnet: T('Finish no earlier than {0}', d), fnlt: T('Finish no later than {0}', d), mso: T('Must start on {0}', d), mfo: T('Must finish on {0}', d) }[c.type];
}
function setView(v) {
  if (!REG.views.has(v)) v = 'gantt';
  view = v; store('view', v); history.replaceState(null, '', '#' + v); render();
}
async function loadUsage() { const j = await api('GET', '/api/usage'); if (j.ok) { usage = j; if (view === 'usage') render(); } }
/** Changes the time scale; x (screen pixels) is the point that stays where it is, in views that can. */
function zoom(f, x) { setScale(dw * f, x); }
function setScale(to, x) {
  const go = viewDef().zoomTo; to = Math.max(0.2, Math.min(go ? 240 : 80, to));
  if (go) return go(to, x);
  dw = to; store('dw', dw); render();
}
function fit() {
  const days = Math.max(Math.ceil(D.finish / 1440) + 4, 10);
  dw = Math.max(0.2, Math.min(60, (vw() - (viewDef().side?.() || 0) - inspW() - 30) / (days + PAD)));
  store('dw', dw); render();
}
