"use strict";
/* rplan — the tour: a walk through the app, step by step, on a sample project that belongs to nobody.
   While it lasts `practice` is true and every request goes to that plan (see `practice` in core.js and server::answer),
   so the person's project, their recent ones and their history don't notice. */
let quitTour = () => {}, leaveTour = async () => {}; // both end it without going anywhere. The first doesn't wait for what is being saved: for whoever is already in that queue
(() => {
  const QA = 8, JOIN = 7, LAUNCH = 9; // tasks of the sample
  let gone = null, now = null, starting = false, pressed = false; // now: { k, back, at, did, was }
  const box = document.createElement('div'); box.id = 'tour'; box.hidden = true; document.body.appendChild(box);
  const cell = (id, col) => G?.rec?.get(G.rows[G.rowOf.get(id)]?.key)?.el?.querySelector(`[data-col="${col}"]`), rowEl = id => $(`#rows [data-row="${id}"]`), barEl = id => $(`[data-bar="${id}"]`);
  const name = id => esc(task(id)?.name || ''), day = d => niceY(d), pane = v => { if (isPhone()) store('gpane', v); };
  const other = () => now.was.dur === 10 * dmin() ? 6 : 10; // days to try: the ones it doesn't have already
  const gantt = p => { pane(p); if (view !== 'gantt') setView('gantt'); else render(); };

  /* A step: what it points at (`at`, an element or several; none is the middle of the screen), `enter`, and what it says.
     With `try`, the person does it: `done` tells when, `help` does it for them, and `then` is what to say (and point at) after. */
  const STEPS = [
    { id: 'hello', enter: () => { gantt('names'); fit(); }, title: () => T('rplan in two minutes'), text: () => T('This is a sample project: the launch of a website. Change whatever you like, because nothing here is saved.') },
    { id: 'type', enter: () => { gantt('names'); scrollToTask(QA); const r = G.rowOf.get(QA); setCur(r, isPhone() ? 'name' : 'dur'); if (!isPhone()) $('#rows')?.focus({ preventScroll: true }); now.was = { dur: task(QA).dur, finish: finishDay() }; },
      at: () => isPhone() ? rowEl(QA) : cell(QA, 'dur') || rowEl(QA), title: () => T('Change how long a task takes'),
      text: () => isPhone() ? T('Each row is a task. Let’s make “{0}” take {1} days instead of {2}.', name(QA), other(), now.was.dur / dmin()) : T('Each row is a task. “{0}” takes {1} days: type {2} and press Enter.', name(QA), now.was.dur / dmin(), other()),
      try: { done: () => task(QA)?.dur !== now.was.dur, help: () => commit(m => { mt(m, QA).dur = other() * dmin(); }), label: () => T('Do it for me'), at: () => $('[data-fact="finish"]') || $('#kpis'), title: () => T('rplan calculated the dates again'), text: () => T('The project used to finish on {0}. Now it finishes on {1}. You will always see the date here.', day(now.was.finish), day(finishDay())) } },
    { id: 'drag', enter: () => { gantt('chart'); fit(); sel = new Set([JOIN]); primary = anchor = JOIN; rowMode(); render(); scrollToTask(JOIN); now.was = D.text; }, at: () => barEl(JOIN), room: 120, title: () => T('Or drag its bar'),
      text: () => T('Drag the right edge of the bar “{0}” to make it longer, or the middle to move it.', name(JOIN)),
      try: { done: () => D.text !== now.was, help: () => commit(m => { mt(m, JOIN).dur += 3 * dmin(); }), label: () => T('Do it for me'), at: () => barEl(JOIN), title: () => T('The tasks that wait for it moved too'), text: () => T('The arrows say which task goes after which.') + ' ' + (isPhone() ? T('Any change can be undone.') : T('If you change your mind, {0} undoes any change.', `<kbd>${esc(keyLabel('Ctrl+Z'))}</kbd>`)) } },
    { id: 'critical', enter: () => { sel = new Set(); primary = anchor = null; rowMode(); focusCrit = true; gantt('chart'); fit(); }, at: () => D.tasks.filter(t => t.crit && !t.summary).map(t => barEl(t.id)), title: () => T('What decides the finish date'),
      text: () => T('The tasks that stand out are the critical path: if one of them is late, the whole project is late. The “Critical path” button shows them.') },
    // The whole row, not a cell: there, a letter would begin to write.
    { id: 'why', enter: () => { inspOpen = false; gantt('names'); scrollToTask(LAUNCH); sel = new Set([LAUNCH]); primary = anchor = LAUNCH; rowMode(); render(); }, at: () => rowEl(LAUNCH), title: () => T('Ask why'),
      text: () => isPhone() ? T('Why does “{0}” fall on that day? rplan can explain any date.', name(LAUNCH)) : T('Why does “{0}” fall on that day? With the task selected, press W.', name(LAUNCH)),
      try: { done: () => inspOpen && !!$('#why') && !$('#why .wait'), help: () => act('why:' + LAUNCH), label: () => T('Show me'), at: () => $('#why')?.closest('section') || $('#why'), title: () => T('The reason, back to the first cause'), text: () => T('It says what the date waits for, task by task, and what you could change to finish sooner.') } },
    { id: 'problems', enter: () => { inspOpen = false; gantt('names'); }, at: () => $('#tools .probs'), title: () => T('What needs your attention'), text: () => T('Late tasks, people with too much work, missed deadlines: they are listed here, with ways to fix them that you can see before choosing.') },
    { id: 'views', enter: () => setView('overview'), at: () => isPhone() ? $('#vbar') : [...$('#tabs').children], title: () => T('The same plan, seen in other ways'), text: () => T('A summary for whoever asks how it is going, a board for the week, a calendar, and the work of each person. What you change in one changes in all.') },
    { id: 'share', at: () => $('#tools .share'), title: () => T('Send it to someone'), text: () => T('Reports to print, pictures, Excel, Microsoft Project, or a page that opens in any browser.') },
    { id: 'home', at: () => $('#home'), title: () => T('Come back to Home'), text: () => T('Your projects, the templates and this tour are always here.') },
    { id: 'end', at: () => isPhone() ? $('#find') : null, title: () => T('That’s all you need to start'), text: () => isPhone() ? T('Here you can look for any task and for anything rplan can do.') : T('Press {0} to look for anything rplan can do.', `<kbd>${esc(keyLabel('Ctrl+K'))}</kbd>`) },
  ];
  const step = () => STEPS[now.k], said = () => now.did ? step().try : step(), trying = () => !!step().try && !now.did;

  function draw(focus) {
    const s = said(), last = now.k === STEPS.length - 1, n = STEPS.length - 1;
    const card = `<div class="tr-card" role="dialog" aria-labelledby="tr-t" aria-describedby="tr-p"><div class="tr-h"><small>${last ? '' : T('{0} of {1}', now.k + 1, n)}</small><button class="x" data-tour="leave" aria-label="${T('Leave the tour')}" title="${T('Leave the tour')}">${ic('close')}</button></div>
      <div aria-live="polite"><h3 id="tr-t">${s.title()}</h3><p id="tr-p">${s.text()}</p></div>
      <div class="tr-f">${now.k && !last ? `<button class="btn" data-tour="back">${T('Back')}</button>` : ''}<span class="grow"></span>${last ? `<button class="btn" data-tour="leave">${T('Go to Home')}</button><button class="btn primary" data-tour="new">${T('Create my project')}</button>`
        : trying() ? `<button class="btn" data-tour="next">${T('Skip')}</button><button class="btn primary" data-tour="help">${s.try.label()}</button>` : `<button class="btn primary" data-tour="next">${now.k ? T('Next') : T('Begin')}</button>`}</div></div>`;
    box.innerHTML = `<i class="sh"></i><i class="sh"></i><i class="sh"></i><i class="sh"></i><i class="cover"></i><i class="ring"></i>${card}`;
    place(); if (focus) $('.btn.primary', box)?.focus({ preventScroll: true });
  }
  /** What is seen of an element: a panel that scrolls hides the rest. */
  const holders = new WeakMap();
  function seen(e) {
    if (!holders.has(e)) { const l = []; for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflow !== 'visible') l.push(p); holders.set(e, l); }
    let { left: l, top: t, right: r, bottom: b } = e.getBoundingClientRect();
    for (const p of holders.get(e)) { const q = p.getBoundingClientRect(); l = Math.max(l, q.left); t = Math.max(t, q.top); r = Math.min(r, q.right); b = Math.min(b, q.bottom); }
    return r > l && b > t ? { l, t, r, b } : null;
  }
  /** Dark around what the step points at, a ring on it, and the card where there is room. */
  let drawnAt = '';
  function place() {
    const z = Z(), W = vw(), H = vh(), s = said(), els = [s.at?.()].flat().filter(e => e?.isConnected), card = $('.tr-card', box); if (!card) return;
    // A menu, a list or a question of the app is on top: the tour waits beside it.
    const busy = !!$('dialog[open],#menu,#choose,#cpop:not(.note)'); box.classList.toggle('aside', busy);
    let r = null;
    for (const e of els) { const q = seen(e); if (q) r = r ? { l: Math.min(r.l, q.l / z), t: Math.min(r.t, q.t / z), r: Math.max(r.r, q.r / z), b: Math.max(r.b, q.b / z) } : { l: q.l / z, t: q.t / z, r: q.r / z, b: q.b / z }; }
    if (r) { const p = 4, more = trying() ? step().room || 0 : 0; r = { l: Math.max(0, r.l - p), t: Math.max(0, r.t - p), r: Math.min(W, r.r + p + more), b: Math.min(H, r.b + p) }; }
    const key = JSON.stringify([r, W, H, card.offsetWidth, card.offsetHeight, now.k, now.did]); if (key === drawnAt) return; drawnAt = key;
    const put = (e, l, t, w, h) => { e.style.cssText = `left:${l}px;top:${t}px;width:${Math.max(0, w)}px;height:${Math.max(0, h)}px`; };
    const [a, b, c, d] = $$('.sh', box), cover = $('.cover', box), ring = $('.ring', box), o = r || { l: W, t: H, r: W, b: H };
    put(a, 0, 0, W, o.t); put(b, 0, o.b, W, H - o.b); put(c, 0, o.t, o.l, o.b - o.t); put(d, o.r, o.t, W - o.r, o.b - o.t);
    cover.hidden = trying(); ring.hidden = !r; if (r) for (const e of [cover, ring]) put(e, o.l, o.t, o.r - o.l, o.b - o.t);
    const w = card.offsetWidth, h = card.offsetHeight, g = 12, mid = (x, y, z2) => Math.max(x, Math.min(y, z2));
    if (!r) { card.style.left = (W - w) / 2 + 'px'; card.style.top = Math.max(g, (H - h) / 2) + 'px'; return; }
    if (isPhone()) { card.style.left = '8px'; card.style.top = ((r.t + r.b) / 2 > H / 2 ? g : H - h - g) + 'px'; return; }
    const along = mid(g, r.l, W - w - g), beside = mid(g, r.t, H - h - g);
    const tall = r.b - r.t > H * .4; // beside it, so as not to hide what is around
    const [x, y] = tall && r.l - g - w > 0 ? [r.l - g - w, beside] : tall && r.r + g + w < W ? [r.r + g, beside] : r.b + g + h < H ? [along, r.b + g] : r.t - g - h > 0 ? [along, r.t - g - h] : r.l - g - w > 0 ? [r.l - g - w, beside] : r.r + g + w < W ? [r.r + g, beside] : [W - w - g, H - h - g];
    card.style.left = x + 'px'; card.style.top = y + 'px';
  }
  // What it points at moves with the app: it is followed, and what the person was asked to do is noticed.
  function follow() {
    if (!now) return;
    // Not under a finger: pressing a button also ends what was being typed, and the press has to reach the button.
    if (!pressed) { if (trying() && !$('dialog[open],#choose') && step().try.done()) { now.did = true; draw(true); } place(); }
    now.at = requestAnimationFrame(follow);
  }
  function go(k) {
    closeMenu(); closeDialog(); if (ed) closeEd();
    now.k = k; now.did = false; now.was = null; focusCrit = false; step().enter?.();
    draw(!step().try || isPhone());
  }

  async function start() {
    if (now || starting) return; starting = true;
    let j; try { await allSaved(); closeMenu(); closeDialog(); j = await api('POST', '/api/start/practice?lang=' + LANG, '', ASK_PLAN); } finally { starting = false; }
    if (!j.ok) return j.handled || toast(tr(j.error), 1);
    keepSetting({ tour: 'seen' });
    const back = { D, scenario, undo, redo, view, filter, search, sortBy, groupBy, focusCrit, inspOpen, dw, sel, primary, home: startOpen(), pane: store('gpane'), stacks: undoOfAll() };
    practice = true; undo = []; redo = []; sel = new Set(); primary = anchor = null; filter = 'all'; search = ''; sortBy = 'file'; groupBy = 'none'; focusCrit = false; inspOpen = false; files = null;
    accept(j); closeStart(back.home); now = { k: 0, back };
    document.body.classList.add('touring'); box.hidden = false; go(0); follow();
  }
  /** Puts everything as it was. The app has the person's project again, or none. */
  quitTour = () => {
    if (!now) return null;
    dispatchEvent(new Event('pointercancel')); // a bar being dragged belongs to the sample
    const { back, at } = now; cancelAnimationFrame(at); now = null; drawnAt = ''; box.hidden = true; box.innerHTML = ''; document.body.classList.remove('touring');
    if (ed) closeEd(); closeMenu(); closeDialog(); retireUndo(); practice = false; gone = api('POST', '/api/start/practice-end', '', ASK_PLAN);
    ({ undo, redo, filter, search, sortBy, groupBy, focusCrit, inspOpen, dw, sel, primary } = back); usage = null; store('gpane', back.pane || 'names'); store('dw', dw || ''); store('view', back.view); view = back.view; history.replaceState(null, '', '#' + view);
    $$('#toasts .toast:not(.err)').forEach(t => t.remove()); // they spoke of the sample
    if (back.D) { D = null; accept(back.D); if (back.scenario) scenarioIs(back.scenario); undoOfAllIs(back.stacks); render(); } else D = null;
    return back;
  };
  // A change on its way would arrive when the person's project is already back, so it is waited for.
  leaveTour = async () => { await allSaved(); const back = quitTour(); await gone; return back; };
  async function leave(then) {
    const back = await leaveTour(); if (!back) return;
    if (back.D) await enqueue(() => D && reload()); // it may have changed in another window meanwhile
    if (then || back.home || !back.D) await showStart();
    if (then) act(then);
  }
  box.addEventListener('pointerdown', () => { pressed = true; });
  for (const n of ['pointerup', 'pointercancel']) window.addEventListener(n, () => setTimeout(() => { pressed = false; }), true);
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-tour]'); if (!b || !now) return; e.stopPropagation();
    ({ next: () => go(now.k + 1), back: () => go(now.k - 1), help: () => step().try.help(), leave: () => leave(), new: () => leave('new') })[b.dataset.tour]();
  });
  // The keys: the ones of the step while the person tries it, and otherwise only to move through the tour.
  window.addEventListener('keydown', e => {
    if (!now || drag || dragging || $('dialog[open],#menu,#choose')) return; // Esc first lets go of what is being dragged
    const inCard = box.contains(e.target), free = trying() && !inCard, mod = e.ctrlKey || e.metaKey, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === 'Escape') { if (free && ed) return; stop(); return leave(); }
    if (free && (!mod || /^[zyxcva]$/i.test(e.key)) && !/^F\d/.test(e.key) && !(e.key === '?' || e.key === '/' || /^g$/i.test(e.key) && !ed)) return;
    if (inCard && (e.key === 'Enter' || e.key === ' ')) return e.stopImmediatePropagation();
    if (inCard && e.key === 'Tab') { const l = $$('button', box), i = l.indexOf(document.activeElement); stop(); return l[(i + (e.shiftKey ? -1 : 1) + l.length) % l.length].focus(); }
    stop(); if (free) return;
    if ((e.key === 'ArrowRight' || e.key === 'Enter') && now.k < STEPS.length - 1) go(now.k + 1); else if (e.key === 'ArrowLeft' && now.k) go(now.k - 1); else $('.btn.primary', box)?.focus();
  }, true);

  registerAction('tour', start);
  registerAction('tour-no', () => { keepSetting({ tour: 'no' }); if (startOpen()) showStart(); });
  registerCommand({ id: 'tour', group: 'app', icon: 'hand', label: () => T('Tour of rplan'), words: 'tutorial help learn guide ayuda aprender recorrido', start: true, when: () => !window.RPLAN_WEB?.preview, run: start });
  registerMenu('more', () => window.RPLAN_WEB?.preview ? [] : [['tour', T('Tour of rplan'), '', '', { icon: 'hand' }]]);

  addStrings('es', {
    'rplan in two minutes': 'rplan en dos minutos', 'This is a sample project: the launch of a website. Change whatever you like, because nothing here is saved.': 'Este es un proyecto de ejemplo: el lanzamiento de un sitio web. Cambia lo que quieras, porque aquí no se guarda nada.',
    'Change how long a task takes': 'Cambia la duración de una tarea', 'Each row is a task. Let’s make “{0}” take {1} days instead of {2}.': 'Cada fila es una tarea. Vamos a hacer que “{0}” dure {1} días en lugar de {2}.', 'Each row is a task. “{0}” takes {1} days: type {2} and press Enter.': 'Cada fila es una tarea. “{0}” dura {1} días: escribe {2} y presiona Enter.',
    'Do it for me': 'Hazlo por mí', 'rplan calculated the dates again': 'rplan volvió a calcular las fechas', 'The project used to finish on {0}. Now it finishes on {1}. You will always see the date here.': 'El proyecto terminaba el {0}. Ahora termina el {1}. Aquí siempre verás la fecha.',
    'Or drag its bar': 'O arrastra su barra', 'Drag the right edge of the bar “{0}” to make it longer, or the middle to move it.': 'Arrastra el borde derecho de la barra “{0}” para alargarla, o el centro para moverla.', 'The tasks that wait for it moved too': 'También se movieron las tareas que dependen de ella',
    'The arrows say which task goes after which.': 'Las flechas dicen qué tarea va después de cuál.', 'If you change your mind, {0} undoes any change.': 'Si te arrepientes, {0} deshace cualquier cambio.', 'Any change can be undone.': 'Cualquier cambio se puede deshacer.',
    'What decides the finish date': 'Lo que decide la fecha de fin', 'The tasks that stand out are the critical path: if one of them is late, the whole project is late. The “Critical path” button shows them.': 'Las tareas que resaltan son la ruta crítica: si una se atrasa, se atrasa todo el proyecto. El botón “Ruta crítica” las muestra.',
    'Ask why': 'Pregunta por qué', 'Why does “{0}” fall on that day? rplan can explain any date.': '¿Por qué “{0}” cae en ese día? rplan puede explicar cualquier fecha.', 'Why does “{0}” fall on that day? With the task selected, press W.': '¿Por qué “{0}” cae en ese día? Con la tarea seleccionada, presiona W.', 'Show me': 'Mostrar',
    'The reason, back to the first cause': 'La razón, hasta la primera causa', 'It says what the date waits for, task by task, and what you could change to finish sooner.': 'Dice de qué depende la fecha, tarea por tarea, y qué podrías cambiar para terminar antes.',
    'What needs your attention': 'Lo que necesita tu atención', 'Late tasks, people with too much work, missed deadlines: they are listed here, with ways to fix them that you can see before choosing.': 'Aquí están las tareas atrasadas, las personas con demasiado trabajo y las fechas límite que no se cumplen, con soluciones que puedes ver antes de elegir.',
    'The same plan, seen in other ways': 'El mismo plan, visto de otras formas', 'A summary for whoever asks how it is going, a board for the week, a calendar, and the work of each person. What you change in one changes in all.': 'Un resumen para quien pregunta cómo va, un tablero para la semana, un calendario y el trabajo de cada persona. Lo que cambias en una cambia en todas.',
    'Reports to print, pictures, Excel, Microsoft Project, or a page that opens in any browser.': 'Reportes para imprimir, imágenes, Excel, Microsoft Project o una página que se abre en cualquier navegador.',
    'Come back to Home': 'Vuelve a Inicio', 'Your projects, the templates and this tour are always here.': 'Aquí están siempre tus proyectos, las plantillas y este recorrido.', 'That’s all you need to start': 'Con esto ya puedes empezar', 'Press {0} to look for anything rplan can do.': 'Presiona {0} para buscar cualquier cosa que rplan puede hacer.',
    '{0} of {1}': '{0} de {1}', 'Leave the tour': 'Salir del recorrido', 'Back': 'Atrás', 'Go to Home': 'Ir a Inicio', 'Create my project': 'Crear mi proyecto', 'Skip': 'Saltar', 'Next': 'Siguiente', 'Begin': 'Empezar', 'Here you can look for any task and for anything rplan can do.': 'Aquí puedes buscar cualquier tarea y cualquier cosa que rplan puede hacer.', 'Sample project of the tour: nothing is saved': 'Proyecto de ejemplo del recorrido: no se guarda nada',
  });
  ES_SERVER.push([/^the practice project isn't there any more$/, 'el proyecto de ejemplo del recorrido ya no está']);
})();
