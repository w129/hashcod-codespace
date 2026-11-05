/* /verificar-manifiesto: checks a Hashcod content credential in the browser. Accepts the constancia PDF (its embedded
   HC-….content-credential.json is extracted here) or the .json itself, verifies the eddsa-jcs-2022 signature against the
   issuer's /.well-known/did.json, and, if the original file is given, compares its SHA-512 (computed here, never uploaded).
   Same algorithms as sdk/js (JCS RFC 8785, base58btc Multikey, Ed25519); Ed25519 uses WebCrypto when the browser has it
   and a BigInt implementation (RFC 8032, verify only) otherwise. No framework: the page runs under a strict CSP.
   The core (no DOM) is exported for tests under Node. Needs sha512-stream.js (HashcodSha512) for the original file. */
(function (root, factory) {
  var core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  else { root.HashcodManifest = core; if (typeof document !== 'undefined') core.mount(document); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var subtle = (typeof crypto !== 'undefined' && crypto.subtle) || null;
  var ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  var SOURCE = {
    digitalCreation: { short: 'Creado por una persona', long: 'Creado por una persona con herramientas digitales, sin IA generativa.', key: 'none' },
    compositeWithTrainedAlgorithmicMedia: { short: 'Asistido por IA', long: 'Obra humana que incorpora contenido generado por IA (asistido).', key: 'assisted' },
    trainedAlgorithmicMedia: { short: 'Generado por IA', long: 'Generado por un modelo de IA a partir de un prompt.', key: 'generated' }
  };

  /* ---------- canonical JSON, encodings, hashes ---------- */
  function jcs(v) {
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'number') { if (!Number.isSafeInteger(v)) throw new TypeError('jcs'); return String(v); }
    if (Array.isArray(v)) return '[' + v.map(jcs).join(',') + ']';
    if (typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + jcs(v[k]); }).join(',') + '}';
    throw new TypeError('jcs');
  }
  function b58(text) {
    var bytes = [], i, j, carry;
    for (i = 0; i < text.length; i++) {
      carry = ALPHABET.indexOf(text[i]); if (carry < 0) return null;
      for (j = 0; j < bytes.length; j++) { carry += bytes[j] * 58; bytes[j] = carry & 0xff; carry >>= 8; }
      while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
    }
    for (i = 0; i < text.length && text[i] === '1'; i++) bytes.push(0);
    return new Uint8Array(bytes.reverse());
  }
  function multikey(mb) {
    if (typeof mb !== 'string' || mb[0] !== 'z') return null;
    var raw = b58(mb.slice(1));
    return raw && raw.length === 34 && raw[0] === 0xed && raw[1] === 0x01 ? raw.slice(2) : null;
  }
  var utf8 = function (s) { return new TextEncoder().encode(s); };
  function concat(a, b) { var out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; }
  function digest(alg, bytes) { return subtle.digest(alg, bytes).then(function (d) { return new Uint8Array(d); }); }
  function hex(bytes) { return Array.prototype.map.call(bytes, function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }

  /* ---------- Ed25519 verify (RFC 8032), BigInt fallback ---------- */
  var P = (BigInt(1) << BigInt(255)) - BigInt(19), L = (BigInt(1) << BigInt(252)) + BigInt('27742317777372353535851937790883648493');
  function mod(a) { a %= P; return a < BigInt(0) ? a + P : a; }
  function pow(b, e) { var r = BigInt(1); b = mod(b); while (e > BigInt(0)) { if (e & BigInt(1)) r = r * b % P; b = b * b % P; e >>= BigInt(1); } return r; }
  var D = mod(BigInt(-121665) * pow(BigInt(121666), P - BigInt(2))), SQRT_M1 = pow(BigInt(2), (P - BigInt(1)) / BigInt(4));
  function add(p, q) {
    var A = mod((p[1] - p[0]) * (q[1] - q[0])), B = mod((p[1] + p[0]) * (q[1] + q[0])), C = mod(p[3] * BigInt(2) * D * q[3]), Dd = mod(p[2] * BigInt(2) * q[2]);
    var E = B - A, F = Dd - C, G = Dd + C, H = B + A;
    return [mod(E * F), mod(G * H), mod(F * G), mod(E * H)];
  }
  function mul(s, p) { var q = [BigInt(0), BigInt(1), BigInt(1), BigInt(0)]; while (s > BigInt(0)) { if (s & BigInt(1)) q = add(q, p); p = add(p, p); s >>= BigInt(1); } return q; }
  function le(bytes) { var n = BigInt(0); for (var i = bytes.length - 1; i >= 0; i--) n = (n << BigInt(8)) + BigInt(bytes[i]); return n; }
  function decode(b) {
    var y = le(b), sign = y >> BigInt(255); y &= (BigInt(1) << BigInt(255)) - BigInt(1);
    if (y >= P) return null;
    var x2 = mod((y * y - BigInt(1)) * pow(D * y * y + BigInt(1), P - BigInt(2))), x = pow(x2, (P + BigInt(3)) / BigInt(8));
    if (mod(x * x - x2) !== BigInt(0)) x = mod(x * SQRT_M1);
    if (mod(x * x - x2) !== BigInt(0) || (x === BigInt(0) && sign)) return null;
    if ((x & BigInt(1)) !== sign) x = P - x;
    return [x, y, BigInt(1), mod(x * y)];
  }
  function encode(p) {
    var zi = pow(p[2], P - BigInt(2)), x = mod(p[0] * zi), y = mod(p[1] * zi), n = y | ((x & BigInt(1)) << BigInt(255)), out = new Uint8Array(32);
    for (var i = 0; i < 32; i++) { out[i] = Number(n & BigInt(255)); n >>= BigInt(8); }
    return out;
  }
  var BASE = null;
  function ed25519Fallback(pub, msg, sig) {
    if (!BASE) { var by = mod(BigInt(4) * pow(BigInt(5), P - BigInt(2))), bb = new Uint8Array(32), n = by; for (var i = 0; i < 32; i++) { bb[i] = Number(n & BigInt(255)); n >>= BigInt(8); } BASE = decode(bb); }
    var a = decode(pub), r = decode(sig.slice(0, 32)), s = le(sig.slice(32));
    if (!a || !r || s >= L) return Promise.resolve(false);
    return digest('SHA-512', concat(concat(sig.slice(0, 32), pub), msg)).then(function (h) {
      var k = le(h) % L, ka = mul(k, a), check = encode(add(mul(s, BASE), [P - ka[0], ka[1], ka[2], P - ka[3]])), want = sig.slice(0, 32);
      for (var i = 0; i < 32; i++) if (check[i] !== want[i]) return false;
      return true;
    });
  }
  function ed25519(pub, msg, sig) {
    if (!subtle) return Promise.reject(new Error('crypto'));
    return subtle.importKey('raw', pub, { name: 'Ed25519' }, false, ['verify'])
      .then(function (key) { return subtle.verify({ name: 'Ed25519' }, key, sig, msg); })
      .catch(function () { return ed25519Fallback(pub, msg, sig); });
  }

  /** {ok, reason} for an eddsa-jcs-2022 credential against a DID document. */
  function verifyCredential(cred, did) {
    var proof = cred && cred.proof;
    if (!proof || proof.type !== 'DataIntegrityProof' || proof.cryptosuite !== 'eddsa-jcs-2022') return Promise.resolve({ ok: false, reason: 'proof' });
    var vm = String(proof.verificationMethod || ''), key = null;
    if (did && vm.split('#')[0] === did.id) (did.verificationMethod || []).forEach(function (m) { if (m && m.id === vm) key = multikey(m.publicKeyMultibase); });
    if (!key) return Promise.resolve({ ok: false, reason: 'key_not_in_did' });
    var pv = String(proof.proofValue || ''), sig = pv[0] === 'z' ? b58(pv.slice(1)) : null;
    if (!sig || sig.length !== 64) return Promise.resolve({ ok: false, reason: 'bad_signature_encoding' });
    var doc = {}; Object.keys(cred).forEach(function (k) { if (k !== 'proof') doc[k] = cred[k]; });
    var config = { '@context': doc['@context'], type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022', created: String(proof.created || ''), verificationMethod: vm, proofPurpose: 'assertionMethod' };
    return Promise.all([digest('SHA-256', utf8(jcs(config))), digest('SHA-256', utf8(jcs(doc)))])
      .then(function (h) { return ed25519(key, concat(h[0], h[1]), sig); })
      .then(function (ok) { return { ok: ok, reason: ok ? 'ok' : 'signature_mismatch' }; });
  }

  /* ---------- PDF: find the embedded content credential ---------- */
  function latin1(bytes) { var out = '', step = 0x8000; for (var i = 0; i < bytes.length; i += step) out += String.fromCharCode.apply(null, bytes.subarray(i, i + step)); return out; }
  function inflate(bytes) {
    if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('inflate'));
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  /** Every /EmbeddedFile stream of a PDF, decoded (raw or FlateDecode). */
  function embeddedFiles(bytes) {
    var text = latin1(bytes), found = [], re = /(\d+)\s+0\s+obj\s*<<([\s\S]*?)>>\s*stream\r?\n/g, m;
    while ((m = re.exec(text))) {
      var dict = m[2]; if (!/\/Type\s*\/EmbeddedFile\b/.test(dict)) continue;
      var start = m.index + m[0].length, len = /\/Length\s+(\d+)(\s+\d+\s+R)?/.exec(dict), size = null;
      if (len && !len[2]) size = +len[1];
      else if (len) { var ind = new RegExp('(?:^|[^0-9])' + len[1] + '\\s+0\\s+obj\\s*(\\d+)').exec(text); if (ind) size = +ind[1]; }
      if (size === null) { var end = text.indexOf('endstream', start); size = end < 0 ? 0 : end - start; while (size > 0 && /[\r\n]/.test(text[start + size - 1])) size--; }
      var data = bytes.slice(start, start + size);
      found.push(/\/Filter\s*\/FlateDecode/.test(dict) ? inflate(data).catch(function () { return null; }) : Promise.resolve(data));
    }
    return Promise.all(found).then(function (list) { return list.filter(Boolean); });
  }
  function isContentCredential(x) { return x && Array.isArray(x.type) && x.type.indexOf('HashcodContentCredential') >= 0 && x.credentialSubject && x.proof; }
  /** Reads a dropped file (PDF or JSON) and returns {credential, from: 'pdf'|'json'} or throws an Error with a Spanish message. */
  function readManifest(bytes) {
    var head = latin1(bytes.subarray(0, 5));
    if (head === '%PDF-') {
      return embeddedFiles(bytes).then(function (files) {
        for (var i = 0; i < files.length; i++) {
          try { var j = JSON.parse(new TextDecoder().decode(files[i])); if (isContentCredential(j)) return { credential: j, from: 'pdf' }; } catch (e) { /* not JSON: the .cod */ }
        }
        throw new Error(files.length ? 'Este PDF no lleva credencial de contenido. Las constancias emitidas antes de que existiera la llevan aparte: descárgala desde su página de verificación.' : 'Este PDF no lleva archivos adjuntos de Hashcod.');
      });
    }
    return Promise.resolve().then(function () {
      var j; try { j = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { throw new Error('No es un PDF de constancia ni un archivo .content-credential.json.'); }
      if (!isContentCredential(j)) throw new Error('El archivo es JSON, pero no es una credencial de contenido de Hashcod.');
      return { credential: j, from: 'json' };
    });
  }
  function sourceOf(url) { var term = String(url || '').split('#')[1] || ''; return SOURCE[term] ? Object.assign({ term: term }, SOURCE[term]) : null; }

  /* ---------- page ---------- */
  function mount(doc) {
    var $ = function (id) { return doc.getElementById(id); };
    var drop = $('cvm-drop'), input = $('cvm-file'), odrop = $('cvm-orig-drop'), oinput = $('cvm-orig'), out = $('cvm-result'), status = $('cvm-status');
    if (!drop) return;
    var state = { manifest: null, fileSha: null, fileName: '', run: 0 };
    function el(tag, attrs, children) {
      var n = doc.createElement(tag);
      Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      [].concat(children == null ? [] : children).forEach(function (c) { n.append(c && c.nodeType ? c : doc.createTextNode(String(c))); });
      return n;
    }
    function say(text, cls) { status.textContent = text; status.className = 'cv-state' + (cls ? ' ' + cls : '') + (text ? '' : ' cvm-hidden'); }
    function wire(zone, field, onFile) {
      zone.addEventListener('click', function () { field.click(); });
      zone.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); field.click(); } });
      zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('over'); });
      zone.addEventListener('dragleave', function () { zone.classList.remove('over'); });
      zone.addEventListener('drop', function (e) { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]); });
      field.addEventListener('change', function () { if (field.files[0]) onFile(field.files[0]); });
    }
    function hashFile(file) {
      var h = window.HashcodSha512.create(), off = 0, chunk = 4 * 1024 * 1024;
      return new Promise(function (resolve, reject) {
        (function next() {
          if (off >= file.size) return resolve(h.hex());
          file.slice(off, off + chunk).arrayBuffer().then(function (b) { h.update(new Uint8Array(b)); off += chunk; setTimeout(next, 0); }, reject);
        })();
      });
    }
    function row(label, main, note) { return el('li', {}, [el('span', {}, label), el('div', {}, [el('b', {}, main)].concat(note ? [el('small', {}, note)] : []))]); }
    function check(ok, text, note) { return el('li', { class: ok === null ? 'na' : ok ? 'ok' : 'bad' }, [el('b', {}, ok === null ? '–' : ok ? '✓' : '✗'), ' ' + text].concat(note ? [el('small', {}, note)] : [])); }

    function render() {
      out.textContent = '';
      var m = state.manifest;
      if (!m) {
        out.append(state.failed
          ? el('div', { class: 'cvm-empty' }, [el('b', {}, 'Elige otro archivo'), el('p', {}, 'Debe ser el PDF de una constancia de Hashcod o su archivo .content-credential.json (se descargan desde la página de verificación de la constancia).')])
          : el('div', { class: 'cvm-empty' }, [el('b', {}, 'Aún no has elegido ningún archivo'), el('p', {}, 'Cuando lo hagas, verás aquí si la firma es válida, cómo se creó el contenido y a qué constancia pertenece.')]));
        return;
      }
      var s = m.credential.credentialSubject || {}, c = s.content || {}, k = s.constancia || {}, act = (s.actions || [])[0] || {}, src = sourceOf(c.digitalSourceType);
      var files = Array.isArray(c.files) ? c.files : [], digests = [(c.digest || {}).value].concat(files.map(function (f) { return (f.digest || {}).value; })).filter(Boolean);
      var match = state.fileSha ? digests.indexOf(state.fileSha) >= 0 : null, matchedFile = state.fileSha ? files.filter(function (f) { return (f.digest || {}).value === state.fileSha; })[0] : null;
      var ok = m.sig.ok && m.issuerOk && match !== false && m.status !== 'revocada';
      say(!m.sig.ok ? 'La firma NO es válida: el manifiesto se modificó o no lo emitió este dominio.' : !m.issuerOk ? 'Firma válida, pero el emisor no es este dominio.'
        : match === false ? 'Firma válida, pero el archivo que elegiste NO es el de esta credencial.' : m.status === 'revocada' ? 'Firma válida' + (match ? ' y el archivo coincide' : '') + ', pero la constancia está REVOCADA.'
        : m.status === null ? 'Firma válida' + (match ? ' y el archivo coincide' : '') + ', pero no se pudo consultar si la constancia sigue vigente. Ábrela para comprobarlo.'
        : 'Credencial de contenido válida' + (match ? ' y el archivo coincide.' : '.'), ok && m.status !== null ? 'ok' : m.status === null && ok ? 'warn' : 'bad');
      var checks = el('ul', { class: 'cv-checks' }, [
        check(m.sig.ok, 'Firma Ed25519 (eddsa-jcs-2022) del emisor', m.sig.ok ? (m.credential.proof || {}).verificationMethod : 'Motivo: ' + m.sig.reason),
        check(m.issuerOk, 'Emitida por este dominio', m.credential.issuer),
        check(match, state.fileSha ? 'El archivo coincide (SHA-512 calculado en tu navegador)' : 'Archivo original: no elegido', state.fileSha ? state.fileName + (matchedFile ? ' · ' + matchedFile.path : '') : 'Opcional: elígelo en el paso 2 para comprobar que es el mismo.'),
        check(m.status === null ? null : m.status === 'vigente', m.status === null ? 'Estado de la constancia: no disponible' : 'Constancia ' + m.status, k.number)
      ]);
      var tool = src && src.key === 'none' ? ['No aplica', 'Sin IA generativa declarada.'] : act.softwareAgent ? [act.softwareAgent, 'Declarada por el titular y firmada.'] : ['No declarada', 'El titular no indicó el modelo o la herramienta.'];
      var when = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(act.when || ''), whenText = when ? when[3] + '/' + when[2] + '/' + when[1] + ' · ' + when[4] + ' UTC' : (act.when || '');
      var card = el('section', { class: 'cv-cc', id: 'cvm-card', 'aria-labelledby': 'cvm-card-title' }, [
        el('div', { class: 'cv-cc-head' }, [el('h2', { id: 'cvm-card-title' }, 'Qué dice la credencial'), el('span', { class: 'cv-cc-chip cv-cc-chip--' + (src ? src.key : 'none') }, src ? src.short : 'Origen desconocido')]),
        el('ol', { class: 'cv-cc-rows' }, [
          row('Origen digital', src ? src.long : 'Término no reconocido', src ? 'Término IPTC ' + src.term : c.digitalSourceType),
          row('Acción', 'Creado', (act.action || '') + ' · ' + whenText),
          row('Herramienta', tool[0], tool[1]),
          row('Contenido', (c.name || 'Sin nombre') + (files.length ? ' · ' + files.length + ' archivos' : ''), (c.type ? c.type + ' · ' : '') + (c.version ? 'v' + c.version + ' · ' : '') + 'SHA-512 ' + String(digests[0] || '').slice(0, 24) + '…'),
          row('Constancia', k.number || '—', 'Huella ' + String(k.fingerprint || '').slice(0, 24) + '…')
        ])
      ]);
      var links = el('p', { class: 'cv-cc-actions' }, []);
      if (/^HC-\d{4}-\d{6}$/.test(k.number || '')) links.append(el('a', { class: 'cv-download', href: '/verify/' + k.number }, 'Abrir la constancia ' + k.number));
      links.append(el('small', {}, 'Leída ' + (m.from === 'pdf' ? 'del PDF de la constancia (adjunto incrustado)' : 'del archivo .content-credential.json') + '. Nada se ha subido.'));
      card.append(links);
      out.append(el('h2', {}, 'Comprobaciones'), checks, card);
    }

    // the constancia's current state (vigente / revocada); one retry when the per-IP limit answers 429
    function publicStatus(number, retries) {
      return fetch('/api/constancia/public/' + number, { credentials: 'omit' }).then(function (r) {
        if (r.status === 429 && retries > 0) {
          var wait = Math.min(5, Math.max(1, Number(r.headers.get('Retry-After')) || 2)) * 1000;
          return new Promise(function (done) { setTimeout(done, wait); }).then(function () { return publicStatus(number, retries - 1); });
        }
        return r.ok ? r.json() : null;
      }).catch(function () { return null; });
    }
    var MAX_INPUT = 60 * 1024 * 1024;   // a constancia PDF is well under 1 MB: bound the in-browser PDF scan
    function load(file) {
      var run = ++state.run;
      if (file.size > MAX_INPUT) { state.manifest = null; state.failed = true; render(); say('Ese archivo es demasiado grande para ser el PDF de una constancia o su manifiesto (máximo 60 MB).', 'bad'); return; }
      say('Leyendo y verificando ' + file.name + '…', '');
      drop.querySelector('.cvm-picked').textContent = file.name;
      file.arrayBuffer().then(function (buf) { return readManifest(new Uint8Array(buf)); }).then(function (m) {
        var number = (m.credential.credentialSubject && m.credential.credentialSubject.constancia || {}).number;
        return Promise.all([
          fetch('/.well-known/did.json', { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error('did'); return r.json(); }),
          /^HC-\d{4}-\d{6}$/.test(number || '') ? publicStatus(number, 1) : null
        ]).then(function (res) {
          return verifyCredential(m.credential, res[0]).then(function (sig) {
            if (run !== state.run) return;
            state.failed = false;
            state.manifest = { credential: m.credential, from: m.from, sig: sig, issuerOk: m.credential.issuer === res[0].id, status: res[1] && res[1].status ? res[1].status : null };
            render();
          });
        });
      }).catch(function (e) {
        if (run !== state.run) return;
        state.manifest = null; state.failed = true; render();
        say(e && e.message && !/^(did|crypto|inflate)$/.test(e.message) ? e.message : 'No se pudo verificar: ' + (e && e.message === 'did' ? 'no se encontró la clave del emisor.' : 'tu navegador no permite esta comprobación.'), 'bad');
      });
    }
    function loadOriginal(file) {
      odrop.querySelector('.cvm-picked').textContent = file.name + ' · calculando SHA-512…';
      hashFile(file).then(function (sha) {
        state.fileSha = sha; state.fileName = file.name;
        odrop.querySelector('.cvm-picked').textContent = file.name + ' · SHA-512 ' + sha.slice(0, 16) + '…';
        if (state.manifest) render();
      });
    }
    wire(drop, input, load);
    wire(odrop, oinput, loadOriginal);
    render();
  }

  return { jcs: jcs, verifyCredential: verifyCredential, readManifest: readManifest, embeddedFiles: embeddedFiles, ed25519Fallback: ed25519Fallback, sourceOf: sourceOf, mount: mount };
});
