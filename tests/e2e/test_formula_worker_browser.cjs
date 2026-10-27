const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const build = path.join(root, 'center-empty-state-build');
const compiled = path.join(root, 'components/.formula-client-test.js');
async function main() {
  require(path.join(build, 'node_modules/esbuild')).buildSync({ entryPoints: [path.join(build, 'formula-client.js')], outfile: compiled, bundle: true, format: 'iife', globalName: 'HashcodFormulaTest', platform: 'browser' });
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'");
    if (url.pathname.startsWith('/components/')) {
      const file = path.resolve(root, '.' + url.pathname);
      if (!file.startsWith(path.join(root, 'components/')) || !fs.existsSync(file)) return response.writeHead(404).end();
      response.setHeader('Content-Type', 'application/javascript'); return fs.createReadStream(file).pipe(response);
    }
    response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><script src="/components/.formula-client-test.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const page = await browser.newPage(), errors = [], remote = [], origin = `http://127.0.0.1:${server.address().port}`;
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (!request.url().startsWith(origin)) remote.push(request.url()); });
    await page.goto(origin);
    const results = await page.evaluate(async () => {
      const api = globalThis.HashcodFormulaTest;
      const sum = await api.evaluateFormula('=SUM(1,2,3)');
      const deviation = await api.evaluateFormula('STDEV.P([2,4,6])');
      let rejected;
      try { await api.evaluateFormula('constructor("return window")()'); } catch (error) { rejected = error.code; }
      let heartbeat = false; setTimeout(() => { heartbeat = true; }, 5);
      let large;
      try { await api.evaluateFormula('FACTDOUBLE(1000000000)'); } catch (error) { large = error.code; }
      await new Promise(resolve => setTimeout(resolve, 10));
      const controller = new AbortController(), promise = api.evaluateFormula('SUM(1,2)', { signal: controller.signal }); controller.abort();
      let aborted; try { await promise; } catch (error) { aborted = error.name; }
      return { sum, deviation, rejected, heartbeat, large, aborted };
    });
    assert.equal(results.sum.result, 6); assert.equal(results.deviation.result, Math.sqrt(8 / 3));
    assert.equal(results.rejected, 'UNSUPPORTED'); assert(results.heartbeat); assert(['CALCULATION', 'TIMEOUT'].includes(results.large)); assert.equal(results.aborted, 'AbortError');
    assert.deepEqual(errors, []); assert.deepEqual(remote, []);
    console.log('PASS: Formula.js real browser Worker under strict CSP, numeric/statistical results, rejected code, responsive main thread and cancellation');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); fs.rmSync(compiled, { force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
