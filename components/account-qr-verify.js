/* /validar — QR de cuenta (account-qr-page.php, docs/ACCOUNT_QR.md). Sin dependencias y con CSP estricta: todo el texto se crea
   con nodos del DOM, nunca con innerHTML. Pasos: el token del fragmento (#) → ticket cifrado de 10 minutos → sesión con el xu.dni
   de la misma cuenta → resultado en una ventana blanca: «Usuario válido · no es una cuenta de prueba». */
(function () {
  'use strict';
  var body = document.getElementById('aqvBody'), STORE = 'hashcod-account-qr-ticket-v1';

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function icon(name, extra) { var n = el('span', 'aqv-icon aqv-icon--' + name + (extra ? ' ' + extra : '')); n.setAttribute('aria-hidden', 'true'); return n; }
  function clear() { while (body.firstChild) body.removeChild(body.firstChild); }
  function post(url, payload) {
    return fetch(url, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, data: d || {} }; }); });
  }
  function save(v) { try { if (v) sessionStorage.setItem(STORE, JSON.stringify(v)); else sessionStorage.removeItem(STORE); } catch (e) { /* almacenamiento bloqueado */ } }
  function load() { try { var v = JSON.parse(sessionStorage.getItem(STORE) || 'null'); return v && typeof v.ticket === 'string' && v.expiresAt * 1000 > Date.now() ? v : null; } catch (e) { return null; } }
  function codeChip(code) { var p = el('p', 'aqv-code'); p.appendChild(el('span', 'aqv-code-label', 'Código del QR')); p.appendChild(el('strong', 'aqv-code-value', code)); return p; }
  function fmtDate(sec) { return new Date(sec * 1000).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }); }
  function fmtTime(sec) { return new Date(sec * 1000).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }); }

  function message(kind, title, text, actions) {
    clear(); document.body.dataset.state = kind;
    body.appendChild(icon(kind === 'expired' ? 'expired' : 'cancel', 'aqv-icon--lg aqv-tone-' + (kind === 'expired' ? 'muted' : 'warn')));
    body.appendChild(el('h1', 'aqv-title', title));
    body.appendChild(el('p', 'aqv-text', text));
    (actions || []).forEach(function (a) { body.appendChild(a); });
  }
  function button(label, iconName, onClick, primary) {
    var b = el('button', 'aqv-button' + (primary ? ' aqv-button--primary' : '')); b.type = 'button';
    if (iconName) b.appendChild(icon(iconName)); b.appendChild(document.createTextNode(label)); b.addEventListener('click', onClick); return b;
  }
  function logoutThen(next) {
    return function () { post('/api/platform-auth', { action: 'logout' }).then(next, next); };
  }

  function renderLogin(state, error) {
    clear(); document.body.dataset.state = 'login';
    body.appendChild(icon('login', 'aqv-icon--lg aqv-tone-ink'));
    body.appendChild(el('h1', 'aqv-title', 'Inicia sesión para validar'));
    body.appendChild(el('p', 'aqv-text', 'Sube el xu.dni de la cuenta que muestra el QR. Es la llave de tu cuenta (ML-DSA-87 + Ed448): se usa solo para comprobar que la cuenta es tuya.'));
    body.appendChild(codeChip(state.code));
    var drop = el('label', 'aqv-drop'); drop.setAttribute('for', 'aqvFile');
    drop.appendChild(icon('key', 'aqv-icon--md'));
    drop.appendChild(el('strong', null, 'Elegir mi xu.dni'));
    drop.appendChild(el('span', null, 'o arrástralo aquí'));
    var input = el('input'); input.type = 'file'; input.id = 'aqvFile'; input.accept = 'application/json,.json,.dni'; input.className = 'aqv-file';
    var status = el('p', 'aqv-status'); status.setAttribute('role', 'status');
    if (error) { status.textContent = error; status.dataset.error = '1'; }
    function use(file) {
      if (!file) return;
      if (file.size > 65536) { status.textContent = 'Ese archivo no es un xu.dni.'; status.dataset.error = '1'; return; }
      status.textContent = 'Comprobando tu xu.dni…'; delete status.dataset.error;
      file.text().then(function (text) {
        var key; try { key = JSON.parse(text); } catch (e) { key = null; }
        if (!key || typeof key !== 'object' || Array.isArray(key)) { status.textContent = 'Ese archivo no es un xu.dni.'; status.dataset.error = '1'; return; }
        return post('/api/platform-auth', { action: 'pq-login', privateKey: key }).then(function (r) {
          if (r.status === 200 && r.data.ok && r.data.signedIn) return verify(state);
          status.textContent = r.data.error || 'No se pudo iniciar sesión. Intenta de nuevo.'; status.dataset.error = '1';
        });
      }).catch(function () { status.textContent = 'No se pudo leer el archivo.'; status.dataset.error = '1'; });
    }
    input.addEventListener('change', function () { use(input.files && input.files[0]); input.value = ''; });
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.dataset.over = '1'; });
    drop.addEventListener('dragleave', function () { delete drop.dataset.over; });
    drop.addEventListener('drop', function (e) { e.preventDefault(); delete drop.dataset.over; use(e.dataTransfer && e.dataTransfer.files[0]); });
    body.appendChild(drop); body.appendChild(input); body.appendChild(status);
    var left = Math.max(0, Math.round(state.expiresAt - Date.now() / 1000));
    body.appendChild(el('p', 'aqv-muted', 'Tienes ' + Math.ceil(left / 60) + ' minutos para iniciar sesión; después vuelve a escanear el QR.'));
  }

  function renderResult(d) {
    clear(); save(null);
    var valid = d.valid === true;
    document.body.dataset.state = valid ? 'valid' : 'trial';
    body.appendChild(icon(valid ? 'verified' : 'cancel', 'aqv-icon--xl ' + (valid ? 'aqv-tone-ok' : 'aqv-tone-warn')));
    body.appendChild(el('h1', 'aqv-title aqv-title--result', valid ? 'Usuario válido' : d.type === 'guest' ? 'Cuenta de invitado' : 'Cuenta de prueba'));
    body.appendChild(el('p', 'aqv-text', valid ? 'Cuenta registrada en Hashcod Codespace. No es una cuenta de prueba.' : 'La cuenta existe, pero no tiene Hashcod Pro: no se valida como usuario completo.'));
    var dl = el('dl', 'aqv-facts');
    function row(iconName, key, value) { var div = el('div'); var dt = el('dt'); dt.appendChild(icon(iconName)); dt.appendChild(document.createTextNode(key)); div.appendChild(dt); div.appendChild(el('dd', null, value)); dl.appendChild(div); }
    row('id', 'DNI comprobado', (d.dni || '—') + ' · xu.dni');
    row('shield', 'Plan', valid ? 'Hashcod Pro hasta el ' + fmtDate(d.proUntil) : d.type === 'guest' ? 'Invitado (5 días)' : 'Sin Hashcod Pro');
    row('qr', 'Código del QR', d.code);
    row('timer', 'Validado', fmtTime(d.checkedAt));
    body.appendChild(dl);
    body.appendChild(button('Cerrar sesión en este dispositivo', 'logout', logoutThen(function () { clear(); document.body.dataset.state = 'done'; body.appendChild(el('p', 'aqv-text', 'Sesión cerrada en este dispositivo.')); })));
  }

  function verify(state) {
    return post('/api/account-qr', { action: 'verify', ticket: state.ticket }).then(function (r) {
      if (r.status === 200 && r.data.ok) return renderResult(r.data);
      var reason = r.data.reason;
      if (reason === 'signin_required') return renderLogin(state);
      if (reason === 'other_account') return message('warn', 'Este QR es de otra cuenta', r.data.error, [button('Cerrar sesión y usar otro xu.dni', 'logout', logoutThen(function () { renderLogin(state); }), true)]);
      if (reason === 'expired' || reason === 'invalid') save(null);
      message(reason === 'expired' ? 'expired' : 'warn', reason === 'expired' ? 'El QR caducó' : 'No se pudo validar', r.data.error || 'Intenta de nuevo.');
    }, function () { message('warn', 'Sin conexión', 'No se pudo contactar con la plataforma. Comprueba tu conexión y vuelve a cargar la página.'); });
  }

  function start() {
    var token = location.hash.length > 1 ? location.hash.slice(1) : '';
    if (token) { try { history.replaceState(null, '', location.pathname); } catch (e) { /* sin History API */ } }
    var ready = token
      ? post('/api/account-qr', { action: 'open', token: token }).then(function (r) {
          if (r.status === 200 && r.data.ok) { var s = { ticket: r.data.ticket, code: r.data.code, expiresAt: r.data.expiresAt }; save(s); return s; }
          message(r.data.reason === 'expired' ? 'expired' : 'warn', r.data.reason === 'expired' ? 'El QR caducó' : 'QR no válido', r.data.error || 'Escanea de nuevo el QR de la cuenta.');
          return null;
        })
      : Promise.resolve(load());
    ready.then(function (state) {
      if (state === null && !token) {
        clear(); document.body.dataset.state = 'idle';
        body.appendChild(icon('qr', 'aqv-icon--lg aqv-tone-ink'));
        body.appendChild(el('h1', 'aqv-title', 'Escanea un QR de cuenta'));
        body.appendChild(el('p', 'aqv-text', 'Esta página se abre al escanear el QR de cuenta de Hashcod Codespace. El QR cambia cada 2 minutos.'));
        return;
      }
      if (state) return verify(state);
    }, function () { message('warn', 'Sin conexión', 'No se pudo contactar con la plataforma. Comprueba tu conexión y vuelve a cargar la página.'); });
  }
  start();
  // Otro QR escaneado en la misma pestaña solo cambia el fragmento (#): se valida de nuevo.
  window.addEventListener('hashchange', function () { if (location.hash.length > 1) { body.textContent = ''; body.appendChild(el('p', 'aqv-muted', 'Comprobando el QR…')); start(); } });
})();
