'use strict';
// Consulta por SMS real de punta a punta: router.php por HTTPS (php-cgi), la librería SMS/USSD real con su almacén de archivos, el
// límite y la bitácora RaaS reales, y del otro lado un receptor HTTPS local en el lugar de la API de «SMS Gateway for Android»
// (POST /3rdparty/v1/messages, Basic) para ver exactamente qué SMS saldría. Los webhooks llevan la firma de la app
// (X-Signature = hex HMAC-SHA256(cuerpo + X-Timestamp)).
//  - «PIN opción» responde con el gasto y el límite reales; solo el PIN, las opciones; otra cosa, la ayuda;
//  - sin firma o con otra clave: 401 y ningún SMS; sin SMS_WEBHOOK_SECRET: 503;
//  - un reintento del mismo SMS no se contesta dos veces; remitentes cortos (promociones) no se contestan;
//  - el número de RD sin +1 (como lo da Android) se reconoce.
//   node tests/e2e/test_sms_gateway.js
const assert = require('node:assert/strict');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sms-'));
  let app, gw;
  const key = crypto.randomBytes(20).toString('hex'), user = 'gw' + crypto.randomBytes(3).toString('hex'), pass = crypto.randomBytes(12).toString('hex');
  const sent = [];
  gw = https.createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    let body = ''; req.on('data', c => body += c);
    req.on('end', () => {
      sent.push({ method: req.method, url: req.url, auth: req.headers.authorization, type: req.headers['content-type'], body: JSON.parse(body || 'null') });
      res.writeHead(202, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ id: crypto.randomUUID(), state: 'Pending' }));
    });
  });
  await new Promise(r => gw.listen(0, '127.0.0.1', r));
  const baseEnv = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
    APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_STATE_DATABASE_URL: '',
    HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud', HASHCOD_PEAK_OFF: '1',
    SMS_WEBHOOK_SECRET: key, SMS_GATEWAY_URL: `https://127.0.0.1:${gw.address().port}/3rdparty/v1`, SMS_GATEWAY_USER: user, SMS_GATEWAY_PASSWORD: pass };
  const uid = crypto.randomUUID();
  const local = '829' + (2000000 + crypto.randomInt(7999999)), phone = '+1' + local;
  const dirs = ['platform-raas', 'platform-journal'].map(d => path.join(root, 'data_storage', d));
  const ls = () => dirs.flatMap(d => fs.existsSync(d) ? fs.readdirSync(d).map(f => path.join(d, f)) : []);
  const existing = new Set(ls());
  const keep = ['ussd.json', 'sms-seen.json'].map(f => path.join(root, 'data_storage', 'platform-ussd', f)).map(f => [f, fs.existsSync(f) ? fs.readFileSync(f) : null]);
  const php = code => execFileSync('php', ['-r', code, uid, phone], { cwd: root, encoding: 'utf8', env: { ...process.env, ...baseEnv } });
  try {
    // la cuenta vincula su teléfono (la misma función que usa la tarjeta), con límite US$25 y US$4.25 gastados este mes
    php("require 'platform-sms-lib.php'; ussdLink($argv[1], $argv[2], '4826'); raasBudgetSet(raasAccountBucket($argv[1]), 25.0); pjAppend('u:' . $argv[1], 'raas', 'Abrió una herramienta', 4.25);");
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env: baseEnv, tls });
    const base = app.url;
    let n = 0;
    const sms = async (message, { sender = phone, id = 'm' + (++n) + crypto.randomBytes(4).toString('hex'), sign = key, ts = String(Math.floor(Date.now() / 1000)), event = 'sms:received' } = {}) => {
      const body = JSON.stringify({ deviceId: 'dev1', event, id, payload: { messageId: id, message, sender, recipient: null, simNumber: 1, receivedAt: new Date().toISOString() }, webhookId: 'wh1' });
      const headers = { 'Content-Type': 'application/json', 'User-Agent': 'SMS Gateway for Android' };
      if (sign) Object.assign(headers, { 'X-Timestamp': ts, 'X-Signature': crypto.createHmac('sha256', sign).update(body + ts).digest('hex') });
      const before = sent.length;
      const r = await fetch(base + '/sms', { method: 'POST', headers, body });
      return { status: r.status, body: await r.json(), reply: sent.slice(before) };
    };
    const only = r => { assert.equal(r.reply.length, 1, 'un SMS de respuesta'); return r.reply[0]; };

    let r = await sms('4826 3');
    assert.deepEqual([r.status, r.body], [200, { ok: true, replied: true }]);
    const out = only(r);
    assert.equal(out.method, 'POST'); assert.equal(out.url, '/3rdparty/v1/messages'); assert.match(out.type, /^application\/json/);
    assert.equal(out.auth, 'Basic ' + Buffer.from(user + ':' + pass).toString('base64'), 'Basic con usuario y contraseña de la app');
    assert.deepEqual(out.body, { textMessage: { text: 'Hashcod: Gasto: US$4.25 de US$25.00\nQuedan: US$20.75' }, phoneNumbers: [phone], withDeliveryReport: false, ttl: 3600 });
    assert.equal(only(await sms('4826*1')).body.textMessage.text, 'Hashcod: Limite: US$25.00\nDisponible: US$20.75');
    assert.equal(only(await sms('4826 2', { sender: local })).body.phoneNumbers[0], phone, 'el número sin +1 se reconoce y se contesta en E.164');
    assert.match(only(await sms('4826')).body.textMessage.text, /^Hashcod: PIN correcto\./);
    assert.match(only(await sms('hola')).body.textMessage.text, /^Hashcod: envia tu PIN de 4 digitos/);
    assert.equal(only(await sms('4826 3', { sender: '+18090000002' })).body.textMessage.text, 'Hashcod: Numero no vinculado a ninguna cuenta.');

    // un reintento del mismo SMS: no se contesta otra vez
    r = await sms('4826 3', { id: 'retry-1' }); only(r);
    r = await sms('4826 3', { id: 'retry-1' });
    assert.deepEqual([r.status, r.body, r.reply.length], [200, { ok: true, ignored: 'duplicate' }, 0]);
    // promociones de la operadora (remitente corto o con nombre): nada
    r = await sms('Recarga hoy y gana', { sender: 'CLARO' });
    assert.deepEqual([r.body, r.reply.length], [{ ok: true, ignored: 'sender' }, 0]);
    // otros eventos de la app
    r = await sms('x', { event: 'sms:sent' });
    assert.deepEqual([r.body, r.reply.length], [{ ok: true, ignored: 'event' }, 0]);

    // sin firma, otra clave o timestamp viejo: 401 y ningún SMS
    for (const opts of [{ sign: '' }, { sign: key + 'x' }, { ts: String(Math.floor(Date.now() / 1000) - 900) }]) {
      r = await sms('4826 3', opts);
      assert.deepEqual([r.status, r.body.error, r.reply.length], [401, 'signature', 0]);
    }
    assert.equal((await fetch(base + '/sms')).status, 405, 'solo POST');

    // PIN malo por SMS: cuenta para el bloqueo compartido con el USSD
    assert.equal(only(await sms('1111 3')).body.textMessage.text, 'Hashcod: PIN incorrecto.');
    assert.equal(php("require 'platform-sms-lib.php'; echo ussdGet($argv[1])['fails'];"), '1');
    await app.close(); app = null;

    // sin SMS_WEBHOOK_SECRET el webhook no funciona (cada respuesta cuesta un SMS)
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env: { ...baseEnv, SMS_WEBHOOK_SECRET: '' }, tls });
    const before = sent.length;
    const res = await fetch(app.url + '/sms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.deepEqual([res.status, (await res.json()).error, sent.length - before], [503, 'not_configured', 0]);
    console.log('SMS: webhook firmado de SMS Gateway for Android → respuesta por su API (Basic, textMessage) con gasto y límite reales, ayuda, duplicados, remitentes cortos, firma, sin secreto OK');
  } finally {
    if (app) await app.close();
    gw.close();
    for (const f of ls()) if (!existing.has(f)) fs.rmSync(f, { recursive: true, force: true });
    for (const [f, data] of keep) if (data !== null) fs.writeFileSync(f, data); else fs.rmSync(f, { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
