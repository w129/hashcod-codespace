'use strict';
// Relevo de IA (ai-relay/, docs/AI_CHAT.md), real de punta a punta: se compila el servicio en Go, PHP (router.php) hace de puerta
// con cookies de sesión selladas de verdad, y las peticiones van a los 10 proveedores reales con una clave inválida: cada uno
// responde con su error real (no hay claves de prueba). La parte en vivo (SSE que llega por trozos) se prueba además contra un
// servidor local que habla el formato documentado de OpenAI y de Anthropic, porque sin una clave válida ningún proveedor responde.
//   node tests/e2e/test_ai_relay.js
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), http = require('node:http'), net = require('node:net');
const root = path.resolve(__dirname, '../..');

const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const waitFor = async (url, ms = 20000) => { const end = Date.now() + ms; for (;;) { try { const r = await fetch(url); if (r.status < 500) return; } catch {} if (Date.now() > end) throw new Error('no arrancó: ' + url); await new Promise(r => setTimeout(r, 150)); } };

// Petición al relevo con el Host y el Origin de la propia página (como llega desde Caddy).
function call(port, route, { body, key, cookie, origin, xrw = true, raw = false } = {}) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body || {}));
    const headers = { 'Content-Type': 'application/json', 'Content-Length': data.length, Host: `127.0.0.1:${port}`, Origin: origin || `http://127.0.0.1:${port}`, 'User-Agent': 'HashcodRelayTest/1' };
    if (xrw) headers['X-Requested-With'] = 'XMLHttpRequest';
    if (key) headers['X-Hashcod-Ai-Key'] = key;
    if (cookie) headers.Cookie = cookie;
    const t0 = Date.now(), chunks = [];
    const req = http.request({ host: '127.0.0.1', port, path: route, method: 'POST', headers }, res => {
      res.on('data', c => chunks.push({ at: Date.now() - t0, text: c.toString('utf8') }));
      res.on('end', () => {
        const text = chunks.map(c => c.text).join('');
        resolve({ status: res.statusCode, type: res.headers['content-type'] || '', chunks, text, json: raw ? null : (() => { try { return JSON.parse(text); } catch { return null; } })() });
      });
    });
    req.on('error', reject);
    req.end(data);
  });
}
const events = text => text.split('\n\n').filter(Boolean).map(b => { const ev = /^event: (.+)$/m.exec(b)?.[1]; const d = /^data: (.+)$/m.exec(b)?.[1]; return { ev, data: d ? JSON.parse(d) : null }; });

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-relay-'));
  const procs = [];
  try {
    // 1) El servicio, compilado de su código.
    const bin = path.join(tmp, 'ai-relay');
    execFileSync('go', ['build', '-o', bin, '.'], { cwd: path.join(root, 'ai-relay'), stdio: 'inherit' });
    const phpPort = await freePort(), relayPort = await freePort(), fakePort = await freePort(), fakeRelayPort = await freePort();
    const env = { ...process.env, HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true',
      L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/x' };
    const php = spawn('php', ['-S', `127.0.0.1:${phpPort}`, 'router.php'], { cwd: root, env, stdio: 'ignore' }); procs.push(php);
    const relay = spawn(bin, ['-addr', `127.0.0.1:${relayPort}`], { env: { ...process.env, AI_RELAY_GATE: `http://127.0.0.1:${phpPort}/api/ai-chat-gate` }, stdio: 'ignore' }); procs.push(relay);
    await waitFor(`http://127.0.0.1:${relayPort}/api/ai-chat/health`);
    await waitFor(`http://127.0.0.1:${phpPort}/api/ai-chat-gate`);
    const host = `127.0.0.1:${relayPort}`, now = Math.floor(Date.now() / 1000);
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env }).trim();
    // La aceptación de la política de uso la tiene cualquier visita de la plataforma (sin ella PHP no atiende nada).
    const consent = h => 'hashcod_policy_consent_v1=' + seal({ kind: 'policy-consent-v1', host: h, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now });
    const cookie = consent(host) + '; hashcod_auth_v1=' + seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-RELAY-2026', exp: now + 3600, ca: 0, ep: 0 });
    const msg = provider => ({ provider, model: { claude: 'claude-haiku-5-5', chatgpt: 'gpt-5-mini', gemini: 'gemini-2.5-flash', mistral: 'mistral-small-latest', deepseek: 'deepseek-chat', grok: 'grok-3-mini', meta: 'Llama-3.3-70B-Instruct', perplexity: 'sonar', qwen: 'qwen-turbo', copilot: 'openai/gpt-4.1-mini' }[provider], messages: [{ role: 'user', content: 'Hola' }] });

    // 2) La puerta: sin sesión, desde otro sitio, sin clave, con una IA o un modelo que no existen.
    let r = await call(relayPort, '/api/ai-chat/stream', { body: msg('claude'), key: 'sk-test-invalida-0000', cookie: consent(host) });
    assert.ok([401, 403].includes(r.status), JSON.stringify(r.json)); assert.match(r.json.error, /[Ii]nicia (la )?sesión/, 'sin sesión: lo dice la propia plataforma');
    r = await call(relayPort, '/api/ai-chat/stream', { body: msg('claude'), key: 'sk-test-invalida-0000', cookie, origin: 'https://otro-sitio.example' });
    assert.equal(r.status, 403);
    r = await call(relayPort, '/api/ai-chat/stream', { body: msg('claude'), key: 'sk-test-invalida-0000', cookie, xrw: false });
    assert.equal(r.status, 403);
    r = await call(relayPort, '/api/ai-chat/stream', { body: msg('claude'), cookie });
    assert.equal(r.status, 400, JSON.stringify(r.json)); assert.match(r.json.error, /Falta la clave/);
    r = await call(relayPort, '/api/ai-chat/stream', { body: { ...msg('claude'), provider: 'evil' }, key: 'sk-test-invalida-0000', cookie });
    assert.equal(r.status, 400); assert.match(r.json.error, /no está en la lista/);
    r = await call(relayPort, '/api/ai-chat/stream', { body: { ...msg('claude'), model: '../../x' }, key: 'sk-test-invalida-0000', cookie });
    assert.equal(r.status, 400);

    // 3) Los 10 proveedores reales, con una clave inválida: cada uno contesta con su error real y el chat lo explica.
    const seen = {};
    // En este entorno de pruebas la red intercepta los hosts de GitHub (models.github.ai responde «OK» a todo): Copilot no se puede
    // comprobar contra GitHub desde aquí, y se dice; el relevo sí debe tratar esa respuesta rara como error, no como respuesta vacía.
    const ghProbe = await fetch('https://models.github.ai/catalog/models').then(async x => ({ type: x.headers.get('content-type') || '', text: await x.text() })).catch(() => null);
    const githubIntercepted = !!ghProbe && /text\/plain/.test(ghProbe.type) && ghProbe.text.trim() === 'OK';
    for (const p of ['claude', 'chatgpt', 'gemini', 'mistral', 'deepseek', 'grok', 'meta', 'perplexity', 'qwen', 'copilot']) {
      r = await call(relayPort, '/api/ai-chat/stream', { body: msg(p), key: 'hc-clave-invalida-de-prueba-0000', cookie });
      if (p === 'copilot' && githubIntercepted) {
        assert.equal(r.status, 502); assert.match(r.json.error, /Respuesta inesperada de Copilot/);
        seen[p] = 'NO COMPROBABLE AQUÍ: la red de este entorno intercepta GitHub (respuesta rara → error claro, no vacío)';
        continue;
      }
      seen[p] = `${r.status} ${r.json?.status} ${r.json?.keyProblem} · ${r.json?.detail || r.json?.error}`;
      assert.equal(r.status, 502, `${p}: ${r.text.slice(0, 200)}`);
      assert.ok([400, 401, 403].includes(r.json.status), `${p}: estado ${r.json.status}`);
      assert.equal(r.json.keyProblem, true, `${p}: la clave inválida se reconoce como tal (${r.json.detail})`);
      assert.match(r.json.error, /clave .* no es válida/);
    }
    console.log('Proveedores reales con clave inválida:\n  ' + Object.entries(seen).map(([k, v]) => `${k.padEnd(10)} ${v.slice(0, 120)}`).join('\n  '));
    r = await call(relayPort, '/api/ai-chat/models', { body: { provider: 'claude' }, key: 'hc-clave-invalida-de-prueba-0000', cookie });
    assert.equal(r.status, 502); assert.equal(r.json.keyProblem, true);
    r = await call(relayPort, '/api/ai-chat/models', { body: { provider: 'perplexity' }, key: 'hc-clave-invalida-de-prueba-0000', cookie });
    assert.equal(r.status, 200); assert.deepEqual(r.json.models, ['sonar', 'sonar-pro', 'sonar-reasoning-pro'], 'Perplexity no tiene lista: los suyos');
    // El catálogo de GitHub Models (Copilot) es público: con cualquier token devuelve la lista real.
    if (!githubIntercepted) {
      r = await call(relayPort, '/api/ai-chat/models', { body: { provider: 'copilot' }, key: 'hc-clave-invalida-de-prueba-0000', cookie });
      assert.equal(r.status, 200); assert.equal(r.json.listed, true); assert.ok(r.json.models.some(m => m.startsWith('openai/')), 'catálogo real de GitHub Models');
    }

    // 4) En vivo: un servidor local en el formato documentado manda la respuesta por trozos con pausas; el relevo la pasa al
    //    momento (no al final) y la normaliza, para OpenAI y para Anthropic.
    const fake = http.createServer((req, res) => {
      let b = ''; req.on('data', c => { b += c; }); req.on('end', async () => {
        const isAnthropic = req.url.startsWith('/claude/');
        assert.equal(isAnthropic ? req.headers['x-api-key'] : req.headers.authorization, isAnthropic ? 'sk-ok-0000000000' : 'Bearer sk-ok-0000000000');
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const parts = isAnthropic
          ? ['{"type":"message_start","message":{"usage":{"input_tokens":11}}}', '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Uno "}}', '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"dos"}}', '{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}', '{"type":"message_stop"}']
          : ['{"choices":[{"delta":{"content":"Uno "}}]}', '{"choices":[{"delta":{"content":"dos"}}]}', '{"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":11,"completion_tokens":3}}', '[DONE]'];
        for (const p of parts) { res.write(`data: ${p}\n\n`); await new Promise(z => setTimeout(z, 250)); }
        res.end();
      });
    });
    await new Promise(z => fake.listen(fakePort, '127.0.0.1', z));
    const relay2 = spawn(bin, ['-addr', `127.0.0.1:${fakeRelayPort}`], { env: { ...process.env, AI_RELAY_GATE: `http://127.0.0.1:${phpPort}/api/ai-chat-gate`, AI_RELAY_TEST_BASE: `http://127.0.0.1:${fakePort}` }, stdio: 'ignore' }); procs.push(relay2);
    await waitFor(`http://127.0.0.1:${fakeRelayPort}/api/ai-chat/health`);
    const cookie2 = consent(`127.0.0.1:${fakeRelayPort}`) + '; hashcod_auth_v1=' + seal({ kind: 'auth-v1', host: `127.0.0.1:${fakeRelayPort}`, uid: crypto.randomUUID(), email: 'HC4K-RELAY-2026', exp: now + 3600, ca: 0, ep: 0 });
    for (const p of ['chatgpt', 'claude']) {
      r = await call(fakeRelayPort, '/api/ai-chat/stream', { body: msg(p), key: 'sk-ok-0000000000', cookie: cookie2, raw: true });
      assert.equal(r.status, 200); assert.match(r.type, /text\/event-stream/);
      const evs = events(r.text);
      assert.deepEqual(evs.map(e => e.ev), ['open', 'text', 'text', 'usage', 'done'], `${p}: ${r.text}`);
      assert.equal(evs.filter(e => e.ev === 'text').map(e => e.data.t).join(''), 'Uno dos');
      assert.deepEqual(evs.find(e => e.ev === 'usage').data, { input: 11, output: 3 });
      const first = r.chunks.find(c => c.text.includes('"Uno "')), last = r.chunks.find(c => c.text.includes('event: done'));
      assert.ok(first && last && last.at - first.at >= 400, `${p}: llega por trozos al momento (${first?.at} → ${last?.at} ms), no todo al final`);
    }
    fake.close();
    console.log('Relevo de IA: puerta de sesión (sin sesión, otro sitio, sin clave, IA o modelo inválidos), errores reales de los proveedores con clave inválida (Copilot solo si la red no intercepta GitHub), lista de modelos y respuesta en vivo por trozos (OpenAI y Anthropic).');
  } finally {
    for (const p of procs) p.kill('SIGTERM');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
