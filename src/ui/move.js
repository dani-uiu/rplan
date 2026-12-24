"use strict";
/* rplan — moving a task to another date, stretching it, and recording that it started or finished. Every view that
   lets people drag tasks uses these, so the same gesture means the same thing everywhere. Also: the small question
   next to the pointer, and dragging with mouse, pen or finger. */

/* ---------- working time (the project's calendar) ---------- */
/** Working minutes from a to b; negative when b comes first. */
function workBetween(a, b) {
  if (b < a) return -workBetween(b, a);
  let n = 0;
  for (let d = Math.floor(a / 1440); d * 1440 < b; d++) for (const [x, y] of dayHours(d)) n += Math.max(0, Math.min(b, d * 1440 + y) - Math.max(a, d * 1440 + x));
  return n;
}
/** The first working minute at or after m. */
function nextWork(m) {
  for (let d = Math.floor(m / 1440), n = 0; n < 4000; d++, n++) for (const [x, y] of dayHours(d)) if (d * 1440 + y > m) return Math.max(m, d * 1440 + x);
  return m;
}
/** m working minutes after (or, if negative, before) a. */
function addWork(a, m) {
  let left = Math.abs(m), d = Math.floor(a / 1440);
  if (!left) return a;
  for (let n = 0; n < 8000; n++, d += m > 0 ? 1 : -1) {
    const hours = m > 0 ? dayHours(d) : [...dayHours(d)].reverse();
    for (const [x, y] of hours) {
      const from = Math.max(d * 1440 + x, m > 0 ? a : -Infinity), to = Math.min(d * 1440 + y, m > 0 ? Infinity : a), room = to - from;
      if (room <= 0) continue;
      if (left <= room) return m > 0 ? from + left : to - left;
      left -= room;
    }
  }
  return a;
}
const dayStart = d => d * 1440 + (dayHours(d)[0] || STD[0])[0];
const dayEnd = d => d * 1440 + (dayHours(d).at(-1) || STD[1])[1];

/* ---------- a question next to the pointer ---------- */
let chooseDone = null;
/** Asks with a few buttons at a point of the screen: resolves to the id picked, or null (Esc, a click elsewhere).
    options: [{ id, label, hint }], the first is the default. */
function chooseAt({ title, text, options, x, y }) {
  chooseDone?.(null); closeMenu();
  const el = document.createElement('div'), back = focusSel(document.activeElement);
  el.className = 'menu choose'; el.id = 'choose'; el.tabIndex = -1;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-labelledby', 'choose-t');
  el.innerHTML = `<h3 id="choose-t">${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${options.map((o, k) => `<button class="mi" data-choose="${esc(o.id)}">${ic(k ? o.icon || 'pin' : o.icon || 'link')}<span>${esc(o.label)}${o.hint ? `<small>${esc(o.hint)}</small>` : ''}</span></button>`).join('')}<button class="mi" data-choose="">${ic('close')}<span>${T('Cancel')}</span></button>`;
  document.body.appendChild(el);
  if (!isPhone()) {
    const z = Z(), r = x == null ? $('main').getBoundingClientRect() : null, px = (r ? r.left + r.width / 2 : x) / z, py = (r ? r.top + r.height / 3 : y) / z;
    el.style.left = Math.max(8, Math.min(px + 8, vw() - el.offsetWidth - 8)) + 'px';
    el.style.top = Math.max(8, Math.min(py + 8, vh() - el.offsetHeight - 8)) + 'px';
  }
  const items = $$('button', el);
  items[0].focus({ preventScroll: true });
  return new Promise(res => {
    const away = e => { if (!el.contains(e.target)) done(null); };
    const done = v => { chooseDone = null; removeEventListener('pointerdown', away, true); el.remove(); if (back) document.querySelector(back)?.focus({ preventScroll: true }); res(v); };
    chooseDone = done;
    addEventListener('pointerdown', away, true);
    el.addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('[data-choose]'); if (b) done(b.dataset.choose || null); });
    el.addEventListener('keydown', e => {
      e.stopPropagation();
      const k = items.indexOf(document.activeElement), to = { ArrowDown: k + 1, ArrowUp: k - 1, Home: 0, End: items.length - 1, Tab: k + (e.shiftKey ? -1 : 1) }[e.key];
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
      else if (to !== undefined) { e.preventDefault(); items[(to + items.length) % items.length].focus(); }
    });
  });
}

/* ---------- moving ---------- */
/** The links of t that can be seen here, with the earliest start each one allows (null for links to its finish). */
function startLinks(t) {
  return t.deps.map((d, k) => {
    const p = task(d.id); if (!p || p.inactive) return null;
    const base = d.kind[0] === 'F' ? p.ef : p.es, lag = d.pct != null ? Math.round(p.edur * d.pct / 100) : d.lag, el = d.elapsed || (d.pct != null && p.elapsed);
    return { k, d, p, base, lag, el, bound: d.kind[1] === 'S' ? el ? base + lag : addWork(base, lag) : null };
  }).filter(Boolean);
}
const quoted = names => names.slice(0, 2).map(n => `“${n}”`).join(', ') + (names.length > 2 ? ' ' + T('and {0} more', names.length - 2) : '');
const spanWords = m => { const v = Math.round(Math.abs(m) / dmin() * 10) / 10; return Math.abs(m) >= dmin() ? plural(v, '1 day', '{0} days').replace(String(v), FMT.num.format(v)) : fmtHours(Math.abs(m)); };

/** Moves a task so that it starts at newStart (minutes from the project's start, like t.es; a multiple of 1440 means
    "that day"). Never pins a linked task in silence: it asks at { x, y }, in screen pixels, whether to keep the link and
    add lag or to pin the date. Resolves to whether the project changed; the page is redrawn either way. */
async function moveTask(id, newStart, at = {}) {
  const t = task(id); if (!t) return false;
  const day = Math.floor(newStart / 1440), whole = newStart % 1440 === 0, stay = msg => { if (msg) toast(msg, 1); render(); return false; };
  if (whole ? day === sDay(t) : newStart === t.es) return stay();
  if (t.af != null || (t.done && !t.summary)) return stay(T('“{0}” is finished. Change its actual dates in Details.', t.name));
  const target = t.elapsed ? newStart : nextWork(newStart), links = startLinks(t), bounds = links.filter(l => l.bound != null);
  const said = nice(Math.floor(target / 1440)), later = target > t.es;
  let how = 'date';
  // The links decide the start when nothing else holds the task back further.
  const held = bounds.length ? Math.max(...bounds.map(l => nextWork(l.bound))) : -Infinity, finishLinks = links.length > bounds.length;
  if (links.length && t.manual == null && t.as == null) {
    const drives = finishLinks || Math.floor(held / 1440) >= sDay(t);
    if (later ? drives : target < held || finishLinks) {
      const names = links.filter(l => later ? l.bound == null || l.bound === Math.max(...bounds.map(x => x.bound)) : l.bound == null || nextWork(l.bound) > target).map(l => l.p.name), one = names.length === 1;
      const gap = spanWords(workBetween(t.es, target));
      how = await chooseAt({
        ...at, title: T('Move “{0}” to {1}?', t.name, said), text: T('It waits for {0}.', quoted(names)),
        options: later ? [
          { id: 'lag', label: T('Keep the link and add {0} of lag', gap), hint: T('It keeps moving with {0}', quoted(names)) },
          { id: 'date', label: T('Pin this date'), hint: T('It won\'t start before {0}, even if earlier tasks change', said) },
        ] : [
          { id: 'lag', label: one ? T('Keep the link and overlap by {0}', gap) : T('Keep the links and overlap'), hint: T('It starts before {0} is finished', quoted(names)) },
          { id: 'cut', icon: 'close', label: one ? T('Remove the link and start on this date') : T('Remove the links and start on this date'), hint: T('It no longer waits for {0}', quoted(names)) },
        ],
      });
      if (!how) return stay();
    }
  }
  const was = t.constraint, replaced = was && !['snet', 'mso'].includes(was.type) && how !== 'lag';
  return commit(m => {
    const x = mt(m, id); if (!x) return false;
    // A delay from leveling would come on top of the new date.
    x.delay = 0; x.lsplits = [];
    if (x.manual != null) { x.manual = whole ? dayStart(Math.floor(target / 1440)) : target; return; }
    if (x.as != null) { x.as = whole ? dayStart(day) : target; return; }
    if (how === 'lag') {
      const top = Math.max(...bounds.map(l => l.bound));
      for (const l of links) {
        const d = x.deps[l.k];
        if (l.bound == null) { d.lag = l.lag + (l.el ? target - t.es : workBetween(t.es, target)); }
        else if (later ? l.bound === top : nextWork(l.bound) > target) d.lag = l.el ? target - l.base : workBetween(l.base, target);
        else continue;
        d.pct = null; d.elapsed = l.el;
      }
      if (x.constraint?.type === 'snet' && x.constraint.at > target) x.constraint = null;
      return;
    }
    if (how === 'cut') x.deps = x.deps.filter((d, k) => { const l = links.find(l => l.k === k); return !l || (l.bound != null && nextWork(l.bound) <= target); });
    x.constraint = { type: was?.type === 'mso' ? 'mso' : 'snet', at: newStart };
  }, j => {
    const n = j.tasks.find(x => x.id === id), got = Math.floor(n.es / 1440);
    if (n.es > target && got !== Math.floor(target / 1440)) return T('“{0}” can\'t start before {1} for another reason. Check “Start” in Details.', t.name, nice(got));
    const msg = t.as != null ? T('“{0}”: the actual start is now {1}', t.name, nice(got)) : how === 'lag' ? T('Moved “{0}” to {1} and kept its link', t.name, nice(got)) : how === 'cut' ? T('Moved “{0}” to {1} and removed its link', t.name, nice(got)) : links.length ? T('Pinned “{0}”: it starts no earlier than {1}', t.name, nice(got)) : T('Moved “{0}” to {1}', t.name, nice(got));
    return msg + (replaced ? '. ' + T('This replaces the constraint “{0}”', consLabel(was)) : '');
  });
}

/** Changes the duration so that the task ends on endDay (a day number). */
function stretchTask(id, endDay) {
  const t = task(id); if (!t) return Promise.resolve(false);
  const stay = msg => { if (msg) toast(msg, 1); render(); return Promise.resolve(false); };
  if (t.summary || t.sub) return stay(T('The duration of “{0}” is calculated from the tasks inside it', t.name));
  if (t.af != null) return stay(T('“{0}” is finished. Change its actual dates in Details.', t.name));
  if (t.work != null && !t.fixedUnits) return stay(T('The duration of “{0}” is calculated from its work and the people on it', t.name));
  const end = Math.max(endDay, sDay(t)), dur = t.elapsed ? (end + 1) * 1440 - t.es : workBetween(t.es, (end + 1) * 1440);
  if (end === fDay(t) || dur <= 0 || dur === t.edur) return stay();
  return commit(m => { const x = mt(m, id); if (x.fixedUnits && x.work != null) x.work = Math.round(dur * (unitsSum(x) || 1)); else x.dur = dur; },
    j => T('“{0}” now takes {1} and ends {2}', t.name, fmtDur(dur, t.elapsed), nice(fDay(j.tasks.find(x => x.id === id)))));
}

/* ---------- progress as of a day ---------- */
/** The day the plan is looked at from: the status date, or today. */
const refDay = () => D.status ?? todayOff();
const refTime = () => D.status != null ? (D.status + 1) * 1440 : nowRel();
let asOfSaid = null; // the answer holds until the status date changes
/** The day on which something that is being recorded happened. Only asks when the status date isn't today. */
async function askAsOf(at = {}) {
  const today = Math.max(0, todayOff()), key = `${D.path}|${D.status}`;
  if (D.status == null || D.status === today) return { day: today };
  if (asOfSaid === key) return { day: D.status };
  const a = await chooseAt({
    ...at, title: T('When did this happen?'), text: T('The status date is {0}: progress is measured as of that day.', niceY(D.status)),
    options: [
      { id: 'status', icon: 'flag', label: T('By the status date, {0}', nice(D.status)), hint: T('It won\'t ask again until the status date changes') },
      { id: 'today', icon: 'today', label: T('Today, {0}', nice(today)), hint: T('Also changes the status date to today') },
    ],
  });
  if (!a) return null;
  if (a === 'status') { asOfSaid = key; return { day: D.status }; }
  return { day: today, move: true };
}
const statusOf = t => t.done ? 'done' : t.started ? 'doing' : 'todo';
/** Writes "not started", "in progress" or "done" as of `day` into the task x of a model. Returns the % it leaves. */
function writeStatus(x, cur, to, day) {
  if (to === 'todo') { x.as = x.af = x.ac = null; x.pct = 0; }
  else if (to === 'doing') { x.as = x.as ?? (cur.started ? cur.es : dayStart(day)); x.af = null; if (x.pct >= 100) x.pct = 90; }
  else {
    const end = cur.edur ? dayEnd(day) : dayStart(day);
    x.as = x.as ?? Math.min(cur.es, cur.edur ? dayStart(day) : end);
    x.af = Math.min(cur.ef, end); if (x.af < x.as || (cur.edur && x.af === x.as)) x.af = Math.max(end, x.as);
    x.pct = 100;
  }
  return x.pct;
}
/** Marks a task as not started, in progress or done, asking for the day only if it isn't clear. */
async function setStatus(id, to, at) {
  const t = task(id), no = msg => { toast(msg, 1); render(); return false; };
  if (!t || statusOf(t) === to) { render(); return false; }
  if (t.summary) return no(T('The progress of a phase is calculated from its tasks'));
  if (t.sub) return no(T('The progress of a sub-project comes from its own file'));
  if (to === 'doing' && t.edur === 0) return no(T('“{0}” is a milestone: it can only be done or not started', t.name));
  const when = to === 'todo' || (to === 'doing' && t.done) ? { day: refDay() } : await askAsOf(at);
  if (!when) { render(); return false; }
  return commit(m => { if (when.move) m.status = when.day; writeStatus(mt(m, id), t, to, when.day); }, j => {
    const n = j.tasks.find(x => x.id === id);
    return to === 'todo' ? T('“{0}” is now not started. Its actual dates and progress were cleared.', t.name)
      : to === 'done' ? T('“{0}” is done: finished {1}', t.name, nice(fDay(n)))
      : t.done ? T('“{0}” is in progress again, at {1}%', t.name, n.pct) : T('“{0}” started {1}', t.name, nice(sDay(n)));
  });
}

/* ---------- dragging ----------
   dragPointer(root, { pick, start, move, drop, end }): pick(e) returns what is under the pointer (or nothing); start,
   move and drop get it back. A mouse drags after a few pixels, a finger after resting on the thing, so scrolling
   still works. end() always runs, also when Esc or the system stops the drag. */
let dragging = null;
function dragPointer(root, o) {
  root.addEventListener('touchmove', e => { if (dragging?.on) e.preventDefault(); }, { passive: false });
  root.addEventListener('contextmenu', e => { if (dragging?.touch) e.preventDefault(); });
  root.addEventListener('pointerdown', e => {
    if (e.button !== 0 || dragging) return;
    const what = o.pick(e); if (!what) return;
    const me = dragging = { on: false, touch: e.pointerType === 'touch', x: e.clientX, y: e.clientY }, view = root;
    let timer = 0, roll = 0;
    const begin = ev => { me.on = true; hideTip(); hideHint(); document.body.classList.add('dragging-on'); o.start(what, ev); roll = setInterval(scroll, 30); };
    // Near an edge the view scrolls along.
    const scroll = () => {
      const r = $('#main').getBoundingClientRect(), v = $('#main .view'), edge = 36, step = (p, a, b) => p < a + edge ? -12 : p > b - edge ? 12 : 0; if (!v) return;
      const l = v.scrollLeft, t = v.scrollTop; v.scrollLeft += step(me.x, r.left, r.right); v.scrollTop += step(me.y, r.top, r.bottom);
      if (l !== v.scrollLeft || t !== v.scrollTop) o.move?.(what, { clientX: me.x, clientY: me.y });
    };
    const stop = () => {
      clearTimeout(timer); clearInterval(roll); dragging = null; document.body.classList.remove('dragging-on'); hideTip();
      removeEventListener('pointermove', moved); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', esc_, true);
      if (me.on) o.end?.(what);
    };
    const moved = ev => {
      me.x = ev.clientX; me.y = ev.clientY;
      if (me.on) return o.move?.(what, ev);
      const far = Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY);
      if (me.touch) { if (far > 8) stop(); } else if (far > 4) { begin(e); o.move?.(what, ev); }
    };
    const up = ev => { const on = me.on; if (on && (ev.clientX !== me.x || ev.clientY !== me.y)) moved(ev); stop(); if (on) { noClick(); o.drop(what, ev); } };
    const cancel = () => stop();
    const esc_ = ev => { if (ev.key === 'Escape' && me.on) { ev.preventDefault(); ev.stopPropagation(); stop(); } };
    addEventListener('pointermove', moved); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', esc_, true);
    if (me.touch) timer = setTimeout(() => begin(e), 350);
  });
}

addStrings('es', {
  'and {0} more': 'y {0} más',
  '“{0}” is finished. Change its actual dates in Details.': '“{0}” ya terminó. Cambia sus fechas reales en Detalles.',
  'Move “{0}” to {1}?': '¿Mover “{0}” al {1}?', 'It waits for {0}.': 'Espera a {0}.',
  'Keep the link and add {0} of lag': 'Conservar el vínculo y agregar {0} de retraso', 'It keeps moving with {0}': 'Se seguirá moviendo con {0}',
  'Pin this date': 'Fijar esta fecha', 'It won\'t start before {0}, even if earlier tasks change': 'No empezará antes del {0}, aunque cambien las tareas anteriores',
  'Keep the link and overlap by {0}': 'Conservar el vínculo y traslapar {0}', 'Keep the links and overlap': 'Conservar los vínculos y traslapar',
  'It starts before {0} is finished': 'Empieza antes de que termine {0}',
  'Remove the link and start on this date': 'Quitar el vínculo y empezar en esta fecha', 'Remove the links and start on this date': 'Quitar los vínculos y empezar en esta fecha',
  'It no longer waits for {0}': 'Ya no esperará a {0}',
  '“{0}” can\'t start before {1} for another reason. Check “Start” in Details.': '“{0}” no puede empezar antes del {1} por otro motivo. Revisa “Comienzo” en Detalles.',
  '“{0}”: the actual start is now {1}': '“{0}”: el comienzo real ahora es el {1}',
  'Moved “{0}” to {1} and kept its link': '“{0}” se movió al {1} y conserva su vínculo',
  'Moved “{0}” to {1} and removed its link': '“{0}” se movió al {1} y se quitó su vínculo',
  'Pinned “{0}”: it starts no earlier than {1}': 'Se fijó la fecha de “{0}”: no empieza antes del {1}',
  'Moved “{0}” to {1}': '“{0}” se movió al {1}', 'This replaces the constraint “{0}”': 'Reemplaza esta restricción: “{0}”',
  'The duration of “{0}” is calculated from the tasks inside it': 'La duración de “{0}” se calcula con las tareas que contiene',
  'The duration of “{0}” is calculated from its work and the people on it': 'La duración de “{0}” se calcula con su trabajo y las personas asignadas',
  '“{0}” now takes {1} and ends {2}': '“{0}” ahora dura {1} y termina el {2}',
  'When did this happen?': '¿Cuándo ocurrió?', 'The status date is {0}: progress is measured as of that day.': 'La fecha de estado es el {0} y el avance se mide a ese día.',
  'By the status date, {0}': 'A la fecha de estado, {0}', 'It won\'t ask again until the status date changes': 'No volverá a preguntar hasta que cambie la fecha de estado',
  'Today, {0}': 'Hoy, {0}', 'Also changes the status date to today': 'También cambia la fecha de estado a hoy',
  'The progress of a phase is calculated from its tasks': 'El avance de una fase se calcula con sus tareas', 'The progress of a sub-project comes from its own file': 'El avance de un subproyecto viene de su propio archivo',
  '“{0}” is a milestone: it can only be done or not started': '“{0}” es un hito: solo puede estar terminado o sin empezar',
  '“{0}” is now not started. Its actual dates and progress were cleared.': '“{0}” ahora está sin empezar. Se borraron sus fechas reales y su avance.',
  '“{0}” is done: finished {1}': '“{0}” está terminada desde el {1}', '“{0}” is in progress again, at {1}%': '“{0}” está en curso otra vez, con {1}% de avance', '“{0}” started {1}': '“{0}” empezó el {1}',
});
