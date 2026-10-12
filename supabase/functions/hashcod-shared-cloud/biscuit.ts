// Biscuit (https://www.biscuitsec.org, spec 3.x) bearer tokens for the storage unlock: Ed25519 signature chain over a protobuf block of
// Datalog. Only what the unlock needs is implemented, with WebCrypto and no dependency (the official libraries are WASM/Rust and do not
// load reliably in the Edge runtime). tests/e2e/test_biscuit_storage.cjs cross-checks both directions against the official library.
//
// A token is ONE authority block signed by the server's root key:
//   unlock("<owner>", <serial>, <grant bytes>);
//   check if current_owner($o), current_serial($s), unlock($o, $s, $b);
//   check if time($t), $t < <expiry>;
// so any official Biscuit authorizer that supplies current_owner / current_serial / time accepts or rejects it the same way as verify() here.
// verify() is strict: it accepts a token only if its authority block is byte-for-byte what mint() produces for the claims it carries
// (extra facts, rules, checks or attenuation blocks are refused), and it checks the root signature chain and the next-key proof.

export type UnlockClaims = { owner: string; serial: number; bytes: number; expires: number };

const enc = new TextEncoder(), dec = new TextDecoder();
const SYMBOL_BASE = 1024, SYM_QUERY = 27, SYM_TIME = 5;
const ED25519 = 0, SIGNATURE_PAYLOAD_VERSION = 1;
const PKCS8_ED25519 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);

/* ---------- protobuf (wire types 0 and 2 only) ---------- */
type Chunk = Uint8Array | number[];
const concat = (...parts: Chunk[]): Uint8Array => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
function varint(value: number | bigint): number[] {
  let n = BigInt.asUintN(64, BigInt(value)); const out: number[] = [];
  while (n >= 0x80n) { out.push(Number(n & 0x7fn) | 0x80); n >>= 7n; }
  out.push(Number(n)); return out;
}
const varintField = (field: number, value: number | bigint) => concat(varint(field << 3), varint(value));
const bytesField = (field: number, data: Chunk) => concat(varint((field << 3) | 2), varint(data.length), data);
const msgField = bytesField;

type Field = { field: number; wire: 0 | 2; value: bigint | Uint8Array };
function readFields(buf: Uint8Array): Field[] {
  const out: Field[] = []; let i = 0;
  const read = (): bigint => { let n = 0n, shift = 0n; for (;;) { if (i >= buf.length || shift > 63n) throw new Error('truncated'); const b = buf[i++]; n |= BigInt(b & 0x7f) << shift; if (!(b & 0x80)) return n; shift += 7n; } };
  while (i < buf.length) {
    const key = read(), wire = Number(key & 7n), field = Number(key >> 3n);
    if (wire === 0) out.push({ field, wire: 0, value: read() });
    else if (wire === 2) { const len = Number(read()); if (len > buf.length - i) throw new Error('truncated'); out.push({ field, wire: 2, value: buf.subarray(i, i + len) }); i += len; }
    else throw new Error('unsupported wire type');
  }
  return out;
}
const bytesOf = (fields: Field[], n: number) => fields.filter(f => f.field === n && f.wire === 2).map(f => f.value as Uint8Array);
const intOf = (fields: Field[], n: number) => { const f = fields.find(x => x.field === n && x.wire === 0); return f ? (f.value as bigint) : undefined; };

/* ---------- encoding / decoding helpers ---------- */
const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64u(text: string): Uint8Array {
  const clean = text.trim().replace(/^biscuit:/, '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  const bin = atob(clean + '='.repeat((4 - (clean.length % 4)) % 4)); return Uint8Array.from(bin, c => c.charCodeAt(0));
}
const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
const unhex = (text: string) => { if (!/^[0-9a-f]{64}$/i.test(text)) throw new Error('A 32-byte hex key is required.'); return Uint8Array.from(text.match(/../g)!, h => parseInt(h, 16)); };
const u32le = (n: number) => Uint8Array.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]);
const ascii = (text: string) => enc.encode(text);

const term = {
  integer: (n: number | bigint) => varintField(2, n),
  string: (symbol: number) => varintField(3, symbol),
  date: (seconds: number) => varintField(4, seconds),
};
const predicate = (name: number, terms: Uint8Array[]) => concat(varintField(1, name), ...terms.map(t => msgField(2, t)));
const variableTerm = (symbol: number) => varintField(1, symbol);

type Symbols = { list: string[]; id: (s: string) => number };
function symbolTable(strings: string[]): Symbols { const list = [...new Set(strings)]; return { list, id: s => SYMBOL_BASE + list.indexOf(s) }; }

/** The canonical authority block for the claims. */
function authorityBlock(claims: UnlockClaims): Uint8Array {
  const symbols = symbolTable(['unlock', claims.owner, 'current_owner', 'o', 'current_serial', 's', 'b', 't']);
  const id = symbols.id, query = (body: Uint8Array[], expressions: Uint8Array[] = []) =>
    msgField(1, concat(msgField(1, predicate(SYM_QUERY, [])), ...body.map(p => msgField(2, p)), ...expressions.map(e => msgField(3, e))));
  // Expression{ ops: [ Op{value: $t}, Op{value: expiry date}, Op{binary: LessThan} ] }
  const expression = concat(
    msgField(1, msgField(1, variableTerm(id('t')))),
    msgField(1, msgField(1, term.date(claims.expires))),
    msgField(1, msgField(3, varintField(1, 0))));
  const fact = msgField(1, predicate(id('unlock'), [term.string(id(claims.owner)), term.integer(claims.serial), term.integer(claims.bytes)]));
  const check1 = query([
    predicate(id('current_owner'), [variableTerm(id('o'))]), predicate(id('current_serial'), [variableTerm(id('s'))]),
    predicate(id('unlock'), [variableTerm(id('o')), variableTerm(id('s')), variableTerm(id('b'))])]);
  const check2 = query([predicate(SYM_TIME, [variableTerm(id('t'))])], [expression]);
  return concat(...symbols.list.map(s => bytesField(1, ascii(s))), varintField(3, 3), msgField(4, fact), msgField(6, check1), msgField(6, check2));
}

/* ---------- keys and signatures ---------- */
const ed = { name: 'Ed25519' } as const;
async function importSeed(seed: Uint8Array) { return crypto.subtle.importKey('pkcs8', concat(PKCS8_ED25519, seed), ed, true, ['sign']); }
async function publicOf(privateKey: CryptoKey): Promise<Uint8Array> { const jwk = await crypto.subtle.exportKey('jwk', privateKey); return unb64u(jwk.x as string); }
const publicKeyMessage = (key: Uint8Array) => concat(varintField(1, ED25519), bytesField(2, key));
// payload v0 (no `version` on the signed block; what the official tooling writes by default) is: data, algorithm, next public key
const signaturePayloadV0 = (data: Uint8Array, nextKey: Uint8Array) => concat(data, u32le(ED25519), nextKey);
const signaturePayload = (data: Uint8Array, nextKey: Uint8Array) => concat(ascii('\0BLOCK\0'), ascii('\0VERSION\0'), u32le(SIGNATURE_PAYLOAD_VERSION), ascii('\0PAYLOAD\0'), data,
  ascii('\0ALGORITHM\0'), u32le(ED25519), ascii('\0NEXTKEY\0'), nextKey);

/** Public key (hex) for a root private key seed (hex): publish it so other Biscuit verifiers can check tokens. */
export async function biscuitPublicKey(rootSeedHex: string): Promise<string> { return hex(await publicOf(await importSeed(unhex(rootSeedHex)))); }

export async function mint(rootSeedHex: string, claims: UnlockClaims): Promise<string> {
  if (!/^[a-f0-9-]{36}$/.test(claims.owner) || !Number.isSafeInteger(claims.serial) || claims.serial < 1 || !Number.isSafeInteger(claims.bytes) || claims.bytes < 1
    || !Number.isSafeInteger(claims.expires) || claims.expires < 1) throw new Error('Invalid token claims.');
  const root = await importSeed(unhex(rootSeedHex)), data = authorityBlock(claims);
  const next = await crypto.subtle.generateKey(ed, true, ['sign', 'verify']) as CryptoKeyPair;
  const nextPublic = new Uint8Array(await crypto.subtle.exportKey('raw', next.publicKey));
  const nextSecret = new Uint8Array(await crypto.subtle.exportKey('pkcs8', next.privateKey)).slice(-32);
  const signature = new Uint8Array(await crypto.subtle.sign(ed, root, signaturePayload(data, nextPublic)));
  const authority = concat(bytesField(1, data), msgField(2, publicKeyMessage(nextPublic)), bytesField(3, signature), varintField(5, SIGNATURE_PAYLOAD_VERSION));
  return b64u(concat(msgField(2, authority), msgField(4, bytesField(1, nextSecret))));
}

/** Throws unless `token` is a valid unlock token minted with the root key; returns its claims. Expiry is checked by the caller against the database clock. */
export async function verify(rootSeedHex: string, token: string): Promise<UnlockClaims> {
  const bad = (why: string) => Object.assign(new Error('Token Biscuit no válido.'), { reason: why });
  let raw: Uint8Array;
  try { raw = unb64u(token); if (raw.length < 100 || raw.length > 4096) throw 0; } catch { throw bad('format'); }
  try {
    const top = readFields(raw);
    if (top.some(f => f.field === 1 || f.field === 3) || bytesOf(top, 2).length !== 1 || bytesOf(top, 4).length !== 1) throw bad('structure');   // no root key id, no attenuation blocks
    const signed = readFields(bytesOf(top, 2)[0]);
    const data = bytesOf(signed, 1)[0], nextMsg = readFields(bytesOf(signed, 2)[0]), signature = bytesOf(signed, 3)[0], payloadVersion = Number(intOf(signed, 5) ?? 0);
    if (!data || !signature || signature.length !== 64 || (payloadVersion !== SIGNATURE_PAYLOAD_VERSION && payloadVersion !== 0) || Number(intOf(nextMsg, 1) ?? 0) !== ED25519) throw bad('structure');
    const nextPublic = bytesOf(nextMsg, 2)[0]; if (!nextPublic || nextPublic.length !== 32) throw bad('structure');
    const rootPublic = await publicOf(await importSeed(unhex(rootSeedHex)));
    const rootKey = await crypto.subtle.importKey('raw', rootPublic, ed, false, ['verify']);
    if (!await crypto.subtle.verify(ed, rootKey, signature, (payloadVersion === 0 ? signaturePayloadV0 : signaturePayload)(data, nextPublic))) throw bad('signature');
    // proof: the secret of the next key must match the next public key
    const secret = bytesOf(readFields(bytesOf(top, 4)[0]), 1)[0];
    if (!secret || secret.length !== 32 || hex(await publicOf(await importSeed(secret))) !== hex(nextPublic)) throw bad('proof');
    // claims, read from the (signed) authority block and then required to re-encode to the very same bytes
    const block = readFields(data), symbols = bytesOf(block, 1).map(b => dec.decode(b));
    const facts = bytesOf(block, 4); if (facts.length !== 1) throw bad('facts');
    const predicateFields = readFields(bytesOf(readFields(facts[0]), 1)[0]), terms = bytesOf(predicateFields, 2).map(readFields);
    if (terms.length !== 3) throw bad('facts');
    const owner = symbols[Number(intOf(terms[0], 3) ?? 0) - SYMBOL_BASE], serial = intOf(terms[1], 2), bytes = intOf(terms[2], 2);
    const expression = bytesOf(readFields(bytesOf(readFields(bytesOf(block, 6)[1] ?? new Uint8Array()), 1)[0] ?? new Uint8Array()), 3)[0];
    const expiryOp = expression ? bytesOf(readFields(expression), 1)[1] : undefined;
    const expires = expiryOp ? intOf(readFields(bytesOf(readFields(expiryOp), 1)[0] ?? new Uint8Array()), 4) : undefined;
    if (typeof owner !== 'string' || serial === undefined || bytes === undefined || expires === undefined) throw bad('claims');
    const claims: UnlockClaims = { owner, serial: Number(serial), bytes: Number(bytes), expires: Number(expires) };
    const expected = authorityBlock(claims);
    if (expected.length !== data.length || !expected.every((b, i) => b === data[i])) throw bad('canonical');
    return claims;
  } catch (error: any) { throw error?.reason ? error : bad('parse'); }
}
