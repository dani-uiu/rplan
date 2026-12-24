"use strict";
/* rplan — the network diagram and the WBS chart. People and usage are in people.js. */

registerView({ id: 'network', label: () => T('Network'), icon: 'network', order: 60, keys: '2', group: 'more', words: 'pert diagram', render: () => network(), toolbar: () => diagramToolbar(true) });
registerView({ id: 'wbs', label: () => T('WBS'), icon: 'tree', order: 70, keys: '3', group: 'more', words: 'work breakdown structure tree', render: () => wbsView(), toolbar: () => diagramToolbar() });

function diagramToolbar(filters) {
  const on = filter !== 'all';
  return tbUndo() + (filters ? tbSep() + tbBtn({ menu: 'filter', icon: 'filter', label: T('Filter'), text: filterName(), on, p: 3 }) + (on || search ? tbBtn({ act: 'clear-filters', icon: 'close', label: T('Clear filter, sort and group'), text: T('Clear'), p: 2 }) : '') : '')
    + tbGrow() + tbBtn({ act: 'details', icon: 'sidebar', label: T('Details panel'), on: inspOpen, p: 2 });
}
function network() {
  const par = parentsOf(D.tasks), byId = new Map(D.tasks.map((t, i) => [t.id, i]));
  const leavesOf = i => { const out = []; for (let j = i; j < subtreeEnd(D.tasks, i); j++) if (!D.tasks[j].summary) out.push(j); return out; };
  const edges = [];
  D.tasks.forEach((t, i) => {
    if (t.summary || t.inactive) return;
    const deps = []; for (let a = i; a >= 0; a = par[a]) deps.push(...D.tasks[a].deps);
    for (const d of deps) {
      const pi = byId.get(d.id); if (pi == null || D.tasks[pi].inactive) continue;
      let srcs = D.tasks[pi].summary ? leavesOf(pi) : [pi];
      if (D.tasks[pi].summary && srcs.length) { const st = d.kind === 'SS' || d.kind === 'SF'; const key = j => st ? D.tasks[j].es : D.tasks[j].ef; const best = st ? Math.min(...srcs.map(key)) : Math.max(...srcs.map(key)); srcs = [srcs.find(j => key(j) === best)]; }
      for (const s of srcs) edges.push({ from: s, to: i, d });
    }
  });
  const leaves = D.tasks.map((t, i) => i).filter(i => !D.tasks[i].summary && !D.tasks[i].inactive && matchesSearch(D.tasks[i]) && matchesFilter(D.tasks[i])), lvl = new Map();
  const leafSet = new Set(leaves);
  const into = new Map(leaves.map(i => [i, []])); edges.forEach(e => { if (leafSet.has(e.from)) into.get(e.to)?.push(e.from); });
  const L = i => { if (lvl.has(i)) return lvl.get(i); lvl.set(i, 0); const v = into.get(i).length ? 1 + Math.max(...into.get(i).map(L)) : 0; lvl.set(i, v); return v; };
  leaves.forEach(L);
  const cols = new Map(), pos = new Map(); let W = 0, H = 0;
  for (const i of leaves) { const l = lvl.get(i); if (!cols.has(l)) cols.set(l, []); cols.get(l).push(i); }
  for (const [l, is] of cols) is.forEach((i, r) => { const x = 40 + l * 270, y = 40 + r * 184; pos.set(i, { x, y }); W = Math.max(W, x + 260); H = Math.max(H, y + 184); });
  let nodes = '', es = '';
  for (const i of leaves) {
    const t = D.tasks[i], { x, y } = pos.get(i), grp = par[i] >= 0 ? D.tasks[par[i]].name : '';
    nodes += `<div class="node ${t.crit ? 'c' : ''} ${t.done ? 'd' : ''} ${sel.has(t.id) ? 'sel' : ''}" style="left:${x}px;top:${y}px" data-node="${t.id}">
      <h4><span class="dot ${t.edur === 0 ? 'm' : t.done ? 'd' : t.crit ? 'c' : ''}"></span><small>${t.id}</small><span>${esc(t.name)}</span></h4>${grp ? `<div class="grp">${esc(grp)}</div>` : ''}
      <div class="g"><span>${T('Start')}</span><span>${T('Finish')}</span><b>${nice(sDay(t))}</b><b>${nice(fDay(t))}</b>
      <span>${T('Duration')}</span><span>${T('Slack')}</span><b>${t.edur ? fmtDur(t.edur, t.elapsed) : T('milestone')}</b><b class="${t.slack < 0 ? 'bad' : ''}">${t.done ? ic('check') : fmtDays(t.slack)}</b></div>
      <div class="g" style="margin-top:4px"><span>${esc(whoStr(t) || T('Unassigned'))}</span><span style="text-align:right">${t.pct}%</span></div>
      <div class="pb"><div style="width:${t.pct}%"></div></div></div>`;
  }
  for (const e of edges) {
    const a = pos.get(e.from), b = pos.get(e.to); if (!a || !b) continue;
    const s = D.tasks[e.from], t = D.tasks[e.to], c = s.crit && t.crit ? 'c' : '';
    const x1 = a.x + 210, y1 = a.y + 55, x2 = b.x - 4, y2 = b.y + 55, mx = (x1 + x2) / 2;
    es += `<path class="nedge ${c}" d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" marker-end="url(#n${c})"/>`;
    const lab = (e.d.kind !== 'FS' ? e.d.kind : '') + lagStr(e.d);
    if (lab) es += `<text x="${mx}" y="${(y1 + y2) / 2 - 6}" fill="var(--mut)" font-size="11" text-anchor="middle">${lab}</text>`;
  }
  return `<div class="view" data-v="network"><div class="net" style="width:${W + 40}px;height:${H + 40}px">
    <svg width="${W + 40}" height="${H + 40}" style="position:absolute;left:0;top:0"><defs>
      <marker id="n" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L8,4 L0,8z" fill="var(--link)"/></marker>
      <marker id="nc" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L8,4 L0,8z" fill="var(--crit)"/></marker>
    </defs>${es}</svg>${nodes || `<div class="empty">${ic('network')}<p>${T('Nothing to show here yet. Tasks and the links between them appear as a diagram.')}</p></div>`}</div></div>`;
}

/* WBS: the phase structure as a top-down tree, one color per outline level. */
const LEVEL_COLORS = 6;
function wbsView() {
  const ts = D.tasks, par = parentsOf(ts), kids = ts.map(() => []), roots = [];
  ts.forEach((t, i) => (par[i] >= 0 ? kids[par[i]] : roots).push(i));
  const NW = 170, GAP = 18, LH = 112, pos = new Map();
  let cursor = 30, maxDepth = 0;
  const place = (i, depth) => {
    maxDepth = Math.max(maxDepth, depth);
    const ch = i < 0 ? roots : (collapsed.has(ts[i].id) ? [] : kids[i]);
    let x;
    if (!ch.length) { x = cursor; cursor += NW + GAP; }
    else { const xs = ch.map(c => place(c, depth + 1)); x = (xs[0] + xs[xs.length - 1]) / 2; }
    pos.set(i, { x, y: 20 + depth * LH });
    return x;
  };
  place(-1, 0);
  // The project card is a header, not part of the tree: top-level items aren't wired to it.
  pos.set(-1, { x: 30, y: 20 });
  let nodes = '', edges = '';
  const node = (i) => {
    const { x, y } = pos.get(i);
    if (i < 0) return `<div class="wnode s" style="left:${x}px;top:${y}px"><b>${esc(D.name)}</b><small>${nice(0)} – ${niceY(finishDay())}</small><small>${money(D.cost)} · ${(+D.progress).toFixed(0)}%</small><div class="pb"><div style="width:${D.progress}%"></div></div></div>`;
    const t = ts[i];
    return `<div class="wnode lv${t.level % LEVEL_COLORS} ${t.summary ? 's' : ''} ${t.crit ? 'c' : ''} ${sel.has(t.id) ? 'sel' : ''}" style="left:${x}px;top:${y}px" data-node="${t.id}" data-level="${t.level}" title="${esc(t.name)}">
      <small class="wnum">${t.wbs}${t.summary && collapsed.has(t.id) ? ' · ' + T('{0} hidden', subtreeEnd(ts, i) - i - 1) : ''}${t.crit ? ` <span class="wcrit" title="${T('Critical')}">${ic('critical')}</span>` : ''}</small><b>${esc(t.name)}</b>
      <small>${mmdd(sDay(t))} – ${mmdd(fDay(t))} · ${t.summary ? fmtDays(t.span) : fmtDur(t.edur, t.elapsed)}</small><small>${t.cost ? money(t.cost) + ' · ' : ''}${Math.round(t.summary ? t.pctR : t.pct)}%</small>
      <div class="pb"><div style="width:${t.summary ? t.pctR : t.pct}%"></div></div></div>`;
  };
  for (const [i, p] of pos) {
    nodes += node(i);
    const pi = i < 0 ? -1 : par[i];
    if (pi >= 0) {
      const q = pos.get(pi);
      const x1 = q.x + NW / 2, y1 = q.y + 78, x2 = p.x + NW / 2, y2 = p.y, my = (y1 + y2) / 2;
      edges += `<path class="wedge lv${ts[i].level % LEVEL_COLORS}" d="M${x1},${y1} V${my} H${x2} V${y2}"/>`;
    }
  }
  const W = cursor + 40, H = 20 + (maxDepth + 1) * LH + 20;
  // Legend: one chip per level that appears in the chart.
  const levels = [...new Set(ts.map(t => t.level))].sort((a, b) => a - b);
  const legend = levels.length ? `<div class="wlegend">${levels.map(l => `<span class="lv${l % LEVEL_COLORS}"><i></i>${T('Level {0}', l + 1)}</span>`).join('')}</div>` : '';
  return `<div class="view" data-v="wbs"><div class="net" style="width:${W}px;height:${H}px">${legend}<svg width="${W}" height="${H}" style="position:absolute;left:0;top:0">${edges}</svg>${nodes}</div></div>`;
}
