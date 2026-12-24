// Builds the web version into web/dist: `node web/build.mjs`. Needs Rust with the
// wasm32-unknown-unknown target (`rustup target add wasm32-unknown-unknown`) and Node 22+.
// `--no-wasm` reuses the engine of the last build.
//
//   /            the site
//   /app/        the app: the desktop interface plus the engine as WebAssembly
//   /ui/         the interface's scripts and styles, the same files the desktop app has built in
//
// The pages of the site have a few marks that are filled in here (see `sitePage`).

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

/** Whether the desktop installers are on sale. Until they are, the site says so and points to "Build it" in the README. */
const ON_SALE = false;

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => path.join(root, ...p), dist = at('web/dist');
const read = p => fs.readFileSync(at(p), 'utf8');
const sha = (b, as = 'hex') => createHash('sha256').update(b).digest(as);

if (!process.argv.includes('--no-wasm')) {
  // Its own target folder: `cargo build` of the desktop app doesn't have to wait for it.
  execFileSync('cargo', ['build', '--profile', 'web', '--target', 'wasm32-unknown-unknown', '-p', 'rplan-web'], { cwd: root, stdio: 'inherit', env: { ...process.env, CARGO_TARGET_DIR: at('target/wasm') } });
}
fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(at('web/static'), dist, { recursive: true });
fs.copyFileSync(at('target/wasm/wasm32-unknown-unknown/web/rplan_web.wasm'), path.join(dist, 'app/rplan.wasm'));
fs.cpSync(at('src/ui'), path.join(dist, 'ui'), { recursive: true, filter: f => !f.endsWith('index.html') });
for (const [from, to] of [['rplan.ico', 'favicon.ico'], ['rplan.svg', 'favicon.svg'], ['rplan.png', 'icon.png']]) fs.copyFileSync(at('assets', from), path.join(dist, to));

// ---------- the site ----------
/** Width and height of a WebP file, so pages keep the place of a picture that hasn't arrived. */
function webpSize(f) {
  const b = fs.readFileSync(f), kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8L') { const n = b.readUInt32LE(21); return [(n & 0x3fff) + 1, ((n >> 14) & 0x3fff) + 1]; }
  if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  throw new Error(`${f} isn't a WebP picture`);
}
/** What the marks in a page of the site stand for:
 *    {{pic name | text for who can't see it}}   a picture from media/, light and dark, in the page's language
 *    {{hero | text}}                            the same for the first one, with sizes for small screens
 *    {{mini}}                                   the small chart of site.js as it is before anyone touches it
 *    {{if onsale}} … {{else}} … {{end}}       also `video`: media/film-<language>.mp4 exists */
function sitePage(name) {
  const f = path.join(dist, name), es = name.startsWith('es/'), lang = es ? 'es' : 'en', on = { onsale: ON_SALE, video: fs.existsSync(path.join(dist, `media/film-${lang}.mp4`)) };
  const src = (n, dark, small = '') => `/media/${n}-${lang}-${dark ? 'dark' : 'light'}${small}.webp`, size = n => webpSize(path.join(dist, src(n)));
  const box = {}; vm.runInNewContext(read('web/static/site.js'), box);
  let s = fs.readFileSync(f, 'utf8').replace(/\{\{if (\w+)\}\}([^]*?)(?:\{\{else\}\}([^]*?))?\{\{end\}\}\n?/g, (_, k, yes, no = '') => { if (!(k in on)) throw new Error(`${name}: {{if ${k}}}?`); return on[k] ? yes : no; });
  s = s.replace(/\{\{pic (\w+) \| (.*?)\}\}/g, (_, n, alt) => { const [w, h] = size(n); return `<picture><source srcset="${src(n, 1)}" media="(prefers-color-scheme: dark)"><img src="${src(n)}" width="${w / 2}" height="${h / 2}" alt="${alt}" loading="lazy" decoding="async"></picture>`; });
  s = s.replace(/\{\{hero \| (.*?)\}\}/, (_, alt) => {
    const [w, h] = size('gantt'), [pw, ph] = size('phone'), set = d => `${src('gantt', d, '-small')} ${w / 2}w, ${src('gantt', d)} ${w}w`, sizes = 'sizes="(min-width: 1360px) 1280px, 95vw"';
    return `<picture><source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="${src('phone', 1)}" width="${pw / 2}" height="${ph / 2}"><source media="(max-width: 640px)" srcset="${src('phone')}" width="${pw / 2}" height="${ph / 2}"><source media="(prefers-color-scheme: dark)" srcset="${set(1)}" ${sizes}><img src="${src('gantt', 0, '-small')}" srcset="${set(0)}" ${sizes} width="${w / 2}" height="${h / 2}" alt="${alt}" fetchpriority="high"></picture>`;
  });
  s = s.replace('{{preload}}', () => [0, 1].flatMap(d => {
    const dark = `(prefers-color-scheme: ${d ? 'dark' : 'light'})`;
    return [`<link rel="preload" as="image" type="image/webp" href="${src('phone', d)}" media="(max-width: 640px) and ${dark}" fetchpriority="high">`,
      `<link rel="preload" as="image" type="image/webp" href="${src('gantt', d, '-small')}" imagesrcset="${src('gantt', d, '-small')} ${size('gantt')[0] / 2}w, ${src('gantt', d)} ${size('gantt')[0]}w" imagesizes="(min-width: 1360px) 1280px, 95vw" media="(min-width: 641px) and ${dark}" fetchpriority="high">`];
  }).join('\n')).replace('{{mini}}', () => box.miniHtml(lang)).replaceAll('{{version}}', () => read('Cargo.toml').match(/^version = "([^"]+)"/m)[1]);
  const left = s.match(/\{\{.*?\}\}/); if (left) throw new Error(`${name}: ${left[0]}?`);
  fs.writeFileSync(f, s);
}
for (const p of ['index.html', 'es/index.html', '404.html']) sitePage(p);

// Comments are for whoever reads the source, not for whoever downloads the app. Only whole lines go:
// text inside a string is never touched, because no string here has a line that starts like a comment.
const slim = s => s.replace(/^[ \t]*\/\*[\s\S]*?\*\/[ \t]*\r?\n/gm, '').replace(/^[ \t]*\/\/.*\r?\n/gm, '').replace(/^[ \t]*\r?\n/gm, '');
for (const d of ['app', 'ui']) for (const n of fs.readdirSync(path.join(dist, d)).filter(n => /\.(js|css)$/.test(n))) {
  const f = path.join(dist, d, n), s = slim(fs.readFileSync(f, 'utf8'));
  if (n.endsWith('.js')) new vm.Script(s, { filename: n }); // still reads as a script
  fs.writeFileSync(f, s);
}

// The same page as the desktop app, plus what the web needs around it.
const insert = (html, where, what) => { if (!html.includes(where)) throw new Error(`src/ui/index.html has no ${where}`); return html.replace(where, () => what); };
let page = read('src/ui/index.html').replace('__RPLAN_TOKEN__', '').replace(/<link rel="icon" href="\/favicon\.ico"[^>]*>\n?/, '');
page = insert(page, '<title>', `<meta name="rplan-build" content="__BUILD__">
<meta name="description" content="rplan, a fast project scheduler. Your plans stay in this browser.">
<meta name="robots" content="noindex">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="rplan">
<link rel="manifest" href="/manifest.webmanifest">
<script src="/app/check.js"></script>
<link rel="preload" href="/app/rplan.wasm" as="fetch" crossorigin>
<link rel="stylesheet" href="/app/web.css">
<title>`);
page = page.replace(/<body[^>]*>/, b => `${b}
<div id="web-skel" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
<noscript><p>rplan needs JavaScript: it runs entirely in your browser. · rplan necesita JavaScript: funciona por completo en tu navegador.</p></noscript>`);
page = insert(page, '<script src="/ui/', '<script src="/app/boot.js"></script>\n<script src="/ui/');
page = insert(page, '</body>', '<script src="/app/web-ui.js"></script>\n</body>');

// The version changes whenever any part of the app does. The service worker keeps exactly these
// files; the site around the app isn't part of it, so it can change without an update.
const list = d => fs.readdirSync(path.join(dist, d), { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => path.relative(dist, path.join(f.parentPath, f.name)).replaceAll('\\', '/'));
const parts = [...list('app'), ...list('ui'), 'manifest.webmanifest', 'favicon.svg'].sort();
const file = f => path.join(dist, f), all = createHash('sha256').update(page).update(read('web/static/sw.js'));
for (const f of parts) all.update(f).update(fs.readFileSync(file(f)));
const version = all.digest('hex').slice(0, 12);

const stamp = (f, pairs) => { let s = fs.readFileSync(file(f), 'utf8'); for (const [a, b] of pairs) { if (!s.includes(a)) throw new Error(`${f} has no ${a}`); s = s.replaceAll(a, b); } fs.writeFileSync(file(f), s); };
stamp('app/engine.js', [['__BUILD__', version]]);
stamp('app/boot.js', [['__BUILD__', version], ['__WASM__', sha(fs.readFileSync(file('app/rplan.wasm')))]]);
// The page knows the fingerprint of every script and style: files of another version don't load.
page = page.replace('__BUILD__', version).replace(/<(script|link)\b[^>]*?(?:src|href)="(\/(?:ui|app)\/[^"]+\.(?:js|css))"/g, (tag, _, f) => `${tag} integrity="sha256-${sha(fs.readFileSync(file(f)), 'base64')}"`);
fs.writeFileSync(file('app/index.html'), page);
const files = [['/app/', ''], ...parts.map(f => ['/' + f, sha(fs.readFileSync(file(f)))])];
stamp('sw.js', [['__VERSION__', version], ['["__FILES__"]', JSON.stringify(files)]]);
console.log(`web/dist: ${files.length} files in the app, version ${version}`);
