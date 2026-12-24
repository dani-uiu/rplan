"use strict";
/* The small Gantt of the front page: a real, if tiny, scheduler. Working days, links, slack and the critical path.
   The build also runs this file to write the chart into the page, so it is there without scripts. */
(() => {
  // Monday 1 March 2027 is day 0. Task: English, Spanish, working days, what it waits for.
  const DAY0 = Date.UTC(2027, 2, 1), PLAN = [
    ['Permit', 'Licencia', 5, []], ['Walls', 'Muros', 6, [0]], ['Wiring', 'Cableado', 4, [0]], ['Painting', 'Pintura', 3, [1, 2]],
    ['Build shelves', 'Fabricar estantes', 8, [0]], ['Install shelves', 'Instalar estantes', 2, [3, 4]], ['Library opens', 'Abre la biblioteca', 0, [5]],
  ];
  const WORDS = {
    en: { d: n => `${n} d`, days: n => n === 1 ? '1 working day' : `${n} working days`, opens: s => `The library opens ${s}`, same: 'on schedule', later: () => ' late', sooner: () => ' early',
      because: s => `Tasks that set the date: ${s}.`, bar: (n, a, l, c) => `${n}: starts ${a}, ${l}${c ? ', critical' : ''}`, chart: 'Gantt chart of seven linked tasks. The critical path is Permit, Walls, Painting, Install shelves.', stop: (n, p) => `${n} can’t start before ${p} ends: they are linked.`, first: n => `${n} can’t start before the project does.` },
    es: { d: n => `${n} d`, days: n => n === 1 ? 'con 1 día laborable' : `con ${n} días laborables`, opens: s => `La biblioteca abre el ${s}`, same: 'a tiempo', later: () => ' de retraso', sooner: () => ' de adelanto',
      because: s => `Tareas que definen la fecha: ${s}.`, bar: (n, a, l, c) => `${n}: empieza el ${a}, ${l}${c ? ', crítica' : ''}`, chart: 'Diagrama de Gantt con siete tareas vinculadas. La ruta crítica es Licencia, Muros, Pintura, Instalar estantes.', stop: (n, p) => `${n} no puede empezar antes de que termine ${p}: están vinculadas.`, first: n => `${n} no puede empezar antes que el proyecto.` },
  };
  // A working day as days since the first Monday. A finish is the evening of its last working day.
  const from = w => Math.floor(w / 5) * 7 + w % 5, until = w => w ? from(w - 1) + 1 : 0;
  const say = (d, lang) => new Date(DAY0 + d * 864e5).toLocaleDateString(lang === 'es' ? 'es' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(',', '');
  const fresh = () => PLAN.map(([, , dur, after]) => ({ dur, after, lag: 0 }));
  function schedule(tasks) {
    for (const t of tasks) { t.min = Math.max(0, ...t.after.map(i => tasks[i].end)); t.at = t.min + t.lag; t.end = t.at + t.dur; }
    const finish = Math.max(...tasks.map(t => t.end)); // backwards, for the slack
    for (let i = tasks.length - 1; i >= 0; i--) { const next = tasks.filter(t => t.after.includes(i)); tasks[i].slack = Math.min(finish, ...next.map(t => t.end - t.dur - t.lag + t.slack)) - tasks[i].end; }
    return finish;
  }
  const PROMISED = schedule(fresh()), nameOf = (i, lang) => PLAN[i][lang === 'es' ? 1 : 0];
  function draw(tasks, lang, w) {
    const finish = schedule(tasks), small = w < 600, W = WORDS[lang], left = small ? 0 : 168, right = small ? 12 : 56, row = small ? 52 : 44, top = 34, span = Math.max(28, until(finish) + 5), px = (w - left - right) / span, X = d => +(left + d * px).toFixed(1);
    const y = i => top + i * row + (small ? 24 : 11), H = 22, h = top + tasks.length * row; let s = '';
    for (let d = 0; d < span; d++) if (d % 7 === 5) s += `<rect class="off" x="${X(d)}" y="${top}" width="${+(Math.min(2, span - d) * px).toFixed(1)}" height="${h - top}"/>`;
    for (let d = 0; d < span; d += 7) s += `<path class="rule" d="M${X(d)} ${top - 10}V${h}"/><text class="wk" x="${X(d) + 6}" y="${top - 14}">${new Date(DAY0 + d * 864e5).toLocaleDateString(lang === 'es' ? 'es' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</text>`;
    tasks.forEach((t, i) => t.after.forEach(p => {
      const a = tasks[p], x1 = X(until(a.end)), x2 = X(t.dur ? from(t.at) : until(t.at)) + (t.dur ? 6 : 0), hot = !a.slack && !t.slack && a.end === t.at;
      s += `<path class="link${hot ? ' hot' : ''}" d="M${x1} ${y(p) + H / 2}H${Math.max(x1, x2)}V${y(i) - 1}"/>`;
    }));
    tasks.forEach((t, i) => {
      const n = nameOf(i, lang), a = X(t.dur ? from(t.at) : until(t.at)), b = X(until(t.end)), label = small ? `<text class="nm" x="2" y="${y(i) - 7}">${n}</text>` : `<text class="nm" x="0" y="${y(i) + 16}">${n}</text>`;
      if (!t.dur) { s += `${label}<path class="ms" d="M${a} ${y(i) + 1}l10 10-10 10-10-10z"/>`; return; }
      s += `${label}<g class="bar${t.slack ? '' : ' crit'}" data-i="${i}" tabindex="0" role="slider" aria-label="${n}" aria-valuemin="0" aria-valuemax="40" aria-valuenow="${t.at}" aria-valuetext="${W.bar(n, say(from(t.at), lang), W.days(t.dur), !t.slack)}"><rect class="ring" x="${a - 3}" y="${y(i) - 3}" width="${+(b - a + 6).toFixed(1)}" height="${H + 6}" rx="7"/><rect class="body" x="${a}" y="${y(i)}" width="${+(b - a).toFixed(1)}" height="${H}" rx="4"/><path class="grip" d="M${b - 6} ${y(i) + 6}v10"/><rect class="edge" data-edge="1" x="${b - 12}" y="${y(i) - 4}" width="18" height="${H + 8}"/></g>${b - a > 40 ? `<text class="in" x="${a + 8}" y="${y(i) + 15.5}">${W.d(t.dur)}</text>` : ''}`;
    });
    return { svg: `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMinYMin meet" role="group" aria-label="${W.chart}">${s}</svg>`, px, finish };
  }
  function verdict(tasks, lang) {
    const finish = schedule(tasks), W = WORDS[lang], by = finish - PROMISED, chain = []; let i = tasks.length - 1;
    while (i !== undefined) { const t = tasks[i]; if (t.dur) chain.unshift(nameOf(i, lang)); i = t.after.find(p => tasks[p].end === t.min && !tasks[p].slack); }
    return `<strong>${W.opens(say(until(finish) - 1, lang))}</strong>, ${by ? W.days(Math.abs(by)) + (by > 0 ? W.later() : W.sooner()) : W.same}. ${W.because(chain.join(' → '))}`;
  }
  const inside = (tasks, lang, w) => `<p class="mini-say" id="mini-say">${verdict(tasks, lang)}</p><div class="mini-chart">${draw(tasks, lang, w).svg}</div>`;
  if (typeof document === 'undefined') { globalThis.miniHtml = lang => inside(fresh(), lang, 1000); return; }

  // ---------- in the page ----------
  const root = document.querySelector('#mini'), lang = document.documentElement.lang === 'es' ? 'es' : 'en';
  if (root) {
    let tasks = fresh(), drag = null, px = 1, held = null;
    const chart = root.querySelector('.mini-chart'), line = root.querySelector('#mini-say'), live = root.querySelector('#mini-live'), back = root.querySelector('#mini-reset');
    const show = keep => { const r = draw(tasks, lang, Math.max(280, chart.clientWidth)); px = r.px; chart.innerHTML = r.svg; line.innerHTML = verdict(tasks, lang); back.disabled = !tasks.some((t, i) => t.lag || t.dur !== PLAN[i][2]); if (keep != null) chart.querySelector(`[data-i="${keep}"]`)?.focus({ preventScroll: true }); };
    const tell = why => { live.textContent = ''; setTimeout(() => { live.textContent = why || line.textContent; }, 60); };
    const hint = why => { if (why) line.insertAdjacentHTML('beforeend', ` <em>${why}</em>`); };
    const wall = i => { const t = tasks[i], p = t.after.find(p => tasks[p].end === t.min); return p === undefined ? WORDS[lang].first(nameOf(i, lang)) : WORDS[lang].stop(nameOf(i, lang), nameOf(p, lang)); };
    /** Moves the start or the end by working days. Links hold: before them there is no going. */
    function change(i, by, edge, was) {
      const t = tasks[i], to = (edge ? was.dur : was.lag) + by; let why = '';
      if (edge) t.dur = Math.min(15, Math.max(1, to)); else { if (to < 0) why = wall(i); t.lag = Math.min(15, Math.max(0, to)); }
      return why;
    }
    chart.addEventListener('pointerdown', e => {
      const b = e.target.closest('.bar'); if (!b || e.button) return;
      e.preventDefault(); const i = +b.dataset.i, t = tasks[i];
      drag = { i, edge: !!e.target.dataset.edge, x: e.clientX, was: { dur: t.dur, lag: t.lag, day: t[e.target.dataset.edge ? 'end' : 'at'] } };
      chart.setPointerCapture(e.pointerId); chart.classList.add('busy'); show(i);
    });
    chart.addEventListener('pointermove', e => {
      if (!drag) return;
      // Pixels are days of the calendar; tasks count working days.
      const d = (e.clientX - drag.x) / px, by = Math.round(d * 5 / 7); if (by === drag.by) return; drag.by = by;
      drag.why = change(drag.i, by, drag.edge, drag.was); show(drag.i); hint(drag.why);
    });
    const stop = () => { if (!drag) return; const why = drag.why; drag = null; chart.classList.remove('busy'); tell(why); };
    chart.addEventListener('pointerup', stop); chart.addEventListener('pointercancel', stop);
    chart.addEventListener('keydown', e => {
      const b = e.target.closest('.bar'), by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!b || !by) return;
      e.preventDefault(); const i = +b.dataset.i, why = change(i, by, e.shiftKey, tasks[i]); show(i); hint(why); tell(why);
    });
    back.addEventListener('click', () => { tasks = fresh(); show(); tell(); chart.querySelector('.bar').focus({ preventScroll: true }); });
    root.classList.add('on'); show();
    let wide = chart.clientWidth; new ResizeObserver(() => { if (chart.clientWidth !== wide) { wide = chart.clientWidth; if (!drag) show(); } }).observe(chart);
  }

  // The app opens in the language of the page it was opened from, unless someone chose one there.
  for (const a of document.querySelectorAll('a[href^="/app/"]')) a.addEventListener('click', () => { try { localStorage.getItem('rplan.lang') || localStorage.setItem('rplan.lang', lang); } catch (e) {} });
  // The other language is offered to whoever's browser speaks it, once.
  const offer = document.querySelector('#offer'), mine = (navigator.languages || [navigator.language]).map(l => l.slice(0, 2).toLowerCase()).find(l => l === 'es' || l === 'en');
  try { if (offer && mine && mine !== lang && !localStorage.getItem('rplan.site.lang')) offer.hidden = false; } catch (e) {}
  const chosen = () => { try { localStorage.setItem('rplan.site.lang', '1'); } catch (e) {} if (offer) offer.hidden = true; };
  offer?.querySelector('button').addEventListener('click', chosen);
  for (const a of document.querySelectorAll('a[hreflang]')) a.addEventListener('click', chosen);
})();
