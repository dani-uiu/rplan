"use strict";
/* rplan on the web. The interface asks for /api/… as it does on the desktop; here those
   requests go to the engine in this browser. Nothing is sent anywhere. */
(() => {
  const web = window.RPLAN_WEB = { build: '__BUILD__', storageOk: true, storageError: '', preview: false, current: '', failed: null, lastEdit: 0, href: location.href,
    onStorage: null, onSaved: null, onChanged: null, say: s => s, ask: null, backup: null };
  const realFetch = window.fetch.bind(window), waiting = new Map(), saving = new Map();
  const RESCUE = 'rplan.web.rescue.', mine = RESCUE + Math.random().toString(36).slice(2);
  const MAX_LINK = 1.5e6, MAX_PLAN = 4e6;
  let seq = 0, engine = null, closing = false;
  const json = (code, o) => new Response(JSON.stringify(o), { status: code, headers: { 'Content-Type': 'application/json' } });
  const local = f => { try { return f(localStorage); } catch (e) { return null; } };

  /** Every tab goes back to its own project when it's reloaded. */
  function opened(name) { if (name === web.current) return; web.current = name; if (!web.preview) try { sessionStorage.setItem('rplan.open', name); } catch (e) {} }

  function fail(kind, detail) {
    web.failed = detail || kind;
    for (const done of waiting.values()) done({ code: 503, headers: {}, body: '{"ok":false,"error":"stopped"}' });
    waiting.clear();
    const show = () => window.rplanFail(kind, kind === 'mixed' ? '' : detail);
    document.body ? show() : addEventListener('DOMContentLoaded', show);
  }

  /* ---------- plans inside links ---------- */
  const toUrl = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); };
  const fromUrl = s => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  /** Runs bytes through a (de)compressor, stopping at `max` bytes so a small link can't fill the memory. */
  web.through = async (stream, bytes, max = Infinity) => {
    const r = new Blob([bytes]).stream().pipeThrough(stream).getReader(), parts = [];
    let n = 0;
    for (let x; !(x = await r.read()).done;) { n += x.value.length; if (n > max) { r.cancel().catch(() => {}); throw new Error('too big'); } parts.push(x.value); }
    const out = new Uint8Array(n); n = 0;
    for (const p of parts) { out.set(p, n); n += p.length; }
    return out;
  };
  web.linkFor = async text => `${location.origin}/app/#p=${toUrl(await web.through(new CompressionStream('deflate-raw'), new TextEncoder().encode(text)))}`;
  web.planFrom = async code => {
    if (!code || code.length > MAX_LINK || !/^[\w-]+$/.test(code)) throw new Error('not a plan');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await web.through(new DecompressionStream('deflate-raw'), fromUrl(code), MAX_PLAN));
    if (!/^\s*(#.*\n\s*)*(project|start|task)\b/.test(text)) throw new Error('not a plan');
    return text;
  };

  /* ---------- requests ---------- */
  async function toBytes(b) {
    if (b == null) return new Uint8Array();
    if (b instanceof Uint8Array) return b.slice();
    return new Uint8Array(await new Response(b).arrayBuffer());
  }
  const ask = (msg, bytes) => new Promise(res => { const id = ++seq; waiting.set(id, res); engine.postMessage({ id, ...msg, body: bytes }); if (msg.edit) saving.set(id, msg.edit); if (closing) journal(); });
  window.fetch = async (url, o = {}) => {
    if (typeof url !== 'string' || !url.startsWith('/api/')) return realFetch(url, o);
    if (url === '/api/ping') return new Response('{"ok":true}');
    if (web.failed) return json(503, { ok: false, error: web.say('rplan couldn’t start') });
    const method = o.method || 'GET', headers = { ...o.headers }, edits = method !== 'GET' && !url.startsWith('/api/web/') && url !== '/api/open' && !headers['X-Rplan-Practice'] && !url.startsWith('/api/start/practice');
    // Texts are encoded without waiting: an edit made while the page closes has to leave right now.
    const bytes = typeof o.body === 'string' ? new TextEncoder().encode(o.body) : await toBytes(o.body);
    // An edit made inside a scenario has to come back to it, not to the plan.
    const inside = decodeURIComponent(headers['X-Rplan-Scenario'] || ''), file = inside ? `.rplan-scenarios/${web.current}/${inside}.plan` : web.current;
    const edit = url.startsWith('/api/save') && typeof o.body === 'string' && !web.preview && !headers['X-Rplan-Practice'] ? { path: file, base: headers['X-Rplan-Rev'], text: o.body } : null;
    const r = await ask({ method, url, headers, edit }, bytes);
    if (r.current != null) opened(r.current);
    if (r.stopped) return json(500, { ok: false, error: web.say('Something went wrong inside rplan, so that change wasn’t made. Everything before it is safe.') });
    if (edits && r.code === 200) { web.lastEdit = Date.now(); if (!web.preview) setTimeout(() => web.onSaved?.(r.current), 0); }
    if (url.startsWith('/api/files/') && r.code === 200) await web.onFiles?.(url.slice(11).split('?')[0], JSON.parse(new TextDecoder().decode(r.body)));
    const res = new Response(r.body, { status: r.code, headers: r.headers });
    if (r.file) res.fileName = r.file; // headers can't carry every name
    return res;
  };

  /* ---------- closing the page before an edit is stored ---------- */
  // The engine may not get to finish, so what is still on its way is also left here, and picked up at the next start.
  function journal() { if (saving.size) local(l => l.setItem(mine, JSON.stringify([...saving.values()]))); }
  function commitTyping(all) {
    const a = document.activeElement;
    if (!a?.matches?.('input,textarea') || a.value === a.defaultValue) return;
    if (a.dataset.f === 'new') { if (all && a.value.trim() && window.addTask) { const v = a.value.trim(); a.value = ''; addTask(v); } return; }
    if (all) a.blur(); else a.dispatchEvent(new Event('change', { bubbles: true }));
  }
  web.commitTyping = commitTyping;
  addEventListener('pagehide', () => { closing = true; journal(); commitTyping(true); });
  addEventListener('pageshow', e => { closing = false; if (e.persisted) engine?.postMessage({ type: 'refresh' }); });
  // Phones often end a page in the background without another word.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && matchMedia('(pointer: coarse)').matches) commitTyping(false); });
  addEventListener('beforeunload', e => { if (saving.size || (web.lastEdit && (web.preview || !web.storageOk))) e.preventDefault(); });

  /* ---------- start ---------- */
  if (!window.rplanOk) { web.failed = 'old'; return; }
  const hash = location.hash.startsWith('#p=') ? location.hash.slice(3) : null;
  web.preview = hash != null;
  if (web.preview) {
    // The views write their name after the #: keep the plan there, so reloading shows it again.
    const real = history.replaceState.bind(history);
    history.replaceState = (s, t, u) => { if (!(web.preview && typeof u === 'string' && u.startsWith('#'))) real(s, t, u); };
  }
  addEventListener('hashchange', () => { if (location.hash.startsWith('#p=')) location.reload(); });

  engine = new Worker('/app/engine.js');
  engine.onmessage = ({ data }) => {
    if (data.type === 'storage') { web.storageOk = data.ok; web.storageError = data.error; web.onStorage?.(data.ok); }
    else if (data.type === 'hello') { if (data.build !== web.build) fail('mixed'); }
    else if (data.type === 'failed') fail('engine', data.error);
    else if (data.type === 'ready') { opened(data.current); web.rescued = data.rescued; for (const k of rescued) local(l => l.removeItem(k)); web.onReady?.(); }
    else if (data.type === 'changed') web.onChanged?.(data);
    else if (waiting.has(data.id)) {
      saving.delete(data.id);
      if (!saving.size) local(l => l.removeItem(mine));
      waiting.get(data.id)(data); waiting.delete(data.id);
    }
  };
  engine.onerror = e => fail('engine', e.message);
  web.engine = engine;
  const rescued = web.preview ? [] : local(l => Object.keys(l).filter(k => k.startsWith(RESCUE))) || [];
  const rescue = rescued.flatMap(k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return []; } });
  (async () => {
    let plan = null;
    if (web.preview) try { plan = await web.planFrom(hash); } catch (e) { return fail('link'); }
    let open = null; try { open = sessionStorage.getItem('rplan.open'); } catch (e) {}
    web.fresh = open == null; // a new visit, not a page loaded again
    engine.postMessage({ type: 'start', open, rescue, plan, name: document.documentElement.lang === 'es' ? 'Mi proyecto.plan' : '' });
    try {
      const r = await realFetch('/app/rplan.wasm');
      if (!r.ok) throw new Error(`rplan.wasm: ${r.status}`);
      const b = await r.arrayBuffer();
      if (crypto.subtle && [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('') !== '__WASM__') return fail('mixed');
      engine.postMessage({ type: 'module', module: await WebAssembly.compile(b) });
    } catch (e) { fail('engine', e.message); }
  })();
})();
