"use strict";
/* rplan — runs before the first paint, so the window never flashes in the wrong theme. */
(() => {
  let t = null;
  try { t = localStorage.getItem('rplan.theme'); } catch (e) {}
  const dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = dark ? '#14191C' : '#FFFFFF';
  // Without one of its files the app would be left half made: the page loads again, once.
  // Only its own files count: extensions and hosts add scripts that may well be blocked.
  const KEY = 'rplan.again'; let lost = false, tried = true;
  try { tried = !!sessionStorage.getItem(KEY); } catch (e) {}
  if (tried) document.documentElement.dataset.again = '';
  addEventListener('error', e => {
    if (lost || !/^(SCRIPT|LINK)$/.test(e.target?.tagName || '') || /icon|manifest/.test(e.target.rel || '')) return;
    if (!(e.target.src || e.target.href || '').startsWith(location.origin + '/ui/')) return;
    lost = true; if (tried) return;
    try { sessionStorage.setItem(KEY, '1'); document.documentElement.dataset.lost = ''; location.reload(); } catch (x) {}
  }, true);
  addEventListener('load', () => { if (!lost) try { sessionStorage.removeItem(KEY); } catch (e) {} });
})();
