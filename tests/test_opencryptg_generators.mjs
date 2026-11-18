// opencriptG catalog: every one of the 10,100 code types must generate a non-empty value.
// Regression: classic_mc (Classic McEliece) asked crypto.getRandomValues for 261,120 bytes in one
// call, which throws QuotaExceededError (Web Crypto caps a single call at 65,536 bytes).
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';

globalThis.window = globalThis;
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const require = createRequire(import.meta.url);
require('../opencryptg/data/catalog.js');
require('../opencryptg/data/generators.js');

const types = window.OCG_CATALOG.flatMap((c) => c.types);
assert.equal(types.length, 10100, 'catalog size');
assert.equal(new Set(types.map((t) => t.id)).size, types.length, 'ids are unique');

const failures = [];
for (const t of types) {
  try {
    const v = await window.OCG_GEN.generate(t.id, 32, {});
    if (typeof v !== 'string' || v.length === 0) failures.push(`${t.id}: empty output`);
  } catch (e) {
    failures.push(`${t.id}: ${e.message}`);
  }
}
assert.deepEqual(failures, [], `generators that failed:\n${failures.join('\n')}`);

// classic_mc draws > 64 KiB of randomness and must still be random, not zero-filled.
const a = await window.OCG_GEN.generate('classic_mc', 32, {});
const b = await window.OCG_GEN.generate('classic_mc', 32, {});
assert.ok(a.length > 200 && a !== b, 'classic_mc produces fresh random output');
assert.ok(!/^A{64}/.test(a), 'classic_mc output is not zero-filled');

console.log(`ok - ${types.length} opencriptG generators produce output`);
