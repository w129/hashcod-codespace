// «Constancia PSOT» del MCSI (first-screen-branched-menu-build/code-editor/psot/psot.mjs): las reglas de los códigos son las de
// constanciaValidateCodes() (constancia-lib.php), el cuerpo es el de POST /api/constancia/seal y el Code 128 de la vista previa se
// lee de verdad con zbarimg (si está instalado).
//   node tests/test_mcsi_psot.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codeError, codesPayload, catalogSource, fitToKind, sourceText, code128, sha512Hex, psotDefaults, checkForm, sealPayload, serverFieldErrors, PSOT_EMPTY } from '../first-screen-branched-menu-build/code-editor/psot/psot.mjs';

// 1) reglas de los códigos (las mismas que el servidor)
assert.equal(codeError('barcode', 'OCG-2026-000123'), '');
assert.equal(codeError('barcode', 'x'.repeat(49)), 'barcode');
assert.equal(codeError('barcode', 'ñandú'), 'barcode');
assert.equal(codeError('qr', 'https://hashcodcodespace.dev/verify/HC-2026-000001'), '');
assert.equal(codeError('qr', 'é'.repeat(600)), '', '600 puntos de código, no bytes');
assert.equal(codeError('qr', 'é'.repeat(601)), 'qr');
assert.equal(codeError('qr', 'a\tb'), 'qr');
assert.equal(codeError('text', Array(13).fill('l').join('\n')), '');
assert.equal(codeError('text', Array(14).fill('l').join('\n')), 'text');
assert.equal(codeError('text', 'ok', 'e'.repeat(61)), 'label_too_long');
assert.equal(codeError('nfc', 'x'), 'kind');
assert.equal(codeError('qr', '   '), '', 'vacío no es error: no se envía');
assert.deepEqual(codesPayload([{ kind: 'qr', label: ' Lote ', value: 'v' }, { kind: 'text', label: '', value: '  ' }]), [{ kind: 'qr', label: 'Lote', value: 'v', source: { origin: 'manual' } }]);

// «Del catálogo»: la procedencia que guarda el certificado, el texto que la muestra y el ajuste del valor a cada código.
const uuid = { id: 'uuid4', label: 'UUID v4', std: 'RFC 4122' };
assert.deepEqual(catalogSource(uuid), { origin: 'catalogo', type: 'UUID v4', std: 'RFC 4122' });
assert.deepEqual(catalogSource({ label: 'x'.repeat(90) }), { origin: 'catalogo', type: 'x'.repeat(80) });
assert.equal(sourceText(catalogSource(uuid)), 'Catálogo OpencriptG · UUID v4 · RFC 4122');
assert.equal(sourceText({ origin: 'manual' }), '');
assert.equal(sourceText(undefined), '');
assert.deepEqual(codesPayload([{ kind: 'barcode', label: '', value: 'ABC', source: catalogSource(uuid) }]), [{ kind: 'barcode', value: 'ABC', source: { origin: 'catalogo', type: 'UUID v4', std: 'RFC 4122' } }]);
assert.deepEqual(fitToKind('barcode', ' añb-12 '), { value: 'ab-12', cut: true });
assert.deepEqual(fitToKind('barcode', 'Z'.repeat(60)), { value: 'Z'.repeat(48), cut: true });
assert.deepEqual(fitToKind('barcode', 'OK-1'), { value: 'OK-1', cut: false });
assert.equal(fitToKind('qr', 'é'.repeat(700)).value.length, 600);
const lines = Array.from({ length: 20 }, (_, i) => `L${i}`).join('\n');
assert.equal(fitToKind('text', lines).value.split('\n').length, 13);
assert.equal([...fitToKind('text', 'ñ'.repeat(500)).value].length, 400);

// Los 10 100 tipos del Catálogo de OpencriptG, con su propio motor (los mismos archivos que empaqueta el MCSI): cada valor ajustado
// a cada código pasa las reglas del servidor; solo un tipo sin ASCII (emoji) queda vacío en Code 128, y la ventana lo avisa.
globalThis.window = globalThis;
await import('../opencriptg-web/web/ocg/catalog.js');
await import('../opencriptg-web/web/ocg/generators.js');
let generated = 0;
const emptyBarcode = [];
for (const cat of window.OCG_CATALOG) for (const t of cat.types) {
  const v = String(await window.OCG_GEN.generate(t.id, 32, {}));
  generated++;
  for (const k of ['barcode', 'qr', 'text']) {
    const f = fitToKind(k, v).value;
    assert.equal(codeError(k, f), '', `${t.id} en ${k}`);
    if (!f.trim()) { assert.equal(k, 'barcode', `${t.id} vacío en ${k}`); emptyBarcode.push(t.id); }
  }
}
assert.equal(generated, 10100);
assert.deepEqual(emptyBarcode, ['random_emoji']);

// 2) Code 128: juegos B y C, dígito de control y parada (la misma tabla que opencriptg-web/internal/label/code128.go)
assert.equal(code128(''), null);
assert.equal(code128('ñ'), null);
const w = code128('OCG-2026-000123');
assert.equal(w.reduce((a, b) => a + b, 0) % 11, 2, 'símbolos de 11 módulos más la parada de 13');
assert.deepEqual(code128('12').slice(0, 6), [2, 1, 1, 2, 1, 4], 'con menos de 4 dígitos empieza en el juego B (211214)');
assert.deepEqual(code128('1234').slice(0, 6), [2, 1, 1, 2, 3, 2], 'con 4 dígitos o más empieza en el juego C (211232)');
assert.deepEqual(code128('1234').slice(-7), [2, 3, 3, 1, 1, 1, 2], 'termina con la parada (2331112)');

let zbar = false;
try { execFileSync('zbarimg', ['--version'], { stdio: 'ignore' }); zbar = true; } catch { /* sin zbarimg: se salta la lectura */ }
if (zbar) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcsi-psot-'));
  for (const text of ['OCG-2026-000123', 'HC-2026-000042', '12345678', 'Lote A7 · x'.replace('·', '-'), 'abc123456789xyz', '~!@#$%^&*()_+{}|:"<>?']) {
    const bars = code128(text), unit = 3, quiet = 12, height = 60;
    const cols = (bars.reduce((a, b) => a + b, 0) + 2 * quiet) * unit;
    const row = [];
    for (let i = 0; i < quiet * unit; i++) row.push(0);
    bars.forEach((m, i) => { for (let k = 0; k < m * unit; k++) row.push(i % 2 === 0 ? 1 : 0); });
    for (let i = 0; i < quiet * unit; i++) row.push(0);
    const file = path.join(tmp, 'c.pbm');
    fs.writeFileSync(file, `P1\n${cols} ${height}\n` + Array(height).fill(row.join(' ')).join('\n') + '\n');
    const out = execFileSync('zbarimg', ['-q', '--raw', '-Sdisable', '-Scode128.enable', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\n$/, '');
    assert.equal(out, text, `zbarimg lee el Code 128 de «${text}»`);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 3) huella del documento: SHA-512 de los bytes UTF-8
assert.equal(await sha512Hex('abc'), 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f');

// 4) campos que salen del documento
assert.deepEqual(psotDefaults('a/mi-skill.md', '---\nName: Instalación rápida\ndescription: Instala la herramienta.\nversion: 2.1\n---\n# Otro\n'), { assetName: 'Instalación rápida', description: 'Instala la herramienta.', version: '2.1' });
assert.deepEqual(psotDefaults('notas.md', '# Título del documento\n\ntexto'), { assetName: 'Título del documento', description: '', version: '1' });
assert.deepEqual(psotDefaults('carpeta/notas.md', 'texto'), { assetName: 'notas', description: '', version: '1' });

// 5) formulario y cuerpo
const f = { ...PSOT_EMPTY, ownerEmail: ' cliente@acme.example ', holderName: 'Acme SRL', assetName: 'Skill', declaration: true };
assert.deepEqual(checkForm(f, { digest: 'a'.repeat(128), codes: [] }), {});
const bad = checkForm({ ...PSOT_EMPTY, version: '' }, { digest: '', codes: [{ kind: 'barcode', label: '', value: 'ñ' }] });
assert.deepEqual(Object.keys(bad).sort(), ['asset', 'assetName', 'codes', 'declaration', 'holderName', 'ownerEmail', 'version']);
assert.match(bad.codes, /^Código 1: El Code 128/);
const body = sealPayload(f, 'b'.repeat(128), [{ kind: 'text', label: '', value: 'sha256: x' }]);
assert.equal(body.ownerEmail, 'cliente@acme.example');
assert.equal(body.digest, 'b'.repeat(128));
assert.equal('laboratory' in body, false, 'el MCSI no firma como laboratorio OpencriptG');
assert.deepEqual(body.codes, [{ kind: 'text', value: 'sha256: x', source: { origin: 'manual' } }]);
assert.deepEqual(serverFieldErrors({ codes: '1:barcode', ownerEmail: 'No hay ninguna cuenta con el correo x@y.z.', holderName: 'required' }),
  { codes: 'Código 2: El Code 128 solo admite letras, números y signos ASCII (hasta 48).', ownerEmail: 'No hay ninguna cuenta con el correo x@y.z.', holderName: 'Indica el nombre o la razón social.' });
console.log(`OK mcsi-psot: reglas de códigos, catálogo (${generated} tipos generados y ajustados), Code 128${zbar ? ' (leído con zbarimg)' : ' (zbarimg no instalado: lectura saltada)'}, huella, campos y cuerpo de /seal`);
