"use strict";
/* rplan — the registries features plug into (see docs/ARCHITECTURE.md). Loaded before core.js:
   nothing here touches the page or the project, so a feature can register at any time. */

const REG = { views: new Map(), actions: new Map(), commands: new Map(), menus: new Map(), dialogs: new Map(), problems: [], inspector: new Map(), drawn: [] };
const byOrder = (a, b) => (a.order ?? 500) - (b.order ?? 500);

/* A view. `render` returns <div class="view" data-v="{id}">…</div>. Every view gets a "Go to…"
   command with its `keys`. `tasks: true`: it shows the tasks itself, so filters, search and details
   open in it and not in the Gantt. `details: true`: only the details do. `print()`: what Print does in it. `side` is the width of its fixed left columns, for "Fit to window".
   Optional, for views that patch instead of starting over: `update(el)` redraws in place and returns true, or
   false to have render() called; `mounted(el, kept)` then hears if it was kept. `zoomTo(dayWidth, x)` zooms around x. */
function registerView(v) {
  REG.views.set(v.id, v);
  registerCommand({ id: 'view.' + v.id, label: v.label, icon: v.icon, keys: v.keys, group: 'go', words: v.words, order: v.order, when: () => true, run: () => setView(v.id), isView: true });
}
const viewList = () => [...REG.views.values()].sort(byOrder);
const showsTasks = () => !!viewDef().tasks;
const viewDef = () => REG.views.get(view) || REG.views.get('gantt') || viewList()[0];

/* What data-act="verb" or data-act="verb:arg" does: fn(element, arg, event). */
function registerAction(verb, fn) { REG.actions.set(verb, fn); }

/* A command: in the palette, in the shortcuts sheet and on the keyboard.
   keys: 'N', 'Ctrl+K' (Cmd on a Mac), 'Shift+Tab', 'G B' (one after the other) or a list of them; the first is shown.
   typing: the keys also work while typing in a field and over a dialog.
   native: the browser or another handler does it; the keys are only listed.
   hidden: listed in the shortcuts sheet but not in the palette. words: more names to find it by. */
function registerCommand(c) { REG.commands.set(c.id, c); }

/* A menu, opened by data-menu="name". Items: ['act:arg', label, hint, on ? 'on' : '', { icon, danger, disabled, data, stay }],
   ['-'], ['h', heading], ['seg', label, [[act, label, on], …]]. Return a string for free-form HTML.
   Registering a name again adds to that menu, so a feature can extend "export", "gantt-more" and so on. */
function registerMenu(name, items) { if (!REG.menus.has(name)) REG.menus.set(name, []); REG.menus.get(name).push(items); }

/* A dialog, opened with openDialog(name, arg): { title, sub, render, foot, width, open, mounted }. */
function registerDialog(name, d) { REG.dialogs.set(name, d); }

/* A source of problems: () => [{ icon, text, sub, sev (2 wrong, 1 watch, 0 note), task | person | filter, fixes: [[act, label], …] }]. */
function registerProblems(fn) { REG.problems.push(fn); }

/* A section of the details panel: { id, order, label, render(task), when(task), tools(task), closed }. */
function registerInspector(s) { REG.inspector.set(s.id, s); }

/* Runs after every render(): for what sits next to the views, like the strip above them. */
function registerDrawn(fn) { REG.drawn.push(fn); }

/* Translations, by language: addStrings('es', { 'Board': 'Tablero' }). */
function addStrings(lang, map) { Object.assign(STRINGS[lang] ||= {}, map); }
