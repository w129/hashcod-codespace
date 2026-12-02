/*
 * Reloj en vivo en la pestaña del navegador (decisión del dueño, 2026-12-02): «Hashcod Codespace | 14:05:32», hora local de la
 * persona en horas, minutos y segundos. Si otra parte de la página cambia el título, el reloj se queda con el título nuevo y le
 * vuelve a poner la hora. Se alinea al cambio de segundo; con la pestaña en segundo plano el navegador lo frena, y al volver se
 * pone al día enseguida.
 */
(function () {
  'use strict';
  if (window.__hashcodTabClock) return;
  window.__hashcodTabClock = true;
  var SUFFIX = / \| \d{2}:\d{2}:\d{2}$/;
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var timer = 0;
  function tick() {
    var now = new Date();
    var base = String(document.title || '').replace(SUFFIX, '') || 'Hashcod Codespace';
    var next = base + ' | ' + pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
    if (document.title !== next) document.title = next;
    clearTimeout(timer);
    timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(); });
  tick();
})();
