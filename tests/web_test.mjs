// End-to-end tests of the web version: the built site in web/dist, in headless Edge/Chrome over the
// DevTools protocol (no packages). Build it first:
//
//   node web/build.mjs && node tests/web_test.mjs [--shots <dir>]
//
// Set BROWSER=<path to chrome/msedge> to use a different browser.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../web/serve.mjs';

const args = process.argv.slice(2), at = args.indexOf('--shots');
const shots = at >= 0 ? args[at + 1] : process.env.CI ? 'ui-shots' : null;
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../web/dist');
if (!fs.existsSync(path.join(dist, 'app/rplan.wasm'))) { console.error('web/dist is missing: run `node web/build.mjs` first'); process.exit(2); }
const browser = process.env.BROWSER || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(p => fs.existsSync(p));
if (!browser) { console.error('No Chrome/Edge found — set BROWSER=...'); process.exit(2); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rplan-web-')), sleep = ms => new Promise(r => setTimeout(r, ms)), t0 = Date.now();
let site = await serve(0, dist), proc = null, failures = 0, passed = 0;
const port = +new URL(site.url).port, home = site.url;
process.on('exit', () => { try { proc?.kill(); } catch (e) {} });
const ok = (c, msg) => { if (!c) throw new Error(msg); };
async function waitFor(fn, what, ms = 8000) {
  const t = Date.now(); let last;
  for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } if (Date.now() - t > ms) throw new Error(`timed out waiting for ${what}${last ? ` (${last.message})` : ''}`); await sleep(50); }
}

// ---------- the browser ----------
const sandbox = process.platform === 'linux' && process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
let info = null;
for (let n = 1; n <= 2 && !info; n++) {
  const dport = 9850 + Math.floor(Math.random() * 100);
  proc = spawn(browser, ['--headless=new', '--disable-gpu', ...sandbox, `--remote-debugging-port=${dport}`, `--user-data-dir=${path.join(tmp, 'p' + n)}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  info = await waitFor(async () => (await fetch(`http://127.0.0.1:${dport}/json/version`)).json(), 'the browser', 45000).catch(() => null);
  if (!info) proc.kill();
}
if (!info) { console.error("the browser didn't start"); process.exit(3); }
const ws = new WebSocket(info.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map(), pages = new Map(), errors = [], csp = [];
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++seq; pending.set(id, j => j.error ? rej(new Error(`${method}: ${j.error.message}`)) : res(j.result)); ws.send(JSON.stringify({ id, method, params, sessionId })); });
ws.onmessage = m => {
  const { id, method, params: p, sessionId, ...j } = JSON.parse(m.data);
  if (id) { pending.get(id)?.(j); pending.delete(id); return; }
  const page = pages.get(sessionId);
  if (method === 'Target.attachedToTarget' && p.targetInfo.type === 'worker' && page) { page.worker = p.sessionId; send('Runtime.enable', {}, p.sessionId).catch(() => {}); send('Log.enable', {}, p.sessionId).catch(() => {}); }
  if (method === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
  if (method === 'Runtime.bindingCalled' && p.name === 'cspHit') csp.push(p.payload);
  if (method === 'Log.entryAdded' && /Content Security Policy/i.test(p.entry.text)) csp.push(p.entry.text);
  if (method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }, sessionId);
};
/** A browser profile of its own: nothing stored, no other tabs. */
const profile = async () => (await send('Target.createBrowserContext')).browserContextId;
async function open(url, context, { width = 1440, height = 900, before = '', wait = true } = {}) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId: context });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = { targetId, cdp: (m, q) => send(m, q, sessionId) };
  pages.set(sessionId, page);
  page.eval = async (expr, session = sessionId) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session);
    if (r.exceptionDetails) throw new Error('page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  };
  page.engine = expr => page.eval(expr, page.worker);
  page.loaded = () => waitFor(() => page.eval('typeof D !== "undefined" && !!D && document.querySelector("#main").childElementCount > 0 && !document.querySelector("#web-skel") && document.readyState === "complete"'), 'the app to load', 15000);
  // A new visit begins on the start screen: the tests go on to the project unless they ask for it (`home`).
  page.go = async (u, w = true, home = false) => { await page.eval('window.__old = true').catch(() => {}); await page.cdp('Page.navigate', { url: u }); if (w) { await waitFor(() => page.eval('!window.__old'), 'the navigation'); await page.loaded(); if (!home) await page.eval('closeStart()'); } };
  page.reload = async () => { await page.eval('window.__old = true'); await page.cdp('Page.reload'); await waitFor(() => page.eval('!window.__old'), 'the reload'); await page.loaded(); };
  page.notice = () => page.eval('document.querySelector("#web-notices")?.innerText || ""');
  page.press = label => page.eval(`(() => { const b = [...document.querySelectorAll('#web-notices button, #dlg button, #ask button, #web-skel button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!b) throw new Error('no button: ${label}'); b.click(); })()`);
  page.close = () => send('Target.closeTarget', { targetId });
  page.shot = async name => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const r = await Promise.race([page.cdp('Page.captureScreenshot', { format: 'png' }), sleep(8000)]); if (r) fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(r.data, 'base64')); };
  for (const d of ['Page', 'Runtime', 'Log', 'Network']) await page.cdp(d + '.enable');
  await page.cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await page.cdp('Runtime.addBinding', { name: 'cspHit' });
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('securitypolicyviolation', e => cspHit(e.violatedDirective + ' ' + e.blockedURI));
    window.confirm = () => true; try { localStorage.getItem('rplan.lang') || localStorage.setItem('rplan.lang', 'en'); localStorage.setItem('rplan.theme', localStorage.getItem('rplan.theme') || 'light'); } catch (e) {}
    window.__saved = []; { const make = URL.createObjectURL; URL.createObjectURL = b => { window.__blob = b; return make.call(URL, b); }; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__saved.push({ name: this.download, blob: window.__blob }); else this.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }; } ${before}` });
  if (url) await page.go(url, wait);
  return page;
}
const app = home + 'app/';
const edit = (p, name) => p.eval(`commit(m => { m.name = ${JSON.stringify(name)}; }, 'x')`);
const settle = p => p.eval('chain.then(() => new Promise(r => setTimeout(r, 400)))'); // the change is made and kept
const lastSaved = p => p.eval('(async () => { const s = __saved.at(-1), n = __saved.length; return s ? { name: s.name, text: await s.blob.text(), n } : null; })()');
let page;
async function test(name, fn) {
  const t = Date.now();
  try { await fn(); passed++; console.log(`  ✓ ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
  catch (e) {
    failures++; console.log(`  ✗ ${name}\n      ${e.message}`);
    await page?.shot('FAIL-web-' + name.replace(/\W+/g, '_')).catch(() => {});
  }
}
console.log(`rplan web tests (${path.basename(browser)}, ${home})`);

// ---------- first visit ----------
const main = await profile();
await test('starts empty, small and without calling any other site', async () => {
  page = await open(app, main);
  ok(await page.eval('D.name') === 'My project', 'a first project');
  ok(await page.eval('document.querySelectorAll("#main .view").length') === 1, 'the chart is there');
  await waitFor(() => page.eval('navigator.serviceWorker.ready.then(r => !!r.active)'), 'the app to be kept for offline use');
  ok(site.sent < 900e3, `everything together is ${Math.round(site.sent / 1000)} KB compressed`);
  console.log(`      ${Math.round(site.sent / 1000)} KB compressed, service worker included`);
  const far = await page.eval(`performance.getEntriesByType('resource').map(r => r.name).filter(n => !n.startsWith(location.origin))`);
  ok(!far.length, 'asked other sites: ' + far);
  await page.shot('web-first');
});
await test('the first thing drawn has the right theme, language and shape', async () => {
  for (const [width, height, theme] of [[1440, 900, 'light'], [1440, 900, 'dark'], [390, 844, 'light'], [390, 844, 'dark']]) {
    const p = await open(null, await profile(), { width, height, before: `localStorage.removeItem('rplan.theme'); localStorage.removeItem('rplan.lang'); window.__seen = [];
      new MutationObserver(() => { if (document.body) __seen.push(document.documentElement.dataset.theme + ' ' + document.documentElement.lang); }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-theme', 'lang'] });` });
    await p.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); await p.cdp('Emulation.setLocaleOverride', { locale: 'en-US' }).catch(() => {});
    await p.cdp('Fetch.enable', { patterns: [{ urlPattern: '*/app/rplan.wasm' }] }); // it never arrives
    // The frame, before the engine: the same lines where the interface draws its own.
    await p.cdp('Page.navigate', { url: app }); await waitFor(() => p.eval('document.querySelectorAll("#web-skel>i").length === 4 && !!document.querySelector("#main")'), 'the frame');
    await p.shot(`web-skeleton-${width}-${theme}`);
    await p.cdp('Fetch.disable'); await p.go(app); await sleep(150); await p.shot(`web-first-${width}-${theme}`);
    const seen = await p.eval('[...new Set(__seen)]'); ok(seen.length === 1 && seen[0].startsWith(theme), 'one theme and language from the start: ' + seen);
    await p.close();
  }
});
await test('edits, version history and leveling survive a reload', async () => {
  await page.eval('act("sample")'); await waitFor(() => page.eval('D.tasks.length === 11'), 'the sample');
  await edit(page, 'Office move'); await page.eval('act("level")');
  await waitFor(() => page.eval('!!document.querySelector("#lv-apply:not([disabled])")'), 'the leveling preview'); await page.eval('act("lv-apply")');
  await waitFor(() => page.eval('D.tasks.some(t => t.delay > 0)'), 'leveling');
  await page.eval('chain'); const before = await page.eval('D.text');
  await page.reload();
  ok(await page.eval('D.text') === before, 'the same plan comes back');
  ok(await page.eval('api("GET", "/api/history").then(j => j.entries.length)') >= 2, 'with its history');
});
await test('what is typed just before closing is kept', async () => {
  await page.eval('document.querySelector("#project").click(); document.querySelector("#pname").focus(); document.querySelector("#pname").select()');
  await page.cdp('Input.insertText', { text: 'Typed and gone' });
  await page.reload();
  await waitFor(() => page.eval('D.name === "Typed and gone"'), 'the typed name');
  // The same, when the engine never got to hear about it.
  await page.eval(`localStorage.setItem('rplan.web.rescue.x', JSON.stringify([{ path: D.path, base: D.rev, text: D.text.replace('Typed and gone', 'Rescued') }]))`);
  await page.reload();
  ok(await page.eval('D.name') === 'Rescued', 'picked up at the next start: ' + await page.eval('D.name'));
  await page.eval(`localStorage.setItem('rplan.web.rescue.y', JSON.stringify([{ path: D.path, base: '1', text: D.text.replace('Rescued', 'Older') }]))`);
  await page.reload();
  ok(await page.eval('D.name') === 'Rescued', 'an outdated edit never replaces the project');
  ok(await page.eval('fetch("/api/files").then(r => r.json()).then(j => j.files.some(f => f.name === "Older"))'), 'it is kept as another project');
  ok(await page.eval('Object.keys(localStorage).filter(k => k.includes("rescue")).length') === 0, 'nothing left behind');
});

// ---------- files ----------
await test('exports are saved as files with the right name', async () => {
  await edit(page, 'Plan — 計画'); await page.eval('chain');
  await page.eval('act("exp-xml")'); let s = await waitFor(() => lastSaved(page), 'the XML');
  ok(s.name === 'Plan — 計画.xml' && s.text.includes('schemas.microsoft.com/project'), s.name);
  await page.eval(`void download('/api/export.html')`);
  s = await waitFor(async () => { const x = await lastSaved(page); return x.n > 1 && x; }, 'the HTML');
  ok(/\.html$/.test(s.name) && /<html/i.test(s.text), s.name);
  ok(await page.eval('location.pathname') === '/app/', 'the page stays');
});
await test('opens .plan and .xml files from disk, and says what is wrong with a bad one', async () => {
  const xml = fs.readFileSync(path.join(dist, '../../tests/fixtures/projectlibre.xml'), 'utf8');
  await page.eval(`RPLAN_WEB.openFiles([{ file: new File(['project House\\nstart 2026-11-09\\n# a note\\ntask 1 | Dig | 3d\\n'], 'House.plan') }])`);
  ok(await page.eval('D.name') === 'House' && await page.eval('D.path') === 'House.plan', 'opened House.plan');
  await page.eval(`RPLAN_WEB.openFiles([{ file: new File([${JSON.stringify(xml)}], 'From PL.xml') }])`);
  ok(await page.eval('D.path') === 'From PL.plan' && await page.eval('D.tasks.length') > 1, 'imported the XML as a new project');
  await page.eval(`RPLAN_WEB.openFiles([{ file: new File(['task 1 | A | 1d | 2\\ntask 2 | B | 1d | 1'], 'Loop.plan') }])`);
  ok(/Loop\.plan.*can’t be opened/.test(await page.eval('document.querySelector("#toasts").innerText')), 'the reason is shown');
  ok(await page.eval('D.path') === 'From PL.plan', 'and the open project stays');
  ok(!await page.eval('fetch("/api/files").then(r => r.json()).then(j => j.files.some(f => /Loop/.test(f.file)))'), 'the bad file leaves nothing behind');
});
await test('a file of another program is shown first and becomes a project of its own', async () => {
  const was = await page.eval('D.path');
  await page.eval(`importFiles([new File(['Task;Start;Finish\\nDig;03/04/2026;07/04/2026\\n'], 'Dig site.csv')])`);
  await waitFor(() => page.eval('imp && !imp.busy && !!imp.j'), 'the preview'); ok(await page.eval('D.path') === was, 'nothing changed yet');
  await page.eval('act("imp-go:new")'); await waitFor(() => page.eval('D.path === "Dig site.plan"'), 'the new project');
  ok(await page.eval('fetch("/api/files").then(r => r.json()).then(j => j.files.length)') > 1, 'next to the others');
  await page.eval('act("share"); act("share-file:gan")'); await waitFor(() => page.eval('!!document.querySelector("#dlg .said:not(:empty)")'), 'the notes'); ok(!await page.eval('!!document.querySelector("#dlg .said.err")'), 'exported'); await page.eval('closeDialog()');
});
await test('a project linked to a file on disk is written back, and never over someone else’s change', async () => {
  // The browser's private file system has the same handles as the real disk, without the dialogs.
  await page.eval(`(async () => { const d = await navigator.storage.getDirectory(); window.h = await d.getFileHandle('Site.plan', { create: true });
    window.put = async t => { const w = await h.createWritable(); await w.write(t); await w.close(); }; window.get = async () => (await h.getFile()).text();
    await put('project Site\\nstart 2026-11-09\\ntask 1 | Dig | 3d\\n'); await RPLAN_WEB.openFiles([{ handle: h, file: await h.getFile() }]); })()`);
  await page.press('Save changes to the file too'); await waitFor(() => page.eval('document.querySelector(".web-where").textContent.includes("Site.plan")'), 'the link');
  await edit(page, 'Site B'); await waitFor(async () => (await page.eval('get()')).startsWith('project Site B\n'), 'the file to be written');
  await sleep(300);
  await page.eval(`get().then(t => put(t.replace('Site B', 'Site C')))`);
  await waitFor(() => page.eval('D.name === "Site C"'), 'the change made on disk to show up', 10000);
  await sleep(300);
  await page.eval(`get().then(t => put(t.replace('Site C', 'Theirs')))`); await edit(page, 'Ours');
  await waitFor(async () => /changed on disk, and here too/.test(await page.notice()), 'the question');
  ok((await page.eval('get()')).startsWith('project Theirs'), 'the file is left alone until the person chooses');
  await page.shot('web-conflict');
  await page.press('The one here');
  await waitFor(async () => (await page.eval('get()')).startsWith('project Ours'), 'the choice');
  // A new name keeps the link to the file.
  await page.eval('act("open")'); await waitFor(() => page.eval('/also in “Site.plan” on disk/.test(document.querySelector("#dlg").innerText)'), 'the list to say it');
  await page.eval(`document.querySelector('[data-act="file-rename"][data-file="Site.plan"]').click(); document.querySelector('#file-name').value = 'Yard'; act('file-rename-ok')`);
  await waitFor(() => page.eval('D.path === "Yard.plan" && D.name === "Yard"'), 'the new name');
  await waitFor(async () => (await page.eval('get()')).startsWith('project Yard'), 'the new name to reach the file');
  ok(/Site\.plan/.test(await page.eval('document.querySelector("#saved").innerText')), 'still in sync'); await page.eval('closeDialog()');
  await page.reload(); ok(await page.eval('D.path') === 'Yard.plan', 'and it is what opens next time');
  await page.eval('act("web-unsync")');
});
await test('projects can be duplicated and deleted from the list', async () => {
  await page.eval('act("open")'); const has = f => page.eval(`!!document.querySelector('#dlg [data-act="open-file"][data-file="${f}"]')`);
  await waitFor(() => has('House.plan'), 'the list'); await page.eval(`document.querySelector('[data-act="file-copy"][data-file="House.plan"]').click()`);
  await waitFor(() => has('House (2).plan'), 'the copy'); await page.shot('web-projects');
  await page.eval(`document.querySelector('[data-act="file-del"][data-file="House (2).plan"]').click()`);
  await waitFor(() => page.eval('document.querySelector("#ask").open'), 'the question');
  ok(/can’t be undone/.test(await page.eval('document.querySelector("#ask").innerText')), 'it says there is no way back'); await page.press('Delete');
  await waitFor(async () => !(await has('House (2).plan')), 'it to go'); await page.eval('closeDialog()'); await page.reload();
  ok(!await page.eval('api("GET", "/api/files").then(j => j.files.some(f => f.file === "House (2).plan"))'), 'also after a reload');
});
await test('all projects go to a zip and come back from it', async () => {
  await page.eval('RPLAN_WEB.backup()');
  const names = await page.eval('fetch("/api/files").then(r => r.json()).then(j => j.files.map(f => f.file).sort())');
  const s = await lastSaved(page); ok(/^rplan-projects-\d{4}-\d\d-\d\d\.zip$/.test(s.name), s.name);
  fs.writeFileSync(path.join(tmp, 'b.zip'), Buffer.from(await page.eval('__saved.at(-1).blob.arrayBuffer().then(b => btoa(String.fromCharCode(...new Uint8Array(b))))'), 'base64'));
  const other = await open(app, await profile()), b64 = fs.readFileSync(path.join(tmp, 'b.zip')).toString('base64');
  const restore = `RPLAN_WEB.openFiles([{ file: new File([Uint8Array.from(atob('${b64}'), c => c.charCodeAt(0))], 'b.zip') }])`;
  await other.eval(restore);
  const list = async () => other.eval('fetch("/api/files").then(r => r.json()).then(j => j.files.map(f => f.file).sort())');
  const got = await list(); for (const n of names) ok(got.some(g => g.startsWith(n.replace(/\.plan$/, ''))), `${n} is back`);
  await other.eval(restore); ok((await list()).length <= got.length + 1, 'a second time adds nothing that is already there');
  await other.close();
});

// ---------- tabs ----------
await test('two tabs: changes show up in the other one and an outdated change is refused', async () => {
  const a = page; await a.eval(`fetch('/api/create', { method: 'POST', body: 'Shared' }).then(() => switchProject('/api/open', 'Shared.plan'))`);
  const b = await open(app, main);
  ok(await b.eval('D.path') === 'Shared.plan', 'the last project opens in a new tab');
  await edit(a, 'From A'); await waitFor(() => b.eval('D.name === "From A"'), 'the change in the other tab');
  // Both at once: storage decides, and the tab that lost is told.
  await b.engine('tabs.onmessage = null');
  await edit(a, 'A again'); await edit(b, 'B late');
  ok(await b.eval('D.name') === 'A again', 'the later one gets the stored version');
  await a.eval(`fetch('/api/create', { method: 'POST', body: 'Other' }).then(() => switchProject('/api/open', 'Other.plan'))`);
  await a.reload(); await b.reload();
  ok(await a.eval('D.path') === 'Other.plan' && await b.eval('D.path') === 'Shared.plan', 'each tab keeps its own project');
  await a.eval(`api('POST', '/api/files/delete?file=Shared.plan').then(j => { if (!j.ok) throw new Error(j.error); })`);
  await waitFor(() => b.eval('D.path !== "Shared.plan"'), 'the tab to leave a deleted project');
  await b.close();
});

// ---------- links ----------
await test('a link carries the whole plan and stores nothing until it is accepted', async () => {
  await page.eval(`RPLAN_WEB.openFiles([{ file: new File([${JSON.stringify(fs.readFileSync(path.join(dist, '../../tests/fixtures/rich.plan'), 'utf8'))}], 'Rich.plan') }])`);
  await edit(page, 'Año nuevo ✓'); const text = await page.eval('D.text');
  const link = await page.eval('RPLAN_WEB.linkFor(D.text)'); ok(link.startsWith(app + '#p='), link.slice(0, 60));
  const who = await profile(), seen = site.paths.length, p2 = page = await open(link, who);
  ok(await p2.eval('D.text') === text, 'word for word');
  ok(/Someone shared this plan/.test(await p2.notice()), 'it says so');
  await edit(p2, 'Changed here'); await p2.eval('setView("resources")');
  ok(await p2.eval('location.hash.startsWith("#p=")'), 'the plan stays in the address');
  ok(await p2.eval('indexedDB.databases().then(d => !d.some(x => x.name === "rplan"))'), 'nothing is stored');
  await p2.shot('web-shared');
  await p2.press('Keep a copy'); await waitFor(() => p2.eval('location.hash.slice(0, 3) !== "#p=" && D.path === "Año nuevo ✓.plan"'), 'the copy');
  await p2.reload(); ok(await p2.eval('D.name') === 'Changed here', 'it is a normal project now');
  ok(!site.paths.slice(seen).some(x => x.length > 60), 'the plan never reached the server');
  await p2.close(); page = [...pages.values()][0];
});
await test('broken, oversized and foreign links are refused with an explanation', async () => {
  const bomb = await page.eval('RPLAN_WEB.linkFor("project x\\n" + "#".repeat(2e7))'); ok(bomb.length < 1e5, 'a small link that inflates to 20 MB');
  const loop = await page.eval('RPLAN_WEB.linkFor("project x\\nstart 2026-11-09\\ntask 1 | A | 1d | 2\\ntask 2 | B | 1d | 1\\n")');
  const notPlan = await page.eval('RPLAN_WEB.linkFor("<script>alert(1)</script>")'), who = await profile();
  await Promise.all([bomb, loop, notPlan, app + '#p=', app + '#p=%%%', app + '#p=AAAA'].map(async url => {
    const p = await open(url, who, { wait: false });
    await waitFor(() => p.eval('/This link doesn’t work/.test(document.querySelector("#web-skel")?.innerText)'), 'the explanation for ' + url.slice(0, 60));
    await p.close();
  }));
});
await test('/app/?sample and ?new open a project each, ?template shows it first', async () => {
  const p = await open(app + '?sample', await profile());
  await waitFor(() => p.eval('D.tasks.length === 11 && D.path === "Website Launch.plan" && location.search === ""'), 'the sample');
  await p.go(app + '?new'); await waitFor(() => p.eval('D.path === "New project.plan"'), 'a new project');
  await p.go(app + '?template=nope'); await waitFor(() => p.eval('dlgKind === "new" && /no template called/.test(document.querySelector("#toasts").innerText) && document.querySelector(".np-opt.on").id === "np-o-empty"'), 'an empty project to be offered');
  await p.go(app + '?template=thesis'); await waitFor(() => p.eval('dlgKind === "new" && !!document.querySelector(".tplrows") && !document.querySelector("#np-folder")'), 'the preview');
  await p.eval('act("np-create")'); await waitFor(() => p.eval('D.path === "Thesis or research.plan" && D.tasks.length > 20'), 'the thesis');
  await p.eval('act("home")'); await waitFor(() => p.eval('document.querySelectorAll("#start .st-card").length >= 3 && /stay in this browser/.test(document.querySelector("#start footer").innerText)'), 'the projects of this browser');
  await p.shot?.('web-start');
  await p.eval('[...document.querySelectorAll("#start .st-card")].find(r => /Website Launch/.test(r.innerText)).click()'); await waitFor(() => p.eval('D.path === "Website Launch.plan" && !startOpen()'), 'the sample again');
  await p.close();
});

await test('a new visit begins on the start screen; loading the page again goes back to where one was', async () => {
  const who = await profile(), p = await open(null, who), start = 'startOpen() && document.querySelectorAll("#start .st-tpl").length === 8';
  await p.go(app, true, true); await waitFor(() => p.eval(start), 'the start screen');
  ok(await p.eval('!document.querySelector("#start .st-card") && !document.querySelector(".st-back") && !!document.querySelector(".st-first")'), 'the empty first project is not one of the person’s'); await p.shot('web-home');
  await p.reload(); await waitFor(() => p.eval(start), 'still there');
  await p.eval('act("start-close")'); await edit(p, 'Mine'); await settle(p); await p.reload(); await sleep(300); ok(await p.eval('!startOpen() && D.name === "Mine"'), 'the project, not the start screen');
  await p.close(); const q = await open(null, who); await q.go(app, true, true); await waitFor(() => q.eval(start + ' && /Mine/.test(document.querySelector("#start .st-card")?.innerText)'), 'the next visit, with the project');
  await q.close();
});
await test('the tour works in the browser and nothing of it is kept', async () => {
  const p = await open(app, await profile()); await edit(p, 'Untouched'); await settle(p);
  await p.eval('act("tour")'); await waitFor(() => p.eval('practice && D.name === "Website Launch" && !!document.querySelector(".tr-card")'), 'the tour');
  await p.eval('document.querySelector("[data-tour=next]").click()'); await p.eval('document.querySelector("[data-tour=help]").click()');
  await waitFor(() => p.eval('/used to finish/.test(document.querySelector("#tr-p").innerText)'), 'what changed'); await p.shot('web-tour');
  await p.eval('document.querySelector("[data-tour=leave]").click()'); await waitFor(() => p.eval('!practice && D.name === "Untouched"'), 'the project again');
  await p.reload(); ok(await p.eval('D.name === "Untouched" && !D.tasks.length'), 'as it was');
  const kept = await p.eval('new Promise((res, rej) => { const q = indexedDB.open("rplan"); q.onerror = rej; q.onsuccess = () => { const db = q.result, all = [...db.objectStoreNames], x = db.transaction(all), out = []; for (const n of all) x.objectStore(n).getAllKeys().onsuccess = e => out.push(...e.target.result); x.oncomplete = () => { db.close(); res(out.join("\\n")); }; }; })');
  ok(/Untouched|My project/.test(kept) && !/practice|Website/.test(kept), kept);
  const list = await p.eval('fetch("/api/files").then(r => r.text())'); ok(!/practice|Website/.test(list), list);
  await p.close();
});
await test('a link too long for chat apps offers the file instead', async () => {
  await page.eval(`commit(m => { m.name = 'Long'; for (let i = 0; i < 300; i++) m.tasks.push(newTask(5000 + i, 'Task ' + Math.random().toString(36) + Math.random().toString(36), { x: {}, lsplits: [] })); }, 'x')`);
  await page.eval('void act("web-link")'); await waitFor(() => page.eval('/This link is very long/.test(document.querySelector("#dlg").open && document.querySelector("#dlg").innerText)'), 'the warning');
  ok(await page.eval('document.activeElement.textContent') === 'Save the file instead', 'the safe choice comes first');
  await page.shot('web-long-link'); await page.press('Cancel'); await page.eval('doUndo()');
});
await test('the menus offer it all, and an unused copy brings a quiet reminder', async () => {
  await page.eval('document.querySelector("[data-menu=project]").click()');
  const menu = await page.eval('document.querySelector("#menu").innerText');
  for (const x of ['Open or create a project…', 'Saved in this browser', 'Open from disk…', 'Save a copy to disk…']) ok(menu.includes(x), x);
  await page.shot('web-menu'); await page.eval('closeMenu(); document.querySelector("[data-act=share]").click()');
  ok(/Copy link/.test(await page.eval('document.querySelector("#dlg").innerText')), 'the link is under Share'); await page.eval('closeDialog()');
  await page.eval(`localStorage.setItem('rplan.web.copies', JSON.stringify({ [D.path]: { since: Date.now() - 8 * 864e5 } }))`);
  await edit(page, 'A week later'); await waitFor(async () => /only in this browser for a week/.test(await page.notice()), 'the reminder');
  await page.press('Later'); await edit(page, 'And on'); await sleep(200);
  ok(!/for a week/.test(await page.notice()), 'it leaves the person alone after that');
});
await test('dropping a file on the window opens it', async () => {
  await page.eval(`(() => { const t = new DataTransfer(); t.items.add(new File(['project Dropped\\nstart 2026-11-09\\ntask 1 | A | 1d\\n'], 'Dropped.plan')); for (const k of ['dragover', 'drop']) document.body.dispatchEvent(new DragEvent(k, { dataTransfer: t, bubbles: true, cancelable: true })); })()`);
  await waitFor(() => page.eval('D.name === "Dropped"'), 'the file');
});
await test('plugs into the interface’s registries', async () => {
  const bad = await page.eval(`[...REG.commands.values()].filter(c => c.id.startsWith('web-') && !(c.label() && ICON[c.icon] && COMMAND_GROUPS()[c.group] && typeof c.when() === 'boolean' && REG.actions.has(c.id))).map(c => c.id)`);
  ok(!bad.length, 'commands without a label, icon, group or action: ' + bad);
  ok(await page.eval(`[...REG.commands.keys()].filter(k => k.startsWith('web-')).length`) >= 8, 'commands');
  await page.eval('act("palette")'); await page.eval('document.querySelector("#palq").value = "backup"; palRender()');
  ok(/Download all my projects/.test(await page.eval('document.querySelector("#pal").innerText')), 'found in the palette'); await page.eval('closePalette()');
  const n = await page.eval('__saved.length'); // Ctrl+S, also while typing
  await page.eval('window.showSaveFilePicker = undefined; document.querySelector("#project").click(); document.querySelector("#pname").focus()');
  await page.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: 2 });
  await waitFor(() => page.eval(`__saved.length === ${n + 1} && /\\.plan$/.test(__saved.at(-1).name)`), 'Ctrl+S to save a copy'); await page.eval('closeMenu()');
  // Every text the web version shows has its Spanish.
  const src = fs.readFileSync(path.join(dist, 'app/web-ui.js'), 'utf8'), used = [...src.matchAll(/\b(?:W\(|btn\('[\w-]+', )'([^']+)'/g)].map(m => m[1]);
  const missing = await page.eval(`${JSON.stringify(used)}.filter(s => !STRINGS.es[s])`); ok(used.length > 50 && !missing.length, 'without translation: ' + missing);
});
// ---------- when things go wrong ----------
await test('says so when the browser can’t keep the changes, and catches up when it can', async () => {
  await page.engine(`self.realTx = db.transaction; db.transaction = () => { throw new DOMException('full', 'QuotaExceededError'); }`);
  await edit(page, 'Unsaved'); await waitFor(async () => /isn’t keeping your changes: its storage is full/.test(await page.notice()), 'the warning');
  ok(await page.eval('document.querySelector("#saved").innerText.trim()') === 'Not saved', 'the status bar does not claim it is'); await page.shot('web-storage');
  await page.engine('db.transaction = realTx'); await waitFor(async () => !/isn’t keeping/.test(await page.notice()), 'the warning to go');
  await page.reload(); ok(await page.eval('D.name') === 'Unsaved', 'the change made meanwhile is stored');
});
await test('works without any storage, with a warning', async () => {
  const p = await open(null, await profile());
  await p.cdp('Fetch.enable', { patterns: [{ urlPattern: '*/app/engine.js' }] });
  const nav = p.go(app).catch(e => e);
  // An engine whose browser refuses IndexedDB, as some private windows do.
  await waitFor(async () => { ws.addEventListener('message', async m => { const j = JSON.parse(m.data); if (j.method === 'Fetch.requestPaused' && !p.done) { p.done = true; const body = `indexedDB.open = () => { throw new DOMException('no', 'SecurityError'); };\n` + fs.readFileSync(path.join(dist, 'app/engine.js'), 'utf8'); send('Fetch.fulfillRequest', { requestId: j.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }, { name: 'Content-Security-Policy', value: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'" }], body: Buffer.from(body).toString('base64') }, j.sessionId); } }, { once: false }); return true; }, 'x');
  const e = await nav; ok(!(e instanceof Error), e?.message);
  await waitFor(async () => /storage is turned off/.test(await p.notice()), 'the warning');
  await edit(p, 'In memory'); ok(await p.eval('D.name') === 'In memory', 'still works');
  await p.close();
});
await test('restarts the engine when it stops half-way, losing only that change', async () => {
  await edit(page, 'Before');
  await page.engine(`wasm = { ...wasm, request() { throw new WebAssembly.RuntimeError('unreachable'); } }`);
  await edit(page, 'Lost');
  ok(await page.eval('D.name') === 'Before', 'the change is not made');
  ok(/Everything before it is safe/.test(await page.eval('document.querySelector("#toasts").innerText')), 'and it says so');
  await edit(page, 'After'); ok(await page.eval('D.name') === 'After', 'the next one works');
});
await test('explains itself when the engine can’t be downloaded', async () => {
  const p = await open(null, await profile());
  await p.cdp('Network.setBlockedURLs', { urls: ['*/app/rplan.wasm'] });
  await p.go(app, false); await waitFor(() => p.eval('/rplan couldn’t start/.test(document.querySelector("#web-skel")?.innerText)'), 'the message');
  await p.shot('web-no-engine'); await p.close();
});

// ---------- offline and new versions ----------
await test('reloads and edits with the network cut', async () => {
  site.close(); await page.reload();
  await edit(page, 'Offline'); await page.reload();
  ok(await page.eval('D.name') === 'Offline', 'edited and reloaded without a server');
});
await test('a new version waits for the person, and is never mixed with the old one', async () => {
  // A copy of the build with one style changed, stamped the way web/build.mjs does it.
  const next = path.join(tmp, 'next'), f = n => path.join(next, n), rd = n => fs.readFileSync(f(n), 'utf8'), sha = (n, as = 'hex') => createHash('sha256').update(fs.readFileSync(f(n))).digest(as);
  fs.cpSync(dist, next, { recursive: true });
  const old = /VERSION = '(\w+)'/.exec(rd('sw.js'))[1], names = ['app/web.css', 'app/boot.js', 'app/engine.js'];
  const sums = names.map(n => [sha(n), sha(n, 'base64')]);
  fs.appendFileSync(f('app/web.css'), ':root{--second:1}\n');
  for (const n of ['app/boot.js', 'app/engine.js', 'app/index.html', 'sw.js']) fs.writeFileSync(f(n), rd(n).replaceAll(old, 'feedfacef00d'));
  names.forEach((n, i) => { fs.writeFileSync(f('sw.js'), rd('sw.js').replace(sums[i][0], sha(n))); fs.writeFileSync(f('app/index.html'), rd('app/index.html').replace(sums[i][1], sha(n, 'base64'))); });
  // Half published: the list is new, one file is still the old one. It must not be taken.
  const half = path.join(tmp, 'half'); fs.cpSync(next, half, { recursive: true }); fs.copyFileSync(path.join(dist, 'app/web.css'), path.join(half, 'app/web.css'));
  site = await serve(port, half);
  const second = () => page.eval('getComputedStyle(document.documentElement).getPropertyValue("--second")');
  await page.eval('navigator.serviceWorker.getRegistration("/app/").then(r => r.update()).catch(() => {})'); await sleep(700);
  ok(!/New version/.test(await page.notice()), 'a half-published version is not offered');
  await page.reload(); ok(!await second(), 'and not used');
  site.dist = next;
  await page.eval('navigator.serviceWorker.getRegistration("/app/").then(r => r.update())');
  await waitFor(async () => /New version ready/.test(await page.notice()), 'the offer');
  await page.shot('web-update');
  await edit(page, 'Before the update'); ok(!await second(), 'nothing reloads by itself');
  await page.eval('window.__old = true'); await page.press('Reload');
  await waitFor(() => page.eval('!window.__old'), 'the reload'); await page.loaded();
  ok(await second() === '1', 'the new version is in use'); ok(await page.eval('D.name') === 'Before the update', 'with the work intact');
});

// ---------- the site around it ----------
await test('security headers, 404 page and files for search engines', async () => {
  const get = u => fetch(home + u), h = (await get('app/')).headers, s = (await get('')).headers;
  ok(/'wasm-unsafe-eval'/.test(h.get('content-security-policy')) && !h.get('content-security-policy').includes(', '), 'one policy for the app: ' + h.get('content-security-policy'));
  ok(!/unsafe/.test(s.get('content-security-policy')) && s.get('x-content-type-options') === 'nosniff', 'a stricter one for the site');
  ok(/must-revalidate/.test((await get('sw.js')).headers.get('cache-control')), 'updates always arrive');
  const no = await get('nothing/here'); ok(no.status === 404 && /nothing at this address/.test(await no.text()), 'the 404 page');
  ok((await get('robots.txt')).ok && (await get('sitemap.xml')).ok && (await get('_headers')).status === 404, 'robots and sitemap');
  const m = await (await get('manifest.webmanifest')).json();
  for (const i of m.icons) ok((await get(i.src.slice(1))).ok, i.src);
  const p = await open(null, await profile()); await p.cdp('Page.navigate', { url: home }); await waitFor(() => p.eval('!!document.querySelector("h1")'), 'the site'); await p.shot('web-site'); await p.close();
});
await test('the site: every link and picture is there, in both languages, and nothing sticks out', async () => {
  const seen = {}, links = new Set(), first = {};
  for (const [lang, at] of [['en', ''], ['es', 'es/']]) for (const width of [1440, 1024, 390]) {
    const p = await open(null, await profile(), { width, height: 900 });
    await p.cdp('Page.navigate', { url: home + at });
    await waitFor(() => p.eval('document.readyState === "complete" && !!document.querySelector("#mini.on")'), `the ${lang} site at ${width}`);
    first[lang + width] = await p.eval('performance.getEntriesByType("resource").filter(r => r.startTime < 3000 && !/media/.test(r.name) || /gantt|phone/.test(r.name)).reduce((n, r) => n + r.transferSize, 0) + performance.getEntriesByType("navigation")[0].transferSize');
    const f = await p.eval(`(async () => {
      for (const i of document.images) i.loading = 'eager';
      await Promise.all([...document.images].map(i => i.decode().catch(() => {})));
      return {
        lang: document.documentElement.lang, wide: document.documentElement.scrollWidth - innerWidth,
        broken: [...document.images].filter(i => !i.naturalWidth).map(i => i.currentSrc || i.src),
        sizeless: [...document.images].filter(i => !i.getAttribute('width') || !i.getAttribute('height')).map(i => i.src),
        ids: [...document.querySelectorAll('section[id]')].map(s => s.id), h1: document.querySelectorAll('h1').length,
        anchors: [...document.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href').slice(1)).filter(i => !document.getElementById(i)),
        links: [...document.querySelectorAll('a[href], link[href], source[srcset], meta[property="og:image"]')].flatMap(e => (e.srcset || e.href || e.content.replace('https://rplan.daniui.dev/', location.origin + '/')).split(',').map(u => new URL(u.trim().split(' ')[0], location.href))).filter(u => u.origin === location.origin).map(u => u.pathname),
        facts: JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent)['@type'],
      };
    })()`);
    ok(f.wide <= 0, `${lang} at ${width}: ${f.wide} px too wide`);
    ok(!f.broken.length && !f.sizeless.length, 'pictures: ' + [...f.broken, ...f.sizeless]);
    ok(f.lang === lang && f.h1 === 1 && !f.anchors.length && f.facts === 'SoftwareApplication', `${lang}: ${f.lang}, ${f.h1} titles, anchors ${f.anchors}`);
    seen[lang] = f.ids; f.links.forEach(l => links.add(l));
    await p.shot(`web-site-${lang}-${width}`); await p.close();
  }
  for (const l in seen) seen[l] = seen[l].filter(id => id !== 'video'); // the film may be in one language only
  ok(seen.en.length > 8 && String(seen.en) === String(seen.es), `the same sections: ${seen.en} / ${seen.es}`);
  for (const l of links) ok((await fetch(home + l.slice(1))).ok, l + ' is missing');
  console.log('      first screen: ' + Object.entries(first).map(([k, n]) => `${k} ${Math.round(n / 1e3)} KB`).join(', '));
  for (const [k, n] of Object.entries(first)) ok(n < 300e3, `${k}: ${Math.round(n / 1e3)} KB for the first screen`);
  const raw = await (await fetch(home)).text(); ok(!raw.includes('{{') && /class="bar/.test(raw), 'the small chart is there without scripts');
});
await test('a script that the host adds to the page is blocked, and the app opens all the same', async () => {
  for (const p of ['', 'es/', 'app/']) ok(/no-transform/.test((await fetch(home + p)).headers.get('cache-control')), '/' + p + ' asks the host not to touch it');
  const n = csp.length, p = await open(null, await profile()); site.extra = '<script src="https://counter.invalid/beacon.js"></script>';
  try {
    await p.cdp('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__blocked = 0; addEventListener("error", e => { if (e.target.tagName === "SCRIPT") __blocked++; }, true);' });
    await p.cdp('Page.navigate', { url: app + '?sample' }); await waitFor(() => p.eval('typeof D !== "undefined" && D?.tasks.length === 11 && __blocked === 1'), 'the sample, with the script blocked');
    await sleep(300); ok(await p.eval('!document.querySelector("#web-skel") && !("again" in document.documentElement.dataset) && !!document.querySelector("[data-row]")'), 'no failure screen and no second load');
  } finally { site.extra = ''; await p.close(); csp.length = n; }
});
await test('the site’s small chart: stretching, moving and starting over', async () => {
  const p = await open(null, await profile()); await p.cdp('Page.navigate', { url: home });
  await waitFor(() => p.eval('!!document.querySelector("#mini.on")'), 'the chart');
  const say = () => p.eval('document.querySelector("#mini-say").innerText'), before = await say();
  const key = (n, k, shift) => p.eval(`(() => { const b = document.querySelectorAll('#mini .bar')[${n}]; b.focus(); b.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', shiftKey: ${!!shift}, bubbles: true, cancelable: true })); })()`);
  await key(0, 'ArrowRight', true); const longer = await say(); ok(longer !== before, 'a longer critical task moves the finish: ' + longer);
  await p.eval('document.querySelector("#mini-reset").click()'); ok(await say() === before, 'start over');
  // The page scrolls smoothly to what gets the focus: the mouse waits until the chart is still.
  const box = await p.eval(`(async () => { document.querySelector('#mini').scrollIntoView({ block: 'center', behavior: 'instant' }); for (let y = NaN, still = 0; still < 10;) { await new Promise(requestAnimationFrame); const now = document.querySelector('#mini').getBoundingClientRect().y; still = now === y ? still + 1 : 0; y = now; } const r = document.querySelectorAll('#mini .bar .body')[0].getBoundingClientRect(); return { x: r.x + r.width / 3, y: r.y + r.height / 2 }; })()`);
  const mouse = (type, x) => p.cdp('Input.dispatchMouseEvent', { type, x, y: box.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  await mouse('mousePressed', box.x); await mouse('mouseMoved', box.x + 90); await mouse('mouseMoved', box.x + 160); await mouse('mouseReleased', box.x + 160);
  await waitFor(async () => await say() !== before, 'the finish to follow the drag'); await p.shot('web-site-mini'); await p.close();
});
await test('looks right on a phone, in the dark and in Spanish', async () => {
  const p = page = await open(app + '?sample', await profile(), { width: 390, height: 844, before: `localStorage.setItem('rplan.lang', 'es'); localStorage.setItem('rplan.theme', 'dark');` });
  await waitFor(() => p.eval('D.tasks.length === 11'), 'the sample');
  ok(await p.eval('D.name === "Lanzamiento del sitio web" && !D.tasks.some(t => /Launch|Build|Kickoff|design/.test(t.name))'), 'the sample is in Spanish too');
  await p.eval('void act("open")'); await waitFor(() => p.eval('/Tus proyectos[^]*Lanzamiento del sitio web\.plan/.test(document.querySelector("#dlg").innerText)'), 'the dialog');
  ok(await p.eval('document.querySelector("#dlg").scrollWidth <= innerWidth'), 'it fits');
  await sleep(200); await p.shot('web-phone-dialog'); await p.eval('closeDialog()'); await p.shot('web-phone');
});
await test('no script errors and nothing against the security policy', async () => {
  ok(!csp.length, [...new Set(csp)].slice(0, 5).join('\n      '));
  ok(!errors.length, [...new Set(errors)].slice(0, 5).join('\n      '));
});

console.log(`\n${passed} passed, ${failures} failed in ${Math.round((Date.now() - t0) / 1000)} s`);
await send('Browser.close').catch(() => {}); ws.close(); site.close();
await sleep(400);
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch (e) {}
process.exit(failures ? 1 : 0);
