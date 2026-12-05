import { ml_kem1024 } from '@noble/post-quantum/ml-kem.js';
import { sha3_256 } from '@noble/hashes/sha3.js';

// Cifrado de la Entrega firmada v2 (docs/SIGNED_INTAKE.md), el mismo en la ventana (IntakeWindow.jsx) y en el panel (admin/IntakeView.jsx).
// ML-KEM-1024 de @noble/post-quantum (MIT) + HKDF-SHA256 y AES-256-GCM de WebCrypto. Formato idéntico al de signed-intake-lib.php
// (intakeEncryptFor) y al cliente Python de tests/test_signed_intake.php:
//   clave AES = HKDF-SHA256(secreto ML-KEM, sal vacía, info "hashcod-intake-v2|aes-256-gcm|" + eid, 32 bytes)
//   datos     = AES-256-GCM(nonce 12, JSON, AAD eid + "|personal")      archivo n = AES-256-GCM(nonce 12, bytes, AAD eid + "|file|" + n)
// El servidor nunca ve la llave privada: solo guarda la pública del administrador y lo cifrado.

const te = new TextEncoder(), td = new TextDecoder();
export const KEY_KIND = 'hashcod-intake-key';

export function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(s, len) {
  const bin = atob(String(s || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  if (len !== undefined && out.length !== len) throw new Error('longitud no válida');
  return out;
}
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
export const sha3Hex = bytes => hex(sha3_256(bytes));
export const sha512Hex = async bytes => hex(new Uint8Array(await crypto.subtle.digest('SHA-512', bytes)));

async function aesKey(sharedSecret, eid) {
  const ikm = await crypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: te.encode(`hashcod-intake-v2|aes-256-gcm|${eid}`) },
    ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key, plain, aad) {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: te.encode(aad) }, key, plain));
  return { nonce, ct };
}
async function open(key, nonce, ct, aad) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: te.encode(aad) }, key, ct));
}

/**
 * Cifra un envío para la llave pública del administrador. personal = { holderType, name, phone, cedula, company?, rnc?, message };
 * files = File[]. Devuelve { envelope (JSON del campo «envelope»), cts: Uint8Array[] (files[], en orden), local: [{ name, size, sha512, ctSha512 }] }.
 */
export async function sealEnvelope({ publicKey, fingerprint, avatar, personal, files, onStep }) {
  const pk = unb64(publicKey, 1568);
  if (sha3Hex(pk) !== fingerprint) throw new Error('La llave del administrador no cuadra con su huella. Recarga la ventana.');
  const eid = b64(crypto.getRandomValues(new Uint8Array(16))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const { cipherText, sharedSecret } = ml_kem1024.encapsulate(pk);
  const key = await aesKey(sharedSecret, eid);
  sharedSecret.fill(0);
  const cts = [], nonces = [], local = [];
  for (let n = 0; n < files.length; n++) {
    onStep?.(n, files.length);
    const plain = new Uint8Array(await files[n].arrayBuffer());
    const { nonce, ct } = await seal(key, plain, `${eid}|file|${n}`);
    local.push({ name: files[n].name, type: files[n].type || '', size: plain.length, sha512: await sha512Hex(plain), ctSha512: await sha512Hex(ct) });
    cts.push(ct); nonces.push(nonce);
  }
  const body = { ...personal, files: local.map(({ name, type, size, sha512 }) => ({ name, type, size, sha512 })) };
  const p = await seal(key, te.encode(JSON.stringify(body)), `${eid}|personal`);
  return {
    envelope: { v: 2, eid, avatar, adminKeySha3: fingerprint, kemCiphertext: b64(cipherText), personal: { nonce: b64(p.nonce), ct: b64(p.ct) }, files: nonces.map(x => ({ nonce: b64(x) })) },
    cts, local,
  };
}

/** La llave de entregas del administrador: se crea en su navegador y se guarda en un archivo. El servidor solo recibe publicKey. */
export function newAdminKey() {
  const { publicKey, secretKey } = ml_kem1024.keygen();
  return { kind: KEY_KIND, v: 1, algorithm: 'ML-KEM-1024', publicKey: b64(publicKey), secretKey: b64(secretKey), fingerprint: sha3Hex(publicKey), createdAt: new Date().toISOString() };
}

/** Lee un archivo de llave (.json) y comprueba que la privada y la pública son pareja. Devuelve { publicKey, secretKey (bytes), fingerprint }. */
export function parseAdminKey(text) {
  let k;
  try { k = JSON.parse(text); } catch { throw new Error('El archivo no es una llave de entregas (.json).'); }
  if (k?.kind !== KEY_KIND || k.algorithm !== 'ML-KEM-1024') throw new Error('El archivo no es una llave de entregas de Hashcod.');
  let pk, sk;
  try { pk = unb64(k.publicKey, 1568); sk = unb64(k.secretKey, 3168); } catch { throw new Error('La llave está dañada.'); }
  // la pareja se prueba de verdad: encapsular con la pública y abrir con la privada
  const t = ml_kem1024.encapsulate(pk);
  const back = ml_kem1024.decapsulate(t.cipherText, sk);
  if (back.length !== t.sharedSecret.length || back.some((b, i) => b !== t.sharedSecret[i])) throw new Error('La llave privada no corresponde a su llave pública.');
  return { publicKey: k.publicKey, secretKey: sk, fingerprint: sha3Hex(pk), createdAt: k.createdAt || '' };
}

/** Abre los datos de un envío con la llave privada. Devuelve { personal, key } (key sirve para abrir sus archivos). */
export async function openPersonal(secretKey, { eid, kemCiphertext, nonce, ct }) {
  const ss = ml_kem1024.decapsulate(unb64(kemCiphertext, 1568), secretKey);
  const key = await aesKey(ss, eid);
  ss.fill(0);
  try { return { key, personal: JSON.parse(td.decode(await open(key, unb64(nonce, 12), unb64(ct), `${eid}|personal`))) }; }
  catch { throw new Error('Esta llave no abre el envío: se cifró para otra llave.'); }
}

/** Abre el archivo n y comprueba su SHA-512 con el que el remitente puso en sus datos cifrados. */
export async function openFile(key, eid, n, nonceB64, ct, sha512) {
  let plain;
  try { plain = await open(key, unb64(nonceB64, 12), ct, `${eid}|file|${n}`); } catch { throw new Error('El archivo no se pudo descifrar: está alterado.'); }
  if (sha512 && (await sha512Hex(plain)) !== sha512) throw new Error('El archivo no cuadra con la huella que puso el remitente.');
  return plain;
}

export function saveBlob(bytes, name, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
