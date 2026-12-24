(() => {
  'use strict';
  const $ = s => document.querySelector(s), W = document.body.dataset, rows = [...document.querySelectorAll('tbody tr')], tip = $('#tip'), q = $('#q'), f = $('#f'), shut = new Set();
  const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // The small-screen layout takes the table's meaning away from screen readers: say it again.
  $('table').setAttribute('role', 'table');
  const level = r => +r.dataset.l, up = rows.map((r, i) => { let j = i - 1; while (j >= 0 && level(rows[j]) >= level(r)) j--; return j; });
  rows.forEach(r => { r.setAttribute('role', 'row'); [...r.cells].forEach(c => c.setAttribute('role', 'cell')); });
  const words = rows.map(r => plain(r.cells[0].textContent + ' ' + r.cells[3].textContent));
  function draw() {
    const text = plain(q.value.trim()), kind = f.value, looking = text || kind, show = new Set();
    let n = 0;
    rows.forEach((r, i) => {
      const c = r.dataset.c || '';
      if (text && !words[i].includes(text)) return;
      if (kind.startsWith('@') ? !r.cells[3].textContent.split(', ').includes(kind.slice(1)) : kind && !c.includes(kind)) return;
      if (looking && c.includes('s')) return;
      n++; show.add(i);
      if (looking) for (let j = up[i]; j >= 0; j = up[j]) show.add(j);
    });
    rows.forEach((r, i) => {
      let on = show.has(i);
      if (!looking) for (let j = up[i]; j >= 0; j = up[j]) if (shut.has(j)) on = false;
      r.hidden = !on;
    });
    $('.n').textContent = looking ? (n === 1 ? W.one : W.many.replace('{}', n)) : '';
  }
  const fold = (i, on) => { on ? shut.add(i) : shut.delete(i); rows[i].querySelector('button')?.setAttribute('aria-expanded', !on); };
  const phases = rows.map((r, i) => i).filter(i => rows[i].querySelector('button'));
  document.addEventListener('click', e => {
    const b = e.target.closest('td button');
    if (b) { const i = rows.indexOf(b.closest('tr')); fold(i, !shut.has(i)); draw(); }
    if (e.target.id === 'all') { const on = !shut.size; phases.forEach(i => fold(i, on)); e.target.textContent = on ? W.open : W.close; draw(); }
  });
  if (!phases.length) $('#all').hidden = true;
  q.addEventListener('input', draw); f.addEventListener('change', draw);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { tip.hidden = true; if (q.value) { q.value = ''; draw(); } } });
  const over = e => {
    const r = e.target.closest?.('td:last-child')?.parentElement;
    if (!r) { tip.hidden = true; return; }
    tip.textContent = ''; const b = document.createElement('b'); b.textContent = r.cells[0].textContent; tip.append(b, r.dataset.t);
    tip.hidden = false;
    tip.style.left = Math.max(8, Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8)) + 'px';
    tip.style.top = (e.clientY + 18 + tip.offsetHeight > innerHeight ? e.clientY - tip.offsetHeight - 12 : e.clientY + 18) + 'px';
  };
  document.addEventListener('mousemove', over); addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });
  // Today, on the reader's calendar.
  const now = new Date(), x = (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 864e5 + 0.5 - W.from) / W.days * 100, l = $('#g .now');
  if (x > 0 && x < 100) { l.setAttribute('x1', x + '%'); l.setAttribute('x2', x + '%'); } else { l.remove(); $('.key .t').remove(); }
})();
