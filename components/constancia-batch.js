/* /verificar-lote: check several constancias at once. Files are hashed here (SHA-512, never uploaded) and each
   (number, hash) pair goes to POST /api/constancia/public/verify-batch; numbers without a file are checked alone.
   Needs sha512-stream.js (HashcodSha512). No framework: the page runs under a strict CSP. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var drop = $('cvb-drop'), input = $('cvb-files'), numbers = $('cvb-numbers'), list = $('cvb-list'), run = $('cvb-run'), csv = $('cvb-csv'),
      clear = $('cvb-clear'), status = $('cvb-status'), results = $('cvb-results');
  if (!drop || !window.HashcodSha512) return;
  var NUMBER = /HC-\d{4}-\d{6}/, MAX = 50, files = [], lastRows = [], busy = false;

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text != null) node.textContent = text;
    return node;
  }
  function say(text, cls) { status.textContent = text; status.className = 'cvb-status' + (cls ? ' ' + cls : ''); }
  function pasted() {
    var seen = {};
    return (numbers.value.toUpperCase().match(/HC-\d{4}-\d{6}/g) || []).filter(function (n) { return !seen[n] && (seen[n] = true); });
  }

  function hashFile(file, onProgress) {
    var hasher = window.HashcodSha512.create(), offset = 0, chunk = 4 * 1024 * 1024;
    return new Promise(function (resolve, reject) {
      (function next() {
        if (offset >= file.size) return resolve(hasher.hex());
        file.slice(offset, offset + chunk).arrayBuffer().then(function (buffer) {
          hasher.update(new Uint8Array(buffer)); offset += chunk; onProgress(Math.min(1, offset / Math.max(1, file.size))); setTimeout(next, 0);
        }, reject);
      })();
    });
  }

  function renderList() {
    list.textContent = '';
    files.forEach(function (entry, i) {
      var row = el('div', { class: 'cvb-file' }), name = el('span', { class: 'cvb-name', title: entry.file.name }, entry.file.name);
      var hash = el('code', { class: 'cvb-hash' }, entry.sha ? entry.sha.slice(0, 16) + '…' : 'calculando… ' + Math.round(entry.progress * 100) + ' %');
      var num = el('input', { type: 'text', inputmode: 'text', maxlength: '14', placeholder: 'HC-AAAA-NNNNNN', 'aria-label': 'Número de constancia de ' + entry.file.name, value: entry.number || '' });
      num.addEventListener('input', function () { entry.number = num.value.trim().toUpperCase(); update(); });
      var remove = el('button', { type: 'button', class: 'cvb-remove', 'aria-label': 'Quitar ' + entry.file.name }, '×');
      remove.addEventListener('click', function () { files.splice(i, 1); renderList(); update(); });
      row.append(name, hash, num, remove);
      list.appendChild(row);
    });
  }

  function items() {
    var out = [], used = {};
    files.forEach(function (f) { if (f.sha && NUMBER.test(f.number || '')) { out.push({ number: f.number.match(NUMBER)[0], sha512: f.sha, label: f.file.name }); used[f.number] = true; } });
    pasted().forEach(function (n) { if (!used[n]) out.push({ number: n, label: '' }); });
    return out;
  }
  function update() {
    var list = items(), hashing = files.some(function (f) { return !f.sha; });
    run.disabled = busy || hashing || !list.length || list.length > MAX;
    if (list.length > MAX) say('Máximo ' + MAX + ' constancias por lote (tienes ' + list.length + ').', 'bad');
    else if (!busy && !lastRows.length) say(hashing ? 'Calculando huellas en tu navegador…' : list.length ? list.length + ' por verificar.' : '');
  }

  function addFiles(fileList) {
    Array.prototype.forEach.call(fileList || [], function (file) {
      var guess = (file.name.toUpperCase().match(NUMBER) || [])[0] || (pasted().length === 1 ? pasted()[0] : '');
      var entry = { file: file, sha: '', progress: 0, number: guess };
      files.push(entry);
      hashFile(file, function (p) { entry.progress = p; renderList(); }).then(function (hex) { entry.sha = hex; renderList(); update(); },
        function () { entry.sha = ''; say('No se pudo leer ' + file.name + '.', 'bad'); });
    });
    renderList(); update();
  }

  var CHECK = { signature: 'Firma', jcs_hash: 'Huella', commitment: 'Compromiso', timestamp: 'Sello de tiempo', roles: 'Roles' };
  function verdict(r) {
    if (!r.found) return r.error === 'invalid_number' ? 'Número no válido' : r.error === 'invalid_sha512' ? 'Huella no válida' : 'No encontrada';
    if (r.status !== 'vigente') return 'Revocada';
    if (!r.valid) return 'Comprobación fallida';
    return r.fileMatch === false ? 'Archivo distinto' : 'Válida';
  }
  function matchText(r) { return r.fileMatch === true ? 'Coincide' : r.fileMatch === false ? 'NO coincide' : r.fileMatch === null ? 'Privada: no se compara' : '—'; }

  function renderResults(rows) {
    results.textContent = '';
    var table = el('table', { class: 'cvb-table' }), head = el('tr');
    ['Archivo', 'Constancia', 'Resultado', 'Archivo vs. registro', 'Comprobaciones'].forEach(function (h) { head.appendChild(el('th', { scope: 'col' }, h)); });
    var thead = el('thead'); thead.appendChild(head); table.appendChild(thead);
    var body = el('tbody');
    rows.forEach(function (row) {
      var r = row.result, tr = el('tr', { class: !r.found || !r.valid || r.fileMatch === false ? 'bad' : 'ok' });
      tr.appendChild(el('td', { 'data-label': 'Archivo' }, row.label || '—'));
      var cell = el('td', { 'data-label': 'Constancia' });
      if (r.found) { var a = el('a', { href: '/verify/' + r.number, target: '_blank', rel: 'noopener', class: 'cvb-num' }, r.number); cell.appendChild(a); } else { cell.textContent = r.number || '—'; cell.className = 'cvb-num'; }
      tr.appendChild(cell);
      tr.appendChild(el('td', { 'data-label': 'Resultado', class: 'cvb-verdict' }, verdict(r)));
      tr.appendChild(el('td', { 'data-label': 'Archivo vs. registro' }, row.sha512 ? matchText(r) : '—'));
      tr.appendChild(el('td', { 'data-label': 'Comprobaciones' }, (r.checks || []).map(function (c) { return (c.ok ? '✓ ' : '✗ ') + (CHECK[c.id] || c.id); }).join(' · ') + (r.found ? ' · ' + (r.ledgerIntact ? '✓ ' : '✗ ') + 'Libro' : '')));
      body.appendChild(tr);
    });
    table.appendChild(body);
    var wrap = el('div', { class: 'cvb-scroll' }); wrap.appendChild(table); results.appendChild(wrap);
  }

  run.addEventListener('click', function () {
    var batch = items(); if (!batch.length || batch.length > MAX) return;
    busy = true; run.disabled = true; say('Verificando ' + batch.length + '…');
    fetch('/api/constancia/public/verify-batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
      body: JSON.stringify({ items: batch.map(function (b) { return b.sha512 ? { number: b.number, sha512: b.sha512 } : b.number; }) }) })
      .then(function (response) { return response.json().then(function (data) { return { status: response.status, data: data }; }); })
      .then(function (res) {
        if (!res.data || !res.data.ok) { say(res.data && res.data.error ? res.data.error : 'No se pudo verificar ahora.', 'bad'); return; }
        lastRows = batch.map(function (b, i) { return { label: b.label, sha512: b.sha512 || '', result: res.data.results[i] || {} }; });
        renderResults(lastRows);
        var good = lastRows.filter(function (r) { return r.result.found && r.result.valid && r.result.fileMatch !== false; }).length;
        say(good + ' de ' + lastRows.length + ' correctas.', good === lastRows.length ? 'ok' : 'bad');
        csv.disabled = false;
      }, function () { say('Sin conexión con el verificador. Inténtalo de nuevo.', 'bad'); })
      .then(function () { busy = false; update(); });
  });

  csv.addEventListener('click', function () {
    // file names are the user's own but may start like a formula: neutralize = + - @ tab CR (OWASP CSV injection)
    var quote = function (v) { v = String(v == null ? '' : v); return /[",\n;]/.test(v) || /^[=+\-@\t\r]/.test(v) ? '"' + v.replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""') + '"' : v; };
    var lines = [['archivo', 'constancia', 'resultado', 'estado', 'valida', 'archivo_coincide', 'sha512_archivo', 'huella_constancia', 'sello_tiempo_utc', 'verificacion'].join(',')];
    lastRows.forEach(function (row) {
      var r = row.result;
      lines.push([row.label, r.number, verdict(r), r.status || '', r.found ? (r.valid ? 'si' : 'no') : '', row.sha512 ? matchText(r) : '', row.sha512, r.fingerprint || '', r.genTimeUtc || '', r.verifyUrl || ''].map(quote).join(','));
    });
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), link = el('a', { href: URL.createObjectURL(blob), download: 'verificacion-constancias.csv' });
    document.body.appendChild(link); link.click(); link.remove(); setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
  });

  clear.addEventListener('click', function () { files = []; lastRows = []; numbers.value = ''; results.textContent = ''; csv.disabled = true; renderList(); say(''); update(); });
  numbers.addEventListener('input', function () { lastRows = []; update(); });
  input.addEventListener('change', function () { addFiles(input.files); input.value = ''; });
  drop.addEventListener('click', function (e) { if (e.target !== input) input.click(); });
  drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
  drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
  update();
})();
