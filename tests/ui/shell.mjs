// The shell: registries, header and toolbar, menus, palette, dialogs, messages, theme and small screens.
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = new URL('../../src/ui/', import.meta.url);

export default async t => {
  const { test, ok, js, key, rect, mouse, waitFor, sleep, settle, shot, file, fresh, accept, size, replaceProject, richText } = t;
  const click = sel => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const press = async (k, code, vk, mod) => { await key(k, code, vk, mod); await sleep(30); };
  const down = () => press('ArrowDown', 'ArrowDown', 40), esc = () => press('Escape', 'Escape', 27), enter = () => press('Enter', 'Enter', 13);
  const type = text => js(`(() => { const q = document.activeElement; q.value = ${JSON.stringify(text)}; q.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const realClick = async sel => { const r = await rect(sel); await mouse('mouseMoved', r.x + r.w / 2, r.y + r.h / 2); await mouse('mousePressed', r.x + r.w / 2, r.y + r.h / 2); await mouse('mouseReleased', r.x + r.w / 2, r.y + r.h / 2); await sleep(40); };

  await test('registries: a feature adds a view, action, command, menu, dialog, problem, section and strings', async () => {
    await js(`
      addStrings('es', { 'Test view': 'Vista de prueba' });
      registerView({ id: 'zz', label: () => T('Test view'), icon: 'board', order: 25, keys: 'G Z', group: 'main', render: () => '<div class="view" id="zz">hello</div>', mounted: el => { el.dataset.mounted = 1; }, toolbar: () => tbBtn({ act: 'zz-do', icon: 'plus', label: 'Do', text: 'Do' }) });
      registerAction('zz-do', (el, arg) => { window.zzArg = arg ?? 'none'; });
      registerCommand({ id: 'zz-cmd', label: () => 'Frobnicate', icon: 'check', keys: 'Z', run: () => { window.zzRan = (window.zzRan || 0) + 1; } });
      registerMenu('zz-more', () => [['zz-do:menu', 'From the menu']]);
      registerDialog('zz-dlg', { title: a => 'Dialog ' + a, render: a => '<p id="zzp">' + a + '</p><input id="zzi">' });
      registerProblems(() => D.tasks.length > 3 ? [{ sev: 2, icon: 'clock', text: 'Too many tasks', fixes: [['zz-do:fix', 'Fix it']] }] : []);
      registerInspector({ id: 'zz-sec', order: 12, label: () => 'Test section', render: t => '<b id="zzs">' + t.id + '</b>' });
      render();`);
    const tabs = await js('[...document.querySelectorAll("#tabs button[data-v]")].map(b => b.dataset.v)');
    ok(tabs.indexOf('zz') === tabs.indexOf('gantt') + 1, 'its tab comes by order: ' + tabs);
    await press('g', 'KeyG', 71); await press('z', 'KeyZ', 90);
    ok(await js('view === "zz" && document.querySelector("#zz")?.dataset.mounted === "1"'), 'G Z opens it');
    ok(await js('location.hash') === '#zz' && await js('localStorage.getItem("rplan.view")') === 'zz', 'and it is remembered');
    await click('#toolbar [data-act="zz-do"]');
    ok(await js('window.zzArg') === 'none', 'its button runs its action');
    await click('#toolbar .tb-more'); await click('#menu [data-act="zz-do:menu"]');
    ok(await js('window.zzArg') === 'menu', 'its More menu passes the argument');
    await press('z', 'KeyZ', 90);
    ok(await js('window.zzRan') === 1, 'its shortcut runs');
    await js('openDialog("zz-dlg", 7)');
    ok(await js('document.querySelector("#dlg-title").textContent + document.querySelector("#zzp").textContent') === 'Dialog 77', 'its dialog opens with the argument');
    await esc(); ok(!(await js('document.querySelector("#dlg").open')), 'Esc closes it');
    await click('[data-menu="issues"]'); await click('#menu [data-act="zz-do:fix"]');
    ok(await js('window.zzArg') === 'fix', 'its problem offers a fix');
    await js('location.hash = "#gantt"'); await waitFor(() => js('view === "gantt"'), 'the hash to switch the view');
    await js('openDetails(4)');
    const secs = await js('[...document.querySelectorAll("#insp [data-section]")].map(s => s.dataset.section)');
    ok(secs.indexOf('zz-sec') === secs.indexOf('basics') + 1 && await js('document.querySelector("#zzs").textContent') === '4', 'its section sits by order: ' + secs);
    await click('[data-act="sec:zz-sec"]');
    ok(await js('document.querySelector("[data-section=zz-sec]").classList.contains("closed")'), 'sections fold');
    await js('act("lang:es")');
    ok(await js('document.querySelector("#tabs").textContent.includes("Vista de prueba")'), 'its strings are translated');
  });
  await fresh();

  await test('a stored view that no longer exists falls back to the Gantt', async () => {
    await fresh({ settings: { view: 'gone' } });
    ok(await js('!!document.querySelector("#rows [data-row]")'), 'Gantt drawn');
  });

  await test('palette: Ctrl+K finds commands in both languages, without accents, and remembers the last ones', async () => {
    await press('k', 'KeyK', 75, 2);
    ok(await js('document.querySelector("#pal").open && document.activeElement.id === "palq"'), 'opens with the cursor in the field');
    ok(await js('document.activeElement.getAttribute("role") === "combobox" && !!document.querySelector("#pal-list[role=listbox] [role=option][aria-selected=true]") && document.getElementById(document.activeElement.getAttribute("aria-activedescendant")) !== null'), 'combobox and listbox roles');
    const first = () => js('document.querySelector("#pal-list .opt[aria-selected=true]")?.textContent || ""');
    await type('critical path'); ok(/critical path/i.test(await first()), 'English: ' + await first());
    await type('ruta critica'); ok(/critical path/i.test(await first()), 'Spanish without the accent: ' + await first());
    await type('crtpth'); ok(/critical path/i.test(await first()), 'loose letters: ' + await first());
    await enter();
    ok(await js('focusCrit') === true && !(await js('document.querySelector("#pal").open')), 'Enter runs it and closes');
    await press('/', 'Slash', 191);
    ok(await js('document.querySelector("#pal").open'), '"/" opens it too');
    ok(/critical path/i.test(await first()), 'recent commands come first: ' + await first());
    await down(); const second = await first(); await press('ArrowUp', 'ArrowUp', 38);
    ok(second !== await first(), 'arrows move');
    await shot('palette');
    await esc(); ok(!(await js('document.querySelector("#pal").open')), 'Esc closes');
  });

  await test('palette: jumps to tasks (also hidden ones), people and files', async () => {
    await js('collapsed.add(11); filter = "done"; render(); openPalette()');
    await type('backend'); await enter();
    ok(await js('primary') === 4 && await js('!!document.querySelector("[data-row=\\"4\\"].sel")') && await js('filter') === 'all', 'jumps to the task, clearing what hid it');
    await js('openPalette()'); await type('ana');
    ok(await js('[...document.querySelectorAll("#pal-list .mh")].map(x => x.textContent)').then(g => g.includes('People')), 'people group');
    await js('closePalette()');
    await js('act("filter:person:Ana")'); ok(await js('document.querySelector("#toolbar [data-menu=filter]").textContent').then(x => x.includes('Ana')), 'the toolbar says what is filtered');
    await js('act("clear-filters")');
  });

  await test('every action on screen has a command, and the shortcuts sheet lists every key', async () => {
    const lost = await js(`(() => {
      const ids = new Set([...REG.commands.keys()].flatMap(k => [k, k.split(':')[0]])), out = new Set();
      const seen = new Set([...document.querySelectorAll('#toolbar [data-act], .top [data-act]')].map(b => b.dataset.act));
      for (const m of ['project', 'level', 'baseline', 'more', 'gantt-more']) { const d = document.createElement('div'); d.innerHTML = menuHtml(m); d.querySelectorAll('[data-act]').forEach(b => seen.add(b.dataset.act)); }
      for (const a of seen) { const v = a.split(':')[0]; if (!ids.has(a) && !ids.has(v) && !['view', 'go-people', 'lvl-order', 'scale'].includes(v)) out.add(a); }
      return [...out]; })()`);
    ok(!lost.length, 'without a command: ' + lost);
    await press('?', 'Slash', 191, 8);
    ok(await js('document.querySelector("#dlg").open && dlgKind === "help"'), '? opens the sheet');
    const n = await js('document.querySelectorAll(".sheet-keys section:not(:last-child) dl > div").length'), want = await js('[...REG.commands.values()].filter(c => c.keys).length');
    ok(n === want, `${n} rows for ${want} commands with keys`);
    await shot('shortcuts'); await esc();
  });

  await test('menus: open, walk, choose and leave with the keyboard', async () => {
    await js('document.querySelector("#toolbar [data-menu=filter]").focus()');
    await enter(); await js('document.querySelector("#menu") || document.querySelector("#toolbar [data-menu=filter]").click()');
    ok(await js('document.querySelector("#menu")?.getAttribute("role")') === 'menu', 'a menu opens');
    ok(await js('document.querySelector("#toolbar [data-menu=filter]").getAttribute("aria-expanded")') === 'true', 'the button says so');
    await press('Home', 'Home', 36);
    ok(await js('document.activeElement.dataset.act') === 'filter:all', 'Home goes to the first item');
    await down(); ok(await js('document.activeElement.dataset.act') === 'filter:critical', 'down');
    await press('End', 'End', 35); const last = await js('document.activeElement.dataset.act'); await down();
    ok(last !== 'filter:all' && await js('document.activeElement.dataset.act') === 'filter:all', 'wraps around');
    await press('m', 'KeyM', 77); ok(await js('document.activeElement.dataset.act') === 'filter:milestones', 'letters jump');
    await esc();
    ok(!(await js('!!document.querySelector("#menu")')) && await js('document.activeElement.dataset.menu') === 'filter', 'Esc closes and returns to the button');
    ok(await js('filter') === 'all', 'nothing chosen');
    await js('document.activeElement.blur()');
  });

  await test('a right click where rplan has no menu shows nothing in its own window, except over text', async () => {
    const right = async (x, y) => { await js('window.__right = null'); for (const type of ['mousePressed', 'mouseReleased']) await t.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1 }); await waitFor(() => js('window.__right !== null'), `the right click at ${x},${y}`); const said = await js('window.__right'); await js('closeMenu()'); return said; };
    const over = async sel => { const r = await rect(sel); return right(r.x + r.w / 2, r.y + r.h / 2); };
    await js('window.__seen = e => { window.__right = e.defaultPrevented ? "nothing" : "browser"; }; window.addEventListener("contextmenu", __seen); window.ipc = { postMessage() {} }');
    try {
      const views = await js('viewList().map(v => v.id)'), bad = []; ok(views.length >= 8, 'every view: ' + views);
      for (const v of views) {
        await js(`act("view:${v}")`); await settle(); const [w, h] = await js('[innerWidth, innerHeight]');
        for (const [x, y] of [[w * .3, h * .3], [w * .75, h * .5], [w * .3, h * .8], [w * .8, h * .85], [w * .5, 20], [w * .6, h - 8]]) if (await right(x, y) !== 'nothing') bad.push(`${v} at ${x | 0},${y | 0}`);
      }
      ok(!bad.length, 'the menu of the web view came up: ' + bad.join('; '));
      await js('act("view:gantt")'); await settle();
      await js('document.body.insertAdjacentHTML("beforeend", `<div id="zzt" style="position:fixed;left:200px;top:200px;z-index:99;background:#fff;padding:20px"><input id="zzin" value="some text"><input id="zzcheck" type="checkbox"><p id="zzword" style="width:max-content">words to copy</p><p id="zzother">others</p></div>`)');
      ok(await over('#zzin') === 'browser', 'a field keeps cut, copy and paste');
      ok(await over('#zzcheck') === 'nothing', 'a checkbox has nothing to paste');
      ok(await over('#zzword') === 'nothing', 'text that is not selected');
      await js('getSelection().selectAllChildren(document.querySelector("#zzword"))'); ok(await over('#zzword') === 'browser', 'selected text can be copied');
      ok(await over('#zzother') === 'nothing', 'next to the selection there is nothing to copy');
      await js('getSelection().removeAllRanges(); delete window.ipc'); ok(await over('#zzword') === 'browser', "in a browser's tab the menu is the browser's");
    } finally { await js('delete window.ipc; getSelection().removeAllRanges(); window.removeEventListener("contextmenu", __seen); document.querySelector("#zzt")?.remove(); closeMenu()'); }
  });

  await test('the project popover edits name, start and status date', async () => {
    await realClick('#project');
    ok(await js('!!document.querySelector("#menu #pname")'), 'opens');
    const set = (id, v) => js(`(() => { const el = document.querySelector('${id}'); el.value = '${v}'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await set('#pname', 'Site 2'); await settle(); ok(/^project Site 2$/m.test(file()), 'name');
    ok(await js('document.querySelector("#project").textContent').then(x => x.includes('Site 2')), 'the header follows');
    await set('#pstart', '2026-11-16'); await settle(); ok(/^start 2026-11-16/m.test(file()), 'start');
    await set('#pstatus', '2026-11-20'); await settle(); ok(/^status 2026-11-20/m.test(file()), 'status date');
    ok(await js('!!document.querySelector("#menu #pname")'), 'stays open while editing');
    await js('closeMenu()');
  });

  await test('ask(): names the consequence, traps focus, Esc is "no"', async () => {
    const n = await js('D.tasks.length');
    await js('void act("new-project")'); await waitFor(() => js('document.querySelector("#ask").open'), 'the question');
    ok(await js('document.querySelector("#ask").textContent').then(x => x.includes(n + ' tasks') && x.includes('Clear project')), 'says how many tasks go');
    ok(await js('document.activeElement.dataset.ask') === '0', 'the safe answer has the focus');
    for (let i = 0; i < 3; i++) { await press('Tab', 'Tab', 9); ok(await js('!!document.activeElement.closest("#ask")'), 'focus stays inside'); }
    await esc(); await settle();
    ok(!(await js('document.querySelector("#ask").open')) && await js('D.tasks.length') === n, 'Esc changes nothing');
    await js('void act("new-project")'); await accept(); await waitFor(() => js('D.tasks.length === 0'), 'cleared');
    await waitFor(() => js('!!document.querySelector("#toasts .t-undo")'), 'an Undo button'); await click('#toasts .t-undo');
    await waitFor(() => js(`D.tasks.length === ${n}`), 'undo from the message');
    ok(!/\bconfirm\(/.test(fs.readdirSync(SRC).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(new URL(f, SRC), 'utf8')).join('')), 'no browser confirm() left');
  });

  await test('messages: Undo belongs to the newest change; errors stay until dismissed', async () => {
    await js('$("#toasts").innerHTML = ""; sel = new Set([6]); primary = 6; act("del-sel")'); await settle();
    ok(await js('document.querySelectorAll("#toasts .t-undo").length') === 1, 'Undo offered');
    await js('sel = new Set([5]); primary = 5; act("del-sel")'); await settle();
    ok(await js('document.querySelectorAll("#toasts .t-undo").length') === 1, 'only for the latest change');
    await click('#toasts .t-undo'); await settle(); await sleep(60);
    ok(await js('!!task(5) && !task(6)'), 'it undoes that one');
    await js('$("#toasts").innerHTML = ""; toast("It broke", 1); toast("It broke", 1)');
    ok(await js('document.querySelectorAll("#toasts [role=alert]").length') === 1, 'an alert, not repeated');
    await sleep(3300); ok(await js('!!document.querySelector("#toasts .err")'), 'still there after 3 s');
    await click('#toasts .err [data-act=toast-close]'); ok(!(await js('!!document.querySelector("#toasts .err")')), 'dismissed');
  });

  await test('dialogs return the focus to where it was', async () => {
    await js('document.querySelector("#toolbar [data-menu=filter]").focus(); openDialog("about")');
    ok(await js('!!document.activeElement.closest("#dlg")'), 'focus moves in');
    for (let i = 0; i < 4; i++) await press('Tab', 'Tab', 9);
    ok(await js('!!document.activeElement.closest("#dlg")'), 'and stays in');
    await esc(); ok(await js('document.activeElement.dataset.menu') === 'filter', 'and goes back');
    await js('document.activeElement.blur()');
  });

  await test('if a file of the page gets lost, the page loads again, once', async () => {
    const lose = times => t.cdp('Fetch.enable', { patterns: [{ urlPattern: '*/ui/i18n.js*' }] }).then(() => { t.lose = times; });
    const n = t.pageErrors.length; await js('window.__stale = true'); await lose(1); await t.cdp('Page.reload').catch(() => {});
    await waitFor(() => js('window.__stale !== true && typeof D !== "undefined" && !!D && !!document.querySelector("[data-row]")'), 'the app, complete', 10000);
    await t.cdp('Fetch.disable'); ok(t.lose === 0 && await js('"again" in document.documentElement.dataset && !sessionStorage.getItem("rplan.again")'), 'after a second try, and ready for another day');
    t.pageErrors.length = n; await fresh();
  });

  await test('with less motion in the system, a change of style shows at once', async () => {
    await t.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const [a, b] = await js('(() => { const h = () => document.querySelector(".top").getBoundingClientRect().height, a = h(); setUiZoom(1.5); const b = h(); setUiZoom(1); return [a, b]; })()');
    await t.cdp('Emulation.setEmulatedMedia', { features: [] }); ok(Math.abs(b / a - 1.5) < .05, `top bar ${a} → ${b}`);
  });

  await test('theme: follows the system until one is picked', async () => {
    const scheme = v => t.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: v }] }).then(() => sleep(80)), now = () => js('document.documentElement.dataset.theme'), turns = v => waitFor(async () => await now() === v, v + ' system');
    await js('act("theme:system")');
    await scheme('dark'); await turns('dark'); await scheme('light'); await turns('light');
    await js('act("theme:dark")'); ok(await now() === 'dark', 'picked dark'); await scheme('light'); ok(await now() === 'dark', 'stays picked');
    await js('act("theme:system")'); ok(await now() === 'light', 'back to the system');
    await t.cdp('Emulation.setEmulatedMedia', { features: [] });
  });

  await test('text and controls have enough contrast in both themes and all styles', async () => {
    const bad = await js(`(() => {
      const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d', { willReadFrequently: true }), r = document.documentElement, out = [], probe = document.body.appendChild(document.createElement('i'));
      const rgb = (v, under) => { probe.style.background = ''; probe.style.background = 'var(' + v + ')'; const s = getComputedStyle(probe); g.fillStyle = under || '#fff'; g.fillRect(0, 0, 1, 1); g.fillStyle = s.backgroundColor; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = x => { const [a, b, d] = x.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * a + .7152 * b + .0722 * d; };
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
      for (const th of ['light', 'dark']) for (const st of ['modern', 'corporate', 'classic', 'executive', 'mono']) {
        r.dataset.theme = th; if (st === 'modern') delete r.dataset.style; else r.dataset.style = st;
        const need = [['--fg', '--bg', 4.5], ['--mut', '--panel', 4.5], ['--mut', '--panel3', 4.5], ['--dim', '--panel', 4.5], ['--dim', '--panel2', 4.5], ['--acc', '--panel', 4.5], ['--acc-ink', '--acc', 4.5], ['--crit-text', '--panel', 4.5], ['--err', '--panel', 4.5], ['--err', '--err-bg', 4.5], ['--warn', '--panel', 4.5], ['--warn', '--warn-bg', 4.5], ['--good', '--panel', 4.5], ['--good', '--good-bg', 4.5], ['--crit-text', '--crit-bg', 4.5], ['--ctl', '--panel', 3], ['--link', '--bg', 3], ['--crit', '--bg', st === 'classic' ? 1.5 : 3], ['--bar-ink', '--bar', 4.5], ['--crit-ink', '--crit', st === 'classic' ? 3.5 : 4.5]];
        if (st !== 'classic' && st !== 'mono') need.push(['--bar', '--bg', 3], ['--bar-ink', '--bar-done', 4.5], ['--crit-ink', '--crit-done', 4.5]);
        for (let k = 0; k < 6; k++) need.push(['--lv' + k, '--panel', 3]);
        for (const [a, b, min] of need) { const x = ratio(rgb(a), rgb(b)); if (x < min) out.push(th + '/' + st + ' ' + a + ' on ' + b + ' ' + x.toFixed(2)); }
      }
      probe.remove(); delete r.dataset.style; applyTheme(themePref()); return out; })()`);
    ok(!bad.length, bad.join('\n      '));
  });

  const chrome = () => js(`(() => {
    const top = document.querySelector('main').getBoundingClientRect().top, one = (sel, kids) => { const el = document.querySelector(sel), shown = [...el.querySelectorAll(kids)].filter(x => x.offsetParent); const box = el.getBoundingClientRect(); return { sel, over: el.scrollWidth - el.clientWidth, rows: new Set(shown.map(x => Math.round((x.getBoundingClientRect().top + x.getBoundingClientRect().height / 2) / 6))).size, out: shown.filter(x => x.getBoundingClientRect().right > box.right + 1).map(x => x.textContent.trim() || x.dataset.act) }; };
    return { top, page: document.documentElement.scrollWidth - innerWidth, bars: [one('.top', ':scope > *'), one('#toolbar', ':scope > .btn,:scope > .seg'), one('#tabs', ':scope > button')], facts: document.querySelector('#kpis').getBoundingClientRect().height }; })()`);
  for (const lang of ['en', 'es']) for (const [w, h] of [[1440, 900], [1100, 800], [1024, 768], [768, 1024]]) await test(`header and toolbar stay on one line each at ${w} px (${lang})`, async () => {
    await fresh({ width: w, height: h, settings: { lang } });
    await replaceProject(richText); await js('act("group:person")');
    for (const v of ['overview', 'gantt', 'board', 'calendar', 'resources', 'network', 'wbs', 'usage']) {
      await js(`setView('${v}')`); await sleep(30);
      const c = await chrome();
      ok(c.top <= 112.5, `${v}: ${c.top} px above the chart`);
      ok(c.page <= 0, `${v}: the page overflows by ${c.page} px`);
      for (const b of c.bars) ok(b.rows <= 1 && !b.out.length && b.over <= 1, `${v} ${b.sel}: ${JSON.stringify(b)}`);
    }
    await js('setView("gantt")');
    // Nothing gets lost: what does not fit is in More.
    const gone = await js('hiddenTools.filter(x => x.dataset.act).map(x => x.dataset.act)');
    if (gone.length) { await click('#toolbar .tb-more'); const inMenu = await js('[...document.querySelectorAll("#menu [data-act]")].map(b => b.dataset.act)'); ok(gone.every(a => inMenu.includes(a)), `in More: ${inMenu} · hidden: ${gone}`); await js('closeMenu()'); }
  });

  await test('phone: bottom bar, no sideways overflow, one pane of the Gantt at a time, full-screen dialogs', async () => {
    await fresh({ width: 390, height: 844 });
    ok(await js('document.documentElement.dataset.size') === 'phone', 'phone layout');
    ok(await js('getComputedStyle(document.querySelector("#vbar")).display') === 'flex', 'views at the bottom');
    for (const v of ['overview', 'gantt', 'board', 'calendar', 'resources', 'network', 'wbs', 'usage']) { if (!(await js(`!!document.querySelector('#vbar [data-v="${v}"]')`))) await js('document.querySelector("#vbar [data-menu]").click()'); await js(`document.querySelector('#vbar [data-v="${v}"], #menu [data-v="${v}"], #menu [data-act="view:${v}"]').click()`); await sleep(30); ok(await js('view') === v, 'opens ' + v); ok(await js('document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth'), v + ' does not overflow'); }
    await js('setView("gantt")');
    const shown = s => js(`(() => { const r = document.querySelector('${s}').getBoundingClientRect(); return r.width > 0; })()`);
    ok(await shown('.gridl') && !(await shown('.tbody')), 'names first');
    await click('[data-act="gpane"][data-v="chart"]'); await sleep(30);
    ok(!(await shown('.gridl')) && await shown('.tbody') && await shown('.bar'), 'then the timeline');
    ok(await js('localStorage.getItem("rplan.gpane")') === 'chart', 'remembered');
    const small = await js('[...document.querySelectorAll(".top button, #toolbar button, #vbar button")].filter(b => b.offsetParent && (b.getBoundingClientRect().height < 35.5 || b.getBoundingClientRect().width < 35.5)).map(b => b.getAttribute("aria-label") || b.textContent)');
    ok(!small.length, 'targets too small: ' + small);
    await js('openDetails(4)'); ok(await js('document.querySelector("#insp").getBoundingClientRect().height') === 844, 'details fill the screen');
    await click('#insp [data-act=details]');
    await js('openDialog("calendar")'); await sleep(150);
    ok(await js('(() => { const r = document.querySelector("#dlg").getBoundingClientRect(); return r.width === innerWidth && r.height === innerHeight && document.querySelector("#dlg .dlg-body").scrollWidth <= document.querySelector("#dlg .dlg-body").clientWidth + 1; })()'), 'dialog fills the screen without overflow');
    await js('closeDialog()');
    await click('#project'); ok(await js('Math.round(document.querySelector("#menu").getBoundingClientRect().bottom)') === 844, 'menus come from the bottom'); await js('closeMenu()');
  });

  await test('no two scripts use the same global name', async () => {
    // They share one scope: a function declared twice silently replaces the first one.
    const seen = {}, twice = [];
    for (const f of fs.readdirSync(SRC).filter(f => f.endsWith('.js'))) {
      for (const m of fs.readFileSync(new URL(f, SRC), 'utf8').matchAll(/^(?:async )?(?:function\*?|const|let|var|class) (\{[^}]*\}|\[[^\]]*\]|[\w$]+)/gm)) {
        for (const n of m[1].match(/[\w$]+/g)) { if (seen[n]) twice.push(`${n} (${seen[n]}, ${f})`); seen[n] = f; }
      }
    }
    ok(Object.keys(seen).length > 300 && !twice.length, 'declared twice: ' + twice.join(', '));
  });

  await test('Spanish is complete, and there are no emoji in the interface', async () => {
    const files = fs.readdirSync(SRC).filter(f => /\.(js|html|css)$/.test(f)), read = f => fs.readFileSync(new URL(f, SRC), 'utf8');
    const box = {}; vm.createContext(box); vm.runInContext(read('i18n.js') + ';this.es = STRINGS.es', box);
    // Strings that features register for themselves count too.
    const unlike = [];
    for (const f of files) for (const m of read(f).matchAll(/addStrings\('es', (\{[\s\S]*?\n?\})\);/g)) {
      let o; try { o = vm.runInNewContext('(' + m[1] + ')'); } catch (e) { continue; }
      for (const [k, v] of Object.entries(o)) if (k in box.es && box.es[k] !== v) unlike.push(`${k}: “${box.es[k]}” and “${v}” (${f})`);
      Object.assign(box.es, o);
    }
    ok(!unlike.length, 'said in two ways:\n      ' + unlike.join('\n      '));
    const lit = "('(?:[^'\\\\]|\\\\.)*')", missing = [];
    for (const f of files.filter(f => f.endsWith('.js') && f !== 'i18n.js')) {
      const s = read(f), add = q => { const v = vm.runInNewContext(q); if (!(v in box.es)) missing.push(`${f}: ${v}`); };
      for (const m of s.matchAll(new RegExp('\\bT\\(' + lit, 'g'))) add(m[1]);
      for (const m of s.matchAll(new RegExp('\\bT\\([^()\'`]*(?:\\([^()]*\\)[^()\'`]*)?\\? ' + lit + ' : ' + lit, 'g'))) { add(m[1]); add(m[2]); }
      for (const m of s.matchAll(new RegExp("\\bplural\\((?:[^'()]|\\((?:[^()]|\\([^()]*\\))*\\))+, " + lit + ', ' + lit, 'g'))) { add(m[1]); add(m[2]); }
    }
    ok(!missing.length, 'no Spanish for:\n      ' + [...new Set(missing)].join('\n      '));
    const emoji = files.filter(f => f !== 'i18n.js').flatMap(f => read(f).split('\n').flatMap((l, i) => /[\u{1F000}-\u{1FFFF}\u2600-\u27BF\u23E9-\u23FA\u2B00-\u2BFF]/u.test(l) ? [`${f}:${i + 1}`] : [])).concat(Object.entries(box.es).filter(e => /[\u{1F000}-\u{1FFFF}\u2600-\u27BF]/u.test(e.join(''))).map(e => e[0]));
    ok(!emoji.length, 'emoji in ' + emoji);
  });
};
