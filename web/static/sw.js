"use strict";
/* Keeps one complete version of the app on this device. A new version is downloaded whole, checked file
   by file, and used only when the person says so: a page never gets files of two versions. */
const VERSION = '__VERSION__', FILES = ["__FILES__"], CACHE = 'rplan-' + VERSION;
const SHARED = 'rplan-shared', MAX_SHARED = 6e7;
const paths = new Set(FILES.map(f => f[0]));

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function download() {
  const c = await caches.open(CACHE);
  try {
    // All of them finish before a failure cleans up.
    const bad = (await Promise.allSettled(FILES.map(async ([url, sum]) => {
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok || r.redirected) throw new Error(`${url}: ${r.status}`);
      const body = await r.arrayBuffer(), headers = new Headers(r.headers);
      // While a new version is being published the host can still answer with old files.
      // (The page only has to carry the version: a host may add something of its own to HTML.)
      const same = url.endsWith('/') ? new TextDecoder().decode(body).includes(`content="${VERSION}"`) : hex(await crypto.subtle.digest('SHA-256', body)) === sum;
      if (!same) throw new Error(`${url} belongs to another version`);
      headers.delete('Content-Encoding'); headers.delete('Content-Length'); // it's stored unpacked
      await c.put(url, new Response(body, { headers }));
    }))).find(r => r.reason);
    if (bad) throw bad.reason;
  } catch (e) { await caches.delete(CACHE); throw e; }
}
addEventListener('install', e => e.waitUntil(download()));
addEventListener('activate', e => e.waitUntil((async () => {
  // Pages of the version before may still be open in other tabs: keep that one, drop the older ones.
  const old = (await caches.keys()).filter(k => k.startsWith('rplan-') && k !== CACHE && k !== SHARED);
  await Promise.all(old.slice(0, -1).map(k => caches.delete(k)));
})()));
addEventListener('message', e => { if (e.data === 'use') skipWaiting(); });

/** A file shared from another app: it stays on this device and the page asks before opening it. */
async function shared(req) {
  try {
    const f = (await req.formData()).get('file');
    if (f instanceof File && f.size < MAX_SHARED) await (await caches.open(SHARED)).put('/app/shared', new Response(f, { headers: { 'X-Name': encodeURIComponent(f.name) } }));
  } catch (e) {}
  return Response.redirect('/app/?shared', 303);
}
addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.method === 'POST' && url.pathname === '/app/share') return e.respondWith(shared(e.request));
  if (e.request.method === 'GET' && paths.has(url.pathname)) e.respondWith(caches.open(CACHE).then(c => c.match(url.pathname)).then(r => r || fetch(e.request)));
});
