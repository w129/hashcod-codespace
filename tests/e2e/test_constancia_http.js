'use strict';
// End-to-end over HTTP: admin-only sealing, account assignment, the account's own constancias, files, public verification page/API, did.json and the hcod CLI.
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), https = require('node:https');
const { trustedTls, httpsPhp, phpTlsArgs } = require('./lib/https-front');
const { proAccountService } = require('./lib/pro-accounts');
const tls = trustedTls();   // HTTPS only, also in tests: every local server below is HTTPS (php-cgi behind a local HTTPS server)
const runAsync = require('node:util').promisify(require('node:child_process').execFile);   // never *Sync towards our own servers (same process)
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-http-'));
const tsaDir = path.join(tmp, 'tsa'); fs.mkdirSync(tsaDir);
const sh = cmd => execFileSync('bash', ['-c', cmd], { stdio: 'pipe' });
sh(`cd ${tsaDir} && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null && printf 'extendedKeyUsage=critical,timeStamping\\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial`);
fs.writeFileSync(path.join(tsaDir, 'tsa.cnf'), `[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = ${tsaDir}\nserial = $dir/tsaserial\ncrypto_device = builtin\nsigner_cert = $dir/tsa.crt\ncerts = $dir/cacert.pem\nsigner_key = $dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n`);
const tsaPort = 21000 + Math.floor(Math.random() * 5000), appPort = 27000 + Math.floor(Math.random() * 5000);
const env = { ...process.env, HASHCOD_ADDONS_OPEN: '1', TSA_DIR: tsaDir, HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_ED25519_SEED_B64: crypto.randomBytes(32).toString('base64'),
  HASHCOD_TSA_URL: `https://127.0.0.1:${tsaPort}/`, HASHCOD_TSA2_URL: 'off', HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', HASHCOD_TSA_CA_FILE: path.join(tsaDir, 'cacert.pem'), RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
  APP_ENV: 'test', HASHCOD_WEBHOOK_ALLOW_TEST_LOOPBACK: '1', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') };
const otsPort = appPort + 4001;
env.HASHCOD_OTS_CALENDARS = `https://127.0.0.1:${otsPort}`;
const otsState = path.join(tmp, 'ots-state'); fs.mkdirSync(otsState);
const servers = [];   // started at the top of the test: OTS calendar, TSA and the platform, all HTTPS on fixed ports
const startServers = async () => servers.push(
  await httpsPhp({ script: path.join(root, 'tests/fixtures/ots-calendar.php'), cwd: path.join(root, 'tests/fixtures'), env: { ...env, OTS_STATE: otsState }, tls, port: otsPort }),
  await httpsPhp({ script: path.join(root, 'tests/fixtures/local-tsa.php'), cwd: tsaDir, env, tls, port: tsaPort }),
  // Hashcod Pro comes from the account's grant on the server (lib/pro-accounts.js): the owner account has one.
  await proAccountService({ tls, uids: ['11111111-2222-4333-8444-555555555555'] }).then(pro => (Object.assign(env, pro.env), pro.server)),
  await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls, port: appPort }));
const base = `https://127.0.0.1:${appPort}`;
// The platform's per-IP API limiter answers 429 when this test hits it fast from 127.0.0.1: wait as told and retry.
const rawFetch = fetch;
globalThis.fetch = async (url, opts) => {
  for (let i = 0; ; i++) {
    const r = await rawFetch(url, opts);
    if (r.status !== 429 || i >= 4) return r;
    await new Promise(done => setTimeout(done, Math.min(20, Math.max(1, Number(r.headers.get('retry-after')) || 5)) * 1000));
  }
};
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const exp = Math.floor(Date.now() / 1000) + 86400;
const proCookie = seal({ kind: 'platform-period-v1', host: `127.0.0.1:${appPort}`, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' });
const consent = seal({ kind: 'policy-consent-v1', host: `127.0.0.1:${appPort}`, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) });
// Administrator: the signed admin ticket from the admin network (sealing and fabrication live only in the admin dashboard).
const ADMIN_IP = '38.196.115.4';
const gate = '__Host-hashcod_admin_ticket=' + execFileSync('php', ['-r', 'require "admin-device.php"; echo adminIssueTicket($argv[1]);', ADMIN_IP], { cwd: root, env, encoding: 'utf8' }).trim();
// Accounts: a signed-in platform account (the one the administrator destines a constancia to, and another one).
const account = (uid, email) => 'hashcod_auth_v1=' + seal({ kind: 'auth-v1', host: `127.0.0.1:${appPort}`, uid, email, exp: Math.floor(Date.now() / 1000) + 3600, ca: 0, ep: 0 });
const OWNER = account('11111111-2222-4333-8444-555555555555', 'cliente@acme.example'), OTHER = account('99999999-2222-4333-8444-555555555555', 'otra@example.com');
const asAccount = (cookie, p) => fetch(base + p, { headers: { Cookie: cookie } });
const call = async (p, opts = {}, withPro = true, withGate = true) => {
  const cookies = [withPro && `hashcod_platform_period_v1=${proCookie}; hashcod_policy_consent_v1=${consent}`, withGate && gate].filter(Boolean).join('; ');
  const r = await fetch(base + p, { redirect: 'manual', ...opts, headers: { ...(opts.json ? { 'Content-Type': 'application/json' } : {}), ...(cookies ? { Cookie: cookies } : {}), ...(withGate ? { 'X-L8-Render-CF-IP': ADMIN_IP } : {}), ...(opts.headers || {}) }, body: opts.json ? JSON.stringify(opts.json) : opts.body });
  return r;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const form = { holderType: 'persona_juridica', holderName: 'Acme SRL', taxId: '1-31-12345-6', holderDid: 'did:web:acme.example', assetName: 'Modelo X', assetType: 'model', version: '1.0.0', description: 'Pruebas', aiUse: 'assisted', visibility: 'public', license: 'MIT', declaration: true, ownerEmail: 'Cliente@Acme.example', digest: crypto.createHash('sha512').update('asset').digest('hex'),
  aiProvenance: { generator: 'Modelo <de> prueba', promptSha512: crypto.createHash('sha512').update('Escribe un poema').digest('hex'), humanContribution: 'Edición final' } };

(async () => {
  try {
    await startServers();
    for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/robots.txt')).ok) break; } catch {} await sleep(150); }
    // sealing and fabrication: administrator only (no signature, no platform period needed)
    for (const p of ['/api/constancia/status', '/api/constancia/list']) assert.equal((await call(p, {}, true, false)).status, 403, 'accounts cannot reach ' + p);
    let r = await call('/api/constancia/seal', { method: 'POST', json: form }, true, false); assert.equal(r.status, 403, 'an account cannot seal');
    assert.equal((await asAccount(OWNER, '/api/constancia/status')).status, 403, 'a signed-in account cannot open the admin side either');
    r = await call('/api/constancia/seal', { method: 'POST', json: form, headers: { 'X-L8-Render-CF-IP': '192.0.2.9' } }); assert.equal(r.status, 403, 'the admin ticket from another network is refused');
    r = await call('/api/constancia/status', {}, false); const st = await r.json();
    assert(r.ok && st.ok && st.configured.issuer && st.configured.tsa, 'the admin opens the tool without a platform period or signature: ' + r.status + JSON.stringify(st));
    // integrations: signed webhooks, registered by the admin; a local receiver records what arrives
    const hooks = [];
    const receiver = https.createServer({ key: tls.key, cert: tls.cert }, (req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { hooks.push({ headers: req.headers, body: b }); res.end('ok'); }); });
    await new Promise(r2 => receiver.listen(0, '127.0.0.1', r2));
    const hookUrl = `https://127.0.0.1:${receiver.address().port}/hashcod`;
    assert.equal((await call('/api/constancia/webhooks', {}, true, false)).status, 403, 'webhooks are admin-only');
    r = await call('/api/constancia/webhooks', { method: 'POST', json: { action: 'create', url: 'https://10.0.0.8/hook', events: ['constancia.issued'] } });
    assert.equal(r.status, 422, 'an internal address is refused');
    r = await call('/api/constancia/webhooks', { method: 'POST', json: { action: 'create', url: hookUrl, events: ['constancia.issued', 'constancia.revoked'] } });
    const created = await r.json();
    assert(r.status === 201 && /^whsec_[a-f0-9]{48}$/.test(created.secret), 'webhook created, secret shown once');
    const whSecret = created.secret;
    const signed = h => h.headers['x-hashcod-signature'] === 'sha256=' + crypto.createHmac('sha256', whSecret).update(h.headers['x-hashcod-timestamp'] + '.' + h.body).digest('hex');
    r = await call('/api/constancia/webhooks', { method: 'POST', json: { action: 'test', id: created.webhook.id } });
    assert((await r.json()).result.delivered === 1 && hooks.at(-1).headers['x-hashcod-event'] === 'ping' && signed(hooks.at(-1)), 'test ping delivered and signed');
    const listed = await (await call('/api/constancia/webhooks')).json();
    assert(listed.webhooks.length === 1 && !JSON.stringify(listed).includes(whSecret) && listed.webhooks[0].deliveries[0].state === 'delivered', 'the list shows deliveries, never the secret');
    // seal
    r = await call('/api/constancia/seal', { method: 'POST', json: { ...form, holderName: '' } }); assert.equal(r.status, 422, 'invalid fields are rejected');
    r = await call('/api/constancia/seal', { method: 'POST', json: { ...form, ownerEmail: 'no-es-correo' } }); const noOwner = await r.json();
    assert(r.status === 422 && noOwner.fields.ownerEmail, 'the destination account is required');
    r = await call('/api/constancia/seal', { method: 'POST', json: form }); const sealed = await r.json();
    assert.equal(r.status, 201); assert(/^HC-\d{4}-000001$/.test(sealed.number) && sealed.pdfReady, 'first constancia sealed with its PDF (the refused ones spent no number)');
    assert.equal(sealed.ownerEmail, 'cliente@acme.example', 'destined to the account typed in the admin');
    // accounts: free (no signature), only their own approved constancias
    assert.equal((await fetch(base + '/api/constancia/mine')).status, 401, 'mine needs a signed-in account');
    let mine = await (await asAccount(OWNER, '/api/constancia/mine')).json();
    assert(mine.ok && mine.items.length === 1 && mine.items[0].number === sealed.number && mine.items[0].verifyUrl.includes(sealed.number), 'the owner sees it');
    assert(!JSON.stringify(mine).includes('1-31-12345-6'), 'never the cédula/RNC');
    assert.equal((await (await asAccount(OTHER, '/api/constancia/mine')).json()).items.length, 0, 'another account sees nothing');
    let own = await asAccount(OWNER, `/api/constancia/mine/file/${sealed.number}.pdf`);
    assert(own.ok && Buffer.from(await own.arrayBuffer()).subarray(0, 5).toString() === '%PDF-', 'the owner downloads the PDF');
    assert.equal((await asAccount(OTHER, `/api/constancia/mine/file/${sealed.number}.pdf`)).status, 404, 'another account cannot download it');
    own = await asAccount(OWNER, `/api/constancia/mine/file/${sealed.number}.content-credential.json`);
    assert(own.ok && /private/.test(own.headers.get('cache-control')) && (await own.json()).type.includes('HashcodContentCredential'), 'the owner downloads the content credential');
    // files
    r = await call(`/api/constancia/file/${sealed.number}.pdf`); const pdf = Buffer.from(await r.arrayBuffer());
    assert(r.ok && pdf.subarray(0, 5).toString() === '%PDF-' && /application\/pdf/.test(r.headers.get('content-type')), 'PDF downloads');
    fs.writeFileSync(path.join(tmp, 'c.pdf'), pdf);
    assert(sh(`pdfdetach -list ${path.join(tmp, 'c.pdf')}`).toString().includes(sealed.number + '.cod'), 'the PDF carries the .cod');
    r = await call(`/api/constancia/file/${sealed.number}.cod`); const cod = Buffer.from(await r.arrayBuffer()); assert(r.ok && cod.length > 1000, '.cod downloads');
    r = await call('/api/constancia/list'); const list = await r.json(); assert(list.items.length === 1 && !JSON.stringify(list).includes('1-31-12345-6'), 'list never exposes the cédula/RNC');
    assert.equal(list.items[0].owner_email, 'cliente@acme.example', 'the admin list shows the account');
    // reassign to another account
    r = await call('/api/constancia/assign', { method: 'POST', json: { number: sealed.number, ownerEmail: 'otra@example.com' } }); assert(r.ok, 'reassigned');
    assert.equal((await call('/api/constancia/assign', { method: 'POST', json: { number: sealed.number, ownerEmail: 'otra@example.com' } }, true, false)).status, 403, 'only the admin assigns');
    assert.equal((await (await asAccount(OWNER, '/api/constancia/mine')).json()).items.length, 0, 'the previous account no longer sees it');
    const otherMine = await (await asAccount(OTHER, '/api/constancia/mine')).json(); assert.equal(otherMine.items?.length, 1, 'the new account does: ' + JSON.stringify(otherMine));
    await call('/api/constancia/assign', { method: 'POST', json: { number: sealed.number, ownerEmail: 'cliente@acme.example' } });
    // public surfaces: no Pro period, no gate
    r = await call(`/api/constancia/public/${sealed.number}?h=${sealed.fingerprint.slice(0, 32)}`, {}, false, false); const pub = await r.json();
    assert(r.ok && pub.verify.ok && pub.chainVerified && pub.hMatches === true && pub.status === 'vigente' && pub.ledgerIntact, 'public JSON verifies everything without any session');
    r = await call(`/api/constancia/public/${sealed.number}?h=${'0'.repeat(32)}`, {}, false, false); assert.equal((await r.json()).hMatches, false, 'a wrong QR fingerprint is flagged');
    r = await call(`/verify/${sealed.number}?h=${'0'.repeat(32)}`, {}, false, false); const bad = await r.text();
    assert(r.ok && bad.includes('hashcodcodespace.dev') && bad.includes('NO coincide') && /default-src 'none'/.test(r.headers.get('content-security-policy')), 'verify page shows the domain and warns on a tampered QR, under a strict CSP');
    r = await call(`/verify/${sealed.number}?h=${sealed.fingerprint.slice(0, 32)}`, {}, false, false); const page = await r.text();
    assert(page.includes('vigente') && page.includes('Acme SRL') && page.includes('<svg') && page.includes('id="cv-drop"') && page.includes(`hcod verify ${sealed.number}`), 'verify page: state, holder, seal, drop zone and CLI hint');
    assert(page.includes('Procedencia de IA') && page.includes('Modelo &lt;de&gt; prueba') && page.includes(`data-prompt="${form.aiProvenance.promptSha512}"`) && page.includes('id="cv-prompt-text"'), 'verify page shows the signed AI provenance, escaped, with the prompt check');
    assert.equal(pub.aiProvenance?.promptDigest?.value, form.aiProvenance.promptSha512, 'public JSON carries the AI provenance');
    // portable provenance: the signed credential, byte-identical (its SHA-512 is the constancia fingerprint)
    r = await call(`/api/constancia/public/${sealed.number}.jsonld`, {}, false, false);
    const ld = Buffer.from(await r.arrayBuffer());
    assert(r.ok && /application\/vc\+ld\+json/.test(r.headers.get('content-type')) && /attachment; filename="HC-\d{4}-\d{6}\.credential\.jsonld"/.test(r.headers.get('content-disposition')), 'JSON-LD download headers');
    assert.equal(crypto.createHash('sha512').update(ld).digest('hex'), sealed.fingerprint, 'the JSON-LD is exactly the signed credential');
    const ldDoc = JSON.parse(ld.toString('utf8'));
    assert(ldDoc['@context'] && ldDoc.proof?.cryptosuite === 'eddsa-jcs-2022' && ldDoc.credentialSubject.declaration.aiProvenance.generator === 'Modelo <de> prueba', 'it carries context, proof and AI provenance');
    assert(page.includes(`/api/constancia/public/${sealed.number}.jsonld`) && page.includes('Cómo verificarlo sin esta plataforma') && page.includes('/.well-known/did.json'), 'verify page offers the download and the offline steps');
    // OpenTimestamps: the signed JSON-LD is anchored after the response; its .ots covers exactly those bytes
    // few tries: every request counts against the 120/min per-IP API limit the rest of this test also uses
    let otsRes; for (let i = 0; i < 5; i++) { otsRes = await call(`/api/constancia/public/${sealed.number}.ots`, {}, false, false); if (otsRes.status === 200) break; await sleep(1000); }
    const otsBin = Buffer.from(await otsRes.arrayBuffer());
    const magic = Buffer.from('004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294', 'hex');
    assert(otsRes.status === 200 && otsBin.subarray(0, magic.length).equals(magic) && otsBin.subarray(magic.length + 2, magic.length + 34).equals(crypto.createHash('sha256').update(ld).digest()), 'the .ots proof commits to the SHA-256 of the JSON-LD bytes');
    assert(/attachment; filename="HC-\d{4}-\d{6}\.credential\.jsonld\.ots"/.test(otsRes.headers.get('content-disposition')), '.ots named after the JSON-LD so `ots verify` finds it');
    const pageOts = await (await call(`/verify/${sealed.number}`, {}, false, false)).text();
    assert(pageOts.includes('Anclaje en Bitcoin en curso') && pageOts.includes(`/api/constancia/public/${sealed.number}.ots`), 'the verify page offers the pending .ots');
    // Bitcoin confirms: the cron script upgrades the proof and the page shows the block
    fs.writeFileSync(path.join(otsState, `${otsPort}.height`), '871234');
    const upgraded = JSON.parse((await runAsync('php', [...phpTlsArgs(tls), 'scripts/constancia-ots-upgrade.php', '0'], { cwd: root, env: { ...process.env, ...env } })).stdout);
    assert.equal(upgraded.confirmed[sealed.number], 871234, 'cron upgrade confirms the proof');
    const pageDone = await (await call(`/verify/${sealed.number}`, {}, false, false)).text();
    assert(pageDone.includes('Confirmada en Bitcoin, bloque') && pageDone.includes('mempool.space/block/871234'), 'the verify page shows the Bitcoin block');
    const otsDone = Buffer.from(await (await call(`/api/constancia/public/${sealed.number}.ots`, {}, false, false)).arrayBuffer());
    assert(otsDone.includes(Buffer.from('0588960d73d71901', 'hex')), 'the downloaded .ots now carries the Bitcoin attestation');
    // embeddable badge: any site may show it, state + number only
    r = await call(`/badge/${sealed.number}.svg`, {}, false, false); const badge = await r.text();
    assert(r.ok && /image\/svg\+xml/.test(r.headers.get('content-type')) && r.headers.get('cross-origin-resource-policy') === 'cross-origin' && /max-age=300/.test(r.headers.get('cache-control')), 'badge headers allow embedding with a short cache');
    assert(badge.startsWith('<svg') && badge.includes(`${sealed.number} · vigente`) && !badge.includes('Acme') && !badge.includes('<script'), 'badge shows number and state, no holder data');
    r = await call('/badge/HC-2026-999999.svg', {}, false, false);
    assert(r.status === 404 && (await r.text()).includes('no encontrada'), 'unknown number: a gray 404 badge');
    assert(page.includes('Muéstralo en tu web') && page.includes(`/badge/${sealed.number}.svg`) && page.includes('id="cv-embed-code"'), 'verify page offers the embed snippet');
    assert((await call('/verify/HC-2026-999999', {}, false, false)).status === 404, 'unknown constancia: 404');
    r = await call('/.well-known/did.json', {}, false, false); const did = await r.json();
    assert(r.ok && did.id === 'did:web:hashcodcodespace.dev' && did.assertionMethod.length === 1 && r.headers.get('access-control-allow-origin') === '*', 'did.json is public');
    const sdkCheck = require(path.join(root, 'sdk/js')).verifyCredential(ldDoc, did);
    assert(sdkCheck.ok && sdkCheck.fingerprint === sealed.fingerprint, 'the published SDK verifies the issued constancia against did.json');
    // content credential (sidecar manifest, C2PA-inspired): signed by the issuer, deterministic, binds file + AI provenance + constancia
    r = await call(`/api/constancia/public/${sealed.number}.content-credential.json`, {}, false, false);
    const ccBytes = Buffer.from(await r.arrayBuffer()), cc = JSON.parse(ccBytes.toString('utf8'));
    assert(r.ok && /application\/vc\+ld\+json/.test(r.headers.get('content-type')) && r.headers.get('access-control-allow-origin') === '*' && /filename="HC-\d{4}-\d{6}\.content-credential\.json"/.test(r.headers.get('content-disposition')), 'content credential download headers');
    const ccCheck = require(path.join(root, 'sdk/js')).verifyCredential(cc, did);
    assert(ccCheck.ok && ccCheck.fingerprint === crypto.createHash('sha512').update(ccBytes).digest('hex'), 'the SDK verifies the content credential (canonical bytes)');
    const ccs = cc.credentialSubject;
    assert(ccs.content.digest.value === form.digest && ccs.constancia.number === sealed.number && ccs.constancia.fingerprint === sealed.fingerprint && ccs.constancia.verifyUrl.includes('/verify/' + sealed.number), 'it binds the file digest to the constancia');
    assert(ccs.content.digitalSourceType === 'https://hashcodcodespace.dev/vocab/digital-source-type#compositeWithTrainedAlgorithmicMedia' && !ccBytes.toString('utf8').includes('http://') && ccs.actions[0].action === 'c2pa.created' && ccs.actions[0].softwareAgent === 'Modelo <de> prueba' && ccs.content.aiProvenance.promptDigest.value === form.aiProvenance.promptSha512, 'IPTC source type, created action and the signed AI provenance');
    assert(!ccBytes.toString('utf8').includes('Acme SRL') && !ccBytes.toString('utf8').includes('1-31-12345-6'), 'no holder data');
    assert(ccBytes.equals(Buffer.from(await (await call(`/api/constancia/public/${sealed.number}.content-credential.json`, {}, false, false)).arrayBuffer())), 'byte-identical on every download');
    // the same content credential travels inside the PDF/A, as a second Associated File next to the .cod
    const pdfList = sh(`pdfdetach -list ${path.join(tmp, 'c.pdf')}`).toString();
    assert(pdfList.includes(`${sealed.number}.cod`) && pdfList.includes(`${sealed.number}.content-credential.json`), 'the PDF carries the .cod and the content credential');
    fs.mkdirSync(path.join(tmp, 'att'));
    sh(`pdfdetach -saveall -o ${path.join(tmp, 'att')} ${path.join(tmp, 'c.pdf')}`);
    const fromPdf = fs.readFileSync(path.join(tmp, 'att', `${sealed.number}.content-credential.json`));
    assert(fromPdf.equals(ccBytes), 'the embedded manifest is byte-identical to the download');
    assert(require(path.join(root, 'sdk/js')).verifyCredential(JSON.parse(fromPdf.toString('utf8')), did).ok, 'and verifies with the SDK after extracting it from the PDF');
    assert(page.includes('También va dentro del PDF de la constancia') && page.includes('pdfdetach'), 'the verify page says the manifest is inside the PDF');
    // the in-browser checker (/verificar-manifiesto) core, run under Node: finds the manifest inside the PDF and verifies it
    const manifestCore = require(path.join(root, 'components/constancia-manifest.js'));
    const readPdf = await manifestCore.readManifest(new Uint8Array(fs.readFileSync(path.join(tmp, 'c.pdf'))));
    assert(readPdf.from === 'pdf' && manifestCore.jcs(readPdf.credential) === ccBytes.toString('utf8'), 'the browser checker extracts the exact manifest from the PDF');
    assert((await manifestCore.verifyCredential(readPdf.credential, did)).ok, 'and verifies its signature against did.json');
    const forged = JSON.parse(ccBytes.toString('utf8')); forged.credentialSubject.content.digitalSourceType = forged.credentialSubject.content.digitalSourceType.replace('compositeWithTrainedAlgorithmicMedia', 'digitalCreation');
    assert.equal((await manifestCore.verifyCredential(forged, did)).reason, 'signature_mismatch', 'a manifest edited to hide the AI use fails');
    await assert.rejects(manifestCore.readManifest(new Uint8Array(Buffer.from('{"hola":1}'))), /no es una credencial de contenido/, 'other JSON is refused with a clear message');
    const rfcPk = Buffer.from('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a', 'hex'), rfcSig = Buffer.from('e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b', 'hex');
    assert(await manifestCore.ed25519Fallback(new Uint8Array(rfcPk), new Uint8Array(0), new Uint8Array(rfcSig)) && !(await manifestCore.ed25519Fallback(new Uint8Array(rfcPk), new Uint8Array([1]), new Uint8Array(rfcSig))), 'the BigInt Ed25519 fallback passes the RFC 8032 vector');
    r = await call('/constancias', {}, false, false); const landing = await r.text();
    assert(r.ok && /default-src 'none'/.test(r.headers.get('content-security-policy')) && landing.includes('Tokeniza lo que creas con IA') && landing.includes('href="/#constancias"') && landing.includes('href="/verificar-manifiesto"'), 'public landing /constancias');
    assert(!landing.includes('Acme') && !landing.includes('cliente@') && !landing.includes('http://') && landing.includes('<link rel="canonical" href="https://hashcodcodespace.dev/constancias">'), 'landing: no holder data, https only');
    r = await call('/verificar-manifiesto', {}, false, false); const mPage = await r.text();
    assert(r.ok && /default-src 'none'/.test(r.headers.get('content-security-policy')) && mPage.includes('id="cvm-drop"') && mPage.includes('/components/constancia-manifest.js') && !mPage.includes('http://'), 'the checker page: strict CSP, https only');
    assert(page.includes(`/api/constancia/public/${sealed.number}.content-credential.json`), 'the verify page offers it');
    assert(page.includes('id="cv-cc"') && page.includes('Asistido por IA') && page.includes('Modelo &lt;de&gt; prueba') && page.includes('href="https://hashcodcodespace.dev/vocab/digital-source-type#compositeWithTrainedAlgorithmicMedia"') && !page.includes('http://cv.iptc'), 'the verify page explains the content credential in Spanish, https only');
    const vocab = await (await call('/vocab/digital-source-type', {}, false, false)).json();
    assert(vocab.terms.some(t => t.id === ccs.content.digitalSourceType), 'the https source-type URL resolves on the platform');
    assert((await call(`/api/constancia/file/${sealed.number}.pdf`, {}, false, false)).status !== 200, 'tool files are not public');
    // CLI (after a pause: the checks above use most of the 40-requests-per-10-s API burst allowed per IP)
    await sleep(10500);
    fs.writeFileSync(path.join(tmp, 'asset.bin'), 'asset');
    const cli = (await runAsync('php', [...phpTlsArgs(tls), 'bin/hcod', 'verify', sealed.number, '--base', base, '--ca', path.join(tsaDir, 'cacert.pem'), '--asset', path.join(tmp, 'asset.bin')], { cwd: root })).stdout;
    assert(cli.includes('all checks passed') && (cli.match(/ ✓ /g) || []).length === 5 && cli.includes('el archivo coincide'), 'hcod verify passes the five checks and the asset file');
    fs.writeFileSync(path.join(tmp, 'other.bin'), 'different');
    fs.writeFileSync(path.join(tmp, 'prompt.txt'), 'Escribe un poema'); fs.writeFileSync(path.join(tmp, 'wrong-prompt.txt'), 'Otro prompt');
    const withPrompt = (await runAsync('php', [...phpTlsArgs(tls), 'bin/hcod', 'verify', sealed.number, '--base', base, '--ca', path.join(tsaDir, 'cacert.pem'), '--prompt', path.join(tmp, 'prompt.txt')], { cwd: root })).stdout;
    assert(withPrompt.includes('✓ Prompt matches') && withPrompt.includes('model/tool:          Modelo <de> prueba') && withPrompt.includes('human contribution:  Edición final'), 'hcod verify prints the signed AI provenance and checks the prompt');
    let promptFailed = false; try { await runAsync('php', [...phpTlsArgs(tls), 'bin/hcod', 'verify', sealed.number, '--base', base, '--prompt', path.join(tmp, 'wrong-prompt.txt')], { cwd: root }); } catch (e) { promptFailed = e.code === 1; }
    assert(promptFailed, 'hcod verify exits 1 when the prompt does not match');
    // batch of AI creations: per-file provenance on the verify page, in the JSON and in hcod verify --prompt
    const fileHash = text => crypto.createHash('sha512').update(text).digest('hex');
    const batchForm = { ...form, ownerEmail: 'lote@acme.example', digest: undefined, assetType: 'output', manifest: [{ path: 'img/uno.png', sha512: fileHash('uno') }, { path: 'img/dos.png', sha512: fileHash('dos') }],
      aiProvenanceFiles: [{ path: 'img/dos.png', generator: 'Generador <B>', promptSha512: fileHash('prompt dos') }, { path: 'img/uno.png', humanContribution: 'Recorte' }] };
    r = await call('/api/constancia/seal', { method: 'POST', json: batchForm }); const batch = await r.json();
    assert(batch.ok, 'a batch constancia with per-file provenance is issued: ' + JSON.stringify(batch));
    const batchPage = await (await call(`/verify/${batch.number}`, {}, false, false)).text();
    assert(batchPage.includes('Por archivo del lote') && batchPage.includes(`data-sha512="${fileHash('dos')}"`) && batchPage.includes(`data-prompt="${fileHash('prompt dos')}"`) && batchPage.includes('Generador &lt;B&gt;'), 'verify page lists the per-file provenance, tied to each file hash, escaped');
    const batchPub = await (await call(`/api/constancia/public/${batch.number}`, {}, false, false)).json();
    assert.deepEqual(batchPub.aiProvenanceFiles.map(f => f.path), ['img/dos.png', 'img/uno.png'], 'public JSON carries the per-file provenance sorted by path');
    const batchCc = await (await call(`/api/constancia/public/${batch.number}.content-credential.json`, {}, false, false)).json();
    const ccFiles = batchCc.credentialSubject.content.files;
    assert(require(path.join(root, 'sdk/js')).verifyCredential(batchCc, did).ok && batchCc.credentialSubject.content.merkleRoot === batch.merkleRoot, 'batch content credential: signed, with the Merkle root');
    assert(ccFiles.length === 2 && ccFiles.find(f => f.path === 'img/dos.png').digest.value === fileHash('dos') && ccFiles.find(f => f.path === 'img/dos.png').aiProvenance.generator === 'Generador <B>' && ccFiles.find(f => f.path === 'img/uno.png').aiProvenance.humanContribution === 'Recorte', 'one entry per file, each with its own signed provenance');
    await sleep(10500);   // the hcod CLI below does not retry 429: stay under the per-IP API burst limit
    fs.writeFileSync(path.join(tmp, 'prompt-dos.txt'), 'prompt dos');
    const batchCli = (await runAsync('php', [...phpTlsArgs(tls), 'bin/hcod', 'verify', batch.number, '--base', base, '--ca', path.join(tsaDir, 'cacert.pem'), '--prompt', path.join(tmp, 'prompt-dos.txt')], { cwd: root })).stdout;
    assert(batchCli.includes('(file img/dos.png)') && batchCli.includes('AI provenance per file of the batch') && batchCli.includes('model/tool:          Generador <B>'), 'hcod verify finds which file of the batch the prompt belongs to');
    let failed = false; try { await runAsync('php', [...phpTlsArgs(tls), 'bin/hcod', 'verify', sealed.number, '--base', base, '--asset', path.join(tmp, 'other.bin')], { cwd: root }); } catch (e) { failed = e.code === 1; }
    assert(failed, 'hcod verify exits 1 when the asset does not match');
    // revoke
    r = await call('/api/constancia/revoke', { method: 'POST', json: { number: sealed.number, reason: 'prueba' } }); assert(r.ok, 'revocation accepted');
    assert((await (await call(`/badge/${sealed.number}.svg`, {}, false, false)).text()).includes(`${sealed.number} · revocada`), 'the badge turns red once revoked');
    for (let i = 0; i < 40 && !hooks.some(h => h.headers['x-hashcod-event'] === 'constancia.revoked'); i++) await sleep(100);
    const issuedHook = hooks.find(h => h.headers['x-hashcod-event'] === 'constancia.issued' && h.body.includes(sealed.number));
    const revokedHook = hooks.find(h => h.headers['x-hashcod-event'] === 'constancia.revoked');
    assert(issuedHook && signed(issuedHook) && JSON.parse(issuedHook.body).data.verifyUrl.endsWith('/verify/' + sealed.number) && !issuedHook.body.includes('Acme SRL'), 'constancia.issued delivered, signed, without holder data');
    assert(revokedHook && signed(revokedHook) && JSON.parse(revokedHook.body).data.status === 'revocada', 'constancia.revoked delivered and signed');
    r = await call(`/api/constancia/public/${sealed.number}`, {}, false, false); const rev = await r.json(); assert(rev.status === 'revocada' && rev.ledgerIntact, 'public status turns revocada and the ledger stays intact');
    assert.equal((await (await asAccount(OWNER, '/api/constancia/mine')).json()).items.length, 0, 'accounts only see approved (vigente) constancias');
    assert((await (await call(`/verify/${sealed.number}`, {}, false, false)).text()).includes('REVOCADA'), 'verify page says REVOCADA');
    // private visibility hides holder and asset
    r = await call('/api/constancia/seal', { method: 'POST', json: { ...form, visibility: 'private' } }); const priv = await r.json();
    const privPage = await (await call(`/verify/${priv.number}`, {}, false, false)).text();
    assert.equal((await call(`/api/constancia/public/${priv.number}.jsonld`, {}, false, false)).status, 403, 'a private constancia has no public JSON-LD');
    assert.equal((await call(`/api/constancia/public/${priv.number}.ots`, {}, false, false)).status, 403, 'nor a public .ots');
    assert.equal((await call(`/api/constancia/public/${priv.number}.content-credential.json`, {}, false, false)).status, 403, 'nor a public content credential');
    assert(!privPage.includes('.jsonld'), 'and its page offers no download');
    const privBadge = await (await call(`/badge/${priv.number}.svg`, {}, false, false)).text();
    assert(privBadge.includes(`${priv.number} · vigente`) && !privBadge.includes('Acme') && !privBadge.includes('Modelo X'), 'a private constancia badge has no holder or asset data');
    assert(!privPage.includes('Acme SRL') && !privPage.includes('Modelo X') && privPage.includes('Constancia privada'), 'private constancias hide holder and asset');
    assert((await call(`/api/constancia/public/${priv.number}.cod`, {}, false, false)).status === 403, 'private .cod is not public');
    // batch verification API for integrators (open CORS, no session)
    const pre = await fetch(base + '/api/constancia/public/verify-batch', { method: 'OPTIONS', headers: { Origin: 'https://integrador.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
    assert(pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*' && /POST/.test(pre.headers.get('access-control-allow-methods')), 'CORS preflight');
    const batchCall = items => fetch(base + '/api/constancia/public/verify-batch', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://integrador.example' }, body: JSON.stringify({ items }) });
    r = await batchCall([{ number: batch.number, sha512: fileHash('dos') }, { number: batch.number, sha512: fileHash('otro') }, sealed.number, { number: priv.number, sha512: fileHash('asset') }, 'HC-2026-999999', 'no-es-numero', { number: batch.number, sha512: 'zz' }]);
    const vb = await r.json();
    assert(r.ok && vb.ok && vb.count === 7 && r.headers.get('access-control-allow-origin') === '*', 'batch answers every item');
    const [ok1, wrong, revoked, privItem, missing, badNum, badSha] = vb.results;
    assert(ok1.found && ok1.valid && ok1.status === 'vigente' && ok1.fileMatch === true && ok1.checks.length >= 5 && ok1.checks.every(c => c.ok) && ok1.aiProvenanceFiles === undefined, 'a vigente constancia with one of its files: valid and matching');
    assert.equal(wrong.fileMatch, false, 'a different file does not match');
    assert(revoked.found && revoked.status !== 'vigente' && revoked.valid === false, 'a revoked constancia is reported as not valid');
    assert(privItem.found && privItem.fileMatch === null && privItem.aiProvenance === undefined, 'private constancias are never a file oracle');
    assert(missing.found === false && badNum.error === 'invalid_number' && badSha.error === 'invalid_sha512', 'unknown and malformed items are reported, not fatal');
    // repeated items cost nothing extra: one ledger walk and one package check per constancia and request
    let t0 = Date.now(); r = await batchCall(Array(50).fill(batch.number)); const fifty = await r.json(); const repeatedMs = Date.now() - t0;
    t0 = Date.now(); await batchCall([batch.number]); const singleMs = Date.now() - t0;
    assert(fifty.count === 50 && fifty.results.every(x => x.valid), 'fifty repeats answered');
    assert(repeatedMs < singleMs * 4 + 400, `fifty repeats cost about one verification (${repeatedMs} ms vs ${singleMs} ms)`);
    assert.equal((await batchCall([])).status, 400, 'empty batch refused');
    assert.equal((await batchCall(Array(51).fill(batch.number))).status, 400, 'more than 50 refused');
    assert.equal((await fetch(base + '/api/constancia/public/verify-batch')).status, 405, 'GET is not allowed');
    receiver.close();

    // integrator API keys for verify-batch: created once by the admin (shown once), own quota, usage counted, revocable
    await sleep(10500);
    assert.equal((await call('/api/constancia/apikeys', {}, true, false)).status, 403, 'API keys are admin-only');
    r = await call('/api/constancia/apikeys', { method: 'POST', json: { action: 'create', name: 'Banco Ejemplo', perMinute: 5 } });
    assert.equal(r.status, 422, 'quota below the minimum refused');
    r = await call('/api/constancia/apikeys', { method: 'POST', json: { action: 'create', name: 'Banco Ejemplo', perMinute: 12 } });
    const created2 = await r.json();
    assert(r.status === 201 && /^hck_[a-f0-9]{48}$/.test(created2.secret), 'key created and shown once');
    const apiKey = created2.secret;
    // rawFetch: this check must SEE the 429 (the global fetch wrapper above retries 429s on purpose)
    const keyed = (items, key = apiKey) => rawFetch(base + '/api/constancia/public/verify-batch', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify({ items }) });
    r = await keyed([batch.number, sealed.number]);
    assert(r.ok && r.headers.get('x-ratelimit-limit') === '12' && (await r.json()).count === 2, 'a keyed batch uses the key quota');
    assert.equal((await keyed([batch.number], 'hck_' + '0'.repeat(48))).status, 401, 'an unknown key is refused (no silent fallback)');
    // sliding window: the exact cut depends on where the minute boundary falls, so expect it between the quota and twice it
    let keyStatuses = [];
    for (let i = 0; i < 24 && !keyStatuses.includes(429); i++) keyStatuses.push((await keyed([batch.number])).status);
    const allowedByKey = keyStatuses.indexOf(429);
    assert(allowedByKey >= 10 && keyStatuses.slice(0, allowedByKey).every(x => x === 200), 'the key has its own per-minute quota: ' + keyStatuses.join(','));
    // and, without a key, the same client is still limited by the anonymous quota (10/min) in that minute
    const anon = []; for (let i = 0; i < 12 && !anon.includes(429); i++) anon.push((await rawFetch(base + '/api/constancia/public/verify-batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [batch.number] }) })).status);
    assert(anon.includes(429), 'anonymous requests keep the lower quota: ' + anon.join(','));
    const keys = (await (await call('/api/constancia/apikeys')).json()).keys;
    const mineKey = keys.find(k => k.id === created2.key.id);
    assert(mineKey && mineKey.requestsToday >= 11 && mineKey.items30 >= 12 && !JSON.stringify(keys).includes(apiKey), 'daily usage is counted and the key is never listed: ' + JSON.stringify(mineKey));
    r = await call('/api/constancia/apikeys', { method: 'POST', json: { action: 'revoke', id: created2.key.id } });
    assert((await r.json()).ok && (await keyed([batch.number])).status === 401, 'a revoked key stops working');

    // self-service requests: an account (Pro) sends the hash + details; the admin issues or rejects from the queue
    await sleep(10500);   // stay under the per-IP API burst limit (40 requests / 10 s)
    const OWNER_PRO = `${OWNER}; hashcod_platform_period_v1=${proCookie}; hashcod_policy_consent_v1=${consent}`;
    const askAs = (cookie, json) => fetch(base + '/api/constancia/mine/requests', { method: json ? 'POST' : 'GET', headers: { Cookie: cookie, Origin: base, ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined });
    const reqForm = { holderType: 'persona_fisica', holderName: 'Ana Creadora', assetName: 'Ilustración IA', assetType: 'output', version: '1', aiUse: 'generated',
      aiProvenance: { generator: 'Generador X', promptSha512: fileHash('un gato astronauta') }, visibility: 'public', declaration: true, digest: fileHash('ilustracion') };
    assert.equal((await askAs(OWNER, reqForm)).status, 403, 'self-service requests need Hashcod Pro');
    assert.equal((await fetch(base + '/api/constancia/mine/requests', { method: 'POST', headers: { Cookie: OWNER_PRO, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify(reqForm) })).status, 403, 'cross-site POST refused');
    r = await askAs(OWNER_PRO, { ...reqForm, holderName: '', digest: 'zz' });
    const badReq = await r.json();
    assert(r.status === 422 && badReq.fields?.holderName && badReq.fields?.asset, 'the same validation as the issuing form: ' + r.status + ' ' + JSON.stringify(badReq));
    r = await askAs(OWNER_PRO, { ...reqForm, admin: true, status: 'issued' }); const sent = await r.json();
    assert(r.status === 201 && sent.request.status === 'pending', 'request stored as pending (extra fields ignored)');
    const mineReqs = await (await askAs(OWNER_PRO)).json();
    assert(mineReqs.requests.length === 1 && mineReqs.requests[0].assetName === 'Ilustración IA' && !('payload' in mineReqs.requests[0]), 'the account sees its request');
    assert.equal((await askAs(OTHER)).status, 200, 'another account can list (its own, empty)');
    assert.equal((await (await askAs(OTHER)).json()).requests.length, 0, 'never other accounts\' requests');
    for (let i = 0; i < 4; i++) await askAs(OWNER_PRO, { ...reqForm, assetName: 'extra ' + i, digest: fileHash('extra' + i) });
    r = await askAs(OWNER_PRO, { ...reqForm, digest: fileHash('sexta') });
    assert(r.status === 422 && /pendientes/.test((await r.json()).error), 'at most 5 pending requests per account');
    assert.equal((await call('/api/constancia/requests', {}, true, false)).status, 403, 'the queue is admin-only');
    const queue = await (await call('/api/constancia/requests')).json();
    const target = queue.requests.find(q => q.id === sent.request.id);
    assert(target && target.ownerEmail === 'cliente@acme.example' && target.payload.digest === reqForm.digest && target.payload.aiProvenance.promptDigest.value === reqForm.aiProvenance.promptSha512, 'admin sees owner, hash and provenance');
    // issue over the account's hash (no file at the admin side), then close the request
    r = await call('/api/constancia/seal', { method: 'POST', json: { ...target.payload, ownerEmail: target.ownerEmail, declaration: true, holderDid: '' } });
    const fromReq = await r.json();
    assert(r.ok && fromReq.digest === reqForm.digest, 'the constancia commits to the hash the account sent: ' + JSON.stringify(fromReq).slice(0, 200));
    r = await call('/api/constancia/requests', { method: 'POST', json: { action: 'issued', id: queue.requests.find(q => q.assetName === 'extra 0').id, number: fromReq.number } });
    assert.equal(r.status, 422, 'a constancia over another hash cannot close a different request');
    r = await call('/api/constancia/requests', { method: 'POST', json: { action: 'issued', id: target.id, number: fromReq.number } });
    assert(r.ok && (await r.json()).request.status === 'issued', 'request closed as issued');
    r = await call('/api/constancia/requests', { method: 'POST', json: { action: 'reject', id: queue.requests.find(q => q.assetName === 'extra 1').id, reason: 'no' } });
    assert.equal(r.status, 422, 'a rejection needs a reason');
    r = await call('/api/constancia/requests', { method: 'POST', json: { action: 'reject', id: queue.requests.find(q => q.assetName === 'extra 1').id, reason: 'El archivo no corresponde a la obra.' } });
    assert(r.ok, 'rejected with a reason');
    const after = (await (await askAs(OWNER_PRO)).json()).requests;
    assert(after.some(q => q.status === 'issued' && q.number === fromReq.number) && after.some(q => q.status === 'rejected' && q.reason.includes('no corresponde')), 'the account sees the result');
    // «Novedades»: resolved requests are new until the account marks them as seen (same-origin only, kept on the server)
    assert(after.filter(q => q.status !== 'pending').every(q => q.isNew === true) && after.filter(q => q.status === 'pending').every(q => q.isNew === false), 'issued and rejected requests are flagged as new');
    const unseenUrl = base + '/api/constancia/mine/requests/unseen';
    let un = await fetch(unseenUrl, { headers: { Cookie: OWNER_PRO } });
    assert(un.ok && (await un.json()).unseen === after.filter(q => q.status !== 'pending').length && /private, max-age=60/.test(un.headers.get('cache-control')), 'the seal button counter: unseen updates, privately cached 60 s');
    assert.equal((await fetch(unseenUrl)).status, 401, 'the counter needs a session');
    const seenUrl = base + '/api/constancia/mine/requests/seen';
    assert.equal((await fetch(seenUrl, { method: 'POST', headers: { Cookie: OWNER_PRO, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' })).status, 403, 'marking as seen needs the same origin');
    assert.equal((await fetch(seenUrl, { method: 'POST', headers: { Cookie: OWNER, Origin: base, 'Content-Type': 'application/json' }, body: '{}' }).then(x => x.json())).ok, true, 'any signed-in account can mark its updates as seen');
    assert.equal((await fetch(seenUrl, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: '{}' })).status, 401, 'not without a session');
    assert((await (await askAs(OWNER_PRO)).json()).requests.every(q => q.isNew === false), 'after marking, nothing is new');
    assert.equal((await (await fetch(unseenUrl, { headers: { Cookie: OWNER_PRO } })).json()).unseen, 0, 'and the counter is 0');
    assert.match((await fetch(unseenUrl, { headers: { Cookie: OWNER_PRO } })).headers.get('vary') || '', /\bCookie\b/, 'the private counter varies by session cookie');
    // a 200-file batch with provenance per file is larger than 256 KB and must still be accepted (limit 1 MB)
    const bigManifest = Array.from({ length: 200 }, (_, i) => ({ path: `serie/obra-${String(i).padStart(3, '0')}-${'ñ'.repeat(120)}.png`, sha512: fileHash('obra' + i) }));
    const bigBody = { ...reqForm, assetName: 'Serie grande', digest: undefined, manifest: bigManifest,
      aiProvenanceFiles: bigManifest.map(f => ({ path: f.path, generator: 'Generador ' + 'é'.repeat(100), humanContribution: 'Retoque ' + 'á'.repeat(400), promptSha512: fileHash('prompt ' + f.path) })) };
    assert(Buffer.byteLength(JSON.stringify(bigBody)) > 262144, 'the batch request is over 256 KB');
    r = await askAs(OWNER_PRO, bigBody);
    assert.equal(r.status, 201, 'a 200-file batch with provenance per file is accepted: ' + (await r.clone().text()).slice(0, 200));
    // public transparency register: signed ledger head, intact chain, counts, history — no holder data
    r = await call('/transparencia', {}, false, false); const tpage = await r.text();
    assert(r.ok && /default-src 'none'/.test(r.headers.get('content-security-policy')) && tpage.includes('Cadena del libro íntegra') && tpage.includes('Cómo comprobar que el libro no se reescribió') && !tpage.includes('Acme') && !tpage.includes('Ana Creadora'), 'transparency page: intact chain, steps, no holder data');
    const tres = await call('/api/constancia/public/transparency', {}, false, false);
    assert.match(tres.headers.get('cache-control'), /public, max-age=60/, 'the transparency JSON keeps its public 60 s cache (constanciaJson no longer overrides it)');
    const tjson = await tres.json();
    assert(tjson.ok && tjson.ledger.intact && tjson.ledger.entries >= tjson.constancias.total && tjson.constancias.total >= 3 && tjson.constancias.revoked >= 1 && tjson.history.length >= 1, 'transparency JSON: counts and history ' + JSON.stringify(tjson.constancias));
    assert(tjson.head && tjson.headChecks.signature === true && tjson.headChecks.fingerprint === true, 'the published head verifies (signature and fingerprint)');
    assert(!JSON.stringify(tjson).includes('Acme SRL'), 'no holder data in the JSON');
    console.log('Constancia HTTP: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }   // nothing (e.g. a webhook receiver left open on failure) keeps the run alive
})();
