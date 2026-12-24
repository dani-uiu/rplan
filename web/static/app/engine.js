"use strict";
/* rplan's engine on the web: runs the WebAssembly build in a worker, so long work never
   freezes the page, and keeps the project files in this browser (IndexedDB).
   Messages in: { id, method, url, headers, body } or { type: 'start' | 'module' | 'refresh' | 'retry' }.
   Messages out: { id, code, headers, body, … } or { type: 'hello' | 'ready' | 'storage' | 'changed' | 'failed' }. */

const HISTORY = '.rplan-history/';
const STALE = 'the file changed on disk since you loaded it — reloaded the latest version';
const enc = new TextEncoder(), dec = new TextDecoder();
let first = 'My project.plan'; // the project of someone who has none yet
let wasm = null, module = null, db = null, stored = true, preview = false;
let current = '';            // the project this tab has open
const files = new Map();     // name → { name, at, text }: the last good version of every file
const pending = new Map();   // changes that aren't in the browser's storage yet
const base = new Map();      // name → time of the version in storage that ours comes from
postMessage({ type: 'hello', build: '__BUILD__' });

/* ---------- calling the engine ---------- */
function send(name, bytes) {
  if (typeof bytes === 'string') bytes = enc.encode(bytes);
  const p = wasm.alloc(bytes.length);
  new Uint8Array(wasm.memory.buffer, p, bytes.length).set(bytes);
  return wasm[name](p, bytes.length);
}
function take(p) {
  const len = new DataView(wasm.memory.buffer).getUint32(p, true);
  const out = new Uint8Array(wasm.memory.buffer, p + 4, len).slice();
  wasm.release(p);
  return out;
}
const put = f => send('put', `${f.name}\n${f.at}\n${f.text}`);

/** A line at a time from a buffer that also holds raw text. */
function reader(b) {
  let i = 0;
  return {
    more: () => i < b.length,
    line() { let j = b.indexOf(10, i); if (j < 0) j = b.length; const s = dec.decode(b.subarray(i, j)); i = j + 1; return s; },
    bytes(n) { const s = b.subarray(i, i + n); i += n; return s; },
    rest: () => b.slice(i),
  };
}
function changes() {
  const r = reader(take(wasm.changes())), open = r.line(), list = [];
  while (r.more()) {
    const name = r.line(), at = +r.line(), n = +r.line();
    if (name.startsWith('.practice/')) { if (n > 0) r.bytes(n); continue; } // the plan of the tour is never kept
    list.push(n < 0 ? { name, at: Date.now() * 1000, gone: true } : { name, at, text: dec.decode(r.bytes(n)) });
  }
  return { open, list };
}
function request(method, url, headers = {}, body = new Uint8Array()) {
  if (typeof body === 'string') body = enc.encode(body);
  const head = enc.encode(`${method} ${url}\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\n`).join('')}\n`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head); all.set(body, head.length);
  const r = reader(take(send('request', all))), first = r.line(), sp = first.indexOf(' ');
  const out = { code: +first.slice(0, sp), headers: { 'Content-Type': first.slice(sp + 1) } };
  for (let l; (l = r.line());) {
    const c = l.indexOf(': '), k = l.slice(0, c), v = l.slice(c + 2), name = k === 'Content-Disposition' && /filename="(.*)"$/.exec(v);
    if (name) out.file = name[1]; else out.headers[k] = v;
  }
  out.body = r.rest();
  return out;
}
/** Starts the engine, or starts it again after it stopped half-way, with the last good files. */
async function start() {
  wasm = (await WebAssembly.instantiate(module, { env: { js_now_ms: () => Date.now(), js_utc_offset_min: () => new Date().getTimezoneOffset() } })).exports;
  files.forEach(put);
  send('open', current);
}

/* ---------- this browser's storage ---------- */
const wait = q => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
async function openDb() {
  const q = indexedDB.open('rplan', 1);
  q.onupgradeneeded = () => { q.result.createObjectStore('files', { keyPath: 'name' }); q.result.createObjectStore('meta'); };
  const d = await wait(q);
  // Another tab may need to upgrade it later: don't stand in the way.
  d.onversionchange = d.onclose = () => { d.close(); if (db === d) db = null; };
  return d;
}
async function readAll() {
  const tx = db.transaction(['files', 'meta']);
  const [list, last] = await Promise.all([wait(tx.objectStore('files').getAll()), wait(tx.objectStore('meta').get('last'))]);
  return { list, last };
}
/** Takes over a version that is already in storage. */
function adopt(f, name = f?.name) {
  pending.delete(name);
  if (!f || f.gone) { files.delete(name); base.delete(name); if (wasm) { send('remove', name); changes(); } }
  else { files.set(name, f); base.set(name, f.at); if (wasm) put(f); }
}
/** Tells the page when its changes stop (or start again) being kept. */
function storage(ok, e) { if (ok !== stored) { stored = ok; postMessage({ type: 'storage', ok, error: String(e?.name || e?.message || e || '') }); } }

/** Notes what the engine changed and stores it. False: another tab had stored something newer, which is now loaded. */
async function persist({ open, list }) {
  const moved = open !== current;
  current = open;
  for (const f of list) { if (f.gone) files.delete(f.name); else files.set(f.name, f); if (!preview) pending.set(f.name, f); }
  if (preview || (!moved && !pending.size)) return true;
  let clash = null;
  const batch = [...pending.values()];
  try {
    db ||= await openDb();
    const tx = db.transaction(['files', 'meta'], 'readwrite', { durability: 'strict' }), store = tx.objectStore('files');
    const end = new Promise((res, rej) => { tx.oncomplete = res; tx.onabort = () => rej(tx.error || new Error('aborted')); });
    end.catch(() => {});
    // Storage runs one change at a time for all tabs, so this check can't be overtaken.
    const there = await Promise.all(batch.map(f => wait(store.get(f.name))));
    // (A project deleted in another tab while it's being edited here comes back.)
    if (batch.some((f, i) => there[i] && there[i].at !== (base.get(f.name) || 0))) { clash = there; tx.abort(); }
    else {
      for (const f of batch) f.gone ? store.delete(f.name) : store.put(f);
      tx.objectStore('meta').put(current, 'last');
      await end;
    }
  } catch (e) { if (!clash) { storage(false, e); return true; } }
  if (clash) {
    // After a time without storage this tab may hold a lot of work: keep it as a separate project.
    const kept = stored ? [] : batch.filter(f => !f.gone && /\.plan$/i.test(f.name));
    batch.forEach((f, i) => adopt(clash[i], f.name));
    if (!files.has(current)) send('open', current);
    for (const f of kept) { const name = freeName(f.name); put({ ...f, name }); pending.set(name, { ...f, name }); }
    await persist({ open: current, list: [...pending.values()] });
    return false;
  }
  for (const f of batch) { if (pending.get(f.name) === f) pending.delete(f.name); f.gone ? base.delete(f.name) : base.set(f.name, f.at); }
  storage(true);
  if (batch.length) tabs?.postMessage(batch);
  return true;
}

/* ---------- other tabs: their changes show up here like an edit made on disk ---------- */
const tabs = 'BroadcastChannel' in self ? new BroadcastChannel('rplan-files') : null;
function fromStorage(list) {
  // Messages can arrive after this tab already stored something newer.
  const news = list.filter(f => f.gone ? files.has(f.name) && !(base.get(f.name) > f.at) : f.at > (files.get(f.name)?.at || 0));
  if (!news.length || preview) return;
  news.forEach(f => adopt(f));
  let gone = null;
  if (!files.has(current)) {
    gone = current; current = plans()[0]?.name || first;
    send('open', current); persist(changes());
  }
  postMessage({ type: 'changed', names: news.map(f => f.name), gone, current });
}
if (tabs) tabs.onmessage = e => ready.then(() => fromStorage(e.data));

/* ---------- names ---------- */
const plans = () => [...files.values()].filter(f => /\.plan$/i.test(f.name) && !f.name.includes('/')).sort((a, b) => b.at - a.at);
/** A file name this project can have, that no other project uses. */
function freeName(name) {
  let stem = name.replace(/^.*[\\/]/, '').replace(/\.(plan|xml|xlsx|csv|tsv|pod|xer|gan|mspdi|json|txt)$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 100) || 'Project';
  const used = new Set([...files.keys(), ...pending.keys()].map(n => n.toLowerCase()));
  for (let n = 1; ; n++) { const f = `${stem}${n > 1 ? ` (${n})` : ''}.plan`; if (!used.has(f.toLowerCase())) return f; }
}
const historyOf = name => `${HISTORY}${name}.history`;
const decode = b => new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8').decode(b);
const now = () => Date.now() * 1000;

/* ---------- what only the web version asks for ---------- */
const reply = (code, o) => ({ code, headers: { 'Content-Type': 'application/json' }, body: enc.encode(JSON.stringify(o)) });
const errorOf = r => { try { return JSON.parse(dec.decode(r.body)).error; } catch (e) { return ''; } };
/** Adds a project from a file's contents, without opening it. Returns its name, or throws why it can't be read. */
function addProject(name, body, rawText) {
  const back = current, target = freeName(name);
  let list = [], r;
  if (/\.(plan|txt)$/i.test(name)) {
    const f = { name: target, at: now(), text: rawText ?? decode(body) };
    put(f); send('open', target); list = [f];
    r = request('GET', '/api/project');
  } else {
    send('open', target);
    r = request('POST', `/api/import?name=${encodeURIComponent(name)}`, {}, body);
    if (r.code === 200) send('remove', historyOf(target)); // of the empty project it was read into
  }
  if (r.code !== 200) { send('remove', target); send('remove', historyOf(target)); }
  send('open', back);
  const more = changes();
  if (r.code !== 200) throw new Error(errorOf(r) || 'not a project');
  for (const f of more.list) if (!f.gone && !list.some(x => x.name === f.name)) list.push(f);
  for (const f of list) { files.set(f.name, f); pending.set(f.name, f); }
  return target;
}
const flush = () => persist({ open: current, list: [] });
const refused = e => { if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError) throw e; return reply(400, { ok: false, error: e.message }); };
const WEB = {
  // Needs no engine: this is also the way out when it doesn't start.
  files: q => reply(200, { ok: true, current, files: [...files.values()].filter(f => !q.has('name') || f.name === q.get('name')) }),
  async add(q, body) {
    try { const file = addProject(q.get('name') || 'Project.plan', body); await flush(); return reply(200, { ok: true, file }); }
    catch (e) { return refused(e); }
  },
  /** A backup: never replaces anything; what is already here, word for word, is skipped. */
  async restore(q, body) {
    const list = JSON.parse(dec.decode(body)), out = { ok: true, added: [], same: 0, bad: [] };
    const olds = new Map(list.filter(f => f.name.startsWith(HISTORY)).map(f => [f.name, f.text]));
    for (const f of list) {
      if (f.name.startsWith(HISTORY)) continue;
      if (plans().some(x => x.text === f.text)) { out.same++; continue; }
      try {
        const name = addProject(f.name, null, f.text), old = olds.get(historyOf(f.name));
        if (old) { const h = { name: historyOf(name), at: now(), text: old }; put(h); files.set(h.name, h); pending.set(h.name, h); }
        out.added.push(name);
      } catch (e) { refused(e); out.bad.push(f.name); }
    }
    await flush();
    return reply(200, out);
  },
  /** New contents for a project, from its file on disk. The old ones stay in its history. */
  async replace(q, body) {
    const back = current, name = q.get('name');
    if (!files.has(name)) return reply(400, { ok: false, error: `“${name}” doesn't exist any more` });
    send('open', name);
    send('remember', `${name}\n${q.get('note') || 'Edit'}`);
    const r = request('POST', '/api/save?note=' + encodeURIComponent(q.get('note') || 'Edit'), {}, body);
    send('open', back);
    if (!(await persist(changes()))) return reply(409, { ok: false, error: STALE });
    return r.code === 200 ? reply(200, { ok: true }) : reply(400, { ok: false, error: errorOf(r) });
  },
  /** A plan that came in a link becomes a project of this browser. */
  async keep(q, body) {
    const text = dec.decode(body), shown = current;
    preview = false;
    files.clear(); send('remove', shown); send('remove', historyOf(shown)); changes();
    try { db ||= await openDb(); for (const f of (await readAll()).list) adopt(f); } catch (e) { storage(false, e); }
    const file = freeName(shown), f = { name: file, at: now(), text };
    put(f); send('open', file);
    await persist({ open: file, list: [f, ...changes().list] });
    return reply(200, { ok: true, file });
  },
};

/* ---------- start ---------- */
/** Edits that were on their way when a page closed: apply them, or keep them apart if the project moved on. */
async function rescue(list) {
  const out = [];
  for (const { path, base: rev, text } of list) {
    if (!path || !text) continue;
    const open = current, before = files.get(path);
    if (before && String(before.at) === String(rev)) {
      send('open', path);
      const r = request('POST', '/api/save?note=Edit', { 'X-Rplan-Rev': rev }, text);
      send('open', open);
      await persist(changes());
      if (r.code === 200 && files.get(path)?.text !== before.text) out.push(path);
    } else {
      // Often it did get stored, just before the page went away. Compare as the engine writes it.
      const tmp = freeName(path);
      send('open', tmp);
      const r = request('POST', '/api/save?note=Edit', {}, text);
      send('open', open);
      const mine = changes().list.find(f => f.name === tmp);
      if (r.code === 200 && mine && ![...files.values()].some(f => f.name === path && f.text === mine.text)) { files.set(tmp, mine); pending.set(tmp, mine); await flush(); out.push(tmp); }
      else { send('remove', tmp); send('remove', historyOf(tmp)); changes(); }
    }
  }
  return out;
}
let haveModule, haveStart;
const gotModule = new Promise(r => haveModule = r), gotStart = new Promise(r => haveStart = r);
const loaded = gotStart.then(async ({ open, plan, name }) => {
  if (name) first = name;
  if (plan != null) {
    preview = true;
    const name = /^\s*project\s+(.+)$/m.exec(plan)?.[1] || 'Shared plan';
    current = freeName(name); files.set(current, { name: current, at: now(), text: plan });
    return;
  }
  let last = null;
  try { db = await openDb(); const all = await readAll(); last = all.last; for (const f of all.list) adopt(f); } catch (e) { storage(false, e); }
  current = [open, last].find(n => n && files.has(n)) || plans()[0]?.name || first;
});
const ready = (async () => {
  const [s] = await Promise.all([gotStart, loaded, gotModule]);
  await start();
  await persist(changes());
  let rescued = [];
  try { rescued = await rescue(s.rescue || []); } catch (e) { await start(); }
  postMessage({ type: 'ready', current, rescued });
})();
ready.catch(e => postMessage({ type: 'failed', error: String(e?.message || e) }));

async function answer({ method, url, headers, body }) {
  if (url.startsWith('/api/web/')) {
    const u = new URL(url, 'http://x'), op = u.pathname.slice(9);
    if (op === 'files') { await loaded; return WEB.files(u.searchParams); }
    await ready;
    return Object.hasOwn(WEB, op) ? WEB[op](u.searchParams, body) : reply(404, { ok: false, error: 'not found' });
  }
  await ready;
  const r = request(method, url, headers, body);
  // Answer once it's stored: "Saved" has to be true.
  return (await persist(changes())) ? r : reply(409, { ok: false, error: STALE });
}
let queue = Promise.resolve();
onmessage = ({ data }) => {
  if (data.type === 'start') return haveStart(data);
  if (data.type === 'module') { module = data.module; return haveModule(); }
  // One at a time and in order, like the desktop server's lock.
  if (data.type === 'refresh') { queue = queue.then(() => ready).then(async () => { if (db && !preview) { const { list } = await readAll(), names = new Set(list.map(f => f.name)); fromStorage([...list, ...[...base.keys()].filter(n => !names.has(n)).map(name => ({ name, gone: true, at: now() }))]); } }).catch(() => {}); return; }
  if (data.type === 'retry') { queue = queue.then(() => ready).then(flush).catch(() => {}); return; }
  const files_only = data.url?.startsWith('/api/web/files');
  const run = async () => {
    let r;
    try { r = await answer(data); }
    catch (e) {
      // The engine stopped half-way: start it again from the last good files, so nothing else is lost.
      console.warn('rplan engine restarted:', e);
      r = reply(500, { ok: false, error: String(e?.message || e) }); r.stopped = true;
      try { if (module) await start(); } catch (e2) { postMessage({ type: 'failed', error: String(e2?.message || e2) }); }
    }
    postMessage({ id: data.id, current, ...r }, [r.body.buffer]);
  };
  if (files_only) run(); else queue = queue.then(run);
};
