"use strict";
/* Runs before anything else: says so in plain words when rplan can't run here.
   Written for old browsers on purpose, because they are the ones that need the message. */
(function () {
  var root = document.documentElement, get = function (k) { try { return localStorage.getItem('rplan.' + k); } catch (e) { return null; } };
  var es = (get('lang') || navigator.language || 'en').toLowerCase().indexOf('es') === 0;
  root.lang = es ? 'es' : 'en';
  var W = {
    old: ['This browser can’t run rplan', 'rplan does all its work on your computer, and that needs a newer browser: a current Chrome, Edge, Firefox or Safari. Some locked-down or private modes also turn off what it needs.',
      'Este navegador no puede ejecutar rplan', 'rplan hace todo el trabajo en tu equipo, y para eso necesita un navegador más nuevo: Chrome, Edge, Firefox o Safari actuales. Algunos modos privados o restringidos también desactivan lo que necesita.'],
    engine: ['rplan couldn’t start', 'Part of the app didn’t arrive. Check your connection and try again. Your projects are safe in this browser.',
      'rplan no pudo arrancar', 'Una parte de la aplicación no llegó. Revisa tu conexión e inténtalo de nuevo. Tus proyectos siguen a salvo en este navegador.'],
    mixed: ['rplan was just updated', 'This page mixes the old and the new version. Load it again to use the new one. Your projects are safe in this browser.',
      'rplan se acaba de actualizar', 'Esta página mezcla la versión anterior y la nueva. Vuelve a cargarla para usar la nueva. Tus proyectos siguen a salvo en este navegador.'],
    link: ['This link doesn’t work', 'The plan inside it is incomplete or damaged; chat apps sometimes cut long links. Ask for the link again, or for the .plan file.',
      'Este enlace no funciona', 'El plan que contiene está incompleto o dañado; algunas aplicaciones de chat cortan los enlaces largos. Pide el enlace otra vez, o el archivo .plan.'],
    project: ['This project can’t be opened', 'It is still stored in this browser. Download your projects to keep a copy, or open another one.',
      'Este proyecto no se puede abrir', 'Sigue guardado en este navegador. Descarga tus proyectos para tener una copia, o abre otro.'],
    slow: ['Starting…', 'The first visit downloads the app, about 400 KB.', 'Iniciando…', 'La primera visita descarga la aplicación, unos 400 KB.']
  };
  var shown = null, slow;
  function el(tag, text, parent) { var x = document.createElement(tag); if (text) x.textContent = text; parent.appendChild(x); return x; }
  /** Covers the page with a message. `buttons`: [[label, spanish label, function], …] */
  window.rplanFail = function (kind, detail, buttons) {
    if (shown && shown !== 'slow') return;
    var box = document.getElementById('web-skel');
    if (!box) { box = document.createElement('div'); box.id = 'web-skel'; document.body.insertBefore(box, document.body.firstChild); }
    shown = kind;
    box.className = 'says'; box.textContent = '';
    var d = document.createElement('div'); box.appendChild(d); d.setAttribute('role', kind === 'slow' ? 'status' : 'alert');
    el('h1', W[kind][es ? 2 : 0], d); el('p', W[kind][es ? 3 : 1], d);
    if (detail) el('p', String(detail).slice(0, 300), d).className = 'why';
    if (kind === 'slow') return;
    var row = el('div', '', d), all = (kind === 'old' || kind === 'link' ? [] : [['Try again', 'Reintentar', function () { location.reload(); }]]).concat(buttons || []);
    if (kind === 'link') all.push(['Open my projects', 'Abrir mis proyectos', function () { location.replace('/app/'); }]);
    if (kind === 'engine' || kind === 'project') all.push(['Download my projects', 'Descargar mis proyectos', function () { if (window.RPLAN_WEB && RPLAN_WEB.backup) RPLAN_WEB.backup(); }]);
    for (var i = 0; i < all.length; i++) { var b = el('button', all[i][es ? 1 : 0], row); b.type = 'button'; b.onclick = all[i][2]; if (!i) b.className = 'first'; }
  };
  window.rplanReady = function () {
    clearTimeout(slow);
    if (shown && shown !== 'slow') return;
    var box = document.getElementById('web-skel'); if (box) box.parentNode.removeChild(box);
  };
  slow = setTimeout(function () { if (!shown) window.rplanFail('slow'); }, 4000);
  window.rplanOk = !!(window.WebAssembly && window.indexedDB && window.Worker && window.Promise && window.fetch && window.TextDecoder && window.Map);
  // A script or style that is missing, or belongs to another version (the page knows their fingerprints).
  // Only rplan's own: extensions and hosts add scripts that may well be blocked, and nothing is lost with them.
  var ours = function (u) { return u.indexOf(location.origin + '/ui/') === 0 || u.indexOf(location.origin + '/app/') === 0; };
  window.addEventListener('error', function (e) { var t = e.target; if (t && /^(SCRIPT|LINK)$/.test(t.tagName) && ours(t.src || t.href || '') && t.rel !== 'manifest' && t.rel !== 'icon') document.body ? window.rplanFail('engine') : document.addEventListener('DOMContentLoaded', function () { window.rplanFail('engine'); }); }, true);
  // boot.js uses newer language than this file: a browser that can't read it never gets as far as RPLAN_WEB.
  document.addEventListener('DOMContentLoaded', function () { if (!window.rplanOk || !window.RPLAN_WEB) window.rplanFail('old'); });
})();
