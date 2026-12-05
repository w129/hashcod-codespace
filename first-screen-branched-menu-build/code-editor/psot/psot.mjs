// «Constancia PSOT» del MCSI (docs/CODE_EDITOR.md): lo que no es pantalla. Emite el mismo certificado que OpencriptG › PSOT
// (POST /api/constancia/seal, solo con la sesión del administrador): los mismos campos y los mismos códigos, con las mismas reglas
// que constanciaValidateCodes() de constancia-lib.php, para avisar antes de enviar. El activo es el documento abierto: su SHA-512 se
// calcula aquí y el texto nunca se sube. Sin dependencias: lo prueba tests/test_mcsi_psot.mjs.
import { splitFrontMatter } from '../skill-export.mjs';

export const PSOT_MAX = 6;
export const PSOT_KINDS = {
  qr: { name: 'Código QR', short: 'QR', max: 600, hint: 'Texto o enlace, hasta 600 caracteres' },
  text: { name: 'Código de texto', short: 'Texto', max: 400, hint: 'Hasta 400 caracteres en 13 líneas' },
  barcode: { name: 'Código de barras', short: 'Code 128', max: 48, hint: 'Code 128: letras, números y signos ASCII, hasta 48' },
};
export const PSOT_CODE_ERR = {
  barcode: 'El Code 128 solo admite letras, números y signos ASCII (hasta 48).', qr: 'El QR admite hasta 600 caracteres.',
  text: 'El código de texto admite hasta 400 caracteres y 13 líneas.', kind: 'Tipo de código no válido.', label_too_long: 'La etiqueta admite hasta 60 caracteres.',
  too_many: 'Máximo 6 códigos.', encoding: 'Texto no válido.', source: 'Procedencia no válida.', invalid: 'Código no válido.',
};
export const PSOT_FIELD = {
  ownerEmail: 'Escribe el correo de la cuenta destinataria.', holderName: 'Indica el nombre o la razón social.', assetName: 'Indica el nombre del activo.',
  version: 'Indica la versión.', declaration: 'Debes aceptar la declaración de autoría.', asset: 'El documento está vacío: escribe algo antes de emitir.',
  taxId: 'Cédula/RNC no válido.', assetType: 'Tipo no válido.', aiUse: 'Elige el uso de IA.', description: 'La descripción admite hasta 500 caracteres.',
};
export const PSOT_EMPTY = { ownerEmail: '', holderType: 'persona_fisica', holderName: '', taxId: '', assetName: '', assetType: 'skill', version: '1', description: '', visibility: 'public', aiUse: 'none', declaration: false };

const CTRL = /[\x00-\x09\x0b-\x1f\x7f]/;
const len = s => [...s].length; // como mb_strlen: puntos de código

/** El motivo (clave de PSOT_CODE_ERR) por el que el servidor rechazaría este código, o '' si vale. Un valor vacío no es error: no se envía. */
export function codeError(kind, value, label = '') {
  if (!PSOT_KINDS[kind]) return 'kind';
  if (len(String(label).trim()) > 60) return 'label_too_long';
  const v = String(value);
  if (kind === 'barcode') { const t = v.trim(); return t === '' || (t.length <= 48 && /^[\x20-\x7e]+$/.test(t)) ? '' : 'barcode'; }
  if (kind === 'qr') { const t = v.replace(/\r\n/g, '\n').trim(); return t === '' || (len(t) <= 600 && !CTRL.test(t)) ? '' : 'qr'; }
  const t = v.replace(/\r\n?/g, '\n').trim();
  return t === '' || (len(t) <= 400 && !CTRL.test(t) && (t.match(/\n/g) || []).length <= 12) ? '' : 'text';
}

// De dónde salió cada valor, como en OpencriptG › PSOT (credentialSubject.codes[].source): se imprime en el certificado.
export const PSOT_ORIGIN = { catalogo: 'Catálogo OpencriptG', manual: 'Escrito a mano' };
export const sourceText = src => (src && src.origin !== 'manual' ? [PSOT_ORIGIN[src.origin], src.type, src.std].filter(Boolean).join(' · ') : '');

/** La procedencia de un valor generado con el Catálogo de OpencriptG (las mismas claves y límites que constanciaCodeSource()). */
export function catalogSource(item) {
  return { origin: 'catalogo', type: String(item.label).slice(0, 80), ...(item.std ? { std: String(item.std).slice(0, 80) } : {}) };
}

/** Ajusta un valor del catálogo al código que lo recibe, como OpencriptG: Code 128 solo ASCII y 48; QR 600; texto 400 y 13 líneas. */
export function fitToKind(kind, value) {
  const v = String(value);
  let out = v;
  if (kind === 'barcode') out = v.replace(/[^\x20-\x7e]/g, '').trim().slice(0, 48);
  else if (kind === 'qr') out = [...v].slice(0, 600).join('');
  else out = [...v.split('\n').slice(0, 13).join('\n')].slice(0, 400).join('');
  return { value: out, cut: out !== v };
}

/** Lo que se envía de cada código (los vacíos se quedan fuera), con su procedencia: del catálogo o escrito a mano. */
export function codesPayload(codes) {
  return codes.filter(c => String(c.value).trim()).map(c => ({ kind: c.kind, ...(c.label.trim() ? { label: c.label.trim() } : {}), value: c.value, source: c.source || { origin: 'manual' } }));
}

// Code 128 (ISO/IEC 15417) para la vista previa: la misma tabla y la misma elección de juegos (C en tramos de dígitos, B en el resto)
// que el motor Go de OpencriptG (opencriptg-web/internal/label/code128.go). El PDF lo dibuja el servidor; esto es solo la vista previa.
const C128 = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121',
  '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421',
  '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212',
  '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131',
  '311141', '411131', '211412', '211214', '211232', '2331112'];

/** Anchos barra/espacio en módulos (empieza con barra), o null si el texto no cabe en Code 128. */
export function code128(text) {
  const s = String(text);
  if (!s || s.length > 48 || !/^[\x20-\x7e]+$/.test(s)) return null;
  const run = i => { let n = 0; while (i + n < s.length && s[i + n] >= '0' && s[i + n] <= '9') n++; return n; };
  const values = [];
  let set, i = 0;
  if (run(0) >= 4) { values.push(105); set = 'C'; } else { values.push(104); set = 'B'; }
  while (i < s.length) {
    const d = run(i);
    if (set === 'C') {
      if (d >= 2) { values.push(Number(s.slice(i, i + 2))); i += 2; continue; }
      values.push(100); set = 'B'; continue;
    }
    if ((d >= 4 && i + d === s.length) || d >= 6) {
      if (d % 2 === 1) { values.push(s.charCodeAt(i) - 32); i++; }
      values.push(99); set = 'C'; continue;
    }
    values.push(s.charCodeAt(i) - 32); i++;
  }
  values.push(values.reduce((sum, v, k) => sum + (k ? k * v : v), 0) % 103);
  return [...values.map(v => C128[v]), C128[106]].join('').split('').map(Number);
}

/** SHA-512 en hexadecimal de los bytes UTF-8 del documento (lo único que viaja del activo). */
export async function sha512Hex(text) {
  const d = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('');
}

/** Los campos del activo que se pueden sacar del documento: el nombre de la cabecera (Name/title), el primer título o el archivo; la descripción de la cabecera. */
export function psotDefaults(fileName, doc) {
  const { fields, body } = splitFrontMatter(doc);
  const get = k => fields.find(f => f.key.toLowerCase() === k)?.value?.trim() || '';
  const h1 = /^#[ \t]+(.+?)[ \t#]*$/m.exec(body)?.[1] || '';
  const assetName = (get('name') || get('title') || h1 || String(fileName).split('/').pop().replace(/\.[^.]*$/, '')).slice(0, 200);
  const description = get('description').replace(/\s+/g, ' ').slice(0, 500);
  return { assetName, description, version: get('version').slice(0, 60) || '1' };
}

/** Comprueba el formulario como lo hará el servidor. Devuelve { campo: mensaje } (vacío si se puede enviar). */
export function checkForm(f, { digest, codes }) {
  const e = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.ownerEmail.trim())) e.ownerEmail = PSOT_FIELD.ownerEmail;
  if (f.holderName.trim().length < 2) e.holderName = PSOT_FIELD.holderName;
  if (!f.assetName.trim()) e.assetName = PSOT_FIELD.assetName;
  if (!f.version.trim()) e.version = PSOT_FIELD.version;
  if (len(f.description) > 500) e.description = PSOT_FIELD.description;
  if (!f.declaration) e.declaration = PSOT_FIELD.declaration;
  if (!digest) e.asset = PSOT_FIELD.asset;
  const bad = codes.findIndex(c => codeError(c.kind, c.value, c.label));
  if (bad >= 0) e.codes = `Código ${bad + 1}: ${PSOT_CODE_ERR[codeError(codes[bad].kind, codes[bad].value, codes[bad].label)]}`;
  return e;
}

/** El cuerpo de POST /api/constancia/seal: los campos, la huella del documento y los códigos (sin «laboratory»: no sale de OpencriptG). */
export function sealPayload(f, digest, codes) {
  return { ...f, ownerEmail: f.ownerEmail.trim(), holderName: f.holderName.trim(), assetName: f.assetName.trim(), version: f.version.trim(), license: '', digest, codes: codesPayload(codes) };
}

/** Los errores por campo que devuelve el servidor, en español. */
export function serverFieldErrors(fields) {
  const fe = {};
  for (const [k, v] of Object.entries(fields || {})) {
    if (k === 'codes') {
      const [idx, why] = String(v).includes(':') ? String(v).split(':') : ['', String(v)];
      fe.codes = (idx !== '' ? `Código ${Number(idx) + 1}: ` : '') + (PSOT_CODE_ERR[why] || 'no válido.');
    } else if (k === 'digest' || k === 'manifest') fe.asset = 'La huella del documento no es válida: vuelve a abrir la ventana.';
    else fe[k] = typeof v === 'string' && v && !/^[a-z_]+$/.test(v) ? v : PSOT_FIELD[k] || 'Revisa este campo.';
  }
  return fe;
}
