// Mini neural net front end in real Chromium: tracker (counters only, DNT, stops outside a period, close beacon) and the SVG viewer.
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const root = path.join(__dirname, '..', '..');
const ORIGIN = 'http://neural.test';
const HTML = `<!doctype html><meta charset=utf-8><title>t</title><body><hashcod-neural-viewer></hashcod-neural-viewer><script src="/components/neural-topology-viewer.js"></script><script src="/components/neural-auto-tracker.js"></script>`;

async function page(browser, opts = {}) {
  const ctx = await browser.newContext(opts.context || {});
  if (opts.dnt) await ctx.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { get: () => '1' }));
  const pg = await ctx.newPage(); const calls = []; let status = opts.status || 200;
  pg.setStatus = (s) => { status = s; };
  await pg.route(ORIGIN + '/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/') return route.fulfill({ contentType: 'text/html', body: HTML });
    if (u.pathname.startsWith('/components/')) return route.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(path.join(root, u.pathname)) });
    if (u.pathname === '/api/neural/sesion') { calls.push(JSON.parse(route.request().postData() || '{}')); return route.fulfill({ status, contentType: 'application/json', body: '{"ok":true}' }); }
    if (u.pathname === '/api/neural/estado') return route.fulfill({ contentType: 'application/json', body: JSON.stringify(opts.estado || { ok: true, pasos_entrenados: 42, pesos_nodos: [1, 1.4, 0.2, 1, 1, 1, -1.2, 1, 1], evaluacion_actual: { prediccion_global: 0.73, desglose_secuencia_grupos: {
      I1_Superior_Izq: { salida_activada: 0.5 }, I2_Superior_Der: { salida_activada: -0.25 }, I3_Centro_Alto_Izq: { salida_activada: 0.1 }, I4_Lateral_Izq: { salida_activada: 0 },
      I5_Nucleo_Central: { salida_activada: 0.9 }, I6_Lateral_Der_Railway: { salida_activada: -0.9 }, I7_Centro_Bajo: { salida_activada: 0.3 }, I8_Punta_Inferior: { salida_activada: 0.05 } } } }) });
    return route.fulfill({ status: 404, body: '' });
  });
  return { pg, calls, ctx };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  try {
    // tracker: counts only, first heartbeat, close beacon
    let { pg, calls, ctx } = await page(browser); await pg.goto(ORIGIN + '/');
    await pg.keyboard.press('s'); await pg.keyboard.press('e'); await pg.keyboard.press('c'); await pg.mouse.click(10, 10);
    await pg.evaluate(() => window.hashcodNeural.registrarEjecucion()); await pg.evaluate(() => window.dispatchEvent(new CustomEvent('hashcod:code-run')));
    await pg.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'boom secret-text' })));
    await pg.waitForTimeout(3600);
    assert.ok(calls.length >= 1, 'first heartbeat sent'); const hb = calls[0];
    assert.strictEqual(hb.tipo, 'hb'); assert.match(hb.sid, /^[a-f0-9]{24}$/);
    assert.strictEqual(hb.acciones, 4, 'three key presses + one click counted, nothing about which keys'); assert.strictEqual(hb.ejecuciones, 2); assert.strictEqual(hb.errores, 1);
    assert.deepStrictEqual(Object.keys(hb).sort(), ['acciones', 'ejecuciones', 'errores', 'latencia_ms', 'sid', 'tipo'], 'only counters + session id');
    const wire = JSON.stringify(calls); assert.ok(!/secret-text|"s"|"e"|"c"/.test(wire), 'no key names or error text on the wire');
    assert.ok(!('periodo_activo' in hb) && !('periodo_dias' in hb), 'the period is not claimed by the browser');
    await pg.close(); await pg.context().close();
    console.log('  tracker counters/heartbeat OK');

    // close beacon (pagehide) sends "bye" with the same sid
    ({ pg, calls, ctx } = await page(browser)); await pg.goto(ORIGIN + '/'); await pg.waitForTimeout(3600); const sid = calls[0].sid;
    await pg.evaluate(() => window.dispatchEvent(new Event('pagehide'))); await pg.waitForTimeout(500);
    const bye = calls.find((c) => c.tipo === 'bye'); assert.ok(bye && bye.sid === sid, 'pagehide sends bye for the same session');
    await pg.evaluate(() => window.dispatchEvent(new Event('pagehide'))); await pg.waitForTimeout(300);
    assert.strictEqual(calls.filter((c) => c.tipo === 'bye').length, 1, 'bye is sent once'); await ctx.close();
    console.log('  tracker close beacon OK');

    // stops quietly when the server says 403 (not inside a platform period yet)
    ({ pg, calls, ctx } = await page(browser, { status: 403 })); await pg.goto(ORIGIN + '/'); await pg.waitForTimeout(3600);
    assert.strictEqual(calls.length, 1); assert.strictEqual(await pg.evaluate(() => window.hashcodNeural.estado().detenido), true, 'stopped after 403');
    await pg.evaluate(() => window.dispatchEvent(new Event('pagehide'))); await pg.waitForTimeout(300); assert.strictEqual(calls.length, 1, 'no more requests after being refused'); await ctx.close();
    console.log('  tracker stops outside a platform period OK');

    // Do Not Track / opt-out: nothing is installed or sent
    ({ pg, calls, ctx } = await page(browser, { dnt: true })); await pg.goto(ORIGIN + '/'); await pg.waitForTimeout(3600);
    assert.strictEqual(await pg.evaluate(() => typeof window.hashcodNeural), 'undefined'); assert.strictEqual(calls.length, 0, 'DNT: no requests'); await ctx.close();
    ({ pg, calls, ctx } = await page(browser)); await pg.addInitScript(() => localStorage.setItem('hashcod_neural_optout', '1')); await pg.goto(ORIGIN + '/'); await pg.waitForTimeout(3600);
    assert.strictEqual(calls.length, 0, 'opt-out: no requests'); await ctx.close();
    console.log('  Do Not Track / opt-out OK');

    // a session that never said bye is reported as "prev" by the next visit (only after 3 minutes without beats)
    ({ pg, calls, ctx } = await page(browser));
    await pg.addInitScript(() => { if (!localStorage.getItem('hashcod_neural_open_v1')) localStorage.setItem('hashcod_neural_open_v1', JSON.stringify({ aaaaaaaaaaaaaaaaaaaaaaaa: Date.now() - 600000, bbbbbbbbbbbbbbbbbbbbbbbb: Date.now() - 1000 })); });
    await pg.goto(ORIGIN + '/'); await pg.waitForTimeout(3600);
    assert.strictEqual(calls[0].prev, 'aaaaaaaaaaaaaaaaaaaaaaaa', 'the stale session is reported, the one still beating (other tab) is not'); await ctx.close();
    console.log('  dropped-session report OK');

    // viewer: 9 nodes, 16 edges, 8 integrals; values and colours from the API; text only (no HTML injection)
    ({ pg, calls, ctx } = await page(browser)); await pg.goto(ORIGIN + '/'); await pg.waitForTimeout(800);
    const info = await pg.evaluate(() => { const r = document.querySelector('hashcod-neural-viewer').shadowRoot; const svg = r.querySelector('svg');
      return { circles: svg.querySelectorAll('circle').length, lines: svg.querySelectorAll('line').length, integrals: [...svg.querySelectorAll('text')].filter((t) => t.textContent === '∫').length,
        steps: r.textContent.includes('Pasos aprendidos: 42'), pred: r.textContent.includes('0.73'), red: [...svg.querySelectorAll('text')].filter((t) => t.getAttribute('fill') === '#f85149').length,
        radiusN6: Number(svg.querySelectorAll('circle')[6].getAttribute('r')), radiusN2: Number(svg.querySelectorAll('circle')[2].getAttribute('r')) }; });
    assert.deepStrictEqual([info.circles, info.lines, info.integrals], [9, 16, 8], 'geometry: 9 nodes, 16 edges, 8 integrals');
    assert.ok(info.steps && info.pred, 'steps and global prediction shown'); assert.strictEqual(info.red, 2, 'negative integrals are red'); assert.ok(info.radiusN6 > info.radiusN2, 'node size follows |weight|');
    await pg.screenshot({ path: process.env.NEURAL_SHOT || '/tmp/neural-viewer.png' }); await ctx.close();
    ({ pg, calls, ctx } = await page(browser, { estado: { ok: true, pasos_entrenados: '<img src=x onerror=document.title="pwned">', pesos_nodos: ['<b>'], evaluacion_actual: { prediccion_global: '<script>', desglose_secuencia_grupos: { I1_Superior_Izq: { salida_activada: '<img src=x onerror=document.title="pwned">' } } } } }));
    await pg.goto(ORIGIN + '/'); await pg.waitForTimeout(800); assert.strictEqual(await pg.title(), 't', 'hostile API data is rendered as text/numbers, never as HTML'); await ctx.close();
    console.log('  viewer geometry, values and safety OK');
    console.log('PASS: neural front end (tracker + viewer)');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
