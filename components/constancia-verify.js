/* Verification page helper: hashes the asset file the visitor drops, in the browser (nothing is uploaded),
   and compares its SHA-512 with the registered digest or with any file of the Merkle manifest. Needs sha512-stream.js. */
(function () {
  'use strict';
  var zone = document.getElementById('cv-drop'), input = document.getElementById('cv-file'), asset = document.getElementById('cv-asset');
  if (!zone || !input || !asset) return;
  var result = document.getElementById('cv-result');
  var digest = asset.getAttribute('data-digest') || '', files = [];
  try { files = JSON.parse(asset.getAttribute('data-files') || '[]'); } catch (e) { files = []; }

  function say(text, ok) { result.textContent = text; result.className = ok === true ? 'ok' : ok === false ? 'bad' : ''; }

  function hashFile(file) {
    var hasher = window.HashcodSha512.create(), offset = 0, chunk = 4 * 1024 * 1024;
    return new Promise(function (resolve, reject) {
      (function next() {
        if (offset >= file.size) return resolve(hasher.hex());
        file.slice(offset, offset + chunk).arrayBuffer().then(function (buffer) {
          hasher.update(new Uint8Array(buffer)); offset += chunk;
          say('Calculando SHA-512… ' + Math.min(100, Math.round(offset * 100 / Math.max(1, file.size))) + ' %');
          setTimeout(next, 0);
        }, reject);
      })();
    });
  }

  function choose(file) {
    if (!file) return;
    if (!window.HashcodSha512) { say('No se pudo cargar el calculador de hash.', false); return; }
    hashFile(file).then(function (hex) {
      document.dispatchEvent(new CustomEvent('hashcod:cv-file-hash', { detail: hex }));
      if (hex === digest) say('Coincide: el archivo es exactamente el registrado (' + hex.slice(0, 16) + '…).', true);
      else if (files.indexOf(hex) !== -1) say('Coincide con uno de los archivos del manifiesto Merkle (' + hex.slice(0, 16) + '…).', true);
      else say('NO coincide con el activo registrado (' + hex.slice(0, 16) + '…).', false);
    }, function () { say('No se pudo leer el archivo.', false); });
  }

  input.addEventListener('change', function () { choose(input.files && input.files[0]); });
  zone.addEventListener('click', function (e) { if (e.target !== input) input.click(); });
  zone.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', function () { zone.classList.remove('over'); });
  zone.addEventListener('drop', function (e) { e.preventDefault(); zone.classList.remove('over'); choose(e.dataTransfer.files && e.dataTransfer.files[0]); });
})();

/* AI provenance: the visitor pastes the prompt and its SHA-512 (UTF-8, line endings as LF) is compared with the
   signed prompt fingerprints (the constancia's and, in a batch, each file's). The text never leaves the browser.
   A dropped file that belongs to the batch highlights its provenance row. */
(function () {
  'use strict';
  var box = document.getElementById('cv-ai');
  if (!box) return;
  var rows = Array.prototype.slice.call(box.querySelectorAll('.cv-ai-file'));
  var text = document.getElementById('cv-prompt-text'), out = document.getElementById('cv-prompt-result'), timer = 0;
  function mark(attr, value) { rows.forEach(function (row) { row.classList.toggle('match', !!value && row.getAttribute(attr) === value); }); }
  document.addEventListener('hashcod:cv-file-hash', function (event) { mark('data-sha512', event.detail); });
  if (!text || !out || !window.HashcodSha512 || typeof TextEncoder === 'undefined') return;
  text.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      var value = text.value.replace(/\r\n?/g, '\n');
      if (!value) { out.textContent = ''; out.className = ''; mark('data-prompt', ''); return; }
      var hex = window.HashcodSha512.create().update(new TextEncoder().encode(value)).hex();
      var row = rows.filter(function (r) { return r.getAttribute('data-prompt') === hex; })[0];
      var ok = hex === box.getAttribute('data-prompt') || !!row;
      mark('data-prompt', hex);
      out.textContent = !ok ? 'No coincide con ningún prompt registrado (' + hex.slice(0, 16) + '…).'
        : row ? 'Coincide: es el prompt registrado de ' + row.getAttribute('data-path') + '.' : 'Coincide: es el prompt registrado.';
      out.className = ok ? 'ok' : 'bad';
    }, 150);
  });
})();

/* "Muéstralo en tu web": copy the badge snippet. */
(function () {
  'use strict';
  var area = document.getElementById('cv-embed-code'), button = document.getElementById('cv-embed-copy');
  if (!area || !button) return;
  button.addEventListener('click', function () {
    var done = function (ok) { button.textContent = ok ? 'Copiado' : 'Selecciona y copia'; setTimeout(function () { button.textContent = 'Copiar código'; }, 1800); };
    area.select();
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(area.value).then(function () { done(true); }, function () { done(false); });
    else done(false);
  });
})();
