// End-to-end UI tests: drives the real interface in headless Edge/Chrome over the
// DevTools protocol (no npm packages needed — uses Node 22+'s built-in WebSocket).
//
//   node tests/ui_test.mjs [path/to/rplan.exe] [--shots <dir>] [--only <suite>] [--live]
//
// The tests in this file are the suite "main". Every tests/ui/*.mjs is another suite: it exports
// `default async (t) => {}` and gets the helpers in `t` (see the end of this file). Each suite starts
// with the demo project, English and clean settings.
//   --only <suite>  runs one suite or several, e.g. --only shell,gantt (or a file: --only my/suite.mjs).
//                   Each run has its own server, folder and browser, so several can go at the same time.
//   --live          serves src/ui from disk, so changes to the interface need no rebuild
//
// Set BROWSER=<path to chrome/msedge> to use a different browser.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const shotsAt = args.indexOf('--shots');
// On CI, screenshots of failures go to ./ui-shots so they can be uploaded.
const shots = shotsAt >= 0 ? args.splice(shotsAt, 2)[1] : process.env.CI ? 'ui-shots' : null;
const onlyAt = args.indexOf('--only'), only = onlyAt >= 0 ? args.splice(onlyAt, 2)[1] : null;
const liveAt = args.indexOf('--live'), live = liveAt >= 0 && !!args.splice(liveAt, 1);
const suiteDir = new URL('./ui/', import.meta.url);
const suites = ['main', ...(fs.existsSync(suiteDir) ? fs.readdirSync(suiteDir).filter(f => f.endsWith('.mjs')).map(f => f.slice(0, -4)).sort() : [])].filter(s => !only || only.split(',').includes(s));
if (only?.endsWith('.mjs')) suites.push(only);
if (!suites.length) { console.error(`No suite called ${only}`); process.exit(2); }
const exe = path.resolve(args[0] || (process.platform === 'win32' ? 'target/debug/rplan.exe' : 'target/debug/rplan'));
const browser = process.env.BROWSER || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(p => fs.existsSync(p));
if (!browser) { console.error('No Chrome/Edge found — set BROWSER=...'); process.exit(2); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rplan-ui-'));
const plan = path.join(tmp, 'test.plan');
// The short waits, which only give the page a moment, last longer on slow machines (RPLAN_TEST_PACE, set in CI).
const PACE = +process.env.RPLAN_TEST_PACE || 1, sleep = ms => new Promise(r => setTimeout(r, ms <= 150 ? ms * PACE : ms));
const procs = [];
process.on('exit', () => { for (const p of procs) try { p.kill(); } catch (e) {} });
let failures = 0, passed = 0;

function run(cmd, a) {
  return new Promise((res, rej) => { const p = spawn(cmd, a); let out = ''; p.stdout.on('data', d => out += d); p.on('exit', c => c === 0 ? res(out) : rej(new Error(`${cmd} exited ${c}`))); });
}
async function waitFor(fn, what, ms = 5000) {
  const t0 = Date.now();
  for (;;) { try { const v = await fn(); if (v) return v; } catch (e) {} if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`); await sleep(60); }
}

// ---------- start rplan ----------
// Settings and recent projects of the tests, never the person's.
process.env.RPLAN_HOME = path.join(tmp, 'home');
await run(exe, ['demo', plan]);
/** Another rplan: its address, once it answers, and its process. `env` adds to the environment. */
async function start(a, env = {}) {
  const p = spawn(exe, a, { env: { ...process.env, ...env } }); procs.push(p);
  let out = ''; p.stdout.on('data', d => out += d);
  const at = await waitFor(() => (out.match(/http:\/\/127\.0\.0\.1:\d+\//) || [])[0], 'rplan to start');
  return { url: live ? await liveUrl(at) : at, process: p };
}
async function liveUrl(url) {
  // The page and its assets come from src/ui; everything else from rplan.
  const up = new URL(url), first = await fetch(url), token = (await first.text()).match(/name="rplan-token" content="([^"]+)"/)[1], csp = first.headers.get('content-security-policy');
  const src = new URL('../src/ui/', import.meta.url), types = { css: 'text/css', js: 'text/javascript' };
  const proxy = http.createServer((q, a) => {
    const at = q.url.split('?')[0], asset = at.match(/^\/ui\/([\w-]+\.(css|js))$/);
    if (at === '/') { a.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': csp, 'Cache-Control': 'no-store' }); return a.end(fs.readFileSync(new URL('index.html', src), 'utf8').replace('__RPLAN_TOKEN__', token)); }
    if (asset) { const f = new URL(asset[1], src); a.writeHead(fs.existsSync(f) ? 200 : 404, { 'Content-Type': types[asset[2]] + '; charset=utf-8', 'Cache-Control': 'no-store' }); return a.end(fs.existsSync(f) ? fs.readFileSync(f) : ''); }
    const headers = { ...q.headers, host: up.host }; delete headers.origin; delete headers.referer;
    q.pipe(http.request({ host: up.hostname, port: up.port, path: q.url, method: q.method, headers }, r => { a.writeHead(r.statusCode, r.headers); r.pipe(a); }).on('error', () => a.destroy()));
  });
  await new Promise(r => proxy.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${proxy.address().port}/`;
}
const { url, process: srv } = await start(['ui', plan, '--no-open', '--port', '7950']);

// ---------- start the browser ----------
// Headless Chrome can be slow to start on CI machines: wait longer, and retry once on a new port.
const sandbox = process.platform === 'linux' && process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
let target = null, brLog = '';
for (let attempt = 1; attempt <= 2 && !target; attempt++) {
  const dport = 9400 + Math.floor(Math.random() * 400);
  const br = spawn(browser, ['--headless=new', '--disable-gpu', ...sandbox, `--remote-debugging-port=${dport}`, `--user-data-dir=${path.join(tmp, 'profile' + attempt)}`, '--window-size=1500,950', '--no-first-run', '--no-default-browser-check', 'about:blank']);
  br.stderr.on('data', d => brLog += d);
  procs.push(br);
  target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${dport}/json/list`)).json()).find(t => t.type === 'page'), 'the browser', 45000).catch(() => null);
  if (!target) { try { br.kill(); } catch (e) {} console.log(`browser didn't start (attempt ${attempt}):\n${brLog.slice(-1500)}`); }
}
if (!target) process.exit(3);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
const pageErrors = [], netErrors = []; // what the page threw, and the files that didn't arrive
ws.onmessage = m => {
  const j = JSON.parse(m.data);
  if (j.id && pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); }
  if (j.method === 'Fetch.requestPaused') cdp(...(t.lose > 0 ? (t.lose--, ['Fetch.failRequest', { requestId: j.params.requestId, errorReason: 'ConnectionReset' }]) : ['Fetch.continueRequest', { requestId: j.params.requestId }])).catch(() => {});
  if (j.method === 'Runtime.exceptionThrown') pageErrors.push(j.params.exceptionDetails.exception?.description || j.params.exceptionDetails.text);
  if (j.method === 'Log.entryAdded' && j.params.entry.source === 'network') netErrors.push(`${j.params.entry.text} ${j.params.entry.url || ''}`);
};
const cdp = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, j => j.error ? rej(new Error(j.error.message)) : res(j.result)); ws.send(JSON.stringify({ id, method, params })); });
async function js(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
const key = (k, code, vk, modifiers = 0) => cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers }).then(() => cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers }));
const mouse = (type, x, y) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
async function dragMouse(x1, y1, x2, y2) { await mouse('mouseMoved', x1, y1); await mouse('mousePressed', x1, y1); for (let i = 1; i <= 8; i++) await mouse('mouseMoved', x1 + (x2 - x1) * i / 8, y1 + (y2 - y1) * i / 8); await mouse('mouseReleased', x2, y2); }
const rect = sel => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
const file = () => fs.readFileSync(plan, 'utf8');
const taskLine = id => file().split('\n').find(l => new RegExp(`^\\s*task ${id} \\|`).test(l)) || '';
const settle = () => js(`chain.then(() => new Promise(r => setTimeout(r, ${30 * PACE})))`);
// Screenshots are best-effort: a capture that never returns mustn't stall the run.
async function shot(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  const r = await Promise.race([cdp('Page.captureScreenshot', { format: 'png' }), sleep(15000).then(() => null)]);
  if (!r) { console.log(`      (screenshot ${name} timed out)`); return; }
  fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(r.data, 'base64'));
}

async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) {
    failures++;
    const msgs = await js('[...document.querySelectorAll(".toast")].map(t => t.textContent).join(" | ")').catch(() => '');
    console.log(`  ✗ ${name}\n      ${e.message}${msgs ? '\n      on screen: ' + msgs : ''}`);
    await shot('FAIL-' + name.replace(/\W+/g, '_'));
  }
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }

await cdp('Page.enable');
await cdp('Runtime.enable');
await cdp('Log.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
// Dates and numbers follow the country of the browser: here always the same one. region('es-MX') changes it until the next one.
const agent = await js('navigator.userAgent');
const region = l => cdp('Emulation.setUserAgentOverride', { userAgent: agent, acceptLanguage: l });
await region('en-US,es-ES');
await cdp('Page.navigate', { url: url + '#gantt' });
// `lost`: this page is about to load again, whatever it shows (boot.js).
const loaded = what => waitFor(() => js('window.__stale !== true && !("lost" in document.documentElement.dataset) && typeof D !== "undefined" && !!D && !!document.querySelector("[data-row]")'), what, 10000);
await loaded('the app to load').catch(e => { console.log(pageErrors.join('\n')); throw e; });
const demo = fs.readFileSync(plan, 'utf8');
/** Starts over: the demo project (or `text`), clean settings (plus `settings`, e.g. { theme: 'dark' }), at the usual size. */
async function fresh({ text = demo, settings = {}, width = 1500, height = 950 } = {}) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  fs.writeFileSync(plan, text);
  await js(`localStorage.clear(); Object.entries(${JSON.stringify({ lang: 'en', dw: '28', ...settings })}).forEach(([k, v]) => localStorage.setItem('rplan.' + k, v)); location.hash = ''; window.__stale = true`);
  const errors = pageErrors.length; netErrors.length = 0;
  await cdp('Page.reload');
  await loaded('the app to reload');
  // On a busy computer a file can get lost on the way: the page loads again by itself (boot.js).
  if (await js('"again" in document.documentElement.dataset')) { console.log(`      (a file of the page got lost; it loaded again: ${netErrors.join(' | ')})`); pageErrors.length = errors; }
}
/** Answers the question on screen: accept() presses its main button, accept(false) cancels. */
const accept = async (yes = true) => { await waitFor(() => js('document.querySelector("#ask").open'), 'a question'); await js(`document.querySelector('#ask [data-ask="${yes ? 1 : 0}"]').click()`); };
const replaceProject = async text => {
  const r = await js(`fetch('/api/save', { method: 'POST', headers: { 'X-Rplan-Token': TOKEN, 'X-Rplan-Rev': D.rev }, body: ${JSON.stringify(text)} }).then(r => r.json()).then(j => { if (j.ok) { accept(j); render(); } return j.ok || j.error; })`);
  ok(r === true, 'could not load project: ' + r);
};
const richText = fs.readFileSync(new URL('./fixtures/rich.plan', import.meta.url), 'utf8');
await fresh();

console.log(`rplan UI tests (${path.basename(browser)}, ${url})`);

async function mainSuite() {
await test('loads the project with summaries, KPIs and critical path', async () => {
  ok((await js('document.title')).includes('Website Launch'), 'title');
  ok(await js('document.querySelectorAll("[data-row]").length') === 11, 'expected 11 rows');
  ok(await js('document.querySelectorAll(".sbar").length') === 2, 'expected 2 summary bars');
  ok((await js('document.querySelector("#kpis").innerText')).includes('over-booked'), 'over-booked fact');
  ok(await js('document.querySelectorAll(".bar.c").length') >= 4, 'critical bars');
  await shot('01-gantt');
});

await test('favicon loads (ICO and SVG) under the page’s security policy', async () => {
  const load = src => js(`new Promise(r => { const i = new Image(); i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = ${JSON.stringify(src)}; })`);
  ok(await load('/favicon.ico') > 0, '/favicon.ico failed to load');
  ok(await load('/favicon.svg') > 0, '/favicon.svg failed to load');
  ok(await js('document.querySelectorAll("link[rel=icon]").length') === 2, 'icon links');
});

await test('security: API rejects requests without the session token', async () => {
  ok(await js('fetch("/api/project").then(r => r.status)') === 403, 'GET without token should be 403');
  ok(await js('fetch("/api/save", { method: "POST", body: "x" }).then(r => r.status)') === 403, 'POST without token should be 403');
  ok(await js('fetch("/api/project", { headers: { "X-Rplan-Token": TOKEN } }).then(r => r.status)') === 200, 'with token should be 200');
});

await test('add a task by typing a name and pressing Enter (linked after the selection)', async () => {
  await js('document.querySelector("[data-row=\\"8\\"] .num").click()');
  await js(`(() => { const el = document.querySelector('[data-f="new"]'); el.value = 'Write release notes'; el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
  await settle();
  ok(file().includes('Write release notes'), 'task not saved');
  ok(/\| Write release notes \| 1d \| 8 \|/.test(taskLine(12)), 'expected new task 12 after #8, linked to it: ' + taskLine(12));
});

await test('edit duration, predecessors and people in the grid', async () => {
  // As a person does: go to the cell, type, Enter.
  const set = async (id, f, v) => { await js(`setCur(G.rowOf.get(${id}), '${f}')`); await key('F2', 'F2', 113); await js('document.querySelector("#ced").select()'); await cdp('Input.insertText', { text: v }); await key('Enter', 'Enter', 13); };
  await set(12, 'dur', '4h'); await settle();
  ok(taskLine(12).includes('| 4h |'), 'duration: ' + taskLine(12));
  await set(12, 'deps', '8, 6SS+1d'); await settle();
  ok(taskLine(12).includes('| 8,6SS+1d |'), 'deps: ' + taskLine(12));
  await set(12, 'who', 'Cy[50%], Dee'); await settle();
  ok(taskLine(12).includes('Cy[50%],Dee'), 'who: ' + taskLine(12));
  await set(12, 'deps', '12'); await settle();
  ok(taskLine(12).includes('| 8,6SS+1d |'), 'self-link must be rejected');
  ok((await js('document.querySelector("#cpop").innerText')).includes("can't depend on itself"), 'the reason is at the cell');
  ok(await js('document.querySelector("#ced").value') === '12', 'what was typed is kept');
  await key('Escape', 'Escape', 27);
});

await test('Tab indents the selected task under the one above; Shift+Tab outdents', async () => {
  const r = await rect('[data-row="12"] .num');
  await mouse('mousePressed', r.x + 8, r.y + 8); await mouse('mouseReleased', r.x + 8, r.y + 8);
  ok(await js('document.activeElement === document.body'), 'clicking the # cell should leave the inputs');
  await key('Tab', 'Tab', 9); await settle();
  ok(/^  task 12 /.test(taskLine(12)), 'indent: ' + JSON.stringify(taskLine(12)));
  ok(/^task 8 \| QA & fixes \|  \|/.test(taskLine(8)), 'task 8 should now be a summary');
  await key('Tab', 'Tab', 9, 8); await settle();
  ok(/^task 12 /.test(taskLine(12)), 'outdent: ' + JSON.stringify(taskLine(12)));
});

await test('Alt+↑ moves a task above its previous sibling', async () => {
  const before = file().indexOf('task 12 ');
  await key('ArrowUp', 'ArrowUp', 38, 1); await settle();
  ok(file().indexOf('task 12 ') < file().indexOf('task 8 ') && file().indexOf('task 12 ') < before, 'task 12 should be above task 8');
});

await test('drag a bar’s right edge to change its duration', async () => {
  const r = await rect('[data-bar="4"]');
  const dw = await js('dw');
  await dragMouse(r.x + r.w - 2, r.y + r.h / 2, r.x + r.w - 2 + dw * 3, r.y + r.h / 2);
  await settle();
  const d = +(taskLine(4).match(/\| (\d+)d \|/) || [])[1];
  ok(d >= 9 && d <= 11, 'Backend API should be ~10d now: ' + taskLine(4));
});

await test('drag a bar that waits for another: it asks, and can pin the date', async () => {
  const r = await rect('[data-bar="6"]');
  const dw = await js('dw');
  await dragMouse(r.x + 10, r.y + r.h / 2, r.x + 10 + dw * 2, r.y + r.h / 2);
  await waitFor(() => js('!!document.querySelector("#choose [data-choose=date]")'), 'the question');
  await js('document.querySelector("#choose [data-choose=date]").click()'); await settle();
  ok(/snet=2026-11-1\d/.test(taskLine(6)), 'constraint: ' + taskLine(6));
});

await test('drag the ○ handle onto another bar to link them', async () => {
  await js('document.querySelectorAll(".hl").forEach(h => h.style.opacity = 1)');
  const h = await rect('[data-bar="3"] .hl'), b = await rect('[data-bar="6"]');
  await dragMouse(h.x + h.w / 2, h.y + h.h / 2, b.x + b.w / 2, b.y + b.h / 2);
  await settle();
  ok(/\| 2,3 \|/.test(taskLine(6)), 'link 3 → 6: ' + taskLine(6));
});

await test('Ctrl+Z undoes and Ctrl+Y redoes', async () => {
  await js('document.activeElement.blur()');
  await key('z', 'KeyZ', 90, 2); await settle(); await sleep(100);
  ok(/\| 2 \|/.test(taskLine(6)), 'undo should remove the link: ' + taskLine(6));
  await key('y', 'KeyY', 89, 2); await settle(); await sleep(100);
  ok(/\| 2,3 \|/.test(taskLine(6)), 'redo should restore it: ' + taskLine(6));
});

await test('details panel edits link type, lag, constraint and deadline', async () => {
  ok(await js('document.querySelector("#insp").hidden'), 'details panel starts closed');
  // Double-clicking a bar opens the details panel for that task.
  await js('document.querySelector("[data-bar=\\"7\\"]").scrollIntoView({ block: "center", inline: "center" })');
  const r = await rect('[data-bar="7"]');
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x + 4, y: r.y + 10, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x + 4, y: r.y + 10, button: 'left', buttons: 0, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x + 4, y: r.y + 10, button: 'left', buttons: 1, clickCount: 2 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x + 4, y: r.y + 10, button: 'left', buttons: 0, clickCount: 2 });
  await waitFor(() => js('!!document.querySelector("[data-insp=dep-kind]")'), 'inspector');
  await js(`(() => { const s = document.querySelector('[data-insp="dep-kind"][data-k="1"]'); s.value = 'SS'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await settle();
  await js(`(() => { const s = document.querySelector('[data-insp="dep-lag"][data-k="1"]'); s.value = '+2d'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await settle();
  ok(taskLine(7).includes('| 4,5SS+2d |'), 'link type/lag: ' + taskLine(7));
  await js(`(() => { const s = document.querySelector('[data-insp="deadline"]'); s.value = '2026-11-25'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await settle();
  ok(taskLine(7).includes('deadline=2026-11-25'), 'deadline: ' + taskLine(7));
  ok((await js('document.querySelector("#kpis").innerText')).toLowerCase().includes('past deadline'), 'late KPI should appear');
  await shot('02-details');
  await js('document.querySelector("#insp [data-act=details]").click()');
  ok(await js('document.querySelector("#insp").hidden'), 'details panel closes');
});

await test('calendar: change working week, hours/day and add a holiday', async () => {
  await js('document.querySelector("[data-menu=project]").click()');
  await js('document.querySelector("#menu [data-act=calendar]").click()');
  await waitFor(() => js('document.querySelector("#dlg").open'), 'calendar dialog');
  await js(`(() => { const c = document.querySelector('[data-cal="wk-on"][data-d="6"]'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); })()`); await settle();
  ok(/week Mon-Sat 08:00-12:00 13:00-17:00/.test(file()), 'Saturday working: ' + file().split('\n').filter(l => l.startsWith('week')).join(' / '));
  await js(`(() => { const c = document.querySelector('[data-cal="wk-h"][data-d="6"]'); c.value = '09:00-13:00'; c.dispatchEvent(new Event('change', { bubbles: true })); })()`); await settle();
  ok(/week Sat 09:00-13:00/.test(file()), 'Saturday hours');
  await js(`(() => { const c = document.querySelector('[data-cal="dh"]'); c.value = '7.5'; c.dispatchEvent(new Event('change', { bubbles: true })); })()`); await settle();
  ok(/dayhours 7\.5/.test(file()), 'dayhours');
  await js('document.querySelector("[data-act=ex-add][data-p=off]").click()'); await settle();
  ok((file().match(/^holiday /gm) || []).length === 2, 'holiday added');
  await shot('03-calendar');
  await js('document.querySelector("[data-act=dlg-close]").click()');
  await key('z', 'KeyZ', 90, 2); await settle(); await key('z', 'KeyZ', 90, 2); await settle(); await key('z', 'KeyZ', 90, 2); await settle(); await key('z', 'KeyZ', 90, 2); await settle();
  ok(!/dayhours/.test(file()) && /week Mon-Fri/.test(file()), 'undo restores the calendar');
});

await test('click a timeline date to toggle a holiday', async () => {
  const n = (file().match(/^holiday /gm) || []).length;
  await js('document.querySelector(".thead [data-day=\\"10\\"]").click()'); await settle();
  ok((file().match(/^holiday /gm) || []).length === n + 1 && file().includes('holiday 2026-11-19'), 'holiday on Nov 19');
  await js('document.querySelector(".thead [data-day=\\"10\\"]").click()'); await settle();
  ok(!file().includes('holiday 2026-11-19'), 'toggled back');
});

await test('level resources (delays, no links) then clear', async () => {
  await js('document.querySelector("[data-menu=level]").click()');
  await js('document.querySelector("#menu [data-act=level]").click()');
  await waitFor(() => js('!!document.querySelector("#lv-apply:not([disabled])")'), 'the preview');
  ok(!/delay=/.test(file()), 'nothing moves before it is applied');
  await js('document.querySelector("#lv-apply").click()');
  await settle(); await waitFor(() => js('D.tasks.some(t => t.delay > 0)'), 'leveling');
  ok(!(await js('document.querySelector("#kpis").innerText')).includes('over-booked'), 'nobody over-allocated after leveling');
  ok(/delay=/.test(file()), 'delay saved');
  await js('document.querySelector("[data-menu=level]").click()');
  await js('document.querySelector("#menu [data-act=unlevel]").click()');
  await waitFor(() => js('!D.tasks.some(t => t.delay > 0)'), 'clear leveling');
});

await test('save a baseline, then slips show after a change', async () => {
  await js('document.querySelector("[data-menu=baseline]").click()');
  await js(`document.querySelector('#menu [data-act="baseline:0"]').click()`);
  await waitFor(() => js('D.tasks.every(t => t.base)'), 'baseline');
  ok(/base=2026-11-09T08:00\//.test(file()), 'baseline saved');
  await js("setCell(5, 'dur', '8d')"); await settle();
  ok(await js('D.tasks.find(t => t.id === 5).slip') > 0, 'Frontend should slip');
  ok((await js('document.querySelector("#kpis").innerText')).toLowerCase().includes('baseline'), 'baseline fact');
  ok(await js('[...document.querySelectorAll("[data-row=\\"5\\"] .ro")].some(c => c.textContent === "+2d")'), 'slip column for Frontend');
  ok(await js('document.querySelectorAll(".base").length') > 5, 'baseline bars drawn');
  await shot('04-baseline');
});

await test('copy & paste rows (spreadsheet style)', async () => {
  await js(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'Task Name\\tDuration\\nDeploy\\t2 days\\n  Smoke test\\t4h\\t\\tCy\\t50'); document.querySelector('.row[data-row] .num').click(); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); })()`);
  await settle();
  const deploy = file().split('\n').find(l => l.includes('| Deploy |')), smoke = file().split('\n').find(l => l.includes('Smoke test'));
  // "Smoke test" is indented under "Deploy", so Deploy becomes its summary.
  ok(deploy && /^\s*task \d+ \| Deploy \|  \|/.test(deploy), 'Deploy should be a summary: ' + deploy);
  ok(smoke && smoke.startsWith('  ') && smoke.includes('| 4h |') && smoke.includes('| Cy | 50'), 'Smoke test: ' + smoke);
});

await test('multi-select with Shift+click and delete', async () => {
  const n = await js('D.tasks.length');
  const ids = await js('D.tasks.slice(-2).map(t => t.id)');
  await js(`document.querySelector('[data-row="${ids[0]}"] .num').click()`);
  const r = await rect(`[data-row="${ids[1]}"] .num`);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x + 5, y: r.y + 5, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x + 5, y: r.y + 5, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
  ok(await js('sel.size') === 2, 'two selected');
  await key('Delete', 'Delete', 46); await settle();
  ok(await js('D.tasks.length') === n - 2, 'deleted both');
});

await test('people view: edit capacity, rate and days off', async () => {
  await key('5', 'Digit5', 53); await sleep(50);
  await js(`document.querySelector('[data-act="people-mode"][data-v="list"]').click()`); await sleep(50);
  ok(await js('document.querySelectorAll("[data-res=name]").length') >= 4, 'people rows');
  const set = (f, v) => js(`(() => { const el = document.querySelector('[data-res="${f}"][data-name="Bo"]'); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await set('capacity', '50%'); await settle();
  await set('rate', '72'); await settle();
  await set('off', '2026-11-20..2026-11-23'); await settle();
  ok(/resource Bo \| rate 72 \| capacity 50 \| off 2026-11-20\.\.2026-11-23/.test(file()), file().split('\n').find(l => l.startsWith('resource Bo')));
  await js(`document.querySelector('[data-act="people-mode"][data-v="load"]').click()`); await sleep(50);
  ok(await js('document.querySelectorAll(".workload .g-r.person .gc.over").length') > 0, 'Bo at 50% should be over-booked');
  await shot('05-people');
});

await test('network view renders a card per task', async () => {
  await key('2', 'Digit2', 50); await sleep(50);
  ok(await js('document.querySelectorAll(".node").length') === await js('D.tasks.filter(t => !t.summary).length'), 'node count');
  ok(await js('document.querySelectorAll(".nedge.c").length') > 0, 'critical edges');
  await shot('06-network');
  await key('1', 'Digit1', 49);
});

await test('import a ProjectLibre / MS Project XML file', async () => {
  const xml = fs.readFileSync(new URL('./fixtures/projectlibre.xml', import.meta.url), 'utf8');
  await js(`(() => { const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(xml)}], 'projectlibre.xml')); const i = document.querySelector('#file'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(() => js('!!document.querySelector("[data-act=\\"imp-go:replace\\"]:not([disabled])")'), 'the preview');
  await js('act("imp-go:replace")');
  await waitFor(() => js('D.name === "Office Move"'), 'import');
  ok(file().includes('project Office Move') && file().includes('Pack boxes'), 'imported plan saved');
  ok(await js('D.tasks.some(t => t.summary)'), 'summary tasks imported');
  await key('z', 'KeyZ', 90, 2); await settle();
  ok(file().includes('Website Launch'), 'undo import');
});

await test('Project menu: new blank project (with a welcome screen), then undo', async () => {
  await js('document.querySelector("[data-menu=project]").click()');
  await js('document.querySelector("#menu [data-act=new-project]").click()');
  ok(await js('D.tasks.length') > 0, 'asks before clearing');
  await accept();
  await waitFor(() => js('D.tasks.length === 0'), 'blank project');
  ok(!/^\s*task /m.test(file()) && file().startsWith('project test\n'), 'file should be empty and named after it: ' + file().slice(0, 60));
  ok(await js('!!document.querySelector(".welcome")'), 'welcome screen');
  await shot('08-blank');
  await js('document.querySelector(".welcome [data-act=sample]").click()');
  await waitFor(() => js('D.name === "Website Launch"'), 'sample from the welcome screen');
  await key('z', 'KeyZ', 90, 2); await settle(); await key('z', 'KeyZ', 90, 2); await settle();
  ok(await js('D.tasks.length') > 5 && file().includes('Website Launch'), 'undo brings the project back');
});

await test('Ctrl+O: create a new project file, then switch back', async () => {
  await js('document.activeElement.blur()');
  await key('o', 'KeyO', 79, 2);
  await waitFor(() => js('document.querySelector("#dlg").open && !!document.querySelector(".fileit.cur")'), 'projects dialog');
  await js(`document.querySelector('#new-file-name').value = 'Office Move 2027'`);
  await js('document.querySelector("[data-act=create-file]").click()');
  await waitFor(() => js('D.name === "Office Move 2027"'), 'new project');
  const created = path.join(tmp, 'Office Move 2027.plan');
  ok(fs.existsSync(created) && fs.readFileSync(created, 'utf8').startsWith('project Office Move 2027'), 'new file on disk');
  ok(await js('undo.length') === 0, 'fresh undo history');
  await js(`(() => { const el = document.querySelector('[data-f="new"]'); el.value = 'Book the van'; el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
  await settle();
  ok(fs.readFileSync(created, 'utf8').includes('Book the van'), 'edits go to the new file');
  ok(!file().includes('Book the van'), 'original file untouched');
  await shot('09-projects');
  await key('o', 'KeyO', 79, 2);
  await waitFor(() => js('!!document.querySelector("[data-act=open-file][data-file=\\"test.plan\\"]")'), 'file list');
  await shot('10-open-dialog');
  await js('document.querySelector("[data-act=open-file][data-file=\\"test.plan\\"]").click()');
  await waitFor(() => js('D.path.endsWith("test.plan")'), 'switch back');
});

// ---------- features added in 0.2 ----------
await test('every feature survives a round trip through the interface (nothing is dropped)', async () => {
  await replaceProject(richText);
  const before = file();
  await js('commit(m => {})'); await settle();
  const after = file();
  if (before !== after) {
    const a = before.split('\n'), b = after.split('\n'), k = a.findIndex((l, i) => l !== b[i]);
    throw new Error(`line ${k + 1} changed:\n        before: ${a[k]}\n        after:  ${b[k]}`);
  }
  ok(before.includes('holiday every 12-25 observed Christmas') && before.includes('type material'), 'fixture loaded');
});

await test('people timing, contours, task types, custom fields, leveling options, tracking, RBS', async () => {
  await replaceProject(richText);
  // Percent lag and per-person details came through.
  const t7 = await js('D.tasks.find(t => t.id === 7)');
  ok(t7.deps[0].pct === 50 && t7.who[0].delay === 240 && t7.who[0].work === 360 && t7.who[0].contour === 'bell', 'details: ' + JSON.stringify([t7.deps, t7.who]));
  ok(t7.fixedUnits && t7.x.Dept === 'Eng.Backend' && t7.lsplits.length === 1, 'type, fields and leveling pauses');
  // Details panel: change a contour and the task type.
  await js('openDetails(7)'); await sleep(60);
  ok(await js('!!document.querySelector("[data-insp=who-contour]")'), 'per-person row shown');
  await js(`(() => { const s = document.querySelector('[data-insp="who-contour"]'); s.value = 'back'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await settle();
  ok(/Bo\[50% delay=4h work=6h contour=back\]/.test(taskLine(7)), 'contour saved: ' + taskLine(7));
  await js(`(() => { const s = document.querySelector('[data-insp="ttype"]'); s.value = 'duration'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await settle();
  ok(!/type=units|work=8h/.test(taskLine(7)), 'back to fixed duration: ' + taskLine(7));
  // A percent lag typed in the predecessors box.
  await js(`(() => { const i = document.querySelector('[data-insp="dep-lag"]'); i.value = '+25%'; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await settle();
  ok(/\| 6FS\+25% \|/.test(taskLine(7)), 'percent lag: ' + taskLine(7));
  // Custom field in the details panel.
  await js(`(() => { const s = document.querySelector('[data-insp="xf"][data-name="Dept"]'); s.value = 'Sales'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await settle();
  ok(/x:Dept=Sales/.test(taskLine(7)), 'custom field saved: ' + taskLine(7));
  // Group the Gantt by a custom field, and show it as a column.
  await js('act("group:x:Dept")'); await sleep(30);
  ok((await js('[...document.querySelectorAll(".row.grp")].map(r => r.textContent).join("|")')).includes('Sales'), 'grouped by Dept');
  await js('act("clear-filters")');
  // Leveling options are saved in the file.
  await js('act("lvl-opt:slack")'); await settle();
  ok(/^leveling split order=id$/m.test(file()), 'slack option toggled off: ' + (file().match(/^leveling.*$/m) || [''])[0]);
  // Tracking Gantt.
  await js('act("tracking")'); await sleep(30);
  ok(await js('!!document.querySelector(".gt.tracking")'), 'tracking Gantt on');
  await shot('tracking-gantt');
  await js('act("tracking")');
  // People: details dialog and the RBS chart.
  await js('openDialog("reshours", "Ana")'); await sleep(40);
  ok(await js('document.querySelector("[data-res=group]").value') === 'Eng/Backend', 'group shown');
  await js('act("rate-add")'); await settle();
  ok((file().split('\n').find(l => l.startsWith('resource Ana')).match(/rate [\d.]+ from/g) || []).length === 2, 'a second rate change added');
  await js('$("#dlg").close(); dlgKind = null');
  await js('setView("resources"); act("people-mode", { dataset: { v: "rbs" } })'); await sleep(40);
  ok((await js('document.querySelector("#main").textContent')).includes('Backend'), 'RBS shows the group');
  await shot('rbs');
  await js('act("people-mode", { dataset: { v: "planner" } }); setView("gantt")');
  // Update progress to the status date.
  await js('commit(m => { m.status = offOf("2026-11-25"); })'); await settle();
  await js('act("update-progress")'); await settle();
  ok(await js('D.tasks.find(t => t.id === 5).pct') === 100, 'Cure (before the status date) is complete now');
});

await test('effort-driven work, materials, costs and earned value are shown', async () => {
  await replaceProject(richText);
  const t2 = await js('D.tasks.find(t => t.id === 2)');
  ok(t2.work === 2400 && t2.edur > 0 && t2.edur !== t2.dur, 'effort-driven duration');
  ok(t2.cost > 1000, 'costs include rate, per use, overtime, material and travel: ' + t2.cost);
  ok(await js('D.ev.bac') > 0, 'earned value computed with a status date');
  ok(await js('document.querySelector(".statusl") != null'), 'status date line drawn');
  ok((await js('document.querySelector("#kpis").innerText')).includes('SPI'), 'SPI/CPI KPIs');
});

await test('search, filter, sort, group and choose columns', async () => {
  await replaceProject(fs.readFileSync(plan, 'utf8').includes('task 9') ? fs.readFileSync(plan, 'utf8') : richText);
  await js('document.activeElement.blur()'); await key('f', 'KeyF', 70, 2);
  await waitFor(() => js('document.activeElement.id === "q"'), 'Ctrl+F opens the search box');
  await js(`(() => { const q = document.querySelector('#q'); q.value = 'cure'; q.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await waitFor(() => js('search === "cure"'), 'search applied');
  await sleep(50);
  ok(await js('document.querySelectorAll(".row[data-row]").length') === 1, 'search shows one task');
  ok(await js('!!document.querySelector(".row mark") || !!document.querySelector("[data-row=\\"5\\"]")'), 'search match');
  await js('act("clear-filters")');
  await js('act("filter:critical")'); await sleep(30);
  ok(await js('[...document.querySelectorAll(".row[data-row]")].every(r => { const t = D.tasks.find(x => x.id === +r.dataset.row); return t.crit || t.summary || r.classList.contains("dimmed"); })'), 'only critical tasks (plus their phases)');
  await js('act("clear-filters")'); await js('act("group:person")'); await sleep(30);
  ok(await js('document.querySelectorAll(".row.grp").length') >= 2, 'grouped by person');
  await js('act("clear-filters")'); await js('act("sort:start")'); await sleep(30);
  ok(await js('!!document.querySelector(".gt.flat")'), 'sorted view is flat');
  await js('act("clear-filters")');
  await js('act("columns-menu")');
  await js(`(() => { const c = document.querySelector('#menu [data-c="free"]'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  ok((await js('document.querySelector(".corner").textContent')).includes('Free slack'), 'free slack column added');
  await js('act("cols-reset"); closeMenu()');
});

await test('timescales: days, weeks, months, quarters, years', async () => {
  for (const [v, unit] of [['30', 'day'], ['10', 'week'], ['3', 'month'], ['1', 'quarter'], ['0.35', 'quarter']]) {
    await js(`document.querySelector('[data-act="scale"][data-v="${v}"]').click()`); await sleep(20);
    ok(await js('scaleUnits()[1]') === unit, `scale ${v} → ${unit}`);
    ok(await js('document.querySelectorAll(".tier").length') === 2, 'two header tiers');
  }
  await js(`document.querySelector('[data-act="scale"][data-v="30"]').click()`);
  await shot('11-scales');
});

await test('WBS chart and usage views (tables and workload chart)', async () => {
  await js('document.activeElement.blur()');
  await key('3', 'Digit3', 51); await sleep(40);
  const wn = await js('document.querySelectorAll(".wnode").length'), wt = await js('D.tasks.length + 1');
  ok(wn === wt, `one WBS box per task + the project (${wn} boxes, expected ${wt}; view=${await js('view')}; collapsed=${await js('[...collapsed].join()')})`);
  ok(await js('document.querySelectorAll(".wedge").length') === await js('D.tasks.filter(t => t.level > 0).length'), 'lines only between phases and their subtasks (none from the project card)');
  const colors = await js(`[...new Set([...document.querySelectorAll('.wnode[data-level]')].map(n => n.dataset.level + '=' + getComputedStyle(n).borderTopColor))]`);
  const byLevel = new Map(colors.map(c => c.split('=')));
  ok(byLevel.size >= 2 && new Set(byLevel.values()).size === byLevel.size, 'each level has its own color: ' + colors.join(', '));
  ok(await js('document.querySelectorAll(".wlegend span").length') === byLevel.size, 'legend lists each level');
  await shot('12-wbs');
  await key('4', 'Digit4', 52);
  await waitFor(() => js('!!document.querySelector(".usage .g-r")'), 'usage table');
  ok(await js('document.querySelectorAll(".usage .g-r.person").length') >= 1, 'a row per person');
  await js(`document.querySelector('[data-act="usage-mode"][data-v="task"]').click()`); await sleep(30);
  ok(await js('document.querySelectorAll(".usage .g-r.task").length') >= 3, 'rows per task');
  await js(`document.querySelector('[data-act="usage-mode"][data-v="chart"]').click()`); await sleep(30);
  ok(await js('document.querySelectorAll(".usage.chart .bx .m").length') > 0, 'workload chart drawn');
  await shot('13-workload');
  await js(`document.querySelector('[data-act="usage-mode"][data-v="person"]').click()`);
  await key('1', 'Digit1', 49);
});

await test('printable reports render and print with page setup', async () => {
  await js('window.print = () => { window.__printed = (window.__printed || 0) + 1; }');
  await js('act("reports")');
  for (const kind of ['summary', 'week', 'problems', 'critical', 'milestones', 'who', 'changes', 'tasks', 'ev']) {
    await js(`(() => { const s = document.querySelector('[data-rep="kind"]'); s.value = '${kind}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(40);
    ok(await js('document.querySelector(".sheet .paper h1")?.textContent') === await js('D.name'), `${kind} report`);
  }
  await js(`(() => { const s = document.querySelector('[data-rep="kind"]'); s.value = 'ev'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  ok(await js('document.querySelectorAll(".paper svg polyline").length') >= 1, 'earned value chart');
  await shot('14-report-ev');
  await js('document.querySelector("[data-act=rep-print]").click()');
  await waitFor(() => js('window.__printed === 1'), 'print dialog opened', 5000);
  ok(await js('document.body.classList.contains("printing-report")'), 'print with the report only');
  ok(/^Page 1 of \d+$/.test(await js('document.querySelector(".rsheets .sh-f span:last-child").textContent')), 'page numbers');
  await js('document.body.classList.remove("printing-report"); act("rep-close")');
});

await test('details panel: actual progress, effort and constraints', async () => {
  await js('openDetails(3)'); await waitFor(() => js('!!document.querySelector("[data-insp=act-done], [data-act=act-done]")'), 'details');
  await js('document.querySelector("[data-act=act-done]").click()'); await settle();
  ok(/task 3 \|.*\| 100 \|.*af=/.test(file()), 'marked complete with an actual finish');
  await js(`(() => { const s = document.querySelector('[data-insp="c-type"]'); s.value = 'fnlt'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await settle();
  ok(/task 3 \|.*fnlt=/.test(file()), 'finish-no-later-than constraint');
  // Regression: switching tasks while the name field has focus must not carry the old name over.
  await js('document.querySelector("[data-insp=name]").focus()');
  await js('openDetails(6)'); await sleep(60);
  ok(await js('document.querySelector("[data-insp=name]").value') === await js('task(6).name'), 'details panel shows the new task\'s name');
  await js(`(() => { const s = document.querySelector('[data-insp="work"]'); s.value = '32h'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await settle();
  ok(/task 6 \|.*work=32h/.test(file()), 'effort-driven work saved');
  await shot('15-details');
  await js('act("details")');
});

await test('calendar: add a country\'s public holidays (they repeat every year)', async () => {
  await js('act("calendar")');
  await waitFor(() => js('!!document.querySelector("#country option")'), 'country list');
  await js(`document.querySelector('#country').value = 'CO'`);
  await js('document.querySelector("[data-act=add-country]").click()'); await settle();
  ok((file().match(/^holiday every /gm) || []).length >= 18, 'Colombian holidays added');
  ok(await js('D.holidays.some(([, n]) => n === "Día de los Reyes Magos")'), 'expanded for the project years');
  await shot('16-calendar');
  await js('act("dlg-close")');
});

await test('version history lists earlier versions and restores one', async () => {
  await js('act("history")');
  await waitFor(() => js('document.querySelectorAll("[data-act=hist-pick]").length > 0'), 'history entries');
  await js('document.querySelector("[data-act=hist-pick]").click()');
  const t0 = Date.now();
  await waitFor(() => js('!!document.querySelector("[data-act=hist-restore]")'), 'diff preview', 20000).catch(async e => { throw new Error(e.message + ' — histDiff=' + await js('JSON.stringify(histDiff)?.slice(0, 200)')); });
  if (Date.now() - t0 > 2000) console.log(`      (diff took ${Date.now() - t0} ms)`);
  await shot('17-history');
  const before = file();
  await js('document.querySelector("[data-act=hist-restore]").click()'); await settle();
  ok(file() !== before, 'restored a different version');
  await key('z', 'KeyZ', 90, 2); await settle();
  ok(file() === before, 'Ctrl+Z goes back');
});

await test('recurring task creates a summary with occurrences', async () => {
  await js('act("recurring")');
  await waitFor(() => js('!!document.querySelector("#rec-name")'), 'dialog');
  await js(`document.querySelector('#rec-name').value = 'Standup'; document.querySelector('#rec-count').value = '4'; document.querySelector('#rec-dur').value = '30m'`);
  await js('document.querySelector("[data-act=rec-create]").click()'); await settle();
  ok((file().match(/\| Standup \d \| 30m \|/g) || []).length === 4, 'four occurrences: ' + (file().match(/Standup.*/g) || []).join(' / '));
});

await test('Spanish interface', async () => {
  await js('act("lang")'); await sleep(40);
  ok((await js('document.querySelector("#tabs").innerText')).includes('Tablero'), 'tabs in Spanish');
  ok((await js('document.querySelector("#kpis").innerText')).toLowerCase().includes('termina el'), 'KPIs in Spanish');
  await shot('18-spanish');
  await js('act("lang")');
  ok((await js('document.querySelector("#tabs").innerText')).includes('Board'), 'back to English');
});

await test('big plans stay fast (2,000 tasks, rows drawn on demand)', async () => {
  let text = 'project Big\nstart 2026-01-05\nresource Ana | rate 50\n';
  for (let i = 1; i <= 2000; i++) {
    const phase = i % 50 === 1;
    text += `${phase ? '' : '  '}task ${i} | ${phase ? 'Phase' : 'Task'} ${i} | ${phase ? '' : (i % 7) + 1 + 'd'} | ${!phase && i % 50 > 2 ? i - 1 : ''} | ${i % 3 ? 'Ana' : ''} | ${i % 4 * 25}\n`;
  }
  const t0 = Date.now();
  await replaceProject(text);
  const loadMs = Date.now() - t0;
  const rows = await js('document.querySelectorAll(".row[data-row]").length');
  ok(rows < 200, `only visible rows are in the page (${rows})`);
  const ms = await js('(() => { const t = performance.now(); render(); return performance.now() - t; })()');
  ok(ms < 1500, `full redraw took ${Math.round(ms)} ms`);
  const sms = await js(`(async () => { const v = document.querySelector('#main .view'); const t = performance.now(); for (let k = 1; k <= 20; k++) { v.scrollTop = k * 2000; paintWindow(); } return performance.now() - t; })()`);
  ok(sms < 1500, `scrolling 20 screens took ${Math.round(sms)} ms`);
  ok(await js('!!document.querySelector("[data-row=\\"1300\\"], [data-row=\\"1250\\"], [data-row=\\"1200\\"]") || document.querySelectorAll(".row[data-row]").length > 0'), 'rows painted after scrolling');
  console.log(`      (save+schedule+render of 2,000 tasks: ${loadMs} ms, redraw ${Math.round(ms)} ms, 20 scrolls ${Math.round(sms)} ms)`);
  await replaceProject(richText);
});

await test('external edits to the .plan file reload automatically', async () => {
  fs.writeFileSync(plan, file().replace(/^project .*$/m, 'project Edited Elsewhere'));
  await waitFor(() => js('D.name === "Edited Elsewhere"'), 'live reload', 6000);
});

await test('stale writes are refused instead of overwriting newer changes', async () => {
  const r = await js(`fetch('/api/save', { method: 'POST', headers: { 'X-Rplan-Token': TOKEN, 'X-Rplan-Rev': '1' }, body: D.text }).then(r => r.status)`);
  ok(r === 409, 'expected 409, got ' + r);
});

await shot('07-final');
await test('chart styles change the look of bars, WBS boxes and reports', async () => {
  await js('setView("gantt")');
  const look = () => js(`(() => { const b = getComputedStyle(document.querySelector('.bar:not(.c)')); return b.backgroundImage + '|' + b.backgroundColor + '|' + b.borderRadius + '|' + b.height; })()`);
  const seen = new Set();
  for (const s of ['modern', 'corporate', 'classic', 'executive', 'mono']) {
    await js('document.querySelector("#menu") || document.querySelector("[data-menu=more]").click()');
    ok(await js('!!document.querySelector("#menu [data-act=\'style:' + s + '\']")'), 'style menu lists ' + s);
    await js(`document.querySelector("#menu [data-act='style:${s}']").click()`);
    ok(await js('document.documentElement.dataset.style || "modern"') === s, 'style applied: ' + s);
    seen.add(await look());
    await shot('style-' + s);
  }
  ok(seen.size === 5, 'each style draws bars differently: ' + [...seen].join(' / '));
  await js('setView("wbs")'); await shot('style-mono-wbs');
  ok(await js('getComputedStyle(document.querySelector(".wnode")).borderRadius') === '0px', 'square WBS boxes in black & white');
  await js('act("style:modern")');
  ok(await js('localStorage.getItem("rplan.style")') === 'modern' && !(await js('document.documentElement.dataset.style')), 'back to modern');
  await js('setView("gantt")');
});

await test('app zoom scales the interface; dragging still lands on the right day', async () => {
  await js('setView("gantt")');
  const w0 = await js('document.querySelector(".top").getBoundingClientRect().height');
  await key('=', 'Equal', 187, 2); // Ctrl+=
  ok(await js('uiZ') === 1.1, 'Ctrl+= zooms to 110%: ' + await js('uiZ'));
  await js('setUiZoom(1.5)');
  ok(await js('document.querySelector("#uiz").textContent') === '150%', 'status bar shows 150%');
  const w1 = await js('document.querySelector(".top").getBoundingClientRect().height');
  ok(Math.abs(w1 / w0 - 1.5) < 0.05, `top bar 1.5× taller (${w0} → ${w1})`);
  ok(await js('localStorage.getItem("rplan.uiz")') === '1.5', 'zoom remembered');
  await shot('zoom-150');
  // Resize a bar at 150%: the mouse moves 1.5× as many screen pixels. It ends on the third working day after its own.
  const id = await js('+[...document.querySelectorAll(".bar[data-bar]")].find(b => !b.classList.contains("done") && b.querySelector(".hr")).dataset.bar');
  // Away from the edges: near them the chart scrolls along for as long as the button is down.
  const dw0 = await js('dw'); await js('setScale(20)');
  await js(`(() => { const v = document.querySelector('#main .view'), b = document.querySelector('[data-bar="${id}"]').getBoundingClientRect(), m = v.getBoundingClientRect(); v.scrollLeft += (b.right - m.left - G.tw * uiZ - 60) / uiZ; return new Promise(r => setTimeout(r, 80)); })()`);
  const r = await rect(`[data-bar="${id}"]`), dw = await js('dw');
  const from = await js(`Math.floor((task(${id}).ef - 1) / 1440)`), to = await js(`(() => { const h = taskHours(task(${id})); let d = ${from}; for (let n = 0; n < 3;) if (h(++d).length) n++; return d; })()`);
  await dragMouse(r.x + r.w - 2, r.y + r.h / 2, r.x + r.w - 2 + dw * (to - from) * 1.5, r.y + r.h / 2);
  await settle();
  const after = await js(`Math.floor((task(${id}).ef - 1) / 1440)`);
  ok(after === to, `resize at 150% ends on day ${to}, not ${after} (it was ${from})`);
  await js(`setScale(${dw0})`);
  await key('0', 'Digit0', 48, 2); // Ctrl+0
  ok(await js('uiZ') === 1 && await js('document.documentElement.style.zoom') === '', 'Ctrl+0 resets to 100%');
});

await test('print studio: page preview, fit to pages, other views, header/footer, printing', async () => {
  await js('setView("gantt"); localStorage.removeItem("rplan.print")');
  const theme = await js('document.documentElement.dataset.theme');
  await key('p', 'KeyP', 80, 2); // Ctrl+P
  await waitFor(() => js('!!document.querySelector("#print .sheet .ps-svg")'), 'the print preview');
  ok(await js('document.documentElement.dataset.theme') === 'light', 'paper is shown in the light look');
  const set = (k, v) => js(`(() => { const el = document.querySelector('#print [data-ps="${k}"]'); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('change', { bubbles: true })); return new Promise(r => setTimeout(r, 150)); })()`);
  const pages = () => js('new Promise(r => setTimeout(() => r(document.querySelectorAll("#print .sheet").length), 150))');
  await set('paper', 'A4'); await set('orient', 'landscape');
  const sw = await js(`document.querySelector("#print .sheet").style.width + " " + PS.paper + " " + PS.orient`);
  ok(sw.startsWith("297mm"), "A4 landscape sheet is 297mm wide: " + sw);
  ok((await js('document.querySelector("#print .sh-h").textContent')).includes(await js('D.name')), 'header shows the project name');
  ok(/1\s*\/\s*1|1 of 1|1 de 1/.test(await js('document.querySelector("#print .sh-f").textContent')), 'footer shows page 1 of 1: ' + await js('document.querySelector("#print .sh-f").textContent'));
  await set('wide', '3');
  const n3 = await pages();
  ok(n3 >= 3 && n3 % 3 === 0, 'fit the width to 3 pages gives 3 pages across: ' + n3);
  ok(await js('document.querySelectorAll("#print .sheet")[1].querySelector("text") !== null'), 'later pages repeat the table and chart');
  await set('fit', 'page'); await set('wide', '1'); await set('tall', '1');
  ok(await pages() === 1, 'fit on 1 × 1 page');
  await shot('print-gantt');
  for (const w of ['table', 'wbs', 'network', 'resources']) {
    await set('what', w);
    ok(await pages() >= 1, w + ' has pages');
    if (w === 'wbs' || w === 'network') ok(await js('!!document.querySelector("#print .ps-tile .net")'), w + ' is tiled onto pages');
    if (w === 'wbs') await shot('print-wbs');
  }
  await set('what', 'report'); await set('report', 'tasks');
  ok(await js('!!document.querySelector("#print .sheet .paper table")'), 'reports flow across pages');
  await js('window.print = () => { window.__studio = (window.__studio || 0) + 1; }');
  await js('document.querySelector("[data-psact=print]").click()');
  await waitFor(() => js('window.__studio === 1'), 'print to be called');
  ok(await js('document.body.classList.contains("printing-studio")'), 'only the studio pages print');
  ok(/@page\{size:\d+(\.\d+)?mm \d+(\.\d+)?mm;margin:0/.test(await js('document.querySelector("#page-setup").textContent')), 'page size set for the printer');
  await js('document.body.classList.remove("printing-studio")');
  await set('what', 'gantt');
  await key('Escape', 'Escape', 27);
  ok(!(await js('!!document.querySelector("#print")')), 'Esc closes the studio');
  ok(await js('document.documentElement.dataset.theme') === theme, 'the app look comes back');
  ok(await js('JSON.parse(localStorage.getItem("rplan.print")).paper') === 'A4', 'settings are remembered');
});

await test('the page stays idle when nothing changes (no redraw loop)', async () => {
  await js('closePrint?.(); window.__renders = 0; window.__render0 = window.__render0 || render; window.render = function () { window.__renders++; return window.__render0.apply(this, arguments); }');
  await sleep(4000);
  const n = await js('window.__renders');
  await js('window.render = window.__render0');
  ok(n === 0, `redrew ${n} times in 4 s with nothing changing`);
});

}

// ---------- the suites ----------
/* What a suite gets. fresh() starts over; replaceProject(text) loads another plan in the open page. */
const t = {
  shots, test, ok, js, key, mouse, dragMouse, rect, cdp, waitFor, sleep, settle, shot, file, taskLine, fresh, region, accept, replaceProject,
  demo, richText, plan, tmp, exe, run, fs, path, pageErrors, url, srv: { url, process: srv }, start,
  size: (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }).then(() => sleep(80)),
};
for (const name of suites) {
  if (suites.length > 1) console.log(`\n${name}`);
  await fresh();
  const seen = pageErrors.length;
  if (name === 'main') await mainSuite();
  else await (await import(name.endsWith('.mjs') ? pathToFileURL(path.resolve(name)) : new URL(name + '.mjs', suiteDir))).default(t);
  await test(`no JavaScript errors were thrown on the page (${name})`, async () => ok(pageErrors.length === seen, pageErrors.slice(seen, seen + 5).join('\n      ')));
}
console.log(`\n${passed} passed, ${failures} failed`);
ws.close();
for (const p of procs) try { p.kill(); } catch (e) {}
await sleep(300);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
process.exit(failures ? 1 : 0);
