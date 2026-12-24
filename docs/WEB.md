# The web version

The site is at `/` and the app at `/app/`. The app is the desktop interface plus the engine as
WebAssembly. There is no server behind it: the host only sends files, and plans never leave the browser.

```
rustup target add wasm32-unknown-unknown     # once
node web/build.mjs                           # → web/dist (--no-wasm reuses the last engine)
node web/serve.mjs 7961                      # serves it like the host does
node tests/web_test.mjs --shots <dir>        # end-to-end tests, against web/dist
cd web && wrangler deploy                    # publish what is in web/dist
```

## Pieces

| File | What it does |
|---|---|
| `web/build.mjs` | Puts `web/dist` together from `web/static`, `src/ui`, `assets` and the engine. Adds the web parts to the page, fingerprints every script, and stamps the version. |
| `static/app/check.js` | First script. Theme, and the full-page messages when rplan can't run. Written for old browsers. |
| `static/app/boot.js` | Turns `fetch('/api/…')` into messages to the engine. Reads and writes links. Catches edits while a page closes. |
| `static/app/engine.js` | Worker: runs the engine and stores the files. |
| `static/app/web-ui.js` | Everything only the web has: files on disk, links, backup, notices, updates. Loaded last. |
| `static/sw.js` | Offline use and updates. |
| `web/src/lib.rs` | The few functions the worker calls. |

The web plugs into the interface like any feature: commands, menus, dialogs and actions called `web-…`
in the registries, and its own answers in `HOST` (see ARCHITECTURE.md). `window.RPLAN_WEB` exists only
on the web. `boot.js` tells it when a project is renamed or deleted (`onFiles`), so what is known about
its file on disk moves along. The browser has no trash: a deleted project is gone.

The first visit has to stay under 400 KB compressed, and a test measures it (gzip, the service worker
included). The build drops comment lines from scripts and styles, and the engine is built for size.

## The site

`static/index.html` and `static/es/index.html` have the same sections, and a test compares them. The build
fills in the marks between double braces:

- `pic` and `hero`: the picture in the page's language, light and dark, with its size.
- `mini`: the first drawing of the small chart, made by `static/site.js`, so it is there without scripts.
- `if onsale`: what the line about the desktop app says. `ON_SALE` at the top of `web/build.mjs` turns it on; do it
  when the installers are on sale, and add the link to the store in both pages.
- `if video`: the video, shown when `static/media/film-<language>.mp4` exists (with its poster, a `.jpg` of the same name; both stay out of the repository, and Cloudflare takes files of up to 25 MB).

The pictures come from the real app: `node scripts/screenshots.mjs [path to rplan]` draws them all again,
and `--only gantt,why` just some. The first screen has to stay under 300 KB, and a test measures it.

## Where the data is

IndexedDB `rplan`: `files` (`name`, `at`, `text`; one record per project and one per history) and `meta`
(`last`, the project opened last). IndexedDB `rplan-links`: projects tied to a file on disk.
`sessionStorage` `rplan.open`: this tab's project. Without it the visit is new and starts on Home. The plan of the tour
(`.practice/…`) lives only in the engine's memory: `changes()` in `engine.js` skips it.

What keeps it safe:

- **"Saved" means stored.** The worker answers an edit after the storage transaction has finished.
- **Two tabs.** Each has its own engine. A write first checks, inside the transaction, that the stored
  version is the one it comes from; if not, the edit gets the same 409 as on the desktop. Other tabs hear
  about changes through a `BroadcastChannel`.
- **Closing right after typing.** On `pagehide` the field is committed and whatever is on its way is also
  written to `localStorage`. The next start applies it, or keeps it as a separate project if the original changed.
- **No storage, or full.** Edits stay in memory, the strip says so, and every later request tries again.
- **The engine stops half-way.** It is started again from the last good files. Only that change is lost.
- **Files on disk.** Before writing, the file is compared with what both sides last agreed on. If both
  changed, the person chooses.
- **Only copy.** After the first edit the browser is asked to keep the data. A project that has lived a week
  only in the browser brings a reminder.

## Links

`/app/#p=<deflate-raw, base64url>`. The part after `#` isn't sent to the host. A link is read with a limit
(1.5 MB packed, 4 MB unpacked) and the plan runs in memory until "Keep a copy". Also `/app/?new`,
`/app/?sample`, and `/app/?template=<id>`, which calls `startTemplate(id)` if the interface has it.

## Versions

The service worker's scope is `/app/`, so the site can change on its own. It keeps the files listed in
`sw.js`, checks each fingerprint while downloading, and refuses the whole set if one doesn't match. The new
version waits until someone presses "Reload". On a first visit, the page's `integrity` attributes and the
build number in the worker do the same job.

If the host changes scripts or styles on the way (minifying, injecting), the fingerprints stop matching and
updates never arrive. Leave those options off for this domain.

## Headers

`static/_headers`. Every matching rule applies and repeated headers are joined, so `/app/*` first removes the
site's `Content-Security-Policy` with `!`. Files use the host's default caching: always revalidated.
The pages add `no-transform`: without it the host puts a counting script in them. The policy blocks it, but it
has no business there; `check.js` and `boot.js` only mind the files of rplan itself.
The site's policy allows no inline scripts or styles.
