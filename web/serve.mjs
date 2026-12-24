// Serves web/dist on this computer the way the host does (types, compression, revalidation,
// _headers, 404 page): `node web/serve.mjs [port]`.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', mp4: 'video/mp4', ico: 'image/x-icon', json: 'application/json', webmanifest: 'application/manifest+json', txt: 'text/plain; charset=utf-8', xml: 'application/xml' };

/** Every rule that matches applies, in byte order of its pattern. Repeated headers are joined; `! Name` drops what came before. */
function headersFor(dist, url) {
  const file = path.join(dist, '_headers'), rules = [], out = new Map([['cache-control', 'public, max-age=0, must-revalidate']]);
  for (const l of fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : []) {
    if (!l.trim() || l.trim().startsWith('#')) continue;
    if (/^\S/.test(l)) rules.push([l.trim(), []]); else rules.at(-1)[1].push(l.trim());
  }
  for (const [pattern, lines] of rules.sort((a, b) => Buffer.compare(Buffer.from(a[0]), Buffer.from(b[0])))) {
    if (!new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(url)) continue;
    for (const l of lines.filter(l => l.startsWith('! '))) out.delete(l.slice(2).trim().toLowerCase());
    for (const l of lines.filter(l => !l.startsWith('! '))) { const i = l.indexOf(':'), k = l.slice(0, i).trim().toLowerCase(), v = l.slice(i + 1).trim(); out.set(k, out.has(k) && k !== 'cache-control' ? `${out.get(k)}, ${v}` : v); }
  }
  return out;
}

export function serve(port = 0, dist = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist')) {
  const self = { dist, sent: 0, paths: [], extra: '' }; // `extra`: what a host may add to every page
  const srv = http.createServer((req, res) => {
    let url; try { url = decodeURIComponent(req.url.split('?')[0]); } catch (e) { res.writeHead(400).end(); return; }
    let f = path.join(self.dist, url), code = 200;
    if (!f.startsWith(self.dist)) { res.writeHead(403).end(); return; }
    const go = to => res.writeHead(307, { Location: to }).end();
    if (/\/index(\.html)?$/.test(url) && fs.existsSync(path.join(path.dirname(f), 'index.html'))) return go(url.replace(/index(\.html)?$/, ''));
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) {
      if (!url.endsWith('/')) return go(url + '/');
      f = path.join(f, 'index.html');
    }
    if (!fs.existsSync(f) || !['GET', 'HEAD'].includes(req.method) || /\/(_headers|\.assetsignore)$/.test(url)) { code = req.method === 'POST' ? 405 : 404; f = path.join(self.dist, '404.html'); }
    const file = fs.readFileSync(f), body = self.extra && f.endsWith('.html') ? Buffer.from(String(file).replace('</body>', self.extra + '</body>')) : file, etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`, type = TYPES[f.split('.').pop()] || 'application/octet-stream';
    for (const [k, v] of headersFor(self.dist, url)) res.setHeader(k, v);
    res.setHeader('ETag', etag); res.setHeader('Vary', 'Accept-Encoding');
    self.paths.push(url);
    if (code === 200 && req.headers['if-none-match'] === etag) { res.writeHead(304).end(); return; }
    const pack = /gzip/.test(req.headers['accept-encoding'] || '') && !/image\/(png|x-icon|webp|jpeg)|video/.test(type), out = pack ? zlib.gzipSync(body) : body;
    if (pack) res.setHeader('Content-Encoding', 'gzip');
    self.sent += out.length;
    res.writeHead(code, { 'Content-Type': type, 'Content-Length': out.length }).end(req.method === 'HEAD' ? undefined : out);
  });
  return new Promise((ok, no) => { srv.on('error', no); srv.listen(port, '127.0.0.1', () => ok(Object.assign(self, { url: `http://127.0.0.1:${srv.address().port}/`, close: () => { srv.closeAllConnections(); srv.close(); } }))); });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`web/dist at ${(await serve(+process.argv[2] || 7961)).url}`);
