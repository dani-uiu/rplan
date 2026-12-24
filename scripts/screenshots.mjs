// Makes every picture of the site and the README from the real app, with a believable plan:
//
//   node scripts/screenshots.mjs [path/to/rplan] [--live] [--only gantt,risk] [--out <dir>]
//
//   --live   serves src/ui from disk, so a changed interface needs no new build
//   --plan   only prints the plan
//   --only   some of the pictures (their names are in SHOTS, below)
//
// Needs Node 22+ and Edge or Chrome (or BROWSER=<path>); nothing to install. Each picture is made in English and Spanish,
// light and dark, and saved to web/static/media as WebP. If a screen isn't in this rplan the picture that
// was there stays, and the script says so and ends with code 1.

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2);
const flag = n => { const i = args.indexOf(n); return i >= 0 && !!args.splice(i, 1); }, option = n => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : null; };
const plan = flag('--plan'), live = flag('--live'), only = option('--only')?.split(','), out = path.resolve(option('--out') || path.join(root, 'web/static/media'));
const exe = path.resolve(args[0] || path.join(root, 'target/release', process.platform === 'win32' ? 'rplan.exe' : 'rplan'));
const browser = process.env.BROWSER || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => fs.existsSync(p));
if (!fs.existsSync(exe)) { console.error(`There's no rplan at ${exe}: build it (cargo build --release) or say where it is`); process.exit(2); }
if (!browser) { console.error('No Chrome or Edge found: set BROWSER=<path>'); process.exit(2); }

// ---------- the plan ----------
// A public library gets a new ground floor. `{English == Español}` where there are words. The first list is
// what was promised (it becomes the baseline); the second is what happened since.
const TODAY = '2027-02-24T10:20:00';
const HEAD = `project {Riverside Library == Biblioteca Ribera}
start 2027-01-11
week Mon-Fri 08:00-12:00 13:00-17:00
week Sat,Sun off
holiday 2027-03-26 {Good Friday == Viernes Santo}
resource {Priya == Irene} | rate 78 | group {Design == Diseño}
resource {Marcus == Mateo} | rate 62 | group {Building == Obra}
resource Elena | rate 58 | group {Building == Obra}
resource {Theo == Tomás} | rate 66 | group {Building == Obra} | off 2027-03-15..2027-03-17
resource {Ingrid == Lucía} | rate 45 | group {Library == Biblioteca}
risk default 90%-135% correlation 30%`;
const TASKS = `task 1 | {Design and permit == Diseño y licencia} |
  task 2 | {Survey the building == Levantamiento del edificio} | 3d | | Priya
  task 3 | {Reading room layout == Plano de la sala de lectura} | 6d | 2 | Priya
  task 4 | {Building permit == Licencia de obra} | 12d | 3 | Priya[25%] | | cost=1850
  task 5 | {Design approved == Diseño aprobado} | 0 | 4
task 6 | {Building work == Obra} |
  task 7 | {Clear the ground floor == Vaciar la planta baja} | 4d | 3 | Marcus, Elena
  task 8 | {Take down the old ceiling == Retirar el techo viejo} | 4d | 5,7 | Marcus
  task 9 | {New wiring == Cableado nuevo} | 8d | 8 | Theo | | cost=6400
  task 10 | {Heating and ventilation == Calefacción y ventilación} | 10d | 8 | Elena | | cost=9800
  task 11 | {Walls and ceiling == Muros y techo} | 8d | 9,10 | Marcus | | cost=7200
  task 12 | {Painting == Pintura} | 5d | 11 | Elena | | cost=1900
  task 13 | {Oak floor == Piso de roble} | 5d | 12 | Marcus | | cost=8600
task 14 | {Fit-out == Dotación} |
  task 15 | {Choose furniture and shelves == Elegir muebles y estantes} | 4d | 3 | Ingrid
  task 16 | {Shelves made and delivered == Fabricación de los estantes} | 7w | 15 | | | cost=18500
  task 17 | {Lights and sockets == Luces y tomas} | 4d | 12 | Theo | | cost=3100
  task 18 | {Put up the shelves == Montar los estantes} | 5d | 13,16 | Marcus, Elena
  task 19 | {Self-checkout desks == Puestos de autopréstamo} | 3d | 17,13 | Theo, Marcus | | cost=5200
task 20 | {Collection == Colección} |
  task 21 | {Tag 18,000 books == Etiquetar 18,000 libros} | 20d | 5 | Ingrid
  task 22 | {Bring the books back == Devolver los libros a su sitio} | 5d | 18,21 | Ingrid, Elena
task 23 | {Opening == Apertura} |
  task 24 | {Fire safety inspection == Inspección contra incendios} | 1d | 18,19 | Theo
  task 25 | {Train the staff == Capacitar al personal} | 3d | 19 | Ingrid
  task 26 | {Trial week == Semana de prueba} | 5d | 22,24,25 | Ingrid, Priya
  task 27 | {Library reopens == Reapertura de la biblioteca} | 0 | 26`;
// id: [text to change, what it becomes]
const SINCE = {
  2: ['| Priya', '| Priya | 100 | as=2027-01-11T08:00; af=2027-01-13T17:00'],
  3: ['| Priya', '| Priya | 100 | as=2027-01-14T08:00; af=2027-01-21T17:00'],
  4: ['| Priya[25%] | |', '| Priya[25%] | 100 | as=2027-01-22T08:00; af=2027-02-10T17:00;'],
  5: ['| 4', '| 4 | | 100 | as=2027-02-10T17:00; af=2027-02-10T17:00'],
  7: ['| Marcus, Elena', '| Marcus, Elena | 100 | as=2027-01-25T08:00; af=2027-01-28T17:00'],
  8: ['| Marcus', '| Marcus | 100 | as=2027-02-11T08:00; af=2027-02-16T17:00'],
  9: ['| Theo | |', '| Theo | 50 | as=2027-02-17T08:00; est=6d/8d/11d;'],
  10: ['| Elena | |', '| Elena | 50 | as=2027-02-17T08:00; est=9d/10d/15d;'],
  11: ['| Marcus | |', '| Marcus | | est=7d/8d/12d;'],
  15: ['| Ingrid', '| Ingrid | 100 | as=2027-01-22T08:00; af=2027-01-27T17:00'],
  16: ['| 15 | | |', '| 15 | | 60 | as=2027-01-28T08:00; est=6w/7w/10w;'],
  21: ['| Ingrid', '| Ingrid | 40 | as=2027-02-11T08:00'],
  27: ['| 26', '| 26 | | | deadline=2027-04-26'],
};
const side = (s, es) => s.replace(/\{(.*?) == (.*?)\}/g, es ? '$2' : '$1');
function planText(es, base) {
  const names = new Map(HEAD.split('\n').map(l => l.match(/^resource \{(.*?) == (.*?)\}/)?.slice(1)).filter(Boolean));
  const line = l => {
    const id = +l.match(/task (\d+)/)[1], c = SINCE[id];
    if (base && c) { if (!l.includes(c[0])) throw new Error(`task ${id} has no "${c[0]}"`); l = l.replace(c[0], c[1]); }
    const f = l.split('|'); while (f.length < 7) f.push('');
    if (es) f[4] = f[4].replace(/\p{L}+/gu, n => names.get(n) || n);
    if (base?.has(id)) f[6] = `${f[6].trim().replace(/;$/, '')}${f[6].trim() ? '; ' : ''}base=${base.get(id)}`;
    return side(f.join('|'), es);
  };
  return [...HEAD.split('\n').map(l => side(l, es)), ...(base ? ['status 2027-02-24'] : []), ...TASKS.split('\n').map(line)].join('\n') + '\n';
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rplan-shots-')), env = { ...process.env, RPLAN_HOME: path.join(tmp, 'home') };
const rplan = (...a) => execFileSync(exe, a, { env, encoding: 'utf8' });
const plans = {};
for (const lang of ['en', 'es']) {
  const dir = path.join(tmp, lang), file = path.join(dir, lang === 'es' ? 'Biblioteca Ribera.plan' : 'Riverside Library.plan'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, planText(lang === 'es')); rplan('baseline', file);
  const base = new Map([...fs.readFileSync(file, 'utf8').matchAll(/task (\d+) .*?base=([^;\s]+)/g)].map(m => [+m[1], m[2]]));
  fs.writeFileSync(file, planText(lang === 'es', base)); fs.rmSync(path.join(dir, '.rplan-history'), { recursive: true, force: true });
  plans[lang] = { file, text: fs.readFileSync(file, 'utf8') };
}
if (plan) { console.log(plans.en.text + '\n' + plans.es.text + rplan('show', plans.en.file)); process.exit(0); }

// ---------- rplan and the browser ----------
const sleep = ms => new Promise(r => setTimeout(r, ms)), procs = [];
process.on('exit', () => { for (const p of procs) try { p.kill(); } catch (e) {} });
async function waitFor(fn, what, ms = 8000) {
  const t = Date.now(); let last;
  for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } if (Date.now() - t > ms) throw new Error(`timed out waiting for ${what}${last ? ` (${last.message})` : ''}`); await sleep(50); }
}
async function start(file, port) {
  const p = spawn(exe, ['ui', file, '--no-open', '--port', String(port)], { env }); procs.push(p); let said = ''; p.stdout.on('data', d => said += d);
  const url = await waitFor(() => said.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0], 'rplan to start');
  if (!live) return url;
  const up = new URL(url), first = await fetch(url), token = (await first.text()).match(/name="rplan-token" content="([^"]+)"/)[1], csp = first.headers.get('content-security-policy'), ui = path.join(root, 'src/ui');
  const srv = http.createServer((q, a) => {
    const at = q.url.split('?')[0], asset = at.match(/^\/ui\/([\w-]+\.(css|js))$/);
    if (at === '/') { a.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': csp }); return a.end(fs.readFileSync(path.join(ui, 'index.html'), 'utf8').replace('__RPLAN_TOKEN__', token)); }
    if (asset) { const f = path.join(ui, asset[1]); a.writeHead(fs.existsSync(f) ? 200 : 404, { 'Content-Type': asset[2] === 'js' ? 'text/javascript' : 'text/css' }); return a.end(fs.existsSync(f) ? fs.readFileSync(f) : ''); }
    const headers = { ...q.headers, host: up.host }; delete headers.origin; delete headers.referer;
    q.pipe(http.request({ host: up.hostname, port: up.port, path: q.url, method: q.method, headers }, r => { a.writeHead(r.statusCode, r.headers); r.pipe(a); }).on('error', () => a.destroy()));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${srv.address().port}/`;
}
const urls = { en: await start(plans.en.file, 7970), es: await start(plans.es.file, 7990) };
const dport = 9950 + Math.floor(Math.random() * 40);
procs.push(spawn(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', ...(process.env.CI ? ['--no-sandbox'] : []), `--remote-debugging-port=${dport}`, `--user-data-dir=${path.join(tmp, 'profile')}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' }));
const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${dport}/json/list`)).json()).find(t => t.type === 'page'), 'the browser', 45000);
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((y, n) => { ws.onopen = y; ws.onerror = n; });
let seq = 0; const pending = new Map();
ws.onmessage = m => { const j = JSON.parse(m.data); pending.get(j.id)?.(j); pending.delete(j.id); };
const cdp = (method, params = {}) => new Promise((y, n) => { const id = ++seq; pending.set(id, j => j.error ? n(new Error(`${method}: ${j.error.message}`)) : y(j.result)); ws.send(JSON.stringify({ id, method, params })); });
const js = async expression => { const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const mouse = (type, x, y) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
await cdp('Page.enable'); await cdp('Runtime.enable');
let once = null, agent = null;
/** Opens the app as someone would find it: this language, theme, size and settings, on the plan's own day. */
async function open(lang, theme, { width = 1440, height = 860, scale = 2, set = {} } = {}) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 700 });
  // Dates and numbers follow the country of the browser: the same ones on every machine.
  await cdp('Emulation.setUserAgentOverride', { userAgent: agent ??= await js('navigator.userAgent'), acceptLanguage: lang === 'es' ? 'es-MX' : 'en-US' });
  if (once) await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: once });
  const keep = { lang, theme, view: 'gantt', insp: '0', ...set };
  once = (await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.port) { localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(keep)})) localStorage.setItem('rplan.' + k, v);
    const R = Date, gap = new R(${JSON.stringify(TODAY)}) - new R(); globalThis.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + gap); } static now() { return R.now() + gap; } }; }` })).identifier;
  await cdp('Page.navigate', { url: 'about:blank' }); await cdp('Page.navigate', { url: urls[lang] });
  await waitFor(() => js('typeof D !== "undefined" && !!D && document.querySelector("#main").childElementCount > 0 && document.readyState === "complete"'), 'the app');
  if (await js('D.text') !== plans[lang].text && await js('D.tasks.length') !== 27) throw new Error('another plan is open');
  await js('document.fonts.ready.then(() => 1)'); await sleep(250);
}
/** Everything that is still loading, moving or asking the engine has finished. */
const settle = async (ms = 350) => { await waitFor(() => js('(async () => { await (typeof chain !== "undefined" ? chain : 0); return !document.querySelector("[aria-busy=true]"); })()'), 'the app to settle'); await sleep(ms); };
const box = (sel, pad = 0) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.max(0, r.x - ${pad}), y: Math.max(0, r.y - ${pad}), width: Math.min(innerWidth, r.width + ${2 * pad}), height: Math.min(innerHeight, r.height + ${2 * pad}) }; })()`);
const NEEDS = c => `(REG.commands.some?.(x => x.id === ${JSON.stringify(c)}) || REG.commands.has?.(${JSON.stringify(c)}))`;
const needs = async (what, test) => { if (!await js(`!!(${test})`).catch(() => false)) throw Object.assign(new Error(`this rplan has no ${what}`), { missing: true }); };
/** The picture as it is on screen, or part of it, as WebP made by the browser itself. */
async function save(name, { clip, quality = 0.76, small } = {}) {
  await js('document.activeElement?.blur()'); await sleep(60);
  const png = (await cdp('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) })).data;
  fs.mkdirSync(out, { recursive: true });
  for (const [f, part] of [[name, 1], ...(small ? [[name + '-small', 0.5]] : [])]) {
    const data = await toWebp(png, quality, part); fs.writeFileSync(path.join(out, f + '.webp'), data);
    console.log(`  ${f}.webp  ${Math.round(data.length / 1000)} KB`);
  }
}
async function toWebp(png, quality, part) {
  // The app's policy allows data: images, so the page that is open can do it.
  return Buffer.from(await js(`(async () => { const i = new Image(); i.src = 'data:image/png;base64,${png}'; await i.decode(); const c = document.createElement('canvas'); c.width = i.width * ${part}; c.height = i.height * ${part}; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, c.width, c.height); return c.toDataURL('image/webp', ${quality}).split(',')[1]; })()`), 'base64');
}

// ---------- the pictures ----------
const PHONE = { width: 390, height: 780 };
/** What came in from someone else, for the import. */
const TABLE = es => es ? `Tarea;Duración;Inicio;Fin;Predecesoras;Responsable;% completado
Demolición;4 días;11/02/2027;16/02/2027;;Mateo;100%
Cableado;8 días;17/02/2027;26/02/2027;1;Tomás;50%
Ductos de ventilación;10 días;17/02/2027;02/03/2027;1;Elena;50%
Muros y techo;8 días;03/03/2027;12/03/2027;2,3;Mateo;0%
Pintura;5 días;15/03/2027;19/03/2027;4;Elena;0%
Entrega de obra;0 días;19/03/2027;19/03/2027;5;;0%` : `Task Name,Duration,Start,Finish,Predecessors,Assigned To,% Complete
Demolition,4 days,02/11/2027,02/16/2027,,Marcus,100%
Wiring,8 days,02/17/2027,02/26/2027,1,Theo,50%
Ventilation ducts,10 days,02/17/2027,03/02/2027,1,Elena,50%
Walls and ceiling,8 days,03/03/2027,03/12/2027,"2,3",Marcus,0%
Painting,5 days,03/15/2027,03/19/2027,4,Elena,0%
Handover,0 days,03/19/2027,03/19/2027,5,,0%`;
const dialog = async name => { await settle(600); await js('document.querySelector("#dlg").style.borderRadius = 0'); await save(name, { clip: await box('#dlg') }); };
const SHOTS = {
  // The first thing people see: the whole window. The small one is for ordinary screens.
  gantt: async (l, t) => { await open(l, t, { width: 1360, height: 800 }); await js('fit()'); await settle(); await save(`gantt-${l}-${t}`, { small: true }); },
  phone: async (l, t) => { await open(l, t, { ...PHONE, set: { view: 'overview' } }); await settle(1200); await save(`phone-${l}-${t}`); },
  overview: async (l, t) => { await open(l, t, { width: 1200, height: 760, set: { view: 'overview' } }); await settle(1500); await save(`overview-${l}-${t}`); },
  people: async (l, t) => { await open(l, t, { width: 1200, height: 660, set: { peopleMode: 'planner' } }); await js(`setView('resources'); fit()`); await settle(500); await save(`people-${l}-${t}`); },
  board: async (l, t) => { await open(l, t, { width: 1200, height: 700, set: { view: 'board' } }); await settle(500); await save(`board-${l}-${t}`); },
  why: async (l, t) => {
    await open(l, t, { width: 1360, height: 1000, set: { insp: '1' } }); await needs('“Why this date”', NEEDS('why'));
    await js(`act('why:12')`); await waitFor(() => js('document.querySelectorAll("#why li, #why ol > *").length > 0 || /\\d/.test(document.querySelector("#why").innerText)'), 'the reason'); await settle(700);
    await js(`document.querySelector('#why').closest('section, details, .sec').scrollIntoView({ block: 'center' })`); await sleep(100);
    await save(`why-${l}-${t}`, { clip: await js(`(() => { const r = document.querySelector('#why').closest('section, details, .sec').getBoundingClientRect(); return { x: r.x, y: Math.max(r.y, 0), width: r.width, height: Math.min(r.height, innerHeight - r.y) }; })()`) });
  },
  risk: async (l, t) => { await open(l, t, { width: 1200, height: 900 }); await needs('risk simulation', NEEDS('risk')); await js(`openDialog('risk')`); await waitFor(() => js('/2.?000/.test(document.querySelector("#dlg").innerText)'), 'the simulation', 20000); await dialog(`risk-${l}-${t}`); },
  leveling: async (l, t) => { await open(l, t, { width: 1200, height: 900 }); await needs('leveling preview', NEEDS('fixes')); await js(`openDialog('leveling')`); await settle(1500); await dialog(`leveling-${l}-${t}`); },
  compare: async (l, t) => {
    await open(l, t, { width: 1200, height: 900 }); await needs('scenarios', NEEDS('scenarios'));
    const name = l === 'es' ? 'Dos pintores' : 'Two painters';
    await js(`(async () => { const text = D.text.replace(/(task 12 \\| [^|]+\\| )5d( \\| 11 \\| )Elena/, '$13d$2Elena, ' + D.resources[1].name); if (text === D.text) throw new Error('nothing to compare');
      await api('POST', '/api/scenarios/delete?name=${encodeURIComponent(name)}'); const j = await api('POST', '/api/scenarios?name=${encodeURIComponent(name)}', text); if (!j.ok) throw new Error(j.error); openDialog('compare', { a: 'current', b: 'scenario:${name}' }); })()`);
    await settle(1500); await dialog(`compare-${l}-${t}`);
  },
  import: async (l, t) => { await open(l, t, { width: 1200, height: 900 }); await needs('import with a preview', 'typeof importFiles === "function"'); await js(`importFiles([new File([${JSON.stringify(TABLE(l === 'es'))}], '${l === 'es' ? 'Plan del contratista.csv' : 'Contractor plan.csv'}')])`); await settle(1500); await dialog(`import-${l}-${t}`); },
  report: async (l, t) => { await open(l, t, { width: 1200, height: 900 }); await needs('reports with a conclusion', 'typeof repBuild === "function"'); await js(`openReport('summary')`); await settle(1500); await save(`report-${l}-${t}`); },
  // The card of a shared link: 1200 x 630, from the picture of the Gantt.
  og: async (l, t) => {
    if (t === 'dark') return;
    const img = fs.readFileSync(path.join(out, `gantt-${l}-light.webp`)).toString('base64'), icon = fs.readFileSync(path.join(root, 'assets/rplan.svg')).toString('base64');
    const html = `<meta charset="utf-8"><style>body{margin:0;width:1200px;height:630px;overflow:hidden;background:#0C3A43;color:#fff;font-family:"Segoe UI Variable Display","Segoe UI",-apple-system,system-ui,sans-serif;position:relative}h1{position:absolute;left:64px;top:112px;margin:0;font-size:58px;line-height:1;font-weight:650;letter-spacing:-.035em}p{position:absolute;left:64px;top:44px;margin:0;font-size:28px;font-weight:650;display:flex;gap:14px;align-items:center}p img{width:40px;border-radius:9px;outline:1px solid #ffffff40}span{position:absolute;right:64px;top:50px;font-size:24px;color:#BFD3D7}.w{position:absolute;left:64px;top:214px;width:1136px;border-radius:10px 0 0 0}</style><p><img src="data:image/svg+xml;base64,${icon}">rplan</p><span>${l === 'es' ? 'Gratis en tu navegador' : 'Free in your browser'}</span><h1>${l === 'es' ? 'Entiende cada fecha de tu proyecto.' : 'Understand every date in your project.'}</h1><img class="w" src="data:image/webp;base64,${img}">`;
    const f = path.join(tmp, 'og.html'); fs.writeFileSync(f, html);
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false }); await cdp('Page.navigate', { url: 'file:///' + f.replaceAll('\\', '/') }); await sleep(600);
    const jpg = Buffer.from((await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 88 })).data, 'base64'); fs.writeFileSync(path.join(out, `og-${l}.jpg`), jpg); console.log(`  og-${l}.jpg  ${Math.round(jpg.length / 1000)} KB`);
  },
};

let missing = 0;
for (const [name, make] of Object.entries(SHOTS).filter(([n]) => !only || only.includes(n))) {
  for (const l of ['en', 'es']) for (const t of ['light', 'dark']) {
    try { await make(l, t); } catch (e) { missing++; console.log(`  ${name}-${l}-${t}: NOT made: ${e.message}`); if (e.missing) break; }
  }
}
await cdp('Browser.close').catch(() => {}); ws.close();
for (const p of procs) p.kill();
await sleep(500);
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) {} // the browser can take a while to let go
process.exit(missing ? 1 : 0);
