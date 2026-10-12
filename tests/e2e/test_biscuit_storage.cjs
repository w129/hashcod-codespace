'use strict';
// Biscuit unlock tokens (supabase/functions/hashcod-shared-cloud/biscuit.ts) against the OFFICIAL Biscuit library, in both directions.
// Needs: pip install biscuit-python   (set BISCUIT_ORACLE_PYTHON to that interpreter if it is not `python3`).
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const esbuild = require(path.join(root, 'center-empty-state-build/node_modules/esbuild'));
const python = process.env.BISCUIT_ORACLE_PYTHON || 'python3', oracle = path.join(root, 'tests/tools/biscuit_oracle.py');
const ask = (...args) => execFileSync(python, [oracle, ...args], { encoding: 'utf8' }).trim();
(async () => {
  try { ask('public', '11'.repeat(32)); } catch (e) { throw new Error('The official Biscuit library is required (pip install biscuit-python; BISCUIT_ORACLE_PYTHON=...): ' + String(e.message).split('\n')[0]); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'biscuit-test-'));
  fs.writeFileSync(path.join(dir, 'biscuit.mjs'), esbuild.transformSync(fs.readFileSync(path.join(root, 'supabase/functions/hashcod-shared-cloud/biscuit.ts'), 'utf8'), { loader: 'ts', format: 'esm' }).code);
  const { mint, verify, biscuitPublicKey } = await import(path.join(dir, 'biscuit.mjs'));
  const seed = crypto.randomBytes(32).toString('hex'), other = crypto.randomBytes(32).toString('hex'), pub = await biscuitPublicKey(seed);
  assert.equal(pub, ask('public', seed), 'public key derivation matches the official library');
  const owner = crypto.randomUUID(), strangers = crypto.randomUUID(), expires = Math.floor(Date.now() / 1000) + 7 * 86400, iso = s => new Date(s * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  const claims = { owner, serial: 3, bytes: 25 * 1048576, expires }, now = iso(Math.floor(Date.now() / 1000));

  // ours -> official: accepted for the right owner/serial/time, refused otherwise
  const token = await mint(seed, claims);
  assert.match(token, /^[A-Za-z0-9_-]+$/); assert((await mint(seed, claims)) !== token, 'two tokens for the same claims differ (fresh next key)');
  assert.equal(ask('verify', pub, token, owner, '3', now), `ALLOW g(${claims.bytes})`.replace('g(', 'g(') , 'official library accepts our token');
  assert(ask('verify', pub, token, owner, '4', now).startsWith('DENY'), 'wrong serial refused (a used token is dead once the serial moves on)');
  assert(ask('verify', pub, token, strangers, '3', now).startsWith('DENY'), 'other owner refused');
  assert(ask('verify', pub, token, owner, '3', iso(expires + 60)).startsWith('DENY'), 'expired token refused');
  assert(ask('verify', await biscuitPublicKey(other), token, owner, '3', now).startsWith('DENY'), 'other root key refused');
  // official -> ours
  const official = ask('mint', seed, owner, '3', String(claims.bytes), iso(expires));
  assert.deepEqual(await verify(seed, official), claims, 'we accept a token minted by the official library');
  assert.deepEqual(await verify(seed, token), claims);
  assert.deepEqual(await verify(seed, 'biscuit:' + token), claims, 'optional biscuit: prefix');
  // tampering and other shapes are refused
  const flip = (t, at) => { const raw = Buffer.from(t, 'base64url'); raw[at] ^= 1; return raw.toString('base64url'); };
  for (const at of [10, 60, 120, 200, 300, Buffer.from(token, 'base64url').length - 10]) await assert.rejects(verify(seed, flip(token, at)), /Biscuit/, 'bit flip at ' + at);
  await assert.rejects(verify(other, token), /Biscuit/, 'wrong root key');
  await assert.rejects(verify(seed, token.slice(0, token.length - 6)), /Biscuit/, 'truncated');
  await assert.rejects(verify(seed, 'not a token'), /Biscuit/); await assert.rejects(verify(seed, ''), /Biscuit/);
  await assert.rejects(verify(seed, ask('attenuate', pub, token)), /Biscuit/, 'attenuated tokens (extra blocks) are not accepted');
  await assert.rejects(verify(seed, ask('mint-extra', seed, owner, '3', String(claims.bytes), iso(expires))), /Biscuit/, 'a signed token with extra facts is not accepted');
  await assert.rejects(mint(seed, { ...claims, owner: 'x' }), /claims/); await assert.rejects(mint(seed, { ...claims, bytes: 0 }), /claims/);
  console.log('Biscuit unlock tokens: OK (official library cross-check)');
})().catch(e => { console.error(e); process.exit(1); });
