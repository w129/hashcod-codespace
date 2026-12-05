// Sello happier-e2ee de gitdock, en el navegador (docs/GITDOCK.md): el cuerpo de un recurso privado o sensible se cifra AQUÍ con una
// frase que solo sabe la persona; a Hashcod solo llega el sobre. Mismo formato que HappierCrypto.java de gitdock
// (services/java-audit): PBKDF2-HMAC-SHA256 → clave AES-256, AES-GCM con etiqueta de 128 bits, sal de 16 bytes y nonce de 12,
// todo en Base64 dentro de un bloque ```happier-e2ee con el JSON del sobre. Así gitdock (audit.jar unseal) abre lo que se selló
// aquí y al revés. Sellamos con 600 000 iteraciones (lo que recomienda OWASP para PBKDF2-SHA256); el sobre dice cuántas usó, y
// al abrir se aceptan de 1 a 1 000 000, como en gitdock.
const FENCE = '```happier-e2ee';
const BLOCK_RE = /```happier-e2ee[ \t]*\r?\n([\s\S]*?)\r?\n```/g;
export const SEAL_ITERATIONS = 600000;

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('Este navegador no puede cifrar (falta Web Crypto). Abre Hashcod por HTTPS en un navegador actual.');
  return s;
};
const b64 = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (text, field) => {
  if (typeof text !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Error(`El sobre está dañado (${field} no es Base64).`);
  const s = atob(text); const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};

async function deriveKey(passphrase, salt, iterations, usage) {
  const base = await subtle().importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

export function isSealed(text) { return typeof text === 'string' && text.includes(FENCE); }

/** Cifra el texto y devuelve el bloque ```happier-e2ee listo para ser el cuerpo del recurso. */
export async function sealText(plaintext, passphrase, { iterations = SEAL_ITERATIONS } = {}) {
  if (!passphrase || passphrase.length < 8) throw new Error('La frase del sello necesita al menos 8 caracteres.');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations, 'encrypt');
  const lf = String(plaintext).replace(/\r\n?/g, '\n');
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, new TextEncoder().encode(lf)));
  // el orden de los campos es el de HappierCrypto.encryptToEnvelope
  const envelope = { alg: 'AES-256-GCM', kdf: 'PBKDF2WithHmacSHA256', iterations, salt: b64(salt), iv: b64(iv), tag_bits: 128, ciphertext: b64(ct) };
  return `${FENCE}\n${JSON.stringify(envelope)}\n\`\`\``;
}

async function openEnvelope(json, passphrase) {
  let env;
  try { env = JSON.parse(json); } catch { throw new Error('El sobre está dañado (su JSON no se puede leer).'); }
  if (!env || typeof env !== 'object') throw new Error('El sobre está dañado.');
  if (env.alg !== 'AES-256-GCM' || env.kdf !== 'PBKDF2WithHmacSHA256') throw new Error('Este sobre usa un cifrado que GitDock no conoce.');
  const it = env.iterations, tag = env.tag_bits ?? 128;
  if (!Number.isInteger(it) || it < 1 || it > 1000000) throw new Error('El sobre está dañado (iteraciones no válidas).');
  if (tag !== 128) throw new Error('El sobre está dañado (etiqueta GCM no válida).');
  const salt = unb64(env.salt, 'salt'), iv = unb64(env.iv, 'iv'), ct = unb64(env.ciphertext, 'ciphertext');
  if (salt.length !== 16 || iv.length !== 12 || ct.length < 16) throw new Error('El sobre está dañado (tamaños no válidos).');
  const key = await deriveKey(passphrase, salt, it, 'decrypt');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await subtle().decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, ct));
  } catch {
    throw new Error('La frase no abre este sello (o el sobre fue alterado).');
  }
}

/** Abre cada bloque ```happier-e2ee del texto con la frase y lo cambia por su contenido. Nada sale del navegador. */
export async function unsealText(text, passphrase) {
  if (!isSealed(text)) return String(text);
  if (!passphrase) throw new Error('Escribe la frase del sello.');
  const parts = []; let last = 0;
  for (const m of String(text).matchAll(BLOCK_RE)) {
    parts.push(text.slice(last, m.index), await openEnvelope(m[1], passphrase));
    last = m.index + m[0].length;
  }
  if (!parts.length) throw new Error('El bloque happier-e2ee está incompleto.');
  parts.push(text.slice(last));
  return parts.join('');
}
