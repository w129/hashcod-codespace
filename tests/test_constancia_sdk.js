'use strict';
// sdk/js and sdk/python verify what the platform signs: a credential signed by constancia-lib.php (with Unicode,
// emoji, control characters and nested values, so JCS must match byte for byte) and webhooks signed by
// constancia-webhooks.php. Tampering, a foreign key and stale timestamps are rejected by both.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const sdk = require(path.join(root, 'sdk/js'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-sdk-'));

const php = (code, env = {}) => execFileSync('php', ['-r', code], { cwd: root, encoding: 'utf8', env: { ...process.env, HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), ...env } });
const py = args => { try { return { code: 0, out: execFileSync('python3', ['-I', '-c', `import sys; sys.path.insert(0, ${JSON.stringify(path.join(root, 'sdk/python'))}); from hashcod_constancia.__main__ import main; sys.exit(main(sys.argv[1:]))`, ...args], { encoding: 'utf8', stdio: 'pipe' }) }; } catch (e) { return { code: e.status, out: String(e.stdout) }; } };
const pyEval = expr => execFileSync('python3', ['-I', '-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(path.join(root, 'sdk/python'))}); import hashcod_constancia as h; print(json.dumps(${expr}))`], { encoding: 'utf8' });

try {
  const seed = crypto.randomBytes(32).toString('base64');
  // a credential signed by the platform's own code
  const signed = php(`require 'constancia-lib.php';
    $doc = ['@context' => ['https://www.w3.org/ns/credentials/v2'], 'type' => ['VerifiableCredential', 'HashcodAssetConstancia'], 'issuer' => constanciaIssuerDid(),
      'credentialSubject' => ['name' => "Ñandú «obra» 🎨 \\u{2028} tab\\t ctrl\\u{1}", 'b' => true, 'n' => null, 'count' => 42, 'neg' => -7, '€' => 'euro', 'é' => 1, 'e' => 2, '\\u{1F600}' => 'emoji key', 'z' => ['x', ['y' => 'a/b"c\\\\d']]]];
    $pair = constanciaIssuerKeypair();
    file_put_contents($argv[1], constanciaJcs(constanciaSignCredential($doc, $pair)));
    file_put_contents($argv[2], json_encode(constanciaDidDocument(), JSON_UNESCAPED_SLASHES));`.replace('$argv[1]', JSON.stringify(path.join(tmp, 'c.jsonld'))).replace('$argv[2]', JSON.stringify(path.join(tmp, 'did.json'))),
    { HASHCOD_SEAL_ED25519_SEED_B64: seed });
  assert.equal(signed, '');
  const bytes = fs.readFileSync(path.join(tmp, 'c.jsonld'));
  const credential = JSON.parse(bytes.toString('utf8')), did = JSON.parse(fs.readFileSync(path.join(tmp, 'did.json'), 'utf8'));

  // Node SDK
  assert.equal(sdk.jcs(credential), bytes.toString('utf8'), 'Node JCS reproduces the platform bytes exactly');
  let r = sdk.verifyCredential(credential, did);
  assert.deepEqual([r.ok, r.reason], [true, 'ok'], 'Node: valid signature');
  assert.equal(r.fingerprint, crypto.createHash('sha512').update(bytes).digest('hex'), 'Node fingerprint = SHA-512 of the bytes');
  const tampered = JSON.parse(JSON.stringify(credential)); tampered.credentialSubject.count = 43;
  assert.equal(sdk.verifyCredential(tampered, did).reason, 'signature_mismatch', 'Node: a changed field breaks the signature');
  const foreign = JSON.parse(JSON.stringify(did)); foreign.verificationMethod[0].publicKeyMultibase = 'z' + 'A'.repeat(46);
  assert.equal(sdk.verifyCredential(credential, foreign).ok, false, 'Node: another key fails');
  assert.equal(sdk.verifyCredential(credential, { ...did, id: 'did:web:evil.example' }).reason, 'key_not_in_did', 'Node: the key must belong to the DID');
  assert.equal(sdk.verifyCredential({ ...credential, proof: { ...credential.proof, cryptosuite: 'other' } }, did).reason, 'proof');
  const cli = execFileSync('node', [path.join(root, 'sdk/js/cli.js'), '--file', path.join(tmp, 'c.jsonld'), '--did', path.join(tmp, 'did.json')], { encoding: 'utf8' });
  assert(cli.startsWith('✓ Firma válida'), 'Node CLI accepts the file');
  fs.writeFileSync(path.join(tmp, 'pretty.jsonld'), JSON.stringify(credential, null, 2));
  assert.throws(() => execFileSync('node', [path.join(root, 'sdk/js/cli.js'), '--file', path.join(tmp, 'pretty.jsonld'), '--did', path.join(tmp, 'did.json')], { stdio: 'pipe' }), 'CLI: re-formatted bytes are not the canonical credential');

  // Python SDK (standard library only, its own Ed25519)
  assert.equal(JSON.parse(pyEval(`h.jcs(json.load(open(${JSON.stringify(path.join(tmp, 'c.jsonld'))}, encoding='utf-8')))`)), bytes.toString('utf8'), 'Python JCS reproduces the platform bytes exactly');
  let p = py(['--file', path.join(tmp, 'c.jsonld'), '--did', path.join(tmp, 'did.json')]);
  assert(p.code === 0 && p.out.includes(r.fingerprint), 'Python: valid signature and same fingerprint');
  fs.writeFileSync(path.join(tmp, 't.jsonld'), sdk.jcs(tampered));
  p = py(['--file', path.join(tmp, 't.jsonld'), '--did', path.join(tmp, 'did.json')]);
  assert(p.code === 1 && p.out.includes('signature_mismatch'), 'Python: a changed field breaks the signature');
  assert.equal(py(['--file', path.join(tmp, 'pretty.jsonld'), '--did', path.join(tmp, 'did.json')]).code, 1, 'Python: re-formatted bytes are refused');

  // webhooks signed by the platform
  const secret = 'whsec_' + crypto.randomBytes(24).toString('hex'), body = JSON.stringify({ id: 'd1', event: 'constancia.issued', data: { number: 'HC-2026-000001', nota: 'título' } });
  const now = Math.floor(Date.now() / 1000);
  const sig = php(`require 'constancia-webhooks.php'; echo constanciaWebhookSign(${JSON.stringify(secret)}, ${now}, ${JSON.stringify(body).replace(/\$/g, '\\$')});`);
  assert(sdk.verifyWebhook({ secret, body, timestamp: now, signature: sig }), 'Node: platform webhook accepted');
  assert(sdk.verifyWebhook({ secret, body: Buffer.from(body), timestamp: String(now), signature: sig }), 'Node: raw Buffer body accepted');
  assert(!sdk.verifyWebhook({ secret, body: body + ' ', timestamp: now, signature: sig }), 'Node: modified body rejected');
  assert(!sdk.verifyWebhook({ secret, body, timestamp: now, signature: sig, now: now + 301 }), 'Node: stale timestamp rejected');
  assert(!sdk.verifyWebhook({ secret: 'whsec_other', body, timestamp: now, signature: sig }), 'Node: wrong secret rejected');
  const pyHook = (b, ts, extra = '') => JSON.parse(pyEval(`h.verify_webhook(${JSON.stringify(secret)}, ${JSON.stringify(b)}, ${JSON.stringify(String(ts))}, ${JSON.stringify(sig)}${extra})`));
  assert.equal(pyHook(body, now), true, 'Python: platform webhook accepted');
  assert.equal(pyHook(body + ' ', now), false, 'Python: modified body rejected');
  assert.equal(pyHook(body, now, `, now=${now + 301}`), false, 'Python: stale timestamp rejected');
  console.log('Constancia SDK (Node + Python): JCS byte-identical, signatures, tampering, webhooks OK');
} catch (e) { console.error(e); process.exitCode = 1; }
finally { fs.rmSync(tmp, { recursive: true, force: true }); }
