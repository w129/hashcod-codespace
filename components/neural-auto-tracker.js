/* Hashcod mini neural net: session telemetry (counters only).
 * Sends, at most once a minute and when the page closes: how many clicks/keys (a COUNT, never which keys), code runs, console errors and the page's
 * server latency (TTFB). No text, no URLs, no identifiers except a random session id kept in sessionStorage. Respects Do Not Track and an opt-out
 * (localStorage hashcod_neural_optout = "1"). The platform period (free/Pro, days) is NOT read here: the server takes it from its signed cookie.
 * Code runs: call window.hashcodNeural.registrarEjecucion() or dispatch the DOM event "hashcod:code-run". */
(function () {
  'use strict';
  var ENDPOINT = '/api/neural/sesion';
  var SID_KEY = 'hashcod_neural_sid_v1', OPEN_KEY = 'hashcod_neural_open_v1';
  function optedOut() {
    try { if (navigator.doNotTrack === '1' || window.doNotTrack === '1') return true; return localStorage.getItem('hashcod_neural_optout') === '1'; } catch (e) { return false; }
  }
  if (optedOut() || window.hashcodNeural) return;

  function randomHex(bytes) {
    var a = new Uint8Array(bytes); (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  var sid; try { sid = sessionStorage.getItem(SID_KEY); if (!sid || !/^[a-f0-9]{16,32}$/.test(sid)) { sid = randomHex(12); sessionStorage.setItem(SID_KEY, sid); } } catch (e) { sid = randomHex(12); }

  // Sessions of this browser that were open and stopped beating (>3 min): report ONE as dropped. Other live tabs keep beating, so they are not reported.
  function readOpen() { try { var o = JSON.parse(localStorage.getItem(OPEN_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } }
  function writeOpen(o) { try { var k = Object.keys(o).slice(-8), r = {}; k.forEach(function (x) { r[x] = o[x]; }); localStorage.setItem(OPEN_KEY, JSON.stringify(r)); } catch (e) {} }
  var prev = null, open = readOpen();
  Object.keys(open).forEach(function (s) { if (s !== sid && !prev && Date.now() - open[s] > 180000) { prev = s; delete open[s]; } });
  writeOpen(open);

  var state = { acciones: 0, ejecuciones: 0, errores: 0, stopped: false, closed: false };
  function ttfb() {
    try { var n = performance.getEntriesByType('navigation')[0]; if (n && n.responseStart > 0) return Math.max(0, Math.round(n.responseStart - n.requestStart)); } catch (e) {}
    return 0;
  }
  function payload(tipo) {
    var p = { sid: sid, tipo: tipo, acciones: state.acciones, ejecuciones: state.ejecuciones, errores: state.errores, latencia_ms: ttfb() };
    if (prev) p.prev = prev;
    return p;
  }
  function beat() {
    if (state.stopped || state.closed) return;
    var o = readOpen(); o[sid] = Date.now(); writeOpen(o);
    var p = payload('hb'), sentPrev = !!prev;
    fetch(ENDPOINT, { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(p) })
      .then(function (r) { if (r.status === 403 || r.status === 404) state.stopped = true; else if (r.ok && sentPrev) prev = null; })   // 403/404: not inside a platform period yet / disabled: stop quietly
      .catch(function () {});
  }
  function bye() {
    if (state.closed || state.stopped) return; state.closed = true;
    var o = readOpen(); delete o[sid]; writeOpen(o);
    var body = JSON.stringify(payload('bye'));
    try { if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }))) return; } catch (e) {}
    try { fetch(ENDPOINT, { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: body }); } catch (e) {}
  }

  window.addEventListener('keydown', function () { state.acciones++; }, { passive: true });
  window.addEventListener('click', function () { state.acciones++; }, { passive: true });
  window.addEventListener('error', function () { state.errores++; });
  window.addEventListener('unhandledrejection', function () { state.errores++; });
  window.addEventListener('hashcod:code-run', function () { state.ejecuciones++; });
  window.addEventListener('pagehide', bye);
  var timer = setInterval(function () { if (document.visibilityState === 'visible') beat(); }, 60000);
  setTimeout(beat, 3000);

  window.hashcodNeural = Object.freeze({
    registrarEjecucion: function () { state.ejecuciones++; },
    estado: function () { return { sid: sid, acciones: state.acciones, ejecuciones: state.ejecuciones, errores: state.errores, detenido: state.stopped }; },
    detener: function () { state.stopped = true; clearInterval(timer); }
  });
})();
