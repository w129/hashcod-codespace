'use strict';
// Visual check harness: serves the platform (php -S), opens /apps/pi/ with a free period, mocks the model relay with a scripted agent
// and screenshots a scenario.   node tools/shoot.cjs <home|chat|settings|plan|permission> <out.png> [en|es] [WxH]
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const [scenario = 'home', out = '/tmp/pi-shot.png', lang = 'es', size = '1440x900'] = process.argv.slice(2);
const [W, H] = size.split('x').map(Number);
const port = 43000 + Math.floor(Math.random() * 2000);
const server = spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: W, height: H }, locale: lang === 'en' ? 'en-US' : 'es-ES' });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${port}`, url = `http://${host}`;
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url, httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e).slice(0, 300))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
    const configured = scenario !== 'settings' || process.env.PI_CONFIGURED;
    await page.route('**/api/pi-agent/status', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(configured ? { ok: true, configured: true, provider: 'anthropic', model: 'claude-sonnet-5-5' } : { ok: true, configured: false }) }));
    await page.route('**/api/pi-agent/key', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, provider: 'anthropic', model: 'claude-sonnet-5-5' }) }));
    let turn = 0;
    await page.route('**/api/pi-agent/chat', r => {
      turn += 1;
      const script = [
        { text: 'Voy a revisar el proyecto y preparar las notas.', toolCalls: [{ id: 'toolu_1', name: 'update_plan', input: { items: [{ text: 'Leer README.md', status: 'hecho' }, { text: 'Escribir docs/notas.md', status: 'en_curso' }, { text: 'Revisar el resultado', status: 'pendiente' }] } }, { id: 'toolu_2', name: 'read_file', input: { path: 'README.md' } }] },
        { text: 'Ya leí el README. Creo las notas.', toolCalls: [{ id: 'toolu_3', name: 'write_file', input: { path: 'docs/notas.md', content: '# Notas\n\n- Punto uno\n- Punto dos\n' } }, { id: 'toolu_4', name: 'search', input: { query: 'Punto' } }] },
        { text: 'Listo: creé **docs/notas.md** con dos puntos.\n\n```js\nconsole.log("hola");\n```\n\n| Archivo | Estado |\n|---|---|\n| docs/notas.md | creado |', toolCalls: [] },
      ][Math.min(turn, 3) - 1];
      r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...script, stop: script.toolCalls.length ? 'tool' : 'end', usage: { input: 12000 + turn * 3000, output: 300 } }) });
    });
    await page.goto(`${url}/apps/pi/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.app-shell:not(.app-shell-boot)', { timeout: 20000 });
    await sleep(600);
    if (scenario === 'chat' || scenario === 'plan' || scenario === 'permission') {
      const ta = page.locator('textarea, [contenteditable=true]').first();
      await ta.click(); await page.keyboard.type('Crea unas notas a partir del README');
      await page.keyboard.press('Enter');
      await sleep(scenario === 'permission' ? 800 : 2500);
    }
    await page.screenshot({ path: out });
    console.log('saved', out, errors.length ? 'ERRORS: ' + errors.join(' | ') : 'no console errors');
  } finally { await browser.close(); server.kill(); }
})().catch(e => { console.error(e); server.kill(); process.exit(1); });
