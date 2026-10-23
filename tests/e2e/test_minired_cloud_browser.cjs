const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const root = path.resolve(__dirname, '../..');
// CI can install Playwright normally; Work Mode also exposes it through this runtime path.
const { chromium } = require(require.resolve('playwright', { paths: [root, ...(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES ? [process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES] : [])] }));
const esbuild = require(path.join(root, 'center-empty-state-build/node_modules/esbuild'));
const YAML = require(path.join(root, 'center-empty-state-build/node_modules/yaml'));

async function main() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-minired-ui-'));
  const source = path.join(root, 'center-empty-state-build');
  await esbuild.build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Factory from './HinFactoryTool.jsx'; function Fixture(){const[open,setOpen]=React.useState(true);return open?<Factory onClose={()=>setOpen(false)}/>:<p>Ventana cerrada</p>} createRoot(document.getElementById('root')).render(<Fixture/>);`, resolveDir: source, loader: 'jsx' }, bundle: true, minify: false, format: 'iife', outfile: path.join(temporary, 'fixture.js'), define: { 'process.env.NODE_ENV': '"production"' } });
  let failPackage = false, failStatus = false, badCursor = false;
  let descriptor = { ok: true, active: true, version: 'version-1', skills_count: 2, roles_count: 2, roles: ['Arquitecto Cloud', 'Analista'], updated_at: '2026-10-21T00:00:00Z' };
  const requests = [];
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/fixture.js' || url.pathname === '/fixture.css') {
      response.setHeader('Content-Type', url.pathname.endsWith('css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8');
      return response.end(fs.readFileSync(path.join(temporary, url.pathname.slice(1))));
    }
    if (!url.pathname.startsWith('/api/')) {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      return response.end('<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
    }
    let body = ''; for await (const chunk of request) body += chunk;
    requests.push({ path: url.pathname, query: url.search, body, headers: request.headers });
    let data = { ok: true };
    switch (url.pathname) {
      case '/api/hin/gate-check': data = { ok: true }; break;
      case '/api/minired/status':
        if (failStatus) { response.statusCode = 503; data = { ok: false, error: 'Estado temporalmente no disponible.' }; }
        else data = descriptor;
        break;
      case '/api/minired/package':
        if (failPackage) { response.statusCode = 422; data = { ok: false, error: 'El modelo y el diccionario no coinciden.' }; }
        else { descriptor = { ...descriptor, version: 'version-2' }; data = descriptor; }
        break;
      case '/api/predecir-rol': data = { ok: true, prediction_id: 'p1', version: descriptor.version, rol_recomendado: 'Arquitecto Cloud', afinidad: .92, porcentaje_afinidad: 92, skills_reconocidas: ['python', 'docker'], skills_desconocidas: ['desconocida'], scores: [{ rol: 'Arquitecto Cloud', afinidad: .92 }] }; break;
      case '/api/minired/feedback': data = { ok: true, observation_id: 2 }; break;
      case '/api/minired/entrenar-mrn-a01':
        descriptor = { ...descriptor, version: 'version-trained', roles: ['Arquitecto Cloud', 'Analista'] };
        data = {
          ...descriptor,
          auditoria_dedicacion: { fases_transporte: [{ fase: 1, origen: 'N_IZQ_SUP', destino: 'R_SUP', dedicacion: 0.734, receptor: true }] },
          historial_entrenamiento: [{ epoca: 400, perdida: 0.02, precision: 1 }],
        };
        break;
      case '/api/minired/connection': { const now = Math.floor(Date.now() / 1000); data = { ok: true, token: 'ephemeral-test-token', expires_at: new Date((now + 900) * 1000).toISOString(), server_now: now, expires_in: 900, base_url: 'https://hashcod.test' }; break; }
      case '/api/exportar-yaml-aprendido': {
        const after = Number(url.searchParams.get('after'));
        data = { ok: true, observations: [{ id: after === 0 ? 1 : 2, skills: ['python'], rol: 'Arquitecto Cloud', tipo: 'validacion' }], count: 1, has_more: badCursor || after === 0, next_cursor: badCursor ? 0 : 1 }; break;
      }
      default: response.statusCode = 404; data = { ok: false, error: 'Ruta desconocida' };
    }
    response.setHeader('Content-Type', 'application/json; charset=utf-8'); response.end(JSON.stringify(data));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, acceptDownloads: true });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    // Deliberately skew the browser clock a year ahead; tokens must use server lifetime.
    await page.addInitScript(() => { const originalNow = Date.now; Date.now = () => originalNow() + 365 * 86400000; });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    assert.equal(await page.getByRole('tab', { name: 'Minired en la nube' }).count(), 0, 'Cloud interface is behind the existing factory gate');
    await page.locator('.hhf-gate-input').fill('ABCD1234');
    await page.locator('.hhf-gate-submit').click();
    const designTab = page.getByRole('tab', { name: 'Diseñar HIN' }); await designTab.waitFor();
    await designTab.focus(); await page.keyboard.press('ArrowRight');
    assert.equal(await page.getByRole('tab', { name: 'Minired en la nube' }).getAttribute('aria-selected'), 'true');
    await page.getByText('version-1', { exact: true }).waitFor();
    await page.getByLabel('Código de fábrica', { exact: true }).fill('ABCD-1234');
    await page.getByRole('button', { name: 'Generar conexión temporal' }).click();
    await page.getByLabel('Bearer / X-API-Key', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Bearer / X-API-Key', { exact: true }).inputValue(), 'ephemeral-test-token', 'Clock skew does not discard a fresh valid token');
    assert.equal(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('ephemeral-test-token')), false, 'Token never stored in browser storage');
    await page.getByLabel('Modelo · minired.onnx', { exact: true }).setInputFiles({ name: 'minired.onnx', mimeType: 'application/octet-stream', buffer: Buffer.from('onnx fixture') });
    await page.getByLabel('Diccionario · metadata.json', { exact: true }).setInputFiles({ name: 'metadata.json', mimeType: 'application/json', buffer: Buffer.from('{"skills_map":{"python":0}}') });
    failPackage = true;
    await page.getByRole('button', { name: 'Publicar paquete', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'no coinciden' }).waitFor();
    assert.equal(await page.getByText('version-1', { exact: true }).count(), 1, 'Rejected upload keeps the active descriptor');
    failPackage = false;
    await page.getByRole('button', { name: 'Publicar paquete', exact: true }).click();
    await page.getByText('version-2', { exact: true }).waitFor();
    const uploaded = requests.find(request => request.path === '/api/minired/package');
    for (const field of ['model', 'metadata', 'factory_code']) assert.match(uploaded.body, new RegExp(`name="${field}"`));
    assert.match(uploaded.body, /ABCD1234/);
    await page.getByLabel('Skills del usuario', { exact: true }).fill('python, docker, python, desconocida');
    await page.getByRole('button', { name: 'Predecir rol', exact: true }).click();
    await page.getByText('92.0%', { exact: true }).waitFor();
    assert.match(await page.locator('.mnc-result').innerText(), /Fuera del diccionario: desconocida/);
    assert.deepEqual(JSON.parse(requests.find(request => request.path === '/api/predecir-rol').body), { skills_usuario: ['python', 'docker', 'desconocida'] });
    await page.getByLabel('Rol correcto', { exact: true }).selectOption('Analista');
    await page.getByRole('button', { name: 'Guardar observación', exact: true }).click();
    await page.getByText('Observación guardada.', { exact: false }).waitFor();
    assert.deepEqual(JSON.parse(requests.filter(request => request.path === '/api/minired/feedback').at(-1).body), { prediction_id: 'p1', rol_correcto: 'Analista' });
    await page.getByLabel('Tipo de observación', { exact: true }).selectOption('profile');
    await page.getByRole('button', { name: 'Guardar observación', exact: true }).click();
    await page.getByText('Observación guardada.', { exact: false }).waitFor();
    assert.deepEqual(JSON.parse(requests.filter(request => request.path === '/api/minired/feedback').at(-1).body), { skills_usuario: ['python', 'docker', 'desconocida'], rol_correcto: 'Analista' });
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Descargar aprendizaje YAML' }).click();
    const download = await downloadPromise; const learned = YAML.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.equal(learned.observations.length, 2); assert.equal(learned.schema_version, 1);
    assert.deepEqual(learned.observations.map(observation => observation.id), [1, 2]);
    badCursor = true;
    await page.getByRole('button', { name: 'Descargar aprendizaje YAML' }).click();
    await page.getByRole('alert').filter({ hasText: 'continuar la exportación' }).waitFor();
    failStatus = true; await page.getByRole('button', { name: 'Actualizar estado' }).click();
    await page.getByRole('alert').filter({ hasText: 'temporalmente' }).waitFor();
    assert.equal(await page.getByText('version-2', { exact: true }).count(), 1);
    const roleRows = page.locator('.mnc-role-row');
    await roleRows.nth(0).locator('input[placeholder="Nombre del rol"]').fill('Arquitecto Cloud');
    await roleRows.nth(0).locator('input[placeholder^="skills"]').fill('python, docker, aws');
    await roleRows.nth(1).locator('input[placeholder="Nombre del rol"]').fill('Analista');
    await roleRows.nth(1).locator('input[placeholder^="skills"]').fill('sql, python');
    await page.getByRole('button', { name: 'Entrenar y publicar', exact: true }).click();
    await page.getByText('entrenada y publicada', { exact: false }).waitFor();
    const trained = JSON.parse(requests.find(request => request.path === '/api/minired/entrenar-mrn-a01').body);
    assert.deepEqual(trained.roles_skills.roles.map(role => role.nombre), ['Arquitecto Cloud', 'Analista']);
    assert.deepEqual(trained.roles_skills.roles[0].skills, ['python', 'docker', 'aws']);
    assert.equal(trained.epocas, 400);
    await page.getByText('N_IZQ_SUP → R_SUP', { exact: false }).waitFor();
    assert.match(await page.locator('.mnc-audit').innerText(), /73\.4%/);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator('.mnc').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, 'Mobile cloud panel has no horizontal overflow');
    await designTab.click(); await page.getByRole('tab', { name: 'Minired en la nube' }).click();
    assert.equal(await page.getByLabel('Bearer / X-API-Key', { exact: true }).count(), 0, 'Token cleared when leaving cloud panel');
    await page.keyboard.press('Escape'); await page.getByText('Ventana cerrada').waitFor();
    assert.equal(await page.evaluate(() => document.body.style.overflow), '', 'Closing modal restores body scrolling');
    assert.deepEqual(errors, []);
    assert.equal(requests.some(request => request.query.includes('ephemeral-test-token')), false);
    console.log('PASS: actual gated factory tabs; atomic upload success/failure; inference; correction/profile feedback; mrn A-01 training+publish and dedication audit; complete single-document YAML and cursor errors; clock-skew-safe memory-only token; keyboard, Escape, and mobile layout.');
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); fs.rmSync(temporary, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
