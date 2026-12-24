"use strict";
/* rplan — the chart side of the Gantt: time scale, bars, links, and everything done to them with the pointer. */

/* ---------- time scale ---------- */
const HDR = 48; // height of the time header
const X = m => (m / 1440 + PAD) * dw;
const dayAt = x => x / dw - PAD; // the inverse, in days
function spanDays(gw) {
  const last = D.tasks.reduce((a, t) => Math.max(a, t.lf, t.ef, t.baselines.reduce((x, b) => Math.max(x, b.f), 0), t.deadline != null ? (t.deadline + 1) * 1440 : 0), Math.max(D.finish, D.status != null ? (D.status + 2) * 1440 : 0));
  // Today stays within reach when it's just past the end.
  const end = Math.ceil(last / 1440), td = todayOff(), far = td > end && td < end + 60 ? td + 2 : end;
  return Math.max(far + Math.ceil(120 / Math.max(dw, 0.5)), Math.ceil((vw() - gw - inspW()) / dw) - PAD);
}
function unitStart(unit, d) {
  const x = dateOf(d), y = x.getUTCFullYear(), m = x.getUTCMonth();
  const off = ms => Math.round((ms - START) / 864e5);
  if (unit === 'day') return d;
  if (unit === 'week') return d - ((wdOf(d) + 6) % 7);
  if (unit === 'month') return off(Date.UTC(y, m, 1));
  if (unit === 'quarter') return off(Date.UTC(y, m - m % 3, 1));
  return off(Date.UTC(y, 0, 1));
}
function unitNext(unit, d) {
  const x = dateOf(d), y = x.getUTCFullYear(), m = x.getUTCMonth();
  const off = ms => Math.round((ms - START) / 864e5);
  if (unit === 'day') return d + 1;
  if (unit === 'week') return d + 7;
  if (unit === 'month') return off(Date.UTC(y, m + 1, 1));
  if (unit === 'quarter') return off(Date.UTC(y, m + 3, 1));
  return off(Date.UTC(y + 1, 0, 1));
}
function unitLabel(unit, d, top) {
  const x = dateOf(d);
  if (unit === 'day') return top ? (dw >= 170 ? niceY(d) : nice(d)) : dw >= 44 ? `${wdName(wdOf(d))} ${x.getUTCDate()}` : x.getUTCDate();
  if (unit === 'week') return mmdd(d);
  if (unit === 'month') return top ? FMT.month.format(x) : FMT.monthOnly.format(x);
  if (unit === 'quarter') return `${T('Q')}${Math.floor(x.getUTCMonth() / 3) + 1}${top ? ' ' + x.getUTCFullYear() : ''}`;
  return x.getUTCFullYear();
}
function scaleUnits() {
  if (dw >= 130) return ['day', 'hour'];
  if (dw >= 18) return ['month', 'day'];
  if (dw >= 4.5) return ['month', 'week'];
  if (dw >= 1.1) return ['year', 'month'];
  return ['year', 'quarter'];
}
/** The two rows of the header, from day a to day b. */
function timeHeader(days, a = -PAD, b = days) {
  const [topU, botU] = scaleUnits(), td = todayOff();
  const box = (from, to, cls, attrs, text) => `<div class="${cls}" style="left:${(from + PAD) * dw}px;width:${(to - from) * dw}px" ${attrs}>${text}</div>`;
  const dayTitle = d => {
    const off = isOff(d), ex = EXC.get(d);
    return `${niceY(d)}${ex ? ' — ' + (ex.name || (ex.hours.length ? T('working day') : T('holiday'))) : ''}\n${off ? T('Day off') : hoursStr(dayHours(d))}\n${off ? T('Click to make it a working day') : T('Click to mark it as a holiday')}`;
  };
  const tier = (unit, top) => {
    let html = '';
    if (unit === 'hour') {
      const step = dw >= 200 ? 2 : 3;
      for (let d = a; d < b; d++) for (let h = 0; h < 24; h += step) { const on = dayHours(d).some(([x, y]) => x < (h + step) * 60 && y > h * 60); html += box(d + h / 24, d + (h + step) / 24, on ? '' : 'we', '', String(h).padStart(2, '0')); }
      return `<div class="tier b">${html}</div>`;
    }
    for (let d = unitStart(unit, a); d < b;) {
      const nx = unitNext(unit, d), from = Math.max(d, -PAD), to = Math.min(nx, days), w = (to - from) * dw;
      if (unit === 'day' && !top) {
        const off = isOff(d), ex = EXC.get(d);
        html += box(from, to, [off && !ex ? 'we' : '', ex && !ex.hours.length ? 'hol' : '', ex && ex.hours.length ? 'xw' : '', d === td ? 'today' : '', 'click'].join(' '), `data-day="${d}" title="${esc(dayTitle(d))}"`, unitLabel(unit, d));
      } else html += box(from, to, '', '', w > (top ? 30 : 17) ? `<span>${unitLabel(unit, d, top)}</span>` : '');
      d = nx;
    }
    return `<div class="tier ${top ? '' : 'b'}">${html}</div>`;
  };
  return tier(topU, true) + tier(botU, false) + lineLabels(days);
}
// The names of the "today" and "status date" lines hang from the header, so they stay in sight.
function lineLabels(days) {
  const td = todayOff(), now = X(nowRel()), st = D.status != null ? X((D.status + 1) * 1440) : null, showNow = td >= -PAD && td < days;
  return (showNow ? `<span class="flagl now" style="left:${now}px">${T('Today')}</span>` : '')
    + (st != null ? `<span class="flagl st ${showNow && Math.abs(st - now) < 110 ? 'low' : ''}" data-status style="left:${st}px" title="${esc(`${niceY(D.status)}\n${T('Drag to change the status date')}`)}">${T('Status {0}', nice(D.status))}</span>` : '');
}
/** Days off, faint rules and the lines of today and the status date, from day a to day b. */
function dayStripes(days, a = -PAD, b = days) {
  let bg = '';
  if (dw >= 4) for (let o = a; o < b; o++) if (isOff(o)) bg += `<div class="stripe ${EXC.has(o) ? 'hol' : ''}" style="left:${X(o * 1440)}px;width:${dw}px"></div>`;
  const unit = dw >= 4 ? 'week' : dw >= 1.1 ? 'month' : 'quarter';
  for (let d = unitStart(unit, a); d < b; d = unitNext(unit, d)) if (d >= a) bg += `<div class="vline" style="left:${X(d * 1440)}px"></div>`;
  const td = todayOff(); if (td >= -PAD && td < days) bg += `<div class="todayl" style="left:${X(nowRel())}px"></div>`;
  if (D.status != null) bg += `<div class="statusl" style="left:${X((D.status + 1) * 1440)}px"></div>`;
  return bg;
}
/** Header and background for the days in sight and a screen on each side. */
const sight = v => ({ l: v.scrollLeft, w: v.clientWidth - G.tw });
function paintTime(force, { l, w: room } = sight($('#main .view'))) {
  if (room <= 0) return;
  const a = Math.floor(dayAt(l)), b = Math.ceil(dayAt(l + room)), w = G.twin;
  if (!force && w && (a >= w[0] || w[0] <= -PAD) && (b <= w[1] || w[1] >= G.days)) return;
  const more = Math.ceil((b - a) / 2) + 2;
  G.twin = [Math.max(-PAD, a - more), Math.min(G.days, b + more)];
  setHtml($('#thead'), timeHeader(G.days, ...G.twin)); setHtml($('#back'), dayStripes(G.days, ...G.twin));
}
/** Changes the scale and keeps the date at x (screen pixels; the middle by default) where it is. */
function zoomGantt(to, x) {
  const v = $('#main .view'); if (!v?.dataset.shape) { dw = to; store('dw', dw); return render(); }
  const px = x != null ? Math.max(G.tw, (x - v.getBoundingClientRect().left) / Z()) - G.tw : (v.clientWidth - G.tw) / 2, day = dayAt(v.scrollLeft + px);
  dw = to; store('dw', dw); hideTip();
  if (!updateGantt(v)) return render();
  v.scrollLeft = Math.max(0, (day + PAD) * dw - px);
  paintTime(); paintEdges(v); freshTools();
}
/** Scrolls the chart so that a moment is about a third in from the left. */
function scrollToTime(m) { const v = $('#main .view'); v.scrollTo({ left: Math.max(0, X(m) - (v.clientWidth - G.tw) / 3), behavior: 'smooth' }); }
function goToday() {
  if (isPhone() && ganttPane() !== 'chart') store('gpane', 'chart');
  if (view !== 'gantt') setView('gantt'); else redrawGantt();
  const td = todayOff();
  if (td < -PAD) toast(T('Today, {0}, is before the project starts', nice(td)));
  else if (td >= G.days) toast(T('Today, {0}, is after the project ends', nice(td)));
  scrollToTime(Math.max(0, Math.min(G.days * 1440, nowRel())));
}

/* ---------- working time of a task: the project's calendar, its own, and its people's ---------- */
const hoursCache = new WeakMap();
/** day → [[from, to], …] in minutes. The same function as the project's when nothing else applies. */
function taskHours(t) {
  const people = t.who.map(a => resOf(a.name)).filter(r => r && r.kind === 'work' && (r.week || r.off.length)), cal = t.cal && D.calendars.find(c => c.name === t.cal), stops = [...t.splits, ...(t.lsplits || [])];
  if (!people.length && !cal && !stops.length) return dayHours;
  if (hoursCache.has(t)) return hoursCache.get(t);
  const seen = new Map(), base = (d, week) => EXC.has(d) ? EXC.get(d).hours : week[wdOf(d)], own = cal ? cal.week : D.week;
  const cut = (a, b) => a.flatMap(([x, y]) => b.map(([p, q]) => [Math.max(x, p), Math.min(y, q)])).filter(([x, y]) => y > x);
  const fn = d => {
    if (!seen.has(d)) seen.set(d, stops.some(([a, b]) => a <= d && d <= b) ? [] : people.length ? people.map(r => r.off.some(([a, b]) => a <= d && d <= b) ? [] : base(d, r.week || own)).reduce(cut) : base(d, own));
    return seen.get(d);
  };
  hoursCache.set(t, fn); return fn;
}
/** Working minutes from a to b in the hours h. */
function workIn(h, a, b) {
  if (b < a) return -workIn(h, b, a);
  let n = 0; for (let d = Math.floor(a / 1440); d * 1440 < b; d++) for (const [x, y] of h(d)) n += Math.max(0, Math.min(b, d * 1440 + y) - Math.max(a, d * 1440 + x));
  return n;
}
/** When work of m minutes that starts at a ends. */
function endIn(h, a, m) {
  let at = a; for (let d = Math.floor(a / 1440), n = 0; n < 8000; d++, n++) for (const [x, y] of h(d)) { const s = Math.max(d * 1440 + x, a), room = d * 1440 + y - s; if (room <= 0) continue; if (m <= room) return s + m; m -= room; at = s + room; }
  return at;
}
const lengthOf = (t, a, b) => t.elapsed ? b - a : workIn(taskHours(t), a, b);
const finishFrom = (t, a) => !t.edur ? a : t.elapsed ? a + t.edur : endIn(taskHours(t), a, t.edur);

/* ---------- bars ---------- */
/** What is written next to a bar: [html, characters]. */
function barLabel(t, inside) {
  const on = G.labels, out = [], put = (html, text) => out.push([html, text]), chart = G.pane === 'chart';
  const milestone = !t.summary && t.edur === 0;
  if (on.includes('name') && (milestone || (!inside && (chart || !t.summary && G.named)))) put(`<b class="n">${esc(t.name)}</b>`, t.name);
  if (on.includes('dates') || (milestone && on.includes('name'))) { const s = nice(sDay(t)), f = nice(fDay(t)), x = milestone || s === f ? s : `${s} – ${f}`; put(esc(x), x); }
  if (t.summary) { if (on.includes('pct')) put(Math.round(t.pctR) + '%', '100%'); }
  else {
    if (on.includes('who') && t.who.length && !milestone) put(esc(whoStr(t)), whoStr(t));
    if (on.includes('pct') && t.pct > 0 && t.pct < 100) put(t.pct + '%', '50%');
  }
  if (G.cmp) { const w = slipWords(t), m = slipOf(t); if (w && m) put(`<span class="${m > 0 ? 'w' : 'g'}">${esc(w)}</span>`, w); }
  if (t.late) put(`<span class="w">${ic('warning')}${T('past deadline')}</span>`, '  ' + T('past deadline'));
  if (t.delay) put(`<span class="l">${T('leveled')} +${fmtDur(t.delay)}</span>`, T('leveled') + ' +' + fmtDur(t.delay));
  return [out.map(o => o[0]).join(' · '), out.reduce((a, o) => a + o[1].length + 3, 0)];
}
const isInside = (t, w) => w > 56 && G.inside;
function barHtml(t) {
  const ms = !t.summary && t.edur === 0, x1 = X(t.es), x2 = Math.max(X(t.ef), x1 + 3), w = x2 - x1, c = t.crit ? 'c' : '', tip = `data-tip="${t.id}"`;
  const inside = !t.summary && !ms && isInside(t, w), lab = barLabel(t, inside)[0], label = lab ? `<span class="lab">${lab}</span>` : '';
  const said = `role="img" aria-label="${esc(`${t.name}, ${nice(sDay(t))}${t.edur || t.summary ? ' – ' + nice(fDay(t)) : ''}${t.crit ? ', ' + T('critical') : ''}`)}"`;
  const ends = `<span class="hs" data-link="${t.id}" data-end="start"></span><span class="hl" data-link="${t.id}" data-end="finish"></span>`, fixed = t.af != null || (t.done && !t.summary), color = G.paint && !t.summary ? `--bc:${G.paint.of(t)};` : '';
  let h = ownDaysOff(t);
  const b = baseOf(t);
  if (b) h += `<div class="base" style="left:${X(b.s)}px;top:${MID + 11}px;width:${Math.max(X(b.f) - X(b.s), 2)}px" title="${esc(T('Baseline: {0} → {1}', when(b.s), when(b.f, true)))}"></div>`;
  if (t.summary) h += `<div class="sbar ${c}" style="left:${x1}px;top:${MID - 5}px;width:${w}px" data-bar="${t.id}" data-move="${t.id}" ${tip} ${said}>${label}${ends}</div>`;
  else if (ms) h += `<div class="ms ${c} ${t.done ? 'done' : ''} ${t.inactive ? 'off' : ''}" style="${color}left:${x1 - 7}px;top:${MID - 7}px" data-bar="${t.id}" ${fixed ? '' : `data-move="${t.id}"`} ${tip} ${said}>${label}${ends}</div>`;
  else {
    const cls = [c, t.late ? 'late' : '', t.done ? 'done' : '', t.manual != null ? 'man' : '', t.inactive ? 'off' : '', t.sub ? 'sub' : ''].join(' ');
    const gaps = t.splits.filter(([a, b]) => (b + 1) * 1440 > t.es && a * 1440 < t.ef).map(([a, b]) => `<span class="gap" style="left:${Math.max(0, X(a * 1440) - x1)}px;width:${Math.min(w, X((b + 1) * 1440) - x1) - Math.max(0, X(a * 1440) - x1)}px"></span>`).join('');
    const can = !fixed && !t.sub && (t.work == null || t.fixedUnits);
    if (t.slack > 0 && !t.done && X(t.lf) > x2 + 4) h += `<div class="float" style="left:${x2}px;top:${MID + 8}px;width:${X(t.lf) - x2}px" title="${esc(T('{0} slack', fmtDays(t.slack)))}"></div>`;
    h += `<div class="bar ${cls}" style="${color}left:${x1}px;width:${w}px" data-bar="${t.id}" ${fixed ? '' : `data-move="${t.id}"`} ${tip} ${said}><div class="prog" style="width:${t.pct}%"></div>${gaps}${inside ? `<span class="in">${t.done ? ic('check') : ''}<span>${esc(t.name)}</span></span>` : t.done && w > 18 ? `<span class="in only">${ic('check')}</span>` : ''}${label}${can ? `<span class="hr l" data-resize="${t.id}" data-edge="start"></span><span class="hr" data-resize="${t.id}" data-edge="finish"></span>` : ''}${t.sub || fixed && t.af == null || w < 14 ? '' : `<span class="hp" data-prog="${t.id}" style="left:${t.pct}%"></span>`}${ends}</div>`;
  }
  if (t.deadline != null) h += `<div class="dl ${t.late ? 'late' : ''}" style="left:${X((t.deadline + 1) * 1440)}px;top:3px" title="${esc(T('Deadline: {0}', niceY(t.deadline)))}"></div>`;
  return h + `<button class="edge l" data-act="to-bar" data-id="${t.id}" tabindex="-1" hidden>${ic('chev-left')}</button><button class="edge r" data-act="to-bar" data-id="${t.id}" tabindex="-1" hidden>${ic('chev-right')}</button>`;
}
/* The one task selected shows its own days off when they aren't the project's: its calendar's or its people's. */
function ownDaysOff(t) {
  if (dw < 4 || sel.size !== 1 || !sel.has(t.id) || t.summary || t.elapsed || taskHours(t) === dayHours) return '';
  const h = taskHours(t), from = sDay(t) - 21, to = fDay(t) + 21; let out = '';
  for (let d = Math.max(-PAD, from); d <= to; d++) { const off = !h(d).length; if (off !== isOff(d)) out += `<div class="own ${off ? 'off' : 'on'}" style="left:${X(d * 1440)}px;width:${dw}px" title="${esc(off ? T('Day off for this task: {0}', nice(d)) : T('Working day for this task: {0}', nice(d)))}"></div>`; }
  return out;
}
/* Arrows at the edge of the screen for rows whose bar is out of sight. */
function paintEdges(v, { l, w } = sight(v)) {
  const r = l + w;
  for (const [key, x] of G.rec) {
    const row = G.rows[G.keyRow.get(key)]; if (row?.kind !== 'task') continue;
    const t = D.tasks[row.i], side = X(t.ef) + 8 < l ? 'l' : X(t.es) - 8 > r ? 'r' : ''; if (x.edge === side && x.edgeOf === x.bhtml) continue;
    x.edge = side; x.edgeOf = x.bhtml;
    const [a, b] = x.bar.querySelectorAll('.edge'); a.hidden = side !== 'l'; b.hidden = side !== 'r';
    if (side) (side === 'l' ? a : b).setAttribute('aria-label', T('Go to the bar of “{0}”, {1}', t.name, nice(sDay(t)))), (side === 'l' ? a : b).dataset.hint = `${t.name}: ${nice(sDay(t))}${t.ef > t.es ? ' – ' + nice(fDay(t)) : ''}`;
  }
}

/* ---------- links ---------- */
/** Where the bar of a row is: ends, middle, and the space its label takes. */
function geoOf(k) {
  if (G.geo[k]) return G.geo[k];
  const r = G.rows[k]; if (r?.kind !== 'task') return G.geo[k] = null;
  const t = D.tasks[r.i], x1 = X(t.es), x2 = Math.max(X(t.ef), x1 + 3), ms = !t.summary && t.edur === 0, y = k * RH + MID, n = barLabel(t, !t.summary && !ms && isInside(t, x2 - x1))[1];
  const g = ms ? { x1: x1 - 8, x2: x1 + 8, y, ms } : { x1, x2, y: t.summary ? y - 3 : y };
  g.lx = g.x2 + (ms ? 10 : 13); g.lw = n ? n * 6.1 : 0; g.dl = t.deadline != null ? X((t.deadline + 1) * 1440) : null;
  return G.geo[k] = g;
}
// How much a vertical line at x would run over between two rows: bars count, labels a little.
function crossing(x, ra, rb) {
  let c = 0; const [a, b] = ra < rb ? [ra, rb] : [rb, ra];
  for (let k = a + 1, n = 0; k < b && n < 80; k++, n++) { const g = geoOf(k); if (!g) continue; if (x > g.x1 - 3 && x < g.x2 + 3) c += 1; else if (g.lw && x > g.lx - 2 && x < g.lx + g.lw) c += 0.3; }
  return c;
}
/** The corners of a link: straight down next to the bar it leaves when it can, around the bars when not. */
function routeLink(L) {
  const A = geoOf(L.ra), B = geoOf(L.rb), fromEnd = L.d.kind[0] === 'F', toStart = L.d.kind[1] === 'S';
  const s = fromEnd ? 1 : -1, e = toStart ? -1 : 1, x1 = fromEnd ? A.x2 : A.x1, x2 = toStart ? B.x1 : B.x2, dir = L.rb > L.ra ? 1 : -1;
  const ax = x1 + s * 8, bx = x2 + e * 9, best = xs => xs.map((x, k) => [crossing(x, L.ra, L.rb) + k * 0.01, x]).sort((p, q) => p[0] - q[0])[0][1];
  const between = (lo, hi) => { const out = []; const [a, b] = L.ra < L.rb ? [L.ra, L.rb] : [L.rb, L.ra]; for (let k = a + 1; k < b && out.length < 24; k++) { const g = geoOf(k); if (g) for (const x of [g.x1 - 6, g.x2 + 6]) if (x > lo && x < hi) out.push(x); } return out; };
  if (s !== e) {
    const room = s > 0 ? x2 - x1 : x1 - x2;
    if (room >= 13) {
      // Between the two ends; leaving the source's row at once keeps clear of its label.
      const lo = Math.min(ax, x2 + e * 5), hi = Math.max(ax, x2 + e * 5), x = best([Math.max(lo, Math.min(hi, ax)), Math.max(lo, Math.min(hi, bx)), ...between(lo, hi)]);
      if (Math.abs(x - ax) < 3 || Math.abs(x - x1) <= 8) return [[x1, A.y], [x, A.y], [x, B.y], [x2 + e, B.y]];
      const g = A.y + dir * RH / 2; return [[x1, A.y], [ax, A.y], [ax, g], [x, g], [x, B.y], [x2 + e, B.y]];
    }
  }
  // Out on one side, across in the gap between two rows, and in: nothing runs along a bar's own row, over its label.
  const near = B.y - dir * RH / 2, far = A.y + dir * RH / 2, ca = crossing(ax, L.ra, L.rb), cb = crossing(bx, L.ra, L.rb), room = s > 0 ? x2 - x1 : x1 - x2;
  if (s !== e && room >= -2 && !B.ms) {
    // One right after the other: drop onto the bar from above (or below), unless that runs over others.
    const mid = Math.min(6, (B.x2 - B.x1) / 2), x = s > 0 ? Math.max(x1 + 3, x2 + mid) : Math.min(x1 - 3, x2 - mid);
    if (crossing(x, L.ra, L.rb) <= Math.min(ca, cb)) return [[x1, A.y], [x, A.y], [x, B.y - dir * 10]];
  }
  if (s === e && Math.abs(ax - bx) < 6) { const x = s > 0 ? Math.max(ax, bx) : Math.min(ax, bx); return [[x1, A.y], [x, A.y], [x, B.y], [x2 + e, B.y]]; }
  return ca <= cb ? [[x1, A.y], [ax, A.y], [ax, near], [bx, near], [bx, B.y], [x2 + e, B.y]] : [[x1, A.y], [ax, A.y], [ax, far], [bx, far], [bx, B.y], [x2 + e, B.y]];
}
function roundPath(p) {
  let d = `M${p[0]}`;
  for (let k = 1; k < p.length; k++) {
    const [x, y] = p[k], nx = p[k + 1]; if (!nx) { d += ` L${x},${y}`; break; }
    const [px, py] = p[k - 1], a = Math.abs(x - px) + Math.abs(y - py), b = Math.abs(nx[0] - x) + Math.abs(nx[1] - y), r = Math.min(3, a / 2, b / 2);
    d += ` L${x - Math.sign(x - px) * r},${y - Math.sign(y - py) * r} Q${x},${y} ${x + Math.sign(nx[0] - x) * r},${y + Math.sign(nx[1] - y) * r}`;
  }
  return d;
}
const linkKey = L => `${L.a}>${L.b}`;
let linkOn = null; // "4>7", the link whose popover is open
/** Draws the links that touch the rows in sight. Returns their vertical parts, for the labels to dodge. */
function paintLinks() {
  const [from, to] = G.win, segs = [], used = new Set(), rec = G.lrec; let fresh = '';
  for (const L of G.links) {
    if ((L.ra < from && L.rb < from) || (L.ra >= to && L.rb >= to)) continue;
    L.pts ||= routeLink(L);
    for (let k = 1; k < L.pts.length; k++) if (L.pts[k][0] === L.pts[k - 1][0]) segs.push([L.pts[k][0], Math.min(L.pts[k][1], L.pts[k - 1][1]), Math.max(L.pts[k][1], L.pts[k - 1][1])]);
    const key = linkKey(L), on = key === linkOn, c = L.crit && !G.paint ? 'c' : ''; L.path ||= roundPath(L.pts);
    const html = `<g data-lnk="${key}" class="${on ? 'on' : ''} ${chainSet && chainSet.has(L.a) && chainSet.has(L.b) ? 'inch' : ''}"><path class="hit" d="${L.path}"/><path class="lnk ${c}" d="${L.path}" marker-end="url(#ar${on ? 'on' : c})"/></g>`; used.add(key);
    // Only the links that are new or changed are written.
    const old = rec.get(key); if (old?.html === html) continue;
    if (old) { old.el.remove(); } rec.set(key, { html, el: null }); fresh += html;
  }
  const box = $('#lnks'); for (const [key, r] of rec) if (!used.has(key)) { r.el?.remove(); rec.delete(key); }
  if (fresh) { const n = box.children.length; box.insertAdjacentHTML('beforeend', fresh); for (let i = n; i < box.children.length; i++) rec.get(box.children[i].dataset.lnk).el = box.children[i]; }
  $('#pline').setAttribute('d', progressLine());
  return segs;
}
/** Labels step aside when a link or a deadline would run through them. */
function dodgeLabels(segs) {
  for (const [key, r] of G.rec) {
    const k = G.keyRow.get(key), g = k == null ? null : geoOf(k); if (!g?.lw) continue;
    let at = g.lx; const mine = segs.filter(([x, a, b]) => a < g.y + 7 && b > g.y - 7 && x > g.x2 + 9).map(s => s[0]); if (g.dl != null) mine.push(g.dl, g.dl + 7);
    mine.sort((a, b) => a - b); for (const x of mine) if (x > at - 3 && x < at + g.lw) at = x + 6;
    const shift = at - g.lx > 120 ? 0 : Math.round(at - g.lx); if (shift === (r.shift || 0)) continue;
    r.shift = shift; const lab = r.bar.querySelector('.lab'); if (lab) lab.style.marginLeft = shift ? shift + 'px' : '';
  }
}
/* The progress line: straight down the status date, with a peak to where each task under way really is. */
function progressLine() {
  if (store('progline') !== '1') return '';
  const at = D.status != null ? (D.status + 1) * 1440 : nowRel(), x = X(at), [from, to] = G.win; let d = `M${x},${from * RH}`;
  for (let k = from; k < Math.min(to, G.rows.length); k++) {
    const r = G.rows[k], y = k * RH; if (r.kind !== 'task') continue;
    const t = D.tasks[r.i]; if (t.summary || t.inactive || !t.edur) continue;
    // Done before the date, or not due to start yet: on the line.
    if ((t.done && t.ef <= at) || (!t.started && t.es >= at)) continue;
    const px = X(t.es) + (X(t.ef) - X(t.es)) * t.pct / 100; d += ` L${x},${y + 3} L${px},${y + MID} L${x},${y + RH - 3}`;
  }
  return d + ` L${x},${Math.min(to, G.rows.length) * RH}`;
}

/* ---------- what a task depends on, and what depends on it ---------- */
/** Everything whose dates follow from id, through links and phases. */
function followers(id) {
  const next = new Map(), ts = D.tasks, par = parentsOf(ts), at = new Map(ts.map((t, i) => [t.id, i]));
  for (const t of ts) for (const d of t.deps) { if (!next.has(d.id)) next.set(d.id, []); next.get(d.id).push(t.id); }
  const out = new Set(), todo = [id];
  while (todo.length) {
    const x = todo.pop(), i = at.get(x); if (i == null) continue;
    const reach = [...(next.get(x) || [])]; for (let p = par[i]; p >= 0; p = par[p]) reach.push(...(next.get(ts[p].id) || []));
    if (x === id && ts[i].summary) for (let j = i + 1; j < subtreeEnd(ts, i); j++) reach.push(...(next.get(ts[j].id) || []));
    for (const y of reach) if (!out.has(y)) { out.add(y); todo.push(y); const j = at.get(y); if (j != null && ts[j].summary) for (let c = j + 1; c < subtreeEnd(ts, j); c++) if (!out.has(ts[c].id)) { out.add(ts[c].id); todo.push(ts[c].id); } }
  }
  return out;
}
/** Why `after` can't wait for `before`, in words; '' when it can. */
function cantLink(before, after, waits = followers(after)) {
  if (before === after) return T('A task can\'t wait for itself');
  if (relatives(tIdx(after)).has(before)) return T('A task can\'t link to its own summary or subtask');
  if (task(after).deps.some(d => d.id === before)) return T('Already linked');
  if (waits.has(before)) return T('That would create a loop: “{0}” already waits for “{1}”', task(before).name, task(after).name);
  return '';
}
/** How far each follower would be pushed if id moved by `mins` of work: Map id → minutes. */
function pushes(id, mins) {
  const out = new Map([[id, mins]]); if (mins <= 0) { out.delete(id); return out; }
  const next = new Map(); for (const t of D.tasks) for (const d of t.deps) { if (!next.has(d.id)) next.set(d.id, []); next.get(d.id).push([t, d]); }
  const todo = [id];
  for (let n = 0; todo.length && n < 20000; n++) {
    const x = todo.shift(), p = G.byId.get(x), by = out.get(x);
    for (const [t, d] of next.get(x) || []) {
      if (t.done || t.manual != null || t.as != null) continue;
      const from = d.kind[0] === 'F' ? p.ef : p.es, bound = d.elapsed ? from + d.lag : addWork(from, d.pct != null ? p.edur * d.pct / 100 : d.lag), gap = Math.max(0, workBetween(bound, d.kind[1] === 'S' ? t.es : t.ef)), push = by - gap;
      if (push > (out.get(t.id) || 0)) { out.set(t.id, push); todo.push(t.id); }
    }
  }
  out.delete(id); return out;
}

/* Resting on a bar shows its chain: what it waits for and what waits for it. */
let chainSet = null, chainT, chainFor = null, lit = null; // lit: { path, ids } asked for by highlightTasks
const litNow = () => lit && lit.path === D.path ? lit.ids : null;
/** Lights up these tasks and the links between them on the chart and dims the rest, until it is called with null.
    It holds across redraws and views; it doesn't open the Gantt. Resting on a bar shows that bar's chain meanwhile. */
function highlightTasks(ids) { lit = ids ? { path: D.path, ids: new Set(ids) } : null; chainSet = litNow(); if (view === 'gantt' && G) markChain(); }
function showChain(id) {
  if (chainFor === id) return; clearTimeout(chainT); chainFor = id;
  if (id == null) { if (chainSet !== litNow()) { chainSet = litNow(); markChain(); } return; }
  chainT = setTimeout(() => {
    if (!G || drag || !G.byId.has(id)) return;
    const next = new Map(); for (const L of G.links) { if (!next.has(L.a)) next.set(L.a, []); next.get(L.a).push(L.b); }
    const walk = (from, to) => { const seen = new Set(), todo = [from]; while (todo.length) for (const y of to(todo.pop())) if (!seen.has(y)) { seen.add(y); todo.push(y); } return seen; };
    const all = new Set([id, ...walk(id, x => G.byId.get(x)?.deps.map(d => d.id) || []), ...walk(id, x => next.get(x) || [])]);
    if (all.size > 1) { chainSet = all; markChain(); }
  }, chainSet ? 60 : 320);
}
function markChain() {
  const v = $('#main .view'); if (!v?.dataset.shape) return;
  v.classList.toggle('chain', !!chainSet);
  for (const [key, r] of G.rec) r.bar.classList.toggle('inch', !!chainSet?.has(parseInt(key, 10)));
  $$('#lnks g').forEach(g => { const [a, b] = g.dataset.lnk.split('>').map(Number); g.classList.toggle('inch', !!chainSet && chainSet.has(a) && chainSet.has(b)); });
}

/* ---------- the popover of a link ---------- */
const LINK_WORDS = () => ({ FS: T('starts when it finishes'), SS: T('starts when it starts'), FF: T('finishes when it finishes'), SF: T('finishes when it starts') });
function openLink(key, at) {
  closeLink(); const [a, b] = key.split('>').map(Number), t = task(b), d = t?.deps.find(d => d.id === a); if (!d) return;
  linkOn = key; paintLinks();
  const el = document.createElement('div'); el.className = 'menu lpop'; el.id = 'lpop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', T('Link')); el._at = at;
  document.body.appendChild(el); drawLink();
}
function drawLink() {
  const el = $('#lpop'); if (!el || !linkOn) return;
  const [a, b] = linkOn.split('>').map(Number), t = task(b), d = t?.deps.find(d => d.id === a); if (!d) return closeLink();
  keepFocus(() => {
    el.innerHTML = `<p><b>${esc(t.name)}</b> ${esc(LINK_WORDS()[d.kind])}: <b>${esc(task(a).name)}</b></p>
      <div class="seg" role="group" aria-label="${T('Kind of link')}">${Object.entries(KIND()).map(([k, l]) => `<button data-act="link-kind:${k}" data-stay="1" class="${k === d.kind ? 'on' : ''}" aria-pressed="${k === d.kind}" aria-label="${esc(l)}" data-hint="${esc(l)}">${k}</button>`).join('')}</div>
      <div class="lrow"><label class="fl">${T('Lag (+) or overlap (−)')}<input id="llag" value="${esc(lagStr(d))}" placeholder="0" autocomplete="off" spellcheck="false"></label><button class="btn danger" data-act="link-del" data-stay="1">${ic('trash')}${T('Remove link')}</button></div>
      <span class="hint">${T('Examples: +2d, -4h, +50%, +3ed (calendar days)')}</span><div class="ferr" role="alert"></div>`;
  });
  if (isPhone()) return;
  const z = Z(), w = el.offsetWidth, h = el.offsetHeight; el.style.left = Math.max(8, Math.min(el._at.x / z + 8, vw() - w - 8)) + 'px';
  el.style.top = (el._at.y / z + 12 + h > vh() - 8 ? Math.max(8, el._at.y / z - h - 12) : el._at.y / z + 12) + 'px';
}
function closeLink() { $('#lpop')?.remove(); if (linkOn) { linkOn = null; if (view === 'gantt' && G?.win && $('#lnks')) paintLinks(); } }
function editLink(fn, msg) { const [a, b] = linkOn.split('>').map(Number); return commit(m => fn(mt(m, b).deps.find(d => d.id === a), mt(m, b)), msg, e => { const x = $('#lpop .ferr'); if (x) x.innerHTML = ic('error') + esc(e); else toast(e, 1); }).then(ok => { if (ok) drawLink(); return ok; }); }
registerAction('link-kind', (el, k) => editLink(d => { d.kind = k; }));
registerAction('link-del', () => { const [a, b] = linkOn.split('>').map(Number); editLink((d, t) => { t.deps = t.deps.filter(x => x !== d); }, T('Removed the link from “{0}” to “{1}”', task(a).name, task(b).name)).then(closeLink); });
/** Keys while the popover is open. True when used. */
function linkKeys(e) {
  const el = $('#lpop'); if (!el) return false; const inside = el.contains(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); closeLink(); focusGrid(); return true; }
  if (e.target.id === 'llag') { if (e.key === 'Enter') { e.preventDefault(); setLag(e.target.value); } else if (e.key === 'Tab') { trapIn(el, e); } return true; }
  if (!inside && ['Delete', 'Backspace'].includes(e.key)) { e.preventDefault(); act('link-del', el); return true; }
  if (!inside && e.key === 'Tab') { e.preventDefault(); $('button', el).focus(); return true; }
  if (inside && e.key === 'Tab') { trapIn(el, e); return true; }
  if (inside) return e.key === 'Enter' || e.key === ' ';
  closeLink(); return false;
}
function trapIn(el, e) { const f = $$('button:not(:disabled),input', el), k = f.indexOf(document.activeElement), n = k + (e.shiftKey ? -1 : 1); e.preventDefault(); f[(n + f.length) % f.length].focus(); }
const setLag = v => editLink(d => { [d.lag, d.elapsed, d.pct] = parseLagE(v); });
document.addEventListener('change', e => { if (e.target.id === 'llag') setLag(e.target.value); });
document.addEventListener('pointerdown', e => { if ($('#lpop') && !e.target.closest('#lpop')) closeLink(); }, true);

/* ---------- moving a linked task: "do the same next time" ----------
   moveTask (move.js) asks through chooseAt. Here the question gets a box to remember the answer; the Gantt's More
   menu changes it back. Starting earlier than a link allows always asks. */
const plainChoice = chooseAt;
chooseAt = async o => {
  const pinnable = o.options.some(x => x.id === 'lag') && o.options.some(x => x.id === 'date'), how = store('linkmove');
  if (pinnable && (how === 'lag' || how === 'pin')) return how === 'pin' ? 'date' : 'lag';
  const asked = plainChoice(o), el = $('#choose'); let box = null;
  if (pinnable && el) {
    const lab = document.createElement('label'); lab.className = 'again'; lab.innerHTML = `<input type="checkbox">${esc(T('Do the same next time'))}`; el.appendChild(lab); box = lab.firstChild;
    el.addEventListener('keydown', e => { if (e.key !== 'Tab') return; const last = $$('button', el).at(-1); if (document.activeElement === (e.shiftKey ? $('button', el) : last)) { e.preventDefault(); e.stopImmediatePropagation(); box.focus(); } }, true);
    if (!isPhone()) el.style.top = Math.max(8, Math.min(parseFloat(el.style.top), vh() - el.offsetHeight - 8)) + 'px';
  }
  const a = await asked; if (a && box?.checked) store('linkmove', a === 'date' ? 'pin' : 'lag');
  return a;
};

/* ---------- the pointer on the chart ----------
   A mouse or pen drags at once. A finger scrolls; it drags only a bar that was selected first with a tap, so
   scrolling never moves work by accident. Esc gives up any drag. */
let spaceDown = false;
const rowAt = y => { const b = $('#tbody'), r = b.getBoundingClientRect(); return Math.floor((y - r.top) / Z() / RH); };
const xAt = x => (x - $('#tbody').getBoundingClientRect().left) / Z();
function timelineMounted(v) {
  v.addEventListener('pointerdown', chartDown);
  v.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });
  v.addEventListener('pointermove', e => {
    if (drag || e.pointerType === 'touch') return;
    const k = e.target.closest('.gridl,.tbody') ? rowAt(e.clientY) : -1; hoverRow(k < 0 || k > G.rows.length ? null : G.rows[k]?.key || 'new');
    showChain(+e.target.closest('[data-bar]')?.dataset.bar || null);
  });
  v.addEventListener('pointerleave', () => { hoverRow(null); showChain(null); });
  // Pinch: two fingers zoom around the point between them. Listens where the fingers landed: touches keep going there
  // even after a redraw takes that element off the page.
  const gap = e => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); let pinch = null;
  const pinching = e => { if (!pinch || e.touches.length !== 2) return; e.preventDefault(); setScale(pinch.dw * gap(e) / pinch.d, (e.touches[0].clientX + e.touches[1].clientX) / 2); };
  const pinchEnd = () => { if (!pinch) return; for (const x of pinch.on) { x.removeEventListener('touchmove', pinching); x.removeEventListener('touchend', pinchEnd); x.removeEventListener('touchcancel', pinchEnd); } pinch = null; };
  v.addEventListener('touchstart', e => {
    if (e.touches.length !== 2 || pinch || !e.target.closest('.tbody,.thead')) return; clearTimeout(pressT); stopDrag();
    pinch = { d: gap(e), dw, on: new Set([...e.touches].map(x => x.target)) }; for (const x of pinch.on) { x.addEventListener('touchmove', pinching, { passive: false }); x.addEventListener('touchend', pinchEnd); x.addEventListener('touchcancel', pinchEnd); }
  }, { passive: true });
}
let hovered = null;
function hoverRow(key) {
  if (key === hovered) return;
  for (const [k, on] of [[hovered, false], [key, true]]) { const r = k && G?.rec.get(k); if (r) { r.hov = on; r.el.classList.toggle('hov', on); r.bar.classList.toggle('hov', on); } }
  hovered = key;
}
function chartDown(e) {
  if (drag || !e.isPrimary && e.pointerType === 'touch') return;
  const v = $('#main .view'), pan = e.button === 1 || (e.button === 0 && spaceDown), touch = e.pointerType === 'touch', at = s => e.target.closest(s), inChart = !!at('.tbody,.thead');
  if (pan && inChart) return startDrag(e, { kind: 'pan', x: v.scrollLeft, y: v.scrollTop }, 0);
  if (e.button !== 0) return;
  if (at('[data-status]') && !touch) return startDrag(e, { kind: 'status' });
  if (!at('.tbody') || at('.edge')) return;
  const bar = at('[data-bar]'), id = bar ? +bar.dataset.bar : null, link = at('[data-link]'), edge = at('[data-resize]'), prog = at('[data-prog]');
  if (touch && !(id != null && sel.size === 1 && sel.has(id))) return;
  if (link) return startDrag(e, { kind: 'link', id, end: link.dataset.end }, 2);
  if (prog) return startDrag(e, { kind: 'progress', id }, 2);
  if (edge) return startDrag(e, { kind: 'stretch', id, edge: edge.dataset.edge }, 2);
  if (bar) return startDrag(e, { kind: bar.dataset.move ? 'move' : 'stuck', id });
  if (at('[data-lnk],.edge')) return;
  if (rowAt(e.clientY) === G.rows.length) return startDrag(e, { kind: 'draw' });
  if (!touch) startDrag(e, { kind: 'pan', x: v.scrollLeft, y: v.scrollTop });
}
/** Starts watching a drag; it becomes one after `min` pixels. */
function startDrag(e, o, min = 4) {
  if (e.pointerType !== 'touch') e.preventDefault();
  if (ed && !commitEd()) return;
  if (document.activeElement?.matches('input,select,textarea')) document.activeElement.blur();
  drag = { ...o, x0: e.clientX, y0: e.clientY, cx: e.clientX, cy: e.clientY, min, on: false, touch: e.pointerType === 'touch', alt: e.altKey, sl: $('#main .view').scrollLeft };
  if (o.kind !== 'pan' && !min) beginDrag();
  addEventListener('pointermove', dragMove); addEventListener('pointerup', dragUp); addEventListener('pointercancel', stopDrag); addEventListener('keydown', dragKey, true); addEventListener('keyup', dragKey, true);
}
const DRAGS = {};
function beginDrag() {
  drag.on = true; hideTip(); hideHint(); showChain(null); closeMenu();
  document.body.classList.add('dragging-on', 'drag-' + drag.kind);
  if (drag.id != null) { drag.t = G.byId.get(drag.id); drag.row = G.rowOf.get(drag.id); drag.bar = $(`#bars [data-bar="${drag.id}"]`); drag.g = { ...geoOf(drag.row) }; }
  DRAGS[drag.kind].start?.(drag);
  drag.roll = setInterval(() => {
    // Near an edge the chart scrolls along.
    if (['pan', 'status', 'progress'].includes(drag?.kind)) return;
    const v = $('#main .view'), r = v.getBoundingClientRect(), z = Z(), l = r.left + G.tw * z, to = (p, a, b, m) => p < a + m ? -14 : p > b - m ? 14 : 0, dx = to(drag.cx, l, r.right - 11, 26), dy = to(drag.cy, r.top + HDR * z, r.bottom - 11, 20);
    if (dx || dy) { const [a, b] = [v.scrollLeft, v.scrollTop]; v.scrollLeft += dx; v.scrollTop += dy; if (a !== v.scrollLeft || b !== v.scrollTop) { paintWindow(); moveDrag(); } }
  }, 30);
}
function dragMove(e) {
  if (!drag) return; drag.cx = e.clientX; drag.cy = e.clientY; drag.alt = e.altKey;
  if (!drag.on) { if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < drag.min) return; beginDrag(); }
  moveDrag();
}
/** Distance dragged, in layout pixels, counting what the chart scrolled meanwhile. */
const dragDx = d => (d.cx - d.x0) / Z() + $('#main .view').scrollLeft - d.sl;
function moveDrag() { DRAGS[drag.kind].move(drag); }
function dragKey(e) {
  if (!drag) return;
  if (e.key === 'Alt') { e.preventDefault(); drag.alt = e.type === 'keydown'; if (drag.on) moveDrag(); }
  if (e.type === 'keydown' && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stopDrag(); noClickSoon = true; }
}
let noClickSoon = false; // Esc during a drag: the click that follows the button's release isn't one
addEventListener('click', e => { if (noClickSoon) { noClickSoon = false; e.stopPropagation(); } }, true);
addEventListener('pointerdown', () => { noClickSoon = false; }, true);
function dragUp(e) {
  const d = drag; if (!d) return;
  // Where the button was let go counts, also when a slow page got no move to there.
  if (d.on && (e.clientX !== d.cx || e.clientY !== d.cy)) dragMove(e);
  endDrag(); if (!d.on) return; noClick();
  Promise.resolve(DRAGS[d.kind].drop?.(d, e)).then(ok => { if (!ok && view === 'gantt') clearDrag(); });
}
function endDrag() {
  if (!drag) return; clearInterval(drag.roll);
  document.body.classList.remove('dragging-on', 'drag-' + drag.kind); hideTip(); drag = null;
  removeEventListener('pointermove', dragMove); removeEventListener('pointerup', dragUp); removeEventListener('pointercancel', stopDrag); removeEventListener('keydown', dragKey, true); removeEventListener('keyup', dragKey, true);
}
/** Puts everything back as the project says. */
function clearDrag() {
  const over = $('#over'); if (!over) return; over.innerHTML = ''; $('#dropline')?.remove();
  $$('.push,.nolink,.target,.moving').forEach(x => x.classList.remove('push', 'nolink', 'target', 'moving'));
  for (const r of G.rec.values()) if (r.bar.dataset.dirty) { delete r.bar.dataset.dirty; r.bar.innerHTML = r.bhtml; r.shift = 0; r.edge = null; }
  dodgeLabels(paintLinks()); paintEdges($('#main .view'));
}
function stopDrag() { if (!drag) return; const on = drag.on; endDrag(); if (on) clearDrag(); }

/* ---------- moving and stretching ---------- */
const at0 = d => ({ clientX: d.cx, clientY: d.cy });
/** The start (or finish) nearest to where the pointer is: whole working days, or hours with Alt. */
function snapStart(t, raw, dir, alt) {
  const h = t.summary || t.elapsed ? dayHours : taskHours(t);
  if (alt) { const m = Math.round(raw / 60) * 60; for (let d = Math.floor(m / 1440), n = 0; n < 400; d++, n++) for (const [x, y] of h(d)) if (d * 1440 + y > m) return Math.max(m, d * 1440 + x); return m; }
  const tod = ((t.es % 1440) + 1440) % 1440; let d = Math.round((raw - tod) / 1440);
  for (let n = 0; n < 400 && !h(d).length; n++) d += dir < 0 ? -1 : 1;
  const hs = h(d); if (!hs.length) return raw;
  // Work that began mid-morning keeps its hour, if that day has it.
  return d * 1440 + (hs.some(([x, y]) => tod >= x && tod <= y) ? tod : hs[0][0]);
}
function snapFinish(t, raw, alt) {
  const h = t.elapsed ? dayHours : taskHours(t);
  if (alt) { const m = Math.round(raw / 60) * 60, d = Math.floor((m - 1) / 1440), hs = h(d).filter(([x]) => d * 1440 + x < m); return hs.length ? Math.min(m, d * 1440 + hs.at(-1)[1]) : m; }
  let d = Math.round((raw - 1020) / 1440); while (d > sDay(t) && !h(d).length) d--;
  return d * 1440 + (h(d).at(-1) || [0, 1440])[1];
}
function putBar(d, s, f) {
  const t = d.t, ms = !t.summary && !t.edur, x1 = X(s), x2 = Math.max(X(f), x1 + 3); d.bar.closest('.brow').dataset.dirty = 1;
  d.bar.classList.add('moving'); d.bar.style.left = (ms ? x1 - 7 : x1) + 'px'; if (!ms) d.bar.style.width = x2 - x1 + 'px';
}
function ghost(d) { const g = geoOf(d.row); $('#over').innerHTML = `<div class="ghost ${g.ms ? 'm' : ''}" style="left:${g.ms ? g.x1 + 1 : g.x1}px;top:${d.row * RH + (g.ms ? MID - 7 : d.t.summary ? MID - 5 : BAR_Y)}px;width:${g.ms ? 14 : g.x2 - g.x1}px"></div>`; }
const dateSaid = (m, end) => { const d = Math.floor((end ? m - 1 : m) / 1440), h = dayHours(d), x = m - d * 1440; return nice(d) + (h.length && (x === h[0][0] || x === h.at(-1)[1] || x === 0) ? '' : ' ' + hm(x % 1440)); };
/** What follows: marks the tasks that will move and says it in the label. */
function sayPushes(d, mins) {
  const p = pushes(d.id, mins); for (const [key, r] of G.rec) r.bar.classList.toggle('push', p.has(parseInt(key, 10)));
  if (!p.size) return '';
  const far = [...p].reduce((a, [id, m]) => { const t = G.byId.get(id); return !t.summary && t.ef === D.finish ? Math.max(a, m) : a; }, 0), [first] = p.keys();
  return `<div class="then">${ic('arrow')}<span>${p.size === 1 ? T('“{0}” moves too', esc(G.byId.get(first).name)) : T('{0} tasks after it move too', p.size)}${far ? `<br>${T('The project ends {0} later', spanWords(far))}` : ''}</span></div>`;
}
DRAGS.move = {
  start(d) { ghost(d); },
  move(d) {
    const dy = d.cy - d.y0, dx = d.cx - d.x0;
    // Clearly up or down: it's about the order. It stays that way until the pointer comes back to its row.
    if (!d.touch && Math.abs(dy) / Z() > RH * 0.7 && (d.sort || Math.abs(dy) > Math.abs(dx) * 1.4)) { d.sort = true; putBar(d, d.t.es, d.t.ef); d.start = null; for (const r of G.rec.values()) r.bar.classList.remove('push'); return sortMove(d, [d.id], false); }
    if (d.sort) { d.sort = false; d.spot = null; $('#dropline')?.remove(); }
    const t = d.t, s = snapStart(t, t.es + dragDx(d) / dw * 1440, dragDx(d), d.alt), f = t.summary ? s + (t.ef - t.es) : finishFrom(t, s); d.start = s;
    putBar(d, s, f);
    const shift = workBetween(t.es, s), days = Math.round(shift / dmin() * 10) / 10;
    showTip(at0(d), `<h5>${esc(t.name)}</h5><div class="dd"><b>${esc(t.edur || t.summary ? `${dateSaid(s)} – ${dateSaid(f, true)}` : dateSaid(s))}</b><span>${t.edur ? fmtDur(t.edur, t.elapsed) + ' · ' : ''}${days ? (days > 0 ? T('{0} later', spanWords(shift)) : T('{0} earlier', spanWords(shift))) : T('in its original place')}</span></div>${sayPushes(d, workBetween(t.ef, f))}`);
  },
  drop(d) {
    if (d.sort) return sortDrop(d, [d.id]);
    if (d.start == null || d.start === d.t.es) return false;
    // moveTask takes a whole day as "that day"; an hour of the day stays exact.
    const s = d.start, first = (dayHours(Math.floor(s / 1440))[0] || [0])[0]; return moveTask(d.id, s % 1440 === first ? s - first : s, { x: d.cx, y: d.cy });
  },
};
DRAGS.stuck = { move(d) { showTip(at0(d), `<h5>${esc(d.t.name)}</h5>${T('The task is finished. Change its actual dates in Details.')}`); }, drop: () => false };
DRAGS.stretch = {
  start(d) { ghost(d); },
  move(d) {
    const t = d.t, x = dragDx(d) / dw * 1440;
    if (d.edge === 'finish') { d.start = t.es; d.finish = Math.max(snapFinish(t, t.ef + x, d.alt), t.es + 60); }
    else { d.finish = t.ef; d.start = Math.min(snapStart(t, t.es + x, x, d.alt), t.ef - 60); }
    d.dur = lengthOf(t, d.start, d.finish); if (d.dur <= 0) d.dur = d.alt ? 60 : Math.min(t.edur, dmin());
    putBar(d, d.start, d.finish);
    showTip(at0(d), `<h5>${esc(t.name)}</h5><div class="dd"><b>${fmtDur(d.dur, t.elapsed)}</b><span>${esc(`${dateSaid(d.start)} – ${dateSaid(d.finish, true)}`)}${d.dur !== t.edur ? ` · ${T('was {0}', fmtDur(t.edur, t.elapsed))}` : ''}</span></div>${d.edge === 'finish' ? sayPushes(d, workBetween(t.ef, d.finish)) : ''}`);
  },
  async drop(d) {
    if (d.dur == null || d.dur === d.t.edur) return false;
    const put = m => { const x = mt(m, d.id); if (x.fixedUnits && x.work != null) x.work = Math.round(d.dur * (unitsSum(x) || 1)); else x.dur = d.dur; }, said = T('“{0}” is now {1}', d.t.name, fmtDur(d.dur, d.t.elapsed));
    if (d.edge === 'finish') return commit(put, said);
    if (!await moveTask(d.id, d.start, { x: d.cx, y: d.cy })) return false;
    // One gesture, one step to undo.
    const n = undo.length, ok = await commit(put, said); if (ok && undo.length === n + 1) undo.pop();
    return true;
  },
};
DRAGS.progress = {
  move(d) {
    const t = d.t, w = d.g.x2 - d.g.x1, raw = (xAt(d.cx) - d.g.x1) / w * 100, step = d.alt ? 1 : 5; d.pct = Math.max(0, Math.min(100, Math.round(raw / step) * step));
    d.bar.closest('.brow').dataset.dirty = 1; $('.prog', d.bar).style.width = $('.hp', d.bar).style.left = d.pct + '%';
    showTip(at0(d), `<h5>${esc(t.name)}</h5><b>${T('{0}% done', d.pct)}</b>`);
  },
  drop(d) { return d.pct == null || d.pct === d.t.pct ? false : commit(m => { const x = mt(m, d.id); x.pct = d.pct; if (d.pct < 100) x.af = null; }, T('“{0}” is {1}% done', d.t.name, d.pct)); },
};
DRAGS.status = {
  // The flag moves by what the pointer did: it doesn't jump to it.
  move(d) { d.day = D.status + Math.round(dragDx(d) / dw); const x = X((d.day + 1) * 1440) + 'px'; $('.flagl.st').style.left = x; $('.statusl').style.left = x; showTip(at0(d), `<b>${T('Status {0}', esc(nice(d.day)))}</b>`); },
  drop(d) { if (d.day == null || d.day === D.status) { $('#thead')._html = $('#back')._html = null; paintTime(true); return false; } return commit(m => { m.status = d.day; }, T('Status date: {0}', niceY(d.day))); },
};
DRAGS.pan = { move(d) { const v = $('#main .view'); v.scrollLeft = d.x - (d.cx - d.x0) / Z(); v.scrollTop = d.y - (d.cy - d.y0) / Z(); }, drop: () => true };
/* Dragging in the empty row at the end draws a task. */
DRAGS.draw = {
  start(d) { d.at = xAt(d.x0); },
  move(d) {
    const a = Math.min(d.at, xAt(d.cx)), b = Math.max(d.at, xAt(d.cx)); let s = Math.max(0, Math.floor(dayAt(a))), f = Math.max(s, Math.floor(dayAt(b)));
    while (s < f && isOff(s)) s++; while (f > s && isOff(f)) f--; while (isOff(s) && s < 4000) { s++; f = Math.max(f, s); }
    d.s = s; d.dur = Math.max(1, workDays(s, f)) * dmin(); const y = G.rows.length * RH;
    $('#over').innerHTML = `<div class="ghost new" style="left:${X(s * 1440)}px;top:${y + BAR_Y}px;width:${(f - s + 1) * dw}px"></div>`;
    showTip(at0(d), `<h5>${T('New task')}</h5><div class="dd"><b>${fmtDur(d.dur)}</b><span>${esc(`${nice(s)} – ${nice(f)}`)}</span></div>`);
  },
  drop(d) {
    if (d.s == null) return false; let id;
    return commit(m => { id = Math.max(0, ...m.tasks.map(t => t.id)) + 1; m.tasks.push(newTask(id, T('New task'), { dur: d.dur, constraint: d.s > 0 ? { type: 'snet', at: d.s * 1440 } : null })); }, T('Added a task on {0}', nice(d.s))).then(ok => { if (ok) nameNew(id); return ok; });
  },
};

/* ---------- drawing links ---------- */
const barUnder = d => {
  const el = document.elementFromPoint(d.cx, d.cy), hit = el?.closest('[data-bar],.row[data-row]'); if (hit) return +(hit.dataset.bar || hit.dataset.row);
  // Near a bar is good enough.
  const k = el?.closest('.tbody') ? rowAt(d.cy) : -1, g = k >= 0 && k < G.rows.length ? geoOf(k) : null, x = xAt(d.cx); return g && x > g.x1 - 14 && x < g.x2 + 14 ? D.tasks[G.rows[k].i].id : null;
};
DRAGS.link = {
  start(d) {
    const after = followers(d.id), before = new Set(D.tasks.filter(t => t.id !== d.id && followers(t.id).has(d.id)).map(t => t.id)); d.after = after; d.before = before;
    for (const [key, r] of G.rec) { const id = parseInt(key, 10); if (!id || id === d.id) continue; const no = d.end === 'finish' ? before.has(id) || relatives(tIdx(id)).has(d.id) : after.has(id) || relatives(tIdx(id)).has(d.id); r.bar.classList.toggle('nolink', no); r.bar.classList.toggle('target', !no); }
    $('#links').insertAdjacentHTML('beforeend', '<path class="tmp"/>'); d.path = $('#links .tmp');
  },
  move(d) {
    const s = d.end === 'finish', x0 = s ? d.g.x2 : d.g.x1, y0 = d.g.y, id = barUnder(d), t = id && id !== d.id ? G.byId.get(id) : null; let x = xAt(d.cx), y = (d.cy - $('#tbody').getBoundingClientRect().top) / Z();
    d.to = null;
    if (t) {
      const g = G.rowOf.has(id) ? geoOf(G.rowOf.get(id)) : null, onEnd = g && !g.ms && !t.summary && xAt(d.cx) > g.x2 - Math.min(14, (g.x2 - g.x1) / 3);
      // From the end of a bar: the other waits for it. From its start: it waits for the other.
      const pair = s ? { before: d.id, after: id, kind: onEnd ? 'FF' : 'FS' } : { before: id, after: d.id, kind: g && (x < (g.x1 + g.x2) / 2) && !g.ms ? 'SS' : 'FS' }, why = cantLink(pair.before, pair.after, pair.after === d.id ? d.after : undefined);
      if (g && !why) { x = s ? (onEnd ? g.x2 : g.x1) : pair.kind === 'SS' ? g.x1 : g.x2; y = g.y; }
      if (!why) d.to = pair;
      showTip(at0(d), why ? `<div class="then bad">${ic('error')}<span>${esc(why)}</span></div>` : `<b>${esc(G.byId.get(pair.after).name)}</b> ${esc(LINK_WORDS()[pair.kind])}: <b>${esc(G.byId.get(pair.before).name)}</b>`);
      d.path.classList.toggle('no', !!why);
    } else { d.path.classList.remove('no'); showTip(at0(d), s ? T('Drop on the task that waits for “{0}”', esc(d.t.name)) : T('Drop on the task that “{0}” waits for', esc(d.t.name))); }
    const k = Math.max(20, Math.min(70, Math.abs(x - x0) / 2)) * (s ? 1 : -1); d.path.setAttribute('d', `M${x0},${y0} C${x0 + k},${y0} ${x - k},${y} ${x},${y}`);
  },
  drop(d) {
    const p = d.to; if (!p) { const id = barUnder(d), why = id && id !== d.id && (d.end === 'finish' ? cantLink(d.id, id) : cantLink(id, d.id)); if (why) toast(why, 1); return false; }
    return commit(m => { mt(m, p.after).deps.push({ id: p.before, kind: p.kind, lag: 0, elapsed: false, pct: null }); }, T('“{0}” now waits for “{1}”', task(p.after).name, task(p.before).name)).then(ok => { if (ok) { clearDrag(); openLink(`${p.before}>${p.after}`, { x: d.cx, y: d.cy }); } return ok; });
  },
};
const clearLinkPath = clearDrag; clearDrag = function () { $$('#links .tmp').forEach(x => x.remove()); clearLinkPath(); };

/* ---------- reordering: a bar dragged up or down, or a row by its number ---------- */
/** Where a drop at height y goes: { at: index in the file, level, k: line between rows }. x chooses the level in the table. */
function dropSpot(ids, y, x) {
  const top = $('#tbody').getBoundingClientRect().top || $('#rows').getBoundingClientRect().top, k = Math.max(0, Math.min(G.rows.length, Math.round((y - top) / Z() / RH))), ts = D.tasks;
  const prev = k > 0 ? G.rows[k - 1].i : -1, next = k < G.rows.length ? G.rows[k].i : -1, closed = prev >= 0 && collapsed.has(ts[prev].id), at = prev < 0 ? 0 : closed ? subtreeEnd(ts, prev) : prev + 1;
  const lo = next >= 0 ? ts[next].level : 0, hi = prev < 0 ? 0 : ts[prev].level + (closed || ids.includes(ts[prev].id) ? 0 : 1);
  let level = next >= 0 && prev >= 0 && ts[next].level > ts[prev].level ? ts[next].level : prev >= 0 ? ts[prev].level : 0;
  if (x != null) level = Math.round((x - $('#gridl').getBoundingClientRect().left) / Z() / 16 - (NUM_W + 26) / 16);
  return { at, k, level: Math.max(Math.min(lo, hi), Math.min(hi, level)), parent: prev };
}
function sortMove(d, ids, table) {
  if (G.flat) { d.spot = null; return showTip(at0(d), T('Turn off sorting and grouping to indent or move tasks')); }
  const s = d.spot = dropSpot(ids, d.cy, table ? d.cx : null), i = tIdx(ids[0]), inside = s.at > i && s.at < subtreeEnd(D.tasks, i); if (inside) d.spot = null;
  let l = $('#dropline'); if (!l) { l = document.createElement('div'); l.id = 'dropline'; $('#rows').appendChild(l); } l.hidden = inside;
  l.style.top = $('#over').style.top = ''; l.style.top = s.k * RH - 1 + 'px'; l.style.left = NUM_W + 18 + s.level * 16 + 'px';
  if (!table) $('#over').innerHTML = inside ? '' : `<div class="dropl" style="top:${s.k * RH - 1}px"></div>`;
  let p = -1; for (let j = s.at - 1; j >= 0 && s.level > 0; j--) if (D.tasks[j].level < s.level) { p = j; break; }
  showTip(at0(d), `<h5>${esc(D.tasks[i].name)}${ids.length > 1 ? ` ${T('and {0} more', ids.length - 1)}` : ''}</h5>${inside ? T('in its original place') : p >= 0 ? T('Inside “{0}”', esc(D.tasks[p].name)) : T('At the top level')}`);
}
function sortDrop(d, ids) {
  const s = d.spot; if (!s) return false;
  return restructure(m => moveTasksTo(m, ids, s.at, s.level), ids.length > 1 ? T('Moved {0} tasks', ids.length) : T('Moved “{0}”', task(ids[0]).name));
}
/** Moves whole tasks (with their subtasks) in front of the one at index `at`, at a level. */
function moveTasksTo(m, ids, at, level) {
  const before = m.tasks.map(t => `${t.id}:${t.level}`).join(), mark = m.tasks[at], take = new Set(ids), blocks = [];
  for (let i = 0; i < m.tasks.length; i++) if (take.has(m.tasks[i].id)) { const end = subtreeEnd(m.tasks, i); blocks.push(m.tasks.slice(i, end)); i = end - 1; }
  const gone = new Set(blocks.flat()); let to = at; while (to < m.tasks.length && gone.has(m.tasks[to])) to++;
  const anchor = m.tasks[to]; m.tasks = m.tasks.filter(t => !gone.has(t)); const j = anchor ? m.tasks.indexOf(anchor) : m.tasks.length;
  for (const b of blocks) { const by = level - b[0].level; b.forEach(t => { t.level = Math.max(0, t.level + by); }); }
  m.tasks.splice(j, 0, ...blocks.flat());
  return m.tasks.map(t => `${t.id}:${t.level}`).join() !== before;
}
DRAGS.row = { move(d) { sortMove(d, d.ids, true); }, drop(d) { return sortDrop(d, d.ids); } };

registerAction('to-bar', (el, arg) => { const t = task(+el.dataset.id); if (t) scrollToTime(t.es); });
registerAction('today', goToday);
registerCommand({ id: 'today', group: 'view', icon: 'today', label: () => T('Go to today'), keys: 'T', when: () => view === 'gantt', run: goToday });
// Space held down turns dragging into panning.
addEventListener('keydown', e => { if (e.key === ' ' && !e.target.matches?.('input,textarea,select,button')) { spaceDown = true; document.body.classList.add('panning'); } });
addEventListener('keyup', e => { if (e.key === ' ') { spaceDown = false; document.body.classList.remove('panning'); } });
addEventListener('blur', () => { spaceDown = false; document.body.classList.remove('panning'); });

addStrings('es', {
  'Drag to change the status date': 'Arrastra para cambiar la fecha de estado', 'Today, {0}, is before the project starts': 'Hoy, {0}, es anterior al comienzo del proyecto',
  'Today, {0}, is after the project ends': 'Hoy, {0}, es posterior al fin del proyecto', 'Day off for this task: {0}': 'Día libre para esta tarea: {0}',
  'Working day for this task: {0}': 'Día laborable para esta tarea: {0}', 'Go to the bar of “{0}”, {1}': 'Ir a la barra de “{0}”, {1}',
  'A task can\'t wait for itself': 'Una tarea no puede esperarse a sí misma', 'That would create a loop: “{0}” already waits for “{1}”': 'Se formaría un ciclo: “{0}” ya espera a “{1}”',
  'starts when it finishes': 'empieza cuando termina', 'starts when it starts': 'empieza cuando empieza', 'finishes when it finishes': 'termina cuando termina',
  'finishes when it starts': 'termina cuando empieza', 'Link': 'Vínculo', 'Kind of link': 'Tipo de vínculo', 'Lag (+) or overlap (−)': 'Retraso (+) o traslape (−)',
  'Examples: +2d, -4h, +50%, +3ed (calendar days)': 'Ejemplos: +2d, -4h, +50%, +3ed (días naturales)', 'Removed the link from “{0}” to “{1}”': 'Se quitó el vínculo de “{0}” a “{1}”',
  'Do the same next time': 'Hacer lo mismo la próxima vez', '“{0}” moves too': '“{0}” también se mueve', '{0} tasks after it move too': 'También se mueven {0} tareas posteriores',
  'The project ends {0} later': 'El proyecto termina {0} después', '{0} later': '{0} después', '{0} earlier': '{0} antes', 'in its original place': 'en su lugar original', 'was {0}': 'antes: {0}',
  '“{0}” is {1}% done': '“{0}” tiene {1}% de avance', 'Added a task on {0}': 'Se agregó una tarea el {0}', 'Drop on the task that waits for “{0}”': 'Suelta sobre la tarea que espera a “{0}”',
  'Drop on the task that “{0}” waits for': 'Suelta sobre la tarea a la que espera “{0}”', '“{0}” now waits for “{1}”': '“{0}” ahora espera a “{1}”', 'Inside “{0}”': 'Dentro de “{0}”',
  'At the top level': 'En el nivel superior', 'Moved “{0}”': '“{0}” se movió',
});
