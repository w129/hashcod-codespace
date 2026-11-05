'use strict';
/**
 * hashcod-constancia: verify Hashcod constancias and webhooks without the platform. No dependencies (Node >= 18).
 *  - verifyCredential(credential, didDocument): eddsa-jcs-2022 (Ed25519 over JCS, RFC 8785) against the issuer's did.json
 *  - fingerprint(credential): SHA-512 of the JCS bytes (the constancia's fingerprint)
 *  - verifyWebhook({ secret, body, timestamp, signature }): HMAC-SHA256 over "timestamp.body", constant time, 5 min window
 *  - verifyConstancia(number, { base }): downloads the JSON-LD and did.json over HTTPS and runs the checks above
 */
const crypto = require('node:crypto');

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** JSON Canonicalization Scheme (RFC 8785). Constancias contain only strings, integers, booleans and null. */
function jcs(value) {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new TypeError('JCS: only integers appear in constancias');
    return String(value);
  }
  if (Array.isArray(value)) return '[' + value.map(jcs).join(',') + ']';
  if (typeof value === 'object') {
    // default string sort compares UTF-16 code units, exactly what RFC 8785 asks for
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + jcs(value[k])).join(',') + '}';
  }
  throw new TypeError('JCS: unsupported value');
}

function base58Decode(text) {
  const bytes = [];
  for (const ch of text) {
    let carry = ALPHABET.indexOf(ch);
    if (carry < 0) return null;
    for (let i = 0; i < bytes.length; i++) { carry += bytes[i] * 58; bytes[i] = carry & 0xff; carry >>= 8; }
    while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  for (const ch of text) { if (ch !== '1') break; bytes.push(0); }
  return Buffer.from(bytes.reverse());
}

/** Raw 32-byte Ed25519 key from a Multikey ("z" + base58btc(0xed 0x01 + key)), or null. */
function publicKeyFromMultikey(multibase) {
  if (typeof multibase !== 'string' || multibase[0] !== 'z') return null;
  const raw = base58Decode(multibase.slice(1));
  return raw && raw.length === 34 && raw[0] === 0xed && raw[1] === 0x01 ? raw.subarray(2) : null;
}

const sha256 = s => crypto.createHash('sha256').update(s, 'utf8').digest();

function fingerprint(credential) {
  return crypto.createHash('sha512').update(jcs(credential), 'utf8').digest('hex');
}

/** Returns { ok, reason, fingerprint, verificationMethod }. reason: ok | proof | key_not_in_did | bad_signature_encoding | signature_mismatch */
function verifyCredential(credential, didDocument) {
  const proof = credential && credential.proof;
  const result = (ok, reason) => ({ ok, reason, fingerprint: credential ? fingerprint(credential) : null, verificationMethod: proof ? proof.verificationMethod || null : null });
  if (!proof || proof.type !== 'DataIntegrityProof' || proof.cryptosuite !== 'eddsa-jcs-2022') return result(false, 'proof');
  const vm = String(proof.verificationMethod || '');
  const method = ((didDocument && didDocument.verificationMethod) || []).find(m => m && m.id === vm);
  const key = method && vm.split('#')[0] === didDocument.id ? publicKeyFromMultikey(method.publicKeyMultibase) : null;
  if (!key) return result(false, 'key_not_in_did');
  const pv = String(proof.proofValue || '');
  const sig = pv[0] === 'z' ? base58Decode(pv.slice(1)) : null;
  if (!sig || sig.length !== 64) return result(false, 'bad_signature_encoding');
  const document = { ...credential }; delete document.proof;
  const config = { '@context': document['@context'], type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022', created: String(proof.created || ''), verificationMethod: vm, proofPurpose: 'assertionMethod' };
  const data = Buffer.concat([sha256(jcs(config)), sha256(jcs(document))]);
  const publicKey = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: key.toString('base64url') }, format: 'jwk' });
  return crypto.verify(null, data, publicKey, sig) ? result(true, 'ok') : result(false, 'signature_mismatch');
}

/** true only when the signature matches the raw body and the timestamp is within toleranceSeconds (default 300). */
function verifyWebhook({ secret, body, timestamp, signature, toleranceSeconds = 300, now = Date.now() / 1000 }) {
  const ts = String(timestamp ?? '');
  if (!secret || !/^\d{1,12}$/.test(ts) || Math.abs(now - Number(ts)) > toleranceSeconds) return false;
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8');
  const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(ts + '.').update(raw).digest('hex'));
  const given = Buffer.from(String(signature ?? ''));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/** Downloads HC-… JSON-LD and the issuer's did.json from base (default https://hashcodcodespace.dev) and verifies them. */
async function verifyConstancia(number, { base = 'https://hashcodcodespace.dev', fetchImpl = globalThis.fetch } = {}) {
  if (!/^HC-\d{4}-\d{6}$/.test(String(number))) throw new TypeError('número de constancia no válido (HC-AAAA-NNNNNN)');
  const root = String(base).replace(/\/+$/, '');
  if (!/^https:\/\//.test(root) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(root)) throw new TypeError('base debe ser https://');
  const get = async p => { const r = await fetchImpl(root + p); if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
  const [ld, did] = await Promise.all([get(`/api/constancia/public/${number}.jsonld`), get('/.well-known/did.json')]);
  const credential = JSON.parse(ld.toString('utf8'));
  const out = verifyCredential(credential, JSON.parse(did.toString('utf8')));
  // the downloaded bytes must be exactly the canonical credential (their SHA-512 is the published fingerprint)
  out.bytesCanonical = crypto.createHash('sha512').update(ld).digest('hex') === out.fingerprint;
  out.ok = out.ok && out.bytesCanonical;
  out.number = number;
  out.credential = credential;
  return out;
}

module.exports = { jcs, fingerprint, verifyCredential, verifyWebhook, verifyConstancia, publicKeyFromMultikey };
