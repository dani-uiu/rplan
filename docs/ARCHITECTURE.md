# Architecture

One Rust crate with two faces: the `rplan` program (command line, local server, desktop window)
and a WebAssembly build of the same engine for the web version. The interface is plain JavaScript
and CSS, shared by both, without a build step.

## Data flow

The `.plan` text is the only state.

1. The interface changes its in-memory model.
2. `toText` (`src/ui/core.js`) turns the model into `.plan` text.
3. The text goes to `/api/save`: over HTTP on the desktop, to a web worker on the web.
4. `route` (`src/server.rs`) parses it (`model.rs`), schedules it (`schedule.rs`), stores the file and
   a history entry, and answers with the whole project as JSON.
5. The interface replaces its state with that JSON. Undo is a stack of earlier texts.

## Adding things without stepping on others

**Rust**
- File access goes through `store.rs` and time through `clock.rs`; never use `std::fs`,
  `SystemTime` or `Instant` directly in code that also runs on the web.
- A feature with its own endpoints lives in its own module with
  `pub fn route(req: &Req, ctx: &Ctx) -> Option<Resp>` and one line in `server::FEATURES`.
- `files.rs` renames, duplicates and deletes the projects of the folder (`POST /api/files/…`). Their history
  moves along, and on a computer deleted files go to `.rplan-trash/`.
- No new dependencies without a strong reason.

**File formats.** They live in `src/formats/`, bytes in and bytes out. A new one needs a module, a line
in `FORMATS` and an arm in `import_with` or `export` (`mod.rs`); the command line, `/api/import`,
`/api/export/<id>` and `/api/formats` then know it. `finish` repairs what other programs allow and
rplan doesn't (repeated ids, loops), and everything assumed or left out goes in `notes`.

**The desktop.** `desktop.rs` has what only a computer has: settings and recent projects, the system's file
dialogs, one window per project. Its requests (`/api/desktop…`) are answered in `host.rs` before the
project's lock is taken, because a dialog can stay open for minutes. `install.rs` works out a list of
files and registry entries first and applies it through a small trait, so tests never touch the computer's.
- `RPLAN_HOME=<folder>` moves settings, recent projects, the web view's files and whatever `rplan install`
  does (with a made-up registry in a text file) into that folder. Every test sets it; set it too when you try things.
- While no project is open, `Ctx::path` is `<projects folder>/.plan`, `/api/project` answers `{"none": true}` and
  `D` is null: `#start` covers everything. Dialogs opened from there must work without `D`.
- **Home** is `start.js`. Every start shows it: `/api/project` answers `none`, or on the web `beginsHome()` says it is a new
  visit (`web.fresh`). `sessionStorage` `rplan.home` keeps it there when the page is loaded again. The small charts come
  from `rows` in `/api/start/recent` and `/api/start/plans` (`outline` in `start.rs`).
- **The tour** is `tour.js`: a list of steps, each with what it points at (`at`), what prepares it (`enter`) and, if the
  person does something, how to tell (`try.done`) and how to do it for them (`try.help`). While it lasts `practice` is true
  and `api()` sends `X-Rplan-Practice`, so the engine works on a sample of its own, never listed and deleted at the end.
  `leaveTour()` waits for what is being saved and puts everything back; whatever opens a project is already in the queue
  of changes and calls `quitTour()`. An answer that arrives after the tour began or ended is dropped by `api()`.
- The page talks to its window with `window.ipc.postMessage` (`theme …`, `close`, `wait`, `stay`), and the window to
  the page with `rplanClosing()` and `rplanDropped(paths)`; all in `start.js`.
- `build.rs` puts the icon and the manifest in `rplan.exe`. The manifest keeps Windows 11 from opening a console
  on a double-click; older ones flash one that closes at once.

**Templates** are `assets/templates/*.plan`: ordinary plans with `English == Español` wherever there are words, and
no dates or calendar. Add the file to `TEMPLATES` in `start.rs`; its tests check both languages, the links, that it
has milestones and that nobody is over-booked.

What an import or export has to say is a `Note` with a stable code and its values (`notes.rs`): English for the
command line, translated by `src/ui/notes.js`. A test fails if a code or a format has no Spanish. The standalone
HTML page is `src/page/`: one file, no requests, its script and style allowed by hash.

**Getting plans in and out.** `import.js` always previews (`preview=1`) before it writes. `share.js` lists the exports
by intent. `reports.js` builds each report as a conclusion plus sections (`repBuild`), and `flowPages` splits them
into real pages, never through a row. `print.js` draws the Gantt as SVG for paper and pictures (`ganttPicture`)
with the Gantt's own columns, colours and baseline; other views are cut between rows with their header repeated.

**Interface.** Scripts share globals and load in the order of `src/ui/index.html`. A feature is a file
`src/ui/<feature>.js` (plus `<feature>.css` if it needs one), listed in `index.html` and in
`server::ASSETS`. It plugs in through the registries in `registry.js`
(load it after `commands.js`):

```js
registerView({ id: 'board', label: () => T('Board'), icon: 'board', order: 30,
  render: () => html, mounted: el => {}, toolbar: () => html, group: 'main' /* or 'more' */,
  keys: 'G B' /* also makes its "Go to" command */, side: () => 0 /* width of fixed left columns, for "Fit" */ });
registerAction('board-add', (el, arg, event) => {});          // data-act="board-add" or "board-add:arg"
registerCommand({ id: 'board-add', label: () => T('Add a card'), icon: 'plus', keys: 'Shift+Enter',
  group: 'edit', when: () => view === 'board', words: 'new', run: () => act('board-add') });
registerMenu('board', () => [['h', T('Heading')], ['act:arg', T('Label'), 'hint', 'on']]);
registerDialog('hours', { title: arg => T('Hours'), sub: arg => html, render: arg => html, foot: arg => html,
  width: 720, open: arg => {}, mounted: el => {} });   // openDialog('hours', arg), closeDialog()
registerProblems(() => [{ icon: 'clock', text, sub, sev: 2, task: 4, fixes: [['act:arg', T('Fix it')]] }]);
registerInspector({ id: 'why', order: 15, label: () => T('Why this date'), render: t => html, when: t => true });
addStrings('es', { 'Board': 'Tablero' });
registerOverviewCard({ id: 'risk', order: 22, size: 'side' /* full, wide, half */, title: () => T('Risk'),
  render: () => html, when: () => true, mounted: el => {} });   // a card of the Overview (overview.js)
```

- **Views** may also have `tasks: true` (they show the tasks: filters, search and details open in them
  and not in the Gantt), `details: true` (only the details) and `print()` (what Print does there).
- **People** (`people.js`): `whoFree(task, assignment)` lists who could take a task, the freest first;
  `giveTask(id, from, to)` changes who does it (null for nobody) and keeps units, hours and contour. `pdata()` is
  what each person has day by day, worked out once per plan. Long lists and tables draw only what is in sight
  (`virtual`); their HTML for print comes whole from `people()` and `usageView()`.
- **Overview cards** go by `order`: 10 verdict, 20 attention, 30 weeks, 40 progress, 50 phases and
  milestones, 70 people, 80 money. `risk` (22) and `health` (24) are `side`, next to attention.
- **Asking the engine** (`insights.js`). `askGet('/api/why?id=4', redraw)` returns `{ state: 'wait' | 'ok' |
  'error', data, error }` at once, remembers the answer until the plan changes and calls `redraw` when it
  arrives; `asked(key, fn, redraw)` does it for any promise and `qaKnown(key)` only looks. Use
  `redrawDlg('id')` and `cardLater('id')` as `redraw`. Never fetch on every render.
- **Showing a change before making it.** `cmpView(cmp, [before, after])` draws an `/api/compare` answer.
  `showTasks(ids, what)` lights tasks up in the chart, with a strip that says what they are. It uses
  `highlightTasks(ids | null)`, from the Gantt.
- **Strips** under the top bar: add a function that returns HTML, or `''`, to `STRIPS`.
  `registerDrawn(fn)` runs `fn` after every `render()`.
- **Scenarios** (`scenarios.js`). `scenario` is `null` or `{ name, path }`. While one is open `api()` sends
  every request to its file, so nothing else has to know. Pass `ASK_PLAN` as headers to ask about the plan
  itself. Each scenario has its own undo, and each tab its own scenario.
- **Moving tasks** (`move.js`). Every view that drags tasks calls `moveTask(id, newStart, { x, y })`
  (minutes, like `t.es`; a multiple of 1440 is "that day") and `stretchTask(id, endDay)`: they ask before
  pinning a linked task. `setStatus(id, 'todo' | 'doing' | 'done', { x, y })` records progress.
  `chooseAt({ title, text, options, x, y })` is the question next to the pointer, and
  `dragPointer(root, { pick, start, move, drop, end })` drags with mouse, pen or finger.

- **The Gantt** is four files: `gantt.js` (rows, frame, toolbar, colours), `timeline.js` (time scale, bars,
  links, everything that is dragged on the chart), `grid.js` (cells, editors, clipboard, columns) and the
  shared `move.js`. `G` holds what is on screen; only the rows in sight exist, and a redraw writes only those
  whose HTML changed. Don't write into `#rows`, `#bars` or `#lnks` from outside: change the project, or call
  `redrawGantt()`.
  - `setCell(id, column, text)` does what typing in a cell does and returns '' or the reason it was refused.
  - `registerMenu('task', () => [...])` adds to the menu of a task (`primary`, `sel`), `'col'` to that of a heading.
  - `highlightTasks(ids)` lights up those tasks and the links between them and dims the rest, across redraws
    and views, until `highlightTasks(null)`. It doesn't open the Gantt.
  - `scrollToTask(id)` and `scrollToTime(minutes)` bring something into sight.
- **Views that patch.** `update(el)` in `registerView` redraws in place and returns true (false: call `render`);
  `mounted(el, kept)` hears which it was, and `zoomTo(dayWidth, x)` takes over the zoom.

- **Actions.** `act()` handles the built-in verbs and falls through to registered ones. An element with
  `data-task="4"` selects that task before its action runs; `data-stay` keeps the menu open.
- **Commands** are the palette, the shortcuts sheet and the keyboard at once: never add a `keydown`
  handler for a shortcut. `group` is one of `go edit select view plan project share app`. Keys are
  written `'N'`, `'Ctrl+K'` (Cmd on a Mac), `'Shift+Tab'`, `'G B'` (one after the other), or a list.
  The last command registered whose `when()` is true wins. `typing: true` works inside fields too.
- **Menus** open with `data-menu="name"`. Items: `['act:arg', label, hint, 'on' | '', { icon, danger,
  disabled, data, stay }]`, `['-']`, `['h', heading]`, `['seg', label, [[act, text, on], …]]`, or a
  string of HTML. Registering a name again adds to that menu (`export`, `project`, `level`…), and
  `<view>-more` is the More menu of that view's toolbar.
- **Toolbars** are made of `tbBtn({ act | menu, icon, label, text, keys, on, disabled, primary, p })`,
  `tbSeg(act, [[value, text, long]], current, label, p)`, `tbSep()`, `tbGrow()` and `tbUndo()`. What
  doesn't fit moves to More, highest `p` first; `p: 0` always stays.
- **Details sections** have an `order` (built-in: 10 basics, 15 why, 20 progress, 25 estimate, 30 links, 40 people,
  50 scheduling, 60 fields, 70 pauses, 80 sub, 90 cost, 100 ev, 110 baselines, 120 notes); also
  `tools: t => html` and `closed: t => bool` (folded at first).
- **Talking to the person.** `toast(msg or [msg, …effects], kind, { undo: true })` with kind `1` (error,
  stays) or `'warn'`; `commit` already offers Undo. `await ask({ title, text, ok, danger })` before
  something that hurts; name the consequence. Never `alert`, `confirm` or `prompt`.
- **Exports.** `download('/api/export…')` saves any export, on the desktop and on the web. Never navigate
  to an `/api/` address yourself.
- **Desktop or web.** What differs between them is in `HOST` (`core.js`): how exports are saved, what the
  status bar and the history say, and the extras of the projects dialog (`files.js`). The web version
  replaces those answers in `web/static/app/web-ui.js`.
- **Icons** come from `ic('name')` (`icons.js`); no emoji. Explain an icon button with `aria-label` and
  `data-hint` (plus `data-keys`), not `title`.
- **Size.** Style small screens with `:root[data-size=phone]` (< 700 px) and `[data-size=tablet]`
  (< 1100 px), and ask `isPhone()` in scripts. Media queries don't know about the app zoom.
- **Styles** are split by area: `tokens` (colours, chart styles), `base` (controls, menus, dialogs),
  `shell`, `gantt`, `views`, `panels`, `print`. Use the tokens, never literal colours.
- Every visible string goes through `T()` and has a Spanish entry in the same file, by `addStrings`.
- Change the project only through `commit(m => { … }, message)`, so undo and history keep working.
- The page runs under a strict CSP: no inline scripts or handlers, nothing loaded from other sites.
- Layout values are page pixels; mouse and `getBoundingClientRect` values are screen pixels. Divide
  by `Z()`.

## Tests

```
cargo test --release                                  # engine, formats, server
cargo build --release && node tests/ui_test.mjs target/release/rplan.exe
```

Each feature brings its Rust tests in its module and its UI tests in `tests/ui/<feature>.mjs`,
which `ui_test.mjs` picks up: `export default async t => { await t.test('…', async () => { … }); }`. The
helpers in `t` are listed at the end of `ui_test.mjs`; `t.fresh({ width, height, settings, text })` starts
over and `t.accept()` answers an `ask()`.

```
node tests/ui_test.mjs target/release/rplan.exe --only board --live --shots <dir>
```

`--only` runs one suite and `--live` serves `src/ui` from disk, so interface changes need no rebuild.
