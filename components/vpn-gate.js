// VPN gate, client side (server: vpn-gate-lib.php). The platform page re-checks the connection every minute and
// whenever the network changes or the tab comes back; if a VPN/proxy/Tor appears mid-session it reloads, and the
// server answers with the "Desactiva tu VPN para entrar" screen instead of the platform.
(function () {
  'use strict';
  if (window.__hashcodVpnGate) return;
  window.__hashcodVpnGate = true;
  var busy = false, last = 0;
  function check() {
    if (busy || Date.now() - last < 15000) return;
    busy = true; last = Date.now();
    fetch('/api/vpn-gate', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) { if (d && d.ok && d.blocked) window.location.reload(); })
      .catch(function () { /* offline or provider down: the server decides on the next request */ })
      .finally(function () { busy = false; });
  }
  setInterval(function () { if (document.visibilityState !== 'hidden') check(); }, 60000);   // a hidden tab sends nothing; coming back checks at once (below)
  window.addEventListener('online', check);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') check(); });
  if (navigator.connection && navigator.connection.addEventListener) navigator.connection.addEventListener('change', check);
})();
